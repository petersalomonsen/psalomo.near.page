import { test as base, expect } from '@playwright/test';
import nearApi from 'near-api-js/lib/browser-index.js';
import { LIBRARY_REFERENCE, OLD_URL } from '../scripts/prepare-pages.mjs';
import { viewPage } from '../scripts/chain.mjs';
import { LIBRARY_URL, connectAccount, patchAccounts, sandboxUrl, snapshot } from './chain.mjs';

const SITE = 'https://psalomo.near.page';
const WALLET = 'https://test-wallet.example';
const cors = { 'access-control-allow-origin': '*' };

// Runs in the sandboxed iframe of NEAR Connect, like the script of any real wallet
const executor = `
const call = (method) => async (params) => {
    const response = await fetch('${WALLET}/api', { method: 'POST', body: JSON.stringify({ method, params }) });
    const { result, error } = await response.json();
    if (error) throw new Error(error);
    return result;
};
window.selector.ready(Object.fromEntries(
    ['signIn', 'signOut', 'getAccounts', 'signAndSendTransaction', 'signAndSendTransactions'].map((name) => [name, call(name)])));
`;
const manifest = {
    version: '1.0.0',
    wallets: [{
        id: 'test-wallet', name: 'Test Wallet', version: '1.0.0', type: 'sandbox', description: 'Signs in the sandbox',
        icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', website: WALLET, executor: `${WALLET}/executor.js`,
        platform: {}, permissions: { storage: true },
        features: { signAndSendTransaction: true, signAndSendTransactions: true, signInWithoutAddKey: true, signInWithFunctionCallKey: true, mainnet: true, testnet: true }
    }]
};

const { functionCall, transfer, addKey, functionCallAccessKey } = nearApi.transactions;
const toAction = ({ type, params }) => {
    if (type === 'FunctionCall') return functionCall(params.methodName, params.args, params.gas, params.deposit);
    if (type === 'Transfer') return transfer(params.deposit);
    throw new Error(`Test wallet does not support ${type}`);
};

class TestWallet {
    constructor(accountId) {
        this.accountId = accountId;
        this.connected = false;
        this.reject = false;
        this.requests = [];
    }

    async handle(method, params) {
        if (method === 'getAccounts') return this.connected ? [{ accountId: this.accountId }] : [];
        this.requests.push({ method, params });
        if (method === 'signOut') return void (this.connected = false);
        if (this.reject) throw new Error('User rejected the request');
        const account = await connectAccount(this.accountId);
        if (method === 'signIn') {
            const key = params.addFunctionCallKey;
            if (key) {
                await account.signAndSendTransaction({
                    receiverId: this.accountId,
                    actions: [addKey(nearApi.utils.PublicKey.from(key.publicKey),
                        functionCallAccessKey(key.contractId, key.allowMethods.methodNames || [], key.gasAllowance.amount))]
                });
            }
            this.connected = true;
            return [{ accountId: this.accountId }];
        }
        const send = ({ receiverId, actions }) => account.signAndSendTransaction({ receiverId, actions: actions.map(toAction) });
        if (method === 'signAndSendTransaction') return send(params);
        const outcomes = [];
        for (const transaction of params.transactions) outcomes.push(await send(transaction));
        return outcomes;
    }

    transactions() {
        return this.requests.filter(({ method }) => method.startsWith('signAndSend'));
    }
}

let counter = 0;

export const test = base.extend({
    // A funded account of its own for every test, so that they can run in parallel
    user: async ({}, use, info) => {
        const accountId = `user${info.workerIndex}-${counter++}.near`;
        await patchAccounts(sandboxUrl(), [accountId]);
        await use(accountId);
    },
    wallet: async ({ user }, use) => use(new TestWallet(user)),
    app: async ({ page, wallet, user }, use) => {
        const app = {
            errors: [], dialogs: [], rpcHosts: new Set(), promptAnswer: '', servePublished: true,
            open: (path) => page.goto(SITE + path),
            pickWallet: () => page.getByText('Test Wallet').click(),
            // What an app has in local storage after a sign in with the old web wallet
            restoreSession: async (accountId = user) => {
                const keyPair = nearApi.KeyPair.fromRandom('ed25519');
                await (await connectAccount(accountId)).addKey(keyPair.getPublicKey(), 'psalomo.near', [], '250000000000000000000000');
                await page.addInitScript(([id, key, publicKey]) => {
                    if (window.top !== window || sessionStorage.restored) return;
                    sessionStorage.restored = true;
                    localStorage.setItem('undefined_wallet_auth_key', JSON.stringify({ accountId: id, allKeys: [publicKey] }));
                    localStorage.setItem(`near-api-js:keystore:${id}:mainnet`, key);
                }, [accountId, keyPair.toString(), keyPair.getPublicKey().toString()]);
            },
            // Waits for the reload that follows a sign in or a wallet transaction
            reloadAfter: async (action) => {
                await page.evaluate(() => { window.beforeReload = true; });
                await action();
                await page.waitForFunction(() => !window.beforeReload && document.readyState === 'complete' && window.nearApi);
            },
            signIn: async () => {
                await app.reloadAfter(async () => {
                    await page.evaluate(() => { window.login(); });
                    await app.pickWallet();
                });
                await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith('_wallet_auth_key')))).toBe(true);
            }
        };
        page.on('pageerror', (error) => app.errors.push(error.message));
        page.on('dialog', async (dialog) => {
            app.dialogs.push(dialog.message());
            await dialog.accept(dialog.type() === 'prompt' ? app.promptAnswer : undefined);
        });

        // The WebGL animations would otherwise keep CI runners without a GPU too busy to run the tests
        await page.addInitScript(() => {
            window.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 500);
        });

        const original = snapshot().web;
        await page.route(`${SITE}/**`, async (route) => {
            const { pathname } = new URL(route.request().url());
            const { contentType, body } = await viewPage(sandboxUrl(), 'psalomo.near', pathname);
            const withOriginalLibrary = () => Buffer.from(Buffer.from(original[pathname], 'base64').toString('latin1')
                .replace(LIBRARY_REFERENCE, OLD_URL), 'latin1');
            await route.fulfill({ contentType, body: app.servePublished ? body : withOriginalLibrary() });
        });
        await page.route(LIBRARY_URL, (route) => route.fulfill({ path: 'dist/near-api-js.js', contentType: 'application/javascript' }));
        await page.route(/^https:\/\/rpc\.mainnet\.(fastnear\.com|near\.org)/, async (route) => {
            app.rpcHosts.add(new URL(route.request().url()).host);
            const response = await fetch(sandboxUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() });
            await route.fulfill({ status: response.status, contentType: 'application/json', headers: cors, body: await response.text() }).catch(() => {});
        });
        await page.route(/hot-dao\/near-selector.*manifest\.json/, (route) => route.fulfill({ json: manifest, headers: cors }));
        await page.route(`${WALLET}/executor.js*`, (route) => route.fulfill({ body: executor, contentType: 'application/javascript', headers: cors }));
        await page.route(`${WALLET}/api`, async (route) => {
            const { method, params } = JSON.parse(route.request().postData());
            const reply = await wallet.handle(method, params).then((result) => ({ result: result ?? null }), (e) => ({ error: e.message }));
            await route.fulfill({ json: reply, headers: cors }).catch(() => {});
        });
        await use(app);
        await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
});

export { expect };
