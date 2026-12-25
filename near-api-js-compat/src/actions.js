// Converts near-api-js 0.x borsh action objects to the JSON format wallets receive from NEAR Connect.
function parseArgs(args) {
    const text = Buffer.from(args || []).toString('utf8');
    if (!text) return {};
    try {
        return JSON.parse(text);
    } catch (e) {
        throw new Error('Only JSON function call arguments can be sent to a wallet');
    }
}

const amount = (value) => (value || 0).toString();

function convertPermission(permission) {
    if (permission.fullAccess) return 'FullAccess';
    const { receiverId, allowance, methodNames } = permission.functionCall;
    return { receiverId, methodNames, ...(allowance ? { allowance: allowance.toString() } : {}) };
}

const converters = {
    createAccount: () => ({ type: 'CreateAccount' }),
    deployContract: ({ code }) => ({ type: 'DeployContract', params: { code } }),
    functionCall: ({ methodName, args, gas, deposit }) => ({
        type: 'FunctionCall',
        params: { methodName, args: parseArgs(args), gas: amount(gas), deposit: amount(deposit) }
    }),
    transfer: ({ deposit }) => ({ type: 'Transfer', params: { deposit: amount(deposit) } }),
    stake: ({ stake, publicKey }) => ({ type: 'Stake', params: { stake: amount(stake), publicKey: publicKey.toString() } }),
    addKey: ({ publicKey, accessKey }) => ({
        type: 'AddKey',
        params: { publicKey: publicKey.toString(), accessKey: { permission: convertPermission(accessKey.permission) } }
    }),
    deleteKey: ({ publicKey }) => ({ type: 'DeleteKey', params: { publicKey: publicKey.toString() } }),
    deleteAccount: ({ beneficiaryId }) => ({ type: 'DeleteAccount', params: { beneficiaryId } })
};

exports.convertAction = (action) => {
    const converter = converters[action.enum];
    if (!converter) throw new Error(`Unsupported action: ${action.enum}`);
    return converter(action[action.enum]);
};
