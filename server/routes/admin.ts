import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { createUser, requireAdmin, requireAuth, requireSession } from '../auth.ts';
import type { ChangeEvent } from '../events.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { randomToken, sha256 } from '../lib/security.ts';
import { nameForProject, nameTaken, renameToken, withProjectKey } from '../lib/tokenNames.ts';
import { nonEmpty, parseId } from '../lib/util.ts';
import { deleteProject } from './projects.ts';
import { stopTimerOutside } from './time.ts';
import { tx } from '../db.ts';

export function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, bus, backups, filesDir } = ctx;
  const owns = db.prepare('SELECT 1 FROM projects WHERE id = ? AND owner_id = ?');

  app.get('/api/health', async () => ({ ok: true }));

  // ---- Live updates (Server-Sent Events) -------------------------------------
  // Each listener only hears about its own projects and its own account.
  app.get('/api/events', (req, reply) => {
    const { userId, projectId } = requireAuth(req);
    // A token limited to one project hears about that project only.
    const mayHear = (e: ChangeEvent) =>
      projectId === null
        ? e.userId === userId || (e.projectId !== undefined && !!owns.get(e.projectId, userId))
        : e.projectId === projectId;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      // hijack() skips the hooks that add these to every other reply.
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    res.write('retry: 3000\n\n');
    const unsubscribe = bus.subscribe((e) => {
      if (mayHear(e)) res.write(`data: ${JSON.stringify(e)}\n\n`);
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.raw.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
  });

  // ---- API tokens (web UI only; everyone manages their own) ----------------------
  // A token is limited to one project (projectId), or works in all of its owner's projects (null, as older ones do).
  const tokenDto = db.prepare(
    `SELECT t.id, t.name, t.prefix, t.project_id AS projectId, p.key AS projectKey, p.name AS projectName,
       t.created_at AS createdAt, t.last_used_at AS lastUsedAt
     FROM api_tokens t LEFT JOIN projects p ON p.id = t.project_id WHERE t.user_id = ?`,
  );
  const projectKey = db.prepare('SELECT key FROM projects WHERE id = ? AND owner_id = ?');
  /** A project from the request body: null (all projects), or one of the caller's own projects. */
  const tokenProject = (raw: number | null | undefined, userId: number): { id: number; key: string } | null => {
    if (raw === undefined || raw === null) return null;
    const row = projectKey.get(raw, userId) as { key: string } | undefined;
    if (!row) throw notFound(`Project ${raw}`);
    return { id: raw, key: row.key };
  };

  app.get('/api/v1/tokens', async (req) => {
    const auth = requireSession(req);
    return { tokens: db.prepare(`${tokenDto.sourceSQL} ORDER BY t.id`).all(auth.userId) };
  });

  app.post<{ Body: { name: string; projectId?: number | null } }>(
    '/api/v1/tokens',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          properties: { name: { type: 'string', maxLength: 40 }, projectId: { type: ['integer', 'null'], minimum: 1 } },
        },
      },
    },
    async (req, reply) => {
      const auth = requireSession(req);
      const project = tokenProject(req.body.projectId, auth.userId);
      const given = nonEmpty(req.body.name, 'Name', 40);
      if (!/^[A-Za-z0-9_.-]+$/.test(given)) throw badRequest('Token name may contain letters, numbers, _ . - (it appears in activity logs)');
      // A project's tokens are named after it (APP-claude), so each project can have its own "claude".
      const name = project ? withProjectKey(project.key, given) : given;
      // The name is the actor in activity logs and owns its own running timer, so it must not
      // collide with another token or with a username.
      if (nameTaken(db, name)) {
        throw conflict(
          project
            ? `This project already has a token named "${name}". Pick another name, e.g. "${given}-laptop".`
            : `"${name}" is already used by another token or user. Pick a unique name, e.g. "claude-${auth.username}".`,
        );
      }
      const token = randomToken('pm_');
      const res = db
        .prepare('INSERT INTO api_tokens (name, token_hash, prefix, user_id, project_id) VALUES (?, ?, ?, ?, ?)')
        .run(name, sha256(token), token.slice(0, 7), auth.userId, project?.id ?? null);
      bus.markDirty();
      reply.code(201);
      // The plain token is only ever shown once.
      return { id: Number(res.lastInsertRowid), name, token, projectId: project?.id ?? null };
    },
  );

  /**
   * Limits a token to one project, or (projectId null) lets it work in all of them again.
   * Its name follows: claude → APP-claude, and back. Its time entries are renamed with it.
   */
  app.patch<{ Params: { id: string }; Body: { projectId: number | null } }>(
    '/api/v1/tokens/:id',
    {
      schema: {
        body: { type: 'object', required: ['projectId'], properties: { projectId: { type: ['integer', 'null'], minimum: 1 } } },
      },
    },
    async (req) => {
      const auth = requireSession(req);
      const id = parseId(req.params.id, 'token');
      const project = tokenProject(req.body.projectId, auth.userId);
      const current = db
        .prepare('SELECT t.name, p.key FROM api_tokens t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ? AND t.user_id = ?')
        .get(id, auth.userId) as { name: string; key: string | null } | undefined;
      if (!current) throw notFound(`Token ${id}`);
      const stoppedIn = tx(db, () => {
        // A timer it has running in another project would be out of its reach once it is limited, so it stops now.
        const stopped = project ? stopTimerOutside(db, current.name, project.id) : null;
        renameToken(db, id, current.name, nameForProject(current.name, current.key, project?.key ?? null));
        db.prepare('UPDATE api_tokens SET project_id = ? WHERE id = ?').run(project?.id ?? null, id);
        return stopped;
      });
      if (stoppedIn !== null) {
        bus.emit({ kind: 'time', actor: auth.actor, projectId: stoppedIn });
        bus.emit({ kind: 'tasks', actor: auth.actor, projectId: stoppedIn });
      }
      bus.markDirty();
      return db.prepare(`${tokenDto.sourceSQL} AND t.id = ?`).get(auth.userId, id);
    },
  );

  app.delete<{ Params: { id: string } }>('/api/v1/tokens/:id', async (req) => {
    const auth = requireSession(req);
    const id = parseId(req.params.id, 'token');
    if (!db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(id, auth.userId).changes) throw notFound(`Token ${id}`);
    bus.markDirty();
    return { ok: true };
  });

  // ---- Accounts (admins only) ------------------------------------------------------
  const userDto = db.prepare(
    `SELECT u.id, u.username, u.is_admin AS isAdmin, u.created_at AS createdAt,
       (SELECT COUNT(*) FROM projects p WHERE p.owner_id = u.id) AS projectCount
     FROM users u WHERE u.id = ?`,
  );
  const toUser = (r: Record<string, unknown>) => ({ ...r, isAdmin: !!r.isAdmin });

  app.get('/api/v1/users', async (req) => {
    requireAdmin(req);
    const ids = db.prepare('SELECT id FROM users ORDER BY id').all() as Array<{ id: number }>;
    return { users: ids.map((r) => toUser(userDto.get(r.id) as Record<string, unknown>)) };
  });

  app.post<{ Body: { username: string; password: string; admin?: boolean } }>(
    '/api/v1/users',
    {
      schema: {
        body: {
          type: 'object',
          required: ['username', 'password'],
          properties: { username: { type: 'string' }, password: { type: 'string' }, admin: { type: 'boolean' } },
        },
      },
    },
    async (req, reply) => {
      requireAdmin(req);
      const id = createUser(db, req.body.username.trim(), req.body.password, { admin: req.body.admin === true });
      bus.markDirty();
      reply.code(201);
      return toUser(userDto.get(id) as Record<string, unknown>);
    },
  );

  /** Someone who still owns projects is only deleted with ?deleteProjects=true, which deletes those too. */
  app.delete<{ Params: { id: string }; Querystring: { deleteProjects?: string } }>('/api/v1/users/:id', async (req) => {
    const auth = requireAdmin(req);
    const id = parseId(req.params.id, 'user');
    if (id === auth.userId) throw badRequest('You cannot delete your own account');
    if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) throw notFound(`User ${id}`);
    const projects = db.prepare('SELECT id FROM projects WHERE owner_id = ?').all(id) as Array<{ id: number }>;
    if (projects.length && req.query.deleteProjects !== 'true') {
      throw conflict(
        `This account owns ${projects.length} project(s). Deleting it deletes them and everything in them. Retry with ?deleteProjects=true to confirm.`,
      );
    }
    for (const p of projects) await deleteProject(db, filesDir, p.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    bus.markDirty();
    return { ok: true, deletedProjects: projects.length };
  });

  // ---- Backups -------------------------------------------------------------------
  // Only admins see the list (a backup holds everyone's projects; there is no download over the API). Anyone
  // may take a snapshot, e.g. Claude before reorganising: it only adds a copy on the server.
  app.get('/api/v1/backups', async (req) => {
    requireAdmin(req);
    return {
      intervalHours: ctx.config.backupIntervalHours,
      keep: ctx.config.backupKeep,
      directory: backups.dir,
      backups: backups.list(),
    };
  });

  app.post('/api/v1/backups', async (req, reply) => {
    const auth = requireAuth(req);
    // On-request backups are pruned apart from the scheduled ones, so asking repeatedly can't push out the
    // scheduled history. Non-admins also get at most one new backup a minute (the latest one is returned instead).
    const newest = backups.list()[0];
    if (!auth.isAdmin && newest && Date.now() - Date.parse(newest.createdAt) < 60_000) return newest;
    const info = await backups.run('manual');
    reply.code(201);
    return info;
  });
}
