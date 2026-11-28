import React, { useEffect, useState } from 'react';
import { Modal, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import { useTheme } from '../../app/theme/ThemeProvider';
import { AppText, Button, IconButton } from './primitives';

export function TextField(
  props: TextInputProps & { label?: string; error?: string | null },
): React.JSX.Element {
  const { colors, radius, spacing } = useTheme();
  const { label, error, style, ...rest } = props;
  return (
    <View style={{ marginVertical: spacing.xs }}>
      {label ? (
        <AppText variant="caption" muted style={{ marginBottom: 4 }}>
          {label}
        </AppText>
      ) : null}
      <TextInput
        placeholderTextColor={colors.textMuted}
        accessibilityLabel={label ?? rest.placeholder}
        {...rest}
        style={[
          styles.field,
          {
            color: colors.text,
            backgroundColor: colors.surfaceAlt,
            borderRadius: radius.md,
            paddingHorizontal: spacing.md,
            borderColor: error ? colors.danger : 'transparent',
          },
          style,
        ]}
      />
      {error ? (
        <AppText variant="caption" color={colors.danger} style={{ marginTop: 2 }}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

export function ProgressBar({
  value,
  testID,
}: {
  value: number;
  testID?: string;
}): React.JSX.Element {
  const { colors, radius } = useTheme();
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct * 100) }}
      style={[styles.track, { backgroundColor: colors.surfaceAlt, borderRadius: radius.pill }]}
    >
      <View
        style={{
          width: `${pct * 100}%`,
          backgroundColor: colors.secondary,
          borderRadius: radius.pill,
          height: '100%',
        }}
      />
    </View>
  );
}

export function Stepper({
  label,
  value,
  step,
  min,
  max,
  format,
  onChange,
}: {
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}): React.JSX.Element {
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return (
    <View style={styles.stepper}>
      <AppText variant="bodyStrong" style={styles.flex}>
        {label}
      </AppText>
      <IconButton
        icon={Minus}
        label={`Decrease ${label}`}
        disabled={value <= min}
        onPress={() => onChange(round(Math.max(min, value - step)))}
      />
      <AppText
        style={styles.value}
        accessibilityLabel={`${label} ${format ? format(value) : value}`}
      >
        {format ? format(value) : String(value)}
      </AppText>
      <IconButton
        icon={Plus}
        label={`Increase ${label}`}
        disabled={value >= max}
        onPress={() => onChange(round(Math.min(max, value + step)))}
      />
    </View>
  );
}

/** Cross-platform text prompt (Alert.prompt is iOS-only). */
export function PromptDialog({
  visible,
  title,
  initialValue,
  placeholder,
  confirmLabel,
  maxLength,
  validate,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  initialValue: string;
  placeholder?: string;
  confirmLabel: string;
  maxLength?: number;
  validate?: (v: string) => string | null;
  onCancel: () => void;
  onConfirm: (v: string) => void;
}): React.JSX.Element {
  const { colors, radius, spacing } = useTheme();
  const [value, setValue] = useState(initialValue);
  useEffect(() => {
    if (visible) {
      setValue(initialValue);
    }
  }, [visible, initialValue]);
  const error = validate ? validate(value) : value.trim() ? null : 'Required';
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.dialog,
            { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
          ]}
        >
          <AppText variant="title">{title}</AppText>
          <TextField
            autoFocus
            value={value}
            onChangeText={setValue}
            placeholder={placeholder}
            maxLength={maxLength}
            multiline
            error={value.length > 0 ? error : null}
          />
          <View style={[styles.row, { marginTop: spacing.md, gap: spacing.sm }]}>
            <Button kind="ghost" label="Cancel" onPress={onCancel} style={styles.flex} />
            <Button
              label={confirmLabel}
              disabled={!!error}
              onPress={() => onConfirm(value.trim())}
              style={styles.flex}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 44, fontSize: 15, borderWidth: 1, paddingVertical: 10 },
  track: { height: 8, width: '100%', overflow: 'hidden' },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  value: { minWidth: 56, textAlign: 'center' },
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  dialog: {},
  row: { flexDirection: 'row' },
});
