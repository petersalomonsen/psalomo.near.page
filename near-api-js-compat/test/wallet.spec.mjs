import nearApi from 'near-api-js/lib/browser-index.js';
import { test, expect } from './fixtures.mjs';
import { accessKeys, connectAccount, viewContract } from './chain.mjs';

const query = (page) => new URL(page.url()).searchParams;
const owner = (token_id) => viewContract('get_token_owner', { token_id });
const credits = (account) => viewContract('view_listening_credit', { account });
const NEAR = (amount) => nearApi.utils.format.parseNearAmount(String(amount));

test('signs in with a key limited to the contract, and signs out', async ({ app, page, user, wallet }) => {
    await app.open('/nftmusic/3/index.html');
    await expect(page.locator('#logginbutton')).toBeVisible();
    await app.signIn();
    await expect(page.locator('#logginbutton')).toBeHidden();
    expect(await page.evaluate(() => window.walletConnection.getAccountId())).toBe(user);

    const [key] = (await accessKeys(user)).filter(({ access_key }) => access_key.permission !== 'FullAccess');
    expect(key.access_key.permission.FunctionCall).toMatchObject({ receiver_id: 'psalomo.near', method_names: [] });
    expect(await page.evaluate((id) => localStorage.getItem(`near-api-js:keystore:${id}:mainnet`), user)).toBeTruthy();

    await page.evaluate(() => window.walletConnection.signOut());
    expect(wallet.requests.map(({ method }) => method)).toEqual(['signIn', 'signOut']);
    await page.reload();
    await expect(page.locator('#logginbutton')).toBeVisible();
});

test('/nftmusic/1: buys and sells a token', async ({ app, page, user, wallet }) => {
    await app.open('/nftmusic/1/index.html');
    await app.signIn();
    await expect(page.locator('#buyarea')).toBeVisible();
    await app.reloadAfter(() => page.evaluate(() => { window.buyNFT(); }));
    expect(query(page).get('transactionHashes')).toBeTruthy();
    expect(await owner('1')).toBe(user);
    expect(wallet.transactions()[0].params.actions[0].params).toMatchObject({ methodName: 'buy_token', args: { token_id: '1' }, deposit: NEAR(200) });

    // Selling has no deposit, so it is signed with the local key
    await expect(page.locator('#sellarea')).toBeVisible();
    await page.evaluate(() => { window.sellNFT(5); });
    await expect.poll(() => viewContract('view_price', { token_id: '1' }).catch(() => null)).toBe(NEAR(5));
    expect(wallet.transactions()).toHaveLength(1);
});

test('/nftmusic/3: publishes, votes for and buys a mix', async ({ app, page, user, wallet }) => {
    await app.open('/nftmusic/3/index.html');
    await app.signIn();
    const call = (method, args, gas, deposit) => page.evaluate(([m, a, g, d]) =>
        window.walletConnection.account().functionCall('psalomo.near', m, a, g, d).then(() => 'ok', (e) => e.message), [method, args, gas, deposit]);

    // The same calls as the page makes, for a token that has room for new mixes
    expect(await call('publish_token_mix', { token_id: '14', mix: [1, 2, 3] }, 300000000000000)).toBe('ok');
    const mix = (await viewContract('get_token_mixes', { token_id: '14' })).find((m) => m.startsWith(user));
    expect(mix).toMatch(/;1,2,3$/);
    expect(wallet.transactions()).toHaveLength(0);

    await app.reloadAfter(() => page.evaluate((m) => {
        window.walletConnection.account().functionCall('psalomo.near', 'buy_mix', { original_token_id: '14', mix: m }, 300000000000000, window.nearApi.utils.format.parseNearAmount('10'));
    }, mix));
    expect(await owner('16')).toBe(user);
});

test('/play: buying while signed out signs in first', async ({ app, page, user, wallet }) => {
    await app.open('/play?id=14');
    await expect(page.locator('#buybutton')).toHaveText('Buy for 200 NEAR');
    // The page calls login() without waiting for it before it calls buy_token
    await app.reloadAfter(async () => {
        await page.locator('#buybutton').click();
        await app.pickWallet();
    });
    expect(wallet.transactions()).toHaveLength(0);
    expect(query(page).get('id')).toBe('14');

    await expect(page.locator('#buybutton')).toBeVisible();
    await app.reloadAfter(() => page.locator('#buybutton').click());
    expect(await owner('14')).toBe(user);
    expect(query(page).get('id')).toBe('14');
    await expect(page.locator('#ownerssection')).toBeVisible();

    app.promptAnswer = '12';
    await page.locator('#sellbutton').click();
    await expect.poll(() => viewContract('view_price', { token_id: '14' }).catch(() => null)).toBe(NEAR(12));
    expect(app.dialogs).toEqual(['price']);
});

test('/musicspacetrail.html: buys credits and spends them on listening', async ({ app, page, user, wallet }) => {
    await app.open('/musicspacetrail.html');
    await expect(page.locator('#loginpanel')).toBeVisible();
    await app.signIn();
    await expect(page.locator('#username')).toHaveText(user);
    await app.reloadAfter(() => page.evaluate(() => { window.buyListeningCredit(1); }));
    await expect(page.locator('#creditscount')).toHaveText('100');
    await page.evaluate(() => { window.togglePlay(); });
    await expect.poll(() => credits(user)).toBeLessThan(100);
    expect(wallet.transactions()).toHaveLength(1);
    await app.reloadAfter(() => page.evaluate(() => { window.logout(); }));
    await expect(page.locator('#loginpanel')).toBeVisible();
});

test('/musicspacetrail.html: a guest link works without a wallet', async ({ app, page, user, wallet }) => {
    const guest = await connectAccount(user);
    await guest.functionCall({ contractId: 'psalomo.near', methodName: 'buy_listening_credit', args: {}, attachedDeposit: NEAR(1) });
    const keyPair = nearApi.KeyPair.fromRandom('ed25519');
    await guest.addKey(keyPair.getPublicKey(), 'psalomo.near', ['request_listening'], NEAR(0.25));
    // Links only work without base64 padding, also with the original library
    const json = JSON.stringify({ accountid: user, keypair: keyPair.toString() });
    const accesskey = Buffer.from(json.padEnd(Math.ceil(json.length / 3) * 3)).toString('base64');

    await app.open(`/musicspacetrail.html?accesskey=${accesskey}`);
    await expect(page.locator('#creditscount')).toHaveText('100');
    await page.evaluate(() => { window.togglePlay(); });
    await expect.poll(() => credits(user)).toBeLessThan(100);
    expect(wallet.requests).toEqual([]);
});

test('/transfercredits.html: transfers credits with a session from the old wallet', async ({ app, page, user, wallet }) => {
    await (await connectAccount(user)).functionCall({ contractId: 'psalomo.near', methodName: 'buy_listening_credit', args: {}, attachedDeposit: NEAR(1) });
    await app.restoreSession();
    await app.open('/transfercredits.html');
    await expect(page.locator('#userbalance')).toHaveText('100');
    await page.locator('#receiver_account_input').fill(`friend-of-${user}`);
    await page.locator('#amount_input').fill('30');
    await page.evaluate(() => window.transferCredits());
    await expect(page.locator('#userbalance')).toHaveText('70');
    await expect(page.locator('#receiverbalance')).toHaveText('30');
    expect(wallet.requests).toEqual([]);
});

test('/: pings the wallet with a session from the old wallet', async ({ app, page, wallet }) => {
    await app.restoreSession();
    await app.open('/');
    await page.waitForFunction(() => window.nft_ping_wallet);
    await page.evaluate(() => window.nft_ping_wallet());
    expect(app.errors).toEqual([]);
    expect(wallet.requests).toEqual([]);
});

test('a session from the old wallet asks for a wallet when a deposit is needed', async ({ app, page, user }) => {
    await app.restoreSession();
    await app.open('/musicspacetrail.html');
    await expect(page.locator('#username')).toHaveText(user);
    await app.reloadAfter(async () => {
        await page.evaluate(() => { window.buyListeningCredit(2); });
        await app.pickWallet();
    });
    await expect(page.locator('#creditscount')).toHaveText('200');
});

test('asks the wallet when the local key has too little allowance left', async ({ app, page, user, wallet }) => {
    await app.restoreSession();
    wallet.connected = true;
    await app.open('/nftmusic/3/index.html');
    // Reserves more than the 0.25 NEAR allowance of keys from the old wallet
    await app.reloadAfter(async () => {
        await page.evaluate(() => {
            window.walletConnection.account().functionCall('psalomo.near', 'publish_token_mix', { token_id: '7', mix: [4] }, 300000000000000);
        });
        await app.pickWallet();
    });
    expect(wallet.transactions()).toHaveLength(1);
    expect((await viewContract('get_token_mixes', { token_id: '7' })).some((mix) => mix.startsWith(user))).toBe(true);
});

test('refuses to sign with another account than the signed in one', async ({ app, page, user, wallet }) => {
    await app.restoreSession();
    wallet.accountId = 'psalomo.near';
    await app.open('/musicspacetrail.html');
    await expect(page.locator('#username')).toHaveText(user);
    await app.reloadAfter(async () => {
        await page.evaluate(() => { window.buyListeningCredit(2); });
        await app.pickWallet();
    });
    expect(query(page).get('errorMessage')).toContain(`Signed in as ${user}`);
    expect(wallet.transactions()).toHaveLength(0);
});

test('comes back to the page when the wallet rejects a transaction', async ({ app, page, user, wallet }) => {
    await app.open('/musicspacetrail.html');
    await app.signIn();
    wallet.reject = true;
    await app.reloadAfter(() => page.evaluate(() => { window.buyListeningCredit(1); }));
    expect(query(page).get('errorCode')).toBe('userRejected');
    await expect(page.locator('#username')).toHaveText(user);
    expect(await credits(user)).toBe(0);
});

test('comes back signed out when the wallet rejects the sign in', async ({ app, page, wallet }) => {
    wallet.reject = true;
    await app.open('/musicspacetrail.html');
    await app.reloadAfter(async () => {
        await page.evaluate(() => { window.login(); });
        await app.pickWallet();
    });
    await expect(page.locator('#loginpanel')).toBeVisible();
    expect(await page.evaluate(() => window.walletConnection.isSignedIn())).toBe(false);
});

test('a failed contract call rejects with the message of the contract', async ({ app, page }) => {
    await app.restoreSession();
    await app.open('/nftmusic/3/index.html');
    const message = await page.evaluate(() => window.walletConnection.account()
        .functionCall('psalomo.near', 'sell_token', { token_id: '2', price: '1' }).catch((e) => e.message));
    expect(message).toContain('Token is not owned by the caller');
});

test('sends NEAR through the wallet, and honours successUrl', async ({ app, page, wallet }) => {
    await app.open('/transfercredits.html');
    await app.reloadAfter(async () => {
        await page.evaluate(() => { window.walletConnection.requestSignIn({ successUrl: `${location.origin}/transfercredits.html?welcome=1` }); });
        await app.pickWallet();
    });
    expect(query(page).get('welcome')).toBe('1');
    await app.reloadAfter(() => page.evaluate(() => {
        window.walletConnection.account().sendMoney('psalomo.near', window.nearApi.utils.format.parseNearAmount('0.1'));
    }));
    expect(query(page).get('transactionHashes')).toBeTruthy();
    expect(wallet.transactions()[0].params).toMatchObject({ receiverId: 'psalomo.near', actions: [{ type: 'Transfer', params: { deposit: NEAR(0.1) } }] });
});
