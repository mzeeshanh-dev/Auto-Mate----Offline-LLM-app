import React, { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { History, Mic, MessageSquare, Settings, Box, type LucideIcon } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeProvider';
import { AppText } from '../../shared/components/primitives';
import { useServices, useStore } from '../providers/ServicesProvider';
import type { TabParamList } from './types';

const ICONS: Record<keyof TabParamList, LucideIcon> = {
  Chat: MessageSquare,
  History,
  Voice: Mic,
  Models: Box,
  Settings,
};

const LABELS: Record<keyof TabParamList, string> = {
  Chat: 'Chat',
  History: 'History',
  Voice: 'Voice',
  Models: 'Models',
  Settings: 'Settings',
};

const ORB = 64;
const BAR = 64;
/** How far the voice button (and its halo) rises above the tab bar. */
export const VOICE_BUTTON_OVERHANG = ORB / 2 - 2;

function TabItem({
  name,
  focused,
  onPress,
  onLongPress,
}: {
  name: keyof TabParamList;
  focused: boolean;
  onPress: () => void;
  onLongPress: () => void;
}): React.JSX.Element {
  const { colors } = useTheme();
  const progress = useSharedValue(focused ? 1 : 0);
  useEffect(() => {
    progress.value = withSpring(focused ? 1 : 0, { damping: 16, stiffness: 180 });
  }, [focused, progress]);

  const iconStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(progress.value, [0, 1], [2, -2]) },
      { scale: interpolate(progress.value, [0, 1], [1, 1.12]) },
    ],
  }));
  const pillStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scaleX: interpolate(progress.value, [0, 1], [0.4, 1]) }],
  }));
  const Icon = ICONS[name];
  return (
    <Pressable
      testID={`tab-${name}`}
      accessibilityRole="tab"
      accessibilityLabel={LABELS[name]}
      accessibilityState={{ selected: focused }}
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.item}
      android_ripple={{ color: colors.glow, borderless: true, radius: 32 }}
    >
      <Animated.View style={[styles.pill, { backgroundColor: colors.accent }, pillStyle]} />
      <Animated.View style={iconStyle}>
        <Icon size={22} color={focused ? colors.primary : colors.textMuted} />
      </Animated.View>
      <AppText
        variant="caption"
        color={focused ? colors.primary : colors.textMuted}
        style={[styles.label, focused && styles.labelActive]}
      >
        {LABELS[name]}
      </AppText>
    </Pressable>
  );
}

/** Raised centre button; it breathes while idle and pulses with the voice state. */
function VoiceOrbButton({
  focused,
  onPress,
}: {
  focused: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const { colors } = useTheme();
  const { voice } = useServices();
  const voiceState = useStore(voice.state);
  const active = voiceState.phase !== 'idle' && voiceState.phase !== 'error';
  const breath = useSharedValue(0);
  const press = useSharedValue(1);

  useEffect(() => {
    // Pulse only while voice is busy: an endless idle animation keeps the UI thread
    // awake (battery) and stops accessibility/automation tools from seeing an idle UI.
    cancelAnimation(breath);
    breath.value = active
      ? withRepeat(withTiming(1, { duration: 700, easing: Easing.inOut(Easing.sin) }), -1, true)
      : withTiming(0.5, { duration: 300 });
  }, [active, breath]);

  const haloStyle = useAnimatedStyle(() => ({
    opacity: interpolate(breath.value, [0, 1], [0.35, active ? 0.9 : 0.6]),
    transform: [{ scale: interpolate(breath.value, [0, 1], [1, active ? 1.35 : 1.18]) }],
  }));
  const orbStyle = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));

  return (
    <View style={styles.orbSlot} pointerEvents="box-none">
      <Animated.View
        pointerEvents="none"
        style={[styles.halo, { backgroundColor: colors.glow }, haloStyle]}
      />
      <Pressable
        testID="tab-Voice"
        accessibilityRole="button"
        accessibilityLabel="Voice assistant"
        accessibilityState={{ selected: focused }}
        onPress={onPress}
        onPressIn={() => {
          press.value = withSpring(0.9, { damping: 12, stiffness: 260 });
        }}
        onPressOut={() => {
          press.value = withSpring(1, { damping: 10, stiffness: 220 });
        }}
      >
        <Animated.View
          style={[
            styles.orb,
            {
              backgroundColor: focused ? colors.secondary : colors.primary,
              borderColor: colors.background,
              shadowColor: colors.secondary,
            },
            orbStyle,
          ]}
        >
          <Mic size={28} color={colors.textInverse} />
        </Animated.View>
      </Pressable>
    </View>
  );
}

export function AnimatedTabBar({ state, navigation }: BottomTabBarProps): React.JSX.Element {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: colors.elevated,
          borderTopColor: colors.border,
          paddingBottom: insets.bottom,
          height: BAR + insets.bottom,
        },
      ]}
    >
      {state.routes.map((route, index) => {
        const name = route.name as keyof TabParamList;
        const focused = state.index === index;
        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) {
            navigation.navigate(route.name, route.params);
          }
        };
        const onLongPress = () => navigation.emit({ type: 'tabLongPress', target: route.key });
        if (name === 'Voice') {
          return <VoiceOrbButton key={route.key} focused={focused} onPress={onPress} />;
        }
        return (
          <TabItem
            key={route.key}
            name={name}
            focused={focused}
            onPress={onPress}
            onLongPress={onLongPress}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderTopWidth: StyleSheet.hairlineWidth,
    elevation: 12,
  },
  item: { flex: 1, height: BAR, alignItems: 'center', justifyContent: 'center' },
  pill: { position: 'absolute', top: 8, width: 56, height: 30, borderRadius: 15 },
  label: { marginTop: 2, fontSize: 11 },
  labelActive: { fontWeight: '600' },
  orbSlot: { flex: 1, alignItems: 'center', height: BAR },
  halo: {
    position: 'absolute',
    top: -ORB / 2 + 2,
    width: ORB + 8,
    height: ORB + 8,
    borderRadius: (ORB + 8) / 2,
  },
  orb: {
    marginTop: -ORB / 2 + 6,
    width: ORB,
    height: ORB,
    borderRadius: ORB / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    elevation: 10,
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
});
