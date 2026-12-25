import { readFileSync } from 'node:fs';
import nearApi from 'near-api-js/lib/browser-index.js';
import { DEFAULT_PRIVATE_KEY, DEFAULT_PUBLIC_KEY } from 'near-sandbox';
import { rpc, view } from '../scripts/chain.mjs';

export const LIBRARY_URL = 'https://cdn.jsdelivr.net/npm/near-api-js-compat@0/dist/near-api-js.js';
export const TRADED_TOKEN_PRICE = `200${'0'.repeat(24)}`;
export const snapshot = () => JSON.parse(readFileSync('.onchain/snapshot.json', 'utf8'));
export const sandboxUrl = () => process.env.SANDBOX_RPC;
export const viewContract = (method, args) => view(sandboxUrl(), 'psalomo.near', method, args);

const b64 = (data) => Buffer.from(data).toString('base64');

// Every account in the sandbox has the same full access key
export async function patchAccounts(url, accountIds) {
    await rpc(url, 'sandbox_patch_state', {
        records: accountIds.flatMap((account_id) => [
            { Account: { account_id, account: { amount: `${10000n * 10n ** 24n}`, locked: '0', code_hash: '11111111111111111111111111111111', storage_usage: 500, version: 'V1' } } },
            { AccessKey: { account_id, public_key: DEFAULT_PUBLIC_KEY, access_key: { nonce: 0, permission: 'FullAccess' } } }
        ])
    });
}

// Writes the storage keys used by the contract (near-sdk-as PersistentMap uses "prefix::key")
export async function restoreContract(url, { contract, code, web, tokens }) {
    const data = Object.entries(web).map(([path, base64]) => [`web4_${path}`, base64]);
    const put = (key, value) => value !== null && data.push([key, b64(value)]);
    for (const { id, owner, content, remix, price, mixes } of tokens) {
        put(`a::${id}`, owner);
        if (content) data.push([`t${id}`, content]);
        put(`d::${id}`, remix);
        put(`e::${id}`, price);
        put(`g::${id}`, mixes && JSON.stringify(mixes));
    }
    put('c', String(Math.max(...tokens.map(({ id }) => Number(id))) + 1));

    // Remixes are stored as "original token id;author;..."
    const authors = tokens.flatMap(({ remix }) => /^\d+;/.test(remix || '') ? [remix.split(';')[1]] : []);
    await patchAccounts(url, [...new Set([contract, ...tokens.map(({ owner }) => owner), ...authors])]);
    await (await connectAccount(contract, url)).deployContract(Buffer.from(code, 'base64'));
    await rpc(url, 'sandbox_patch_state', {
        records: data.map(([key, value]) => ({ Data: { account_id: contract, data_key: b64(key), value } }))
    });
}

export async function connectAccount(accountId, url = sandboxUrl()) {
    const keyStore = new nearApi.keyStores.InMemoryKeyStore();
    await keyStore.setKey('sandbox', accountId, nearApi.KeyPair.fromString(DEFAULT_PRIVATE_KEY));
    const near = await nearApi.connect({ networkId: 'sandbox', nodeUrl: url, keyStore });
    return near.account(accountId);
}

export const accessKeys = async (account_id) =>
    (await rpc(sandboxUrl(), 'query', { request_type: 'view_access_key_list', finality: 'optimistic', account_id })).keys;
