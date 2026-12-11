import type { DB } from '../db.ts';
import { conflict } from './errors.ts';

// A token's name is the actor in activity logs and owns its own running timer, so names are unique on the
// server (and never match a username). A token limited to one project is named after it, KEY-name
// (e.g. APP-claude-laptop), so each project can have its own "claude-laptop".

const hasKey = (key: string, name: string) => name.toUpperCase().startsWith(`${key.toUpperCase()}-`);

/** "claude" in project APP → "APP-claude" (a name that already starts with "APP-" stays as it is). */
export function withProjectKey(key: string, name: string): string {
  return hasKey(key, name) ? name : `${key}-${name}`;
}

/** "APP-claude" → "claude". */
export function withoutProjectKey(key: string, name: string): string {
  return hasKey(key, name) && name.length > key.length + 1 ? name.slice(key.length + 1) : name;
}

/** True when another token (not exceptTokenId) or a user already has this name. */
export function nameTaken(db: DB, name: string, exceptTokenId = 0): boolean {
  return !!db
    .prepare(
      'SELECT 1 FROM api_tokens WHERE name = ? COLLATE NOCASE AND id != ? UNION ALL SELECT 1 FROM users WHERE username = ? COLLATE NOCASE',
    )
    .get(name, exceptTokenId, name);
}

/**
 * Renames a token, and its time entries with it, so a running timer keeps running under the new name.
 * Activity logs keep the name the token had at the time. Call inside a transaction.
 */
export function renameToken(db: DB, id: number, from: string, to: string): void {
  if (from === to) return;
  if (nameTaken(db, to, id)) throw conflict(`The token name "${to}" is already used by another token or user.`);
  db.prepare('UPDATE api_tokens SET name = ? WHERE id = ?').run(to, id);
  db.prepare('UPDATE time_entries SET actor = ? WHERE actor = ?').run(to, from);
}

/** The new name for a token moving from one project (or none) to another (or none). */
export function nameForProject(name: string, fromKey: string | null, toKey: string | null): string {
  const base = fromKey ? withoutProjectKey(fromKey, name) : name;
  return toKey ? withProjectKey(toKey, base) : base;
}

/** After a project's key changes: APP-claude becomes NEW-claude. Call inside the same transaction. */
export function rekeyProjectTokens(db: DB, projectId: number, oldKey: string, newKey: string): void {
  const tokens = db.prepare('SELECT id, name FROM api_tokens WHERE project_id = ?').all(projectId) as Array<{ id: number; name: string }>;
  for (const t of tokens) renameToken(db, t.id, t.name, nameForProject(t.name, oldKey, newKey));
}

/** Migration step: names the tokens already limited to a project after it. A name that would clash stays as it is. */
export function prefixProjectTokens(db: DB): void {
  const tokens = db
    .prepare('SELECT t.id, t.name, p.key FROM api_tokens t JOIN projects p ON p.id = t.project_id')
    .all() as Array<{ id: number; name: string; key: string }>;
  for (const t of tokens) {
    const to = withProjectKey(t.key, t.name);
    if (to !== t.name && !nameTaken(db, to, t.id)) renameToken(db, t.id, t.name, to);
  }
}
