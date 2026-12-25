module.exports = {
  ...require('../../../jest.config'),
  rootDir: __dirname,
  globalSetup: './setup.js',
  globalTeardown: './teardown.js',
  maxWorkers: 3,
};
