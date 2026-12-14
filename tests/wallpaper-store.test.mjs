// AGY Aurora — wallpaper store tests.
// Covers zero-copy local links, playlist queue + saved playlists, auto-rotate,
// web bookmarks/history, hotkey normalisation, and safe removal that never
// deletes a user's source media file.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, stat, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWallpaperStore, createWallpaperAutoRotator, DEFAULT_HOTKEYS, normalizeHotkey } from '../lib/wallpaper-store.mjs';

// --- fixtures -------------------------------------------------------------

// 1x1 transparent PNG.
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

// Minimal ISO-BMFF/MP4 header: enough for magic-byte detection, not playable.
const MP4_BYTES = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]), // box size
  Buffer.from('ftyp', 'ascii'),
  Buffer.from('isom', 'ascii'),
  Buffer.from([0x00, 0x00, 0x02, 0x00]),
  Buffer.from('isomiso2', 'ascii'),
  Buffer.alloc(64, 0),
]);

let tmpRoot;
let mediaDir;
let store;

async function makeStore(extra = {}) {
  return createWallpaperStore(join(tmpRoot, 'data'), { generatePosters: false, ...extra });
}

beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'agy-aurora-store-'));
  mediaDir = join(tmpRoot, 'media');
  await rm(mediaDir, { recursive: true, force: true });
  const { mkdir } = await import('node:fs/promises');
  await mkdir(mediaDir, { recursive: true });
  store = await makeStore();
});

afterEach(async () => {
  await rm(tmpRoot, { recursive: true, force: true });
});

// --- hotkeys --------------------------------------------------------------

describe('hotkeys', () => {
  test('exposes exactly 12 default hotkey actions', () => {
    assert.equal(Object.keys(DEFAULT_HOTKEYS).length, 12);
    assert.deepEqual(Object.keys(DEFAULT_HOTKEYS).sort(), [
      'nextWallpaper',
      'prevWallpaper',
      'seekBackward',
      'seekForward',
      'toggleHud',
      'toggleMode',
      'toggleMute',
      'togglePanel',
      'togglePause',
      'togglePeek',
      'toggleStop',
      'toggleWebInteract',
    ]);
  });

  test('normalises modifier aliases and key casing into a canonical chord', () => {
    assert.equal(normalizeHotkey('control+alt+p'), 'Ctrl+Alt+P');
    assert.equal(normalizeHotkey('alt+0'), 'Alt+0');
    assert.equal(normalizeHotkey('  CTRL + shift + f5 '), 'Ctrl+Shift+F5');
    assert.equal(normalizeHotkey('ctrl+alt+ArrowRight'), 'Ctrl+Alt+ArrowRight');
  });

  test('treats empty input as unbound and rejects malformed chords', () => {
    assert.equal(normalizeHotkey(''), '');
    assert.equal(normalizeHotkey(null), '');
    assert.equal(normalizeHotkey('   '), '');
    assert.equal(normalizeHotkey('P'), null, 'a bare key needs at least one modifier');
    assert.equal(normalizeHotkey('Ctrl+Ctrl+P'), null, 'duplicate modifiers are invalid');
    assert.equal(normalizeHotkey('Ctrl+P+Q'), null, 'two main keys are invalid');
    assert.equal(normalizeHotkey('Ctrl++P'), null, 'empty segments are invalid');
    assert.equal(normalizeHotkey(42), null);
  });

  test('rejects a hotkey already bound to another action', async () => {
    await assert.rejects(
      () => store.updateConfig({ hotkeys: { toggleMute: 'alt+0' } }),
      err => err.statusCode === 400 && /Alt\+0/.test(err.message) && /togglePause/.test(err.message)
    );
    assert.equal((await store.getState()).hotkeys.toggleMute, DEFAULT_HOTKEYS.toggleMute, 'state is unchanged');
  });

  test('accepts a swap that ends conflict-free and allows unbinding', async () => {
    await store.updateConfig({ hotkeys: { togglePause: 'Alt+1', toggleMute: 'Alt+0' } });
    await store.updateConfig({ hotkeys: { toggleStop: '' } });
    const { hotkeys } = await store.getState();
    assert.equal(hotkeys.togglePause, 'Alt+1');
    assert.equal(hotkeys.toggleMute, 'Alt+0');
    assert.equal(hotkeys.toggleStop, '');
  });
});

// --- zero-copy linking ----------------------------------------------------

describe('zero-copy local links', () => {
  test('links a local image without copying a single byte into the data dir', async () => {
    const src = join(mediaDir, 'poster.png');
    await writeFile(src, PNG_BYTES);

    const result = await store.linkLocalFiles([src], { activate: true });
    assert.equal(result.imported.length, 1);
    const item = result.imported[0];

    assert.equal(item.kind, 'link');
    assert.equal(item.mediaType, 'image');
    assert.equal(item.mimeType, 'image/png');
    assert.equal(item.sourcePath, src);
    assert.equal(item.byteSize, PNG_BYTES.length);

    // The source file is untouched and unchanged.
    const st = await stat(src);
    assert.equal(st.size, PNG_BYTES.length);
    assert.deepEqual(await readFile(src), PNG_BYTES);
  });

  test('linking preserves unlimited-size media by never reading the full file', async () => {
    // 24 MiB of MP4-headed bytes: larger than nothing the store copies.
    const big = join(mediaDir, 'huge.mp4');
    await writeFile(big, Buffer.concat([MP4_BYTES, Buffer.alloc(24 * 1024 * 1024, 0x11)]));

    const { imported } = await store.linkLocalFiles([big], { activate: true });
    assert.equal(imported.length, 1);
    assert.equal(imported[0].kind, 'link');
    assert.ok(imported[0].byteSize > 20 * 1024 * 1024);

    // Nothing was copied into the managed store: stats.managedBytes stays 0.
    const state = await store.getState();
    assert.equal(state.stats.managedBytes, 0);
    assert.equal(state.stats.linkedBytes, imported[0].byteSize);
  });

  test('linking the same path twice is idempotent', async () => {
    const src = join(mediaDir, 'same.png');
    await writeFile(src, PNG_BYTES);

    await store.linkLocalFiles([src], { activate: true });
    const second = await store.linkLocalFiles([src], { activate: true });

    const state = await store.getState();
    assert.equal(state.items.length, 1);
    assert.equal(second.imported[0].id, state.items[0].id);
  });

  test('rejects unsupported and missing files instead of importing them', async () => {
    const txt = join(mediaDir, 'notes.txt');
    await writeFile(txt, 'not a wallpaper');
    const result = await store.linkLocalFiles([txt], { activate: true });

    assert.equal(result.imported.length, 0);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0].error, /[Uu]nsupported/);

    const missing = await store.linkLocalFiles([join(mediaDir, 'nope.png')], { activate: true });
    assert.equal(missing.imported.length, 0);
    assert.equal(missing.errors.length, 1);
    assert.match(missing.errors[0].error, /不存在|missing|moved/i);
  });

  test('marks a linked item missing once its source file disappears', async () => {
    const src = join(mediaDir, 'gone.png');
    await writeFile(src, PNG_BYTES);
    const { imported } = await store.linkLocalFiles([src], { activate: true });
    assert.equal((await store.getState()).items[0].missing, false);

    await rm(src);
    const state = await store.getState();
    assert.equal(state.items[0].missing, true);
    assert.equal(state.items[0].id, imported[0].id);
  });
});

// --- selection / stepper --------------------------------------------------

describe('selection and stepping', () => {
  test('first link activates, later links can activate or queue silently', async () => {
    const a = join(mediaDir, 'a.png');
    const b = join(mediaDir, 'b.png');
    await writeFile(a, PNG_BYTES);
    await writeFile(b, PNG_BYTES);

    const first = await store.linkLocalFiles([a], { activate: true });
    let state = await store.getState();
    assert.equal(state.activeId, first.imported[0].id);

    await store.linkLocalFiles([b], { activate: false });
    state = await store.getState();
    assert.equal(state.items.length, 2);
    assert.equal(state.activeId, first.imported[0].id);
  });

  test('step advances and swaps back to the previous item', async () => {
    const ids = [];
    for (const [i, name] of ['one.png', 'two.png', 'three.png'].entries()) {
      const p = join(mediaDir, name);
      await writeFile(p, PNG_BYTES);
      const { imported } = await store.linkLocalFiles([p], { activate: i === 0 });
      ids.push(imported[0].id);
    }

    await store.step('next');
    let state = await store.getState();
    const afterNext = state.activeId;
    assert.notEqual(afterNext, ids[0]);

    await store.swapPrevious();
    state = await store.getState();
    assert.equal(state.activeId, ids[0]);
  });

  test('select rejects unknown ids and honours slot assignment', async () => {
    const p = join(mediaDir, 'slot.png');
    await writeFile(p, PNG_BYTES);
    const { imported } = await store.linkLocalFiles([p], { activate: true });

    const state = await store.select(imported[0].id, { slot: 2 });
    assert.equal(state.triptychSlots[2], imported[0].id);

    await assert.rejects(() => store.select('wp_0000000000000000'), /./);
  });

  test('layoutMode accepts diptych-sync and migrates retired triptych-multi to auto', async () => {
    const dual = await store.updateConfig({ layoutMode: 'diptych-sync' });
    assert.equal(dual.layoutMode, 'diptych-sync');

    const migratedPatch = await store.updateConfig({ layoutMode: 'triptych-multi' });
    assert.equal(migratedPatch.layoutMode, 'auto');

    // Simulate an older library.json on disk still containing "triptych-multi".
    const indexPath = join(tmpRoot, 'data', 'wallpapers', 'library.json');
    const raw = JSON.parse(await readFile(indexPath, 'utf8'));
    raw.layoutMode = 'triptych-multi';
    await writeFile(indexPath, JSON.stringify(raw, null, 2));

    const reloaded = await makeStore();
    assert.equal((await reloaded.getState()).layoutMode, 'auto');
  });
});

// --- playlists ------------------------------------------------------------

describe('playlists', () => {
  async function seed(count = 4) {
    const ids = [];
    for (let i = 0; i < count; i++) {
      const p = join(mediaDir, `pl-${i}.png`);
      await writeFile(p, PNG_BYTES);
      const { imported } = await store.linkLocalFiles([p], { activate: i === 0 });
      ids.push(imported[0].id);
    }
    return ids;
  }

  test('builds an in-memory playlist queue and reorders it', async () => {
    const ids = await seed(3);

    let state = await store.playlist({ action: 'reorder', orderedIds: [ids[2], ids[0], ids[1]] });
    assert.deepEqual(state.activePlaylistIds, [ids[2], ids[0], ids[1]]);

    state = await store.playlist({ action: 'moveItem', itemId: ids[1], direction: 'left' });
    assert.deepEqual(state.activePlaylistIds, [ids[2], ids[1], ids[0]]);

    state = await store.playlist({ action: 'toggleItem', itemId: ids[2] });
    assert.deepEqual(state.activePlaylistIds, [ids[1], ids[0]]);
  });

  test('newly linked media and newly queued items land at the front', async () => {
    const ids = await seed(3);
    let state = await store.getState();
    assert.deepEqual(state.items.map(i => i.id), [ids[2], ids[1], ids[0]], 'the newest link is first in the library');

    state = await store.playlist({ action: 'toggleItem', itemId: ids[0] });
    state = await store.playlist({ action: 'addItem', itemId: ids[1] });
    assert.deepEqual(state.activePlaylistIds, [ids[1], ids[0]], 'addItem prepends');
    state = await store.playlist({ action: 'toggleItem', itemId: ids[2] });
    assert.deepEqual(state.activePlaylistIds, [ids[2], ids[1], ids[0]], 'toggleItem prepends too');
  });

  test('prev/next walk the playlist when there is one, the library otherwise', async () => {
    const ids = await seed(4);
    // library order is newest-first: ids[3], ids[2], ids[1], ids[0]
    await store.select(ids[3]);
    let state = await store.step('next');
    assert.equal(state.activeId, ids[2], 'no playlist: library order');

    await store.playlist({ action: 'reorder', orderedIds: [ids[0], ids[3]] });
    state = await store.step('next');
    assert.equal(state.activeId, ids[0], 'active is outside the list: next starts the list');
    state = await store.step('next');
    assert.equal(state.activeId, ids[3]);
    state = await store.step('next');
    assert.equal(state.activeId, ids[0], 'wraps inside the list, never into the rest of the library');
    state = await store.step('prev');
    assert.equal(state.activeId, ids[3]);
  });

  test('shuffle order: next draws at random from the list, prev returns to what played before', async () => {
    const ids = await seed(6);
    await store.playlist({ action: 'reorder', orderedIds: ids });
    await store.select(ids[0]);
    await store.updateConfig({ autoRotateOrder: 'random' });

    let state = await store.getState();
    let jumped = 0;
    const seen = new Set();
    for (let i = 0; i < 40; i++) {
      const before = state.activeId;
      state = await store.step('next');
      assert.notEqual(state.activeId, before, 'shuffle never repeats the item on screen');
      assert.ok(ids.includes(state.activeId), 'shuffle stays inside the list');
      if (state.activeId !== ids[(ids.indexOf(before) + 1) % ids.length]) jumped++;
      seen.add(state.activeId);
    }
    assert.ok(jumped > 0, 'next is not the sequential successor every time');
    assert.ok(seen.size > 2, 'shuffle visits more than a neighbour pair');

    const shown = state.activeId;
    state = await store.step('next');
    state = await store.step('prev');
    assert.equal(state.activeId, shown, 'prev goes back to the previously shown item');
  });

  test('shuffle order: prev keeps walking back through what played, next replays forward', async () => {
    const ids = await seed(8);
    await store.playlist({ action: 'reorder', orderedIds: ids });
    await store.updateConfig({ autoRotateOrder: 'random' });
    // A fixed play order (shuffle picks land in history the same way, but may repeat).
    const played = [ids[5], ids[2], ids[7], ids[0], ids[3]];
    for (const id of played) await store.select(id);

    let state;
    for (let back = played.length - 2; back >= 0; back--) {
      state = await store.step('prev');
      assert.equal(state.activeId, played[back], `prev #${played.length - 1 - back} goes one further back`);
    }
    for (let fwd = 1; fwd < played.length; fwd++) {
      state = await store.step('next');
      assert.equal(state.activeId, played[fwd], `next replays forward to step ${fwd}`);
    }
    state = await store.step('next');
    assert.notEqual(state.activeId, played.at(-1), 'past the newest item next draws at random again');
    assert.ok(ids.includes(state.activeId));
    state = await store.step('prev');
    assert.equal(state.activeId, played.at(-1), 'and prev comes straight back');
  });

  test('shuffle order also drives timed rotation', async () => {
    const ids = await seed(6);
    await store.playlist({ action: 'reorder', orderedIds: ids });
    await store.select(ids[0]);
    await store.updateConfig({ enabled: true, autoRotateEnabled: true, autoRotateScope: 'playlist', autoRotateOrder: 'random' });
    let jumped = 0;
    let state = await store.getState();
    for (let i = 0; i < 40; i++) {
      const before = state.activeId;
      ({ state } = await store.rotateOnce({ force: true }));
      assert.notEqual(state.activeId, before);
      if (state.activeId !== ids[(ids.indexOf(before) + 1) % ids.length]) jumped++;
    }
    assert.ok(jumped > 0, 'timed rotation shuffles too');
  });

  test('saves the current queue as a new named playlist and reloads it', async () => {
    const ids = await seed(3);

    let state = await store.playlist({ action: 'reorder', orderedIds: [ids[0], ids[1]] });
    state = await store.playlist({ action: 'save', name: '我的最爱' });

    assert.equal(state.playlists.length, 1);
    const saved = state.playlists[0];
    assert.equal(saved.name, '我的最爱');
    assert.deepEqual(saved.itemIds, [ids[0], ids[1]]);

    // Point the live queue somewhere else, then load the saved playlist back.
    await store.playlist({ action: 'reorder', orderedIds: [ids[2]] });
    state = await store.playlist({ action: 'load', playlistId: saved.id, activate: false });
    assert.deepEqual(state.activePlaylistIds, [ids[0], ids[1]]);
    assert.equal(state.activePlaylistId, saved.id);
  });

  test('saving under an existing playlist id updates it in place', async () => {
    const ids = await seed(4);
    let state = await store.playlist({ action: 'reorder', orderedIds: [ids[0]] });
    state = await store.playlist({ action: 'save', name: 'List A' });
    const saved = state.playlists[0];

    await store.playlist({ action: 'reorder', orderedIds: [ids[1], ids[2], ids[3]] });
    state = await store.playlist({ action: 'save', name: 'List A', playlistId: saved.id });

    assert.equal(state.playlists.length, 1);
    assert.deepEqual(state.playlists[0].itemIds, [ids[1], ids[2], ids[3]]);
  });

  test('toggles favourites, renames and deletes a saved playlist', async () => {
    const ids = await seed(2);
    await store.playlist({ action: 'reorder', orderedIds: ids });
    let state = await store.playlist({ action: 'save', name: 'Fav' });
    const id = state.playlists[0].id;

    state = await store.playlist({ action: 'toggleFavorite', playlistId: id });
    assert.equal(state.playlists[0].favorite, true);

    state = await store.playlist({ action: 'renameSaved', playlistId: id, name: 'Renamed' });
    assert.equal(state.playlists[0].name, 'Renamed');

    state = await store.playlist({ action: 'deleteSaved', playlistId: id });
    assert.equal(state.playlists.length, 0);
  });

  test('removing an item prunes it from every saved playlist', async () => {
    const ids = await seed(3);
    await store.playlist({ action: 'reorder', orderedIds: ids });
    await store.playlist({ action: 'save', name: 'Prune' });

    const state = await store.removeItem(ids[1]);
    assert.equal(state.items.length, 2);
    assert.deepEqual(state.playlists[0].itemIds, [ids[0], ids[2]]);
  });
});

// --- auto-rotate ----------------------------------------------------------

describe('auto-rotate', () => {
  test('rotates on the configured interval and reports the next rotation time', async () => {
    const ids = [];
    for (const name of ['r1.png', 'r2.png', 'r3.png']) {
      const p = join(mediaDir, name);
      await writeFile(p, PNG_BYTES);
      const { imported } = await store.linkLocalFiles([p], { activate: false });
      ids.push(imported[0].id);
    }
    await store.select(ids[0]);

    let now = 1_000_000;
    const timers = new Map();
    let seq = 0;
    const clock = {
      now: () => now,
      setTimeout: (fn, ms) => {
        const id = ++seq;
        timers.set(id, { fn, at: now + ms });
        return id;
      },
      clearTimeout: id => timers.delete(id),
    };

    const rotations = [];
    const rotator = createWallpaperAutoRotator(store, {
      clock,
      onRotate: state => rotations.push(state?.activeId),
    });

    await rotator.sync(await store.updateConfig({ enabled: true, autoRotateEnabled: true, autoRotateIntervalSec: 60 }));
    assert.equal(timers.size, 1, 'a rotation timer is armed');

    const before = (await store.getState()).activeId;
    const nextAt = rotator.getNextRotateAt();
    assert.equal(nextAt, 1_000_000 + 60_000);

    // Fire the scheduled tick.
    now = nextAt;
    const [pending] = [...timers.values()];
    timers.clear();
    await pending.fn();
    await new Promise(resolve => setImmediate(resolve));

    const after = (await store.getState()).activeId;
    assert.notEqual(after, before, 'the active wallpaper advanced');
    assert.ok(rotations.length >= 1, 'onRotate reported the change');

    rotator.dispose();
    assert.equal(rotator.getNextRotateAt(), 0);
    assert.equal(timers.size, 0, 'dispose cleared the timer');
  });

  test('does not schedule when only one item exists or rotation is disabled', async () => {
    const p = join(mediaDir, 'solo.png');
    await writeFile(p, PNG_BYTES);
    await store.linkLocalFiles([p], { activate: true });

    let armed = 0;
    const clock = {
      now: () => 0,
      setTimeout: () => { armed++; return 1; },
      clearTimeout: () => {},
    };
    const rotator = createWallpaperAutoRotator(store, { clock });

    await rotator.sync(await store.updateConfig({ enabled: true, autoRotateEnabled: true }));
    assert.equal(armed, 0, 'a single item never auto-rotates');

    rotator.dispose();
  });

  test('isEnabled=false suppresses scheduling entirely', async () => {
    const ids = [];
    for (const name of ['e1.png', 'e2.png']) {
      const p = join(mediaDir, name);
      await writeFile(p, PNG_BYTES);
      const { imported } = await store.linkLocalFiles([p], { activate: false });
      ids.push(imported[0].id);
    }
    await store.select(ids[0]);
    await store.updateConfig({ enabled: true, autoRotateEnabled: true });

    let armed = 0;
    const rotator = createWallpaperAutoRotator(store, {
      clock: { now: () => 0, setTimeout: () => { armed++; return 1; }, clearTimeout: () => {} },
      isEnabled: () => false,
    });

    assert.equal(await rotator.sync(await store.getState()), 0);
    assert.equal(armed, 0);
    rotator.dispose();
  });
});

// --- web mode -------------------------------------------------------------

describe('web backdrop mode', () => {
  test('navigating records history and switches the backdrop mode', async () => {
    const state = await store.web({ action: 'navigate', url: 'https://www.bilibili.com/video/BV1xx411c7mD' });

    assert.equal(state.backdropMode, 'web');
    assert.equal(state.webUrl, 'https://www.bilibili.com/video/BV1xx411c7mD');
    assert.equal(state.webHistory.length, 1);
    assert.equal(state.webHistory[0].url, 'https://www.bilibili.com/video/BV1xx411c7mD');
  });

  test('history is de-duplicated, most-recent-first, and capped', async () => {
    for (let i = 0; i < 40; i++) {
      await store.web({ action: 'navigate', url: `https://example.com/page-${i}` });
    }
    await store.web({ action: 'navigate', url: 'https://example.com/page-5' });

    const state = await store.getState();
    assert.ok(state.webHistory.length <= 30, 'history is capped at 30 entries');
    assert.equal(state.webHistory[0].url, 'https://example.com/page-5');
    assert.equal(
      state.webHistory.filter(h => h.url === 'https://example.com/page-5').length,
      1,
      'no duplicate history rows'
    );
  });

  test('bookmarks can be saved, renamed, favourited and deleted', async () => {
    let state = await store.web({ action: 'saveBookmark', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Clip' });
    assert.equal(state.webBookmarks.length, 1);
    const id = state.webBookmarks[0].id;
    assert.equal(state.webBookmarks[0].title, 'Clip');

    state = await store.web({ action: 'renameBookmark', bookmarkId: id, title: 'Renamed' });
    assert.equal(state.webBookmarks[0].title, 'Renamed');

    state = await store.web({ action: 'toggleBookmarkFavorite', bookmarkId: id });
    assert.equal(state.webBookmarks[0].favorite, true);

    state = await store.web({ action: 'deleteBookmark', bookmarkId: id });
    assert.equal(state.webBookmarks.length, 0);
  });

  test('rejects non-http(s) and malformed URLs', async () => {
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'not-a-url', 'ftp://example.com']) {
      await assert.rejects(() => store.web({ action: 'navigate', url: bad }), /./, bad);
    }
  });

  test('rejects unknown bookmark ids and unsupported actions', async () => {
    await assert.rejects(() => store.web({ action: 'deleteBookmark', bookmarkId: 'wb_missing1' }), /./);
    await assert.rejects(() => store.web({ action: 'explode' }), /./);
  });

  test('a single history entry can be removed without touching the rest', async () => {
    await store.web({ action: 'clearHistory' });
    await store.web({ action: 'navigate', url: 'https://example.com/keep' });
    await store.web({ action: 'navigate', url: 'https://example.com/drop' });
    const state = await store.web({ action: 'deleteHistory', url: 'https://example.com/drop' });
    assert.deepEqual(state.webHistory.map(h => h.url), ['https://example.com/keep']);
    await assert.rejects(() => store.web({ action: 'deleteHistory', url: 'https://example.com/never-visited' }), /浏览记录/);
  });

  test('setMode and clearHistory drive the backdrop explicitly', async () => {
    await store.web({ action: 'navigate', url: 'https://example.com/a' });
    let state = await store.web({ action: 'clearHistory' });
    assert.equal(state.webHistory.length, 0);

    state = await store.web({ action: 'setMode', mode: 'wallpaper' });
    assert.equal(state.backdropMode, 'wallpaper');
  });
});

// --- safe removal ---------------------------------------------------------

describe('removal safety', () => {
  test('removing a linked wallpaper never deletes the user source file', async () => {
    const src = join(mediaDir, 'precious.png');
    await writeFile(src, PNG_BYTES);
    const { imported } = await store.linkLocalFiles([src], { activate: true });

    const state = await store.removeItem(imported[0].id);
    assert.equal(state.items.length, 0);

    const st = await stat(src);
    assert.ok(st.isFile(), 'the source media file still exists');
    assert.deepEqual(await readFile(src), PNG_BYTES, 'and is byte-identical');
  });

  test('removing an uploaded (managed) copy is allowed and frees managed bytes', async () => {
    const { id } = await store.importBuffer({ bytes: PNG_BYTES, fileName: 'upload.png', mimeType: 'image/png' });
    let state = await store.getState();
    assert.equal(state.stats.managedCount, 1);
    const managed = state.stats.managedBytes;
    assert.ok(managed > 0);

    state = await store.removeItem(id);
    assert.equal(state.items.length, 0);
    assert.equal(state.stats.managedBytes, 0);
  });

  test('state survives a store restart on the same data dir', async () => {
    const src = join(mediaDir, 'persist.png');
    await writeFile(src, PNG_BYTES);
    const { imported } = await store.linkLocalFiles([src], { activate: true });
    await store.playlist({ action: 'reorder', orderedIds: [imported[0].id] });
    await store.playlist({ action: 'save', name: 'Persisted' });

    const reopened = await makeStore();
    const state = await reopened.getState();
    assert.equal(state.items.length, 1);
    assert.equal(state.items[0].id, imported[0].id);
    assert.equal(state.playlists.length, 1);
    assert.equal(state.playlists[0].name, 'Persisted');
  });
});

// --- multi-process coherence ----------------------------------------------

/** Resolve once `predicate()` is true, or reject after `timeoutMs`. */
function waitFor(predicate, { timeoutMs = 5000, intervalMs = 10, label = 'condition' } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      let value;
      try {
        value = predicate();
      } catch (error) {
        reject(error);
        return;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`));
        return;
      }
      setTimeout(tick, intervalMs).unref?.();
    };
    tick();
  });
}

describe('multi-process store sync', () => {
  test('a second store on the same data dir sees a mutation made by the first', async () => {
    const primary = await makeStore();
    const studio = await makeStore();

    const src = join(mediaDir, 'synced.png');
    await writeFile(src, PNG_BYTES);

    // Prime the studio's cached signature so the external write is detectable.
    assert.equal((await studio.getState()).items.length, 0);

    await primary.linkLocalFiles([src], { activate: true });

    const state = await studio.getState();
    assert.equal(state.items.length, 1, 'the studio re-read the external index');
    assert.equal(state.activeId, state.items[0].id);
  });

  test('watchExternal fires with the exact new state and survives a second write', async () => {
    const primary = await makeStore();
    const follower = await makeStore();
    const seen = [];
    const stop = follower.watchExternal(state => seen.push(state), { debounceMs: 20 });

    try {
      assert.equal((await follower.getState()).items.length, 0);

      const first = join(mediaDir, 'watch-a.png');
      const second = join(mediaDir, 'watch-b.png');
      await writeFile(first, PNG_BYTES);
      await writeFile(second, PNG_BYTES);

      const { imported } = await primary.linkLocalFiles([first], { activate: true });
      await waitFor(() => seen.length >= 1, { label: 'first external change' });
      assert.equal(seen.at(-1).items.length, 1);
      assert.equal(seen.at(-1).activeId, imported[0].id);

      await primary.linkLocalFiles([second], { activate: true });
      await waitFor(() => seen.at(-1).items.length === 2, { label: 'second external change' });
      assert.equal(seen.at(-1).items.length, 2);
    } finally {
      stop();
    }
  });

  test('watchExternal ignores this store\'s own writes and stop() is idempotent', async () => {
    const own = await makeStore();
    let calls = 0;
    const stop = own.watchExternal(() => { calls += 1; }, { debounceMs: 20 });
    try {
      const src = join(mediaDir, 'self.png');
      await writeFile(src, PNG_BYTES);
      await own.linkLocalFiles([src], { activate: true });
      await new Promise(resolve => setTimeout(resolve, 300).unref?.());
      assert.equal(calls, 0, 'own writes are adopted, not reported as external');
    } finally {
      stop();
      stop();
    }
  });

  test('an external rewrite is picked up before the next mutation persists', async () => {
    const primary = await makeStore();
    const studio = await makeStore();

    const a = join(mediaDir, 'mut-a.png');
    const b = join(mediaDir, 'mut-b.png');
    await writeFile(a, PNG_BYTES);
    await writeFile(b, PNG_BYTES);

    const { imported: firstItems } = await primary.linkLocalFiles([a], { activate: true });
    assert.equal((await studio.getState()).items.length, 1);

    // The studio must not resurrect a stale index when it writes next.
    await primary.linkLocalFiles([b], { activate: true });
    const afterStudioWrite = await studio.playlist({ action: 'clear' });
    assert.equal(afterStudioWrite.items.length, 2, 'both externally added items survive');

    const verified = await primary.getState();
    assert.equal(verified.items.length, 2);
    assert.ok(verified.items.some(item => item.id === firstItems[0].id));
  });

  test('a store that never loaded still detects an existing index', async () => {
    const src = join(mediaDir, 'fresh.png');
    await writeFile(src, PNG_BYTES);
    await store.linkLocalFiles([src], { activate: true });

    const late = await makeStore();
    const seen = [];
    const stop = late.watchExternal(state => seen.push(state), { debounceMs: 20 });
    try {
      const other = join(mediaDir, 'fresh-2.png');
      await writeFile(other, PNG_BYTES);
      await store.linkLocalFiles([other], { activate: true });
      await waitFor(() => seen.length >= 1, { label: 'late subscriber change' });
      assert.equal(seen.at(-1).items.length, 2);
    } finally {
      stop();
    }
  });
});
