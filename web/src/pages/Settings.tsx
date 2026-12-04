import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, V1 } from '../api';
import { useMe, useMeta, useTemplates } from '../hooks';
import { useMutate } from '../mutate';
import { copyText, formatBytes, plural, timeAgo } from '../util';
import type { Project, Template } from '../types';
import { NewProjectForm, PROJECT_KEY_RE } from '../project';
import { useProject } from '../projectContext';
import { useToast } from '../components/Toast';
import { PageHeader } from '../components/Layout';
import { askConfirm } from '../components/Confirm';
import { ColorInput, Credit, StatusPill, TypeBadge } from '../components/Bits';
import { TemplateEditor, TemplateSummary } from '../components/Templates';

interface Token {
  id: number;
  name: string;
  prefix: string;
  /** null: the token works in all of its owner's projects (tokens made before tokens belonged to a project). */
  projectId: number | null;
  projectKey: string | null;
  projectName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}
interface UserRow { id: number; username: string; isAdmin: boolean; projectCount: number; createdAt: string }
interface Backups { intervalHours: number; keep: number; directory: string; backups: Array<{ name: string; size: number; createdAt: string }> }

const useTokens = () => useQuery({ queryKey: ['tokens'], queryFn: () => api.get<{ tokens: Token[] }>(`${V1}/tokens`) });

export function SettingsPage() {
  const isAdmin = useMe().data?.user.isAdmin ?? false;
  const { project } = useProject();
  return (
    <>
      <PageHeader title="Settings" />
      <div className="content">
        <div className="stack" style={{ maxWidth: 760 }}>
          <ProjectPicker />
          {/* Everything in this frame belongs to one project; the colour and the header say which. */}
          <section className="project-settings stack" style={{ '--proj': project.color } as CSSProperties}
            aria-labelledby="project-settings-title">
            <header className="project-settings-head">
              <span className="project-dot" aria-hidden="true" />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="tiny muted project-settings-kicker">Project settings</div>
                <h2 id="project-settings-title" className="project-settings-title">{project.name}</h2>
              </div>
              <span className="key project-key-chip">{project.key}</span>
            </header>
            <ProjectDetails />
            <Tokens />
            <BoardColumns />
            <Types />
            <Categories />
            <Templates />
          </section>
          <h2 className="settings-group-title">Account{isAdmin ? ' and server' : ''}</h2>
          <Account />
          <AllProjectTokens />
          {isAdmin && <Users />}
          {isAdmin && <BackupsCard />}
          <Credit />
        </div>
      </div>
    </>
  );
}

/** One tab per project: picking one opens it (everywhere in the app) and shows its settings below. */
function ProjectPicker() {
  const { project: current, projects, switchTo } = useProject();
  const [adding, setAdding] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  // "Manage projects…" in the switcher links here.
  useEffect(() => {
    if (hash === '#projects') ref.current?.scrollIntoView({ block: 'start' });
  }, [hash]);
  return (
    <section id="projects" ref={ref} className="card panel stack">
      <div className="row">
        <h2 className="grow">Projects</h2>
        {!adding && <button className="btn btn-sm" onClick={() => setAdding(true)}>+ New project</button>}
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Each project has its own board, epochs, files, diagram, task types, categories, templates and API tokens. Pick one to see and
        change its settings. Only you can see your projects.
      </p>
      <div className="project-tabs" role="group" aria-label="Choose a project">
        {projects.map((p) => {
          const on = p.id === current.id;
          return (
            <button key={p.id} type="button" className={`project-tab${on ? ' on' : ''}`} aria-pressed={on}
              style={{ '--proj': p.color } as CSSProperties} onClick={() => !on && switchTo(p.id)}>
              <span className="project-dot" aria-hidden="true" />
              <span className="project-tab-name">{p.name}</span>
              <span className="key">{p.key}</span>
              <span className="tiny project-tab-count">{p.openTaskCount} open</span>
            </button>
          );
        })}
      </div>
      {adding && (
        <div className="card panel stack">
          <div className="row"><b className="grow">New project</b><button className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>Cancel</button></div>
          <NewProjectForm projects={projects} onCreated={(p) => { setAdding(false); switchTo(p.id); }} />
        </div>
      )}
    </section>
  );
}

/** The open project's name, key and colour, and deleting it. */
function ProjectDetails() {
  const { project: p } = useProject();
  const mutate = useMutate();
  const toast = useToast();
  const [key, setKey] = useState(p.key);
  useEffect(() => setKey(p.key), [p.key]);
  const patch = (body: Partial<Pick<Project, 'key' | 'name' | 'color'>>) => mutate(() => api.patch(`${V1}/projects/${p.id}`, body), ['projects']);

  const saveKey = async () => {
    const next = key.trim().toUpperCase();
    if (next === p.key) return;
    if (!PROJECT_KEY_RE.test(next)) {
      toast('A key is 1–10 letters or digits and starts with a letter', 'error');
      return setKey(p.key);
    }
    const ok = await askConfirm({
      title: `Change the key from ${p.key} to ${next}?`,
      body:
        `Every task is renamed (${p.key}-12 becomes ${next}-12). ` +
        `Notes, commits and messages elsewhere that mention ${p.key}-… keep the old key, and each repo’s .pm.json still names ${p.key} until you change it.`,
      confirmLabel: 'Change key',
      danger: false,
    });
    if (!ok || !(await patch({ key: next }))) setKey(p.key);
  };

  const remove = async () => {
    const ok = await askConfirm({
      title: `Delete ${p.name}?`,
      body:
        `Everything in it will be deleted: ${plural(p.taskCount, 'task')}, epochs, folders, files, diagrams, time entries and the API tokens made for it. ` +
        'This can’t be undone (a backup made before now would still have it).',
      confirmLabel: 'Delete project',
      typeToConfirm: p.key,
    });
    if (!ok) return;
    await mutate(() => api.del(`${V1}/projects/${p.id}?confirm=${encodeURIComponent(p.key)}`), ['projects'], `Deleted ${p.name}`);
  };

  return (
    <section className="card panel stack">
      <h3>Details</h3>
      <div className="project-row">
        <ColorInput value={p.color} label="Project colour" onCommit={(color) => patch({ color })} />
        <input value={key} maxLength={10} aria-label="Project key" style={{ width: '7.5em', fontFamily: 'ui-monospace, Consolas, monospace' }}
          onChange={(e) => setKey(e.target.value.toUpperCase())} onBlur={saveKey}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <input key={p.name} defaultValue={p.name} aria-label="Project name" maxLength={100}
          onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== p.name) void patch({ name: v }); }} />
        <button className="btn btn-ghost btn-danger btn-sm" onClick={remove}>Delete project</button>
      </div>
      <div className="tiny muted">{p.openTaskCount} open · {p.taskCount} total. The key starts every task’s name ({p.key}-1, {p.key}-2…).</div>
    </section>
  );
}

function Account() {
  const me = useMe().data;
  const qc = useQueryClient();
  const mutate = useMutate();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const logout = async () => {
    await api.post('/api/auth/logout').catch(() => {});
    qc.clear();
    window.location.href = '/login';
  };
  return (
    <section className="card panel stack">
      <h2>Account</h2>
      <div className="row"><span className="grow">Signed in as <b>{me?.user.username}</b></span><button className="btn" onClick={logout}>Log out</button></div>
      <form className="row" onSubmit={async (e) => {
        e.preventDefault();
        const ok = await mutate(() => api.post('/api/auth/password', { currentPassword: cur, newPassword: next }), [], 'Password changed — please log in again');
        if (ok) window.setTimeout(() => (window.location.href = '/login'), 1200);
      }}>
        <input type="password" placeholder="Current password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" style={{ flex: '1 1 160px' }} />
        <input type="password" placeholder="New password (8+ chars)" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" style={{ flex: '1 1 160px' }} />
        <button className="btn" type="submit" disabled={!cur || next.length < 8}>Change password</button>
      </form>
    </section>
  );
}

function Categories() {
  const meta = useMeta().data;
  const mutate = useMutate();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#2563eb');
  return (
    <section className="card panel stack">
      <h3>Categories</h3>
      {meta?.categories.map((c) => (
        <div key={c.id} className="row nowrap">
          <ColorInput value={c.color} label={`${c.name} color`} onCommit={(color) => mutate(() => api.patch(`${V1}/categories/${c.id}`, { color }), ['categories'])} />
          <input defaultValue={c.name} onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && mutate(() => api.patch(`${V1}/categories/${c.id}`, { name: e.target.value.trim() }), ['categories'])} />
          <button className="btn btn-ghost btn-danger" aria-label={`Delete category ${c.name}`} onClick={async () => {
            const ok = await askConfirm({ title: 'Delete category?', body: `"${c.name}" will be removed from every task that has it. This can’t be undone.`, confirmLabel: 'Delete category' });
            if (ok) await mutate(() => api.del(`${V1}/categories/${c.id}`), ['categories']);
          }}>✕</button>
        </div>
      ))}
      <form className="row nowrap" onSubmit={async (e) => {
        e.preventDefault();
        if (await mutate(() => api.post(`${V1}/categories`, { name, color }), ['categories'])) setName('');
      }}>
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        <input placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn" type="submit" disabled={!name.trim()}>Add</button>
      </form>
    </section>
  );
}

function Templates() {
  const templates = useTemplates().data ?? [];
  const mutate = useMutate();
  const [editing, setEditing] = useState<Template | 'new' | null>(null);
  const remove = async (t: Template) => {
    const ok = await askConfirm({
      title: `Delete the template "${t.name}"?`,
      body: 'Tasks already made from it stay as they are. This can’t be undone.',
      confirmLabel: 'Delete template',
    });
    if (ok) await mutate(() => api.del(`${V1}/templates/${t.id}`), ['templates'], 'Template deleted');
  };
  return (
    <section className="card panel stack">
      <div className="row">
        <h3 className="grow">Task templates</h3>
        <button className="btn btn-sm" onClick={() => setEditing('new')}>+ New template</button>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Start a task, and its sub-tasks, from a template: pick one in New task. To make one from a task you already have, open it and
        choose Save as template.
      </p>
      {templates.map((t) => (
        <div key={t.id} className="template-row">
          <div className="grow" style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{t.name}</div>
            <TemplateSummary template={t} />
          </div>
          <div className="row nowrap">
            <button className="btn btn-sm" onClick={() => setEditing(t)} aria-label={`Edit template ${t.name}`}>Edit</button>
            <button className="btn btn-ghost btn-danger btn-sm" aria-label={`Delete template ${t.name}`} onClick={() => remove(t)}>✕</button>
          </div>
        </div>
      ))}
      {templates.length === 0 && <p className="small muted" style={{ margin: 0 }}>No templates yet.</p>}
      {editing && <TemplateEditor template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function Types() {
  const meta = useMeta().data;
  const mutate = useMutate();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#0891b2');
  return (
    <section className="card panel stack">
      <h3>Task types</h3>
      <p className="small muted" style={{ margin: 0 }}>Each type gets a coloured badge on cards and in the list.</p>
      {meta?.types.map((t) => (
        <div key={t} className="row nowrap">
          <ColorInput value={meta.typeColors[t] ?? '#64748b'} label={`${t} color`} onCommit={(color) => mutate(() => api.patch(`${V1}/types/${encodeURIComponent(t)}`, { color }), ['types', 'tasks'])} />
          <TypeBadge type={t} />
          <span className="grow" />
          <button className="btn btn-ghost btn-danger" aria-label={`Delete type ${t}`}
            onClick={async () => {
              const ok = await askConfirm({ title: 'Delete task type?', body: `"${t}" will be removed from the list of types. A type that tasks still use can’t be deleted.`, confirmLabel: 'Delete type' });
              if (ok) await mutate(() => api.del(`${V1}/types/${encodeURIComponent(t)}`), ['types']);
            }}>✕</button>
        </div>
      ))}
      <form className="row nowrap" onSubmit={async (e) => {
        e.preventDefault();
        if (await mutate(() => api.post(`${V1}/types`, { name, color }), ['types'])) setName('');
      }}>
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        <input placeholder="New type" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn" type="submit" disabled={!name.trim()}>Add</button>
      </form>
    </section>
  );
}

function BoardColumns() {
  const meta = useMeta().data;
  const mutate = useMutate();
  return (
    <section className="card panel stack">
      <h3>Board column colours</h3>
      {meta?.statuses.map((s) => (
        <div key={s.id} className="row nowrap">
          <ColorInput value={s.color} label={`${s.label} color`} onCommit={(color) => mutate(() => api.patch(`${V1}/statuses/${s.id}`, { color }), ['types'])} />
          <StatusPill status={s.id} label={s.label} />
        </div>
      ))}
    </section>
  );
}

/** Shows a new token once, with Copy. */
function NewToken({ token, onDone }: { token: string; onDone: () => void }) {
  const toast = useToast();
  return (
    <div className="stack" style={{ gap: 6 }}>
      <b>Copy this token now — it won't be shown again:</b>
      <div className="token-box">{token}</div>
      <div className="row">
        <button
          className="btn btn-sm"
          onClick={async () =>
            (await copyText(token)) ? toast('Token copied') : toast('Could not copy — select the token above and copy it manually', 'error')
          }
        >
          Copy
        </button>
        <button className="btn btn-sm" onClick={onDone}>Done</button>
      </div>
    </div>
  );
}

function TokenRow({ token: t, children }: { token: Token; children?: ReactNode }) {
  const qc = useQueryClient();
  const mutate = useMutate();
  const revoke = async () => {
    const ok = await askConfirm({
      title: `Revoke the token "${t.name}"?`,
      body: 'Anything using it, such as a coding agent’s pm tool, will stop working until it gets a new token.',
      confirmLabel: 'Revoke token',
    });
    if (!ok) return;
    await mutate(() => api.del(`${V1}/tokens/${t.id}`), []);
    void qc.invalidateQueries({ queryKey: ['tokens'] });
  };
  return (
    <div className="token-row small">
      <b>{t.name}</b>
      <span className="key">{t.prefix}…</span>
      <span className="grow muted">created {timeAgo(t.createdAt)} · {t.lastUsedAt ? `used ${timeAgo(t.lastUsedAt)}` : 'never used'}</span>
      <div className="row nowrap">
        {children}
        <button className="btn btn-sm btn-danger" aria-label={`Revoke token ${t.name}`} onClick={revoke}>Revoke</button>
      </div>
    </div>
  );
}

/** The open project's tokens: each works in this project only. */
function Tokens() {
  const { data } = useTokens();
  const qc = useQueryClient();
  const mutate = useMutate();
  const { project } = useProject();
  const [name, setName] = useState('claude');
  const [created, setCreated] = useState<string | null>(null);
  const mine = data?.tokens.filter((t) => t.projectId === project.id) ?? [];
  const everywhere = data?.tokens.filter((t) => t.projectId === null).length ?? 0;
  return (
    <section className="card panel stack">
      <h3>API tokens</h3>
      <p className="small muted" style={{ margin: 0 }}>
        A token lets a coding agent (Claude Code, Codex, Cursor…) or a script use the API as you, in <b>{project.name}</b> only. Make one per
        computer; the agent installer saves it in the repo’s <code>.pm.json</code>. Its name starts with {project.key}- and appears in task
        activity (e.g. “{project.key}-claude moved {project.key}-4 to Alpha QA”).
      </p>
      {created && <NewToken token={created} onDone={() => setCreated(null)} />}
      {mine.map((t) => <TokenRow key={t.id} token={t} />)}
      {data && mine.length === 0 && <p className="small muted" style={{ margin: 0 }}>No tokens for this project yet.</p>}
      {everywhere > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          {plural(everywhere, 'older token')} also {everywhere === 1 ? 'works' : 'work'} here, because {everywhere === 1 ? 'it isn’t' : 'they aren’t'} limited
          to one project. See <a href="#all-project-tokens">Tokens for all projects</a> below.
        </p>
      )}
      <form className="row nowrap" onSubmit={async (e) => {
        e.preventDefault();
        const r = await mutate(() => api.post<{ token: string }>(`${V1}/tokens`, { name, projectId: project.id }), []);
        if (r) { setCreated(r.token); void qc.invalidateQueries({ queryKey: ['tokens'] }); }
      }}>
        <label className="token-name">
          <span className="key" aria-hidden="true">{project.key}-</span>
          <input placeholder="name, e.g. claude-laptop" aria-label={`New token name (it starts with ${project.key}-)`} value={name} maxLength={40}
            onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn" type="submit" disabled={!name.trim()}>Create token</button>
      </form>
    </section>
  );
}

/** Tokens made before tokens belonged to a project: they work everywhere until they're limited to one. */
function AllProjectTokens() {
  const { data } = useTokens();
  const { projects } = useProject();
  const qc = useQueryClient();
  const mutate = useMutate();
  const everywhere = data?.tokens.filter((t) => t.projectId === null) ?? [];
  if (everywhere.length === 0) return null;
  const limit = async (t: Token, projectId: number) => {
    const p = projects.find((x) => x.id === projectId);
    if (!p) return;
    const ok = await askConfirm({
      title: `Limit "${t.name}" to ${p.name}?`,
      body: `It will only work in ${p.name} (${p.key}), and be renamed ${p.key}-${t.name} (activity it already logged keeps the old name). A timer it has running in another project is stopped. A repo that uses it for another project will get “not found” until it has a token for that project.`,
      confirmLabel: 'Limit token',
      danger: false,
    });
    if (!ok) return;
    await mutate(() => api.patch(`${V1}/tokens/${t.id}`, { projectId }), [], `${t.name} now works in ${p.name} only`);
    void qc.invalidateQueries({ queryKey: ['tokens'] });
  };
  return (
    <section id="all-project-tokens" className="card panel stack">
      <h2>Tokens for all projects</h2>
      <p className="small muted" style={{ margin: 0 }}>
        These were made before tokens belonged to a project, so they work in every project you have. Limit each one to the project its
        repo uses, or revoke it and make a new one in that project’s settings above.
      </p>
      {everywhere.map((t) => (
        <TokenRow key={t.id} token={t}>
          <select aria-label={`Limit ${t.name} to a project`} value="" className="btn-sm"
            onChange={(e) => e.target.value && void limit(t, Number(e.target.value))}>
            <option value="">Limit to…</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.key})</option>)}
          </select>
        </TokenRow>
      ))}
    </section>
  );
}

function Users() {
  const { data } = useQuery({ queryKey: ['users'], queryFn: () => api.get<{ users: UserRow[] }>(`${V1}/users`) });
  const me = useMe().data;
  const qc = useQueryClient();
  const mutate = useMutate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [admin, setAdmin] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const remove = async (u: UserRow) => {
    const ok = await askConfirm({
      title: `Delete user ${u.username}?`,
      body: u.projectCount
        ? `Their ${plural(u.projectCount, 'project')} and everything in them will be deleted too. This can’t be undone.`
        : 'They will no longer be able to sign in. This can’t be undone.',
      confirmLabel: 'Delete user',
      typeToConfirm: u.projectCount ? u.username : undefined,
    });
    if (!ok) return;
    await mutate(() => api.del(`${V1}/users/${u.id}${u.projectCount ? '?deleteProjects=true' : ''}`), []);
    void refresh();
  };
  return (
    <section className="card panel stack">
      <h2>Users</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Everyone gets their own projects; nobody (admins included) can see anyone else’s. Admins add and remove accounts and see backups.
      </p>
      {data?.users.map((u) => (
        <div key={u.id} className="row nowrap">
          <span className="grow">
            <b>{u.username}</b>{u.isAdmin && <span className="small muted"> (admin)</span>}{' '}
            <span className="small muted">· {u.projectCount} project{u.projectCount === 1 ? '' : 's'} · since {new Date(u.createdAt).toLocaleDateString()}</span>
          </span>
          {u.id !== me?.user.id && <button className="btn btn-sm btn-danger" aria-label={`Delete user ${u.username}`} onClick={() => void remove(u)}>Delete</button>}
        </div>
      ))}
      <form className="row" onSubmit={async (e) => {
        e.preventDefault();
        if (await mutate(() => api.post(`${V1}/users`, { username, password, admin }), [], 'User added')) {
          setUsername(''); setPassword(''); setAdmin(false); void refresh();
        }
      }}>
        <input placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" style={{ flex: '1 1 140px' }} />
        <input type="password" placeholder="Password (8+ chars)" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" style={{ flex: '1 1 140px' }} />
        <label className="row nowrap small"><input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} /> Admin</label>
        <button className="btn" type="submit" disabled={!username.trim() || password.length < 8}>Add user</button>
      </form>
    </section>
  );
}

function BackupsCard() {
  const { data } = useQuery({ queryKey: ['backups'], queryFn: () => api.get<Backups>(`${V1}/backups`) });
  const qc = useQueryClient();
  const mutate = useMutate();
  const hours = data?.intervalHours ?? 4;
  return (
    <section className="card panel stack">
      <h2>Backups</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Every change is saved to the database immediately.{' '}
        {hours > 0 ? (
          <>A full backup snapshot is taken every {plural(hours, 'hour')} (skipped if nothing changed); </>
        ) : (
          <>Automatic snapshots are turned off (<code>PM_BACKUP_HOURS</code> is 0), so only Back up now makes one; </>
        )}
        the newest {data?.keep ?? 42} are kept in <code>{data?.directory}</code>. Backups made on request (Back up now, an
        agent’s <code>pm backup</code>) are named <code>pm-manual-…</code> and kept apart, the newest 10, so they never push the
        scheduled ones out.
      </p>
      <div>
        <button className="btn" onClick={async () => {
          await mutate(() => api.post(`${V1}/backups`), [], 'Backup created');
          void qc.invalidateQueries({ queryKey: ['backups'] });
        }}>Back up now</button>
      </div>
      {data?.backups.slice(0, 8).map((b) => (
        <div key={b.name} className="row nowrap small">
          <span className="grow key">{b.name}</span>
          <span className="muted">{formatBytes(b.size)} · {timeAgo(b.createdAt)}</span>
        </div>
      ))}
      {data && data.backups.length > 8 && <div className="small muted">…and {data.backups.length - 8} older</div>}
    </section>
  );
}
