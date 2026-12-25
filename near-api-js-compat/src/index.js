const base = require('near-api-js/lib/browser-index');
const wallet = require('./wallet');

// Deprecated endpoints that legacy apps have hardcoded
const REPLACED_RPC_URLS = {
    'https://rpc.mainnet.near.org': 'https://rpc.mainnet.fastnear.com',
    'https://rpc.testnet.near.org': 'https://rpc.testnet.fastnear.com'
};

const connect = (config) => {
    const nodeUrl = (config.nodeUrl || '').replace(/\/+$/, '');
    return base.connect({ ...config, nodeUrl: REPLACED_RPC_URLS[nodeUrl] || config.nodeUrl });
};

window.nearApi = { ...base, ...wallet, connect };
window.Buffer = Buffer;
