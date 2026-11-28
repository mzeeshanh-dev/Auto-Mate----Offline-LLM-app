import {
  canTransition,
  DOWNLOAD_STATES,
  isActive,
  parseState,
  recoveryState,
  transition,
} from '../../../src/modules/models/download/downloadMachine';
import { advance } from '../../../src/modules/models/services/ModelManager';

describe('download state machine', () => {
  it('follows the full happy path', () => {
    let s = transition('IDLE', 'START');
    s = transition(s, 'COMPATIBLE');
    s = transition(s, 'STORAGE_OK');
    s = transition(s, 'BEGIN');
    s = transition(s, 'TRANSFER_DONE');
    s = transition(s, 'VERIFIED');
    s = transition(s, 'INSTALLED');
    expect(s).toBe('READY');
    s = transition(s, 'LOAD');
    s = transition(s, 'LOAD_DONE');
    expect(s).toBe('LOADED');
    expect(transition(s, 'UNLOAD')).toBe('READY');
  });

  it('supports pause/resume and cancel', () => {
    expect(transition('DOWNLOADING', 'PAUSE')).toBe('PAUSED');
    expect(transition('PAUSED', 'RESUME')).toBe('QUEUED');
    expect(transition('DOWNLOADING', 'CANCEL')).toBe('CANCELLED');
    expect(transition('CANCELLED', 'START')).toBe('CHECKING_COMPATIBILITY');
    expect(transition('ERROR', 'RETRY')).toBe('CHECKING_COMPATIBILITY');
  });

  it('never allows a model to become READY without verification', () => {
    for (const from of DOWNLOAD_STATES) {
      for (const event of ['INSTALLED', 'VERIFIED'] as const) {
        if (canTransition(from, event)) {
          const to = transition(from, event);
          if (to === 'READY') {
            expect(from).toBe('INSTALLING');
          }
          if (to === 'INSTALLING') {
            expect(from).toBe('VERIFYING');
          }
        }
      }
    }
    expect(canTransition('DOWNLOADING', 'INSTALLED')).toBe(false);
    expect(canTransition('PAUSED', 'VERIFIED')).toBe(false);
  });

  it('throws typed errors for invalid transitions', () => {
    expect(() => transition('IDLE', 'LOAD')).toThrow(
      expect.objectContaining({ code: 'INVALID_STATE_TRANSITION' }),
    );
    expect(() => transition('READY', 'BEGIN')).toThrow();
  });

  it('recovers safely after process death', () => {
    expect(recoveryState('DOWNLOADING')).toBe('QUEUED');
    expect(recoveryState('VERIFYING')).toBe('QUEUED');
    expect(recoveryState('INSTALLING')).toBe('QUEUED');
    expect(recoveryState('LOADED')).toBe('READY');
    expect(recoveryState('CHECKING_STORAGE')).toBe('IDLE');
    expect(recoveryState('PAUSED')).toBe('PAUSED');
  });

  it('identifies active states and parses unknown values as ERROR', () => {
    expect(isActive('DOWNLOADING')).toBe(true);
    expect(isActive('READY')).toBe(false);
    expect(parseState('GARBAGE')).toBe('ERROR');
  });

  it('advances through skipped states in order', () => {
    expect(advance('QUEUED', 'INSTALLING')).toBe('INSTALLING');
    expect(advance('DOWNLOADING', 'DOWNLOADING')).toBe('DOWNLOADING');
  });
});
