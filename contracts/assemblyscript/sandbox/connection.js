const nearAPI = require('near-api-js');

const { networkId, nodeUrl, contractName, keys } = JSON.parse(process.env.SANDBOX);

// Connects with a key store that has the key of the contract account, which funds the test accounts
async function connectSandbox() {
  const keyStore = new nearAPI.keyStores.InMemoryKeyStore();
  await keyStore.setKey(networkId, contractName, nearAPI.KeyPair.fromString(keys[process.env.JEST_WORKER_ID - 1]));
  const near = await nearAPI.connect({ deps: { keyStore }, nodeUrl, networkId });
  return { near, keyStore };
}

module.exports = { connectSandbox, contractName, networkId };
