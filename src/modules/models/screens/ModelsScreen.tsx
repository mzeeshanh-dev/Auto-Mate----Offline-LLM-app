import React, { useState } from 'react';
import { Alert, PermissionsAndroid, Platform, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
  Zap,
  ZapOff,
} from 'lucide-react-native';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import {
  AppText,
  Badge,
  Button,
  Card,
  KeyValue,
  SectionHeader,
} from '../../../shared/components/primitives';
import { ProgressBar } from '../../../shared/components/inputs';
import { Screen } from '../../../shared/components/Screen';
import { formatBytes, formatDuration } from '../../../shared/utils/format';
import {
  AppError,
  toAppError,
  userMessageFor,
  type AppErrorCode,
} from '../../../core/errors/AppError';
import { totalSize } from '../catalog/manifest';
import type { ModelView } from '../services/ModelManager';
import type { DownloadState } from '../download/downloadMachine';

const STATE_LABEL: Record<DownloadState, string> = {
  IDLE: 'Not installed',
  CHECKING_COMPATIBILITY: 'Checking compatibility…',
  CHECKING_STORAGE: 'Checking storage…',
  QUEUED: 'Queued',
  DOWNLOADING: 'Downloading',
  PAUSED: 'Paused',
  VERIFYING: 'Verifying integrity (SHA-256)…',
  INSTALLING: 'Installing…',
  READY: 'Installed',
  LOADING: 'Loading…',
  LOADED: 'Loaded',
  ERROR: 'Error',
  CANCELLED: 'Cancelled',
};

async function askNotificationPermissionOnce(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) {
    return;
  }
  try {
    const granted = await PermissionsAndroid.check('android.permission.POST_NOTIFICATIONS');
    if (!granted) {
      // Optional: the download works without it; it only enables the progress notification.
      await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS');
    }
  } catch {
    // ignore
  }
}

function ModelCard({ view }: { view: ModelView }): React.JSX.Element {
  const { models, engine } = useServices();
  const runtime = useStore(engine.state);
  const modelsState = useStore(models.state);
  const { colors, spacing } = useTheme();
  const [busy, setBusy] = useState(false);
  const { entry, compatibility } = view;
  const isActive = modelsState.activeModelId === entry.id;
  const runtimeHere = runtime.modelId === entry.id ? runtime.status : 'unloaded';
  const installed = view.state === 'READY' || view.state === 'LOADING' || view.state === 'LOADED';
  const progress = view.bytesTotal > 0 ? view.bytesDone / view.bytesTotal : 0;

  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    fn()
      .catch((e: unknown) => Alert.alert('Something went wrong', userMessageFor(toAppError(e))))
      .finally(() => setBusy(false));
  };

  const confirmDownload = () => {
    const warnings = compatibility?.warnings ?? [];
    const device = modelsState.device;
    const battery =
      device && device.batteryPct >= 0 && device.batteryPct < 20 && !device.charging
        ? ['Battery is low; plug in your phone for a large download.']
        : [];
    Alert.alert(
      `Download ${entry.displayName}?`,
      [
        `About ${formatBytes(
          totalSize(entry),
        )} will be downloaded from Hugging Face over HTTPS and verified with SHA-256.`,
        ...warnings,
        ...battery,
      ].join('\n\n'),
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Download',
          onPress: () =>
            run(async () => {
              await askNotificationPermissionOnce();
              await models.startDownload(entry.id);
            }),
        },
      ],
    );
  };

  const confirmDelete = () =>
    Alert.alert(
      `Delete ${entry.displayName}?`,
      'The model files will be removed from this device. Conversations are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => run(() => models.deleteModel(entry.id)),
        },
      ],
    );

  const verify = () =>
    run(async () => {
      const ok = await models.verifyIntegrity(entry.id);
      Alert.alert(
        ok ? 'Integrity verified' : 'Integrity check failed',
        ok
          ? 'All files match their SHA-256 checksums.'
          : 'The files were corrupted and have been removed.',
      );
    });

  const load = () =>
    run(async () => {
      await models.preloadCheck(entry.id);
      if (!isActive) {
        await models.setActiveModel(entry.id);
      }
      const target = models.getActiveModel();
      if (target) {
        await engine.load(target);
      }
    });

  return (
    <Card testID={`model-card-${entry.id}`}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <AppText variant="title">{entry.displayName}</AppText>
          <AppText variant="caption" muted>
            {entry.family} · {entry.license}
          </AppText>
        </View>
        {compatibility ? (
          <Badge
            testID="compat-badge"
            label={
              compatibility.verdict === 'supported'
                ? 'Compatible'
                : compatibility.verdict === 'best_effort'
                ? 'Best effort'
                : 'Unsupported'
            }
            tone={
              compatibility.verdict === 'supported'
                ? 'success'
                : compatibility.verdict === 'best_effort'
                ? 'warning'
                : 'danger'
            }
          />
        ) : null}
      </View>
      <AppText style={{ marginTop: spacing.sm }}>{entry.description}</AppText>

      <View style={{ marginTop: spacing.sm }}>
        <KeyValue label="Parameters" value={entry.parameters} />
        <KeyValue label="Download size" value={formatBytes(totalSize(entry))} />
        <KeyValue label="Quantization" value={entry.quantization} />
        <KeyValue
          label="Context window (model)"
          value={`${entry.contextLength.toLocaleString()} tokens`}
        />
        <KeyValue label="Languages" value={entry.languages} />
        <KeyValue label="Runtime" value={entry.runtime} />
        <KeyValue label="Version" value={entry.version} />
        {compatibility ? (
          <KeyValue
            label="Recommended context on this device"
            value={`${compatibility.recommendedContextTokens} tokens`}
          />
        ) : null}
      </View>

      {compatibility && compatibility.reasons.length > 0 ? (
        <View style={[styles.notice, { borderColor: colors.danger }]}>
          {compatibility.reasons.map(r => (
            <AppText key={r} variant="caption" color={colors.danger}>
              • {r}
            </AppText>
          ))}
        </View>
      ) : null}
      {compatibility && compatibility.warnings.length > 0 ? (
        <View style={[styles.notice, { borderColor: colors.warning }]}>
          {compatibility.warnings.map(w => (
            <AppText key={w} variant="caption">
              • {w}
            </AppText>
          ))}
        </View>
      ) : null}

      <View style={{ marginTop: spacing.md }}>
        <View style={styles.row}>
          <AppText variant="bodyStrong" testID="model-state">
            {STATE_LABEL[view.state]}
            {installed && runtimeHere === 'loaded' ? ' · loaded in memory' : ''}
            {installed && runtimeHere === 'loading' ? ' · loading…' : ''}
          </AppText>
          {isActive && installed ? <Badge label="Active" tone="info" icon={CheckCircle2} /> : null}
        </View>
        {view.state === 'DOWNLOADING' ||
        view.state === 'PAUSED' ||
        view.state === 'QUEUED' ||
        view.state === 'VERIFYING' ? (
          <View style={{ marginTop: spacing.sm }}>
            <ProgressBar value={progress} testID="download-progress" />
            <AppText variant="caption" muted style={{ marginTop: 4 }}>
              {formatBytes(view.bytesDone)} of {formatBytes(view.bytesTotal)} (
              {Math.floor(progress * 100)}%)
              {view.waitingForNetwork ? ' · waiting for a suitable network' : ''}
            </AppText>
          </View>
        ) : null}
        {view.state === 'ERROR' && view.errorCode ? (
          <View style={[styles.rowStart, { marginTop: spacing.sm }]}>
            <AlertTriangle size={14} color={colors.danger} />
            <AppText variant="caption" color={colors.danger} style={styles.flex}>
              {userMessageFor(new AppError(view.errorCode as AppErrorCode, view.errorCode))}
            </AppText>
          </View>
        ) : null}
        {view.state === 'READY' && view.startedAt && view.finishedAt ? (
          <AppText variant="caption" muted>
            Downloaded in {formatDuration(view.finishedAt - view.startedAt)}
          </AppText>
        ) : null}
        {runtime.modelId === entry.id && runtime.loadMs !== null ? (
          <AppText variant="caption" muted>
            Last load time: {formatDuration(runtime.loadMs)}
          </AppText>
        ) : null}
      </View>

      <View style={[styles.actions, { marginTop: spacing.md, gap: spacing.sm }]}>
        {(view.state === 'IDLE' || view.state === 'CANCELLED') &&
        compatibility?.verdict !== 'unsupported' ? (
          <Button
            testID="download-button"
            label="Download"
            icon={Download}
            loading={busy}
            onPress={confirmDownload}
          />
        ) : null}
        {view.state === 'ERROR' && compatibility?.verdict !== 'unsupported' ? (
          <Button
            label="Retry"
            icon={RotateCcw}
            loading={busy}
            onPress={() => run(() => models.startDownload(entry.id))}
          />
        ) : null}
        {view.state === 'DOWNLOADING' || view.state === 'QUEUED' ? (
          <Button
            kind="secondary"
            label="Pause"
            icon={Pause}
            disabled={busy}
            onPress={() => run(() => models.pauseDownload(entry.id))}
          />
        ) : null}
        {view.state === 'PAUSED' ? (
          <Button
            label="Resume"
            icon={Play}
            loading={busy}
            onPress={() => run(() => models.startDownload(entry.id))}
          />
        ) : null}
        {view.state === 'DOWNLOADING' ||
        view.state === 'QUEUED' ||
        view.state === 'PAUSED' ||
        view.state === 'ERROR' ? (
          <Button
            kind="ghost"
            label="Cancel"
            icon={X}
            disabled={busy}
            onPress={() => run(() => models.cancelDownload(entry.id))}
          />
        ) : null}
        {installed && runtimeHere !== 'loaded' ? (
          <Button
            kind="secondary"
            label="Load"
            icon={Zap}
            loading={busy || runtimeHere === 'loading'}
            onPress={load}
          />
        ) : null}
        {installed && runtimeHere === 'loaded' ? (
          <Button
            kind="secondary"
            label="Unload"
            icon={ZapOff}
            disabled={busy || runtime.status === 'generating'}
            onPress={() => run(() => engine.unload())}
          />
        ) : null}
        {installed && !isActive ? (
          <Button
            kind="secondary"
            label="Use for chat"
            icon={CheckCircle2}
            onPress={() => run(() => models.setActiveModel(entry.id))}
          />
        ) : null}
        {installed ? (
          <Button kind="ghost" label="Verify" icon={ShieldCheck} disabled={busy} onPress={verify} />
        ) : null}
        {installed ? (
          <Button
            kind="ghost"
            label="Delete"
            icon={Trash2}
            disabled={busy}
            onPress={confirmDelete}
          />
        ) : null}
      </View>
    </Card>
  );
}

export function ModelsScreen(): React.JSX.Element {
  const { models } = useServices();
  const state = useStore(models.state);
  const { spacing } = useTheme();
  const device = state.device;

  useFocusEffect(
    React.useCallback(() => {
      void models.refreshDevice();
    }, [models]),
  );

  return (
    <Screen scroll testID="models-screen">
      <SectionHeader title="This device" />
      <Card>
        {device ? (
          <>
            <View style={styles.row}>
              <Cpu size={18} />
              <AppText variant="bodyStrong" style={{ marginLeft: spacing.sm }}>
                {device.manufacturer} {device.model}
              </AppText>
            </View>
            <KeyValue label="Android" value={`${device.release} (API ${device.apiLevel})`} />
            <KeyValue
              label="Physical RAM (reported by Android)"
              value={formatBytes(device.totalRamBytes)}
            />
            <KeyValue label="Available RAM now" value={formatBytes(device.availRamBytes)} />
            <KeyValue label="Free storage" value={formatBytes(device.freeStorageBytes)} />
            <KeyValue
              label="CPU"
              value={`${device.cpuCores} cores${device.socModel ? ` · ${device.socModel}` : ''}`}
            />
            <KeyValue label="ABIs" value={device.abis.join(', ')} />
            <AppText variant="caption" muted style={{ marginTop: 4 }}>
              Virtual / extended RAM is not counted. Compatibility is based on what Android reports.
            </AppText>
          </>
        ) : (
          <AppText muted>Device information unavailable.</AppText>
        )}
      </Card>

      <SectionHeader title="Available models" />
      {Object.values(state.models).map(v => (
        <ModelCard key={v.entry.id} view={v} />
      ))}
      <AppText variant="caption" muted style={{ marginTop: spacing.lg }}>
        Models are downloaded only when you choose, stored privately on this device, and run
        locally. Small models can be wrong; important facts should be verified.
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowStart: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  flex: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
  notice: { marginTop: 8, padding: 8, borderLeftWidth: 3, gap: 2 },
});
