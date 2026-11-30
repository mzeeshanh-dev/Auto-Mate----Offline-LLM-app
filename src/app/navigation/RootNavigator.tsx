import React, { useMemo } from 'react';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  type Theme as NavTheme,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTheme } from '../theme/ThemeProvider';
import type { RootStackParamList, TabParamList } from './types';
import { AnimatedTabBar, VOICE_BUTTON_OVERHANG } from './AnimatedTabBar';
import { ChatScreen } from '../../modules/chat/screens/ChatScreen';
import { HistoryScreen } from '../../modules/chat/screens/HistoryScreen';
import { VoiceScreen } from '../../modules/voice/screens/VoiceScreen';
import { ModelsScreen } from '../../modules/models/screens/ModelsScreen';
import { SourcesScreen } from '../../modules/search/screens/SourcesScreen';
import { ActivityScreen } from '../../modules/activity/screens/ActivityScreen';
import { BenchmarkScreen } from '../../modules/activity/screens/BenchmarkScreen';
import { SettingsScreen } from '../../modules/settings/screens/SettingsScreen';
import { MemoryScreen } from '../../modules/memory/screens/MemoryScreen';
import { AuthScreen } from '../../modules/auth/screens/AuthScreen';
import { AdminScreen } from '../../modules/admin/screens/AdminScreen';
import { useServices, useStore } from '../providers/ServicesProvider';

const Tab = createBottomTabNavigator<TabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

function Tabs(): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <Tab.Navigator
      tabBar={props => <AnimatedTabBar {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        animation: 'shift',
        // The raised voice button overlaps the top of the tab bar; keep content clear of it.
        sceneStyle: { paddingBottom: VOICE_BUTTON_OVERHANG },
      }}
    >
      <Tab.Screen name="Chat" component={ChatScreen} />
      <Tab.Screen name="History" component={HistoryScreen} options={{ title: 'Conversations' }} />
      <Tab.Screen name="Voice" component={VoiceScreen} options={{ headerShown: false }} />
      <Tab.Screen name="Models" component={ModelsScreen} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

export function RootNavigator(): React.JSX.Element {
  const theme = useTheme();
  const { auth } = useServices();
  const session = useStore(auth.state);
  const navTheme: NavTheme = useMemo(() => {
    const base = theme.scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: theme.colors.primary,
        background: theme.colors.background,
        card: theme.colors.surface,
        text: theme.colors.text,
        border: theme.colors.border,
      },
    };
  }, [theme]);

  return (
    <NavigationContainer theme={navTheme}>
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.background },
          headerTintColor: theme.colors.text,
          headerShadowVisible: false,
          animation: 'slide_from_right',
        }}
      >
        {session.status !== 'signed_in' ? (
          // Signed out: only the sign-in screen exists, so nothing else can be opened.
          <Stack.Screen name="Auth" component={AuthScreen} options={{ headerShown: false }} />
        ) : (
          <>
            <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
            <Stack.Screen name="Memory" component={MemoryScreen} options={{ title: 'Memory' }} />
            <Stack.Screen name="Sources" component={SourcesScreen} options={{ title: 'Sources' }} />
            <Stack.Screen
              name="Activity"
              component={ActivityScreen}
              options={{ title: 'Activity' }}
            />
            <Stack.Screen
              name="Benchmark"
              component={BenchmarkScreen}
              options={{ title: 'Benchmark' }}
            />
            {session.user?.role === 'admin' ? (
              <Stack.Screen
                name="Admin"
                component={AdminScreen}
                options={{ title: 'Admin panel' }}
              />
            ) : null}
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
