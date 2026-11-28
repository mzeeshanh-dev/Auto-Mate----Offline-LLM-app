import { AppError } from '../../../core/errors/AppError';

/**
 * Model lifecycle states (brief §6). Persisted in model_download.state.
 * Runtime states LOADING/LOADED are tracked by the inference engine but are
 * part of the same transition table so the UI shows one consistent status.
 */
export const DOWNLOAD_STATES = [
  'IDLE',
  'CHECKING_COMPATIBILITY',
  'CHECKING_STORAGE',
  'QUEUED',
  'DOWNLOADING',
  'PAUSED',
  'VERIFYING',
  'INSTALLING',
  'READY',
  'LOADING',
  'LOADED',
  'ERROR',
  'CANCELLED',
] as const;

export type DownloadState = (typeof DOWNLOAD_STATES)[number];

export type DownloadEvent =
  | 'START'
  | 'COMPATIBLE'
  | 'STORAGE_OK'
  | 'BEGIN'
  | 'PAUSE'
  | 'RESUME'
  | 'TRANSFER_DONE'
  | 'VERIFIED'
  | 'INSTALLED'
  | 'LOAD'
  | 'LOAD_DONE'
  | 'UNLOAD'
  | 'FAIL'
  | 'CANCEL'
  | 'RETRY'
  | 'DELETE'
  | 'RECOVER';

const T: Readonly<Partial<Record<DownloadState, Partial<Record<DownloadEvent, DownloadState>>>>> = {
  IDLE: { START: 'CHECKING_COMPATIBILITY' },
  CHECKING_COMPATIBILITY: { COMPATIBLE: 'CHECKING_STORAGE', FAIL: 'ERROR', CANCEL: 'CANCELLED' },
  CHECKING_STORAGE: { STORAGE_OK: 'QUEUED', FAIL: 'ERROR', CANCEL: 'CANCELLED' },
  QUEUED: { BEGIN: 'DOWNLOADING', PAUSE: 'PAUSED', FAIL: 'ERROR', CANCEL: 'CANCELLED' },
  DOWNLOADING: {
    PAUSE: 'PAUSED',
    TRANSFER_DONE: 'VERIFYING',
    FAIL: 'ERROR',
    CANCEL: 'CANCELLED',
    RECOVER: 'QUEUED',
  },
  PAUSED: { RESUME: 'QUEUED', FAIL: 'ERROR', CANCEL: 'CANCELLED', RECOVER: 'PAUSED' },
  VERIFYING: { VERIFIED: 'INSTALLING', FAIL: 'ERROR', CANCEL: 'CANCELLED', RECOVER: 'QUEUED' },
  INSTALLING: { INSTALLED: 'READY', FAIL: 'ERROR', RECOVER: 'QUEUED' },
  READY: { LOAD: 'LOADING', DELETE: 'IDLE' },
  LOADING: { LOAD_DONE: 'LOADED', FAIL: 'READY', UNLOAD: 'READY' },
  LOADED: { UNLOAD: 'READY', FAIL: 'READY' },
  ERROR: { RETRY: 'CHECKING_COMPATIBILITY', DELETE: 'IDLE', CANCEL: 'CANCELLED' },
  CANCELLED: { START: 'CHECKING_COMPATIBILITY', DELETE: 'IDLE' },
};

export function canTransition(from: DownloadState, event: DownloadEvent): boolean {
  return T[from]?.[event] !== undefined;
}

/** Pure transition function. Invalid transitions throw a typed error. */
export function transition(from: DownloadState, event: DownloadEvent): DownloadState {
  const to = T[from]?.[event];
  if (!to) {
    throw new AppError('INVALID_STATE_TRANSITION', `Cannot ${event} while ${from}`, {
      details: { from, event },
    });
  }
  return to;
}

/** States in which a transfer is considered active (prevents duplicate downloads). */
export const ACTIVE_STATES: readonly DownloadState[] = [
  'CHECKING_COMPATIBILITY',
  'CHECKING_STORAGE',
  'QUEUED',
  'DOWNLOADING',
  'VERIFYING',
  'INSTALLING',
];

export function isActive(state: DownloadState): boolean {
  return ACTIVE_STATES.includes(state);
}

export function isInstalled(state: DownloadState): boolean {
  return state === 'READY' || state === 'LOADING' || state === 'LOADED';
}

/**
 * State to resume from after the app process died. Any in-flight transfer goes
 * back to QUEUED (resumable via HTTP Range); installation is redone from
 * scratch because the atomic move may not have completed.
 */
export function recoveryState(persisted: DownloadState): DownloadState {
  switch (persisted) {
    case 'CHECKING_COMPATIBILITY':
    case 'CHECKING_STORAGE':
      return 'IDLE';
    case 'QUEUED':
    case 'DOWNLOADING':
    case 'VERIFYING':
    case 'INSTALLING':
      return 'QUEUED';
    case 'LOADING':
    case 'LOADED':
      return 'READY';
    default:
      return persisted;
  }
}

export function parseState(value: string): DownloadState {
  return (DOWNLOAD_STATES as readonly string[]).includes(value)
    ? (value as DownloadState)
    : 'ERROR';
}
