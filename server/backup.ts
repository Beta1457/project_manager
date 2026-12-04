import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { DB } from './db.ts';
import type { ChangeBus } from './events.ts';

export interface BackupInfo {
  name: string;
  size: number;
  createdAt: string;
}

export interface BackupOptions {
  dataDir: string;
  filesDir: string;
  intervalHours: number;
  keep: number;
  log?: (msg: string) => void;
}

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** Backups made on request ("Back up now", `pm backup`) are kept apart, so they can never push out the scheduled history. */
export type BackupKind = 'scheduled' | 'manual';
const PREFIX: Record<BackupKind, string> = { scheduled: 'pm-', manual: 'pm-manual-' };
/** How many on-request backups are kept (the scheduled ones keep `keep`). */
export const MANUAL_KEEP = 10;
const kindOf = (name: string): BackupKind => (name.startsWith(PREFIX.manual) ? 'manual' : 'scheduled');

/**
 * Periodic backups: a consistent SQLite snapshot (VACUUM INTO) plus an
 * incremental mirror of uploaded files. Skips a cycle if nothing changed.
 */
export class BackupService {
  readonly dir: string;
  private timer: NodeJS.Timeout | null = null;
  private lastRevision = -1;
  private db: DB;
  private bus: ChangeBus;
  private opts: BackupOptions;
  /** Backups run one at a time: two at once would write the same files mirror. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(db: DB, bus: ChangeBus, opts: BackupOptions) {
    this.db = db;
    this.bus = bus;
    this.opts = opts;
    this.dir = path.join(opts.dataDir, 'backups');
  }

  start(): void {
    fs.mkdirSync(this.dir, { recursive: true });
    const intervalMs = this.opts.intervalHours * 60 * 60 * 1000;
    if (intervalMs <= 0) return;
    // Back up at startup if the newest backup is older than one interval.
    const newest = this.list().find((b) => kindOf(b.name) === 'scheduled');
    if (!newest || Date.now() - Date.parse(newest.createdAt) > intervalMs) void this.safeRun('startup');
    else this.lastRevision = this.bus.revision;
    this.timer = setInterval(() => {
      if (this.bus.revision !== this.lastRevision) void this.safeRun('scheduled');
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async safeRun(reason: string): Promise<void> {
    try {
      const info = await this.run();
      this.opts.log?.(`Backup (${reason}) written: ${info.name}`);
    } catch (err) {
      this.opts.log?.(`Backup (${reason}) FAILED: ${(err as Error).message}`);
    }
  }

  /** Backs up now. Calls wait their turn, so only one backup runs at a time. */
  run(kind: BackupKind = 'scheduled'): Promise<BackupInfo> {
    const next = this.queue.then(() => this.runNow(kind));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async runNow(kind: BackupKind): Promise<BackupInfo> {
    await fsp.mkdir(this.dir, { recursive: true });
    const revision = this.bus.revision;
    const prefix = PREFIX[kind];
    let name = `${prefix}${stamp()}.db`;
    let target = path.join(this.dir, name);
    for (let i = 1; fs.existsSync(target); i++) {
      name = `${prefix}${stamp()}-${i}.db`;
      target = path.join(this.dir, name);
    }
    this.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    await this.mirrorFiles();
    this.lastRevision = revision;
    await this.prune();
    const st = await fsp.stat(target);
    return { name, size: st.size, createdAt: st.mtime.toISOString() };
  }

  /**
   * Copies uploaded files that are not yet in the backup mirror. Stored files are immutable once
   * complete (edits write a new name), so a name + size match means the copy is good.
   */
  private async mirrorFiles(): Promise<void> {
    const dest = path.join(this.dir, 'files');
    await fsp.mkdir(dest, { recursive: true });
    if (!fs.existsSync(this.opts.filesDir)) return;
    for (const f of await fsp.readdir(this.opts.filesDir)) {
      if (f.endsWith('.part')) continue; // upload or edit still being written
      const src = path.join(this.opts.filesDir, f);
      const target = path.join(dest, f);
      try {
        const srcSize = (await fsp.stat(src)).size;
        const existing = await fsp.stat(target).catch(() => null);
        if (existing && existing.size === srcSize) continue;
        // Temp + rename: a crash mid-copy can't leave a truncated file that looks complete.
        await fsp.copyFile(src, `${target}.part`);
        await fsp.rename(`${target}.part`, target);
      } catch (err) {
        // Deleted or replaced since readdir (e.g. a document edit): nothing to back up.
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw err;
      }
    }
  }

  /** Keeps the newest `keep` scheduled and MANUAL_KEEP on-request backups; each kind is pruned on its own. */
  private async prune(): Promise<void> {
    const all = this.list();
    for (const kind of ['scheduled', 'manual'] as const) {
      const keep = Math.max(1, kind === 'manual' ? MANUAL_KEEP : this.opts.keep);
      for (const b of all.filter((x) => kindOf(x.name) === kind).slice(keep)) {
        await fsp.rm(path.join(this.dir, b.name), { force: true });
      }
    }
  }

  list(): BackupInfo[] {
    if (!fs.existsSync(this.dir)) return [];
    return fs
      .readdirSync(this.dir)
      .filter((f) => /^pm-.*\.db$/.test(f))
      .map((name) => {
        const st = fs.statSync(path.join(this.dir, name));
        return { name, size: st.size, createdAt: st.mtime.toISOString() };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
  }
}
