import React, { useCallback, useState, useSyncExternalStore } from 'react';
import { FlatList, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Activity, Gauge } from 'lucide-react-native';
import {
  AppText,
  Button,
  Card,
  EmptyState,
  KeyValue,
  Segmented,
} from '../../../shared/components/primitives';
import { Screen } from '../../../shared/components/Screen';
import { useServices } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import type { RootStackParamList } from '../../../app/navigation/types';
import { formatDuration } from '../../../shared/utils/format';
import { summarize, type MetricRecord } from '../MetricsRepository';

export function ActivityScreen(): React.JSX.Element {
  const { logger, metrics } = useServices();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { colors, spacing } = useTheme();
  const [tab, setTab] = useState<'performance' | 'events'>('performance');
  const [records, setRecords] = useState<MetricRecord[]>([]);
  const count = useSyncExternalStore(logger.subscribe, () => logger.entries().length);
  const events = React.useMemo(() => logger.entries().slice().reverse(), [logger, count]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(() => {
    metrics
      .list(50, 'chat')
      .then(setRecords)
      .catch(() => setRecords([]));
  }, [metrics]);
  useFocusEffect(load);

  const s = summarize(records);

  return (
    <Screen testID="activity-screen">
      <View style={{ padding: spacing.lg, paddingBottom: 0, gap: spacing.sm }}>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'performance', label: 'Performance' },
            { value: 'events', label: 'Events' },
          ]}
        />
      </View>
      {tab === 'performance' ? (
        <FlatList
          data={records}
          keyExtractor={r => r.id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
          ListHeaderComponent={
            <View style={{ gap: spacing.sm, marginBottom: spacing.sm }}>
              <Card>
                <AppText variant="bodyStrong">Chat responses (measured)</AppText>
                <KeyValue label="Responses measured" value={String(s.count)} />
                <KeyValue
                  label="Median throughput"
                  value={s.medianTps !== null ? `${s.medianTps.toFixed(2)} tok/s` : '—'}
                />
                <KeyValue
                  label="Median time to first token"
                  value={formatDuration(s.medianTtftMs)}
                />
              </Card>
              <Button
                kind="secondary"
                label="Open benchmark"
                icon={Gauge}
                onPress={() => navigation.navigate('Benchmark')}
              />
            </View>
          }
          ListEmptyComponent={<AppText muted>No responses measured yet.</AppText>}
          renderItem={({ item }) => (
            <AppText variant="caption">
              {new Date(item.createdAt).toLocaleString()} · {item.tokensPerSecond.toFixed(2)} tok/s
              · TTFT {formatDuration(item.ttftMs)} · {item.generatedTokens} tokens · prompt{' '}
              {item.promptTokens}
            </AppText>
          )}
        />
      ) : (
        <FlatList
          data={events}
          keyExtractor={(item, index) => `${item.timestamp}-${index}`}
          contentContainerStyle={{ padding: spacing.lg }}
          ListHeaderComponent={
            <AppText variant="caption" muted style={{ marginBottom: spacing.md }}>
              Diagnostic events from this session. Message content is never logged and nothing here
              leaves the device.
            </AppText>
          }
          ListEmptyComponent={
            <EmptyState
              icon={Activity}
              title="No activity yet"
              description="Events will appear here."
            />
          }
          renderItem={({ item }) => (
            <View
              style={{
                paddingVertical: spacing.xs,
                borderBottomWidth: 0.5,
                borderColor: colors.border,
              }}
            >
              <AppText
                variant="mono"
                color={
                  item.level === 'error'
                    ? colors.danger
                    : item.level === 'warn'
                    ? colors.warning
                    : colors.text
                }
              >
                {new Date(item.timestamp).toLocaleTimeString()} {item.level.toUpperCase()}{' '}
                {item.event}
              </AppText>
              {Object.keys(item.meta).length > 0 ? (
                <AppText variant="caption" muted>
                  {Object.entries(item.meta)
                    .map(([k, v]) => `${k}=${String(v)}`)
                    .join('  ')}
                </AppText>
              ) : null}
            </View>
          )}
        />
      )}
    </Screen>
  );
}
