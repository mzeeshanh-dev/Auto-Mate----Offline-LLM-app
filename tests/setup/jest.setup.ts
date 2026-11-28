/* Global Jest setup: mock native modules that have no JS implementation. */
import mockSafeAreaContext from 'react-native-safe-area-context/jest/mock';

jest.mock('react-native-safe-area-context', () => mockSafeAreaContext);

jest.mock('@op-engineering/op-sqlite', () => ({
  open: () => {
    throw new Error('op-sqlite is not available in Jest; inject createTestDatabase() instead');
  },
}));

// Icons are purely presentational; lucide ships ESM (.mjs) that Jest does not transform.
jest.mock('lucide-react-native', () => {
  const mockReact = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return new Proxy(
    { __esModule: true },
    {
      get: (target: Record<string, unknown>, name: string | symbol) =>
        name === '__esModule'
          ? true
          : name in target
          ? target[name as string]
          : () => mockReact.createElement(MockView, { testID: `icon-${String(name)}` }),
    },
  );
});

jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: { setString: jest.fn(), getString: jest.fn(async () => '') },
}));

jest.mock('@react-native-community/netinfo', () => {
  const mockListeners = new Set<unknown>();
  const mockState = {
    isConnected: true,
    isInternetReachable: true,
    type: 'wifi',
    details: { isConnectionExpensive: false },
  };
  return {
    __esModule: true,
    default: {
      fetch: jest.fn(async () => mockState),
      addEventListener: jest.fn((mockListener: unknown) => {
        mockListeners.add(mockListener);
        return () => mockListeners.delete(mockListener);
      }),
    },
  };
});
