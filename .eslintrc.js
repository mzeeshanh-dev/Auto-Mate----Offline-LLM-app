module.exports = {
  root: true,
  extends: '@react-native',
  ignorePatterns: ['proxy/**', 'coverage/**', 'android/**', 'ios/**'],
  rules: {
    '@typescript-eslint/no-explicit-any': 'error',
    'no-console': ['error', { allow: ['warn', 'error'] }],
    'react-native/no-inline-styles': 'off',
    'react/no-unstable-nested-components': ['warn', { allowAsProps: true }],
    // `void promise` marks intentionally un-awaited calls (errors handled inside the service).
    'no-void': 'off',
  },
  overrides: [
    {
      files: ['tests/**', '**/__tests__/**'],
      env: { jest: true },
      // Security tests intentionally use dangerous URL schemes as inputs.
      rules: { 'no-script-url': 'off' },
    },
  ],
};
