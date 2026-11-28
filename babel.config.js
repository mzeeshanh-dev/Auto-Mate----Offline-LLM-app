module.exports = {
  presets: ['module:@react-native/babel-preset'],
  // react-native-worklets/plugin must be listed last (required by Reanimated 4 / worklets).
  // export-namespace-from: zod v4 ships `export * as core from ...`, which the RN preset does not transform
  // in release bundling (Metro fails with "Export namespace should be first transformed").
  plugins: ['@babel/plugin-transform-export-namespace-from', 'react-native-worklets/plugin'],
};
