// Downloads the live contract, web pages and tokens. Public RPCs refuse to dump the state of this
// contract because of its size, so everything is read through the view methods of the contract.
import { mkdir, writeFile } from 'node:fs/promises';
import { rpc, view, viewPage, pool, ContractError } from './chain.mjs';

const RPC = process.env.MAINNET_RPC || ['https://rpc.mainnet.fastnear.com', 'https://near.drpc.org'];
export const CONTRACT = 'psalomo.near';
// Every file name used in an upload_web_content transaction that has not been deleted since
export const WEB_PATHS = [
    '/', '/play', '/shaderdemo1', '/musicspacetrail.html', '/transfercredits.html', '/nftparts1/index.html',
    '/nftmusic/1/index.html', '/nftmusic/1/nftmusic.js',
    '/nftmusic/2/index.html', '/nftmusic/2/main.bundle.js', '/nftmusic/2/wasmmidimoduleplayeraudioworkletprocessor.js',
    '/nftmusic/3/index.html', '/nftmusic/3/main.bundle.js', '/nftmusic/3/wasmmidimoduleplayeraudioworkletprocessor.js',
    '/nftmusic/common/exportwavworker.js'
];

const optional = (method, token_id) => view(RPC, CONTRACT, method, { token_id }).catch((e) => {
    if (e instanceof ContractError) return null;
    throw e;
});

const code = (await rpc(RPC, 'query', { request_type: 'view_code', finality: 'final', account_id: CONTRACT })).code_base64;

const web = Object.fromEntries(await pool(WEB_PATHS, 3, async (path) => {
    const { body } = await viewPage(RPC, CONTRACT, path);
    if (body.toString() === 'not found') throw new Error(`${path} is no longer on chain`);
    return [path, body.toString('base64')];
}));

const ids = [];
for (let next = 1, more = true; more; next += 6) {
    const batch = Array.from({ length: 6 }, (_, n) => String(next + n));
    const owners = await pool(batch, 3, (id) => optional('get_token_owner', id));
    batch.forEach((id, n) => owners[n] ? ids.push([id, owners[n]]) : (more = false));
}
const tokens = await pool(ids, 2, async ([id, owner]) => {
    const content = await optional('view_token_content_base64', id);
    const remix = content ? null : await optional('view_remix_content', id);
    const price = await optional('view_price', id);
    const mixes = content ? await optional('get_token_mixes', id) : null;
    return { id, owner, content, remix, price, mixes };
});

await mkdir('.onchain', { recursive: true });
await writeFile('.onchain/snapshot.json', JSON.stringify({ contract: CONTRACT, code, web, tokens }));
console.log(`Saved contract code, ${Object.keys(web).length} web files and ${tokens.length} tokens`);
