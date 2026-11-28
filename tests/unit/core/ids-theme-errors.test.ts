import { createId, ID_PATTERN } from '../../../src/core/ids';
import { buildTheme, resolveScheme } from '../../../src/app/theme/tokens';
import { AppError, toAppError, userMessageFor } from '../../../src/core/errors/AppError';
import { Store } from '../../../src/core/state/Store';

describe('createId', () => {
  it('produces 26-char Crockford ids that sort by time', () => {
    const a = createId(1_000);
    const b = createId(2_000);
    expect(a).toMatch(ID_PATTERN);
    expect(b).toMatch(ID_PATTERN);
    expect(a < b).toBe(true);
  });

  it('is unique across many calls', () => {
    const ids = new Set(Array.from({ length: 5000 }, () => createId()));
    expect(ids.size).toBe(5000);
  });
});

describe('theme', () => {
  it('follows the system scheme by default and honours manual override', () => {
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', null)).toBe('light');
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
  });

  it('builds distinct palettes for light and dark', () => {
    expect(buildTheme('light').colors.background).not.toBe(buildTheme('dark').colors.background);
  });
});

describe('AppError', () => {
  it('normalises unknown errors and keeps typed ones', () => {
    const typed = new AppError('OFFLINE', 'x');
    expect(toAppError(typed)).toBe(typed);
    const wrapped = toAppError(new Error('boom'), 'DB_QUERY_FAILED');
    expect(wrapped.code).toBe('DB_QUERY_FAILED');
    expect(toAppError('str').code).toBe('UNKNOWN');
  });

  it('maps codes to user-friendly messages', () => {
    expect(userMessageFor(new AppError('OFFLINE', ''))).toMatch(/offline/i);
  });
});

describe('Store', () => {
  it('notifies only on change', () => {
    const s = new Store(1);
    const l = jest.fn();
    s.subscribe(l);
    s.set(1);
    s.set(2);
    s.update(v => v + 1);
    expect(l).toHaveBeenCalledTimes(2);
    expect(s.getSnapshot()).toBe(3);
  });
});
