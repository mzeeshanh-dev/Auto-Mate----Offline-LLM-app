import React, { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { Globe, Send, Square } from 'lucide-react-native';
import { IconButton } from '../../../shared/components/primitives';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { MAX_MESSAGE_LENGTH } from '../types';

export function Composer({
  busy,
  disabled,
  researchAvailable,
  onSend,
  onStop,
}: {
  busy: boolean;
  disabled: boolean;
  researchAvailable: boolean;
  onSend: (text: string, forceResearch: boolean) => void;
  onStop: () => void;
}): React.JSX.Element {
  const { colors, spacing, radius } = useTheme();
  const [text, setText] = useState('');
  const [research, setResearch] = useState(false);
  const canSend = !disabled && !busy && text.trim().length > 0;

  const submit = (): void => {
    if (!canSend) {
      return;
    }
    onSend(text, research);
    setText('');
    setResearch(false);
  };

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.surface, borderTopColor: colors.border, padding: spacing.sm },
      ]}
    >
      {researchAvailable ? (
        <IconButton
          testID="toggle-research"
          icon={Globe}
          label={
            research ? 'Web research on for this message' : 'Research the web for this message'
          }
          color={research ? colors.secondary : colors.textMuted}
          onPress={() => setResearch(r => !r)}
          disabled={disabled}
        />
      ) : null}
      <TextInput
        testID="composer-input"
        accessibilityLabel="Message"
        style={[
          styles.input,
          {
            color: colors.text,
            backgroundColor: colors.surfaceAlt,
            borderRadius: radius.lg,
            paddingHorizontal: spacing.md,
          },
        ]}
        placeholder={disabled ? 'Install a model to start chatting' : 'Message Auto Mate'}
        placeholderTextColor={colors.textMuted}
        value={text}
        onChangeText={setText}
        editable={!disabled}
        multiline
        maxLength={MAX_MESSAGE_LENGTH}
      />
      {busy ? (
        <IconButton
          testID="stop-button"
          icon={Square}
          label="Stop generating"
          color={colors.danger}
          onPress={onStop}
        />
      ) : (
        <IconButton
          testID="send-button"
          icon={Send}
          label="Send message"
          color={colors.primary}
          onPress={submit}
          disabled={!canSend}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 140,
    paddingTop: 11,
    paddingBottom: 11,
    fontSize: 15,
  },
});
