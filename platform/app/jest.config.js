const base = require('../../jest.config.base.js');
const pkg = require('./package');

module.exports = {
  ...base,
  displayName: pkg.name,
  // PACS-AI route tests are .test.tsx. The shared base config matches .js and .ts only.
  testMatch: ['<rootDir>/src/**/*.test.{js,jsx,ts,tsx}'],
  moduleNameMapper: {
    ...base.moduleNameMapper,
    '^@ohif/core$': '<rootDir>/../core/src/index.ts',
    '^@ohif/core/(.*)$': '<rootDir>/../core/src/$1',
    '^@state$': '<rootDir>/src/state',
    '^@components/(.*)$': '<rootDir>/src/components/$1',
    '^@hooks/(.*)$': '<rootDir>/src/hooks/$1',
    '^@routes/(.*)$': '<rootDir>/src/routes/$1',
  },
  setupFilesAfterEnv: ['<rootDir>/src/__tests__/globalSetup.js'],
  // rootDir: "../.."
  // testMatch: [
  //   //`<rootDir>/platform/${pack.name}/**/*.spec.js`
  //   "<rootDir>/platform/app/**/*.test.js"
  // ]
};
