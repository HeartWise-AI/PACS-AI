const base = require('../../jest.config.base.js');

module.exports = {
  ...base,
  displayName: '@ohif/extension-cornerstone-dicom-pmap',
  testMatch: ['<rootDir>/src/**/*.test.{js,jsx,ts,tsx}'],
  // The repo base config transforms every file, including Jest itself, and the
  // test Babel env cannot parse private methods in current Jest.
  transformIgnorePatterns: [
    '/node_modules/(?!(query-string|decode-uri-component|split-on-first|filter-obj)/)',
  ],
  transform: {
    '^.+\\.[jt]sx?$': [
      'babel-jest',
      { configFile: require('path').join(__dirname, 'babel.jest.config.js') },
    ],
  },
  moduleNameMapper: {
    ...base.moduleNameMapper,
    '^@ohif/ui-next$': '<rootDir>/../../platform/ui-next/src/index.ts',
    '^@ohif/ui-next/(.*)$': '<rootDir>/../../platform/ui-next/$1',
    '^@ohif/extension-default$': '<rootDir>/../../extensions/default/src/index.ts',
    '^@ohif/core$': '<rootDir>/../../platform/core/src/index.ts',
    '^@ohif/i18n$': '<rootDir>/../../platform/i18n/src/index.js',
    '^@ohif/([^/]+)/src/(.*)$': '<rootDir>/../../platform/$1/src/$2',
  },
};
