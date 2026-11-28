import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { ArrowUp, Globe, Mic, Square } from 'lucide-react-native';
import { IconButton } from '../../../shared/components/primitives';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { MAX_MESSAGE_LENGTH } from '../types';

export function Composer({
  busy,
  disabled,
  researchAvailable,
  onSend,
  onStop,
  onVoice,
}: {
  busy: boolean;
  disabled: boolean;
  researchAvailable: boolean;
  onSend: (text: string, forceResearch: boolean) => void;
  onStop: () => void;
  /** Opens voice mode (shown instead of Send while the input is empty). */
  onVoice?: () => void;
}): React.JSX.Element {
  const { colors, spacing } = useTheme();
  const [text, setText] = useState('');
  const [research, setResearch] = useState(false);
  const [focused, setFocused] = useState(false);
  const hasText = text.trim().length > 0;
  const canSend = !disabled && !busy && hasText;

  // 0 = mic, 1 = send: the action button morphs as the user types.
  const mode = useSharedValue(hasText ? 1 : 0);
  const focus = useSharedValue(0);
  useEffect(() => {
    mode.value = withSpring(hasText ? 1 : 0, { damping: 15, stiffness: 220 });
  }, [hasText, mode]);
  useEffect(() => {
    focus.value = withSpring(focused ? 1 : 0, { damping: 18, stiffness: 200 });
  }, [focused, focus]);

  const sendStyle = useAnimatedStyle(() => ({
    opacity: mode.value,
    transform: [{ scale: interpolate(mode.value, [0, 1], [0.6, 1]) }],
  }));
  const micStyle = useAnimatedStyle(() => ({
    opacity: 1 - mode.value,
    transform: [{ scale: interpolate(mode.value, [0, 1], [1, 0.6]) }],
  }));
  const fieldStyle = useAnimatedStyle(() => ({
    borderWidth: 1 + focus.value * 0.5,
  }));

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
        {
          backgroundColor: colors.background,
          paddingHorizontal: spacing.sm,
          paddingVertical: spacing.sm,
        },
      ]}
    >
      <Animated.View
        style={[
          styles.field,
          {
            backgroundColor: colors.elevated,
            borderColor: focused ? colors.secondary : colors.border,
          },
          fieldStyle,
        ]}
      >
        {researchAvailable ? (
          <IconButton
            testID="toggle-research"
            icon={Globe}
            size={20}
            label={
              research ? 'Web research on for this message' : 'Research the web for this message'
            }
            color={research ? colors.secondary : colors.textMuted}
            onPress={() => setResearch(r => !r)}
            disabled={disabled}
          />
        ) : (
          <View style={{ width: spacing.md }} />
        )}
        <TextInput
          testID="composer-input"
          accessibilityLabel="Message"
          style={[styles.input, { color: colors.text }]}
          placeholder={disabled ? 'Install a model to start chatting' : 'Message Auto Mate'}
          placeholderTextColor={colors.textMuted}
          value={text}
          onChangeText={setText}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          editable={!disabled}
          multiline
          maxLength={MAX_MESSAGE_LENGTH}
        />
        {busy ? (
          <Pressable
            testID="stop-button"
            accessibilityRole="button"
            accessibilityLabel="Stop generating"
            onPress={onStop}
            style={[styles.action, { backgroundColor: colors.danger }]}
          >
            <Square size={16} color={colors.textInverse} fill={colors.textInverse} />
          </Pressable>
        ) : (
          <View style={styles.actionSlot}>
            <Animated.View
              style={[StyleSheet.absoluteFill, micStyle]}
              pointerEvents={hasText ? 'none' : 'auto'}
            >
              {onVoice ? (
                <Pressable
                  testID="voice-button"
                  accessibilityRole="button"
                  accessibilityLabel="Talk instead"
                  onPress={onVoice}
                  disabled={disabled}
                  style={[
                    styles.action,
                    { backgroundColor: colors.accent, opacity: disabled ? 0.5 : 1 },
                  ]}
                >
                  <Mic size={20} color={colors.accentText} />
                </Pressable>
              ) : null}
            </Animated.View>
            <Animated.View
              style={[StyleSheet.absoluteFill, sendStyle]}
              pointerEvents={hasText ? 'auto' : 'none'}
            >
              <Pressable
                testID="send-button"
                accessibilityRole="button"
                accessibilityLabel="Send message"
                accessibilityState={{ disabled: !canSend }}
                onPress={submit}
                disabled={!canSend}
                style={[
                  styles.action,
                  { backgroundColor: colors.primary, opacity: canSend ? 1 : 0.5 },
                ]}
              >
                <ArrowUp size={20} color={colors.textInverse} />
              </Pressable>
            </Animated.View>
          </View>
        )}
      </Animated.View>
    </View>
  );
}

const ACTION = 40;

const styles = StyleSheet.create({
  container: {},
  field: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderRadius: 26,
    paddingRight: 5,
    paddingVertical: 4,
    minHeight: 52,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 140,
    paddingTop: 11,
    paddingBottom: 11,
    paddingHorizontal: 4,
    fontSize: 15,
  },
  actionSlot: { width: ACTION, height: ACTION, marginBottom: 1 },
  action: {
    width: ACTION,
    height: ACTION,
    borderRadius: ACTION / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
