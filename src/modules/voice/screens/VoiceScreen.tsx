import React, { useCallback, useEffect, useRef } from 'react';
import {
  Alert,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  cancelAnimation,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Download,
  Ear,
  Mic,
  MicOff,
  Repeat,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react-native';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import type { RootStackParamList } from '../../../app/navigation/types';
import { AppText, Button, EmptyState, Segmented } from '../../../shared/components/primitives';
import { AppError, userMessageFor } from '../../../core/errors/AppError';
import type { VoiceLanguage } from '../../settings/types';
import type { VoicePhase } from '../VoiceService';
import { ApprovalCard } from '../../chat/components/AgentCards';
import { ProgressBar } from '../../../shared/components/inputs';
import { formatBytes } from '../../../shared/utils/format';
import { toAppError } from '../../../core/errors/AppError';

/** The voice model offered first when none is installed (best accuracy for Roman Urdu). */
const DEFAULT_VOICE_MODEL = 'whisper-base';

async function askNotificationPermissionOnce(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) {
    return;
  }
  try {
    if (!(await PermissionsAndroid.check('android.permission.POST_NOTIFICATIONS'))) {
      await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS');
    }
  } catch {
    // Optional: downloads work without the progress notification.
  }
}

const ORB_SIZE = 168;

export const VOICE_STATUS: Record<VoicePhase, string> = {
  idle: 'Tap to talk',
  preparing: 'Getting ready…',
  listening: 'Listening…',
  transcribing: 'Understanding…',
  thinking: 'Thinking…',
  speaking: 'Speaking… tap to interrupt',
  error: 'Tap to try again',
};

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: VoiceLanguage; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'roman-ur', label: 'Roman Urdu' },
];

/** Concentric ring: reacts to the real microphone level while listening. */
function Ring({
  index,
  level,
  phase,
  color,
}: {
  index: number;
  level: number;
  phase: VoicePhase;
  color: string;
}): React.JSX.Element {
  const scale = useSharedValue(1);
  const opacity = useSharedValue(0.25);

  useEffect(() => {
    cancelAnimation(scale);
    if (phase === 'listening') {
      scale.value = withSpring(1 + level * (0.35 + index * 0.22), { damping: 14, stiffness: 140 });
      opacity.value = withTiming(0.18 + level * 0.5 - index * 0.06, { duration: 120 });
    } else if (phase === 'thinking' || phase === 'transcribing' || phase === 'preparing') {
      scale.value = withRepeat(
        withSequence(
          withTiming(1.08 + index * 0.08, {
            duration: 900 + index * 150,
            easing: Easing.inOut(Easing.sin),
          }),
          withTiming(1, { duration: 900 + index * 150, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
      );
      opacity.value = withTiming(0.22 - index * 0.05, { duration: 300 });
    } else if (phase === 'speaking') {
      scale.value = withRepeat(
        withSequence(
          withTiming(1.16 + index * 0.12, { duration: 380 + index * 90 }),
          withTiming(1.02, { duration: 420 + index * 90 }),
        ),
        -1,
      );
      opacity.value = withTiming(0.3 - index * 0.07, { duration: 300 });
    } else {
      // Idle: settle instead of looping forever (battery; lets the UI go idle).
      scale.value = withSpring(1.04 + index * 0.05, { damping: 18, stiffness: 90 });
      opacity.value = withTiming(0.16 - index * 0.04, { duration: 400 });
    }
  }, [phase, level, index, scale, opacity]);

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));
  const size = ORB_SIZE + 46 * (index + 1);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ring,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
        style,
      ]}
    />
  );
}

function Orb({
  phase,
  level,
  onPress,
}: {
  phase: VoicePhase;
  level: number;
  onPress: () => void;
}): React.JSX.Element {
  const { colors } = useTheme();
  const tone = useSharedValue(0);
  const press = useSharedValue(1);

  useEffect(() => {
    const target =
      phase === 'listening'
        ? 1
        : phase === 'speaking'
        ? 3
        : phase === 'error'
        ? 4
        : phase === 'idle'
        ? 0
        : 2;
    tone.value = withTiming(target, { duration: 450 });
  }, [phase, tone]);

  const coreStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      tone.value,
      [0, 1, 2, 3, 4],
      [colors.primary, colors.orbListen, colors.orbThink, colors.orbSpeak, colors.danger],
    ),
    transform: [{ scale: press.value }],
  }));
  const innerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(tone.value, [0, 1, 2, 3, 4], [0.62, 0.7, 0.58, 0.74, 0.6]) }],
  }));
  const ringColor = phase === 'error' ? colors.danger : colors.secondary;
  const active = phase !== 'idle' && phase !== 'error';
  const Icon =
    phase === 'listening'
      ? Ear
      : phase === 'speaking'
      ? Volume2
      : active
      ? Square
      : phase === 'error'
      ? MicOff
      : Mic;

  return (
    <View style={styles.orbArea}>
      {[2, 1, 0].map(i => (
        <Ring key={i} index={i} level={level} phase={phase} color={ringColor} />
      ))}
      <Pressable
        testID="voice-orb"
        accessibilityRole="button"
        accessibilityLabel={
          phase === 'listening'
            ? 'Stop listening and send'
            : phase === 'speaking'
            ? 'Interrupt and talk'
            : 'Start talking'
        }
        onPress={onPress}
        onPressIn={() => {
          press.value = withSpring(0.93, { damping: 14, stiffness: 300 });
        }}
        onPressOut={() => {
          press.value = withSpring(1, { damping: 10, stiffness: 200 });
        }}
      >
        <Animated.View style={[styles.orb, { shadowColor: colors.secondary }, coreStyle]}>
          <Animated.View style={[styles.orbInner, { backgroundColor: colors.glow }, innerStyle]} />
          <Icon size={46} color={colors.textInverse} />
        </Animated.View>
      </Pressable>
    </View>
  );
}

function Chip({
  icon: Icon,
  label,
  active,
  onPress,
  testID,
}: {
  icon: typeof Mic;
  label: string;
  active: boolean;
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityState={{ checked: active }}
      accessibilityLabel={label}
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: active ? colors.accent : colors.surface,
          borderColor: active ? colors.secondary : colors.border,
        },
      ]}
    >
      <Icon size={16} color={active ? colors.accentText : colors.textMuted} />
      <AppText variant="caption" color={active ? colors.accentText : colors.textMuted}>
        {label}
      </AppText>
    </Pressable>
  );
}

export function VoiceScreen(): React.JSX.Element {
  const { voice, models, settings, chat } = useServices();
  const state = useStore(voice.state);
  const chatState = useStore(chat.state);
  const askedVoiceModel = useRef(false);
  const askedTts = useRef<string | null>(null);
  const modelsState = useStore(models.state);
  const appSettings = useStore(settings.state);
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const hasChatModel = modelsState.activeModelId !== null && models.getActiveModel() !== null;
  const speechModel = modelsState.ready ? models.getSpeechModel() : null;
  const v = appSettings.voice;

  // Leaving the screen stops the microphone and speech.
  useFocusEffect(
    useCallback(() => {
      return () => {
        void voice.cancel();
      };
    }, [voice]),
  );

  const setVoice = (patch: Partial<typeof v>) =>
    void settings.update({ voice: { ...v, ...patch } }).catch(() => undefined);

  const voiceView = modelsState.models[DEFAULT_VOICE_MODEL];
  const voiceDownloading =
    voiceView !== undefined &&
    ['QUEUED', 'DOWNLOADING', 'VERIFYING', 'INSTALLING', 'PAUSED'].includes(voiceView.state);

  const downloadVoiceModel = useCallback(() => {
    const entry = models.manifest.models.find(m => m.id === DEFAULT_VOICE_MODEL);
    const size = entry ? entry.files.reduce((n, f) => n + f.sizeBytes, 0) : 0;
    Alert.alert(
      'Download the voice model?',
      `Voice needs Whisper Base (about ${formatBytes(
        size,
      )}). It is downloaded once from Hugging Face, verified with SHA-256, and then works offline. Audio never leaves your phone.`,
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Download',
          onPress: () => {
            void askNotificationPermissionOnce()
              .then(() => models.startDownload(DEFAULT_VOICE_MODEL))
              .catch((e: unknown) =>
                Alert.alert('Download failed', toAppError(e).message || 'Please try again.'),
              );
          },
        },
      ],
    );
  }, [models]);

  // Missing voice model: ask once per visit, right away (no need to find the Models tab).
  useFocusEffect(
    useCallback(() => {
      if (
        modelsState.ready &&
        hasChatModel &&
        !speechModel &&
        !voiceDownloading &&
        !askedVoiceModel.current
      ) {
        askedVoiceModel.current = true;
        downloadVoiceModel();
      }
    }, [modelsState.ready, hasChatModel, speechModel, voiceDownloading, downloadVoiceModel]),
  );

  // Missing text-to-speech voice data: offer the phone's installer (once per language per visit).
  useFocusEffect(
    useCallback(() => {
      if (!speechModel || !v.autoSpeak || askedTts.current === v.language) {
        return;
      }
      askedTts.current = v.language;
      void voice.speechOutputStatus().then(status => {
        if (!status.missingLanguage) {
          return;
        }
        Alert.alert(
          `Install ${status.missingLanguage} voice?`,
          status.canSpeak
            ? `Replies will be read by an English voice. Installing the free ${status.missingLanguage} voice data makes Roman Urdu sound natural, and it works offline.`
            : `Your phone has no ${status.missingLanguage} voice data, so replies cannot be spoken yet. Install it for free from your phone's speech settings.`,
          [
            { text: 'Not now', style: 'cancel' },
            {
              text: 'Install',
              onPress: () => {
                void voice.installVoiceData().then(opened => {
                  if (!opened) {
                    Alert.alert(
                      'Voice data',
                      'Open Settings → System → Languages → Text-to-speech on your phone to install voices.',
                    );
                  }
                });
              },
            },
          ],
        );
      });
    }, [speechModel, v.autoSpeak, v.language, voice]),
  );

  if (modelsState.ready && (!hasChatModel || !speechModel)) {
    return (
      <View style={[styles.flex, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        <EmptyState
          testID="voice-needs-models"
          icon={Download}
          title={!hasChatModel ? 'Install a chat model first' : 'Download a voice model'}
          description={
            !hasChatModel
              ? 'Voice uses the same on-device assistant as chat. Download a chat model, then a voice model.'
              : 'Speech is recognised on this phone with Whisper. Download it once (about 270 MB) and talk offline.'
          }
          action={
            !hasChatModel ? (
              <Button
                testID="voice-go-models"
                label="Open Models"
                icon={Download}
                onPress={() => navigation.navigate('Tabs', { screen: 'Models' })}
              />
            ) : voiceDownloading && voiceView ? (
              <View style={styles.progress} testID="voice-model-progress">
                <ProgressBar
                  value={voiceView.bytesTotal > 0 ? voiceView.bytesDone / voiceView.bytesTotal : 0}
                />
                <AppText variant="caption" muted style={styles.center}>
                  {voiceView.state === 'VERIFYING'
                    ? 'Verifying…'
                    : `${formatBytes(voiceView.bytesDone)} of ${formatBytes(voiceView.bytesTotal)}`}
                </AppText>
              </View>
            ) : (
              <Button
                testID="voice-download-model"
                label="Download voice model"
                icon={Download}
                onPress={downloadVoiceModel}
              />
            )
          }
        />
      </View>
    );
  }

  const status =
    state.phase === 'idle' && state.hint === 'no_speech'
      ? "I didn't hear anything. Tap and speak."
      : state.phase === 'idle' && state.hint === 'not_understood'
      ? "Sorry, I couldn't make that out. Try again?"
      : VOICE_STATUS[state.phase];
  const busy = state.phase !== 'idle' && state.phase !== 'error';

  return (
    <View
      testID="voice-screen"
      style={[
        styles.flex,
        { backgroundColor: colors.background, paddingTop: insets.top + spacing.md },
      ]}
    >
      <View style={[styles.header, { paddingHorizontal: spacing.lg }]}>
        <AppText variant="headline">Talk to Auto Mate</AppText>
        <AppText variant="caption" muted>
          {speechModel?.displayName ?? 'Voice'} · on-device ·{' '}
          {models.getActiveModel()?.displayName ?? ''}
        </AppText>
        {/* Stretch: inside a centred column the switch would otherwise collapse to zero width. */}
        <View style={[styles.languageSwitch, { marginTop: spacing.md }]}>
          <Segmented<VoiceLanguage>
            testID="voice-language"
            value={v.language}
            options={LANGUAGE_OPTIONS}
            onChange={language => {
              if (!busy) {
                setVoice({ language });
              }
            }}
          />
        </View>
      </View>

      <Orb phase={state.phase} level={state.level} onPress={() => void voice.toggle()} />

      <Animated.View key={status} entering={FadeIn.duration(220)} exiting={FadeOut.duration(120)}>
        <AppText
          testID="voice-status"
          variant="title"
          style={styles.center}
          color={state.phase === 'error' ? colors.danger : colors.text}
          accessibilityLiveRegion="polite"
        >
          {status}
        </AppText>
      </Animated.View>
      {state.phase === 'listening' && state.capture?.noiseSuppressor ? (
        <AppText variant="caption" muted style={styles.center}>
          Noise suppression on
        </AppText>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
        showsVerticalScrollIndicator={false}
      >
        {state.errorCode ? (
          <Animated.View
            entering={FadeInDown.springify().damping(16)}
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.danger }]}
            testID="voice-error"
          >
            <AlertTriangle size={16} color={colors.danger} />
            <AppText variant="caption" style={styles.flex}>
              {userMessageFor(new AppError(state.errorCode, state.errorMessage ?? ''))}
            </AppText>
          </Animated.View>
        ) : null}
        {chatState.pendingAction ? (
          <ApprovalCard
            compact
            action={chatState.pendingAction}
            onChoose={choice => chat.respondToAction(chatState.pendingAction!.id, choice)}
          />
        ) : null}
        {state.transcript ? (
          <Animated.View
            key={`t-${state.transcript}`}
            entering={FadeInDown.springify().damping(16)}
            style={[styles.bubble, styles.userBubble, { backgroundColor: colors.userBubble }]}
          >
            <AppText color={colors.userBubbleText} testID="voice-transcript">
              {state.transcript}
            </AppText>
          </Animated.View>
        ) : null}
        {state.reply ? (
          <Animated.View
            entering={FadeInDown.delay(80).springify().damping(16)}
            style={[
              styles.bubble,
              { backgroundColor: colors.assistantBubble, borderColor: colors.border },
            ]}
          >
            <AppText testID="voice-reply">{state.reply}</AppText>
          </Animated.View>
        ) : null}
      </ScrollView>

      <View style={[styles.controls, { paddingBottom: spacing.md, gap: spacing.sm }]}>
        <Chip
          testID="voice-autospeak"
          icon={v.autoSpeak ? Volume2 : VolumeX}
          label={v.autoSpeak ? 'Speak replies' : 'Muted'}
          active={v.autoSpeak}
          onPress={() => setVoice({ autoSpeak: !v.autoSpeak })}
        />
        <Chip
          testID="voice-handsfree"
          icon={Repeat}
          label="Hands-free"
          active={v.handsFree}
          onPress={() => setVoice({ handsFree: !v.handsFree })}
        />
        {busy ? (
          <Chip
            testID="voice-stop"
            icon={Square}
            label="Stop"
            active={false}
            onPress={() => void voice.interrupt()}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  header: { alignItems: 'center', gap: 2 },
  languageSwitch: { alignSelf: 'stretch' },
  orbArea: { height: ORB_SIZE + 170, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute' },
  orb: {
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: ORB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 14,
    shadowOpacity: 0.4,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  orbInner: {
    position: 'absolute',
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: ORB_SIZE / 2,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  bubble: {
    padding: 14,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  userBubble: { alignSelf: 'flex-end', maxWidth: '88%' },
  controls: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap' },
  progress: { width: 240, gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
  },
});
