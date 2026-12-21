import { DatabaseSync } from 'node:sqlite';
import type {
  BranchId,
  JournalRow,
  SerializedTablesSnapshot,
  Tick,
  WorldPersistenceAdapter,
  WorldScope,
} from '../types.ts';
import { copy, demand, hash, Tables } from './store.ts';

export interface OpenSqliteStoreOptions {
  scope?: WorldScope;
  initialTables?: SerializedTablesSnapshot;
  initialAt?: Tick;
  checkpointInterval?: number;
  worldSeed?: string | number;
  interrupt?: (stage: 'before' | 'staged' | 'committed', row: JournalRow) => void;
}

/**
 * Real SQLite persistence with periodic Checkpoints + incremental WAL Journal + Epoch fencing.
 * Historical queries (`loadSnapshotAt(at)`) restore the nearest checkpoint `<= at` and replay
 * at most `checkpointInterval` incremental journal rows — eliminating O(N) replay from seq=1
 * and unbounded in-memory `#events` accumulation.
 */
export class SqliteWorldStore implements WorldPersistenceAdapter {
  readonly db: DatabaseSync;
  readonly epoch: number;
  readonly checkpointInterval: number;
  private closed = false;
  private readonly interrupt?: (
    stage: 'before' | 'staged' | 'committed',
    row: JournalRow
  ) => void;

  private constructor(
    db: DatabaseSync,
    epoch: number,
    checkpointInterval: number,
    interrupt?: (stage: 'before' | 'staged' | 'committed', row: JournalRow) => void
  ) {
    this.db = db;
    this.epoch = epoch;
    this.checkpointInterval = checkpointInterval;
    this.interrupt = interrupt;
  }

  static open(dbPath: string, options: OpenSqliteStoreOptions = {}): SqliteWorldStore {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        scope_json TEXT NOT NULL,
        cursor INTEGER NOT NULL,
        epoch INTEGER NOT NULL,
        latest_seq INTEGER NOT NULL,
        checkpoint_interval INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS journal (
        seq INTEGER PRIMARY KEY,
        decision_id TEXT UNIQUE NOT NULL,
        at INTEGER NOT NULL,
        domain TEXT NOT NULL,
        row_json TEXT NOT NULL,
        digest TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_journal_at ON journal(at, seq);
      CREATE TABLE IF NOT EXISTS checkpoints (
        seq INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        tables_json TEXT NOT NULL,
        digest TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_checkpoints_at ON checkpoints(at, seq);
      CREATE TABLE IF NOT EXISTS kv_meta (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );
    `);

    const runTx = <T>(fn: () => T): T => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const res = fn();
        db.exec('COMMIT');
        return res;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    };

    try {
      const metaRow = runTx(() => {
        const prior = db.prepare('SELECT * FROM meta WHERE id = 1').get() as
          | {
              scope_json: string;
              cursor: number;
              epoch: number;
              latest_seq: number;
              checkpoint_interval: number;
            }
          | undefined;

        if (!prior) {
          const initialAt = options.initialAt ?? 0;
          const interval = Math.max(1, options.checkpointInterval ?? 32);
          const scope: WorldScope = options.scope ?? {
            world: 'book-default',
            branch: 'main',
            epoch: 1,
            rulesVersion: '2.0.0',
            policyVersion: 1,
          };
          const initSnap: SerializedTablesSnapshot = options.initialTables ?? {
            records: [],
            versions: [],
          };
          const snapDigest = hash(initSnap);

          db.prepare(
            'INSERT INTO meta (id, scope_json, cursor, epoch, latest_seq, checkpoint_interval) VALUES (1, ?, ?, 1, 0, ?)'
          ).run(JSON.stringify({ ...scope, epoch: 1 }), initialAt, interval);

          db.prepare(
            'INSERT INTO checkpoints (seq, at, tables_json, digest) VALUES (0, ?, ?, ?)'
          ).run(initialAt, JSON.stringify(initSnap), snapDigest);

          if (options.worldSeed !== undefined) {
            db.prepare('INSERT OR REPLACE INTO kv_meta (k, v) VALUES (?, ?)').run(
              'worldSeed',
              JSON.stringify(options.worldSeed)
            );
          }
        } else {
          const nextEpoch = prior.epoch + 1;
          const parsedScope = JSON.parse(prior.scope_json) as WorldScope;
          parsedScope.epoch = nextEpoch;
          db.prepare('UPDATE meta SET epoch = ?, scope_json = ? WHERE id = 1').run(
            nextEpoch,
            JSON.stringify(parsedScope)
          );
        }

        return db.prepare('SELECT * FROM meta WHERE id = 1').get() as {
          scope_json: string;
          cursor: number;
          epoch: number;
          latest_seq: number;
          checkpoint_interval: number;
        };
      });

      return new SqliteWorldStore(
        db,
        metaRow.epoch,
        options.checkpointInterval ?? metaRow.checkpoint_interval,
        options.interrupt
      );
    } catch (err) {
      db.close();
      throw err;
    }
  }

  private assertActiveEpoch(): void {
    demand(!this.closed, 'store-closed');
    const row = this.db.prepare('SELECT epoch FROM meta WHERE id = 1').get() as
      | { epoch: number }
      | undefined;
    demand(row && row.epoch === this.epoch, 'stale-writer');
  }

  getScope(): WorldScope {
    const row = this.db.prepare('SELECT scope_json, epoch FROM meta WHERE id = 1').get() as
      | { scope_json: string; epoch: number }
      | undefined;
    demand(row !== undefined, 'missing-meta');
    const scope = JSON.parse(row.scope_json) as WorldScope;
    return { ...scope, epoch: row.epoch };
  }

  getCursor(): Tick {
    const row = this.db.prepare('SELECT cursor FROM meta WHERE id = 1').get() as
      | { cursor: number }
      | undefined;
    demand(row !== undefined, 'missing-meta');
    return row.cursor;
  }

  getLatestSeq(): number {
    const row = this.db.prepare('SELECT latest_seq FROM meta WHERE id = 1').get() as
      | { latest_seq: number }
      | undefined;
    demand(row !== undefined, 'missing-meta');
    return row.latest_seq;
  }

  getWorldSeed(): string | number | null {
    const row = this.db.prepare('SELECT v FROM kv_meta WHERE k = ?').get('worldSeed') as
      | { v: string }
      | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.v) as unknown;
      return typeof parsed === 'string' || typeof parsed === 'number' ? parsed : null;
    } catch {
      return row.v;
    }
  }

  setWorldSeed(seed: string | number): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertActiveEpoch();
      this.db
        .prepare('INSERT OR REPLACE INTO kv_meta (k, v) VALUES (?, ?)')
        .run('worldSeed', JSON.stringify(seed));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  appendRow(row: JournalRow, tablesAfter?: SerializedTablesSnapshot | null): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertActiveEpoch();
      this.interrupt?.('before', row);

      const digest = hash(row);
      this.db
        .prepare(
          'INSERT INTO journal (seq, decision_id, at, domain, row_json, digest) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(row.seq, row.id, row.at, row.domain, JSON.stringify(row), digest);

      this.interrupt?.('staged', row);

      const updated = this.db
        .prepare(
          'UPDATE meta SET cursor = MAX(cursor, ?), latest_seq = ? WHERE id = 1 AND epoch = ? AND latest_seq + 1 = ?'
        )
        .run(row.at, row.seq, this.epoch, row.seq);
      demand(updated.changes === 1, 'stale-writer');

      if (row.seq % this.checkpointInterval === 0 && tablesAfter) {
        const snapDigest = hash(tablesAfter);
        this.db
          .prepare(
            'INSERT OR REPLACE INTO checkpoints (seq, at, tables_json, digest) VALUES (?, ?, ?, ?)'
          )
          .run(row.seq, row.at, JSON.stringify(tablesAfter), snapDigest);
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.interrupt?.('committed', row);
  }

  writeExplicitCheckpoint(seq: number, at: Tick, snapshot: SerializedTablesSnapshot): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertActiveEpoch();
      const digest = hash(snapshot);
      this.db
        .prepare(
          'INSERT OR REPLACE INTO checkpoints (seq, at, tables_json, digest) VALUES (?, ?, ?, ?)'
        )
        .run(seq, at, JSON.stringify(snapshot), digest);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  advanceIdleCursor(at: Tick): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertActiveEpoch();
      const updated = this.db
        .prepare(
          'UPDATE meta SET cursor = ? WHERE id = 1 AND epoch = ? AND cursor <= ?'
        )
        .run(at, this.epoch, at);
      demand(updated.changes === 1, 'stale-writer-or-backward-cursor');
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  loadSnapshotAt(at: Tick): {
    checkpointSeq: number;
    snapshot: SerializedTablesSnapshot;
    tailRows: JournalRow[];
  } {
    const cpRow = (this.db
      .prepare(
        'SELECT seq, at, tables_json, digest FROM checkpoints WHERE at <= ? ORDER BY at DESC, seq DESC LIMIT 1'
      )
      .get(at) ??
      this.db
        .prepare('SELECT seq, at, tables_json, digest FROM checkpoints ORDER BY seq ASC LIMIT 1')
        .get()) as
      | { seq: number; at: number; tables_json: string; digest: string }
      | undefined;

    demand(cpRow !== undefined, 'missing-genesis-checkpoint');
    const snapshot = JSON.parse(cpRow.tables_json) as SerializedTablesSnapshot;
    demand(hash(snapshot) === cpRow.digest, `corrupt-checkpoint:${cpRow.seq}`);

    const rawRows = this.db
      .prepare(
        'SELECT seq, decision_id, row_json, digest FROM journal WHERE seq > ? AND at <= ? ORDER BY seq ASC'
      )
      .all(cpRow.seq, at) as Array<{
      seq: number;
      decision_id: string;
      row_json: string;
      digest: string;
    }>;

    const tailRows = rawRows.map((r) => {
      const parsed = JSON.parse(r.row_json) as JournalRow;
      demand(
        hash(parsed) === r.digest && parsed.seq === r.seq && parsed.id === r.decision_id,
        `corrupt-journal:${r.seq}`
      );
      return parsed;
    });

    return { checkpointSeq: cpRow.seq, snapshot, tailRows };
  }

  loadSnapshotAtSeq(seq: number): {
    checkpointSeq: number;
    snapshot: SerializedTablesSnapshot;
    tailRows: JournalRow[];
  } {
    const cpRow = this.db
      .prepare(
        'SELECT seq, at, tables_json, digest FROM checkpoints WHERE seq <= ? ORDER BY seq DESC LIMIT 1'
      )
      .get(seq) as
      | { seq: number; at: number; tables_json: string; digest: string }
      | undefined;

    demand(cpRow !== undefined, 'missing-genesis-checkpoint');
    const snapshot = JSON.parse(cpRow.tables_json) as SerializedTablesSnapshot;
    demand(hash(snapshot) === cpRow.digest, `corrupt-checkpoint:${cpRow.seq}`);

    const rawRows = this.db
      .prepare(
        'SELECT seq, decision_id, row_json, digest FROM journal WHERE seq > ? AND seq <= ? ORDER BY seq ASC'
      )
      .all(cpRow.seq, seq) as Array<{
      seq: number;
      decision_id: string;
      row_json: string;
      digest: string;
    }>;

    const tailRows = rawRows.map((r) => {
      const parsed = JSON.parse(r.row_json) as JournalRow;
      demand(
        hash(parsed) === r.digest && parsed.seq === r.seq && parsed.id === r.decision_id,
        `corrupt-journal:${r.seq}`
      );
      return parsed;
    });

    return { checkpointSeq: cpRow.seq, snapshot, tailRows };
  }

  reconstructTablesAt(at: Tick): { tables: Tables; checkpointSeq: number; replayedCount: number } {
    const { checkpointSeq, snapshot, tailRows } = this.loadSnapshotAt(at);
    const tables = Tables.fromSnapshot(snapshot);
    for (const row of tailRows) {
      tables.apply(row);
    }
    return { tables, checkpointSeq, replayedCount: tailRows.length };
  }

  reconstructTablesAtSeq(seq: number): {
    tables: Tables;
    checkpointSeq: number;
    replayedCount: number;
  } {
    const { checkpointSeq, snapshot, tailRows } = this.loadSnapshotAtSeq(seq);
    const tables = Tables.fromSnapshot(snapshot);
    for (const row of tailRows) {
      tables.apply(row);
    }
    return { tables, checkpointSeq, replayedCount: tailRows.length };
  }

  countCheckpoints(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM checkpoints').get() as {
      cnt: number;
    };
    return row.cnt;
  }

  listRows(fromSeq = 1, toSeq = Number.MAX_SAFE_INTEGER): JournalRow[] {
    const raw = this.db
      .prepare(
        'SELECT seq, decision_id, row_json, digest FROM journal WHERE seq >= ? AND seq <= ? ORDER BY seq ASC'
      )
      .all(fromSeq, toSeq) as Array<{
      seq: number;
      decision_id: string;
      row_json: string;
      digest: string;
    }>;
    return raw.map((r) => {
      const parsed = JSON.parse(r.row_json) as JournalRow;
      demand(hash(parsed) === r.digest, `corrupt-journal:${r.seq}`);
      return parsed;
    });
  }

  forkBranch(
    newBranchId: BranchId,
    options: { at?: Tick; seq?: number; scope?: Partial<WorldScope> } = {}
  ): WorldPersistenceAdapter {
    const genesisRow = this.db
      .prepare('SELECT at, tables_json, digest FROM checkpoints WHERE seq = 0 LIMIT 1')
      .get() as { at: number; tables_json: string; digest: string } | undefined;
    demand(genesisRow !== undefined, 'missing-genesis-checkpoint');
    const genesisSnap = JSON.parse(genesisRow.tables_json) as SerializedTablesSnapshot;
    demand(hash(genesisSnap) === genesisRow.digest, 'corrupt-checkpoint:0');

    const baseScope = this.getScope();
    const targetScope: WorldScope = {
      ...baseScope,
      ...(options.scope ?? {}),
      branch: newBranchId,
      epoch: 1,
    };

    let rows: JournalRow[];
    let targetCursor: Tick;
    if (options.seq !== undefined) {
      rows = this.listRows(1, options.seq);
      targetCursor = rows.length > 0 ? rows[rows.length - 1].at : genesisRow.at;
    } else if (options.at !== undefined) {
      const targetAt = options.at;
      rows = this.listRows().filter((r) => r.at <= targetAt);
      targetCursor = Math.max(genesisRow.at, targetAt);
    } else {
      rows = this.listRows();
      targetCursor = this.getCursor();
    }

    const forked = new InMemoryCheckpointStore({
      epoch: 1,
      initialAt: genesisRow.at,
      initialTables: genesisSnap,
      checkpointInterval: this.checkpointInterval,
      worldSeed: this.getWorldSeed() ?? undefined,
    });
    const replayTables = Tables.fromSnapshot(genesisSnap);
    for (const row of rows) {
      replayTables.apply(row);
      const cp =
        row.seq % this.checkpointInterval === 0 ? replayTables.toSnapshot() : null;
      forked.appendRow(row, cp);
    }
    if (targetCursor > forked.getCursor()) {
      forked.advanceIdleCursor(targetCursor);
    }
    void targetScope;
    return forked;
  }

  close(): void {
    if (!this.closed) {
      this.db.close();
      this.closed = true;
    }
  }
}

/**
 * Fast in-memory checkpointed persistence adapter for ephemeral / branch-forked runs.
 * Uses the exact same periodic checkpoint + bounded delta replay algorithm as `SqliteWorldStore`.
 */
export class InMemoryCheckpointStore implements WorldPersistenceAdapter {
  readonly epoch: number;
  readonly checkpointInterval: number;
  private cursor: Tick;
  private latestSeq = 0;
  private worldSeed: string | number | null = null;
  private rows: JournalRow[] = [];
  private checkpoints: Array<{
    seq: number;
    at: Tick;
    snapshot: SerializedTablesSnapshot;
  }> = [];

  constructor(options: {
    epoch?: number;
    initialAt?: Tick;
    initialTables?: SerializedTablesSnapshot;
    checkpointInterval?: number;
    worldSeed?: string | number;
  } = {}) {
    this.epoch = options.epoch ?? 1;
    this.cursor = options.initialAt ?? 0;
    this.checkpointInterval = Math.max(1, options.checkpointInterval ?? 32);
    this.worldSeed = options.worldSeed ?? null;
    this.checkpoints.push({
      seq: 0,
      at: this.cursor,
      snapshot: copy(options.initialTables ?? { records: [], versions: [] }),
    });
  }

  getWorldSeed(): string | number | null {
    return this.worldSeed;
  }

  setWorldSeed(seed: string | number): void {
    this.worldSeed = seed;
  }

  appendRow(row: JournalRow, tablesAfter?: SerializedTablesSnapshot | null): void {
    demand(row.seq === this.latestSeq + 1, 'non-sequential-row');
    this.rows.push(copy(row));
    this.latestSeq = row.seq;
    if (row.at > this.cursor) this.cursor = row.at;
    if (row.seq % this.checkpointInterval === 0 && tablesAfter) {
      this.checkpoints.push({
        seq: row.seq,
        at: row.at,
        snapshot: copy(tablesAfter),
      });
    }
  }

  advanceIdleCursor(at: Tick): void {
    demand(at >= this.cursor, 'backward-cursor');
    this.cursor = at;
  }

  loadSnapshotAt(at: Tick): {
    checkpointSeq: number;
    snapshot: SerializedTablesSnapshot;
    tailRows: JournalRow[];
  } {
    let cp = this.checkpoints[0];
    for (const candidate of this.checkpoints) {
      if (candidate.at <= at) cp = candidate;
      else break;
    }
    const tailRows = this.rows
      .filter((r) => r.seq > cp.seq && r.at <= at)
      .map((r) => copy(r));
    return {
      checkpointSeq: cp.seq,
      snapshot: copy(cp.snapshot),
      tailRows,
    };
  }

  loadSnapshotAtSeq(seq: number): {
    checkpointSeq: number;
    snapshot: SerializedTablesSnapshot;
    tailRows: JournalRow[];
  } {
    let cp = this.checkpoints[0];
    for (const candidate of this.checkpoints) {
      if (candidate.seq <= seq) cp = candidate;
      else break;
    }
    const tailRows = this.rows
      .filter((r) => r.seq > cp.seq && r.seq <= seq)
      .map((r) => copy(r));
    return {
      checkpointSeq: cp.seq,
      snapshot: copy(cp.snapshot),
      tailRows,
    };
  }

  reconstructTablesAt(at: Tick): { tables: Tables; checkpointSeq: number; replayedCount: number } {
    const { checkpointSeq, snapshot, tailRows } = this.loadSnapshotAt(at);
    const tables = Tables.fromSnapshot(snapshot);
    for (const row of tailRows) {
      tables.apply(row);
    }
    return { tables, checkpointSeq, replayedCount: tailRows.length };
  }

  getCursor(): Tick {
    return this.cursor;
  }

  getLatestSeq(): number {
    return this.latestSeq;
  }

  listRows(fromSeq = 1, toSeq = Number.MAX_SAFE_INTEGER): JournalRow[] {
    return this.rows
      .filter((r) => r.seq >= fromSeq && r.seq <= toSeq)
      .map((r) => copy(r));
  }

  fork(newEpoch = 1): InMemoryCheckpointStore {
    const forked = new InMemoryCheckpointStore({
      epoch: newEpoch,
      initialAt: this.checkpoints[0].at,
      initialTables: this.checkpoints[0].snapshot,
      checkpointInterval: this.checkpointInterval,
      worldSeed: this.worldSeed ?? undefined,
    });
    forked.cursor = this.cursor;
    forked.latestSeq = this.latestSeq;
    forked.rows = copy(this.rows);
    forked.checkpoints = copy(this.checkpoints);
    return forked;
  }

  forkBranch(
    _newBranchId: BranchId,
    options: { at?: Tick; seq?: number; scope?: Partial<WorldScope> } = {}
  ): InMemoryCheckpointStore {
    if (options.at === undefined && options.seq === undefined) {
      return this.fork(1);
    }
    const genesis = this.checkpoints[0];
    const forked = new InMemoryCheckpointStore({
      epoch: 1,
      initialAt: genesis.at,
      initialTables: genesis.snapshot,
      checkpointInterval: this.checkpointInterval,
      worldSeed: this.worldSeed ?? undefined,
    });
    const rows =
      options.seq !== undefined
        ? this.rows.filter((r) => r.seq <= options.seq!)
        : this.rows.filter((r) => r.at <= options.at!);
    const targetCursor =
      options.seq !== undefined
        ? (rows.length > 0 ? rows[rows.length - 1].at : genesis.at)
        : Math.max(genesis.at, options.at!);
    const replayTables = Tables.fromSnapshot(genesis.snapshot);
    for (const row of rows) {
      replayTables.apply(row);
      const cp =
        row.seq % this.checkpointInterval === 0 ? replayTables.toSnapshot() : null;
      forked.appendRow(row, cp);
    }
    if (targetCursor > forked.getCursor()) {
      forked.advanceIdleCursor(targetCursor);
    }
    return forked;
  }

  close(): void {}
}
