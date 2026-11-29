import { Platform, ToastAndroid } from 'react-native';

/**
 * Press-and-hold hint for icon buttons: shows what the button does, like the
 * platform tooltip on Android toolbars. Short, non-blocking, screen-reader safe.
 */
export function showHint(label: string): void {
  if (Platform.OS === 'android') {
    ToastAndroid.show(label, ToastAndroid.SHORT);
  }
}
