// Cross-platform location of the AGY Aurora plugin data directory.
// Everything AGY Aurora writes lives under a single per-user folder; nothing
// else on the machine is read or modified.
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

const PLUGIN_ID = 'agy-aurora';

/** Pick the path flavour that matches the *target* platform, not the host. */
function pathFor(platform) {
  return platform === 'win32' ? win32 : posix;
}

/**
 * Resolve the base "AGY Lab / Antigravity" configuration directory.
 *
 * Precedence:
 *   1. `AGY_LAB_GEMINI_DIR`  (AGY Lab / Antigravity launcher override)
 *   2. `%APPDATA%\AGY Lab\gemini`                         (Windows)
 *   3. `~/Library/Application Support/Antigravity`        (macOS)
 *   4. `$XDG_CONFIG_HOME/antigravity` or `~/.config/...`  (Linux)
 */
export function resolveConfigDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (env.AGY_LAB_GEMINI_DIR) return env.AGY_LAB_GEMINI_DIR;
  const p = pathFor(platform);
  if (platform === 'win32') {
    const appData = env.APPDATA || p.join(home, 'AppData', 'Roaming');
    return p.join(appData, 'AGY Lab', 'gemini');
  }
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'Antigravity');
  return p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'antigravity');
}

/**
 * Resolve the directory holding this plugin's persistent data.
 *
 * Precedence:
 *   1. `AGY_AURORA_DATA_DIR`                             (explicit override; used by tests)
 *   2. `<config dir>/agy-lab/plugin_data/agy-aurora`     (Windows layout)
 *   3. `<config dir>/plugin_data/agy-aurora`             (macOS / Linux layout)
 */
export function pluginDataDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (env.AGY_AURORA_DATA_DIR) return env.AGY_AURORA_DATA_DIR;
  const p = pathFor(platform);
  const configDir = resolveConfigDir({ platform, env, home });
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
export function resolvePluginsDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (env.AGY_AURORA_PLUGINS_DIR) return env.AGY_AURORA_PLUGINS_DIR;
  const p = pathFor(platform);
  const configDir = resolveConfigDir({ platform, env, home });
  return platform === 'win32' ? p.join(configDir, 'config', 'plugins') : p.join(configDir, 'plugins');
}

export { PLUGIN_ID };
