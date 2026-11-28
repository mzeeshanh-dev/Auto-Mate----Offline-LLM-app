import { z } from 'zod';
import { readString, type SqlDatabase } from '../../../core/database/SqlDatabase';
import { logger } from '../../../core/logging/logger';
import { EMPTY_CALIBRATION, type Calibration } from '../compatibility/resourceModel';

const KEY = 'device_calibration_v1';

const CalibrationSchema = z.object({
  osFootprintBytes: z.number().nonnegative().nullable(),
  measurements: z
    .array(
      z.object({
        modelId: z.string().max(64),
        footprintBytes: z.number().nonnegative(),
        predictedBytes: z.number().nonnegative(),
        tokensPerSecond: z.number().nonnegative(),
        weightsBytes: z.number().nonnegative(),
        measuredAt: z.number(),
      }),
    )
    .max(32),
});

export interface CalibrationStore {
  load(): Promise<Calibration>;
  save(calibration: Calibration): Promise<void>;
}

/** Device measurements used by the resource model; stored in the key/value settings table. */
export class SqliteCalibrationRepository implements CalibrationStore {
  constructor(private readonly db: SqlDatabase) {}

  async load(): Promise<Calibration> {
    const result = await this.db.execute('SELECT value_json FROM app_settings WHERE key = ?', [
      KEY,
    ]);
    const row = result.rows[0];
    if (!row) {
      return EMPTY_CALIBRATION;
    }
    try {
      const parsed = CalibrationSchema.safeParse(JSON.parse(readString(row, 'value_json')));
      if (parsed.success) {
        return parsed.data;
      }
    } catch {
      // fall through
    }
    logger.warn('calibration.invalid_stored_value');
    return EMPTY_CALIBRATION;
  }

  async save(calibration: Calibration): Promise<void> {
    const valid = CalibrationSchema.parse(calibration);
    await this.db.execute(
      'INSERT INTO app_settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
      [KEY, JSON.stringify(valid)],
    );
  }
}

/** In-memory store for tests and for builds without a database. */
export class MemoryCalibrationStore implements CalibrationStore {
  constructor(public value: Calibration = EMPTY_CALIBRATION) {}
  async load(): Promise<Calibration> {
    return this.value;
  }
  async save(calibration: Calibration): Promise<void> {
    this.value = calibration;
  }
}
