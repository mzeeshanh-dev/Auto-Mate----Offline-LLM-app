import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  AlertTriangle,
  Bookmark,
  Download,
  MessageSquarePlus,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react-native';
import { useKeyboardInset } from '../../../shared/hooks/useKeyboardInset';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import type { RootStackParamList, TabParamList } from '../../../app/navigation/types';
import {
  AppText,
  Badge,
  Button,
  EmptyState,
  IconButton,
} from '../../../shared/components/primitives';
import { PromptDialog } from '../../../shared/components/inputs';
import { Screen } from '../../../shared/components/Screen';
import { AppError, toAppError, userMessageFor } from '../../../core/errors/AppError';
import { MAX_MEMORY_LENGTH } from '../../memory/MemoryService';
import { Composer } from '../components/Composer';
import { MessageBubble } from '../components/MessageBubble';
import { ApprovalCard, SuggestionChips } from '../components/AgentCards';
import { promptVoiceModelDownload } from '../../voice/voiceModelPrompt';
import type { ChatPhase } from '../services/ChatService';
import type { Message } from '../types';

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Chat'>,
  NativeStackScreenProps<RootStackParamList>
>;

/** Labels for real pipeline stages (no fabricated "thinking" animation). */
export const PHASE_LABEL: Record<ChatPhase, string> = {
  idle: '',
  loading_model: 'Loading model…',
  understanding: 'Understanding request…',
  searching: 'Searching the web…',
  reviewing: 'Reviewing search results…',
  reading: 'Reading sources…',
  preparing: 'Preparing an answer…',
  thinking: 'Thinking…',
  generating: 'Generating response…',
  awaiting_approval: 'Waiting for your decision…',
  using_tool: 'Using a tool…',
  translating: 'Translating…',
};

export function ChatScreen({ navigation, route }: Props): React.JSX.Element {
  const { chat, models, network, settings, memory, dictation, speaker, groqKeys } = useServices();
  const speaking = useStore(speaker.state).messageId;
  const state = useStore(chat.state);
  const modelsState = useStore(models.state);
  const net = useStore(network.state);
  const appSettings = useStore(settings.state);
  const { colors, spacing } = useTheme();
  const listRef = useRef<FlatList<Message>>(null);
  const [rememberText, setRememberText] = useState<string | null>(null);
  const keyboard = useKeyboardInset();

  const active = modelsState.activeModelId ? models.getActiveModel() : null;
  const hasModel = active !== null;
  useStore(groqKeys.keys); // re-render when keys change or unfreeze
  const cloudReady = appSettings.cloudEnabled && net.online !== false && groqKeys.hasUsableKey();
  // A reply can come from Groq (online) or the on-device model.
  const canChat = hasModel || cloudReady;
  const modeLabel = appSettings.assistantMode === 'vehicle' ? ' · Vehicle mode' : '';
  const requestedId = route.params?.conversationId;

  useEffect(() => {
    if (requestedId && requestedId !== state.conversationId && !state.busy) {
      chat
        .openConversation(requestedId)
        .catch(() => navigation.setParams({ conversationId: undefined }));
    }
  }, [requestedId, chat, state.conversationId, state.busy, navigation]);

  useEffect(() => {
    navigation.setOptions({
      headerTitle: () => (
        <View>
          <AppText variant="bodyStrong" numberOfLines={1}>
            Auto Mate
          </AppText>
          <AppText variant="caption" muted numberOfLines={1} testID="model-indicator">
            {cloudReady
              ? `Groq · ${appSettings.cloudModel}${modeLabel}`
              : active
              ? `${active.displayName} · on-device${modeLabel}`
              : 'No model installed'}
          </AppText>
        </View>
      ),
      headerRight: () => (
        <View style={styles.headerRight}>
          <View style={styles.badgeSlot}>
            {net.online === false ? (
              <Badge label="Offline" tone="warning" icon={WifiOff} testID="status-offline" />
            ) : net.online ? (
              <Badge label="Online" tone="success" icon={Wifi} testID="status-online" />
            ) : null}
          </View>
          <IconButton
            testID="new-conversation"
            icon={MessageSquarePlus}
            label="New conversation"
            disabled={state.busy}
            onPress={() => {
              chat.newConversation();
              navigation.setParams({ conversationId: undefined });
            }}
          />
        </View>
      ),
    });
  }, [
    navigation,
    active,
    net.online,
    state.busy,
    chat,
    cloudReady,
    appSettings.cloudModel,
    modeLabel,
  ]);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }, []);

  const lastMessage = state.messages[state.messages.length - 1];
  const canRegenerate = !state.busy && canChat && lastMessage?.role === 'assistant';
  // The globe button asks for a search explicitly; the configured provider decides where it goes.
  const researchAvailable = true;
  const pending = state.pendingAction;

  const renderItem = useCallback(
    ({ item, index }: { item: Message; index: number }) => (
      <View>
        <MessageBubble
          message={item}
          sources={state.sources[item.id] ?? []}
          isLast={index === state.messages.length - 1}
          canRegenerate={canRegenerate}
          onRegenerate={() => void chat.regenerate()}
          speaking={speaking === item.id}
          onSpeak={() => void speaker.toggle(item.id, state.spoken[item.id] ?? item.content)}
        />
        {pending && pending.messageId === item.id ? (
          <ApprovalCard
            compact
            action={pending}
            onChoose={choice => chat.respondToAction(pending.id, choice)}
          />
        ) : null}
        {item.role === 'assistant' && index === state.messages.length - 1 && !state.busy ? (
          <SuggestionChips
            suggestions={state.suggestions[item.id] ?? []}
            onPick={text => void chat.send(text)}
          />
        ) : null}
        {item.role === 'user' && appSettings.memoryEnabled ? (
          <View style={styles.rememberRow}>
            <IconButton
              icon={Bookmark}
              size={14}
              label="Remember this in memory"
              color={colors.textMuted}
              onPress={() => setRememberText(item.content.slice(0, MAX_MEMORY_LENGTH))}
            />
          </View>
        ) : null}
      </View>
    ),
    [
      state.sources,
      state.spoken,
      state.messages.length,
      state.suggestions,
      state.busy,
      speaking,
      speaker,
      pending,
      canRegenerate,
      chat,
      appSettings.memoryEnabled,
      colors.textMuted,
    ],
  );

  if (!modelsState.ready) {
    return (
      <Screen style={styles.center}>
        <ActivityIndicator color={colors.primary} accessibilityLabel="Loading" />
      </Screen>
    );
  }

  return (
    <Screen testID="chat-screen">
      <Animated.View ref={keyboard.ref} style={[styles.flex, keyboard.style]}>
        {!canChat ? (
          <EmptyState
            testID="empty-no-model"
            icon={Download}
            title="No model installed"
            description="Auto Mate runs entirely on your phone. Download a model once and chat offline afterwards."
            action={
              <Button
                testID="go-to-models"
                label="Choose a model"
                icon={Download}
                onPress={() => navigation.navigate('Models')}
              />
            }
          />
        ) : state.messages.length === 0 ? (
          <Animated.View entering={FadeIn.duration(320)} style={styles.flex}>
            <EmptyState
              testID="empty-conversation"
              icon={Sparkles}
              title="How can I help?"
              description="Ask anything in English or Roman Urdu. Answers are generated privately on this phone."
              action={
                <View style={[styles.suggestions, { gap: spacing.sm }]}>
                  {SUGGESTIONS.map((s, i) => (
                    <Animated.View key={s} entering={FadeIn.delay(120 + i * 70).duration(220)}>
                      <Pressable
                        testID={`suggestion-${i}`}
                        accessibilityRole="button"
                        onPress={() => {
                          void chat.send(s);
                          scrollToEnd();
                        }}
                        style={({ pressed }) => [
                          styles.suggestion,
                          {
                            backgroundColor: pressed ? colors.accent : colors.surface,
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        <AppText variant="caption">{s}</AppText>
                      </Pressable>
                    </Animated.View>
                  ))}
                </View>
              }
            />
          </Animated.View>
        ) : (
          <FlatList
            ref={listRef}
            testID="message-list"
            data={state.messages as Message[]}
            keyExtractor={m => m.id}
            renderItem={renderItem}
            contentContainerStyle={{ padding: spacing.md, paddingBottom: spacing.xl }}
            onContentSizeChange={scrollToEnd}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          />
        )}

        {state.busy && state.phase !== 'idle' ? (
          <Animated.View
            entering={FadeIn.duration(200)}
            exiting={FadeOut.duration(150)}
            layout={LinearTransition}
            style={[styles.phase, { backgroundColor: colors.accent }]}
            testID="activity-indicator"
            accessibilityLiveRegion="polite"
          >
            <ActivityIndicator size="small" color={colors.accentText} />
            <AppText variant="caption" color={colors.accentText} style={{ marginLeft: spacing.sm }}>
              {PHASE_LABEL[state.phase]}
            </AppText>
          </Animated.View>
        ) : null}

        {state.errorCode ? (
          <Animated.View
            entering={FadeIn.duration(220)}
            style={[
              styles.error,
              { backgroundColor: colors.surfaceAlt, borderColor: colors.danger },
            ]}
            testID="chat-error"
          >
            <AlertTriangle size={16} color={colors.danger} />
            <AppText variant="caption" style={styles.flex}>
              {userMessageFor(new AppError(state.errorCode, state.errorMessage ?? ''))}
            </AppText>
            {state.errorCode === 'MODEL_NOT_INSTALLED' ? (
              <Button
                kind="secondary"
                label="Models"
                onPress={() => navigation.navigate('Models')}
              />
            ) : null}
            <IconButton
              icon={X}
              label="Dismiss error"
              size={16}
              onPress={() => chat.clearError()}
            />
          </Animated.View>
        ) : null}

        <Composer
          busy={state.busy}
          disabled={!canChat}
          researchAvailable={researchAvailable}
          onSend={(text, forceResearch) => {
            void chat.send(text, { forceResearch });
            scrollToEnd();
          }}
          onStop={() => chat.stop()}
          dictation={dictation}
          onNeedVoiceModel={() =>
            promptVoiceModelDownload(models, 'Speaking to type needs a voice model.')
          }
        />
      </Animated.View>

      <PromptDialog
        visible={rememberText !== null}
        title="Remember this?"
        initialValue={rememberText ?? ''}
        confirmLabel="Save to memory"
        maxLength={MAX_MEMORY_LENGTH}
        onCancel={() => setRememberText(null)}
        onConfirm={value => {
          setRememberText(null);
          memory
            .add(value, state.conversationId)
            .catch((e: unknown) =>
              Alert.alert('Could not save memory', userMessageFor(toAppError(e))),
            );
        }}
      />
    </Screen>
  );
}

const SUGGESTIONS = [
  'Explain how compound interest works',
  'Mujhe ek healthy breakfast ka plan batao',
  'Write a polite email asking for leave',
  'Give me 3 tips to focus while studying',
] as const;

const styles = StyleSheet.create({
  suggestions: { width: '100%', alignItems: 'stretch', marginTop: 8 },
  suggestion: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  badgeSlot: { justifyContent: 'center' },
  phase: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    marginBottom: 4,
  },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    margin: 8,
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  rememberRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: -10 },
});
