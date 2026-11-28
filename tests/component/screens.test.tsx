/**
 * Screen-level tests with the real composition root (real services, real SQLite
 * via node:sqlite) and test doubles only for native modules.
 */
import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { createAppServices, type AppServices } from '../../src/app/composition';
import { ServicesProvider } from '../../src/app/providers/ServicesProvider';
import { ThemeProvider } from '../../src/app/theme/ThemeProvider';
import { NetworkMonitor } from '../../src/infrastructure/networking/NetworkMonitor';
import { ChatScreen } from '../../src/modules/chat/screens/ChatScreen';
import { ModelsScreen } from '../../src/modules/models/screens/ModelsScreen';
import { SettingsScreen } from '../../src/modules/settings/screens/SettingsScreen';
import { createTestDatabase } from '../support/NodeSqliteDatabase';
import { FakeModelFiles } from '../support/FakeModelFiles';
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
    expect(screen.getByText('Qwen3 0.6B')).toBeTruthy();
    expect(screen.getByText('Not installed')).toBeTruthy();
    expect(screen.getByTestId('compat-badge')).toBeTruthy();
    expect(screen.getByText('Compatible')).toBeTruthy();
    expect(screen.getByText('Physical RAM (reported by Android)')).toBeTruthy();
    expect(screen.getByTestId('download-button')).toBeTruthy();
  });

  it('download asks for confirmation, then enqueues the verified manifest request', async () => {
    const files = new FakeModelFiles();
    const s = await services(files);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find(b => b.text === 'Download')?.onPress?.();
    });
    await show(s, <ModelsScreen />);
    await fireEvent.press(screen.getByTestId('download-button'));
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
    expect(screen.getByText('Unsupported')).toBeTruthy();
    expect(screen.getByText(/64-bit processor/)).toBeTruthy();
    expect(screen.queryByTestId('download-button')).toBeNull();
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
