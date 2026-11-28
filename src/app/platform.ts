/**
 * Creates the concrete platform dependencies for the running device.
 * Kept separate from composition.ts so tests can build services with fakes.
 */
import { ExecuTorchEngine } from '../infrastructure/executorch/ExecuTorchEngine';
import { openOpSqliteDatabase } from '../infrastructure/database/OpSqliteDatabase';
import { nativeModelFiles } from '../infrastructure/native/AutoMateNative';
import { NetworkMonitor } from '../infrastructure/networking/NetworkMonitor';
import { HttpSearchClient } from '../modules/search/services/SearchClient';
import { isHttpsBaseUrl } from '../modules/settings/types';
import type { PlatformDeps } from './composition';

export async function createPlatformDeps(): Promise<PlatformDeps> {
  const db = openOpSqliteDatabase();
  await db.execute('PRAGMA journal_mode = WAL');
  return {
    db,
    files: nativeModelFiles,
    engine: new ExecuTorchEngine(),
    network: new NetworkMonitor(),
    searchClientFor: url => (isHttpsBaseUrl(url) ? new HttpSearchClient(url) : null),
  };
}
