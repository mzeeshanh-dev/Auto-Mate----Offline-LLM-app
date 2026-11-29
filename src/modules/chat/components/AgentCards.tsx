import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { Globe, ShieldCheck, Sparkles, WifiOff } from 'lucide-react-native';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { AppText, Button } from '../../../shared/components/primitives';
import type { ApprovalChoice, PendingAction } from '../services/ChatService';

/**
 * The assistant asks before it goes online. The exact query is shown, so the
 * user knows what leaves the phone (only the query, never the conversation).
 */
export function ApprovalCard({
  action,
  onChoose,
  compact,
}: {
  action: PendingAction;
  onChoose: (choice: ApprovalChoice) => void;
  compact?: boolean;
}): React.JSX.Element {
  const { colors, spacing, radius } = useTheme();
  return (
    <Animated.View
      entering={FadeInUp.springify().damping(16)}
      testID="approval-card"
      accessibilityLiveRegion="polite"
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.secondary,
          borderRadius: radius.lg,
          padding: spacing.md,
          margin: compact ? 0 : spacing.sm,
        },
      ]}
    >
      <View style={styles.row}>
        <View style={[styles.icon, { backgroundColor: colors.accent }]}>
          <Globe size={18} color={colors.accentText} />
        </View>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">Search the web for this?</AppText>
          <AppText variant="caption" muted>
            This needs up-to-date information. Only this search text leaves your phone:
          </AppText>
        </View>
      </View>
      <View style={[styles.query, { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm }]}>
        <AppText variant="caption" testID="approval-query" numberOfLines={2}>
          “{action.query}”
        </AppText>
      </View>
      <View style={[styles.actions, { gap: spacing.sm }]}>
        <Button
          testID="approve-once"
          label="Search"
          icon={Globe}
          onPress={() => onChoose('once')}
          style={styles.grow}
        />
        <Button
          testID="approve-always"
          kind="secondary"
          label="Always allow"
          icon={ShieldCheck}
          onPress={() => onChoose('always')}
          style={styles.grow}
        />
      </View>
      <Button
        testID="approve-decline"
        kind="ghost"
        label="Answer without searching"
        icon={WifiOff}
        onPress={() => onChoose('decline')}
      />
    </Animated.View>
  );
}

/** Tappable follow-up questions under the latest reply. */
export function SuggestionChips({
  suggestions,
  onPick,
}: {
  suggestions: readonly string[];
  onPick: (text: string) => void;
}): React.JSX.Element | null {
  const { colors } = useTheme();
  if (suggestions.length === 0) {
    return null;
  }
  return (
    <View style={styles.chips} testID="suggestions">
      {suggestions.map((s, i) => (
        <Animated.View
          key={s}
          entering={FadeInDown.delay(80 * i)
            .springify()
            .damping(16)}
        >
          <Pressable
            testID={`followup-${i}`}
            accessibilityRole="button"
            accessibilityLabel={s}
            onPress={() => onPick(s)}
            style={({ pressed }) => [
              styles.chip,
              {
                backgroundColor: pressed ? colors.accent : colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <Sparkles size={13} color={colors.secondary} />
            <AppText variant="caption">{s}</AppText>
          </Pressable>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  query: { paddingHorizontal: 10, paddingVertical: 8 },
  actions: { flexDirection: 'row' },
  grow: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6, marginBottom: 4 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
