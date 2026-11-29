import React, { useState } from 'react';
import { Alert, PermissionsAndroid, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { useFocusEffect } from '@react-navigation/native';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Gauge,
  HardDrive,
  Mic,
  RefreshCw,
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
import { isListed, type ModelView } from '../services/ModelManager';
import type { ResourceAssessment } from '../compatibility/resourceModel';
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

/** One line about memory and speed on this device, from the resource model. */
function ResourceSummary({ r }: { r: ResourceAssessment }): React.JSX.Element {
  const { colors, spacing } = useTheme();
  const speed =
    r.predictedTokensPerSecond === null
      ? 'Speed is measured after you first use a chat model.'
      : `About ${r.predictedTokensPerSecond.toFixed(1)} tokens/s ${
          r.speedMeasured ? '(measured on this phone)' : '(estimated from your measured speed)'
        }`;
  return (
    <View style={[styles.resource, { backgroundColor: colors.surfaceAlt, marginTop: spacing.sm }]}>
      <View style={styles.rowStart}>
        <HardDrive size={14} color={colors.textMuted} />
        <AppText variant="caption" style={styles.flex} testID="resource-memory">
          Needs about {formatBytes(r.predictedBytes)} of memory; this phone can give about{' '}
          {formatBytes(r.capacityBytes)}
          {r.calibrated ? ' (calibrated on this phone)' : ''}.
        </AppText>
      </View>
      <View style={styles.rowStart}>
        <Gauge size={14} color={r.verdict === 'slow' ? colors.warning : colors.textMuted} />
        <AppText
          variant="caption"
          style={styles.flex}
          color={r.verdict === 'slow' ? colors.warning : undefined}
        >
          {speed}
          {r.verdict === 'slow' ? ' Expect slow replies.' : ''}
        </AppText>
      </View>
    </View>
  );
}

function hiddenReason(v: ModelView): string {
  if (v.compatibility && v.compatibility.reasons.length > 0) {
    return v.compatibility.reasons[0]!;
  }
  const r = v.resources;
  if (r?.verdict === 'too_large') {
    return `Needs about ${formatBytes(
      r.predictedBytes,
    )} of memory; this phone can give about ${formatBytes(r.capacityBytes)}.`;
  }
  if (r?.verdict === 'too_slow' && r.predictedTokensPerSecond !== null) {
    return `Would run at about ${r.predictedTokensPerSecond.toFixed(
      1,
    )} tokens/s here, which is too slow to use.`;
  }
  return 'Not compatible with this device.';
}

function ModelCard({ view, index }: { view: ModelView; index: number }): React.JSX.Element {
  const { models, engine } = useServices();
  const runtime = useStore(engine.state);
  const modelsState = useStore(models.state);
  const { colors, spacing } = useTheme();
  const [busy, setBusy] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const { entry, compatibility } = view;
  const isChat = entry.kind === 'llm';
  const isActive = isChat && modelsState.activeModelId === entry.id;
  const runtimeHere = isChat && runtime.modelId === entry.id ? runtime.status : 'unloaded';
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
          onPress: () =>
            run(async () => {
              const freed = await models.deleteModel(entry.id);
              Alert.alert(
                'Model removed',
                freed > 0
                  ? `${formatBytes(freed)} of storage was freed on this device.`
                  : 'The model files were removed from this device.',
              );
            }),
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
    <Animated.View
      entering={FadeInDown.delay(60 * index)
        .springify()
        .damping(18)}
      layout={LinearTransition.springify().damping(18)}
    >
      <Card testID={`model-card-${entry.id}`}>
        <View style={styles.row}>
          <View style={styles.flex}>
            <View style={styles.rowStart}>
              {!isChat ? <Mic size={16} color={colors.secondary} /> : null}
              <AppText variant="title">{entry.displayName}</AppText>
            </View>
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
        {view.resources && isChat ? <ResourceSummary r={view.resources} /> : null}

        <View style={[styles.summary, { marginTop: spacing.sm }]}>
          <AppText variant="caption" muted>
            {entry.parameters} parameters · {formatBytes(totalSize(entry))} download
          </AppText>
          <Pressable
            testID={`details-${entry.id}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: showDetails }}
            onPress={() => setShowDetails(x => !x)}
            style={styles.detailsToggle}
          >
            <AppText variant="caption" color={colors.secondary}>
              {showDetails ? 'Hide details' : 'Details'}
            </AppText>
            {showDetails ? (
              <ChevronUp size={14} color={colors.secondary} />
            ) : (
              <ChevronDown size={14} color={colors.secondary} />
            )}
          </Pressable>
        </View>
        {showDetails ? (
          <Animated.View entering={FadeInDown.duration(180)} style={{ marginTop: spacing.xs }}>
            <KeyValue label="Quantization" value={entry.quantization} />
            {isChat ? (
              <KeyValue
                label="Context window (model)"
                value={`${entry.contextLength.toLocaleString()} tokens`}
              />
            ) : null}
            <KeyValue label="Languages" value={entry.languages} />
            <KeyValue label="Runtime" value={entry.runtime} />
            <KeyValue label="Version" value={entry.version} />
            {compatibility && isChat ? (
              <KeyValue
                label="Recommended context on this device"
                value={`${compatibility.recommendedContextTokens} tokens`}
              />
            ) : null}
          </Animated.View>
        ) : null}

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
            {isActive && installed ? (
              <Badge label="Active" tone="info" icon={CheckCircle2} />
            ) : null}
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
          {installed && isChat && runtimeHere !== 'loaded' ? (
            <Button
              kind="secondary"
              label="Load"
              icon={Zap}
              loading={busy || runtimeHere === 'loading'}
              onPress={load}
            />
          ) : null}
          {installed && isChat && runtimeHere === 'loaded' ? (
            <Button
              kind="secondary"
              label="Unload"
              icon={ZapOff}
              disabled={busy || runtime.status === 'generating'}
              onPress={() => run(() => engine.unload())}
            />
          ) : null}
          {installed && isChat && !isActive ? (
            <Button
              kind="secondary"
              label="Use for chat"
              icon={CheckCircle2}
              onPress={() => run(() => models.setActiveModel(entry.id))}
            />
          ) : null}
          {installed ? (
            <Button
              kind="ghost"
              label="Verify"
              icon={ShieldCheck}
              disabled={busy}
              onPress={verify}
            />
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
    </Animated.View>
  );
}

export function ModelsScreen(): React.JSX.Element {
  const { models } = useServices();
  const state = useStore(models.state);
  const { colors, spacing } = useTheme();
  const device = state.device;
  const [showHidden, setShowHidden] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const all = Object.values(state.models).sort((a, b) => a.entry.rank - b.entry.rank);
  const listed = all.filter(isListed);
  const hidden = all.filter(v => !isListed(v));
  const chatModels = listed.filter(v => v.entry.kind === 'llm');
  const voiceModels = listed.filter(v => v.entry.kind === 'stt');

  const removeAll = () =>
    Alert.alert(
      'Remove all models?',
      'Every downloaded model and partial download is deleted from this phone. Conversations are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove all',
          style: 'destructive',
          onPress: () => {
            models
              .deleteAllModels()
              .then(freed =>
                Alert.alert('Models removed', `${formatBytes(freed)} of storage was freed.`),
              )
              .catch((e: unknown) =>
                Alert.alert('Something went wrong', userMessageFor(toAppError(e))),
              );
          },
        },
      ],
    );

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

      <SectionHeader title="Chat models" />
      {chatModels.map((v, i) => (
        <ModelCard key={v.entry.id} view={v} index={i} />
      ))}

      <SectionHeader title="Voice models" />
      {voiceModels.map((v, i) => (
        <ModelCard key={v.entry.id} view={v} index={i} />
      ))}

      {hidden.length > 0 ? (
        <Card testID="hidden-models">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showHidden }}
            onPress={() => setShowHidden(x => !x)}
            style={styles.row}
          >
            <AppText variant="bodyStrong" style={styles.flex}>
              {hidden.length} {hidden.length === 1 ? 'model is' : 'models are'} hidden on this phone
            </AppText>
            {showHidden ? (
              <ChevronUp size={18} color={colors.textMuted} />
            ) : (
              <ChevronDown size={18} color={colors.textMuted} />
            )}
          </Pressable>
          {showHidden ? (
            <Animated.View
              entering={FadeInDown.duration(200)}
              style={{ marginTop: spacing.sm, gap: 6 }}
            >
              {hidden.map(v => (
                <AppText key={v.entry.id} variant="caption">
                  •{' '}
                  <AppText variant="caption" style={styles.bold}>
                    {v.entry.displayName}
                  </AppText>
                  : {hiddenReason(v)}
                </AppText>
              ))}
              <AppText variant="caption" muted>
                Estimates use this phone's measured memory. Close other apps and re-check to update
                them.
              </AppText>
              <Button
                kind="secondary"
                label="Re-check this phone"
                icon={RefreshCw}
                loading={rechecking}
                onPress={() => {
                  setRechecking(true);
                  void models.refreshDevice().finally(() => setRechecking(false));
                }}
              />
            </Animated.View>
          ) : null}
        </Card>
      ) : null}

      <SectionHeader title="Storage" />
      <Card testID="model-storage">
        <KeyValue
          label="Used by models on this phone"
          value={state.storageBytes === null ? '…' : formatBytes(state.storageBytes)}
        />
        <AppText variant="caption" muted style={{ marginTop: 4 }}>
          Deleting a model removes its files, partial downloads and leftovers completely.
          Uninstalling the app also removes everything it stored.
        </AppText>
        {state.storageBytes !== null && state.storageBytes > 0 ? (
          <Button
            testID="remove-all-models"
            kind="ghost"
            label="Remove all models"
            icon={Trash2}
            onPress={removeAll}
            style={{ marginTop: spacing.sm }}
          />
        ) : null}
      </Card>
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
  resource: { padding: 10, borderRadius: 12, gap: 6 },
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  detailsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingLeft: 12,
  },
  bold: { fontWeight: '600' },
});
