import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../app/theme/ThemeProvider';
import { MIN_TOUCH } from '../../app/theme/tokens';
import { showHint } from '../feedback/hint';

type TextVariant = 'caption' | 'body' | 'bodyStrong' | 'title' | 'headline' | 'mono';

export function AppText({
  variant = 'body',
  muted,
  color,
  style,
  ...rest
}: TextProps & { variant?: TextVariant; muted?: boolean; color?: string }): React.JSX.Element {
  const theme = useTheme();
  return (
    <Text
      {...rest}
      style={[
        theme.typography[variant],
        { color: color ?? (muted ? theme.colors.textMuted : theme.colors.text) },
        style,
      ]}
    />
  );
}

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  label,
  onPress,
  kind = 'primary',
  icon: Icon,
  disabled,
  loading,
  style,
  accessibilityHint,
  testID,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: LucideIcon;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
  testID?: string;
}): React.JSX.Element {
  const { colors, radius, spacing } = useTheme();
  const bg =
    kind === 'primary'
      ? colors.primary
      : kind === 'danger'
      ? colors.danger
      : kind === 'secondary'
      ? colors.accent
      : 'transparent';
  const fg = kind === 'primary' || kind === 'danger' ? colors.textInverse : colors.accentText;
  const isDisabled = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!isDisabled, busy: !!loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderRadius: radius.md,
          paddingHorizontal: spacing.lg,
          opacity: isDisabled ? 0.5 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {Icon ? <Icon size={18} color={fg} /> : null}
          <AppText
            variant="bodyStrong"
            color={fg}
            style={Icon ? { marginLeft: spacing.sm } : undefined}
          >
            {label}
          </AppText>
        </>
      )}
    </Pressable>
  );
}

export function IconButton({
  icon: Icon,
  label,
  onPress,
  disabled,
  color,
  size = 22,
  testID,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  color?: string;
  size?: number;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      hitSlop={4}
      disabled={disabled}
      onPress={onPress}
      onLongPress={() => showHint(label)}
      style={({ pressed }) => [styles.iconButton, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}
    >
      <Icon size={size} color={color ?? colors.text} />
    </Pressable>
  );
}

export function Card({
  children,
  style,
  testID,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): React.JSX.Element {
  const { colors, radius, spacing } = useTheme();
  return (
    <View
      testID={testID}
      style={[
        {
          backgroundColor: colors.surface,
          borderRadius: radius.lg,
          padding: spacing.lg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Badge({
  label,
  tone = 'neutral',
  icon: Icon,
  testID,
}: {
  label: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  icon?: LucideIcon;
  testID?: string;
}): React.JSX.Element {
  const { colors, radius, spacing } = useTheme();
  const fg =
    tone === 'success'
      ? colors.success
      : tone === 'warning'
      ? colors.warning
      : tone === 'danger'
      ? colors.danger
      : tone === 'info'
      ? colors.info
      : colors.textMuted;
  return (
    <View
      testID={testID}
      accessibilityLabel={label}
      style={[
        styles.badge,
        { borderColor: fg, borderRadius: radius.pill, paddingHorizontal: spacing.sm },
      ]}
    >
      {Icon ? <Icon size={12} color={fg} /> : null}
      <AppText variant="caption" color={fg} style={Icon ? { marginLeft: 4 } : undefined}>
        {label}
      </AppText>
    </View>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  testID,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
  testID?: string;
}): React.JSX.Element {
  const { colors, spacing } = useTheme();
  return (
    <View testID={testID} style={[styles.empty, { padding: spacing.xl }]}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.accent }]}>
        <Icon size={28} color={colors.accentText} />
      </View>
      <AppText variant="title" style={{ marginTop: spacing.lg, textAlign: 'center' }}>
        {title}
      </AppText>
      <AppText muted style={{ marginTop: spacing.sm, textAlign: 'center' }}>
        {description}
      </AppText>
      {action ? <View style={{ marginTop: spacing.xl }}>{action}</View> : null}
    </View>
  );
}

export function SectionHeader({ title }: { title: string }): React.JSX.Element {
  const { spacing } = useTheme();
  return (
    <AppText
      variant="caption"
      muted
      accessibilityRole="header"
      style={{
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        marginTop: spacing.xl,
        marginBottom: spacing.sm,
      }}
    >
      {title}
    </AppText>
  );
}

export function ToggleRow({
  label,
  description,
  value,
  onValueChange,
  disabled,
  testID,
}: {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { colors, spacing } = useTheme();
  return (
    <View style={[styles.row, { paddingVertical: spacing.sm }]}>
      <View style={styles.rowText}>
        <AppText variant="bodyStrong">{label}</AppText>
        {description ? (
          <AppText variant="caption" muted>
            {description}
          </AppText>
        ) : null}
      </View>
      <Switch
        testID={testID}
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ true: colors.secondary, false: colors.border }}
        thumbColor={colors.surface}
      />
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  testID,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  testID?: string;
}): React.JSX.Element {
  const { colors, radius } = useTheme();
  return (
    <View
      testID={testID}
      accessibilityRole="radiogroup"
      style={[styles.segmented, { backgroundColor: colors.surfaceAlt, borderRadius: radius.md }]}
    >
      {options.map(o => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={o.label}
            onPress={() => onChange(o.value)}
            style={[
              styles.segment,
              {
                borderRadius: radius.sm,
                backgroundColor: selected ? colors.surface : 'transparent',
              },
            ]}
          >
            <AppText variant={selected ? 'bodyStrong' : 'body'} muted={!selected}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function KeyValue({
  label,
  value,
  valueStyle,
}: {
  label: string;
  value: string;
  valueStyle?: TextStyle;
}): React.JSX.Element {
  return (
    <View style={styles.kv}>
      <AppText muted variant="caption">
        {label}
      </AppText>
      <AppText variant="body" style={valueStyle} selectable>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButton: {
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingVertical: 2,
    alignSelf: 'flex-start',
  },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: MIN_TOUCH },
  rowText: { flex: 1, paddingRight: 12 },
  segmented: { flexDirection: 'row', padding: 4 },
  segment: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  kv: { paddingVertical: 6 },
});
