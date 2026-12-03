const baseConfig = require('./packages/config/eslint-preset.js');

module.exports = [
  ...baseConfig,
  {
    ignores: [
      'node_modules/**',
      '**/dist/**',
      '**/.turbo/**',
      '**/.next/**',
      '**/next-env.d.ts',
      'coverage/**',
    ],
  },
];
