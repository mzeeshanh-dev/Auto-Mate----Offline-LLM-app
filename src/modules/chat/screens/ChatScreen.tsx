import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  AlertTriangle,
  Bookmark,
  Download,
  History,
  MessageSquarePlus,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react-native';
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
};

export function ChatScreen({ navigation, route }: Props): React.JSX.Element {
  const { chat, models, network, settings, memory } = useServices();
  const state = useStore(chat.state);
  const modelsState = useStore(models.state);
  const net = useStore(network.state);
  const appSettings = useStore(settings.state);
  const { colors, spacing } = useTheme();
  const listRef = useRef<FlatList<Message>>(null);
  const [rememberText, setRememberText] = useState<string | null>(null);

  const active = modelsState.activeModelId ? models.getActiveModel() : null;
  const hasModel = active !== null;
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
            {active ? `${active.displayName} · on-device` : 'No model installed'}
          </AppText>
        </View>
      ),
      headerRight: () => (
        <View style={styles.headerRight}>
          {net.online === false ? (
            <Badge label="Offline" tone="warning" icon={WifiOff} testID="status-offline" />
          ) : net.online ? (
            <Badge label="Online" tone="success" icon={Wifi} testID="status-online" />
          ) : null}
          <IconButton
            icon={History}
            label="Conversation history"
            onPress={() => navigation.navigate('History')}
          />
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
  }, [navigation, active, net.online, state.busy, chat]);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }, []);

  const lastMessage = state.messages[state.messages.length - 1];
  const canRegenerate = !state.busy && hasModel && lastMessage?.role === 'assistant';
  const researchAvailable = appSettings.webResearchEnabled && appSettings.searchProxyUrl !== '';

  const renderItem = useCallback(
    ({ item, index }: { item: Message; index: number }) => (
      <View>
        <MessageBubble
          message={item}
          sources={state.sources[item.id] ?? []}
          isLast={index === state.messages.length - 1}
          canRegenerate={canRegenerate}
          onRegenerate={() => void chat.regenerate()}
        />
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
      state.messages.length,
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
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {!hasModel ? (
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
          <EmptyState
            testID="empty-conversation"
            icon={Sparkles}
            title="How can I help?"
            description="Answers are generated on this device. Web research is used only when needed and enabled, and its sources are shown."
          />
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
          />
        )}

        {state.busy && state.phase !== 'idle' ? (
          <View
            style={[styles.phase, { backgroundColor: colors.accent }]}
            testID="activity-indicator"
            accessibilityLiveRegion="polite"
          >
            <ActivityIndicator size="small" color={colors.accentText} />
            <AppText variant="caption" color={colors.accentText} style={{ marginLeft: spacing.sm }}>
              {PHASE_LABEL[state.phase]}
            </AppText>
          </View>
        ) : null}

        {state.errorCode ? (
          <View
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
          </View>
        ) : null}

        <Composer
          busy={state.busy}
          disabled={!hasModel}
          researchAvailable={researchAvailable}
          onSend={(text, forceResearch) => {
            void chat.send(text, { forceResearch });
            scrollToEnd();
          }}
          onStop={() => chat.stop()}
        />
      </KeyboardAvoidingView>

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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  phase: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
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
