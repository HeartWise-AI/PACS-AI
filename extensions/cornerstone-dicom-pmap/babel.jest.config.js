// Jest-only. The package babel.config.js puts @babel/preset-typescript inside the
// preset-env entry, so the package's own TypeScript does not parse under Jest.
module.exports = {
  sourceType: 'unambiguous',
  presets: [
    ['@babel/preset-env', { modules: 'commonjs', targets: { node: 'current' } }],
    ['@babel/preset-react', { runtime: 'classic' }],
    '@babel/preset-typescript',
  ],
  plugins: [
    '@babel/plugin-transform-class-properties',
    '@babel/plugin-transform-private-methods',
    '@babel/plugin-transform-private-property-in-object',
    '@babel/plugin-transform-class-static-block',
    '@babel/plugin-syntax-dynamic-import',
    'babel-plugin-transform-import-meta',
  ],
};
