const base = require('near-api-js/lib/browser-index');
const { NearConnector } = require('@hot-labs/near-connect');
const { convertAction } = require('./actions');

// Limits what the local key can spend on gas. The network reserves 0.3 NEAR for a call with 300 Tgas, which
// legacy apps use, so the 0.25 NEAR that wallets give by default is not enough to sign those without the wallet.
const KEY_ALLOWANCE = base.utils.format.parseNearAmount('1');

const connectors = {};

// Created on first use, so that pages which only read from the chain don't load the wallet manifest.
function getConnector(networkId) {
    const network = networkId === 'testnet' ? 'testnet' : 'mainnet';
    if (!connectors[network]) {
        connectors[network] = new NearConnector({ network, autoConnect: false });
    }
    return connectors[network];
}

const never = () => new Promise(() => {});

// Legacy apps expect the wallet to leave the page and come back to a freshly loaded one.
function returnToPage(url, params = {}) {
    const target = new URL(url || window.location.href, window.location.href);
    ['transactionHashes', 'errorCode', 'errorMessage'].forEach((name) => target.searchParams.delete(name));
    Object.entries(params).forEach(([name, value]) => target.searchParams.set(name, value));

    const withoutHash = (href) => href.split('#')[0];
    if (withoutHash(target.href) === withoutHash(window.location.href)) {
        window.history.replaceState({}, document.title, target.href);
        window.location.reload();
    } else {
        window.location.assign(target.href);
    }
    return never();
}

function returnWithError(url, error) {
    const message = (error && error.message) || String(error);
    console.error('Wallet request failed:', error);
    const rejected = /reject|cancel|closed|denied/i.test(message);
    return returnToPage(url, { errorCode: rejected ? 'userRejected' : 'unknown', errorMessage: message });
}

class WalletConnection extends base.WalletConnection {
    async requestSignIn(contractIdOrOptions = {}, title, successUrl, failureUrl) {
        const options = typeof contractIdOrOptions === 'string'
            ? { contractId: contractIdOrOptions, successUrl, failureUrl }
            : contractIdOrOptions;
        // Apps may call functionCall without waiting for the sign in, so expose it for account() to wait on.
        this._pendingSignIn = this._signInWithConnector(options);
        return this._pendingSignIn;
    }

    async _signInWithConnector({ contractId, methodNames, successUrl, failureUrl }) {
        try {
            const connectOptions = {};
            let keyPair;
            if (contractId) {
                // Throws if the contract account does not exist, like near-api-js does
                await (await this._near.account(contractId)).state();
                keyPair = base.KeyPair.fromRandom('ed25519');
                connectOptions.addFunctionCallKey = {
                    contractId,
                    publicKey: keyPair.getPublicKey().toString(),
                    allowMethods: methodNames && methodNames.length
                        ? { anyMethod: false, methodNames }
                        : { anyMethod: true },
                    gasAllowance: { kind: 'limited', amount: KEY_ALLOWANCE }
                };
            }
            const wallet = await getConnector(this._networkId).connect(connectOptions);
            const [{ accountId }] = await wallet.getAccounts();
            if (keyPair) await this._keyStore.setKey(this._networkId, accountId, keyPair);

            this._authData = { accountId, allKeys: keyPair ? [keyPair.getPublicKey().toString()] : [] };
            window.localStorage.setItem(this._authDataKey, JSON.stringify(this._authData));
        } catch (error) {
            return returnWithError(failureUrl, error);
        }
        return returnToPage(successUrl);
    }

    signOut() {
        super.signOut();
        // The page often reloads right after signing out, so callers can wait for the wallet.
        return getConnector(this._networkId).disconnect().catch(() => {});
    }

    account() {
        if (!this._connectedAccount) {
            this._connectedAccount = new ConnectedWalletAccount(this, this._near.connection, this._authData.accountId);
        }
        return this._connectedAccount;
    }

    async _connectedWallet() {
        const connector = getConnector(this._networkId);
        // There is no connected wallet for sessions that were created with the old web wallet
        const wallet = await connector.getConnectedWallet().then((c) => c.wallet).catch(() => connector.connect());
        const accounts = await wallet.getAccounts();
        const accountId = this.getAccountId();
        if (!accounts.some((account) => account.accountId === accountId)) {
            await connector.disconnect(wallet).catch(() => {});
            throw new Error(`Signed in as ${accountId}, but the wallet is using ${accounts.map((a) => a.accountId).join(', ')}`);
        }
        return wallet;
    }

    async _requestSignTransactions({ transactions, callbackUrl }) {
        let hashes;
        try {
            const wallet = await this._connectedWallet();
            const signerId = this.getAccountId();
            const requests = transactions.map(({ receiverId, actions }) => ({ receiverId, actions: actions.map(convertAction) }));
            const outcomes = requests.length === 1
                ? [await wallet.signAndSendTransaction({ signerId, ...requests[0] })]
                : await wallet.signAndSendTransactions({ signerId, transactions: requests });
            const failed = outcomes.find((outcome) => outcome.status && outcome.status.Failure);
            if (failed) throw new Error(JSON.stringify(failed.status.Failure));
            hashes = outcomes.map((outcome) => outcome.transaction_outcome ? outcome.transaction_outcome.id : outcome.transaction.hash);
        } catch (error) {
            return returnWithError(callbackUrl, error);
        }
        return returnToPage(callbackUrl, { transactionHashes: hashes.join(',') });
    }
}

class ConnectedWalletAccount extends base.ConnectedWalletAccount {
    async _signAndSendTransaction({ receiverId, actions, walletMeta, walletCallbackUrl }) {
        await this.walletConnection._pendingSignIn;
        if (!this.accountId) throw new Error('Not signed in');

        if (await this._localKeyCanSign(receiverId, actions)) {
            try {
                return await base.Account.prototype.signAndSendTransaction.call(this, { receiverId, actions });
            } catch (e) {
                if (e.type !== 'NotEnoughAllowance') throw e;
            }
        }
        return this.walletConnection.requestSignTransactions({
            transactions: [{ receiverId, actions }],
            meta: walletMeta,
            callbackUrl: walletCallbackUrl
        });
    }

    async _localKeyCanSign(receiverId, actions) {
        const { signer, networkId } = this.connection;
        const localKey = await signer.getPublicKey(this.accountId, networkId);
        if (!localKey) return false;
        const accessKey = (await this.getAccessKeys()).find((key) => key.public_key === localKey.toString());
        return !!accessKey && this.accessKeyMatchesTransaction(accessKey, receiverId, actions);
    }
}

module.exports = { WalletConnection, WalletAccount: WalletConnection, ConnectedWalletAccount };
