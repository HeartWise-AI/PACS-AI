const base = require('../../jest.config.base.js');
const pkg = require('./package');

module.exports = {
  ...base,
  displayName: pkg.name,
  // Our tests are .test.{js,jsx,ts,tsx}; upstream's base config matches .js and .ts only.
  testMatch: ['<rootDir>/src/**/*.test.{js,jsx,ts,tsx}'],
  // Jest 29.7.0's runner shadows its test-path parameter with `for (const path of
  // setupFiles)`. On Node 24.22.2 that makes the setup file run as the test, so
  // every suite reports no tests. Load the encoder after the runner instead.
  setupFiles: [],
  setupFilesAfterEnv: [require('path').join(__dirname, '../../jest.textEncoder.js')],
};
