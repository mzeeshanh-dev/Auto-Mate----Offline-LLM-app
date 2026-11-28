import {
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  type SqlDatabase,
} from '../../../core/database/SqlDatabase';
import { createId } from '../../../core/ids';
import { parseState, type DownloadState } from '../download/downloadMachine';

export interface DownloadRecord {
  readonly modelId: string;
  readonly version: string;
  readonly state: DownloadState;
  readonly bytesDone: number;
  readonly bytesTotal: number;
  readonly errorCode: string | null;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  readonly updatedAt: number;
}

export interface InstalledRecord {
  readonly modelId: string;
  readonly version: string;
  readonly installPath: string;
  readonly installedAt: number;
}

export interface ModelRepository {
  listDownloads(): Promise<DownloadRecord[]>;
  getDownload(modelId: string, version: string): Promise<DownloadRecord | null>;
  saveDownload(record: Omit<DownloadRecord, 'updatedAt'>, now?: number): Promise<void>;
  deleteDownload(modelId: string, version: string): Promise<void>;
  markInstalled(
    modelId: string,
    version: string,
    manifestJson: string,
    installPath: string,
    now?: number,
  ): Promise<void>;
  removeInstalled(modelId: string, version: string): Promise<void>;
  listInstalled(): Promise<InstalledRecord[]>;
}

export class SqliteModelRepository implements ModelRepository {
  constructor(private readonly db: SqlDatabase) {}

  async listDownloads(): Promise<DownloadRecord[]> {
    const r = await this.db.execute('SELECT * FROM model_download ORDER BY updated_at DESC');
    return r.rows.map(row => ({
      modelId: readString(row, 'model_id'),
      version: readString(row, 'version'),
      state: parseState(readString(row, 'state')),
      bytesDone: readNumber(row, 'bytes_done'),
      bytesTotal: readNumber(row, 'bytes_total'),
      errorCode: readNullableString(row, 'error_code'),
      startedAt: readNullableNumber(row, 'started_at'),
      finishedAt: readNullableNumber(row, 'finished_at'),
      updatedAt: readNumber(row, 'updated_at'),
    }));
  }

  async getDownload(modelId: string, version: string): Promise<DownloadRecord | null> {
    return (
      (await this.listDownloads()).find(d => d.modelId === modelId && d.version === version) ?? null
    );
  }

  async saveDownload(record: Omit<DownloadRecord, 'updatedAt'>, now = Date.now()): Promise<void> {
    await this.db.execute(
      `INSERT INTO model_download (id, model_id, version, state, bytes_done, bytes_total, error_code, started_at, finished_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(model_id, version) DO UPDATE SET
         state = excluded.state, bytes_done = excluded.bytes_done, bytes_total = excluded.bytes_total,
         error_code = excluded.error_code, started_at = excluded.started_at, finished_at = excluded.finished_at,
         updated_at = excluded.updated_at`,
      [
        createId(now),
        record.modelId,
        record.version,
        record.state,
        Math.max(0, Math.floor(record.bytesDone)),
        Math.max(0, Math.floor(record.bytesTotal)),
        record.errorCode,
        record.startedAt,
        record.finishedAt,
        now,
      ],
    );
  }

  async deleteDownload(modelId: string, version: string): Promise<void> {
    await this.db.execute('DELETE FROM model_download WHERE model_id = ? AND version = ?', [
      modelId,
      version,
    ]);
  }

  async markInstalled(
    modelId: string,
    version: string,
    manifestJson: string,
    installPath: string,
    now = Date.now(),
  ): Promise<void> {
    await this.db.execute(
      `INSERT INTO model_metadata (model_id, version, manifest_json, install_path, state, installed_at)
       VALUES (?, ?, ?, ?, 'READY', ?)
       ON CONFLICT(model_id, version) DO UPDATE SET manifest_json = excluded.manifest_json,
         install_path = excluded.install_path, state = 'READY', installed_at = excluded.installed_at`,
      [modelId, version, manifestJson, installPath, now],
    );
  }

  async removeInstalled(modelId: string, version: string): Promise<void> {
    await this.db.execute('DELETE FROM model_metadata WHERE model_id = ? AND version = ?', [
      modelId,
      version,
    ]);
  }

  async listInstalled(): Promise<InstalledRecord[]> {
    const r = await this.db.execute(
      "SELECT * FROM model_metadata WHERE state = 'READY' ORDER BY installed_at DESC",
    );
    return r.rows.map(row => ({
      modelId: readString(row, 'model_id'),
      version: readString(row, 'version'),
      installPath: readString(row, 'install_path'),
      installedAt: readNumber(row, 'installed_at'),
    }));
  }
}
