import type { NavigatorScreenParams } from '@react-navigation/native';

/** Five bottom tabs; Voice is the raised centre button. */
export type TabParamList = {
  Chat: { conversationId?: string } | undefined;
  History: undefined;
  Voice: undefined;
  Models: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  Memory: undefined;
  Benchmark: undefined;
  Sources: undefined;
  Activity: undefined;
  Admin: undefined;
  Auth: undefined;
};
