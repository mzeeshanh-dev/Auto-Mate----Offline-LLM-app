import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import {
  CheckCircle2,
  KeyRound,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Shield,
  Snowflake,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react-native';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import {
  AppText,
  Badge,
  Button,
  Card,
  SectionHeader,
  Segmented,
  ToggleRow,
} from '../../../shared/components/primitives';
import { ProgressBar, PromptDialog, TextField } from '../../../shared/components/inputs';
import { Screen } from '../../../shared/components/Screen';
import { toAppError, userMessageFor } from '../../../core/errors/AppError';
import { CUTOFF, DEFAULT_LIMITS, type GroqKeyInfo, type KeyLimits } from '../../cloud/GroqKeyPool';
import type { AppUser } from '../../auth/AuthService';
import { validateTavilyKey } from '../../search/web/tavily';

const STT_MODELS = ['whisper-large-v3-turbo', 'whisper-large-v3'];
/** Preferred chat models, best first; only those Groq lists for the key are offered. */
const CHAT_PREFERENCE = [
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-120b',
  'moonshotai/kimi-k2-instruct',
  'qwen/qwen3-32b',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
];

const fail = (title: string, e: unknown) => {
  const error = toAppError(e);
  Alert.alert(title, error.code === 'VALIDATION_FAILED' ? error.message : userMessageFor(error));
};

function clock(ts: number): string {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString()} ${time}`;
}

function UsageRow({ label, used, limit }: { label: string; used: number; limit: number }) {
  const { colors } = useTheme();
  const ratio = limit > 0 ? used / limit : 0;
  return (
    <View style={styles.usageRow}>
      <AppText variant="caption" style={styles.usageLabel}>
        {label}
      </AppText>
      <View style={styles.flex}>
        <ProgressBar value={ratio} />
      </View>
      <AppText
        variant="caption"
        color={ratio >= CUTOFF ? colors.danger : colors.textMuted}
        style={styles.usageValue}
      >
        {used.toLocaleString()} / {limit.toLocaleString()}
      </AppText>
    </View>
  );
}

function KeyCard({
  info,
  onLimits,
}: {
  info: GroqKeyInfo;
  onLimits: (info: GroqKeyInfo) => void;
}): React.JSX.Element {
  const { groqKeys } = useServices();
  const { spacing } = useTheme();
  const [busy, setBusy] = useState(false);
  const frozen = info.frozenUntil > Date.now();
  const status = !info.enabled
    ? { label: 'Disabled', tone: 'neutral' as const }
    : frozen
    ? { label: `Frozen until ${clock(info.frozenUntil)}`, tone: 'warning' as const }
    : { label: 'Active', tone: 'success' as const };

  const run = async (title: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(title, e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <View style={styles.rowBetween}>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">{info.label}</AppText>
          <AppText variant="caption" muted>
            gsk_••••{info.last4} · {info.totalRequests.toLocaleString()} requests ·{' '}
            {info.totalTokens.toLocaleString()} tokens
          </AppText>
        </View>
        <Badge label={status.label} tone={status.tone} icon={frozen ? Snowflake : undefined} />
      </View>
      {frozen && info.freezeReason ? (
        <AppText variant="caption" muted style={{ marginTop: 4 }}>
          Reason: {info.freezeReason}. It becomes active again automatically.
        </AppText>
      ) : null}
      {info.lastError ? (
        <AppText variant="caption" muted style={{ marginTop: 4 }}>
          Last error: {info.lastError}
        </AppText>
      ) : null}
      <View style={{ marginTop: spacing.sm, gap: 6 }}>
        <UsageRow label="RPM" used={info.used.rpm} limit={info.limits.rpm} />
        <UsageRow label="RPD" used={info.used.rpd} limit={info.limits.rpd} />
        <UsageRow label="TPM" used={info.used.tpm} limit={info.limits.tpm} />
        <UsageRow label="TPD" used={info.used.tpd} limit={info.limits.tpd} />
      </View>
      <View style={[styles.actions, { marginTop: spacing.sm }]}>
        <Button
          kind="secondary"
          label={info.enabled ? 'Disable' : 'Enable'}
          icon={info.enabled ? Pause : Play}
          disabled={busy}
          onPress={() => void run('Key', () => groqKeys.setEnabled(info.id, !info.enabled))}
          style={styles.action}
        />
        <Button
          kind="secondary"
          label="Validate"
          icon={RefreshCw}
          loading={busy}
          onPress={() =>
            void run('Validate', async () => {
              const ok = await groqKeys.revalidate(info.id);
              Alert.alert('Groq key', ok ? 'The key works.' : 'Groq rejected this key.');
            })
          }
          style={styles.action}
        />
        {frozen ? (
          <Button
            kind="secondary"
            label="Unfreeze"
            icon={Snowflake}
            disabled={busy}
            onPress={() => void run('Unfreeze', () => groqKeys.unfreeze(info.id))}
            style={styles.action}
          />
        ) : null}
        <Button
          kind="ghost"
          label="Limits"
          disabled={busy}
          onPress={() => onLimits(info)}
          style={styles.action}
        />
        <Button
          kind="ghost"
          label="Delete"
          icon={Trash2}
          disabled={busy}
          onPress={() =>
            Alert.alert('Delete key?', `${info.label} (••••${info.last4}) will be removed.`, [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => void run('Delete', () => groqKeys.removeKey(info.id)),
              },
            ])
          }
          style={styles.action}
        />
      </View>
    </Card>
  );
}

function parseLimits(text: string): KeyLimits | null {
  const n = text.split(/[\s,]+/).map(Number);
  if (n.length !== 4 || n.some(x => !Number.isInteger(x) || x <= 0)) {
    return null;
  }
  return { rpm: n[0]!, rpd: n[1]!, tpm: n[2]!, tpd: n[3]! };
}

function UserRow({ user, self, onChange }: { user: AppUser; self: boolean; onChange: () => void }) {
  const { auth } = useServices();
  const { colors } = useTheme();
  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
      onChange();
    } catch (e) {
      fail('Users', e);
    }
  };
  return (
    <View style={styles.userRow}>
      <View style={styles.flex}>
        <AppText variant="bodyStrong">
          {user.name}
          {self ? ' (you)' : ''}
        </AppText>
        <AppText variant="caption" muted>
          {user.email} · {user.role} · {user.status}
          {user.lastLoginAt ? ` · last sign-in ${clock(user.lastLoginAt)}` : ''}
        </AppText>
      </View>
      {self ? null : (
        <View style={styles.userActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={user.status === 'active' ? 'Disable user' : 'Enable user'}
            onPress={() =>
              void run(() =>
                auth.setUserStatus(user.id, user.status === 'active' ? 'disabled' : 'active'),
              )
            }
            style={styles.iconBtn}
          >
            {user.status === 'active' ? (
              <UserX size={20} color={colors.danger} />
            ) : (
              <UserCheck size={20} color={colors.success} />
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={user.role === 'admin' ? 'Make regular user' : 'Make admin'}
            onPress={() =>
              void run(() => auth.setUserRole(user.id, user.role === 'admin' ? 'user' : 'admin'))
            }
            style={styles.iconBtn}
          >
            <Shield size={20} color={user.role === 'admin' ? colors.success : colors.textMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete user"
            onPress={() =>
              Alert.alert('Delete user?', user.email, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: () => void run(() => auth.deleteUser(user.id)),
                },
              ])
            }
            style={styles.iconBtn}
          >
            <Trash2 size={20} color={colors.textMuted} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** Admin panel: Groq keys (round robin, 97% cutoff), models, Tavily key, users, password. */
export function AdminScreen(): React.JSX.Element {
  const { auth, groqKeys, settings, secrets } = useServices();
  const keys = useStore(groqKeys.keys);
  const current = useStore(settings.state);
  const authState = useStore(auth.state);
  const { spacing, colors } = useTheme();
  const [, tick] = useState(0);
  const [label, setLabel] = useState('');
  const [keyDraft, setKeyDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [limitsFor, setLimitsFor] = useState<GroqKeyInfo | null>(null);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [tavilyDraft, setTavilyDraft] = useState('');
  const [hasTavily, setHasTavily] = useState(false);
  const [tavilyBusy, setTavilyBusy] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '' });

  const loadUsers = useCallback(() => {
    auth
      .listUsers()
      .then(setUsers)
      .catch(() => undefined);
  }, [auth]);

  useEffect(() => {
    loadUsers();
    secrets
      .get('tavily_api_key')
      .then(k => setHasTavily(k !== null))
      .catch(() => undefined);
    // Refresh freeze timers and usage windows every 15 s.
    const timer = setInterval(() => tick(t => t + 1), 15_000);
    return () => clearInterval(timer);
  }, [loadUsers, secrets]);

  const save = (patch: Parameters<typeof settings.update>[0]) =>
    settings.update(patch).catch(e => fail('Settings', e));

  const addKey = async () => {
    setAdding(true);
    try {
      await groqKeys.addKey(label, keyDraft);
      setKeyDraft('');
      setLabel('');
      Alert.alert('Groq key added', 'The key was validated with Groq and stored encrypted.');
    } catch (e) {
      fail('Add key', e);
    } finally {
      setAdding(false);
    }
  };

  const models = groqKeys.availableModels;
  const chatOptions = models.length
    ? [
        ...CHAT_PREFERENCE.filter(m => models.includes(m)),
        ...models.filter(
          m =>
            !CHAT_PREFERENCE.includes(m) && !/whisper|tts|guard|orpheus|playai|compound/i.test(m),
        ),
      ].slice(0, 8)
    : CHAT_PREFERENCE.slice(0, 4);

  const active = keys.filter(k => k.enabled && k.frozenUntil <= Date.now()).length;

  return (
    <Screen scroll testID="admin-screen">
      <Card>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <AppText variant="bodyStrong">Groq cloud</AppText>
            <AppText variant="caption" muted>
              {keys.length} keys · {active} usable now · round robin with a 97% cutoff on RPM, RPD,
              TPM and TPD
            </AppText>
          </View>
          <Badge
            label={active > 0 ? 'Online' : 'No usable key'}
            tone={active > 0 ? 'success' : 'warning'}
          />
        </View>
        <ToggleRow
          label="Use Groq when available"
          description="Answers and voice recognition use Groq when a key is usable and the phone is online; otherwise the on-device model answers. Message text is sent to Groq."
          value={current.cloudEnabled}
          onValueChange={cloudEnabled => void save({ cloudEnabled })}
        />
      </Card>

      <SectionHeader title="Add Groq key" />
      <Card>
        <TextField
          label="Label"
          value={label}
          onChangeText={setLabel}
          placeholder="Key 1"
          maxLength={40}
        />
        <TextField
          testID="admin-groq-key"
          label="API key"
          value={keyDraft}
          onChangeText={setKeyDraft}
          placeholder="gsk_…"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          maxLength={220}
        />
        <Button
          testID="admin-add-key"
          label="Validate and add"
          icon={Plus}
          loading={adding}
          disabled={!keyDraft.trim()}
          onPress={() => void addKey()}
        />
        <AppText variant="caption" muted style={{ marginTop: spacing.xs }}>
          Keys are checked with Groq, then encrypted with the Android Keystore. Set each key's
          limits from console.groq.com → Settings → Limits for the chosen model; RPD and TPM are
          also read from Groq's responses.
        </AppText>
      </Card>

      {keys.length > 0 ? <SectionHeader title="Keys" /> : null}
      {keys.map(k => (
        <KeyCard key={k.id} info={k} onLimits={setLimitsFor} />
      ))}

      <SectionHeader title="Models" />
      <Card>
        <AppText variant="bodyStrong">Chat model</AppText>
        <View style={styles.chips}>
          {chatOptions.map(m => (
            <Pressable
              key={m}
              accessibilityRole="radio"
              accessibilityState={{ selected: current.cloudModel === m }}
              onPress={() => void save({ cloudModel: m })}
              style={[
                styles.chip,
                {
                  borderColor: current.cloudModel === m ? colors.primary : colors.border,
                  backgroundColor: current.cloudModel === m ? colors.accent : 'transparent',
                },
              ]}
            >
              <AppText variant="caption">{m}</AppText>
            </Pressable>
          ))}
        </View>
        {models.length === 0 ? (
          <AppText variant="caption" muted>
            Add or validate a key to load the models Groq offers to it.
          </AppText>
        ) : null}
        <AppText variant="bodyStrong" style={{ marginTop: spacing.md }}>
          Speech to text
        </AppText>
        <Segmented<string>
          value={current.cloudSttModel}
          onChange={cloudSttModel => void save({ cloudSttModel })}
          options={STT_MODELS.map(m => ({ value: m, label: m.replace('whisper-', '') }))}
        />
      </Card>

      <SectionHeader title="Web search (Tavily)" />
      <Card>
        {hasTavily ? (
          <View style={styles.rowBetween}>
            <Badge label="Key saved" tone="success" icon={CheckCircle2} />
            <Button
              kind="ghost"
              label="Remove"
              icon={Trash2}
              onPress={() =>
                void secrets
                  .remove('tavily_api_key')
                  .then(() => setHasTavily(false))
                  .catch(e => fail('Tavily', e))
              }
            />
          </View>
        ) : null}
        <TextField
          label={hasTavily ? 'Replace key' : 'Tavily API key'}
          value={tavilyDraft}
          onChangeText={setTavilyDraft}
          placeholder="tvly-…"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          maxLength={200}
        />
        <Button
          label="Validate and save"
          icon={KeyRound}
          loading={tavilyBusy}
          disabled={!/^tvly-[A-Za-z0-9_-]{10,}$/.test(tavilyDraft.trim())}
          onPress={() =>
            void (async () => {
              setTavilyBusy(true);
              const check = await validateTavilyKey(tavilyDraft.trim());
              if (check.ok) {
                await secrets.set('tavily_api_key', tavilyDraft.trim());
                await settings.update({ searchProvider: 'tavily', webResearchEnabled: true });
                setHasTavily(true);
                setTavilyDraft('');
                Alert.alert('Tavily', 'Key saved. Web search now uses Tavily.');
              } else {
                Alert.alert('Tavily', check.error ?? 'The key did not work.');
              }
              setTavilyBusy(false);
            })()
          }
        />
        <ToggleRow
          label="Web search"
          description="Let the assistant search the web when it needs current information."
          value={current.webResearchEnabled}
          onValueChange={webResearchEnabled => void save({ webResearchEnabled })}
        />
        <ToggleRow
          label="Ask before each search"
          value={current.askBeforeSearch}
          onValueChange={askBeforeSearch => void save({ askBeforeSearch })}
        />
        <AppText variant="caption" muted>
          Free plan: 1,000 searches a month (tavily.com). Only the search query is sent.
        </AppText>
      </Card>

      <SectionHeader title="Users" />
      <Card>
        {users.map(u => (
          <UserRow key={u.id} user={u} self={u.id === authState.user?.id} onChange={loadUsers} />
        ))}
      </Card>

      <SectionHeader title="Change admin password" />
      <Card>
        <TextField
          label="Current password"
          value={pw.current}
          onChangeText={v => setPw(p => ({ ...p, current: v }))}
          secureTextEntry
          autoCapitalize="none"
        />
        <TextField
          label="New password"
          value={pw.next}
          onChangeText={v => setPw(p => ({ ...p, next: v }))}
          secureTextEntry
          autoCapitalize="none"
        />
        <Button
          label="Change password"
          disabled={!pw.current || !pw.next}
          onPress={() =>
            void auth
              .changePassword(pw.current, pw.next)
              .then(() => {
                setPw({ current: '', next: '' });
                Alert.alert('Password', 'Password changed.');
              })
              .catch(e => fail('Password', e))
          }
        />
        <AppText variant="caption" muted style={{ marginTop: spacing.xs }}>
          The seeded admin password is known to whoever set up this build. Change it after the first
          sign-in.
        </AppText>
      </Card>

      <PromptDialog
        visible={limitsFor !== null}
        title={`Limits for ${limitsFor?.label ?? ''}: RPM RPD TPM TPD`}
        initialValue={
          limitsFor
            ? `${limitsFor.limits.rpm} ${limitsFor.limits.rpd} ${limitsFor.limits.tpm} ${limitsFor.limits.tpd}`
            : `${DEFAULT_LIMITS.rpm} ${DEFAULT_LIMITS.rpd} ${DEFAULT_LIMITS.tpm} ${DEFAULT_LIMITS.tpd}`
        }
        placeholder="30 1000 6000 100000"
        confirmLabel="Save"
        maxLength={60}
        validate={v => (parseLimits(v) ? null : 'Enter four whole numbers: RPM RPD TPM TPD')}
        onCancel={() => setLimitsFor(null)}
        onConfirm={v => {
          const limits = parseLimits(v);
          const target = limitsFor;
          setLimitsFor(null);
          if (limits && target) {
            groqKeys.setLimits(target.id, limits).catch(e => fail('Limits', e));
          }
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  usageRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  usageLabel: { width: 36 },
  usageValue: { minWidth: 96, textAlign: 'right' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: { flexGrow: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  userRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 8 },
  userActions: { flexDirection: 'row', gap: 4 },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
