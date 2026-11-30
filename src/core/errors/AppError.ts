/**
 * Typed application errors. Every error that crosses a module boundary should be
 * an AppError with a stable `code` so the UI can render a precise message and
 * tests can assert on behaviour instead of strings.
 */
export type AppErrorCode =
  // Persistence
  | 'DB_OPEN_FAILED'
  | 'DB_MIGRATION_FAILED'
  | 'DB_QUERY_FAILED'
  | 'NOT_FOUND'
  | 'VALIDATION_FAILED'
  // Model management
  | 'MODEL_INCOMPATIBLE'
  | 'INSUFFICIENT_STORAGE'
  | 'DOWNLOAD_FAILED'
  | 'DOWNLOAD_IN_PROGRESS'
  | 'CHECKSUM_MISMATCH'
  | 'SIZE_MISMATCH'
  | 'INVALID_MANIFEST'
  | 'UNSAFE_PATH'
  | 'MODEL_NOT_INSTALLED'
  // Runtime
  | 'RUNTIME_LOAD_FAILED'
  | 'RUNTIME_BUSY'
  | 'RUNTIME_NOT_LOADED'
  | 'GENERATION_FAILED'
  | 'INSUFFICIENT_MEMORY'
  // Search
  | 'OFFLINE'
  | 'SEARCH_DISABLED'
  | 'SEARCH_FAILED'
  | 'SEARCH_NOT_CONFIGURED'
  // Voice
  | 'MIC_PERMISSION_DENIED'
  | 'MIC_UNAVAILABLE'
  | 'VOICE_MODEL_MISSING'
  | 'TRANSCRIPTION_FAILED'
  | 'TTS_UNAVAILABLE'
  // Generic
  | 'INVALID_STATE_TRANSITION'
  | 'AUTH_FAILED'
  | 'AUTH_LOCKED'
  | 'AUTH_DISABLED'
  | 'EMAIL_TAKEN'
  | 'CLOUD_UNAVAILABLE'
  | 'UNKNOWN';

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly details: Readonly<Record<string, string | number | boolean>> | undefined;
  override readonly cause: unknown;

  constructor(
    code: AppErrorCode,
    message: string,
    options?: { cause?: unknown; details?: Record<string, string | number | boolean> },
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.cause = options?.cause;
    this.details = options?.details;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/** Normalises any thrown value into an AppError without leaking stack/content. */
export function toAppError(value: unknown, fallbackCode: AppErrorCode = 'UNKNOWN'): AppError {
  if (isAppError(value)) {
    return value;
  }
  const message = value instanceof Error ? value.message : String(value);
  return new AppError(fallbackCode, message, { cause: value });
}

/** Human-readable, non-technical messages for UI surfaces. */
export function userMessageFor(error: AppError): string {
  switch (error.code) {
    case 'AUTH_FAILED':
      return 'Wrong email or password.';
    case 'AUTH_LOCKED':
      return 'Too many wrong attempts. Try again in a minute.';
    case 'AUTH_DISABLED':
      return 'This account has been disabled by the admin.';
    case 'EMAIL_TAKEN':
      return 'An account with this email already exists.';
    case 'CLOUD_UNAVAILABLE':
      return 'The cloud model is unavailable right now.';
    case 'OFFLINE':
      return 'You are offline. Web research is unavailable, but local chat still works.';
    case 'INSUFFICIENT_STORAGE':
      return 'Not enough free storage to download this model.';
    case 'CHECKSUM_MISMATCH':
    case 'SIZE_MISMATCH':
      return 'The downloaded file failed integrity verification and was discarded.';
    case 'MODEL_INCOMPATIBLE':
      return 'This model is not supported on this device.';
    case 'MODEL_NOT_INSTALLED':
      return 'No model is installed yet. Download one from the Models tab.';
    case 'RUNTIME_BUSY':
      return 'The model is busy. Wait for the current response to finish or stop it.';
    case 'INSUFFICIENT_MEMORY':
      return error.message.includes('needs about')
        ? error.message
        : 'Not enough free memory to load the model. Close other apps and try again.';
    case 'MIC_PERMISSION_DENIED':
      return 'Microphone access is off. Allow it in Android settings to talk to Auto Mate.';
    case 'MIC_UNAVAILABLE':
      return 'The microphone is in use by another app or unavailable.';
    case 'VOICE_MODEL_MISSING':
      return 'Download a voice model from the Models tab to use voice.';
    case 'TRANSCRIPTION_FAILED':
      return "Sorry, I couldn't understand that. Please try again.";
    case 'TTS_UNAVAILABLE':
      return 'Text-to-speech is not available. Replies are shown as text.';
    case 'SEARCH_DISABLED':
      return 'Web research is turned off. You can enable it in Settings.';
    case 'SEARCH_NOT_CONFIGURED':
      return 'Web research is not configured in this build.';
    case 'SEARCH_FAILED':
      return 'Web research failed. The answer was not verified online.';
    default:
      return error.message || 'Something went wrong.';
  }
}
