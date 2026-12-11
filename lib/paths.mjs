// Cross-platform location of the AGY Aurora plugin data directory.
// Everything AGY Aurora writes lives under a single per-user folder; nothing
// else on the machine is written to.
//
// Two hosts are supported, and both are detected without the user configuring
// anything:
//
//   * **AGY Lab**       — `%APPDATA%\AGY Lab\gemini` (Electron user data lives in
//                        the sibling `%APPDATA%\AGY Lab\Session Data` folder).
//   * **Antigravity**   — the standard upstream install (`~/.gemini/antigravity`,
//                        `%APPDATA%\Antigravity`, `~/Library/Application Support/
//                        Antigravity`, `$XDG_CONFIG_HOME/antigravity`).
//
// Precedence is: explicit env override → the host that actually exists on disk →
// the AGY Lab layout → the upstream layout.
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

const PLUGIN_ID = 'agy-aurora';

/** Pick the path flavour that matches the *target* platform, not the host. */
function pathFor(platform) {
  return platform === 'win32' ? win32 : posix;
}

function existsSyncSafe(exists, candidate) {
  if (typeof exists !== 'function' || !candidate) return false;
  try {
    return exists(candidate) === true;
  } catch {
    return false;
  }
}

/**
 * Every candidate "<config dir>" this host may use, labelled with the layout it
 * belongs to. Order matters: earlier candidates win when several exist.
 *
 * @returns {Array<{ layout: 'agy-lab' | 'antigravity', dir: string }>}
 */
export function configDirCandidates({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  const p = pathFor(platform);
  const appData = env.APPDATA || p.join(home, 'AppData', 'Roaming');
  const xdg = env.XDG_CONFIG_HOME || p.join(home, '.config');

  // AGY Lab ships for Windows and macOS; on Linux the upstream layout is the one
  // that actually exists, so it is probed first there.
  const lab = platform === 'win32'
    ? p.join(appData, 'AGY Lab', 'gemini')
    : platform === 'darwin'
      ? p.join(home, 'Library', 'Application Support', 'AGY Lab', 'gemini')
      : p.join(xdg, 'agy-lab', 'gemini');

  const upstream = platform === 'win32'
    ? [p.join(appData, 'Antigravity'), p.join(home, '.gemini', 'antigravity')]
    : platform === 'darwin'
      ? [p.join(home, 'Library', 'Application Support', 'Antigravity'), p.join(home, '.gemini', 'antigravity')]
      : [p.join(xdg, 'antigravity'), p.join(home, '.gemini', 'antigravity')];

  const out = platform === 'linux'
    ? [...upstream.map(dir => ({ layout: 'antigravity', dir })), { layout: 'agy-lab', dir: lab }]
    : [{ layout: 'agy-lab', dir: lab }, ...upstream.map(dir => ({ layout: 'antigravity', dir }))];

  // De-duplicate while preserving order.
  const seen = new Set();
  return out.filter(entry => {
    const key = platform === 'win32' ? entry.dir.toLowerCase() : entry.dir;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Resolve the base "AGY Lab / Antigravity" configuration directory.
 *
 * Precedence:
 *   1. `AGY_LAB_GEMINI_DIR`                       (AGY Lab / Antigravity launcher override)
 *   2. the first candidate that exists on disk    (dual auto-detection)
 *   3. `%APPDATA%\AGY Lab\gemini`                 (Windows, AGY Lab)
 *   4. `~/Library/Application Support/Antigravity` (macOS, upstream)
 *   5. `$XDG_CONFIG_HOME/antigravity`             (Linux, upstream)
 *
 * Pass `exists` (a `(path) => boolean`) to take part in detection; without it the
 * AGY Lab default is returned, which is what a fresh AGY Lab install wants.
 */
export function resolveConfigDir({ platform = process.platform, env = process.env, home = homedir(), exists } = {}) {
  if (env.AGY_LAB_GEMINI_DIR) return env.AGY_LAB_GEMINI_DIR;
  const candidates = configDirCandidates({ platform, env, home });
  for (const candidate of candidates) {
    if (existsSyncSafe(exists, candidate.dir)) return candidate.dir;
  }
  return candidates[0].dir;
}

/**
 * Which host layout a resolved config dir belongs to. Useful for logging and for
 * deciding whether the Electron user-data folder is `<...>/Session Data`.
 */
export function detectLayout({ platform = process.platform, env = process.env, home = homedir(), exists } = {}) {
  if (env.AGY_LAB_GEMINI_DIR) return 'agy-lab';
  const candidates = configDirCandidates({ platform, env, home });
  for (const candidate of candidates) {
    if (existsSyncSafe(exists, candidate.dir)) return candidate.layout;
  }
  return candidates[0].layout;
}

/**
 * Resolve the directory holding this plugin's persistent data.
 *
 * Precedence:
 *   1. `AGY_AURORA_DATA_DIR`                             (explicit override; used by tests)
 *   2. `<config dir>/agy-lab/plugin_data/agy-aurora`     (Windows layout)
 *   3. `<config dir>/plugin_data/agy-aurora`             (macOS / Linux layout)
 */
export function pluginDataDir({ platform = process.platform, env = process.env, home = homedir(), exists } = {}) {
  if (env.AGY_AURORA_DATA_DIR) return env.AGY_AURORA_DATA_DIR;
  const p = pathFor(platform);
  const configDir = resolveConfigDir({ platform, env, home, exists });
  const base = platform === 'win32' ? p.join(configDir, 'agy-lab') : configDir;
  return p.join(base, 'plugin_data', PLUGIN_ID);
}

/**
 * Resolve the directory Antigravity loads user plugins from.
 *
 * Precedence:
 *   1. `AGY_AURORA_PLUGINS_DIR`                       (explicit override; used by tests)
 *   2. `<config dir>/config/plugins`                  (Windows / AGY Lab layout)
 *   3. `<config dir>/plugins`                         (macOS / Linux layout)
 */
export function resolvePluginsDir({ platform = process.platform, env = process.env, home = homedir(), exists } = {}) {
  if (env.AGY_AURORA_PLUGINS_DIR) return env.AGY_AURORA_PLUGINS_DIR;
  const p = pathFor(platform);
  const configDir = resolveConfigDir({ platform, env, home, exists });
  return platform === 'win32' ? p.join(configDir, 'config', 'plugins') : p.join(configDir, 'plugins');
}

/**
 * The Electron *user data* directory — the folder that holds `Session Data` and
 * therefore `DevToolsActivePort`.
 *
 * AGY Lab keeps it beside its config dir (`%APPDATA%\AGY Lab\Session Data`);
 * upstream Antigravity keeps it at the config root itself.
 */
export function resolveUserDataDir({ platform = process.platform, env = process.env, home = homedir(), exists } = {}) {
  if (env.ANTIGRAVITY_USER_DATA_DIR) return env.ANTIGRAVITY_USER_DATA_DIR;
  const p = pathFor(platform);
  const configDir = resolveConfigDir({ platform, env, home, exists });
  if (platform === 'win32') return p.join(p.dirname(configDir), 'Session Data');
  return p.join(configDir, 'Session Data');
}

/**
 * The standard candidate `DevToolsActivePort` files, in probing order.
 *
 * Nothing is read here — the file is optional and the caller decides. Candidates
 * are only ever *loopback debugging* handshake files the host itself wrote; AGY
 * Aurora never starts a debugger and never changes launch flags.
 *
 * Honoured env overrides:
 *   * `AGY_AURORA_PORT_FILE` — an explicit `DevToolsActivePort` path
 *   * `AGY_AURORA_CDP_PORT`  — a bare port (no file needed)
 *
 * @returns {Array<{ layout: string, path: string, port?: number }>} `path` is ''
 *   for a bare-port entry.
 */
export function resolveDevToolsPortFiles({ platform = process.platform, env = process.env, home = homedir(), exists } = {}) {
  const p = pathFor(platform);
  const out = [];

  const portFileOverride = typeof env.AGY_AURORA_PORT_FILE === 'string' ? env.AGY_AURORA_PORT_FILE.trim() : '';
  const portOverride = typeof env.AGY_AURORA_CDP_PORT === 'string' ? env.AGY_AURORA_CDP_PORT.trim() : '';
  const validPort = raw => {
    if (!/^\d{1,5}$/.test(raw)) return 0;
    const port = Number(raw);
    return port >= 1 && port <= 65535 ? port : 0;
  };

  if (portFileOverride) out.push({ layout: 'override', path: portFileOverride });
  if (validPort(portOverride)) out.push({ layout: 'override', path: '', port: validPort(portOverride) });

  const configDir = resolveConfigDir({ platform, env, home, exists });
  const userDataCandidates = [];

  // AGY Lab: <config>/../Session Data/DevToolsActivePort
  userDataCandidates.push({ layout: 'agy-lab', dir: p.join(p.dirname(configDir), 'Session Data') });

  if (platform === 'win32') {
    const appData = env.APPDATA || p.join(home, 'AppData', 'Roaming');
    userDataCandidates.push({ layout: 'agy-lab', dir: p.join(appData, 'AGY Lab', 'Session Data') });
    userDataCandidates.push({ layout: 'antigravity', dir: p.join(appData, 'Antigravity') });
  } else if (platform === 'darwin') {
    userDataCandidates.push({ layout: 'agy-lab', dir: p.join(home, 'Library', 'Application Support', 'AGY Lab', 'Session Data') });
    userDataCandidates.push({ layout: 'antigravity', dir: p.join(home, 'Library', 'Application Support', 'Antigravity') });
  } else {
    userDataCandidates.push({ layout: 'antigravity', dir: p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'antigravity') });
  }

  const seen = new Set();
  for (const candidate of userDataCandidates) {
    const file = p.join(candidate.dir, 'DevToolsActivePort');
    const key = platform === 'win32' ? file.toLowerCase() : file;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ layout: candidate.layout, path: file });
  }

  return out;
}

/**
 * Parse a `DevToolsActivePort` file body: line 1 is the listening port, line 2 is
 * the browser-level WebSocket path (`/devtools/browser/<id>`).
 *
 * @returns {{ port: number, browserPath: string } | null}
 */
export function parseDevToolsActivePort(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const lines = raw.split(/\r?\n/).map(line => line.trim());
  const port = /^\d{1,5}$/.test(lines[0] || '') ? Number(lines[0]) : 0;
  if (!(port >= 1 && port <= 65535)) return null;
  const browserPath = /^\/devtools\/browser\/[A-Za-z0-9._-]{1,128}$/.test(lines[1] || '') ? lines[1] : '';
  return { port, browserPath };
}

export { PLUGIN_ID };
