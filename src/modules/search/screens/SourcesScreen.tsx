import React, { useCallback, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { BookOpen, Star } from 'lucide-react-native';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { AppText, EmptyState, IconButton, Segmented } from '../../../shared/components/primitives';
import { TextField } from '../../../shared/components/inputs';
import { Screen } from '../../../shared/components/Screen';
import { SourceItem } from '../components/SourceList';
import type { StoredSource } from '../repositories/SourceRepository';

export function SourcesScreen(): React.JSX.Element {
  const { sources, settings } = useServices();
  const appSettings = useStore(settings.state);
  const { colors, spacing } = useTheme();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'saved'>('all');
  const [items, setItems] = useState<StoredSource[]>([]);

  const load = useCallback(() => {
    sources
      .recent(200, query)
      .then(setItems)
      .catch(() => setItems([]));
  }, [sources, query]);

  useFocusEffect(load);
  React.useEffect(load, [load]);

  const data = filter === 'saved' ? items.filter(i => i.saved) : items;

  return (
    <Screen testID="sources-screen">
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm }}>
        <AppText variant="caption" muted>
          Web pages retrieved for your questions, with the time they were retrieved. Available
          offline.
          {appSettings.webResearchEnabled
            ? ''
            : ' Web research is currently turned off in Settings.'}
        </AppText>
        <TextField placeholder="Search sources" value={query} onChangeText={setQuery} />
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Recent' },
            { value: 'saved', label: 'Saved' },
          ]}
        />
      </View>
      <FlatList
        data={data}
        keyExtractor={s => s.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
        ListEmptyComponent={
          <EmptyState
            icon={BookOpen}
            title={filter === 'saved' ? 'No saved sources' : 'No sources yet'}
            description="When Auto Mate researches the web, the sources it used appear here."
          />
        }
        renderItem={({ item }) => (
          <View>
            <AppText variant="caption" muted numberOfLines={1}>
              For: “{item.query}”
            </AppText>
            <View style={styles.row}>
              <View style={styles.flex}>
                <SourceItem source={item} />
              </View>
              <IconButton
                icon={Star}
                label={item.saved ? 'Remove from saved' : 'Save source'}
                color={item.saved ? colors.warning : colors.textMuted}
                onPress={() => {
                  void sources.setSaved(item.id, !item.saved).then(load);
                }}
              />
            </View>
          </View>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
