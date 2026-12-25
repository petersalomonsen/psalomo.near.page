import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures.mjs';
import { LIBRARY_URL, sandboxUrl, snapshot, viewContract } from './chain.mjs';
import { ContractError, viewPage } from '../scripts/chain.mjs';
import { OLD_URL, OLD_RPC_FETCH, NEW_RPC_FETCH, LIBRARY_REFERENCE, FIRST_PAGE, nearCommand, preparePages } from '../scripts/prepare-pages.mjs';

const onchain = snapshot();
const pages = preparePages(onchain, LIBRARY_URL);
// Contract errors are worded differently around the message of the contract, which is what apps look for
const contractMessage = (error) => (error.match(/panic_msg: \\?"(.*?), filename/) || [null, error])[1];

test('the sandbox contract holds the same tokens as mainnet', async () => {
    const optional = (method, token_id) => viewContract(method, { token_id }).catch((e) => {
        if (e instanceof ContractError) return null;
        throw e;
    });
    // Tokens that other tests don't trade
    for (const token of onchain.tokens.filter(({ id }) => !['1', '7', '14'].includes(id))) {
        expect(await viewContract('get_token_owner', { token_id: token.id })).toBe(token.owner);
        expect(await optional('view_token_content_base64', token.id)).toBe(token.content);
        expect(await optional('view_price', token.id)).toBe(token.price);
        if (token.content) expect(await optional('get_token_mixes', token.id)).toEqual(token.mixes);
        else expect(await optional('view_remix_content', token.id)).toBe(token.remix);
    }
});

test('the update transactions only change the library reference or RPC endpoint', async () => {
    expect(pages.filter(({ usesLibrary }) => usesLibrary).map(({ path }) => path).sort()).toEqual([
        '/', '/musicspacetrail.html', '/nftmusic/1/index.html', '/nftmusic/2/index.html', '/nftmusic/3/index.html',
        '/nftparts1/index.html', '/play', '/transfercredits.html'
    ]);
    // Which of the replaced values a page had depends on whether the page on mainnet has been updated already
    const normalized = (content) => content.toString('latin1').replace(LIBRARY_REFERENCE, OLD_URL).replace(NEW_RPC_FETCH, OLD_RPC_FETCH);
    for (const [path, base64] of Object.entries(onchain.web)) {
        const before = Buffer.from(base64, 'base64');
        const { body } = await viewPage(sandboxUrl(), onchain.contract, path);
        const page = pages.find((page) => page.path === path);
        if (page) {
            expect(body.includes(page.to)).toBe(true);
            expect(normalized(body)).toBe(normalized(before));
        } else {
            expect(body.equals(before)).toBe(true);
        }
        expect(body.includes(OLD_URL)).toBe(false);
        expect(body.includes(OLD_RPC_FETCH)).toBe(false);
    }
});

test('/shaderdemo1 lists the token owners using FastNEAR', async ({ app, page }) => {
    await app.open('/shaderdemo1');
    await page.evaluate(() => { window.play(); });
    const { owner } = onchain.tokens.find(({ id }) => id === '2');
    await expect(page.locator('#scrolltext')).toContainText(`#2 ${owner}`);
    expect([...app.rpcHosts]).toEqual(['rpc.mainnet.fastnear.com']);
});

test('the update transactions stay within the gas limit', () => {
    const uploads = JSON.parse(process.env.UPLOADS);
    test.info().annotations.push({ type: 'gas', description: JSON.stringify(uploads) });
    for (const { gas } of uploads) expect(gas).toBeLessThan(100e12);
    expect(nearCommand('a.near', ['1.json', '2.json']).match(/add-action/g)).toHaveLength(2);
    expect(pages.map(({ path }) => path)).toContain(FIRST_PAGE);
});

for (const { path } of pages.filter(({ usesLibrary }) => usesLibrary)) {
    test(`${path} loads as it did with the original library`, async ({ app, page, context }) => {
        const load = async () => {
            app.errors.length = 0;
            app.rpcHosts.clear();
            await app.open(path);
            await page.waitForFunction(() => window.nearApi);
            await page.waitForLoadState('networkidle');
            return { errors: app.errors.map(contractMessage).sort(), text: await page.locator('body').innerText() };
        };
        const updated = await load();
        expect([...app.rpcHosts].filter((host) => host.endsWith('near.org'))).toEqual([]);
        await page.evaluate(() => localStorage.clear());
        app.servePublished = false;
        const original = await load();
        expect(updated.errors).toEqual(original.errors);
        // Owners and prices of the traded tokens may change while other tests are running
        if (!/nftmusic\/[13]|play/.test(path)) expect(updated.text).toBe(original.text);
    });
}

test('has the whole API of 0.36.0 and builds identical transactions', async ({ page }) => {
    const original = await (await fetch(OLD_URL)).text();
    const inspect = async (source) => {
        await page.goto('about:blank');
        await page.setContent('<p></p>');
        await page.addScriptTag({ content: source });
        await page.addScriptTag({ path: 'node_modules/bn.js/lib/bn.js' });
        return page.evaluate(() => {
            const { nearApi, Buffer, BN } = window;
            const api = [];
            const walk = (object, path, depth) => {
                for (const key of Object.keys(object)) {
                    api.push(path + key);
                    if (typeof object[key] === 'function' && object[key].prototype) {
                        for (let proto = object[key].prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
                            Object.getOwnPropertyNames(proto).forEach((name) => api.push(`${path}${key}#${name}`));
                        }
                    }
                    if (depth < 2 && object[key] && typeof object[key] === 'object') walk(object[key], `${path}${key}.`, depth + 1);
                }
            };
            walk(nearApi, '', 0);

            const { transactions, utils } = nearApi;
            const keyPair = utils.KeyPairEd25519.fromString('ed25519:3tgdk2wPraJzT4nsTuf86UX41xgPNk3MHnq8epARMdBNs29AFEztAuaQ7iHddDfXG9F2RzV1XNQYgJyAyoW51UBB');
            const key = keyPair.getPublicKey();
            const actions = [
                transactions.createAccount(), transactions.transfer(new BN('5')),
                transactions.functionCall('buy_token', { token_id: '3', text: 'æøå' }, new BN('30000000000000'), new BN('10000000000000000000000000')),
                transactions.addKey(key, transactions.functionCallAccessKey('psalomo.near', ['request_listening'], new BN('1'))),
                transactions.addKey(key, transactions.fullAccessKey()), transactions.deleteKey(key), transactions.deleteAccount('b.near')
            ];
            const transaction = transactions.createTransaction('a.near', key, 'b.near', 7, actions, new Uint8Array(32));
            return {
                api, transaction: Buffer.from(transaction.encode()).toString('hex'),
                signature: Buffer.from(keyPair.sign(new Uint8Array([1, 2, 3])).signature).toString('hex'),
                amounts: ['0', '0.1', '1,000.5', '10'].map(utils.format.parseNearAmount),
                formatted: ['1', '1500000000000000000000000', '200000000000000000000000000'].map((value) => utils.format.formatNearAmount(value))
            };
        });
    };
    const before = await inspect(original);
    const after = await inspect(readFileSync('dist/near-api-js.js', 'utf8'));
    // Internals that near-api-js itself removed or renamed between 0.36.0 and 0.45.1, not used by any of the pages
    const removed = /^(utils\.(rpc_errors\.|network$|serialize\.Binary(Reader|Writer)#[a-z]+_)|multisig\.|providers\.JsonRpcProvider#getNetwork$)/;
    expect(before.api.filter((name) => !after.api.includes(name) && !removed.test(name))).toEqual([]);
    expect({ ...after, api: 0 }).toEqual({ ...before, api: 0 });
});
