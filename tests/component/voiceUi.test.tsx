/**
 * Phase 2 UI: voice screen, composer voice entry, tab bar and settings links,
 * rendered with the real composition root and test doubles for native code.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { createAppServices, type AppServices } from '../../src/app/composition';
import { ServicesProvider } from '../../src/app/providers/ServicesProvider';
import { ThemeProvider } from '../../src/app/theme/ThemeProvider';
import { AnimatedTabBar } from '../../src/app/navigation/AnimatedTabBar';
import { NetworkMonitor } from '../../src/infrastructure/networking/NetworkMonitor';
import { Composer } from '../../src/modules/chat/components/Composer';
import { BUNDLED_MANIFEST, parseManifest } from '../../src/modules/models/catalog/manifest';
import { SettingsScreen } from '../../src/modules/settings/screens/SettingsScreen';
import { VoiceScreen } from '../../src/modules/voice/screens/VoiceScreen';
import type { InstallMarker } from '../../src/infrastructure/native/AutoMateNative';
import { MemorySecrets } from '../../src/infrastructure/native/secrets';
import { createTestDatabase } from '../support/NodeSqliteDatabase';
import { FakeModelFiles } from '../support/FakeModelFiles';
import { fakeVoicePlatform } from '../support/FakeVoice';
import { FakeEngine } from '../support/fakes';

const mockNavigation = { navigate: jest.fn(), setOptions: jest.fn(), setParams: jest.fn() };

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  const mockReact = jest.requireActual('react');
  return {
    ...actual,
    useFocusEffect: (cb: () => void) => mockReact.useEffect(cb, [cb]),
    useNavigation: () => mockNavigation,
  };
});

const manifest = parseManifest(BUNDLED_MANIFEST);

function install(files: FakeModelFiles, ids: string[]) {
  for (const id of ids) {
    const e = manifest.models.find(m => m.id === id)!;
    const marker: InstallMarker = {
      modelId: e.id,
      version: e.version,
      installedAt: 1,
      files: e.files.map(f => ({
        fileName: f.fileName,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        actualSizeBytes: f.sizeBytes,
        absolutePath: `/data/models/${e.id}/${f.fileName}`,
      })),
    };
    files.markers[`${e.id}@${e.version}`] = marker;
  }
}

async function services(installed: string[] = []) {
  const files = new FakeModelFiles();
  install(files, installed);
  const voice = fakeVoicePlatform();
  const s = await createAppServices({
    db: createTestDatabase(),
    files,
    engine: new FakeEngine(),
    network: new NetworkMonitor(),
    searchClientFor: () => null,
    secrets: new MemorySecrets(),
    voice,
  });
  return { s, voice };
}

function show(s: AppServices, ui: React.ReactElement) {
  return render(
    <ServicesProvider services={s}>
      <ThemeProvider settings={s.settings}>{ui}</ThemeProvider>
    </ServicesProvider>,
  );
}

beforeEach(() => jest.clearAllMocks());

describe('VoiceScreen', () => {
  it('asks for a chat model first, then a voice model', async () => {
    const none = await services();
    await show(none.s, <VoiceScreen />);
    expect(screen.getByText('Install a chat model first')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('voice-go-models'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Tabs', { screen: 'Models' });
  });

  it('asks for a voice model when only a chat model is installed', async () => {
    const chatOnly = await services(['qwen3-0.6b']);
    await show(chatOnly.s, <VoiceScreen />);
    expect(screen.getByText('Download a voice model')).toBeTruthy();
  });

  it('shows the orb, language switch and controls when ready; tapping starts listening', async () => {
    const { s, voice } = await services(['qwen3-0.6b', 'whisper-base']);
    await show(s, <VoiceScreen />);
    expect(screen.getByTestId('voice-screen')).toBeTruthy();
    expect(screen.getByText('Tap to talk')).toBeTruthy();
    expect(screen.getByText(/Whisper Base/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('voice-orb'));
    await new Promise(r => setTimeout(r, 10));
    expect(voice.audio.started).toBe(1);
    expect(screen.getByText('Listening…')).toBeTruthy();
    expect(screen.getByText('Noise suppression on')).toBeTruthy();
    expect(screen.getByTestId('voice-stop')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('voice-stop'));
    expect(screen.getByText('Tap to talk')).toBeTruthy();
  });

  it('switches language and toggles speaking/hands-free in settings', async () => {
    const { s } = await services(['qwen3-0.6b', 'whisper-base']);
    await show(s, <VoiceScreen />);
    await fireEvent.press(screen.getByLabelText('Roman Urdu'));
    await fireEvent.press(screen.getByTestId('voice-handsfree'));
    await fireEvent.press(screen.getByTestId('voice-autospeak'));
    await new Promise(r => setTimeout(r, 10));
    expect(s.settings.current.voice).toMatchObject({
      language: 'roman-ur',
      handsFree: true,
      autoSpeak: false,
    });
  });

  it('shows a readable error when the microphone permission is denied', async () => {
    const { s, voice } = await services(['qwen3-0.6b', 'whisper-base']);
    voice.permissions.granted = false;
    await show(s, <VoiceScreen />);
    await fireEvent.press(screen.getByTestId('voice-orb'));
    await new Promise(r => setTimeout(r, 10));
    expect(screen.getByTestId('voice-error')).toBeTruthy();
    expect(screen.getByText(/Microphone access is off/)).toBeTruthy();
  });
});

describe('Composer voice entry', () => {
  it('shows a mic button while empty that opens voice mode, and Send once text is typed', async () => {
    const { s } = await services();
    const onVoice = jest.fn();
    const onSend = jest.fn();
    await show(
      s,
      <Composer
        busy={false}
        disabled={false}
        researchAvailable={false}
        onSend={onSend}
        onStop={() => undefined}
        onVoice={onVoice}
      />,
    );
    await fireEvent.press(screen.getByTestId('voice-button'));
    expect(onVoice).toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('composer-input'), 'hello');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(onSend).toHaveBeenCalledWith('hello', false);
  });
});

describe('AnimatedTabBar', () => {
  it('renders five tabs with the voice button in the centre and navigates on press', async () => {
    const { s } = await services();
    const routes = ['Chat', 'History', 'Voice', 'Models', 'Settings'].map(name => ({
      key: `${name}-key`,
      name,
      params: undefined,
    }));
    const navigation = { emit: jest.fn(() => ({ defaultPrevented: false })), navigate: jest.fn() };
    const props = {
      state: { index: 0, routes },
      navigation,
      descriptors: {},
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
    } as unknown as BottomTabBarProps;
    await show(s, <AnimatedTabBar {...props} />);
    for (const name of ['Chat', 'History', 'Voice', 'Models', 'Settings']) {
      expect(screen.getByTestId(`tab-${name}`)).toBeTruthy();
    }
    await fireEvent.press(screen.getByTestId('tab-Voice'));
    expect(navigation.navigate).toHaveBeenCalledWith('Voice', undefined);
    await fireEvent.press(screen.getByTestId('tab-Chat'));
    expect(navigation.navigate).toHaveBeenCalledTimes(1); // already focused: no navigation
  });
});

describe('Settings links and voice section', () => {
  it('links to Memory, Sources, Activity and Benchmark', async () => {
    const { s } = await services();
    await show(s, <SettingsScreen />);
    for (const [id, route] of [
      ['link-memory', 'Memory'],
      ['link-sources', 'Sources'],
      ['link-activity', 'Activity'],
      ['link-benchmark', 'Benchmark'],
    ] as const) {
      await fireEvent.press(screen.getByTestId(id));
      expect(mockNavigation.navigate).toHaveBeenCalledWith(route);
    }
    expect(screen.getByTestId('settings-voice-language')).toBeTruthy();
  });
});
