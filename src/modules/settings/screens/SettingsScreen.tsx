import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Brain, Trash2 } from 'lucide-react-native';
import {
  AppText,
  Button,
  Card,
  KeyValue,
  SectionHeader,
  Segmented,
  ToggleRow,
} from '../../../shared/components/primitives';
import { Stepper, TextField } from '../../../shared/components/inputs';
import { Screen } from '../../../shared/components/Screen';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import type { RootStackParamList } from '../../../app/navigation/types';
import { toAppError, userMessageFor } from '../../../core/errors/AppError';
import { isHttpsBaseUrl, type GenerationSettings, type ThemeMode } from '../types';

export function SettingsScreen(): React.JSX.Element {
  const { settings, conversations, chat, models } = useServices();
  const current = useStore(settings.state);
  const modelsState = useStore(models.state);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [proxyDraft, setProxyDraft] = useState(current.searchProxyUrl);
  const g = current.generation;

  const save = (patch: Parameters<typeof settings.update>[0]) =>
    settings
      .update(patch)
      .catch((e: unknown) => Alert.alert('Settings', userMessageFor(toAppError(e))));
  const setGen = (patch: Partial<GenerationSettings>) => save({ generation: { ...g, ...patch } });

  const proxyError =
    proxyDraft !== '' && !isHttpsBaseUrl(proxyDraft) ? 'Must be an https:// URL' : null;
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

      <SectionHeader title="Web research" />
      <Card>
        <ToggleRow
          testID="toggle-web-research"
          label="Allow web research"
          description="When on, search queries (not your conversation) are sent to the configured search proxy. Answers are still generated on this device."
          value={current.webResearchEnabled}
          onValueChange={v => void save({ webResearchEnabled: v })}
        />
        <ToggleRow
          label="Research automatically when needed"
          description="Search for current information (news, prices, releases). When off, research happens only if you ask for it."
          value={current.autoResearch}
          disabled={!current.webResearchEnabled}
          onValueChange={v => void save({ autoResearch: v })}
        />
        <TextField
          label="Search proxy URL"
          placeholder="https://your-proxy.example.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={proxyDraft}
          onChangeText={setProxyDraft}
          onEndEditing={() => {
            if (!proxyError && proxyDraft !== current.searchProxyUrl) {
              void save({ searchProxyUrl: proxyDraft.trim() });
            }
          }}
          error={proxyError}
        />
        <AppText variant="caption" muted>
          The proxy holds the search API key; no keys are stored in this app. See
          docs/deployment/search-proxy.md.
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
        <Button
          kind="secondary"
          label="Manage memories"
          icon={Brain}
          onPress={() => navigation.navigate('Memory')}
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
