#!/usr/bin/env node
/**
 * Install AGY Aurora into Antigravity's standard plugins directory.
 *
 * Copies `plugin.json`, `assets/`, `lib/`, and `sidecars/` into
 *   <config dir>/plugins/agy-aurora/
 *
 * It never touches any other plugin (notably never `agy-powertools`) and never
 * modifies Antigravity's own application files.
 */
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigDir } from '../lib/paths.mjs';

const PLUGIN_ID = 'agy-aurora';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COPY_ENTRIES = ['plugin.json', 'assets', 'lib', 'sidecars', 'README.md', 'README_EN.md', 'LICENSE'];

function parseArgs(argv) {
  const out = { force: false, target: '', dryRun: false };
  for (const arg of argv) {
    if (arg === '--force' || arg === '-f') out.force = true;
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg.startsWith('--target=')) out.target = arg.slice('--target='.length);
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

export function defaultPluginsDir(env = process.env) {
  return join(resolveConfigDir({ env }), 'plugins');
}

export async function install({ target = '', force = false, dryRun = false, env = process.env, root = ROOT } = {}) {
  const pluginsDir = target ? resolve(target) : defaultPluginsDir(env);
  const dest = join(pluginsDir, PLUGIN_ID);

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

  if (dryRun) return { dest, pluginsDir, copied: COPY_ENTRIES };

  if (existing && force) await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });

  const copied = [];
  for (const entry of COPY_ENTRIES) {
    const from = join(root, entry);
    const ok = await stat(from).then(s => s.isFile() || s.isDirectory()).catch(() => false);
    if (!ok) continue;
    await cp(from, join(dest, entry), { recursive: true, force: true });
    copied.push(entry);
  }

  return { dest, pluginsDir, copied };
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      'Usage: node scripts/install.mjs [--force] [--dry-run] [--target=<plugins dir>]\n'
    );
  } else {
    try {
      const result = await install({ target: args.target, force: args.force, dryRun: args.dryRun });
      if (args.dryRun) {
        process.stdout.write(`Would install AGY Aurora -> ${result.dest}\n`);
      } else {
        process.stdout.write(`AGY Aurora installed -> ${result.dest}\n`);
        process.stdout.write(`Copied: ${result.copied.join(', ')}\n`);
        process.stdout.write('Restart Antigravity to load the plugin and its sidecar.\n');
      }
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}

export { ROOT, PLUGIN_ID };
