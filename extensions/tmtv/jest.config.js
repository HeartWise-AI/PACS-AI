const base = require('../../jest.config.base.js');

module.exports = {
  ...base,
  displayName: '@ohif/extension-tmtv',
  moduleNameMapper: {
    ...base.moduleNameMapper,
    '^@ohif/core$': '<rootDir>/../../platform/core/src',
    '^@ohif/core/(.*)$': '<rootDir>/../../platform/core/src/$1',
  },
};
