/**
 * Screen-level tests with the real composition root (real services, real SQLite
 * via node:sqlite) and test doubles only for native modules.
 */
import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { createAppServices, type AppServices } from '../../src/app/composition';
import { ServicesProvider } from '../../src/app/providers/ServicesProvider';
import { ThemeProvider } from '../../src/app/theme/ThemeProvider';
import { NetworkMonitor } from '../../src/infrastructure/networking/NetworkMonitor';
import { ChatScreen } from '../../src/modules/chat/screens/ChatScreen';
import { ModelsScreen } from '../../src/modules/models/screens/ModelsScreen';
import { SettingsScreen } from '../../src/modules/settings/screens/SettingsScreen';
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
jest.mock('react-native-markdown-display', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({ children }: { children: string }) => <Text>{children}</Text>,
  };
});
jest.mock('markdown-it', () => ({
  __esModule: true,
  default: class {
    disable() {
      return this;
    }
  },
}));

async function services(files = new FakeModelFiles()): Promise<AppServices> {
  return createAppServices({
    db: createTestDatabase(),
    files,
    engine: new FakeEngine(),
    network: new NetworkMonitor(),
    searchClientFor: () => null,
    secrets: new MemorySecrets(),
    voice: fakeVoicePlatform(),
  });
}

async function show(s: AppServices, ui: React.ReactElement) {
  return render(
    <ServicesProvider services={s}>
      <ThemeProvider settings={s.settings}>{ui}</ThemeProvider>
    </ServicesProvider>,
  );
}

const chatProps = () =>
  ({
    navigation: mockNavigation,
    route: { key: 'Chat', name: 'Chat', params: undefined },
  } as unknown as React.ComponentProps<typeof ChatScreen>);

beforeEach(() => jest.clearAllMocks());

describe('first launch', () => {
  it('shows the no-model empty state with a clear download action', async () => {
    const s = await services();
    await show(s, <ChatScreen {...chatProps()} />);
    expect(screen.getByTestId('empty-no-model')).toBeTruthy();
    expect(screen.getByText('No model installed')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('go-to-models'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Models');
    expect(screen.getByTestId('composer-input').props.editable).toBe(false);
  });

  it('Models screen shows real device facts, model details and a Download action', async () => {
    const s = await services();
    await show(s, <ModelsScreen />);
    const card = within(screen.getByTestId('model-card-qwen3-0.6b'));
    expect(card.getByText('Qwen3 0.6B')).toBeTruthy();
    expect(card.getByText('Not installed')).toBeTruthy();
    expect(card.getByTestId('compat-badge')).toBeTruthy();
    expect(card.getByText('Compatible')).toBeTruthy();
    expect(card.getByTestId('resource-memory')).toBeTruthy();
    expect(card.getByTestId('download-button')).toBeTruthy();
    expect(screen.getByText('Physical RAM (reported by Android)')).toBeTruthy();
    // Voice models are listed in their own section.
    expect(screen.getByTestId('model-card-whisper-base')).toBeTruthy();
    // 7.6 GB phone with 3 GB free: the 4B model does not fit and is hidden, with the reason.
    expect(screen.queryByTestId('model-card-qwen3-4b')).toBeNull();
    expect(screen.getByTestId('hidden-models')).toBeTruthy();
    await fireEvent.press(screen.getByText(/hidden on this phone/));
    expect(screen.getByText(/Qwen3 4B/)).toBeTruthy();
  });

  it('download asks for confirmation, then enqueues the verified manifest request', async () => {
    const files = new FakeModelFiles();
    const s = await services(files);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find(b => b.text === 'Download')?.onPress?.();
    });
    await show(s, <ModelsScreen />);
    await fireEvent.press(
      within(screen.getByTestId('model-card-qwen3-0.6b')).getByTestId('download-button'),
    );
    await new Promise(r => setTimeout(r, 0));
    expect(alert).toHaveBeenCalled();
    expect(files.enqueued).toHaveLength(1);
    expect(s.models.state.getSnapshot().models['qwen3-0.6b']?.state).toBe('QUEUED');
    s.models.dispose();
  });
});

describe('unsupported device', () => {
  it('explains why and offers no download', async () => {
    const files = new FakeModelFiles();
    files.device = { ...files.device, abis: ['armeabi-v7a', 'armeabi'] };
    const s = await services(files);
    await show(s, <ModelsScreen />);
    expect(screen.queryByTestId('download-button')).toBeNull();
    await fireEvent.press(screen.getByText(/hidden on this phone/));
    expect(screen.getAllByText(/64-bit processor/).length).toBeGreaterThan(0);
  });
});

describe('settings', () => {
  it('web research consent is off by default and can be enabled', async () => {
    const s = await services();
    await show(s, <SettingsScreen />);
    const toggle = screen.getByTestId('toggle-web-research');
    expect(toggle.props.value).toBe(false);
    await fireEvent(toggle, 'valueChange', true);
    await new Promise(r => setTimeout(r, 0));
    expect(s.settings.current.webResearchEnabled).toBe(true);
  });
});
