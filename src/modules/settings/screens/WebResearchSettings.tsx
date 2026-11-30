import React, { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import { CheckCircle2, KeyRound, Search, Trash2 } from 'lucide-react-native';
import { useServices, useStore } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  SectionHeader,
  Segmented,
  ToggleRow,
} from '../../../shared/components/primitives';
import { TextField } from '../../../shared/components/inputs';
import { toAppError, userMessageFor } from '../../../core/errors/AppError';
import { isHttpsBaseUrl, type SearchProvider } from '../types';

const BRAVE_KEY = /^[A-Za-z0-9_-]{10,200}$/;

const PROVIDER_HELP: Record<SearchProvider, string> = {
  tavily:
    'Full web search built for AI (Tavily), with the relevant text of each page. The admin adds the Tavily key in the admin panel. Without a key, Wikipedia is used.',
  wikipedia:
    'Built in and free, no key needed. Searches Wikipedia, which is updated continuously; best for facts about people, places, events and topics.',
  brave:
    'Full web and news results through your own free Brave Search API key (api-dashboard.search.brave.com). The key is encrypted with the Android Keystore and never leaves this phone except to Brave.',
  proxy: 'Your own Auto Mate search proxy (docs/deployment/search-proxy.md).',
};

export function WebResearchSettings(): React.JSX.Element {
  const { settings, research, secrets } = useServices();
  const current = useStore(settings.state);
  const { colors, spacing } = useTheme();
  const [proxyDraft, setProxyDraft] = useState(current.searchProxyUrl);
  const [keyDraft, setKeyDraft] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    secrets
      .get('brave_api_key')
      .then(k => alive && setHasKey(k !== null))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [secrets]);

  const save = (patch: Parameters<typeof settings.update>[0]) =>
    settings
      .update(patch)
      .catch((e: unknown) => Alert.alert('Settings', userMessageFor(toAppError(e))));

  const proxyError =
    proxyDraft !== '' && !isHttpsBaseUrl(proxyDraft) ? 'Must be an https:// URL' : null;
  const keyError =
    keyDraft !== '' && !BRAVE_KEY.test(keyDraft.trim())
      ? 'This does not look like a Brave API key'
      : null;

  const saveKey = async () => {
    const value = keyDraft.trim();
    if (!BRAVE_KEY.test(value)) {
      return;
    }
    try {
      await secrets.set('brave_api_key', value);
      setKeyDraft('');
      setHasKey(true);
      setTestResult(null);
    } catch (e) {
      Alert.alert('Could not save the key', userMessageFor(toAppError(e)));
    }
  };

  const removeKey = () =>
    Alert.alert('Remove the Brave key?', 'It is deleted from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          secrets
            .remove('brave_api_key')
            .then(() => setHasKey(false))
            .catch(() => undefined);
        },
      },
    ]);

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    const r = await research.probe();
    setTesting(false);
    setTestResult(
      r.ok
        ? `Working: ${r.count} result${r.count === 1 ? '' : 's'} from ${r.provider} in ${(
            r.ms / 1000
          ).toFixed(1)} s.`
        : r.message,
    );
  };

  return (
    <>
      <SectionHeader title="Web research" />
      <Card>
        <ToggleRow
          testID="toggle-web-research"
          label="Allow web research"
          description="Only the search text is sent to the provider, never your conversation. Answers are still written on this phone, with the sources listed."
          value={current.webResearchEnabled}
          onValueChange={v => void save({ webResearchEnabled: v })}
        />
        <ToggleRow
          testID="toggle-ask-before-search"
          label="Ask before each search"
          description="The assistant shows the exact search and waits for your OK."
          value={current.askBeforeSearch}
          onValueChange={v => void save({ askBeforeSearch: v })}
        />
        <ToggleRow
          label="Offer research automatically"
          description="Suggest a search for current information (news, prices, releases). When off, research happens only when you ask."
          value={current.autoResearch}
          onValueChange={v => void save({ autoResearch: v })}
        />

        <View style={{ marginTop: spacing.sm, gap: spacing.sm }}>
          <AppText variant="bodyStrong">Search provider</AppText>
          <Segmented<SearchProvider>
            testID="search-provider"
            value={current.searchProvider}
            onChange={searchProvider => {
              setTestResult(null);
              void save({ searchProvider });
            }}
            options={[
              { value: 'tavily', label: 'Tavily' },
              { value: 'wikipedia', label: 'Wikipedia' },
              { value: 'brave', label: 'Brave' },
              { value: 'proxy', label: 'Proxy' },
            ]}
          />
          <AppText variant="caption" muted>
            {PROVIDER_HELP[current.searchProvider]}
          </AppText>
        </View>

        {current.searchProvider === 'brave' ? (
          hasKey ? (
            <View style={[styles.keyRow, { marginTop: spacing.sm }]} testID="brave-key-saved">
              <CheckCircle2 size={16} color={colors.success} />
              <AppText variant="caption" style={styles.flex}>
                Key saved, encrypted on this phone.
              </AppText>
              <Button kind="ghost" label="Remove" icon={Trash2} onPress={removeKey} />
            </View>
          ) : (
            <View style={{ marginTop: spacing.sm }}>
              <TextField
                testID="brave-key-input"
                label="Brave Search API key"
                placeholder="Paste your key"
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                value={keyDraft}
                onChangeText={setKeyDraft}
                error={keyError}
              />
              <Button
                testID="brave-key-save"
                kind="secondary"
                label="Save key"
                icon={KeyRound}
                disabled={!BRAVE_KEY.test(keyDraft.trim())}
                onPress={() => void saveKey()}
              />
            </View>
          )
        ) : null}

        {current.searchProvider === 'proxy' ? (
          <TextField
            label="Search proxy URL"
            placeholder="https://your-proxy.example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={proxyDraft}
            onChangeText={setProxyDraft}
            onEndEditing={() => {
              if (!proxyError && proxyDraft !== current.searchProxyUrl) {
                void save({ searchProxyUrl: proxyDraft.trim() });
              }
            }}
            error={proxyError}
          />
        ) : null}

        <Button
          testID="test-search"
          kind="secondary"
          label="Test search"
          icon={Search}
          loading={testing}
          onPress={() => void test()}
          style={{ marginTop: spacing.sm }}
        />
        {testResult ? (
          <AppText variant="caption" testID="test-search-result" style={{ marginTop: 4 }}>
            {testResult}
          </AppText>
        ) : null}
      </Card>
    </>
  );
}

const styles = {
  flex: { flex: 1 },
  keyRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 },
};
