const base = require('../../jest.config.base.js');
const pkg = require('./package');

module.exports = {
  ...base,
  displayName: pkg.name,
  moduleNameMapper: {
    ...base.moduleNameMapper,
    '^@ohif/core$': '<rootDir>/../core/src/index.ts',
    '^@ohif/core/(.*)$': '<rootDir>/../core/src/$1',
  },
  setupFilesAfterEnv: [...base.setupFilesAfterEnv, '<rootDir>/src/__tests__/globalSetup.js'],
  // rootDir: "../.."
  // testMatch: [
  //   //`<rootDir>/platform/${pack.name}/**/*.spec.js`
  //   "<rootDir>/platform/app/**/*.test.js"
  // ]
};
