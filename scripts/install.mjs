#!/usr/bin/env node
/**
 * Install AGY Aurora into Antigravity's standard plugins directory.
 *
 * Copies `plugin.json`, `assets/`, `lib/`, and `sidecars/` into
 *   <config dir>/config/plugins/agy-aurora/   (Windows)
 *   <config dir>/plugins/agy-aurora/          (macOS / Linux)
 *
 * The config dir is auto-detected between **AGY Lab** and a standard
 * **Antigravity** install (see `lib/paths.mjs`): whichever exists on disk wins,
 * `AGY_LAB_GEMINI_DIR` overrides both, and `--target=` overrides everything.
 *
 * It never touches any other plugin (notably never `agy-powertools`) and never
 * modifies Antigravity's own application files.
 */
import { cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { detectLayout, resolvePluginsDir } from '../lib/paths.mjs';
const PLUGIN_ID = 'agy-aurora';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COPY_ENTRIES = ['plugin.json', 'package.json', 'assets', 'lib', 'sidecars', 'README.md', 'README_EN.md', 'LICENSE'];

/**
 * Environment overrides left behind by an earlier deployment that made this
 * plugin a second window onto another plugin's data. A standalone install must
 * not carry them: they are stripped on every (re)install so `agy-aurora` runs
 * entirely on its own `plugin_data/agy-aurora/`.
 */
const LEGACY_ENV_KEYS = [
  'AGY_AURORA_DATA_DIR',
  'AGY_AURORA_PASSIVE_ROTATOR',
  'AGY_AURORA_MUTE_STUDIO_PREVIEW',
];

function parseArgs(argv) {
  const out = { force: false, target: '', dryRun: false, keepEnv: false };
  for (const arg of argv) {
    if (arg === '--force' || arg === '-f') out.force = true;
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--keep-env') out.keepEnv = true;
    else if (arg.startsWith('--target=')) out.target = arg.slice('--target='.length);
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

export function defaultPluginsDir(env = process.env) {
  return resolvePluginsDir({ env, exists: existsSync });
}

/** Which host layout this install is going into. */
export function defaultLayout(env = process.env) {
  return detectLayout({ env, exists: existsSync });
}

export async function install({ target = '', force = false, dryRun = false, keepEnv = false, env = process.env, root = ROOT } = {}) {
  const pluginsDir = target ? resolve(target) : defaultPluginsDir(env);
  const dest = join(pluginsDir, PLUGIN_ID);
  const layout = target ? 'custom' : defaultLayout(env);

  const existing = await stat(dest).then(() => true).catch(() => false);
  if (existing && !force) {
    const entries = await readdir(dest).catch(() => []);
    if (entries.length) {
      const error = new Error(
        `AGY Aurora is already installed at ${dest}\nRe-run with --force to overwrite it.`
      );
      error.code = 'EEXIST';
      throw error;
    }
  }

  if (dryRun) return { dest, pluginsDir, layout, copied: COPY_ENTRIES };

  // Re-installing must not silently drop a locally customised sidecar `env`
  // block. Snapshot it first, then drop only the legacy overrides that made this
  // plugin depend on another one's data directory.
  const previousEnv = await readFile(join(dest, 'sidecars', 'aurora', 'sidecar.json'), 'utf8')
    .then(raw => JSON.parse(raw)?.env)
    .then(value => (value && typeof value === 'object' && !Array.isArray(value) ? value : null))
    .catch(() => null);

  // Overwrite IN PLACE rather than deleting the tree: Antigravity may hold the
  // installed sidecar open, and a failed rmdir would leave a half-copied plugin.
  await mkdir(dest, { recursive: true });

  const copied = [];
  const skipped = [];
  for (const entry of COPY_ENTRIES) {
    const from = join(root, entry);
    const ok = await stat(from).then(s => s.isFile() || s.isDirectory()).catch(() => false);
    if (!ok) continue;
    try {
      await cp(from, join(dest, entry), { recursive: true, force: true });
      copied.push(entry);
    } catch (error) {
      if (error?.code !== 'EBUSY' && error?.code !== 'EPERM' && error?.code !== 'EACCES') throw error;
      skipped.push({ entry, code: error.code });
    }
  }

  // The shipped manifest is authoritative for everything but user-set env.
  const sidecarPath = join(dest, 'sidecars', 'aurora', 'sidecar.json');
  const manifest = JSON.parse(await readFile(sidecarPath, 'utf8'));
  const shippedEnv = manifest.env && typeof manifest.env === 'object' ? { ...manifest.env } : {};
  const merged = keepEnv ? { ...previousEnv, ...shippedEnv } : { ...shippedEnv, ...(previousEnv || {}) };
  const cleaned = {};
  let dropped = [];
  for (const [key, value] of Object.entries(merged)) {
    if (!keepEnv && LEGACY_ENV_KEYS.includes(key)) {
      dropped.push(key);
      continue;
    }
    cleaned[key] = value;
  }

  if (Object.keys(cleaned).length) manifest.env = cleaned;
  else delete manifest.env;
  await writeFile(sidecarPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    dest,
    pluginsDir,
    layout,
    copied,
    skipped,
    env: Object.keys(cleaned).length ? cleaned : null,
    droppedEnv: dropped,
  };
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      'Usage: node scripts/install.mjs [--force] [--dry-run] [--keep-env] [--target=<plugins dir>]\n'
    );
  } else {
    try {
      const result = await install({ target: args.target, force: args.force, dryRun: args.dryRun, keepEnv: args.keepEnv });
      if (args.dryRun) {
        process.stdout.write(`Would install AGY Aurora (${result.layout} layout) -> ${result.dest}\n`);
      } else {
        process.stdout.write(`AGY Aurora installed (${result.layout} layout) -> ${result.dest}\n`);
        process.stdout.write(`Copied: ${result.copied.join(', ')}\n`);
        if (result.droppedEnv?.length) {
          process.stdout.write(`Removed legacy env overrides: ${result.droppedEnv.join(', ')}\n`);
        }
        if (result.skipped?.length) {
          process.stdout.write(
            `Still in use (restart Antigravity to finish): ${result.skipped.map(s => `${s.entry} [${s.code}]`).join(', ')}\n`
          );
        }
        if (result.env) process.stdout.write(`Kept existing sidecar env: ${Object.keys(result.env).join(', ')}\n`);
        process.stdout.write('Restart Antigravity to load the plugin and its sidecar.\n');
      }
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}

export { ROOT, PLUGIN_ID, LEGACY_ENV_KEYS };
