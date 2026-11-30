import React from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  Activity,
  BookOpen,
  Brain,
  ChevronRight,
  Gauge,
  LogOut,
  Shield,
  Trash2,
  UserRound,
  Volume2,
  type LucideIcon,
} from 'lucide-react-native';
import { useTheme } from '../../../app/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  KeyValue,
  SectionHeader,
  Segmented,
  ToggleRow,
} from '../../../shared/components/primitives';
import { Stepper } from '../../../shared/components/inputs';
import { WebResearchSettings } from './WebResearchSettings';
import { Screen } from '../../../shared/components/Screen';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import type { RootStackParamList } from '../../../app/navigation/types';
import { toAppError, userMessageFor } from '../../../core/errors/AppError';
import {
  type GenerationSettings,
  type ThemeMode,
  type VoiceLanguage,
  type VoiceSettings,
} from '../types';

function LinkRow({
  icon: Icon,
  label,
  description,
  onPress,
  testID,
}: {
  icon: LucideIcon;
  label: string;
  description: string;
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      android_ripple={{ color: colors.glow }}
      style={styles.link}
    >
      <View style={[styles.linkIcon, { backgroundColor: colors.accent }]}>
        <Icon size={18} color={colors.accentText} />
      </View>
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{label}</AppText>
        <AppText variant="caption" muted>
          {description}
        </AppText>
      </View>
      <ChevronRight size={18} color={colors.textMuted} />
    </Pressable>
  );
}

export function SettingsScreen(): React.JSX.Element {
  const { settings, conversations, chat, models, speaker, auth } = useServices();
  const session = useStore(auth.state);
  const { colors } = useTheme();
  const current = useStore(settings.state);
  const modelsState = useStore(models.state);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const g = current.generation;

  const save = (patch: Parameters<typeof settings.update>[0]) =>
    settings
      .update(patch)
      .catch((e: unknown) => Alert.alert('Settings', userMessageFor(toAppError(e))));
  const setGen = (patch: Partial<GenerationSettings>) => save({ generation: { ...g, ...patch } });
  const voice = current.voice;
  const setVoice = (patch: Partial<VoiceSettings>) => save({ voice: { ...voice, ...patch } });

  const activeEntry = modelsState.activeModelId
    ? models.manifest.models.find(m => m.id === modelsState.activeModelId)
    : null;
  const recommendedCtx = activeEntry
    ? modelsState.models[activeEntry.id]?.compatibility?.recommendedContextTokens
    : undefined;

  const deleteAll = () =>
    Alert.alert(
      'Delete all conversations?',
      'All conversations, messages and their sources will be permanently deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete all',
          style: 'destructive',
          onPress: async () => {
            try {
              const all = await conversations.list();
              for (const c of all) {
                await conversations.delete(c.id);
                await chat.onConversationDeleted(c.id);
              }
            } catch (e) {
              Alert.alert('Delete failed', userMessageFor(toAppError(e)));
            }
          },
        },
      ],
    );

  return (
    <Screen scroll testID="settings-screen">
      <SectionHeader title="Account" />
      <Card>
        <View style={styles.genderRow}>
          <View style={[styles.avatar, { backgroundColor: colors.accent }]}>
            <UserRound size={22} color={colors.accentText} />
          </View>
          <View style={styles.flex}>
            <AppText variant="bodyStrong">{session.user?.name ?? ''}</AppText>
            <AppText variant="caption" muted>
              {session.user?.email ?? ''}
              {session.user?.role === 'admin' ? ' · Admin' : ''}
            </AppText>
          </View>
        </View>
        {session.user?.role === 'admin' ? (
          <Button
            testID="open-admin"
            kind="secondary"
            label="Admin panel"
            icon={Shield}
            onPress={() => navigation.navigate('Admin')}
          />
        ) : null}
        <Button
          testID="sign-out"
          kind="ghost"
          label="Sign out"
          icon={LogOut}
          onPress={() =>
            Alert.alert('Sign out?', 'You will need your password to sign in again.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Sign out', style: 'destructive', onPress: () => void auth.signOut() },
            ])
          }
        />
      </Card>

      <SectionHeader title="Assistant" />
      <Card>
        <Segmented<'general' | 'vehicle'>
          testID="settings-assistant-mode"
          value={current.assistantMode}
          onChange={assistantMode => void save({ assistantMode })}
          options={[
            { value: 'general', label: 'General' },
            { value: 'vehicle', label: 'Vehicle expert' },
          ]}
        />
        <AppText variant="caption" muted style={{ marginTop: 6 }}>
          {current.assistantMode === 'vehicle'
            ? 'Car and motorcycle expert for Pakistan: prices (searched online), specs, fuel average, maintenance, faults, registration, loans and fuel cost.'
            : 'A general assistant for any topic, with Pakistan as the default context.'}
        </AppText>
        <ToggleRow
          label="Use Groq cloud when available"
          description="Faster and much smarter answers and voice recognition when online and the admin has added Groq keys. Message text is sent to Groq. Off: everything stays on this phone."
          value={current.cloudEnabled}
          onValueChange={cloudEnabled => void save({ cloudEnabled })}
        />
      </Card>

      <SectionHeader title="Appearance" />
      <Card>
        <Segmented<ThemeMode>
          testID="theme-mode"
          value={current.themeMode}
          onChange={themeMode => void save({ themeMode })}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </Card>

      <SectionHeader title="Voice" />
      <Card>
        <Segmented<VoiceLanguage>
          testID="settings-voice-language"
          value={voice.language}
          onChange={language => void setVoice({ language })}
          options={[
            { value: 'en', label: 'English' },
            { value: 'roman-ur', label: 'Roman Urdu' },
          ]}
        />
        <ToggleRow
          label="Speak replies aloud"
          description="Uses your phone's text-to-speech voice. Works offline when the voice data is installed."
          value={voice.autoSpeak}
          onValueChange={autoSpeak => void setVoice({ autoSpeak })}
        />
        <View style={styles.genderRow}>
          <AppText variant="bodyStrong">Voice</AppText>
          <View style={styles.flex}>
            <Segmented<'female' | 'male'>
              testID="settings-voice-gender"
              value={voice.voiceGender}
              onChange={voiceGender => void setVoice({ voiceGender })}
              options={[
                { value: 'female', label: 'Female' },
                { value: 'male', label: 'Male' },
              ]}
            />
          </View>
        </View>
        <Button
          testID="preview-voice"
          kind="secondary"
          label="Preview voice"
          icon={Volume2}
          onPress={() =>
            void speaker.play(
              'preview',
              voice.language === 'roman-ur'
                ? 'Assalam o alaikum, main Auto Mate hoon. Main aap ki kya madad kar sakta hoon?'
                : 'Hello, I am Auto Mate. How can I help you today?',
            )
          }
        />
        <AppText variant="caption" muted>
          Uses the voices installed on your phone. If no matching voice is installed, the pitch is
          adjusted instead.
        </AppText>
        <ToggleRow
          label="Hands-free conversation"
          description="Start listening again after each spoken reply."
          value={voice.handsFree}
          onValueChange={handsFree => void setVoice({ handsFree })}
        />
        <Stepper
          label="Speaking speed"
          value={voice.speechRate}
          step={0.1}
          min={0.5}
          max={2}
          format={x => `${x.toFixed(1)}×`}
          onChange={speechRate => void setVoice({ speechRate })}
        />
        <Stepper
          label="Pause that ends your turn"
          value={voice.endOfSpeechSilenceSec}
          step={0.2}
          min={0.6}
          max={3}
          format={x => `${x.toFixed(1)} s`}
          onChange={endOfSpeechSilenceSec => void setVoice({ endOfSpeechSilenceSec })}
        />
        <AppText variant="caption" muted>
          Speech is recognised on this phone with Whisper; audio is never saved or uploaded. Roman
          Urdu is heard through Whisper's Hindi model (the same spoken language) and written back in
          English letters.
        </AppText>
      </Card>

      <SectionHeader title="Generation" />
      <Card>
        <Stepper
          label="Temperature"
          value={g.temperature}
          step={0.1}
          min={0}
          max={1.5}
          format={v => v.toFixed(1)}
          onChange={v => void setGen({ temperature: v })}
        />
        <Stepper
          label="Top-p"
          value={g.topP}
          step={0.05}
          min={0.1}
          max={1}
          format={v => v.toFixed(2)}
          onChange={v => void setGen({ topP: v })}
        />
        <Stepper
          label="Max response tokens"
          value={g.maxNewTokens}
          step={64}
          min={64}
          max={1024}
          onChange={v => void setGen({ maxNewTokens: v })}
        />
        <Stepper
          label="Context window"
          value={g.contextTokens}
          step={512}
          min={1024}
          max={8192}
          onChange={v => void setGen({ contextTokens: v })}
        />
        <Stepper
          label="Repetition penalty"
          value={g.repetitionPenalty}
          step={0.05}
          min={1}
          max={1.5}
          format={v => v.toFixed(2)}
          onChange={v => void setGen({ repetitionPenalty: v })}
        />
        {recommendedCtx ? (
          <AppText variant="caption" muted>
            Recommended context for this device: {recommendedCtx} tokens. Larger contexts use more
            memory and are slower.
          </AppText>
        ) : null}
        {activeEntry?.supportsThinking ? (
          <ToggleRow
            label="Thinking mode"
            description="Lets the model reason before answering (slower). Reasoning text is never shown or stored."
            value={g.enableThinking}
            onValueChange={v => void setGen({ enableThinking: v })}
          />
        ) : null}
      </Card>

      <WebResearchSettings />

      <SectionHeader title="Translation" />
      <Card>
        <ToggleRow
          testID="settings-translation"
          label="Better Roman Urdu answers"
          description="Translates your Roman Urdu message to English, lets the on-device model answer, then translates the answer back to Urdu and speaks it in the Urdu (Pakistan) voice."
          value={current.translationEnabled}
          onValueChange={translationEnabled => void save({ translationEnabled })}
        />
        <AppText variant="caption" muted>
          Uses MyMemory, a free online translation service: the text of those messages and answers
          is sent to it (nothing else). Free limit: about 5,000 characters a day; after that,
          answers are made without translation. Off by default.
        </AppText>
      </Card>

      <SectionHeader title="Downloads" />
      <Card>
        <ToggleRow
          label="Download models on Wi-Fi only"
          description="Wait for an unmetered network before downloading."
          value={current.downloadOnUnmeteredOnly}
          onValueChange={v => void save({ downloadOnUnmeteredOnly: v })}
        />
      </Card>

      <SectionHeader title="Memory" />
      <Card>
        <ToggleRow
          label="Use saved memories"
          description="Add relevant notes you saved to prompts. Nothing is saved automatically."
          value={current.memoryEnabled}
          onValueChange={v => void save({ memoryEnabled: v })}
        />
      </Card>

      <SectionHeader title="More" />
      <Card>
        <LinkRow
          testID="link-memory"
          icon={Brain}
          label="Memory"
          description="Notes you asked Auto Mate to remember"
          onPress={() => navigation.navigate('Memory')}
        />
        <LinkRow
          testID="link-sources"
          icon={BookOpen}
          label="Sources"
          description="Web pages used for researched answers"
          onPress={() => navigation.navigate('Sources')}
        />
        <LinkRow
          testID="link-activity"
          icon={Activity}
          label="Activity"
          description="Speed and memory of recent replies"
          onPress={() => navigation.navigate('Activity')}
        />
        <LinkRow
          testID="link-benchmark"
          icon={Gauge}
          label="Benchmark"
          description="Measure this phone with the installed model"
          onPress={() => navigation.navigate('Benchmark')}
        />
      </Card>

      <SectionHeader title="Privacy & data" />
      <Card>
        <AppText variant="caption" muted>
          Conversations, memories and models are stored only on this device in app-private storage.
          There are no accounts, analytics or telemetry. Message content is never logged. The app
          does not access your files.
        </AppText>
        <View style={{ marginTop: 8 }}>
          <Button
            kind="danger"
            label="Delete all conversations"
            icon={Trash2}
            onPress={deleteAll}
          />
        </View>
      </Card>

      <SectionHeader title="About" />
      <Card>
        <KeyValue label="App" value="Auto Mate 1.0.0" />
        <KeyValue
          label="Inference"
          value="On-device · React Native ExecuTorch 0.11.1 (XNNPACK CPU)"
        />
        <KeyValue label="Cloud LLM" value="Never used" />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  genderRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 6 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  linkIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
