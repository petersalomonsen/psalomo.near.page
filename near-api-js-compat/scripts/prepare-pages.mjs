// Prepares the transactions that point the on-chain pages to the replacement library.
// Nothing is sent: this writes the pages, the transaction arguments, and near-cli-rs commands to run.
//
//   node scripts/snapshot.mjs && node scripts/prepare-pages.mjs <library url>
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const OLD_URL = 'https://cdn.jsdelivr.net/gh/nearprotocol/near-api-js/dist/near-api-js.js';
// The original library, or a version of the replacement that a page has been updated to already
export const LIBRARY_REFERENCE = /https:\/\/cdn\.jsdelivr\.net\/(?:gh\/nearprotocol\/near-api-js|npm\/near-api-js-compat@[^/"']+)\/dist\/near-api-js(?:\.min)?\.js/;
// The library replaces this deprecated endpoint, but /shaderdemo1 calls it without using the library
export const OLD_RPC_FETCH = 'fetch("https://rpc.mainnet.near.org"';
export const NEW_RPC_FETCH = 'fetch("https://rpc.mainnet.fastnear.com"';
// Updated in a transaction of its own, since login, a cheap purchase and logout can all be tried on this page
export const FIRST_PAGE = '/musicspacetrail.html';
export const GAS_PER_UPLOAD_TGAS = 30;

export function preparePages(snapshot, libraryUrl) {
    return Object.entries(snapshot.web).flatMap(([path, base64]) => {
        const original = Buffer.from(base64, 'base64');
        // latin1 maps every byte to one character, so that all other bytes are left untouched
        const content = original.toString('latin1');
        const [reference] = content.match(LIBRARY_REFERENCE) || [];
        const usesLibrary = Boolean(reference);
        const [from, to] = usesLibrary ? [reference, libraryUrl] : [OLD_RPC_FETCH, NEW_RPC_FETCH];
        const parts = content.split(from);
        if (parts.length === 1) return [];
        if (parts.length !== 2) throw new Error(`Expected one reference to replace in ${path}`);
        return [{ path, original, usesLibrary, from, to, updated: Buffer.from(parts.join(to), 'latin1') }];
    });
}

export const splitTransactions = (pages) => [
    pages.filter(({ path }) => path === FIRST_PAGE),
    pages.filter(({ path }) => path !== FIRST_PAGE)
];

const fileName = (path) => path === '/' ? 'root' : path.slice(1).replace(/[^a-z0-9.]/gi, '_');

export const nearCommand = (contract, argFiles) => [
    `near transaction construct-transaction ${contract} receiver-id ${contract}`,
    ...argFiles.map((file) => `add-action function-call upload_web_content file-args ${file} ` +
        `prepaid-gas '${GAS_PER_UPLOAD_TGAS}.0 Tgas' attached-deposit '0 NEAR'`),
    'skip network-config mainnet'
].join(' \\\n  ');

async function main(libraryUrl) {
    if (!/^https:\/\/\S+\.js$/.test(libraryUrl || '')) throw new Error('Usage: prepare-pages.mjs <https url of the library>');
    const snapshot = JSON.parse(await readFile('.onchain/snapshot.json', 'utf8'));
    const pages = preparePages(snapshot, libraryUrl);
    await rm('pages-out', { recursive: true, force: true });
    await mkdir('pages-out/args', { recursive: true });

    const write = async (kind, list) => Promise.all(list.map(async (page) => {
        const file = `args/${kind}_${fileName(page.path)}.json`;
        await writeFile(`pages-out/${file}`, JSON.stringify({ filename: page.path, contentbase64: page[kind].toString('base64') }));
        return file;
    }));
    const script = (command) => `#!/bin/sh\n# near-cli-rs asks how to sign before anything is sent\ncd "$(dirname "$0")" || exit 1\n${command}\n`;
    const [first, rest] = splitTransactions(pages);
    await writeFile('pages-out/1-first-page.sh', script(nearCommand(snapshot.contract, await write('updated', first))));
    await writeFile('pages-out/2-remaining-pages.sh', script(nearCommand(snapshot.contract, await write('updated', rest))));
    await writeFile('pages-out/rollback.sh', script(nearCommand(snapshot.contract, await write('original', pages))));
    pages.forEach(({ path, updated }) => console.log(`${path === FIRST_PAGE ? 1 : 2}  ${path}  ${updated.length} bytes`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv[2]);
