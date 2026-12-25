import { existsSync } from 'node:fs';
import nearApi from 'near-api-js/lib/browser-index.js';
import { Sandbox } from 'near-sandbox';
import { preparePages, splitTransactions, GAS_PER_UPLOAD_TGAS } from '../scripts/prepare-pages.mjs';
import { LIBRARY_URL, TRADED_TOKEN_PRICE, connectAccount, restoreContract, snapshot } from './chain.mjs';

export default async function () {
    if (!existsSync('.onchain/snapshot.json')) throw new Error('Run "npm run snapshot" first');
    if (!existsSync('dist/near-api-js.js')) throw new Error('Run "npm run build" first');
    const sandbox = await Sandbox.start({});
    try {
        const onchain = snapshot();
        // The tests buy these, and their prices on mainnet can change at any time
        const tokens = onchain.tokens.map((token) => ['1', '14'].includes(token.id) ? { ...token, price: TRADED_TOKEN_PRICE } : token);
        await restoreContract(sandbox.rpcUrl, { ...onchain, tokens });

        // Rehearse the real page update: one transaction for the first page, and one with all the others
        const contract = await connectAccount(onchain.contract, sandbox.rpcUrl);
        const uploads = [];
        for (const pages of splitTransactions(preparePages(onchain, LIBRARY_URL))) {
            const actions = pages.map(({ path, updated }) => nearApi.transactions.functionCall(
                'upload_web_content', { filename: path, contentbase64: updated.toString('base64') },
                `${GAS_PER_UPLOAD_TGAS}000000000000`, '0'));
            const { transaction_outcome, receipts_outcome } = await contract.signAndSendTransaction({ receiverId: onchain.contract, actions });
            uploads.push({
                pages: pages.map(({ path }) => path),
                gas: [transaction_outcome, ...receipts_outcome].reduce((sum, { outcome }) => sum + outcome.gas_burnt, 0)
            });
        }
        process.env.SANDBOX_RPC = sandbox.rpcUrl;
        process.env.UPLOADS = JSON.stringify(uploads);
    } catch (e) {
        await sandbox.tearDown();
        throw e;
    }
    return () => sandbox.tearDown();
}
