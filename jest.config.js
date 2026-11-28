module.exports = {
  preset: '@react-native/jest-preset',
  roots: ['<rootDir>/tests'],
  setupFiles: ['<rootDir>/tests/setup/jest.setup.ts'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation|lucide-react-native|react-native-svg|react-native-markdown-display|@op-engineering|react-native-reanimated|react-native-worklets)/)',
  ],
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/**/*.d.ts'],
  coverageDirectory: 'coverage',
  // Screen tests render real navigation/RN modules; a cold transform cache can exceed Jest's 5 s default.
  testTimeout: 20000,
};
