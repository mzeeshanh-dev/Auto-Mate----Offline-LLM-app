/**
 * Phase 3 UI: web research settings (provider, encrypted key, test search),
 * the approval card and follow-up chips.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { createAppServices, type AppServices } from '../../src/app/composition';
import { ServicesProvider } from '../../src/app/providers/ServicesProvider';
import { ThemeProvider } from '../../src/app/theme/ThemeProvider';
import { MemorySecrets } from '../../src/infrastructure/native/secrets';
import { NetworkMonitor } from '../../src/infrastructure/networking/NetworkMonitor';
import { ApprovalCard, SuggestionChips } from '../../src/modules/chat/components/AgentCards';
import type { SearchClient } from '../../src/modules/search/services/SearchClient';
import { WebResearchSettings } from '../../src/modules/settings/screens/WebResearchSettings';
import { createTestDatabase } from '../support/NodeSqliteDatabase';
import { FakeModelFiles } from '../support/FakeModelFiles';
import { fakeVoicePlatform } from '../support/FakeVoice';
import { FakeEngine } from '../support/fakes';

const client: SearchClient = {
  research: async query => ({
    query,
    provider: 'wikipedia',
    sources: [
      {
        url: 'https://en.wikipedia.org/wiki/Pakistan',
        title: 'Pakistan',
        domain: 'en.wikipedia.org',
        publishedAt: null,
        retrievedAt: 1,
        excerpt: 'Pakistan is a country in South Asia.'.repeat(3),
        fetched: true,
        isPrimary: false,
      },
    ],
  }),
};

async function services(secrets = new MemorySecrets()) {
  const s = await createAppServices({
    db: createTestDatabase(),
    files: new FakeModelFiles(),
    engine: new FakeEngine(),
    network: new NetworkMonitor(),
    searchClientFor: settings =>
      settings.searchProvider === 'brave'
        ? null
        : settings.searchProvider === 'wikipedia'
        ? client
        : null,
    secrets,
    voice: fakeVoicePlatform(),
  });
  return { s, secrets };
}

function show(s: AppServices, ui: React.ReactElement) {
  return render(
    <ServicesProvider services={s}>
      <ThemeProvider settings={s.settings}>{ui}</ThemeProvider>
    </ServicesProvider>,
  );
}

const tick = () => new Promise(r => setTimeout(r, 10));

describe('WebResearchSettings', () => {
  it('defaults to Wikipedia, asks before each search, and the test search really runs', async () => {
    const { s } = await services();
    expect(s.settings.current).toMatchObject({
      searchProvider: 'wikipedia',
      askBeforeSearch: true,
      webResearchEnabled: false,
    });
    await show(s, <WebResearchSettings />);
    await fireEvent.press(screen.getByTestId('test-search'));
    await tick();
    expect(screen.getByTestId('test-search-result').props.children).toMatch(
      /Working: 1 result from wikipedia/,
    );
  });

  it('stores a Brave key only through the encrypted secret store and never in settings', async () => {
    const { s, secrets } = await services();
    await show(s, <WebResearchSettings />);
    await fireEvent.press(screen.getByLabelText('Brave'));
    await tick();
    expect(s.settings.current.searchProvider).toBe('brave');
    await fireEvent.changeText(screen.getByTestId('brave-key-input'), 'bad key');
    expect(screen.getByText('This does not look like a Brave API key')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('brave-key-input'), 'TESTvalid_key_123456789');
    await fireEvent.press(screen.getByTestId('brave-key-save'));
    await tick();
    expect(await secrets.get('brave_api_key')).toBe('TESTvalid_key_123456789');
    expect(JSON.stringify(s.settings.current)).not.toContain('TESTvalid');
    expect(screen.getByTestId('brave-key-saved')).toBeTruthy();
  });

  it('explains when the selected provider is not set up', async () => {
    const { s } = await services();
    await s.settings.update({ searchProvider: 'brave' });
    await show(s, <WebResearchSettings />);
    await fireEvent.press(screen.getByTestId('test-search'));
    await tick();
    expect(screen.getByTestId('test-search-result').props.children).toMatch(/not set up/);
  });
});

describe('ApprovalCard and SuggestionChips', () => {
  it('shows the exact query and reports the choice', async () => {
    const { s } = await services();
    const onChoose = jest.fn();
    await show(
      s,
      <ApprovalCard
        action={{ id: 'a1', kind: 'web_search', query: 'latest cricket news', messageId: 'm' }}
        onChoose={onChoose}
      />,
    );
    expect(screen.getByTestId('approval-query').props.children).toEqual([
      '“',
      'latest cricket news',
      '”',
    ]);
    await fireEvent.press(screen.getByTestId('approve-once'));
    await fireEvent.press(screen.getByTestId('approve-always'));
    await fireEvent.press(screen.getByTestId('approve-decline'));
    expect(onChoose.mock.calls.map(c => c[0])).toEqual(['once', 'always', 'decline']);
  });

  it('sends a follow-up when a chip is tapped', async () => {
    const { s } = await services();
    const onPick = jest.fn();
    await show(
      s,
      <SuggestionChips suggestions={['Tell me more', 'Give an example']} onPick={onPick} />,
    );
    await fireEvent.press(screen.getByTestId('followup-1'));
    expect(onPick).toHaveBeenCalledWith('Give an example');
  });
});

describe('voice data prompt', () => {
  it('reports a missing Hindi voice for Roman Urdu and opens the installer', async () => {
    const { s } = await services();
    const voicePlatform = fakeVoicePlatform();
    voicePlatform.tts.languages = { 'en-US': 'offline', 'hi-IN': 'missing_data' };
    const s2 = await createAppServices({
      db: createTestDatabase(),
      files: new FakeModelFiles(),
      engine: new FakeEngine(),
      network: new NetworkMonitor(),
      searchClientFor: () => null,
      secrets: new MemorySecrets(),
      voice: voicePlatform,
    });
    await s2.settings.update({ voice: { ...s2.settings.current.voice, language: 'roman-ur' } });
    expect(await s2.voice.speechOutputStatus()).toEqual({
      canSpeak: true,
      missingLanguage: 'Hindi',
    });
    expect(await s2.voice.installVoiceData()).toBe(true);
    expect(voicePlatform.tts.installs).toBe(1);
    expect(await s.voice.speechOutputStatus()).toEqual({ canSpeak: true, missingLanguage: null });
  });
});

describe('least-privilege manifest and launcher icon', () => {
  const manifest = fs.readFileSync(
    path.join(__dirname, '../../android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );

  it.each([
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.DOWNLOAD_WITHOUT_NOTIFICATION',
  ])('removes the library permission %s', perm => {
    expect(manifest).toMatch(new RegExp(`${perm.replace(/\./g, '\\.')}" tools:node="remove"`));
  });

  it('removes the exported blob-util download receiver and keeps backups off', () => {
    expect(manifest).toMatch(/ReactNativeBlobUtilBackgroundReceiver"\s+tools:node="remove"/);
    expect(manifest).toContain('android:allowBackup="false"');
  });

  it('ships an adaptive icon with a monochrome layer', () => {
    const icon = fs.readFileSync(
      path.join(__dirname, '../../android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'),
      'utf8',
    );
    expect(icon).toContain('@drawable/ic_launcher_foreground');
    expect(icon).toContain('<monochrome');
  });
});
