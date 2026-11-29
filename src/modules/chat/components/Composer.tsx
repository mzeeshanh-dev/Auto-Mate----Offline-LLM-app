import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import Animated, {
  FadeIn,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { ArrowUp, Check, Globe, Mic, Square, X } from 'lucide-react-native';
import { AppText } from '../../../shared/components/primitives';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { showHint } from '../../../shared/feedback/hint';
import { MAX_MESSAGE_LENGTH } from '../types';
import type { Dictation, DictationState } from '../../voice/Dictation';

const IDLE_DICTATION: DictationState = {
  phase: 'idle',
  level: 0,
  seconds: 0,
  hint: null,
  errorCode: null,
  errorMessage: null,
};
const noopSubscribe = () => () => undefined;

function useDictationState(dictation: Dictation | undefined): DictationState {
  return useSyncExternalStore(
    dictation ? dictation.state.subscribe : noopSubscribe,
    dictation ? dictation.state.getSnapshot : () => IDLE_DICTATION,
  );
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Live input level bars while recording (driven by the real microphone level). */
function LevelBars({ level, color }: { level: number; color: string }): React.JSX.Element {
  return (
    <View style={styles.bars} accessibilityElementsHidden importantForAccessibility="no">
      {[0.55, 0.85, 1, 0.75, 0.5, 0.8, 0.6].map((w, i) => (
        <View
          key={i}
          style={[
            styles.bar,
            { backgroundColor: color, height: 4 + Math.round(18 * Math.min(1, level * w * 1.4)) },
          ]}
        />
      ))}
    </View>
  );
}

function RecordingDot({ color }: { color: string }): React.JSX.Element {
  const t = useSharedValue(1);
  useEffect(() => {
    t.value = withRepeat(withTiming(0.3, { duration: 700 }), -1, true);
  }, [t]);
  const style = useAnimatedStyle(() => ({ opacity: t.value }));
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

function ActionButton({
  testID,
  label,
  hint,
  onPress,
  disabled,
  background,
  children,
}: {
  testID: string;
  label: string;
  hint?: string;
  onPress: () => void;
  disabled?: boolean;
  background: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      onLongPress={() => showHint(hint ?? label)}
      disabled={disabled}
      style={({ pressed }) => [
        styles.action,
        { backgroundColor: background, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      {children}
    </Pressable>
  );
}

export function Composer({
  busy,
  disabled,
  researchAvailable,
  onSend,
  onStop,
  dictation,
  onNeedVoiceModel,
}: {
  busy: boolean;
  disabled: boolean;
  researchAvailable: boolean;
  onSend: (text: string, forceResearch: boolean) => void;
  onStop: () => void;
  /** Voice typing; when absent the mic button is hidden. */
  dictation?: Dictation;
  /** Called when the mic is tapped but no voice model is installed. */
  onNeedVoiceModel?: () => void;
}): React.JSX.Element {
  const { colors, spacing } = useTheme();
  const [text, setText] = useState('');
  const [research, setResearch] = useState(false);
  const [focused, setFocused] = useState(false);
  const dict = useDictationState(dictation);
  const hasText = text.trim().length > 0;
  const canSend = !disabled && !busy && hasText;
  const recording = dict.phase === 'recording' || dict.phase === 'preparing';
  const transcribing = dict.phase === 'transcribing';

  // 0 = mic, 1 = send: the action button cross-fades as the user types.
  const mode = useSharedValue(hasText ? 1 : 0);
  useEffect(() => {
    mode.value = withTiming(hasText ? 1 : 0, { duration: 160 });
  }, [hasText, mode]);
  const sendStyle = useAnimatedStyle(() => ({
    opacity: mode.value,
    transform: [{ scale: interpolate(mode.value, [0, 1], [0.85, 1]) }],
  }));
  const micStyle = useAnimatedStyle(() => ({
    opacity: 1 - mode.value,
    transform: [{ scale: interpolate(mode.value, [0, 1], [1, 0.85]) }],
  }));

  const insert = (spoken: string | null) => {
    if (spoken) {
      setText(prev =>
        (prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken).slice(0, MAX_MESSAGE_LENGTH),
      );
    }
  };

  const startDictation = () => {
    if (!dictation) {
      return;
    }
    if (!dictation.isAvailable()) {
      onNeedVoiceModel?.();
      return;
    }
    dictation.clearMessage();
    void dictation.start(insert);
  };

  const submit = (): void => {
    if (!canSend) {
      return;
    }
    onSend(text, research);
    setText('');
    setResearch(false);
  };

  const notice =
    dict.errorMessage && dict.errorCode !== 'VOICE_MODEL_MISSING'
      ? dict.errorCode === 'MIC_PERMISSION_DENIED'
        ? 'Microphone access is off. Allow it in Android settings.'
        : "Couldn't record. Try again."
      : dict.hint === 'no_speech'
      ? "I didn't hear anything."
      : dict.hint === 'not_understood'
      ? "Sorry, I couldn't make that out."
      : null;

  return (
    <View
      style={[styles.container, { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm }]}
    >
      {notice ? (
        <Animated.View entering={FadeIn.duration(160)} style={styles.notice}>
          <AppText variant="caption" muted testID="dictation-notice">
            {notice}
          </AppText>
        </Animated.View>
      ) : null}
      <View
        style={[
          styles.field,
          {
            backgroundColor: colors.elevated,
            borderColor: recording ? colors.danger : focused ? colors.secondary : colors.border,
          },
        ]}
      >
        {recording || transcribing ? (
          <>
            <ActionButton
              testID="dictation-cancel"
              label="Discard recording"
              onPress={() => void dictation?.cancel()}
              disabled={transcribing}
              background="transparent"
            >
              <X size={20} color={colors.textMuted} />
            </ActionButton>
            <View style={styles.recordingBody} accessibilityLiveRegion="polite">
              {transcribing ? (
                <>
                  <ActivityIndicator size="small" color={colors.secondary} />
                  <AppText variant="caption" muted testID="dictation-status">
                    Transcribing…
                  </AppText>
                </>
              ) : (
                <>
                  <RecordingDot color={colors.danger} />
                  <AppText variant="caption" testID="dictation-status">
                    {dict.phase === 'preparing' ? 'Starting…' : clock(dict.seconds)}
                  </AppText>
                  <LevelBars level={dict.level} color={colors.secondary} />
                </>
              )}
            </View>
            <ActionButton
              testID="dictation-stop"
              label="Stop and transcribe"
              onPress={() => {
                void dictation?.stop().then(insert);
              }}
              disabled={transcribing || dict.phase === 'preparing'}
              background={colors.primary}
            >
              <Check size={20} color={colors.textInverse} />
            </ActionButton>
          </>
        ) : (
          <>
            {researchAvailable ? (
              <Pressable
                testID="toggle-research"
                accessibilityRole="switch"
                accessibilityState={{ checked: research, disabled }}
                accessibilityLabel={
                  research ? 'Web search on for this message' : 'Search the web for this message'
                }
                onPress={() => setResearch(r => !r)}
                onLongPress={() => showHint('Search the web for this message')}
                disabled={disabled}
                style={styles.leading}
              >
                <Globe size={20} color={research ? colors.secondary : colors.textMuted} />
              </Pressable>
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
              <ActionButton
                testID="stop-button"
                label="Stop generating"
                onPress={onStop}
                background={colors.danger}
              >
                <Square size={16} color={colors.textInverse} fill={colors.textInverse} />
              </ActionButton>
            ) : (
              <View style={styles.actionSlot}>
                <Animated.View
                  style={[StyleSheet.absoluteFill, micStyle]}
                  pointerEvents={hasText ? 'none' : 'auto'}
                >
                  {dictation ? (
                    <ActionButton
                      testID="voice-button"
                      label="Speak to type"
                      hint="Speak to type: tap, talk, then tap ✓"
                      onPress={startDictation}
                      disabled={disabled}
                      background={colors.accent}
                    >
                      <Mic size={20} color={colors.accentText} />
                    </ActionButton>
                  ) : null}
                </Animated.View>
                <Animated.View
                  style={[StyleSheet.absoluteFill, sendStyle]}
                  pointerEvents={hasText ? 'auto' : 'none'}
                >
                  <ActionButton
                    testID="send-button"
                    label="Send message"
                    onPress={submit}
                    disabled={!canSend}
                    background={colors.primary}
                  >
                    <ArrowUp size={20} color={colors.textInverse} />
                  </ActionButton>
                </Animated.View>
              </View>
            )}
          </>
        )}
      </View>
    </View>
  );
}

const ACTION = 40;

const styles = StyleSheet.create({
  container: {},
  notice: { paddingHorizontal: 14, paddingBottom: 4 },
  field: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderRadius: 26,
    borderWidth: 1,
    paddingHorizontal: 5,
    paddingVertical: 4,
    minHeight: 52,
  },
  leading: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 140,
    paddingTop: 11,
    paddingBottom: 11,
    paddingHorizontal: 4,
    fontSize: 15,
  },
  recordingBody: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 6,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  bars: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 24 },
  bar: { width: 3, borderRadius: 2 },
  actionSlot: { width: ACTION, height: ACTION, marginBottom: 1 },
  action: {
    width: ACTION,
    height: ACTION,
    borderRadius: ACTION / 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 1,
  },
});
