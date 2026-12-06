const base = require('../../jest.config.base.js');

module.exports = {
  ...base,
  displayName: '@ohif/extension-dicom-microscopy',
  testMatch: ['<rootDir>/src/DicomMicroscopyViewport.imageType.test.jsx'],
  transformIgnorePatterns: ['/node_modules/'],
  moduleNameMapper: {
    ...base.moduleNameMapper,
    '^@ohif/extension-default$': '<rootDir>/../default/src/index.ts',
    '^@ohif/extension-default/(.*)$': '<rootDir>/../default/src/$1',
    '^@ohif/core/src/(.*)$': '<rootDir>/../../platform/core/src/$1',
    '^@ohif/([^/]+)/src/(.*)$': '<rootDir>/../../platform/$1/src/$2',
    '^@ohif/(.*)$': '<rootDir>/../../platform/$1/src',
  },
  transform: {
    '^.+\\.[jt]sx?$': [
      'babel-jest',
      {
        babelrc: false,
        configFile: false,
        presets: [
          ['@babel/preset-env', { modules: 'commonjs', targets: { node: 'current' } }],
          ['@babel/preset-react', { runtime: 'automatic' }],
          '@babel/preset-typescript',
        ],
        plugins: ['@babel/plugin-transform-class-properties'],
      },
    ],
  },
};
