import React from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../../app/theme/ThemeProvider';

/** Standard screen container. Headers come from the navigator, so only side/bottom padding here. */
export function Screen({
  children,
  scroll,
  style,
  testID,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): React.JSX.Element {
  const { colors, spacing } = useTheme();
  if (scroll) {
    return (
      <ScrollView
        testID={testID}
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={[{ padding: spacing.lg, paddingBottom: spacing.xxl }, style]}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    );
  }
  return (
    <View testID={testID} style={[styles.fill, { backgroundColor: colors.background }, style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
