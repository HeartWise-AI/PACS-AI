const base = require('../../jest.config.base.js');

module.exports = {
  ...base,
  moduleNameMapper: {
    '^@cornerstonejs/tools/segmentation$':
      '<rootDir>/../../node_modules/@cornerstonejs/tools/dist/esm/stateManagement/segmentation/index.js',
    ...base.moduleNameMapper,
    '^@ohif/extension-default$': '<rootDir>/../../extensions/default/src/index.ts',
    '^@ohif/core/src$': '<rootDir>/../../platform/core/src/index.ts',
    '^@ohif/core/src/(.*)$': '<rootDir>/../../platform/core/src/$1',
    '@ohif/(.*)': '<rootDir>/../../platform/$1/src',
    '^@state$': '<rootDir>/../../platform/app/src/state/index.js',
  },
  testMatch: [
    '<rootDir>/src/**/*.test.js',
    '<rootDir>/src/**/*.test.ts',
    '<rootDir>/src/**/*.test.tsx',
  ],
  // rootDir: "../.."
  // testMatch: [
  //   //`<rootDir>/platform/${pack.name}/**/*.spec.js`
  //   "<rootDir>/platform/app/**/*.test.js"
  // ]
};
