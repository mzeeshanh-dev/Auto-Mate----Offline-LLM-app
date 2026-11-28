import { createLogger, sanitizeMeta } from '../../../src/core/logging/logger';

describe('logger', () => {
  it('redacts content-like keys and keeps only the length', () => {
    const out = sanitizeMeta({
      content: 'my secret question',
      prompt: 'abc',
      apiKey: 'sk-123',
      count: 3,
    });
    expect(out.content).toBe('[redacted:18]');
    expect(out.prompt).toBe('[redacted:3]');
    expect(out.apiKey).toBe('[redacted:6]');
    expect(out.count).toBe(3);
  });

  it('truncates long string values', () => {
    const out = sanitizeMeta({ path: 'x'.repeat(500) });
    expect(String(out.path).length).toBeLessThanOrEqual(121);
  });

  it('respects minimum level and ring-buffer capacity', () => {
    const log = createLogger({ minLevel: 'info', capacity: 3, now: () => 1 });
    log.debug('ignored');
    for (let i = 0; i < 5; i++) {
      log.info(`e${i}`);
    }
    const events = log.entries().map(e => e.event);
    expect(events).toEqual(['e2', 'e3', 'e4']);
  });

  it('notifies subscribers and supports unsubscribe', () => {
    const log = createLogger({ minLevel: 'debug', capacity: 10 });
    const listener = jest.fn();
    const off = log.subscribe(listener);
    log.warn('a');
    off();
    log.warn('b');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
