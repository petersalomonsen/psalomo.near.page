const { readFileSync } = require('fs');
const { join } = require('path');
const { Sandbox, DEFAULT_ACCOUNT_ID, DEFAULT_PRIVATE_KEY } = require('near-sandbox');

// Starts a local NEAR node, and deploys the contract that was built from the sources
module.exports = async ({ maxWorkers }) => {
  const code = readFileSync(join(__dirname, '../build/release/main.wasm'));
  const sandbox = await Sandbox.start({});
  global.__SANDBOX__ = sandbox;
  try {
    // Loaded after the sandbox has started, because near-api-js replaces the global fetch
    const { connect, KeyPair, keyStores } = require('near-api-js');
    const networkId = 'sandbox';
    const contractName = `nft.${DEFAULT_ACCOUNT_ID}`;
    // The test files run in parallel, and need a key each to not use the same nonces
    const keys = Array.from({ length: maxWorkers }, () => KeyPair.fromRandom('ed25519'));

    const keyStore = new keyStores.InMemoryKeyStore();
    await keyStore.setKey(networkId, DEFAULT_ACCOUNT_ID, KeyPair.fromString(DEFAULT_PRIVATE_KEY));
    await keyStore.setKey(networkId, contractName, keys[0]);
    const near = await connect({ deps: { keyStore }, nodeUrl: sandbox.rpcUrl, networkId });
    const master = await near.account(DEFAULT_ACCOUNT_ID);
    await master.createAndDeployContract(contractName, keys[0].getPublicKey(), code, '1000000000000000000000000000');
    const contract = await near.account(contractName);
    for (const key of keys.slice(1)) await contract.addKey(key.getPublicKey());

    // Passed on to the test files, since this version of Jest can't load near-sandbox in them
    process.env.SANDBOX = JSON.stringify({ networkId, nodeUrl: sandbox.rpcUrl, contractName, keys: keys.map(String) });
  } catch (e) {
    await sandbox.tearDown();
    throw e;
  }
};
