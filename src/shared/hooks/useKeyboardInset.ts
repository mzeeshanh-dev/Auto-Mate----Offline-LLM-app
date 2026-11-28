import { useEffect, useRef, type ComponentRef } from 'react';
import { Keyboard, Platform, View, type KeyboardEvent } from 'react-native';
import { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

/**
 * Keeps content above the software keyboard.
 *
 * Android 15+ apps are edge-to-edge, and React Native 0.8x enables edge-to-edge
 * on every Android version, so `adjustResize` no longer shrinks the window and
 * `KeyboardAvoidingView` without a behaviour does nothing: the composer ended
 * up hidden behind the keyboard. This hook measures how much of the container
 * the keyboard actually covers (keyboard top vs. container bottom, both in
 * window coordinates) and animates bottom padding by exactly that amount. If a
 * device does resize the window, the overlap is simply zero, so the two never
 * add up.
 */
export function useKeyboardInset() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const inset = useSharedValue(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const duration = (e: KeyboardEvent | null) =>
      e && typeof e.duration === 'number' && e.duration > 0 ? e.duration : 220;

    const onShow = (e: KeyboardEvent) => {
      const keyboardTop = e.endCoordinates.screenY;
      const node = ref.current;
      if (!node) {
        return;
      }
      node.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        // The padding is inside the container, so its frame (y + h) does not move.
        const overlap = Math.max(0, y + h - keyboardTop);
        inset.value = withTiming(overlap, {
          duration: duration(e),
          easing: Easing.out(Easing.cubic),
        });
      });
    };
    const onHide = (e: KeyboardEvent) => {
      inset.value = withTiming(0, { duration: duration(e), easing: Easing.out(Easing.cubic) });
    };
    const subs = [Keyboard.addListener(showEvent, onShow), Keyboard.addListener(hideEvent, onHide)];
    return () => subs.forEach(s => s.remove());
  }, [inset]);

  const style = useAnimatedStyle(() => ({ paddingBottom: inset.value }));
  return { ref, style };
}
