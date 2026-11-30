/**
 * Local accounts: sign up, sign in, sessions and the admin's user management.
 *
 * Testing stage: users live in this phone's SQLite database. The service sits
 * behind small ports (repository + password hasher) so it can move to a server
 * later without touching the screens.
 *
 * Security notes
 * - Passwords are hashed with PBKDF2-HMAC-SHA256 (210,000 iterations) and a
 *   random 16-byte salt per user; comparison is constant-time.
 * - Five wrong passwords lock the account for a minute.
 * - Sign-in errors never say whether the email exists.
 * - The seeded admin stores only a salt and hash (the password is not in the
 *   source). Change it from the admin panel after the first sign-in.
 */
import { AppError } from '../../core/errors/AppError';
import { createId } from '../../core/ids';
import { logger } from '../../core/logging/logger';
import { Store, type ReadableStore } from '../../core/state/Store';
import {
  readNullableNumber,
  readNumber,
  readString,
  type SqlDatabase,
  type SqlRow,
} from '../../core/database/SqlDatabase';

export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'disabled';

export interface AppUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
  readonly status: UserStatus;
  readonly createdAt: number;
  readonly lastLoginAt: number | null;
}

export interface AuthState {
  readonly status: 'loading' | 'signed_out' | 'signed_in';
  readonly user: AppUser | null;
}

export interface PasswordHasher {
  /** Base64 PBKDF2-SHA256 of the password. */
  hash(password: string, saltB64: string, iterations: number): Promise<string>;
  /** Base64 of `count` secure random bytes. */
  randomBytes(count: number): Promise<string>;
}

export const PASSWORD_ITERATIONS = 210_000;
const SESSION_DAYS = 30;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 60_000;

/** The seeded admin. Only the salt and PBKDF2 hash are stored. */
export const SEED_ADMIN = {
  email: 'admin@zeeshan.com',
  name: 'Admin',
  salt: 'cESs7CIpVvhXH7MX7mrJFQ==',
  hash: 'yi9UZ6Qgye7dawANPbKrYb70W+CpZ1mp33FzDaS7mBY=',
  iterations: PASSWORD_ITERATIONS,
} as const;

export const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

/** At least 8 characters with a letter and a digit. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) {
    return 'Use at least 8 characters.';
  }
  if (password.length > 128) {
    return 'Use at most 128 characters.';
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Use letters and at least one number.';
  }
  return null;
}

/* eslint-disable no-bitwise -- constant-time string comparison */
function constantTimeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
  /* eslint-enable no-bitwise */
}

function toUser(row: SqlRow): AppUser {
  return {
    id: readString(row, 'id'),
    email: readString(row, 'email'),
    name: readString(row, 'name'),
    role: readString(row, 'role') === 'admin' ? 'admin' : 'user',
    status: readString(row, 'status') === 'disabled' ? 'disabled' : 'active',
    createdAt: readNumber(row, 'created_at'),
    lastLoginAt: readNullableNumber(row, 'last_login_at'),
  };
}

const SESSION_KEY = 'auth_session';

export class AuthService {
  private readonly store = new Store<AuthState>({ status: 'loading', user: null });

  constructor(
    private readonly db: SqlDatabase,
    private readonly hasher: PasswordHasher,
    private readonly now: () => number = Date.now,
  ) {}

  get state(): ReadableStore<AuthState> {
    return this.store;
  }

  get currentUser(): AppUser | null {
    return this.store.getSnapshot().user;
  }

  isAdmin(): boolean {
    return this.currentUser?.role === 'admin' && this.currentUser.status === 'active';
  }

  /** Seeds the admin (first run) and restores a saved session. */
  async init(): Promise<void> {
    await this.seedAdmin();
    const sessionId = await this.savedSessionId();
    if (sessionId) {
      const res = await this.db.execute(
        `SELECT u.* FROM app_session s JOIN app_user u ON u.id = s.user_id
         WHERE s.id = ? AND s.expires_at > ?`,
        [sessionId, this.now()],
      );
      const row = res.rows[0];
      if (row && readString(row, 'status') === 'active') {
        this.store.set({ status: 'signed_in', user: toUser(row) });
        return;
      }
      await this.clearSession();
    }
    this.store.set({ status: 'signed_out', user: null });
  }

  private async seedAdmin(): Promise<void> {
    const existing = await this.db.execute(`SELECT id FROM app_user WHERE role = 'admin' LIMIT 1`);
    if (existing.rows.length > 0) {
      return;
    }
    await this.db.execute(
      `INSERT OR IGNORE INTO app_user (id, email, name, role, status, password_hash, password_salt,
        password_iterations, created_at) VALUES (?, ?, ?, 'admin', 'active', ?, ?, ?, ?)`,
      [
        createId(this.now()),
        SEED_ADMIN.email,
        SEED_ADMIN.name,
        SEED_ADMIN.hash,
        SEED_ADMIN.salt,
        SEED_ADMIN.iterations,
        this.now(),
      ],
    );
    logger.info('auth.admin_seeded');
  }

  async signUp(name: string, email: string, password: string): Promise<AppUser> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim().slice(0, 60);
    if (!cleanName) {
      throw new AppError('VALIDATION_FAILED', 'Enter your name.');
    }
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      throw new AppError('VALIDATION_FAILED', 'Enter a valid email address.');
    }
    const problem = passwordProblem(password);
    if (problem) {
      throw new AppError('VALIDATION_FAILED', problem);
    }
    const taken = await this.db.execute('SELECT id FROM app_user WHERE email = ?', [cleanEmail]);
    if (taken.rows.length > 0) {
      throw new AppError('EMAIL_TAKEN', 'Email already registered');
    }
    const salt = await this.hasher.randomBytes(16);
    const hash = await this.hasher.hash(password, salt, PASSWORD_ITERATIONS);
    const id = createId(this.now());
    await this.db.execute(
      `INSERT INTO app_user (id, email, name, role, status, password_hash, password_salt,
        password_iterations, created_at) VALUES (?, ?, ?, 'user', 'active', ?, ?, ?, ?)`,
      [id, cleanEmail, cleanName, hash, salt, PASSWORD_ITERATIONS, this.now()],
    );
    logger.info('auth.signed_up');
    return this.signIn(cleanEmail, password);
  }

  async signIn(email: string, password: string): Promise<AppUser> {
    const cleanEmail = email.trim().toLowerCase();
    const res = await this.db.execute('SELECT * FROM app_user WHERE email = ?', [cleanEmail]);
    const row = res.rows[0];
    const now = this.now();
    if (!row) {
      // Same work as a real check so timing does not reveal unknown emails.
      await this.hasher.hash(password || 'x', SEED_ADMIN.salt, PASSWORD_ITERATIONS);
      throw new AppError('AUTH_FAILED', 'Wrong email or password');
    }
    if (readNumber(row, 'locked_until') > now) {
      throw new AppError('AUTH_LOCKED', 'Account temporarily locked');
    }
    const hash = await this.hasher.hash(
      password || 'x',
      readString(row, 'password_salt'),
      readNumber(row, 'password_iterations'),
    );
    const id = readString(row, 'id');
    if (!constantTimeEqual(hash, readString(row, 'password_hash'))) {
      const attempts = readNumber(row, 'failed_attempts') + 1;
      const lock = attempts >= MAX_ATTEMPTS;
      await this.db.execute(
        'UPDATE app_user SET failed_attempts = ?, locked_until = ? WHERE id = ?',
        [lock ? 0 : attempts, lock ? now + LOCK_MS : 0, id],
      );
      logger.warn('auth.sign_in_failed', { locked: lock });
      throw new AppError(lock ? 'AUTH_LOCKED' : 'AUTH_FAILED', 'Wrong email or password');
    }
    if (readString(row, 'status') !== 'active') {
      throw new AppError('AUTH_DISABLED', 'Account disabled');
    }
    await this.db.execute(
      'UPDATE app_user SET failed_attempts = 0, locked_until = 0, last_login_at = ? WHERE id = ?',
      [now, id],
    );
    const sessionId =
      createId(now) + (await this.hasher.randomBytes(18)).replace(/[^A-Za-z0-9]/g, '');
    await this.db.execute(
      'INSERT INTO app_session (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [sessionId, id, now, now + SESSION_DAYS * 86_400_000],
    );
    await this.db.execute('INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?, ?)', [
      SESSION_KEY,
      JSON.stringify(sessionId),
    ]);
    const user = toUser({ ...row, last_login_at: now });
    this.store.set({ status: 'signed_in', user });
    logger.info('auth.signed_in', { role: user.role });
    return user;
  }

  async signOut(): Promise<void> {
    await this.clearSession();
    this.store.set({ status: 'signed_out', user: null });
  }

  async changePassword(current: string, next: string): Promise<void> {
    const user = this.currentUser;
    if (!user) {
      throw new AppError('AUTH_FAILED', 'Not signed in');
    }
    const problem = passwordProblem(next);
    if (problem) {
      throw new AppError('VALIDATION_FAILED', problem);
    }
    const res = await this.db.execute('SELECT * FROM app_user WHERE id = ?', [user.id]);
    const row = res.rows[0];
    if (!row) {
      throw new AppError('AUTH_FAILED', 'Account not found');
    }
    const hash = await this.hasher.hash(
      current || 'x',
      readString(row, 'password_salt'),
      readNumber(row, 'password_iterations'),
    );
    if (!constantTimeEqual(hash, readString(row, 'password_hash'))) {
      throw new AppError('AUTH_FAILED', 'Current password is wrong');
    }
    const salt = await this.hasher.randomBytes(16);
    const newHash = await this.hasher.hash(next, salt, PASSWORD_ITERATIONS);
    await this.db.execute(
      'UPDATE app_user SET password_hash = ?, password_salt = ?, password_iterations = ? WHERE id = ?',
      [newHash, salt, PASSWORD_ITERATIONS, user.id],
    );
    // Other sessions of this account end.
    const current_session = await this.savedSessionId();
    await this.db.execute('DELETE FROM app_session WHERE user_id = ? AND id != ?', [
      user.id,
      current_session ?? '',
    ]);
    logger.info('auth.password_changed');
  }

  // ---- Admin ---------------------------------------------------------------

  private requireAdmin(): AppUser {
    const user = this.currentUser;
    if (!user || user.role !== 'admin' || user.status !== 'active') {
      throw new AppError('AUTH_FAILED', 'Admin only');
    }
    return user;
  }

  async listUsers(): Promise<AppUser[]> {
    this.requireAdmin();
    const res = await this.db.execute('SELECT * FROM app_user ORDER BY created_at ASC');
    return res.rows.map(toUser);
  }

  async setUserStatus(userId: string, status: UserStatus): Promise<void> {
    const admin = this.requireAdmin();
    if (userId === admin.id) {
      throw new AppError('VALIDATION_FAILED', 'You cannot disable your own account.');
    }
    await this.db.execute('UPDATE app_user SET status = ? WHERE id = ?', [status, userId]);
    if (status === 'disabled') {
      await this.db.execute('DELETE FROM app_session WHERE user_id = ?', [userId]);
    }
  }

  async setUserRole(userId: string, role: UserRole): Promise<void> {
    const admin = this.requireAdmin();
    if (userId === admin.id) {
      throw new AppError('VALIDATION_FAILED', 'You cannot change your own role.');
    }
    await this.db.execute('UPDATE app_user SET role = ? WHERE id = ?', [role, userId]);
  }

  async deleteUser(userId: string): Promise<void> {
    const admin = this.requireAdmin();
    if (userId === admin.id) {
      throw new AppError('VALIDATION_FAILED', 'You cannot delete your own account.');
    }
    await this.db.execute('DELETE FROM app_user WHERE id = ?', [userId]);
  }

  // ---- Session storage -----------------------------------------------------

  private async savedSessionId(): Promise<string | null> {
    const res = await this.db.execute('SELECT value_json FROM app_settings WHERE key = ?', [
      SESSION_KEY,
    ]);
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    try {
      const value: unknown = JSON.parse(readString(row, 'value_json'));
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  }

  private async clearSession(): Promise<void> {
    const id = await this.savedSessionId();
    if (id) {
      await this.db.execute('DELETE FROM app_session WHERE id = ?', [id]);
    }
    await this.db.execute('DELETE FROM app_settings WHERE key = ?', [SESSION_KEY]);
  }
}
