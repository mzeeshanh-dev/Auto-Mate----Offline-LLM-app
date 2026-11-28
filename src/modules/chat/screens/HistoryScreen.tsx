import React, { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { MessagesSquare, Pencil, Trash2 } from 'lucide-react-native';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import type { RootStackParamList } from '../../../app/navigation/types';
import { AppText, EmptyState, IconButton } from '../../../shared/components/primitives';
import { PromptDialog, TextField } from '../../../shared/components/inputs';
import { Screen } from '../../../shared/components/Screen';
import { formatRelativeDate } from '../../../shared/utils/format';
import { toAppError, userMessageFor } from '../../../core/errors/AppError';
import { MAX_TITLE_LENGTH, type Conversation } from '../types';

export function HistoryScreen(): React.JSX.Element {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { conversations, chat } = useServices();
  const chatState = useStore(chat.state);
  const { colors, spacing, radius } = useTheme();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Conversation[]>([]);
  const [renaming, setRenaming] = useState<Conversation | null>(null);

  const load = useCallback(() => {
    conversations
      .list(query)
      .then(setItems)
      .catch(() => setItems([]));
  }, [conversations, query]);

  useEffect(load, [load]);
  useFocusEffect(load);

  const confirmDelete = (c: Conversation): void => {
    Alert.alert(
      'Delete conversation?',
      `"${c.title}" and its messages and sources will be permanently deleted.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            conversations
              .delete(c.id)
              .then(() => chat.onConversationDeleted(c.id))
              .then(load)
              .catch((e: unknown) => Alert.alert('Delete failed', userMessageFor(toAppError(e))));
          },
        },
      ],
    );
  };

  return (
    <Screen testID="history-screen">
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm }}>
        <TextField
          testID="history-search"
          placeholder="Search conversations"
          value={query}
          onChangeText={setQuery}
        />
      </View>
      <FlatList
        data={items}
        keyExtractor={c => c.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
        ListEmptyComponent={
          <EmptyState
            icon={MessagesSquare}
            title={query ? 'No matches' : 'No conversations yet'}
            description={
              query
                ? 'Try a different search.'
                : 'Start chatting and your conversations will appear here.'
            }
          />
        }
        renderItem={({ item }) => {
          const current = item.id === chatState.conversationId;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open conversation ${item.title}`}
              disabled={chatState.busy}
              onPress={() =>
                navigation.navigate('Tabs', { screen: 'Chat', params: { conversationId: item.id } })
              }
              style={({ pressed }) => [
                styles.row,
                {
                  backgroundColor: current ? colors.accent : colors.surface,
                  borderRadius: radius.md,
                  padding: spacing.md,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <View style={styles.flex}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  {item.title}
                </AppText>
                <AppText variant="caption" muted>
                  {formatRelativeDate(item.updatedAt)}
                </AppText>
              </View>
              <IconButton
                icon={Pencil}
                size={18}
                label={`Rename ${item.title}`}
                onPress={() => setRenaming(item)}
              />
              <IconButton
                icon={Trash2}
                size={18}
                color={colors.danger}
                label={`Delete ${item.title}`}
                disabled={current && chatState.busy}
                onPress={() => confirmDelete(item)}
              />
            </Pressable>
          );
        }}
      />
      <PromptDialog
        visible={renaming !== null}
        title="Rename conversation"
        initialValue={renaming?.title ?? ''}
        confirmLabel="Rename"
        maxLength={MAX_TITLE_LENGTH}
        onCancel={() => setRenaming(null)}
        onConfirm={title => {
          const target = renaming;
          setRenaming(null);
          if (target) {
            conversations
              .rename(target.id, title)
              .then(load)
              .catch((e: unknown) => Alert.alert('Rename failed', userMessageFor(toAppError(e))));
          }
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
