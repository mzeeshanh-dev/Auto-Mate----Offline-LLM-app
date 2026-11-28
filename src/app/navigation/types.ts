import type { NavigatorScreenParams } from '@react-navigation/native';

export type TabParamList = {
  Chat: { conversationId?: string } | undefined;
  Models: undefined;
  Sources: undefined;
  Activity: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  History: undefined;
  Memory: undefined;
  Benchmark: undefined;
};
