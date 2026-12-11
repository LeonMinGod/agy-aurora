#!/usr/bin/env node
/**
 * Uninstall AGY Aurora from Antigravity's plugins directory.
 *
 * Removes ONLY `<config dir>/plugins/agy-aurora/`. User media is never touched:
 * wallpapers referenced by links stay exactly where they are, and already-liked
 * files are only ever read.
 *
 * `--purge-data` additionally removes this plugin's own data folder
 * (`plugin_data/agy-aurora`, holding `state.json` and any imported copies).
 */
import { rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { pluginDataDir, resolveConfigDir } from '../lib/paths.mjs';

const PLUGIN_ID = 'agy-aurora';

function parseArgs(argv) {
  const out = { purgeData: false, target: '', dryRun: false };
  for (const arg of argv) {
    if (arg === '--purge-data') out.purgeData = true;
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg.startsWith('--target=')) out.target = arg.slice('--target='.length);
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

export async function uninstall({ target = '', purgeData = false, dryRun = false, env = process.env } = {}) {
  const pluginsDir = target ? resolve(target) : join(resolveConfigDir({ env }), 'plugins');
  const pluginDir = join(pluginsDir, PLUGIN_ID);
  const dataDir = pluginDataDir({ env });

  const pluginExists = await stat(pluginDir).then(s => s.isDirectory()).catch(() => false);
  const dataExists = await stat(dataDir).then(s => s.isDirectory()).catch(() => false);

  if (!dryRun) {
    if (pluginExists) await rm(pluginDir, { recursive: true, force: true });
    if (purgeData && dataExists) await rm(dataDir, { recursive: true, force: true });
  }

  return { pluginDir, dataDir, pluginExists, dataExists, purgedData: purgeData && dataExists };
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      'Usage: node scripts/uninstall.mjs [--purge-data] [--dry-run] [--target=<plugins dir>]\n'
    );
  } else {
    const result = await uninstall({ target: args.target, purgeData: args.purgeData, dryRun: args.dryRun });
    const verb = args.dryRun ? 'Would remove' : 'Removed';
    process.stdout.write(
      result.pluginExists
        ? `${verb} ${result.pluginDir}\n`
        : `AGY Aurora is not installed at ${result.pluginDir}\n`
    );
    if (args.purgeData) {
      process.stdout.write(
        result.dataExists
          ? `${verb} plugin data ${result.dataDir}\n`
          : `No plugin data found at ${result.dataDir}\n`
      );
    }
    process.stdout.write('Your original media files were not touched.\n');
  }
}

export { PLUGIN_ID };
