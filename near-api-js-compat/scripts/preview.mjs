// Serves the downloaded pages with the local build of the library, for trying real wallets on mainnet
// before anything is published. Transactions approved here are real.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { preparePages } from './prepare-pages.mjs';

const LIBRARY = '/near-api-js-compat.js';
const port = Number(process.env.PORT || 8765);
const snapshot = JSON.parse(await readFile('.onchain/snapshot.json', 'utf8'));
const files = new Map(Object.entries(snapshot.web).map(([path, base64]) => [path, Buffer.from(base64, 'base64')]));
const pages = preparePages(snapshot, LIBRARY);
pages.forEach(({ path, updated }) => files.set(path, updated));

createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const body = pathname === LIBRARY ? await readFile('dist/near-api-js.js') : files.get(pathname);
    response.writeHead(body ? 200 : 404, { 'content-type': `${pathname.endsWith('.js') ? 'application/javascript' : 'text/html'}; charset=UTF-8` });
    response.end(body || 'not found');
}).listen(port, '127.0.0.1', () => pages.forEach(({ path }) => console.log(`http://localhost:${port}${path}`)));
