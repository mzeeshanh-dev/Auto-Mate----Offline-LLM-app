import { Alert, PermissionsAndroid, Platform } from 'react-native';
import { toAppError } from '../../core/errors/AppError';
import type { ModelManager } from '../models/services/ModelManager';
import { formatBytes } from '../../shared/utils/format';

/** The voice model offered first when none is installed (best accuracy for Roman Urdu). */
export const DEFAULT_VOICE_MODEL = 'whisper-base';

async function askNotificationPermissionOnce(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) {
    return;
  }
  try {
    if (!(await PermissionsAndroid.check('android.permission.POST_NOTIFICATIONS'))) {
      await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS');
    }
  } catch {
    // Optional: downloads work without the progress notification.
  }
}

/** Asks to download the voice model and starts the verified download on "Download". */
export function promptVoiceModelDownload(models: ModelManager, reason: string): void {
  const entry = models.manifest.models.find(m => m.id === DEFAULT_VOICE_MODEL);
  const size = entry ? entry.files.reduce((n, f) => n + f.sizeBytes, 0) : 0;
  Alert.alert(
    'Download the voice model?',
    `${reason} Whisper Base (about ${formatBytes(
      size,
    )}) is downloaded once from Hugging Face, verified with SHA-256, and then works offline. Audio never leaves your phone.`,
    [
      { text: 'Not now', style: 'cancel' },
      {
        text: 'Download',
        onPress: () => {
          void askNotificationPermissionOnce()
            .then(() => models.startDownload(DEFAULT_VOICE_MODEL))
            .catch((e: unknown) =>
              Alert.alert('Download failed', toAppError(e).message || 'Please try again.'),
            );
        },
      },
    ],
  );
}
