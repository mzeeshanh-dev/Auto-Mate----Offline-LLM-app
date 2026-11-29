import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { History, Mic, MessageSquare, Settings, Box, type LucideIcon } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeProvider';
import { AppText } from '../../shared/components/primitives';
import { showHint } from '../../shared/feedback/hint';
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

const HINTS: Record<keyof TabParamList, string> = {
  Chat: 'Chat: type or speak your messages',
  History: 'History: your saved conversations',
  Voice: 'Voice assistant: talk and hear the answer',
  Models: 'Models: download and manage on-device models',
  Settings: 'Settings',
};

const ORB = 60;
const BAR = 64;
/** Radius of the semicircular cut-out that holds the voice button. */
const NOTCH = ORB / 2 + 8;
/** How far the voice button rises above the tab bar. */
export const VOICE_BUTTON_OVERHANG = ORB / 2 + 4;

/**
 * Tab-bar outline with a smooth semicircular notch in the middle (where the
 * voice button sits). Arc sweep 0 dips downwards in screen coordinates.
 */
export function notchPath(width: number, height: number): string {
  const cx = width / 2;
  const r = NOTCH;
  const shoulder = 14;
  return [
    'M0,0',
    `H${cx - r - shoulder}`,
    `Q${cx - r},0 ${cx - r + 2},6`,
    `A${r},${r} 0 0 0 ${cx + r - 2},6`,
    `Q${cx + r},0 ${cx + r + shoulder},0`,
    `H${width}`,
    `V${height}`,
    'H0',
    'Z',
  ].join(' ');
}

function TabItem({
  name,
  focused,
  onPress,
}: {
  name: keyof TabParamList;
  focused: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const { colors } = useTheme();
  const progress = useSharedValue(focused ? 1 : 0);
  useEffect(() => {
    progress.value = withTiming(focused ? 1 : 0, { duration: 180 });
  }, [focused, progress]);

  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(progress.value, [0, 1], [1, 1.06]) }],
  }));
  const pillStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const Icon = ICONS[name];
  return (
    <Pressable
      testID={`tab-${name}`}
      accessibilityRole="tab"
      accessibilityLabel={LABELS[name]}
      accessibilityState={{ selected: focused }}
      onPress={onPress}
      onLongPress={() => showHint(HINTS[name])}
      style={styles.item}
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

/** Raised centre button resting in the notch; no glow, it only changes colour with the voice state. */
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
  const press = useSharedValue(1);
  const orbStyle = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));

  return (
    <View style={styles.orbSlot} pointerEvents="box-none">
      <Pressable
        testID="tab-Voice"
        accessibilityRole="button"
        accessibilityLabel="Voice assistant"
        accessibilityState={{ selected: focused }}
        onPress={onPress}
        onLongPress={() => showHint(HINTS.Voice)}
        onPressIn={() => {
          press.value = withTiming(0.94, { duration: 120 });
        }}
        onPressOut={() => {
          press.value = withTiming(1, { duration: 140 });
        }}
      >
        <Animated.View
          style={[
            styles.orb,
            {
              backgroundColor: active ? colors.secondary : colors.primary,
              shadowColor: '#000',
            },
            orbStyle,
          ]}
        >
          <Mic size={26} color={colors.textInverse} />
        </Animated.View>
      </Pressable>
    </View>
  );
}

export function AnimatedTabBar({ state, navigation }: BottomTabBarProps): React.JSX.Element {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const height = BAR + insets.bottom;

  return (
    <View
      style={[styles.bar, { paddingBottom: insets.bottom, height }]}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
    >
      {width > 0 ? (
        <Svg
          width={width}
          height={height}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
          testID="tabbar-notch"
        >
          <Path
            d={notchPath(width, height)}
            fill={colors.elevated}
            stroke={colors.border}
            strokeWidth={StyleSheet.hairlineWidth}
          />
        </Svg>
      ) : null}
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
        if (name === 'Voice') {
          return <VoiceOrbButton key={route.key} focused={focused} onPress={onPress} />;
        }
        return <TabItem key={route.key} name={name} focused={focused} onPress={onPress} />;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  item: { flex: 1, height: BAR, alignItems: 'center', justifyContent: 'center' },
  pill: { position: 'absolute', top: 8, width: 54, height: 30, borderRadius: 15 },
  label: { marginTop: 2, fontSize: 11 },
  labelActive: { fontWeight: '600' },
  orbSlot: { flex: 1, alignItems: 'center', height: BAR },
  orb: {
    marginTop: -VOICE_BUTTON_OVERHANG,
    width: ORB,
    height: ORB,
    borderRadius: ORB / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
});
