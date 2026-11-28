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

// Reanimated: animations are presentation only. A small deterministic stand-in
// renders Animated components as plain views and resolves every animation to its
// final value, so component tests exercise real UI logic without the native runtime.
jest.mock('react-native-reanimated', () => {
  const mockRN = jest.requireActual('react-native');
  const mockReact = jest.requireActual('react');
  const builder: unknown = new Proxy(function mockBuilder() {}, {
    get: () => () => builder,
    apply: () => builder,
  });
  const identity = (x: unknown) => x;
  const easing = new Proxy({}, { get: () => () => identity });
  const interpolate = (v: number, input: number[], output: number[]) => {
    const i = Math.max(
      0,
      Math.min(
        input.length - 2,
        input.findIndex((x, k) => v <= input[k + 1]!),
      ),
    );
    const [a, b] = [input[i]!, input[i + 1]!];
    const tt = b === a ? 0 : Math.min(1, Math.max(0, (v - a) / (b - a)));
    return output[i]! + (output[i + 1]! - output[i]!) * tt;
  };
  const Animated = {
    View: mockRN.View,
    Text: mockRN.Text,
    ScrollView: mockRN.ScrollView,
    FlatList: mockRN.FlatList,
    createAnimatedComponent: identity,
  };
  return {
    __esModule: true,
    default: Animated,
    ...Animated,
    useSharedValue: (v: unknown) => mockReact.useRef({ value: v }).current,
    useAnimatedStyle: (fn: () => object) => fn(),
    withTiming: identity,
    withSpring: identity,
    withRepeat: identity,
    withDelay: (_d: number, v: unknown) => v,
    withSequence: (...v: unknown[]) => v[v.length - 1],
    cancelAnimation: () => undefined,
    interpolate,
    interpolateColor: (_v: number, _i: number[], out: string[]) => out[0],
    Easing: easing,
    FadeIn: builder,
    FadeOut: builder,
    FadeInDown: builder,
    FadeInUp: builder,
    LinearTransition: builder,
  };
});
