import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const shim = (name) => `${root}src/${name}`;

await Promise.all([false, true].map((minify) => build({
    absWorkingDir: root,
    entryPoints: ['src/index.js'],
    outfile: `dist/near-api-js${minify ? '.min' : ''}.js`,
    bundle: true,
    minify,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    define: { global: 'window' },
    inject: [shim('buffer-shim.js')],
    alias: { 'node-fetch': shim('fetch-shim.js') },
    legalComments: 'eof',
    logLevel: 'info'
})));
