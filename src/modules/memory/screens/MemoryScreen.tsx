import React, { useState } from 'react';
import { Alert, FlatList, StyleSheet, View } from 'react-native';
import { Brain, Plus, Trash2 } from 'lucide-react-native';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  EmptyState,
  IconButton,
} from '../../../shared/components/primitives';
import { PromptDialog } from '../../../shared/components/inputs';
import { Screen } from '../../../shared/components/Screen';
import { formatRelativeDate } from '../../../shared/utils/format';
import { toAppError, userMessageFor } from '../../../core/errors/AppError';
import { MAX_MEMORY_LENGTH, type MemoryRecord } from '../MemoryService';

export function MemoryScreen(): React.JSX.Element {
  const { memory, settings } = useServices();
  const items = useStore(memory.state);
  const appSettings = useStore(settings.state);
  const { colors, spacing } = useTheme();
  const [adding, setAdding] = useState(false);

  const fail = (e: unknown) => Alert.alert('Memory', userMessageFor(toAppError(e)));

  return (
    <Screen testID="memory-screen">
      <FlatList
        data={items as MemoryRecord[]}
        keyExtractor={m => m.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
        ListHeaderComponent={
          <View style={{ gap: spacing.sm, marginBottom: spacing.sm }}>
            <AppText variant="caption" muted>
              Memories are notes you chose to save. They are stored only on this device, kept
              separate from conversations, and added to a prompt only when they are relevant to your
              message.
              {appSettings.memoryEnabled ? '' : ' Memory is currently turned off in Settings.'}
            </AppText>
            <View style={styles.row}>
              <Button label="Add memory" icon={Plus} onPress={() => setAdding(true)} />
              {items.length > 0 ? (
                <Button
                  kind="ghost"
                  label="Delete all"
                  icon={Trash2}
                  onPress={() =>
                    Alert.alert('Delete all memories?', 'This cannot be undone.', [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Delete all',
                        style: 'destructive',
                        onPress: () => memory.clear().catch(fail),
                      },
                    ])
                  }
                />
              ) : null}
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            icon={Brain}
            title="No memories"
            description="Use the bookmark under one of your messages, or add a memory here."
          />
        }
        renderItem={({ item }) => (
          <Card>
            <View style={styles.row}>
              <View style={styles.flex}>
                <AppText selectable>{item.content}</AppText>
                <AppText variant="caption" muted>
                  Saved {formatRelativeDate(item.createdAt)}
                  {item.lastUsedAt
                    ? ` · last used ${formatRelativeDate(item.lastUsedAt)}`
                    : ' · not used yet'}
                </AppText>
              </View>
              <IconButton
                icon={Trash2}
                label="Delete memory"
                color={colors.danger}
                onPress={() => memory.remove(item.id).catch(fail)}
              />
            </View>
          </Card>
        )}
      />
      <PromptDialog
        visible={adding}
        title="Add memory"
        initialValue=""
        placeholder="e.g. I prefer metric units"
        confirmLabel="Save"
        maxLength={MAX_MEMORY_LENGTH}
        onCancel={() => setAdding(false)}
        onConfirm={v => {
          setAdding(false);
          memory.add(v).catch(fail);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
});
