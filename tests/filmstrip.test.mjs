import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

import { createWallpaperAutoRotator, createWallpaperStore } from '../lib/wallpaper-store.mjs';
import { createDomEnvironment } from './helpers/dom-stub.mjs';

const ENGINE_SRC = readFileSync(new URL('../lib/wallpaper-engine.js', import.meta.url), 'utf8');

function makeEngine() {
  const dom = createDomEnvironment();
  let rafSeq = 1;
  const rafMap = new Map();
  dom.win.requestAnimationFrame = fn => {
    const id = rafSeq++;
    rafMap.set(id, fn);
    return id;
  };
  dom.win.cancelAnimationFrame = id => {
    rafMap.delete(id);
  };
  const sandbox = {
    console, Date, Map, Set, WeakSet, RegExp, Object, Array, String, Number, Boolean, Math,
    URL, URLSearchParams, Promise, AbortController,
    setTimeout, clearTimeout, setInterval, clearInterval,
    window: dom.win,
    document: dom.doc,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(ENGINE_SRC, sandbox, { filename: 'wallpaper-engine.js' });
  const factory = sandbox.__agyWallpaperEngine;
  const instance = factory.createWallpaperEngine({ window: dom.win, document: dom.doc });
  return { dom, factory, instance, rafMap };
}

const PHOTO = (n, extra = {}) => ({
  id: `wp_${String(n).padStart(16, '0')}`,
  mediaType: 'image',
  orientation: 'portrait',
  width: 900,
  height: 1600,
  mediaUrl: `/api/wallpaper/media/wp_${n}?wt=ok`,
  posterUrl: `/api/wallpaper/poster/wp_${n}?wt=ok`,
  ...extra
});

describe('filmstrip flowing gallery layout mode', () => {
  test('resolveEffectiveLayout and store accept filmstrip', async () => {
    const { factory, instance } = makeEngine();
    assert.equal(factory.resolveEffectiveLayout({ layoutMode: 'filmstrip' }, 1600, 900, PHOTO(1)), 'filmstrip');
    assert.equal(factory.resolveEffectiveLayout({ layoutMode: 'filmstrip' }, 600, 900, PHOTO(1)), 'filmstrip');
    instance.dispose();

    const dir = await mkdtemp(join(tmpdir(), 'agy-aurora-filmstrip-'));
    try {
      const store = createWallpaperStore(dir);
      const next = await store.updateConfig({ layoutMode: 'filmstrip' });
      assert.equal(next.layoutMode, 'filmstrip');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('streams distinct photos sequentially from right to left, recycles off-screen cards, and honours pause/dispose', async () => {
    const { instance, rafMap } = makeEngine();
    const items = [PHOTO(1), PHOTO(2), PHOTO(3), PHOTO(4), PHOTO(5)];
    await instance.applyState({
      enabled: true,
      layoutMode: 'filmstrip',
      items,
      activeId: items[1].id, // Start from photo #2
      playbackRate: 1,
      paused: false
    });

    const info0 = instance.getFilmstripInfo();
    assert.ok(info0, 'filmstrip controller attached');
    assert.equal(info0.running, true, 'animation loop starts automatically');
    assert.equal(info0.cardIds[0], items[1].id, 'starts from active photo');
    assert.ok(info0.cardCount >= 3 && info0.cardCount <= 12, 'bounded sliding window of cards');
    assert.notEqual(info0.cardIds[0], info0.cardIds[1], 'adjacent cards show distinct photos');

    // Advance past the first card width (portrait 900x1600 at 900px height => ~506px)
    const beforeFirst = info0.cardIds[0];
    info0.advanceBy(700);
    const info1 = instance.getFilmstripInfo();
    assert.notEqual(info1.cardIds[0], beforeFirst, 'leftmost card recycled off-screen');
    assert.ok(info1.offset < 700, 'offset wrapped cleanly after recycling');

    // Pause stops rAF cleanly; resume restarts it
    await instance.applyState({
      enabled: true,
      layoutMode: 'filmstrip',
      items,
      activeId: items[1].id,
      paused: true
    });
    assert.equal(instance.getFilmstripInfo().running, false, 'paused stops loop');
    assert.equal(rafMap.size, 0, 'no pending rAF while paused');

    await instance.applyState({
      enabled: true,
      layoutMode: 'filmstrip',
      items,
      activeId: items[1].id,
      paused: false
    });
    assert.equal(instance.getFilmstripInfo().running, true, 'resumed restarts loop');

    instance.dispose();
    assert.equal(rafMap.size, 0, 'dispose cancels all rAF callbacks');
    assert.equal(instance.getFilmstripInfo(), null);
  });

  test('follows activePlaylistIds when set and uses posterUrl for video items without spawning decoders', async () => {
    const { instance } = makeEngine();
    const items = [
      PHOTO(1),
      PHOTO(2, { mediaType: 'video', mediaUrl: '/api/wallpaper/media/vid2?wt=ok', posterUrl: '/api/wallpaper/poster/vid2?wt=ok' }),
      PHOTO(3)
    ];
    await instance.applyState({
      enabled: true,
      layoutMode: 'filmstrip',
      items,
      activePlaylistIds: [items[2].id, items[1].id],
      activeId: items[2].id,
      paused: false
    });

    const info = instance.getFilmstripInfo();
    assert.ok(info);
    assert.equal(info.cardIds[0], items[2].id, 'follows playlist order');
    assert.equal(info.cardIds[1], items[1].id, 'includes video poster in filmstrip');
    assert.equal(instance.getLiveVideos().length, 0, 'never allocates heavy <video> decoders in filmstrip mode');
    instance.dispose();
  });

  test('never resets on 20s polls, random order, activeId changes, or live filmstripSpeed updates, and wraps seamlessly forever', async () => {
    const { instance } = makeEngine();
    const items = [PHOTO(1), PHOTO(2), PHOTO(3), PHOTO(4)];
    const base = {
      enabled: true,
      layoutMode: 'filmstrip',
      autoRotateOrder: 'random',
      filmstripSpeed: 40,
      items,
      activeId: items[0].id,
      paused: false
    };
    await instance.applyState(base);

    // Move forward partway into the strip
    instance.getFilmstripInfo().advanceBy(320);
    const offsetBeforePoll = instance.getFilmstripInfo().offset;
    const firstCardBeforePoll = instance.getFilmstripInfo().cardIds[0];

    // Simulate periodic 20s state poll & activeId change in random mode — must NOT rebuild or reset offset!
    await instance.applyState({ ...base, activeId: items[2].id });
    assert.equal(instance.getFilmstripInfo().offset, offsetBeforePoll, 'poll in random mode does not reset offset');
    assert.equal(instance.getFilmstripInfo().cardIds[0], firstCardBeforePoll, 'poll does not rebuild filmstrip cards');

    // Live speed update takes effect immediately without resetting offset!
    await instance.applyState({ ...base, filmstripSpeed: 105 });
    assert.equal(instance.getFilmstripInfo().speedPx, 105, 'speed updates live');
    assert.equal(instance.getFilmstripInfo().offset, offsetBeforePoll, 'changing speed never resets offset');

    // Advance through 3 full laps of the 4-photo list seamlessly
    for (let i = 0; i < 12; i += 1) {
      instance.getFilmstripInfo().advanceBy(520);
      const cur = instance.getFilmstripInfo();
      assert.ok(cur.cardCount >= 3, 'viewport stays continuously populated across laps');
    }
    instance.dispose();
  });

  test('store persists filmstripSpeed and pauses timed auto-rotator in filmstrip mode', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agy-aurora-fs-rot-'));
    try {
      const store = createWallpaperStore(dir);
      const updated = await store.updateConfig({
        enabled: true,
        layoutMode: 'filmstrip',
        filmstripSpeed: 105,
        autoRotateEnabled: true,
        autoRotateIntervalSec: 30
      });
      assert.equal(updated.filmstripSpeed, 105);

      const clamped = await store.updateConfig({ filmstripSpeed: 999 });
      assert.equal(clamped.filmstripSpeed, 240);

      const rot = createWallpaperAutoRotator(store);
      try {
        const nextAt = await rot.sync(clamped);
        assert.equal(nextAt, 0, 'timed hard-cut rotator does not arm in filmstrip mode');
      } finally {
        rot.dispose();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
