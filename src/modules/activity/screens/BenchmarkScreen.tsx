import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Gauge, Play, Square } from 'lucide-react-native';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  KeyValue,
  SectionHeader,
} from '../../../shared/components/primitives';
import { Screen } from '../../../shared/components/Screen';
import { formatBytes, formatDuration } from '../../../shared/utils/format';
import { BENCHMARK_PROMPTS, THERMAL_LABELS } from '../BenchmarkService';
import { summarize, type MetricRecord } from '../MetricsRepository';

export function BenchmarkScreen(): React.JSX.Element {
  const { benchmark, metrics, models } = useServices();
  const state = useStore(benchmark.state);
  const modelsState = useStore(models.state);
  const { spacing, colors } = useTheme();
  const [history, setHistory] = useState<MetricRecord[]>([]);
  const hasModel = modelsState.activeModelId !== null && models.getActiveModel() !== null;

  const load = useCallback(() => {
    metrics
      .list(30, 'benchmark')
      .then(setHistory)
      .catch(() => setHistory([]));
  }, [metrics]);
  useFocusEffect(load);
  React.useEffect(() => {
    if (state.completedAt) {
      load();
    }
  }, [state.completedAt, load]);

  const s = summarize(history);
  const device = modelsState.device;

  return (
    <Screen scroll testID="benchmark-screen">
      <AppText muted>
        Runs {BENCHMARK_PROMPTS.length} fixed prompts with greedy decoding (temperature 0, up to 128
        new tokens) after a cold model load. All numbers below are measured on this device; nothing
        is estimated.
      </AppText>
      <View style={[styles.row, { marginTop: spacing.md }]}>
        {state.running ? (
          <Button kind="danger" label="Cancel" icon={Square} onPress={() => benchmark.cancel()} />
        ) : (
          <Button
            testID="run-benchmark"
            label="Run benchmark"
            icon={Play}
            disabled={!hasModel}
            onPress={() => void benchmark.run({ coldLoad: true, maxNewTokens: 128 })}
          />
        )}
      </View>
      {!hasModel ? (
        <AppText variant="caption" muted style={{ marginTop: spacing.sm }}>
          Install and select a model first.
        </AppText>
      ) : null}
      {state.progress ? (
        <AppText variant="caption" style={{ marginTop: spacing.sm }}>
          {state.progress}
          {state.errorCode ? ` (${state.errorCode})` : ''}
        </AppText>
      ) : null}

      {state.runs.length > 0 || state.coldLoadMs !== null ? (
        <>
          <SectionHeader title="This run" />
          <Card>
            {device ? (
              <KeyValue
                label="Device"
                value={`${device.manufacturer} ${device.model} · API ${device.apiLevel}`}
              />
            ) : null}
            <KeyValue label="Cold model load" value={formatDuration(state.coldLoadMs)} />
            {state.runs.map(r => (
              <View key={r.prompt} style={[styles.run, { borderColor: colors.border }]}>
                <AppText variant="bodyStrong">Prompt {r.prompt}</AppText>
                <AppText variant="caption">
                  TTFT {formatDuration(r.ttftMs)} · {r.tokensPerSecond.toFixed(2)} tok/s ·{' '}
                  {r.generatedTokens} tokens · prompt {r.promptTokens} tokens · total{' '}
                  {formatDuration(r.totalMs)}
                </AppText>
                <AppText variant="caption" muted>
                  Peak process memory (PSS):{' '}
                  {r.peakPssKb !== null ? formatBytes(r.peakPssKb * 1024) : '—'}
                </AppText>
              </View>
            ))}
            <KeyValue
              label="Battery"
              value={
                state.batteryStart !== null && state.batteryStart >= 0
                  ? `${state.batteryStart}% → ${
                      state.batteryEnd !== null && state.batteryEnd >= 0
                        ? `${state.batteryEnd}%`
                        : '…'
                    } (coarse; % only)`
                  : 'Not available'
              }
            />
            <KeyValue
              label="Thermal status"
              value={`${THERMAL_LABELS[state.thermalStart ?? -1] ?? '—'} → ${
                state.thermalEnd !== null ? THERMAL_LABELS[state.thermalEnd] ?? '—' : '…'
              }`}
            />
          </Card>
        </>
      ) : null}

      <SectionHeader title="History (benchmark runs)" />
      <Card>
        {history.length === 0 ? (
          <View style={styles.row}>
            <Gauge size={16} color={colors.textMuted} />
            <AppText muted style={{ marginLeft: spacing.sm }}>
              No measurements yet.
            </AppText>
          </View>
        ) : (
          <>
            <KeyValue label="Measurements" value={String(s.count)} />
            <KeyValue
              label="Median throughput"
              value={s.medianTps !== null ? `${s.medianTps.toFixed(2)} tok/s` : '—'}
            />
            <KeyValue
              label="Range"
              value={
                s.minTps !== null && s.maxTps !== null
                  ? `${s.minTps.toFixed(2)} – ${s.maxTps.toFixed(2)} tok/s`
                  : '—'
              }
            />
            <KeyValue label="Median time to first token" value={formatDuration(s.medianTtftMs)} />
          </>
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  run: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
});
