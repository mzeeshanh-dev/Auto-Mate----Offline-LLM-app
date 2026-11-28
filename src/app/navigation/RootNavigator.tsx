import React, { useMemo } from 'react';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  type Theme as NavTheme,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import {
  Activity,
  BookOpen,
  Box,
  MessageSquare,
  Settings as SettingsIcon,
} from 'lucide-react-native';
import { useTheme } from '../theme/ThemeProvider';
import type { RootStackParamList, TabParamList } from './types';
import { ChatScreen } from '../../modules/chat/screens/ChatScreen';
import { HistoryScreen } from '../../modules/chat/screens/HistoryScreen';
import { ModelsScreen } from '../../modules/models/screens/ModelsScreen';
import { SourcesScreen } from '../../modules/search/screens/SourcesScreen';
import { ActivityScreen } from '../../modules/activity/screens/ActivityScreen';
import { BenchmarkScreen } from '../../modules/activity/screens/BenchmarkScreen';
import { SettingsScreen } from '../../modules/settings/screens/SettingsScreen';
import { MemoryScreen } from '../../modules/memory/screens/MemoryScreen';

const Tab = createBottomTabNavigator<TabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

function Tabs(): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <Tab.Navigator
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerShadowVisible: false,
      }}
    >
      <Tab.Screen
        name="Chat"
        component={ChatScreen}
        options={{ tabBarIcon: ({ color, size }) => <MessageSquare color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Models"
        component={ModelsScreen}
        options={{ tabBarIcon: ({ color, size }) => <Box color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Sources"
        component={SourcesScreen}
        options={{
          title: 'Sources',
          tabBarIcon: ({ color, size }) => <BookOpen color={color} size={size} />,
        }}
      />
      <Tab.Screen
        name="Activity"
        component={ActivityScreen}
        options={{ tabBarIcon: ({ color, size }) => <Activity color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{ tabBarIcon: ({ color, size }) => <SettingsIcon color={color} size={size} /> }}
      />
    </Tab.Navigator>
  );
}

export function RootNavigator(): React.JSX.Element {
  const theme = useTheme();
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
        }}
      >
        <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
        <Stack.Screen
          name="History"
          component={HistoryScreen}
          options={{ title: 'Conversations' }}
        />
        <Stack.Screen name="Memory" component={MemoryScreen} options={{ title: 'Memory' }} />
        <Stack.Screen
          name="Benchmark"
          component={BenchmarkScreen}
          options={{ title: 'Benchmark' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
