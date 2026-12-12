import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { execFile as nodeExecFile } from 'node:child_process';
import { constants, existsSync, watch } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, realpath, stat, unlink } from 'node:fs/promises';
import { basename, extname, join, relative, resolve } from 'node:path';
import { atomicRenameAsync } from './atomic-fs.mjs';

const MiB = 1024 * 1024;
const DEFAULT_LIMITS = {
  maxSingleBytes: 256 * MiB,
  maxTotalBytes: 1024 * MiB,
  maxPosterBytes: 4 * MiB,
  maxItems: 2000,
  maxHistory: 50,
  chunkSize: MiB,
};
const LINK_MAGIC_READ_BYTES = 4096;
const POSTER_EXT_MIME = Object.freeze({
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
});
const PLAYLIST_ID_RE = /^pl_[a-zA-Z0-9_-]{4,64}$/;
// Steam library roots are discovered generically: registry -> libraryfolders.vdf -> conventional install paths.
const STEAM_FALLBACK_ROOTS = [
  'C:\\Program Files (x86)\\Steam',
  'C:\\Program Files\\Steam',
  'D:\\Steam',
  'D:\\SteamLibrary',
  'E:\\Steam',
  'E:\\SteamLibrary',
];
const MAX_CONCURRENT_UPLOADS = 8;
const UPLOAD_TTL_MS = 5 * 60_000;
// Coalescing window for external `library.json` change notifications.
const WATCH_DEBOUNCE_MS = 120;
// Retry cadence while a subscriber waits for a data dir that does not exist yet.
const ATTACH_RETRY_MS = 150;
const FORMATS = {
  jpg: ['image', 'image/jpeg'],
  png: ['image', 'image/png'],
  webp: ['image', 'image/webp'],
  avif: ['image', 'image/avif'],
  gif: ['gif', 'image/gif'],
  mp4: ['video', 'video/mp4'],
  webm: ['video', 'video/webm'],
  mkv: ['video', 'video/x-matroska'],
  mov: ['video', 'video/quicktime'],
};
const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/x-m4v': 'mp4',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/matroska': 'mkv',
  'video/quicktime': 'mov',
};
export const DEFAULT_HOTKEYS = Object.freeze({
  togglePause: 'Alt+0',
  toggleMute: 'Alt+1',
  nextWallpaper: 'Alt+2',
  prevWallpaper: 'Alt+3',
  toggleStop: 'Alt+9',
  toggleHud: 'Ctrl+Alt+P',
  togglePeek: 'Alt+V',
  toggleWebInteract: 'Alt+W',
  toggleMode: 'Alt+B',
  togglePanel: 'Alt+A',
  seekForward: 'Ctrl+Alt+ArrowRight',
  seekBackward: 'Ctrl+Alt+ArrowLeft'
});
const HOTKEY_INVALID_MSG = '无效的热键组合（必须包含 Ctrl、Shift 或 Alt）';
const HOTKEY_NAMED_KEYS = new Map(
  [
    'Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'BracketLeft', 'BracketRight',
    'Minus', 'Equal', 'Comma', 'Period', 'Slash', 'Backquote',
  ].map(k => [k.toLowerCase(), k])
);
const HOTKEY_MODIFIERS = new Map([
  ['ctrl', 'Ctrl'],
  ['control', 'Ctrl'],
  ['shift', 'Shift'],
  ['alt', 'Alt'],
]);
const HOTKEY_MOD_ORDER = ['Ctrl', 'Shift', 'Alt'];

function hotkeyKeyToken(token) {
  const t = token.toLowerCase();
  if (/^[a-z]$/.test(t)) return t.toUpperCase();
  if (/^[0-9]$/.test(t)) return t;
  const f = /^f([1-9]|1[0-2])$/.exec(t);
  if (f) return 'F' + f[1];
  return HOTKEY_NAMED_KEYS.get(t) || null;
}

/** '' / null / whitespace => '' (unbound); invalid => null; otherwise canonical 'Ctrl+Shift+Alt+Key'. */
export function normalizeHotkey(raw) {
  if (raw == null) return '';
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parts = trimmed.split('+').map(p => p.trim());
  if (parts.some(p => !p)) return null;
  const mods = new Set();
  let key = '';
  for (const part of parts) {
    const mod = HOTKEY_MODIFIERS.get(part.toLowerCase());
    if (mod) {
      if (mods.has(mod)) return null;
      mods.add(mod);
      continue;
    }
    const k = hotkeyKeyToken(part);
    if (!k || key) return null;
    key = k;
  }
  if (!key || mods.size === 0) return null;
  return [...HOTKEY_MOD_ORDER.filter(m => mods.has(m)), key].join('+');
}

function sanitizeHotkeys(raw, base = DEFAULT_HOTKEYS, strict = false) {
  const out = {};
  for (const name of Object.keys(DEFAULT_HOTKEYS)) {
    const b = normalizeHotkey(base?.[name]);
    out[name] = b === null ? DEFAULT_HOTKEYS[name] : b;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (strict && raw !== undefined) fail(HOTKEY_INVALID_MSG);
    return out;
  }
  for (const name of Object.keys(DEFAULT_HOTKEYS)) {
    if (!Object.hasOwn(raw, name)) continue;
    const v = normalizeHotkey(raw[name]);
    if (v === null) {
      if (strict) fail(HOTKEY_INVALID_MSG);
      continue;
    }
    out[name] = v;
  }
  return out;
}

const WEB_URL_MAX = 2048;
const WEB_BOOKMARKS_MAX = 100;
const WEB_HISTORY_MAX = 30;
const WEB_BOOKMARK_ID_RE = /^wb_[a-zA-Z0-9_-]{4,64}$/;

/** Strict http(s) URL. Returns cleaned href or null. Never accepts javascript:/data:/file:/etc. */
function strictWebUrl(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (/[\u0000-\u001f\u007f\\]/.test(s)) return null;
  if (!s || s.length > WEB_URL_MAX) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname) return null;
  if (u.username || u.password) return null;
  const href = u.href;
  return href.length > WEB_URL_MAX ? null : href;
}

/** Like strictWebUrl, but auto-prefixes https:// for bare domains typed without any scheme. */
function userWebUrl(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (/[\u0000-\u001f\u007f\\]/.test(s)) return null;
  if (!s || s.length > WEB_URL_MAX) return null;
  // Prefix only an unambiguous domain (optionally with a numeric port), never an arbitrary scheme or path.
  const authority = s.split(/[/?#]/, 1)[0];
  if (/^(?:[a-z\d-]+\.)+[a-z\d-]+(?::\d{1,5})?$/i.test(authority)) return strictWebUrl('https://' + s);
  return strictWebUrl(s);
}

function webHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function sanitizeBookmarks(raw) {
  const out = [];
  const seenIds = new Set();
  const seenUrls = new Set();
  for (const b of Array.isArray(raw) ? raw : []) {
    if (!b || typeof b !== 'object') continue;
    const url = strictWebUrl(b.url);
    const id = typeof b.id === 'string' && WEB_BOOKMARK_ID_RE.test(b.id) ? b.id : '';
    if (!url || !id || seenIds.has(id) || seenUrls.has(url)) continue;
    seenIds.add(id);
    seenUrls.add(url);
    out.push({
      id,
      title: text(b.title, 200) || webHost(url) || url,
      url,
      favorite: b.favorite === true,
      addedAt: timestamp(b.addedAt),
      lastUsedAt: timestamp(b.lastUsedAt),
    });
    if (out.length >= WEB_BOOKMARKS_MAX) break;
  }
  return out;
}

function sanitizeWebHistory(raw) {
  const byUrl = new Map();
  for (const h of Array.isArray(raw) ? raw : []) {
    if (!h || typeof h !== 'object') continue;
    const url = strictWebUrl(h.url);
    if (!url) continue;
    const visitedAt = timestamp(h.visitedAt);
    if (byUrl.has(url) && byUrl.get(url).visitedAt >= visitedAt) continue;
    byUrl.set(url, { url, title: text(h.title, 200) || webHost(url), visitedAt });
  }
  return [...byUrl.values()].sort((a, b) => b.visitedAt - a.visitedAt).slice(0, WEB_HISTORY_MAX);
}

const DEFAULTS = Object.freeze({
  enabled: false,
  layoutMode: 'auto',
  triptychEconomy: 'auto',
  dimOpacity: 0.35,
  blurPx: 0,
  glassShell: true,
  backdropRegion: 'window',
  playbackRate: 1,
  muted: true,
  volume: 0.7,
  paused: false,
  pauseOnBlur: false,
  pauseOnHidden: false,
  respectReducedMotion: true,
  fitPosition: 'center',
  autoRotateEnabled: false,
  autoRotateIntervalSec: 300,
  autoRotateOrder: 'sequential',
  autoRotatePinnedOnly: false,
  autoRotateScope: 'auto',
  backdropMode: 'wallpaper',
  webUrl: '',
  webUseSmartEmbed: true,
  webMuted: false,
  webBookmarks: Object.freeze([]),
  webHistory: Object.freeze([]),
  hotkeys: DEFAULT_HOTKEYS,
});
const ENUMS = {
  backdropMode: ['wallpaper', 'web'],
  layoutMode: ['auto', 'cover', 'contain', 'blur-wings', 'tile-x', 'triptych-sync', 'triptych-multi'],
  triptychEconomy: ['auto', 'smooth', 'economy'],
  fitPosition: ['center', 'top', 'bottom'],
  autoRotateOrder: ['sequential', 'random'],
  autoRotateScope: ['auto', 'playlist', 'library', 'pinned'],
  backdropRegion: ['workspace', 'window'],
};
const RANGES = {
  dimOpacity: [0, 0.85],
  blurPx: [0, 24],
  playbackRate: [0.25, 2],
  volume: [0, 1],
  autoRotateIntervalSec: [10, 86400],
};
const INT_RANGES = new Set(['autoRotateIntervalSec']);
const MP4_BRAND_RE = /^(?:iso.|mp4.|M4V |m4v |MSNV|avc1|av01|hev1|hvc1|vp09|dash|f4v |3gp.)$/;
const WALLPAPER_ID_RE = /^wp_[a-f0-9]{16}$/;
const isEbmlExt = ext => ext === 'webm' || ext === 'mkv';
const isIsoBmffVideoExt = ext => ext === 'mp4' || ext === 'mov';
const isCompatibleExtPair = (a, b) => (isEbmlExt(a) && isEbmlExt(b)) || (isIsoBmffVideoExt(a) && isIsoBmffVideoExt(b));

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}
const own = (obj, key) => Object.hasOwn(obj, key);
const text = (value, max = 180) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const filename = value => text(basename(String(value ?? '').replaceAll('\\', '/')), 255);
const dimension = value => Math.trunc(Math.min(65535, Math.max(0, Number.isFinite(value) ? value : 0)));
const duration = value => Math.min(31536000, Math.max(0, Number.isFinite(value) ? value : 0));
const orientation = (w, h) => (w === h ? 'square' : w > h ? 'landscape' : 'portrait');
const idFor = hash => 'wp_' + hash.slice(0, 16);
const timestamp = value => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

function config(patch, base = DEFAULTS, { strict = false } = {}) {
  const out = { ...base };
  for (const [key, def] of Object.entries(DEFAULTS)) {
    const value = patch?.[key];
    if (typeof def === 'boolean' && typeof value === 'boolean') out[key] = value;
    if (ENUMS[key]?.includes(value)) out[key] = value;
    if (own(RANGES, key) && Number.isFinite(value)) {
      const clamped = Math.max(RANGES[key][0], Math.min(RANGES[key][1], value));
      out[key] = INT_RANGES.has(key) ? Math.round(clamped) : clamped;
    }
  }
  // webUrl: '' clears; otherwise strict http(s) only.
  const baseUrl = strictWebUrl(base?.webUrl);
  out.webUrl = baseUrl || '';
  if (patch && own(patch, 'webUrl') && patch.webUrl !== undefined) {
    const rawUrl = patch.webUrl == null ? '' : patch.webUrl;
    if (typeof rawUrl === 'string' && !rawUrl.trim()) {
      out.webUrl = '';
    } else {
      const u = strictWebUrl(rawUrl);
      if (u) out.webUrl = u;
      else if (strict) fail('无效的网页地址（仅支持 http:// 或 https://）');
    }
  }
  // Arrays / objects: always fresh copies, never the frozen DEFAULTS references.
  out.webBookmarks = sanitizeBookmarks(patch && Array.isArray(patch.webBookmarks) ? patch.webBookmarks : base?.webBookmarks);
  out.webHistory = sanitizeWebHistory(patch && Array.isArray(patch.webHistory) ? patch.webHistory : base?.webHistory);
  if (patch?.resetHotkeys === true) {
    out.hotkeys = { ...DEFAULT_HOTKEYS };
  } else {
    out.hotkeys = sanitizeHotkeys(base?.hotkeys, DEFAULT_HOTKEYS, false);
    if (patch && own(patch, 'hotkeys') && patch.hotkeys !== undefined) {
      out.hotkeys = sanitizeHotkeys(patch.hotkeys, out.hotkeys, strict);
    }
  }
  delete out.resetHotkeys;
  return out;
}

function safePathExists(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false;
  try {
    return existsSync(filePath);
  } catch {
    return false;
  }
}

function linkIdFor(resolvedPath) {
  return idFor(createHash('sha256').update('link:' + resolvedPath.toLowerCase()).digest('hex'));
}

function posterExtMime(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return '';
  const ext = extname(filePath.trim()).slice(1).toLowerCase();
  return own(POSTER_EXT_MIME, ext) ? POSTER_EXT_MIME[ext] : '';
}

function normalizePosterPath(rawPath) {
  if (typeof rawPath !== 'string') return '';
  const trimmed = rawPath.trim();
  if (!trimmed || !posterExtMime(trimmed)) return '';
  return resolve(trimmed);
}

function normalizePlaylists(rawPlaylists, ids) {
  const seenPl = new Set();
  const out = [];
  for (const p of Array.isArray(rawPlaylists) ? rawPlaylists : []) {
    if (!p || typeof p !== 'object') continue;
    const id = typeof p.id === 'string' && PLAYLIST_ID_RE.test(p.id) ? p.id : '';
    const name = text(p.name, 120);
    if (!id || !name || seenPl.has(id)) continue;
    seenPl.add(id);
    const itemIds = [...new Set(Array.isArray(p.itemIds) ? p.itemIds.filter(itemId => ids.has(itemId)) : [])];
    out.push({
      id,
      name,
      itemIds,
      favorite: p.favorite === true,
      createdAt: timestamp(p.createdAt),
      updatedAt: timestamp(p.updatedAt),
    });
  }
  return out;
}

function sortPlaylistsForDisplay(playlists) {
  return [...playlists].sort((a, b) => Number(b.favorite === true) - Number(a.favorite === true));
}

function itemFromDisk(v) {
  if (!v || !own(FORMATS, v.ext) || !Number.isSafeInteger(v.byteSize) || v.byteSize < 1) {
    return null;
  }
  const [mediaType, mimeType] = FORMATS[v.ext];
  const width = dimension(v.width);
  const height = dimension(v.height);
  if (v.kind === 'link') {
    const sourcePath = typeof v.sourcePath === 'string' ? v.sourcePath.trim() : '';
    if (!sourcePath || typeof v.id !== 'string' || !WALLPAPER_ID_RE.test(v.id)) {
      return null;
    }
    const resolvedSource = resolve(sourcePath);
    const posterPath = normalizePosterPath(v.posterPath);
    const sourceTag = text(v.sourceTag, 64);
    const fileName = filename(v.fileName) || filename(resolvedSource) || `${v.id}.${v.ext}`;
    return {
      kind: 'link',
      sourcePath: resolvedSource,
      ...(posterPath ? { posterPath } : {}),
      ...(sourceTag ? { sourceTag } : {}),
      id: v.id,
      sha256: '',
      label: text(v.label) || fileName || v.id,
      fileName,
      mediaType,
      mimeType,
      ext: v.ext,
      byteSize: v.byteSize,
      width,
      height,
      durationSec: duration(v.durationSec),
      orientation: orientation(width, height),
      hasPoster: v.hasPoster === true || Boolean(posterPath),
      pinned: v.pinned === true,
      addedAt: timestamp(v.addedAt),
      lastUsedAt: timestamp(v.lastUsedAt),
    };
  }
  if (
    typeof v.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(v.sha256) ||
    v.id !== idFor(v.sha256)
  ) {
    return null;
  }
  return {
    kind: 'managed',
    id: v.id,
    sha256: v.sha256,
    label: text(v.label) || filename(v.fileName) || v.id,
    fileName: filename(v.fileName),
    mediaType,
    mimeType,
    ext: v.ext,
    byteSize: v.byteSize,
    width,
    height,
    durationSec: duration(v.durationSec),
    orientation: orientation(width, height),
    hasPoster: v.hasPoster === true,
    pinned: v.pinned === true,
    addedAt: timestamp(v.addedAt),
    lastUsedAt: timestamp(v.lastUsedAt),
  };
}

function normalize(raw, maxHistory) {
  const ids = new Set();
  const items = [];
  for (const v of Array.isArray(raw.items) ? raw.items : []) {
    const item = itemFromDisk(v);
    if (item && !ids.has(item.id)) {
      items.push(item);
      ids.add(item.id);
    }
  }
  const ref = id => (ids.has(id) ? id : '');
  const activeId = ref(raw.activeId);
  const previousId = ref(raw.previousId);
  const playlists = normalizePlaylists(raw.playlists, ids);
  const activePlaylistIds = [
    ...new Set(Array.isArray(raw.activePlaylistIds) ? raw.activePlaylistIds.filter(id => ids.has(id)) : []),
  ];
  const activePlaylistId = playlists.some(p => p.id === raw.activePlaylistId) ? raw.activePlaylistId : '';
  return {
    version: 1,
    ...config(raw),
    activeId,
    previousId: previousId === activeId ? '' : previousId,
    triptychSlots: Array.from({ length: 3 }, (_, i) => ref(raw.triptychSlots?.[i])),
    history: [...new Set(Array.isArray(raw.history) ? raw.history.filter(id => ids.has(id)) : [])].slice(0, maxHistory),
    activePlaylistIds,
    activePlaylistId,
    playlists,
    items,
  };
}

export function detectWallpaperFormat(bytes, { hintExt = '' } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 3) return '';
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (a, b) => buf.toString('latin1', a, b);
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (buf.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (buf.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'gif';
  if (buf.length >= 4 && buf.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'))) {
    const ebmlHead = ascii(0, Math.min(buf.length, 256)).toLowerCase();
    if (ebmlHead.includes('matroska')) return 'mkv';
    if (ebmlHead.includes('webm')) return 'webm';
    return hintExt === 'mkv' ? 'mkv' : 'webm';
  }
  if (buf.length >= 16 && ascii(4, 8) === 'ftyp') {
    const size = buf.readUInt32BE(0);
    if (size < 16 || size > buf.length || size % 4 !== 0) return '';
    const major = ascii(8, 12);
    if (major === 'qt  ') return 'mov';
    const brands = [major];
    for (let pos = 16; pos + 4 <= Math.min(size, 4096); pos += 4) brands.push(ascii(pos, pos + 4));
    if (brands.some(b => b === 'avif' || b === 'avis')) return 'avif';
    if (brands.some(b => MP4_BRAND_RE.test(b))) return 'mp4';
    if (brands.includes('qt  ')) return 'mov';
  }
  return '';
}

function isCompleteJpeg(bytes) {
  if (detectWallpaperFormat(bytes) !== 'jpg' || bytes.length < 4) return false;
  // Standard JPEG ends with EOI marker FF D9 (some encoders trail a few NUL padding bytes).
  let end = bytes.length;
  while (end > 4 && bytes[end - 1] === 0x00) end--;
  return bytes[end - 2] === 0xff && bytes[end - 1] === 0xd9;
}

function declaredExt(name) {
  const raw = extname(name).slice(1).toLowerCase();
  if (!raw) return '';
  return raw === 'jpeg' ? 'jpg' : raw === 'm4v' ? 'mp4' : raw;
}

function declaredMimeExt(mimeType) {
  if (typeof mimeType !== 'string') return '';
  const cleaned = mimeType.split(';', 1)[0].trim().toLowerCase();
  if (!cleaned || cleaned === 'application/octet-stream') return '';
  return own(MIME_TO_EXT, cleaned) ? MIME_TO_EXT[cleaned] : null;
}

function boundedBytes(v, max, what, base64 = false) {
  if (base64 && typeof v === 'string') {
    const str = v.trim();
    if (!str) fail(`Missing ${what} bytes`);
    if (str.length > 4 * Math.ceil(max / 3)) fail(`${what} exceeds byte limit`, 413);
    if (str.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(str)) fail(`Invalid ${what} base64`);
    v = Buffer.from(str, 'base64');
  } else if (v instanceof ArrayBuffer) {
    v = Buffer.from(v);
  }
  if (!(v instanceof Uint8Array) || !v.byteLength) fail(`Missing ${what} bytes`);
  if (v.byteLength > max) fail(`${what} exceeds byte limit`, 413);
  return Buffer.isBuffer(v) ? v : Buffer.from(v.buffer, v.byteOffset, v.byteLength);
}

function posterBytes(input, maxPosterBytes) {
  let raw = input;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^data:/i.test(trimmed)) {
      const m = /^data:image\/jpe?g;base64,([A-Za-z0-9+/]*={0,2})$/i.exec(trimmed);
      if (!m) fail('Wallpaper poster must be JPEG', 415);
      raw = m[1];
    }
  }
  const bytes = boundedBytes(raw, maxPosterBytes, 'poster', true);
  if (detectWallpaperFormat(bytes) !== 'jpg') fail('Wallpaper poster must be JPEG', 415);
  return bytes;
}

/**
 * Resolve ffmpeg/ffprobe purely through PATH (or an explicit caller override).
 * Best-effort and fully optional: when the binary is missing, probing silently
 * degrades to "no metadata / no poster" instead of failing an import.
 */
function resolveBinaryCandidates(customBin, defaultName) {
  if (typeof customBin === 'string' && customBin.trim()) return [customBin.trim()];
  const exeSuffix = process.platform === 'win32' ? '.exe' : '';
  const candidates = [defaultName, `${defaultName}${exeSuffix}`];
  if (process.env[`${defaultName.toUpperCase()}_PATH`]) {
    candidates.unshift(process.env[`${defaultName.toUpperCase()}_PATH`]);
  }
  return [...new Set(candidates)];
}

export function buildFfmpegPosterArgs(inputPath, ext, { seekSec = 0 } = {}) {
  const demuxerArgs =
    isEbmlExt(ext)
      ? ['-f', 'matroska']
      : ['-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0'];
  const seekArgs = Number.isFinite(seekSec) && seekSec > 0 ? ['-ss', String(Number(seekSec.toFixed(3)))] : [];
  return [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-protocol_whitelist',
    'file,pipe',
    ...demuxerArgs,
    '-threads',
    '1',
    ...seekArgs,
    '-i',
    inputPath,
    '-map',
    '0:v:0',
    '-an',
    '-sn',
    '-dn',
    '-frames:v',
    '1',
    '-vf',
    'scale=min(480\\,iw):-2',
    '-threads',
    '1',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    'pipe:1',
  ];
}

function runExecFile(execFile, bin, args, execOpts) {
  return new Promise(resolveRun => {
    let settled = false;
    const finish = result => {
      if (!settled) {
        settled = true;
        resolveRun(result);
      }
    };
    try {
      const proc = execFile(bin, args, execOpts, (err, stdout, stderr) => {
        finish({ err, stdout, stderr });
      });
      proc?.stdin?.on?.('error', () => {});
      proc?.stdin?.end?.();
    } catch (err) {
      finish({ err, stdout: null, stderr: '' });
    }
  });
}

function parseRotationSwap(rotation) {
  const n = Number(rotation);
  return Number.isFinite(n) && Math.abs(Math.round(n)) % 180 === 90;
}

function parseFfmpegProbeStderr(stderr) {
  const textOut = String(stderr || '');
  let width = 0;
  let height = 0;
  let durationSec = 0;
  const durMatch = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(textOut);
  if (durMatch) {
    durationSec = Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3]);
  }
  const vidMatch = /Stream #[^\n]*?Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})(?=[\s,\[])/.exec(textOut);
  if (vidMatch) {
    width = Number(vidMatch[1]);
    height = Number(vidMatch[2]);
  }
  const rotMatch =
    /rotation of\s*(-?\d+(?:\.\d+)?)\s*degrees/i.exec(textOut) ||
    /rotate\s*:\s*(-?\d+)/i.exec(textOut);
  if (width > 0 && height > 0 && rotMatch && parseRotationSwap(rotMatch[1])) {
    [width, height] = [height, width];
  }
  return {
    width: dimension(width),
    height: dimension(height),
    durationSec: duration(durationSec),
  };
}

async function probeLocalMedia(inputPath, { execFile = nodeExecFile, ffprobeBin, ffmpegBin } = {}) {
  const ffprobeBins = resolveBinaryCandidates(ffprobeBin, 'ffprobe');
  for (const bin of ffprobeBins) {
    const res = await runExecFile(
      execFile,
      bin,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,duration:stream_tags=rotate:stream_side_data=rotation:format=duration',
        '-of',
        'json',
        inputPath,
      ],
      { windowsHide: true, timeout: 6000, maxBuffer: 512 * 1024, encoding: 'utf8' }
    );
    if (!res.err && res.stdout) {
      try {
        const parsed = JSON.parse(String(res.stdout));
        const stream = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
        let width = Number(stream?.width) || 0;
        let height = Number(stream?.height) || 0;
        const sideRot = Array.isArray(stream?.side_data_list)
          ? stream.side_data_list.find(d => d && d.rotation !== undefined)?.rotation
          : undefined;
        const rot = sideRot !== undefined ? sideRot : stream?.tags?.rotate;
        if (width > 0 && height > 0 && parseRotationSwap(rot)) {
          [width, height] = [height, width];
        }
        const dur = Number(parsed?.format?.duration ?? stream?.duration ?? 0);
        if (width > 0 || height > 0 || dur > 0) {
          return {
            width: dimension(width),
            height: dimension(height),
            durationSec: duration(dur),
          };
        }
      } catch {}
    }
    if (res.err && res.err.code !== 'ENOENT') break;
  }

  // Fallback to ffmpeg -i stderr parsing (works even when only ffmpeg.exe is installed).
  const ffmpegBins = resolveBinaryCandidates(ffmpegBin, 'ffmpeg');
  for (const bin of ffmpegBins) {
    const res = await runExecFile(
      execFile,
      bin,
      ['-nostdin', '-hide_banner', '-i', inputPath],
      { windowsHide: true, timeout: 6000, maxBuffer: 512 * 1024, encoding: 'utf8' }
    );
    if (res.stderr) {
      const info = parseFfmpegProbeStderr(res.stderr);
      if (info.width > 0 || info.height > 0 || info.durationSec > 0) return info;
    }
    if (res.err && res.err.code !== 'ENOENT') break;
  }
  return { width: 0, height: 0, durationSec: 0 };
}

// Optional decoder: only invoked for magic-byte-verified video files on local disk.
// Restricts protocols to file,pipe, forces container demuxer, disables MOV external drefs,
// disables stdin, enforces short timeout & byte cap, and verifies a complete JPEG in memory.
async function extractPoster(
  inputPath,
  ext,
  maxPosterBytes,
  { execFile = nodeExecFile, ffmpegBin, seekSec = 0, timeoutMs = 8000 } = {}
) {
  const bins = resolveBinaryCandidates(ffmpegBin, 'ffmpeg');
  const attempts = Number.isFinite(seekSec) && seekSec > 0 ? [seekSec, 0] : [0];
  for (const bin of bins) {
    let missingBin = false;
    for (const sec of attempts) {
      const res = await runExecFile(
        execFile,
        bin,
        buildFfmpegPosterArgs(inputPath, ext, { seekSec: sec }),
        { windowsHide: true, timeout: timeoutMs, maxBuffer: maxPosterBytes, encoding: 'buffer' }
      );
      if (!res.err && res.stdout?.length && isCompleteJpeg(res.stdout)) {
        return res.stdout;
      }
      if (res.err?.code === 'ENOENT') {
        missingBin = true;
        break;
      }
    }
    if (!missingBin) break;
  }
  return null;
}

const managedBytes = state => state.items.reduce((n, item) => n + (item.kind === 'link' ? 0 : item.byteSize), 0);
const linkedBytes = state => state.items.reduce((n, item) => n + (item.kind === 'link' ? item.byteSize : 0), 0);
function requireItem(state, id) {
  return state.items.find(i => i.id === id) ?? fail('Unknown wallpaper', 404);
}
function slotIndex(value) {
  if (value === 0 || value === 1 || value === 2) return value;
  if (value === '0' || value === '1' || value === '2') return Number(value);
  const idx = ['left', 'center', 'right'].indexOf(value);
  return idx < 0 ? fail('Invalid triptych slot') : idx;
}
function choose(state, id, slot, maxHistory, now = Date.now()) {
  const item = requireItem(state, id);
  if (slot != null && slot !== '') {
    state.triptychSlots[slotIndex(slot)] = id;
  } else if (state.activeId !== id) {
    state.previousId = state.activeId;
    state.activeId = id;
  }
  item.lastUsedAt = now;
  state.history = [id, ...state.history.filter(old => old !== id)].slice(0, maxHistory);
}

function resolveRotatePool(state) {
  const allItems = Array.isArray(state.items) ? state.items : [];
  const byId = new Map(allItems.map(i => [i.id, i]));
  const preferAvailable = list => {
    const avail = list.filter(i => i.kind !== 'link' || safePathExists(i.sourcePath));
    return avail.length >= 2 ? avail : list;
  };
  const playlistItems = Array.isArray(state.activePlaylistIds)
    ? state.activePlaylistIds.map(id => byId.get(id)).filter(Boolean)
    : [];
  const scope = ENUMS.autoRotateScope.includes(state.autoRotateScope) ? state.autoRotateScope : 'auto';

  if (scope === 'playlist') {
    return preferAvailable(playlistItems);
  }
  if (scope === 'auto') {
    const availPl = preferAvailable(playlistItems);
    if (availPl.length >= 2) return availPl;
    const poolAll = preferAvailable(allItems);
    if (state.autoRotatePinnedOnly) {
      const pinned = poolAll.filter(i => i.pinned);
      if (pinned.length >= 2) return pinned;
    }
    return poolAll;
  }
  if (scope === 'pinned') {
    const poolAll = preferAvailable(allItems);
    const pinned = poolAll.filter(i => i.pinned);
    return pinned.length >= 2 ? pinned : poolAll;
  }
  return preferAvailable(allItems);
}

function nextSequentialTriptych(cur, poolIds) {
  const n = poolIds.length;
  const pickAfter = (anchorId, exclude = []) => {
    const idx = anchorId ? poolIds.indexOf(anchorId) : -1;
    const start = idx >= 0 ? (idx + 1) % n : 0;
    for (let k = 0; k < n; k++) {
      const cand = poolIds[(start + k) % n];
      if (!exclude.includes(cand)) return cand;
    }
    return poolIds[start];
  };

  let slot0 = cur[1] || '';
  let slot1 = cur[2] || '';
  if (!slot0 && !slot1) {
    slot0 = poolIds[0];
    slot1 = poolIds[1 % n];
  } else if (!slot0) {
    slot0 = pickAfter('', [slot1]);
  } else if (!slot1) {
    slot1 = pickAfter(slot0, [slot0]);
  }

  const exclude = n >= 3 ? [slot0, slot1] : [];
  const nextId = pickAfter(slot1, exclude);
  return { slots: [slot0, slot1, nextId], nextId };
}

function nextRandomTriptych(cur, poolIds) {
  const sameAsCur = arr => arr[0] === cur[0] && arr[1] === cur[1] && arr[2] === cur[2];
  if (poolIds.length >= 3) {
    let candidate = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const copy = [...poolIds];
      for (let i = 0; i < 3; i++) {
        const j = i + randomInt(copy.length - i);
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      candidate = copy.slice(0, 3);
      if (!sameAsCur(candidate)) return candidate;
    }
    return [candidate[1], candidate[2], candidate[0]];
  }
  const [a, b] = poolIds;
  const optA = [a, b, a];
  const optB = [b, a, b];
  if (sameAsCur(optA)) return optB;
  if (sameAsCur(optB)) return optA;
  return randomInt(2) === 0 ? optA : optB;
}

function recordUsed(state, ids, maxHistory, ts) {
  for (const id of ids) {
    const item = state.items.find(i => i.id === id);
    if (!item) continue;
    item.lastUsedAt = ts;
    state.history = [id, ...state.history.filter(old => old !== id)].slice(0, maxHistory);
  }
}

export function createWallpaperStore(dataDir, opts = {}) {
  const base = resolve(dataDir);
  const directory = join(base, 'wallpapers');
  const limits = Object.freeze(
    Object.fromEntries(
      Object.entries(DEFAULT_LIMITS).map(([key, def]) => {
        const value = opts[key] ?? def;
        const min = key === 'chunkSize' || key === 'maxPosterBytes' ? 1 : 0;
        if (!Number.isSafeInteger(value) || value < min) fail(`Invalid ${key}`);
        return [key, value];
      })
    )
  );
  const maxInFlightUploadBytes = Math.max(limits.maxSingleBytes * 2, 16 * MiB);
  const uploads = new Map();
  let inFlightBytes = 0;
  let lastUserActionAt = 0;
  let queue = Promise.resolve();
  // On-disk signature of `library.json` as last seen by THIS process.
  let lastFileSig = '';
  const noteUserAction = now => {
    lastUserActionAt = Number.isSafeInteger(now) && now >= 0 ? now : Date.now();
    return lastUserActionAt;
  };
  const serialize = fn => {
    const p = queue.then(fn);
    queue = p.catch(() => {});
    return p;
  };
  const decorateSnapshotItem = item =>
    item.kind === 'link'
      ? { ...item, missing: !safePathExists(item.sourcePath) }
      : { ...item, kind: 'managed', missing: false };
  const snapshot = state => {
    const mBytes = managedBytes(state);
    const lBytes = linkedBytes(state);
    const items = state.items.map(decorateSnapshotItem);
    const linkedCount = items.filter(i => i.kind === 'link').length;
    return {
      ok: true,
      directory,
      ...state,
      items,
      stats: {
        itemCount: items.length,
        managedCount: items.length - linkedCount,
        linkedCount,
        totalBytes: mBytes,
        managedBytes: mBytes,
        linkedBytes: lBytes,
        maxSingleBytes: limits.maxSingleBytes,
        maxTotalBytes: limits.maxTotalBytes,
      },
    };
  };

  // Only generated basenames under a real, non-symlink managed directory are ever used.
  // dataDir is the caller's trusted root (and may itself reside on a relocated/symlinked home).
  async function checkedDir(sub = '', create = false) {
    if (create) await mkdir(base, { recursive: true });
    const root = await realpath(base);
    let current = root;
    for (const name of sub ? ['wallpapers', sub] : ['wallpapers']) {
      current = join(current, name);
      if (create) {
        await mkdir(current, { mode: 0o700 }).catch(e => {
          if (e.code !== 'EEXIST') throw e;
        });
      }
      const st = await lstat(current);
      if (!st.isDirectory() || relative(current, await realpath(current)) !== '') {
        fail('Unsafe wallpaper directory', 403);
      }
    }
    return current;
  }

  function checkFile(st) {
    if (!st.isFile() || st.nlink !== 1) fail('Unsafe wallpaper file', 403);
  }
  const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size;

  async function safeOpen(sub, name, expected) {
    const parent = await checkedDir(sub);
    const path = join(parent, name);
    const st = await lstat(path, { bigint: true });
    if (!st.isFile() || st.nlink !== 1n || (expected && !sameFile(st, expected))) {
      fail('Wallpaper file has changed', 403);
    }
    const fh = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    try {
      const opened = await fh.stat({ bigint: true });
      if (!sameFile(st, opened) || opened.nlink !== 1n || relative(parent, await checkedDir(sub)) !== '') {
        fail('Wallpaper file has changed', 403);
      }
      return { fh, st, path };
    } catch (e) {
      await fh.close();
      throw e;
    }
  }

  async function atomicWrite(sub, name, bytes) {
    const dir = await checkedDir(sub, true);
    const path = join(dir, name);
    await lstat(path)
      .then(checkFile)
      .catch(e => {
        if (e.code !== 'ENOENT') throw e;
      });
    const temp = join(dir, '.write-' + randomUUID());
    const fh = await open(temp, 'wx', 0o600);
    let renamed = false;
    try {
      try {
        await fh.writeFile(bytes);
      } finally {
        await fh.close();
      }
      await checkedDir(sub);
      await atomicRenameAsync(temp, path, { mode: 0o600 });
      renamed = true;
    } finally {
      if (!renamed) await unlink(temp).catch(() => {});
    }
    return path;
  }

  // --- multi-process coherence ---------------------------------------------
  // `library.json` is the single source of truth shared by every process that
  // opens this data dir (primary bridge, Studio sidecar, tests). We therefore
  // (a) never keep a stale in-memory index and (b) remember the exact on-disk
  // signature (`${mtimeMs}:${size}`) so external writes can be detected cheaply.
  const indexPath = join(directory, 'library.json');

  /** Fast, side-effect-free stat signature. '' means "index does not exist yet". */
  async function fileSignature() {
    try {
      const st = await stat(indexPath);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return '';
    }
  }

  async function readIndex() {
    let f;
    try {
      f = await safeOpen('', 'library.json');
    } catch (e) {
      if (e.code === 'ENOENT') return normalize({}, limits.maxHistory);
      throw e;
    }
    try {
      if (f.st.size > 16n * 1024n * 1024n) fail('Wallpaper index is too large', 500);
      let raw;
      try {
        raw = JSON.parse(await f.fh.readFile('utf8'));
      } catch {
        fail('Corrupted wallpaper index', 500);
      }
      if (raw?.version !== 1 || !Array.isArray(raw.items)) fail('Unsupported wallpaper index', 500);
      return normalize(raw, limits.maxHistory);
    } finally {
      await f.fh.close();
    }
  }

  /**
   * Signature-guarded load used by every serialized read/mutation/rotate.
   * The stat happens first, so if another process rewrites the index while we
   * read, the recorded signature stays older than the bytes we saw and the next
   * call simply re-reads once more (never a missed update).
   */
  async function load() {
    const signature = await fileSignature();
    const state = await readIndex();
    lastFileSig = signature;
    // The directory may only have appeared since we subscribed (first boot, or
    // a lazy mkdir by a sibling process): retry the attach on every read.
    if (subscribers.size > 0 && !dirWatcher) ensureDirWatcher();
    return state;
  }

  const persist = async s => {
    const written = await atomicWrite('', 'library.json', JSON.stringify(s, null, 2) + '\n');
    // Adopt our own write immediately so watchers never report it as "external".
    lastFileSig = await fileSignature();
    return written;
  };
  const mutate = fn =>
    serialize(async () => {
      const state = await load();
      await fn(state);
      await persist(state);
      noteUserAction();
      return snapshot(state);
    });

  // --- external change notifications ---------------------------------------
  // ONE watcher per store, shared by every subscriber, so N Studio panels never
  // mean N inotify handles. It stays completely inert until somebody subscribes
  // and never creates the directory it watches (an empty data dir must stay
  // absent rather than being materialised just to have something to watch).
  const subscribers = new Set();
  let dirWatcher = null;
  let watchTimer = null;
  let watchStopped = false;
  let watchDebounceMs = WATCH_DEBOUNCE_MS;
  let attachRetryTimer = null;

  const notifySubscribers = fresh => {
    for (const fn of [...subscribers]) {
      if (watchStopped) return;
      try {
        fn(fresh);
      } catch {}
    }
  };

  const verifyExternal = async () => {
    if (watchStopped) return;
    const signature = await fileSignature();
    if (watchStopped || signature === lastFileSig) return;
    let fresh;
    try {
      fresh = snapshot(await load());
    } catch {
      return;
    }
    if (watchStopped) return;
    notifySubscribers(fresh);
  };

  const scheduleVerify = () => {
    if (watchStopped) return;
    // True debounce: a burst of writes (temp file + rename) collapses to one check.
    if (watchTimer !== null) clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      watchTimer = null;
      void verifyExternal().catch(() => {});
    }, watchDebounceMs);
    watchTimer.unref?.();
  };

  /** Attach the directory watcher if the directory exists; safe to call any time. */
  function ensureDirWatcher() {
    if (dirWatcher || watchStopped) return;
    try {
      const attached = watch(directory, { persistent: false }, () => scheduleVerify());
      attached.on?.('error', () => {
        try {
          attached.close();
        } catch {}
        if (dirWatcher === attached) dirWatcher = null;
        scheduleAttachRetry();
      });
      attached.unref?.();
      dirWatcher = attached;
      if (attachRetryTimer !== null) {
        clearTimeout(attachRetryTimer);
        attachRetryTimer = null;
      }
      // A watcher attached after the writes happened would miss them: run one
      // catch-up check so a live-created data dir still reports its contents.
      scheduleVerify();
    } catch {
      // The directory legitimately may not exist yet (first boot, or a sibling
      // process that has not written anything). Retry quietly instead of
      // creating it: an empty data dir must stay absent.
      dirWatcher = null;
      scheduleAttachRetry();
    }
  }

  /** Unref'd retry while a subscriber waits for a directory that does not exist yet. */
  function scheduleAttachRetry() {
    if (attachRetryTimer !== null || watchStopped || subscribers.size === 0) return;
    attachRetryTimer = setTimeout(() => {
      attachRetryTimer = null;
      if (watchStopped || subscribers.size === 0) return;
      ensureDirWatcher();
    }, ATTACH_RETRY_MS);
    attachRetryTimer.unref?.();
  }

  /**
   * Watch `wallpapers/` for writes made by another process (the primary
   * Antigravity bridge, or a second Studio window) and hand the fresh state to
   * `onExternalChange`. The watcher never keeps the event loop — or a test —
   * alive, and `stop()` is idempotent.
   *
   * @param {(state: object) => void} onExternalChange
   * @param {{ debounceMs?: number }} [options]
   * @returns {() => void} idempotent stop()
   */
  function watchExternal(onExternalChange, { debounceMs } = {}) {
    if (typeof onExternalChange !== 'function') return () => {};
    const debounceMsResolved = Number.isFinite(debounceMs)
      ? Math.max(0, Number(debounceMs))
      : WATCH_DEBOUNCE_MS;
    // The shared watcher uses one debounce window; honour a caller's smaller
    // request by lowering the shared window (never raising it).
    if (debounceMsResolved < watchDebounceMs) watchDebounceMs = debounceMsResolved;

    subscribers.add(onExternalChange);
    watchStopped = false;
    ensureDirWatcher();

    let active = true;
    return function stop() {
      if (!active) return;
      active = false;
      subscribers.delete(onExternalChange);
      if (subscribers.size > 0) return;
      watchStopped = true;
      if (watchTimer !== null) {
        clearTimeout(watchTimer);
        watchTimer = null;
      }
      if (attachRetryTimer !== null) {
        clearTimeout(attachRetryTimer);
        attachRetryTimer = null;
      }
      try {
        dirWatcher?.close();
      } catch {}
      dirWatcher = null;
    };
  }

  async function fileInfo(item, poster = false) {
    if (poster) {
      const linkedPoster = normalizePosterPath(item.posterPath);
      if (linkedPoster) {
        try {
          const st = await stat(linkedPoster, { bigint: true });
          const byteSize = Number(st.size);
          if (st.isFile() && Number.isSafeInteger(byteSize) && byteSize >= 1) {
            return {
              path: linkedPoster,
              byteSize,
              mimeType: posterExtMime(linkedPoster) || 'image/jpeg',
              dev: st.dev,
              ino: st.ino,
              open: async () => open(linkedPoster, constants.O_RDONLY),
            };
          }
        } catch {}
      }
      if (!item.hasPoster) fail('No wallpaper poster', 404);
    }
    if (!poster && item.kind === 'link') {
      const sourcePath = typeof item.sourcePath === 'string' ? item.sourcePath : '';
      if (!sourcePath) fail('原文件已移动或不存在', 404);
      let st;
      try {
        st = await stat(sourcePath, { bigint: true });
      } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') fail('原文件已移动或不存在', 404);
        throw e;
      }
      if (!st.isFile()) fail('原文件已移动或不存在', 404);
      const byteSize = Number(st.size);
      if (!Number.isSafeInteger(byteSize) || byteSize < 1) fail('Invalid wallpaper size', 409);
      return {
        path: sourcePath,
        byteSize,
        mimeType: item.mimeType,
        dev: st.dev,
        ino: st.ino,
        open: async () => {
          try {
            return await open(sourcePath, constants.O_RDONLY);
          } catch (e) {
            if (e.code === 'ENOENT' || e.code === 'ENOTDIR') fail('原文件已移动或不存在', 404);
            throw e;
          }
        },
      };
    }
    const sub = poster ? 'posters' : 'blobs';
    const name = poster ? `${item.id}.jpg` : `${item.sha256}.${item.ext}`;
    let result;
    try {
      result = await safeOpen(sub, name);
    } catch (e) {
      if (e.code === 'ENOENT') fail('Wallpaper file is missing', 404);
      throw e;
    }
    const { path, fh, st } = result;
    await fh.close();
    const byteSize = Number(st.size);
    if (poster ? byteSize > limits.maxPosterBytes : byteSize !== item.byteSize || byteSize > limits.maxSingleBytes) {
      fail('Invalid wallpaper size', 409);
    }
    return {
      path,
      byteSize,
      mimeType: poster ? 'image/jpeg' : item.mimeType,
      dev: st.dev,
      ino: st.ino,
      open: async () => (await safeOpen(sub, name, st)).fh,
    };
  }

  async function deleteFile(sub, name) {
    try {
      const path = join(await checkedDir(sub), name);
      checkFile(await lstat(path));
      await unlink(path);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }

  function meta(raw) {
    const fileName = filename(raw.fileName);
    const ext = declaredExt(fileName);
    if (ext && !own(FORMATS, ext)) fail('Unsupported wallpaper filename extension', 415);
    const mimeExt = declaredMimeExt(raw.mimeType);
    if (mimeExt === null) fail('Unsupported wallpaper MIME type', 415);
    if (raw.slot != null && raw.slot !== '') slotIndex(raw.slot);
    return {
      fileName,
      ext,
      mimeExt,
      label: text(raw.label),
      width: dimension(raw.width),
      height: dimension(raw.height),
      durationSec: duration(raw.durationSec),
      activate: raw.activate !== false,
      slot: raw.slot,
    };
  }

  async function storeBytes(bytes, m, suppliedPoster) {
    const detected = detectWallpaperFormat(bytes, { hintExt: m.ext || m.mimeExt || '' });
    if (!detected) fail('Unsupported or unrecognized wallpaper format', 415);
    let ext = detected;
    if (m.ext && detected !== m.ext) {
      if (isCompatibleExtPair(m.ext, detected)) ext = m.ext;
      else fail('Wallpaper signature does not match its format', 415);
    }
    if (!m.ext && m.mimeExt && detected !== m.mimeExt) {
      if (isCompatibleExtPair(m.mimeExt, detected)) ext = m.mimeExt;
      else fail('Wallpaper signature does not match its MIME type', 415);
    }

    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const id = idFor(sha256);
    const state = await load();
    const existing = state.items.find(i => i.id === id);
    if (existing && (existing.kind === 'link' || existing.sha256 !== sha256)) fail('Wallpaper ID collision', 409);
    if (!existing && (state.items.length >= limits.maxItems || managedBytes(state) + bytes.length > limits.maxTotalBytes)) {
      fail('Wallpaper library quota exceeded', 413);
    }

    let poster =
      suppliedPoster != null && suppliedPoster !== '' ? posterBytes(suppliedPoster, limits.maxPosterBytes) : null;
    const [mediaType, mimeType] = FORMATS[ext];
    const blobName = `${sha256}.${ext}`;
    let wroteBlob = false;
    let blobPath;

    if (!existing) {
      blobPath = await atomicWrite('blobs', blobName, bytes);
      wroteBlob = true;
    } else {
      try {
        blobPath = (await fileInfo(existing)).path;
      } catch (e) {
        if (e.statusCode === 404) {
          blobPath = await atomicWrite('blobs', blobName, bytes);
          wroteBlob = true;
        } else {
          throw e;
        }
      }
    }

    let wrotePoster = false;
    try {
      if (!poster && !existing?.hasPoster && mediaType === 'video' && opts.generatePosters !== false) {
        poster = await extractPoster(blobPath, ext, limits.maxPosterBytes, {
          execFile: opts.execFile || nodeExecFile,
          ffmpegBin: opts.ffmpegBin,
          seekSec: m.durationSec > 10 ? 5 : 0.5,
        });
      }
      if (poster) {
        await atomicWrite('posters', `${id}.jpg`, poster);
        wrotePoster = true;
      }

      const fileName = m.fileName || existing?.fileName || `${id}.${ext}`;
      const width = m.width || existing?.width || 0;
      const height = m.height || existing?.height || 0;
      const item = {
        kind: 'managed',
        id,
        sha256,
        label: m.label || existing?.label || fileName,
        fileName,
        mediaType,
        mimeType,
        ext,
        byteSize: bytes.length,
        width,
        height,
        durationSec: m.durationSec || existing?.durationSec || 0,
        orientation: orientation(width, height),
        hasPoster: !!(poster || existing?.hasPoster),
        pinned: existing?.pinned || false,
        addedAt: existing?.addedAt || Date.now(),
        lastUsedAt: existing?.lastUsedAt || 0,
      };

      if (existing) state.items[state.items.indexOf(existing)] = item;
      else state.items.unshift(item);
      if (m.activate || (m.slot != null && m.slot !== '')) choose(state, id, m.slot, limits.maxHistory);
      await persist(state);
      noteUserAction();
      return { ...snapshot(state), id, item: decorateSnapshotItem(item) };
    } catch (err) {
      if (wroteBlob) await deleteFile('blobs', blobName).catch(() => {});
      if (wrotePoster && !existing?.hasPoster) await deleteFile('posters', `${id}.jpg`).catch(() => {});
      throw err;
    }
  }

  async function readMagicHead(filePath, byteSize) {
    const readLen = Math.min(LINK_MAGIC_READ_BYTES, byteSize);
    const head = Buffer.alloc(readLen);
    let fh;
    try {
      fh = await open(filePath, constants.O_RDONLY);
      let pos = 0;
      while (pos < readLen) {
        const { bytesRead } = await fh.read(head, pos, readLen - pos, pos);
        if (!bytesRead) break;
        pos += bytesRead;
      }
      return head.subarray(0, pos);
    } finally {
      await fh?.close().catch(() => {});
    }
  }

  async function resolveExistingPosterPath(rawPosterPath) {
    const candidate = normalizePosterPath(rawPosterPath);
    if (!candidate) return '';
    try {
      const st = await stat(candidate);
      if (st.isFile() && st.size >= 1) return candidate;
    } catch {}
    return '';
  }

  async function linkLocalFile(
    filePath,
    { label, activate = true, slot, posterPath, sourceTag, skipProbe = false, skipPoster = false } = {}
  ) {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      fail('Expected local file path', 400);
    }
    if (slot != null && slot !== '') slotIndex(slot);
    const resolvedPath = resolve(filePath.trim());
    let st;
    try {
      st = await stat(resolvedPath);
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') fail('原文件已移动或不存在', 404);
      if (e.code === 'EACCES' || e.code === 'EPERM') fail('无权限读取本地文件', 403);
      throw e;
    }
    if (!st.isFile()) fail('目标路径不是普通文件', 400);
    const byteSize = Number(st.size);
    if (!Number.isSafeInteger(byteSize) || byteSize < 1) fail('本地文件为空或无效', 400);

    // Read ONLY the first 4 KiB to validate magic bytes (zero full-file read, unlimited file size).
    let head;
    try {
      head = await readMagicHead(resolvedPath, byteSize);
    } catch (e) {
      if (e.code === 'ENOENT') fail('原文件已移动或不存在', 404);
      if (e.code === 'EACCES' || e.code === 'EPERM') fail('无权限读取本地文件', 403);
      throw e;
    }

    const fileName = filename(resolvedPath);
    const extHint = declaredExt(fileName);
    if (extHint && !own(FORMATS, extHint)) fail('Unsupported wallpaper filename extension', 415);
    const detected = detectWallpaperFormat(head, { hintExt: extHint });
    if (!detected) fail('Unsupported or unrecognized wallpaper format', 415);
    let ext = detected;
    if (extHint && detected !== extHint) {
      if (isCompatibleExtPair(extHint, detected)) ext = extHint;
      else fail('Wallpaper signature does not match its format', 415);
    }

    const [mediaType, mimeType] = FORMATS[ext];
    const id = linkIdFor(resolvedPath);
    const validPosterPath = await resolveExistingPosterPath(posterPath);
    const probed = skipProbe
      ? { width: 0, height: 0, durationSec: 0 }
      : await probeLocalMedia(resolvedPath, {
          execFile: opts.execFile || nodeExecFile,
          ffprobeBin: opts.ffprobeBin,
          ffmpegBin: opts.ffmpegBin,
        });
    const seekSec = probed.durationSec > 10 ? 5 : 0.5;
    let extractedPoster = null;
    if (!validPosterPath && !skipPoster && mediaType === 'video' && opts.generatePosters !== false) {
      extractedPoster = await extractPoster(resolvedPath, ext, limits.maxPosterBytes, {
        execFile: opts.execFile || nodeExecFile,
        ffmpegBin: opts.ffmpegBin,
        seekSec,
        timeoutMs: 10_000,
      });
    }

    return serialize(async () => {
      const state = await load();
      const existing = state.items.find(i => i.id === id);
      if (existing && existing.kind !== 'link') fail('Wallpaper ID collision', 409);
      if (!existing && state.items.length >= limits.maxItems) {
        fail('Wallpaper library item limit reached', 413);
      }

      let wrotePoster = false;
      try {
        if (extractedPoster) {
          await atomicWrite('posters', `${id}.jpg`, extractedPoster);
          wrotePoster = true;
        }
        const width = probed.width || existing?.width || 0;
        const height = probed.height || existing?.height || 0;
        const durationSec = probed.durationSec || existing?.durationSec || 0;
        const cleanLabel = text(label);
        const finalPosterPath = validPosterPath || existing?.posterPath || '';
        const finalSourceTag = text(sourceTag, 64) || existing?.sourceTag || '';
        const item = {
          kind: 'link',
          sourcePath: resolvedPath,
          ...(finalPosterPath ? { posterPath: finalPosterPath } : {}),
          ...(finalSourceTag ? { sourceTag: finalSourceTag } : {}),
          id,
          sha256: '',
          label: cleanLabel || existing?.label || fileName || id,
          fileName: fileName || `${id}.${ext}`,
          mediaType,
          mimeType,
          ext,
          byteSize,
          width,
          height,
          durationSec,
          orientation: orientation(width, height),
          hasPoster: !!(finalPosterPath || extractedPoster || existing?.hasPoster),
          pinned: existing?.pinned || false,
          addedAt: existing?.addedAt || Date.now(),
          lastUsedAt: existing?.lastUsedAt || 0,
        };
        if (existing) state.items[state.items.indexOf(existing)] = item;
        else state.items.unshift(item);
        if (activate !== false || (slot != null && slot !== '')) {
          choose(state, id, slot, limits.maxHistory);
        }
        await persist(state);
        noteUserAction();
        return { ...snapshot(state), id, item: decorateSnapshotItem(item) };
      } catch (err) {
        if (wrotePoster && !existing?.hasPoster) await deleteFile('posters', `${id}.jpg`).catch(() => {});
        throw err;
      }
    });
  }

  async function discoverSteamRoots() {
    const roots = [];
    const pushRoot = raw => {
      if (typeof raw !== 'string' || !raw.trim()) return;
      const norm = resolve(raw.trim().replaceAll('/', '\\'));
      if (!roots.some(r => r.toLowerCase() === norm.toLowerCase()) && safePathExists(norm)) {
        roots.push(norm);
      }
    };
    if (process.platform === 'win32') {
      const regRes = await runExecFile(
        opts.execFile || nodeExecFile,
        'reg',
        ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
        { windowsHide: true, timeout: 4000, encoding: 'utf8' }
      );
      if (!regRes.err && regRes.stdout) {
        const m = /SteamPath\s+REG_\w+\s+(.+)/i.exec(String(regRes.stdout));
        if (m?.[1]) pushRoot(m[1]);
      }
      if (!roots.length) {
        const psRes = await runExecFile(
          opts.execFile || nodeExecFile,
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', "(Get-ItemProperty -Path 'HKCU:\\Software\\Valve\\Steam' -Name SteamPath -ErrorAction SilentlyContinue).SteamPath"],
          { windowsHide: true, timeout: 4000, encoding: 'utf8' }
        );
        if (!psRes.err && psRes.stdout) pushRoot(String(psRes.stdout));
      }
      for (const fb of STEAM_FALLBACK_ROOTS) pushRoot(fb);
    }

    const libraryRoots = [...roots];
    for (const steamRoot of roots) {
      const vdfPath = join(steamRoot, 'steamapps', 'libraryfolders.vdf');
      if (!safePathExists(vdfPath)) continue;
      try {
        const content = await readFile(vdfPath, 'utf8');
        const re = /"path"\s+"([^"]+)"/gi;
        let match;
        while ((match = re.exec(content)) !== null) {
          const decoded = match[1].replaceAll('\\\\', '\\').replaceAll('/', '\\');
          const norm = resolve(decoded);
          if (!libraryRoots.some(r => r.toLowerCase() === norm.toLowerCase()) && safePathExists(norm)) {
            libraryRoots.push(norm);
          }
        }
      } catch {}
    }
    return libraryRoots;
  }

  async function scanSteamMediaDirectory(baseDir, sourceTag) {
    const items = [];
    let skippedSceneCount = 0;
    let skippedMissingCount = 0;
    if (!baseDir || !safePathExists(baseDir)) {
      return { items, skippedSceneCount, skippedMissingCount };
    }
    let entries;
    try {
      entries = await readdir(baseDir, { withFileTypes: true });
    } catch {
      return { items, skippedSceneCount, skippedMissingCount };
    }
    const subdirs = entries.filter(e => e.isDirectory()).map(e => join(baseDir, e.name));
    const BATCH = 16;
    for (let i = 0; i < subdirs.length; i += BATCH) {
      const slice = subdirs.slice(i, i + BATCH);
      const results = await Promise.all(
        slice.map(async dirPath => {
          const projPath = join(dirPath, 'project.json');
          if (!safePathExists(projPath)) return null;
          let proj;
          try {
            const raw = (await readFile(projPath, 'utf8')).replace(/^\uFEFF/, '');
            proj = JSON.parse(raw);
          } catch {
            return null;
          }
          if (!proj || typeof proj !== 'object') return null;
          const projType = String(proj.type || '').trim().toLowerCase();
          const relFile = typeof proj.file === 'string' ? proj.file.trim() : '';
          if (projType === 'scene' || projType === 'web' || projType === 'application') {
            return { skipped: 'scene' };
          }
          if (!relFile) {
            return { skipped: 'scene' };
          }
          const fileExt = declaredExt(relFile);
          if (['pkg', 'json', 'html', 'htm', 'exe'].includes(fileExt) || !fileExt || !own(FORMATS, fileExt)) {
            return { skipped: 'scene' };
          }
          const mediaPath = resolve(dirPath, relFile);
          let st;
          try {
            st = await stat(mediaPath);
          } catch {
            return { skipped: 'missing' };
          }
          if (!st.isFile() || !Number.isSafeInteger(Number(st.size)) || Number(st.size) < 1) {
            return { skipped: 'missing' };
          }
          const byteSize = Number(st.size);
          let head;
          try {
            head = await readMagicHead(mediaPath, byteSize);
          } catch {
            return { skipped: 'missing' };
          }
          const detected = detectWallpaperFormat(head, { hintExt: fileExt });
          if (!detected) return { skipped: 'scene' };
          let ext = detected;
          if (detected !== fileExt) {
            if (isCompatibleExtPair(fileExt, detected)) ext = fileExt;
            else return { skipped: 'scene' };
          }
          const [mediaType, mimeType] = FORMATS[ext];

          let posterPath = '';
          const previewCandidates = [
            typeof proj.preview === 'string' && proj.preview.trim() ? proj.preview.trim() : '',
            'preview.jpg',
            'preview.gif',
            'preview.png',
            'preview.webp',
          ].filter(Boolean);
          for (const relPreview of previewCandidates) {
            const found = await resolveExistingPosterPath(resolve(dirPath, relPreview));
            if (found) {
              posterPath = found;
              break;
            }
          }

          const fileName = filename(mediaPath);
          const label = text(proj.title) || fileName;
          return {
            item: {
              id: linkIdFor(mediaPath),
              mediaPath,
              normalizedKey: mediaPath.toLowerCase(),
              label,
              fileName,
              ext,
              mediaType,
              mimeType,
              byteSize,
              posterPath,
              sourceTag,
            },
          };
        })
      );
      for (const r of results) {
        if (!r) continue;
        if (r.skipped === 'scene') skippedSceneCount++;
        else if (r.skipped === 'missing') skippedMissingCount++;
        else if (r.item) items.push(r.item);
      }
    }
    return { items, skippedSceneCount, skippedMissingCount };
  }

  async function importSteamWallpaperEngine({ includePlaylists = true, steamPath } = {}) {
    const libraryRoots = steamPath ? [resolve(steamPath)] : await discoverSteamRoots();
    let wallpaperEngineDir = '';
    let workshopDir = '';
    let myProjectsDir = '';
    let configJsonPath = '';

    for (const root of libraryRoots) {
      const weCandidate = join(root, 'steamapps', 'common', 'wallpaper_engine');
      if (!wallpaperEngineDir && safePathExists(weCandidate)) wallpaperEngineDir = weCandidate;
      const wsCandidate = join(root, 'steamapps', 'workshop', 'content', '431960');
      if (!workshopDir && safePathExists(wsCandidate)) workshopDir = wsCandidate;
    }
    if (wallpaperEngineDir) {
      const cfgCand = join(wallpaperEngineDir, 'config.json');
      if (safePathExists(cfgCand)) configJsonPath = cfgCand;
      const mpCand = join(wallpaperEngineDir, 'projects', 'myprojects');
      if (safePathExists(mpCand)) myProjectsDir = mpCand;
    }
    if (!workshopDir && !myProjectsDir) {
      fail('未检测到 Steam Wallpaper Engine 安装目录', 404);
    }

    const [wsScan, mpScan] = await Promise.all([
      scanSteamMediaDirectory(workshopDir, 'steam-workshop'),
      scanSteamMediaDirectory(myProjectsDir, 'steam-myprojects'),
    ]);
    const scanned = [...wsScan.items, ...mpScan.items];
    const skippedSceneCount = wsScan.skippedSceneCount + mpScan.skippedSceneCount;
    const skippedMissingCount = wsScan.skippedMissingCount + mpScan.skippedMissingCount;

    let steamConfig = null;
    if (includePlaylists && configJsonPath && safePathExists(configJsonPath)) {
      try {
        const raw = (await readFile(configJsonPath, 'utf8')).replace(/^\uFEFF/, '');
        steamConfig = JSON.parse(raw);
      } catch {}
    }

    return serialize(async () => {
      const state = await load();
      const nowTs = Date.now();
      const existingById = new Map(state.items.map(i => [i.id, i]));
      const pathToId = new Map();
      for (const item of state.items) {
        if (item.kind === 'link' && item.sourcePath) {
          pathToId.set(resolve(item.sourcePath).toLowerCase(), item.id);
        }
      }

      let addedCount = 0;
      let updatedCount = 0;
      const myProjectIds = [];

      for (const c of scanned) {
        const existing = existingById.get(c.id);
        if (existing) {
          if (existing.kind !== 'link') continue;
          existing.sourcePath = c.mediaPath;
          existing.byteSize = c.byteSize;
          if (c.posterPath) {
            existing.posterPath = c.posterPath;
            existing.hasPoster = true;
          }
          if (c.sourceTag) existing.sourceTag = c.sourceTag;
          if (!existing.label || existing.label === existing.fileName) {
            existing.label = c.label;
          }
          updatedCount++;
        } else {
          if (state.items.length >= limits.maxItems) continue;
          const created = {
            kind: 'link',
            sourcePath: c.mediaPath,
            ...(c.posterPath ? { posterPath: c.posterPath } : {}),
            sourceTag: c.sourceTag,
            id: c.id,
            sha256: '',
            label: c.label,
            fileName: c.fileName,
            mediaType: c.mediaType,
            mimeType: c.mimeType,
            ext: c.ext,
            byteSize: c.byteSize,
            width: 0,
            height: 0,
            durationSec: 0,
            orientation: 'square',
            hasPoster: Boolean(c.posterPath),
            pinned: false,
            addedAt: nowTs,
            lastUsedAt: 0,
          };
          state.items.push(created);
          existingById.set(created.id, created);
          addedCount++;
        }
        pathToId.set(c.normalizedKey, c.id);
        if (c.sourceTag === 'steam-myprojects' && !myProjectIds.includes(c.id)) {
          myProjectIds.push(c.id);
        }
      }

      let playlistsImported = 0;
      let activeSteamPl = null;

      if (includePlaylists) {
        const mapPlaylistPaths = rawItems => {
          const out = [];
          const seen = new Set();
          for (const rawPath of Array.isArray(rawItems) ? rawItems : []) {
            if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
            const norm = resolve(rawPath.trim().replaceAll('/', '\\')).toLowerCase();
            const mappedId = pathToId.get(norm);
            if (mappedId && !seen.has(mappedId)) {
              seen.add(mappedId);
              out.push(mappedId);
            }
          }
          return out;
        };

        const upsertSavedPlaylist = ({ name, itemIds, favorite = false }) => {
          const cleanName = text(name, 120);
          if (!cleanName || !itemIds.length) return null;
          let target = state.playlists.find(p => p.name.trim() === cleanName);
          if (target) {
            target.itemIds = [...itemIds];
            target.updatedAt = nowTs;
            if (favorite) target.favorite = true;
          } else {
            target = {
              id: 'pl_' + randomBytes(6).toString('hex'),
              name: cleanName,
              itemIds: [...itemIds],
              favorite: Boolean(favorite),
              createdAt: nowTs,
              updatedAt: nowTs,
            };
            state.playlists.push(target);
          }
          playlistsImported++;
          return target;
        };

        if (steamConfig && typeof steamConfig === 'object') {
          const profileEntries = Object.entries(steamConfig).filter(
            ([k, v]) => !k.startsWith('?') && v && typeof v === 'object' && v.general?.wallpaperconfig
          );
          const envUser = String(process.env.USERNAME || '').trim().toLowerCase();
          const chosenEntry =
            (envUser && profileEntries.find(([k]) => k.toLowerCase() === envUser)) ||
            profileEntries.find(([, v]) => Array.isArray(v.general?.playlists) && v.general.playlists.length > 0) ||
            profileEntries[0];

          if (chosenEntry) {
            const profileObj = chosenEntry[1];
            const selectedWallpapers = profileObj?.general?.wallpaperconfig?.selectedwallpapers;
            const activeRawNames = new Set();
            if (selectedWallpapers && typeof selectedWallpapers === 'object') {
              const monitorKeys = Object.keys(selectedWallpapers).sort();
              for (const monKey of monitorKeys) {
                const pl = selectedWallpapers[monKey]?.playlist;
                if (!pl || !Array.isArray(pl.items) || !pl.items.length) continue;
                const mapped = mapPlaylistPaths(pl.items);
                if (!mapped.length) continue;
                const rawName = text(pl.name, 80) || monKey;
                activeRawNames.add(rawName.toLowerCase());
                const saved = upsertSavedPlaylist({
                  name: `Steam: ${rawName} (当前)`,
                  itemIds: mapped,
                  favorite: true,
                });
                if (!activeSteamPl && saved) activeSteamPl = saved;
              }
            }

            const savedList = Array.isArray(profileObj?.general?.playlists) ? profileObj.general.playlists : [];
            for (const pl of savedList) {
              if (!pl || !Array.isArray(pl.items) || !pl.items.length) continue;
              const mapped = mapPlaylistPaths(pl.items);
              if (!mapped.length) continue;
              const rawName = text(pl.name, 80);
              if (!rawName) continue;
              const displayName = activeRawNames.has(rawName.toLowerCase())
                ? `Steam: ${rawName} (已保存)`
                : `Steam: ${rawName}`;
              upsertSavedPlaylist({
                name: displayName,
                itemIds: mapped,
                favorite: false,
              });
            }
          }
        }

        if (myProjectIds.length > 0) {
          upsertSavedPlaylist({
            name: 'Steam: 自建视频 (myprojects)',
            itemIds: myProjectIds,
            favorite: true,
          });
        }

        state.playlists = sortPlaylistsForDisplay(state.playlists);

        if (state.activePlaylistIds.length === 0 && activeSteamPl && activeSteamPl.itemIds.length > 0) {
          state.activePlaylistIds = [...activeSteamPl.itemIds];
          state.activePlaylistId = activeSteamPl.id;
        }
      }

      await persist(state);
      noteUserAction();
      return {
        ok: true,
        addedCount,
        updatedCount,
        skippedSceneCount,
        skippedMissingCount,
        playlistsImported,
        totalLibraryCount: state.items.length,
        state: snapshot(state),
      };
    });
  }

  async function linkLocalFiles(filePaths, linkOpts = {}) {
    const rawList = Array.isArray(filePaths) ? filePaths : typeof filePaths === 'string' ? [filePaths] : [];
    const list = [...new Set(rawList.filter(p => typeof p === 'string' && p.trim()).map(p => p.trim()))];
    const imported = [];
    const errors = [];
    const hasSlot = linkOpts.slot != null && linkOpts.slot !== '';
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      try {
        const res = await linkLocalFile(p, {
          label: list.length === 1 ? linkOpts.label : undefined,
          activate: hasSlot ? false : linkOpts.activate !== false,
          slot: hasSlot && i === 0 ? linkOpts.slot : undefined,
        });
        imported.push(res.item);
      } catch (err) {
        errors.push({ path: p, error: String(err?.message || '链接失败') });
      }
    }
    const state = snapshot(await load());
    return { ok: true, imported, errors, state };
  }

  function web({ action, url, title, bookmarkId, favorite, useSmartEmbed, mode, activate } = {}) {
    return mutate(s => {
      const now = Date.now();
      if (action === 'navigate' || action === 'saveBookmark') {
        const href = userWebUrl(url);
        if (!href) fail('无效的网页地址（仅支持 http:// 或 https://）');
        const label = text(title, 200) || webHost(href);
        const matching = s.webBookmarks.find(b => b.url === href);
        if (action === 'navigate') {
          s.webUrl = href;
          if (activate !== false) s.backdropMode = 'web';
          if (typeof useSmartEmbed === 'boolean') s.webUseSmartEmbed = useSmartEmbed;
          s.webHistory = [{ url: href, title: label, visitedAt: now }, ...s.webHistory.filter(h => h.url !== href)].slice(0, WEB_HISTORY_MAX);
          if (matching) matching.lastUsedAt = now;
        } else {
          const existing = s.webBookmarks.find(b => b.id === bookmarkId) || matching;
          const bookmark = {
            id: existing?.id || 'wb_' + randomBytes(8).toString('hex'),
            url: href, title: label, favorite: Boolean(favorite),
            addedAt: existing?.addedAt ?? now, lastUsedAt: existing?.lastUsedAt ?? 0,
          };
          s.webBookmarks = [bookmark, ...s.webBookmarks.filter(b => b.id !== bookmark.id && b.url !== href)].slice(0, WEB_BOOKMARKS_MAX);
        }
      } else if (action === 'setMode') {
        s.backdropMode = mode === 'web' ? 'web' : 'wallpaper';
      } else if (action === 'clearHistory') {
        s.webHistory = [];
      } else if (action === 'deleteHistory') {
        const href = userWebUrl(url);
        if (!href || !s.webHistory.some(h => h.url === href)) fail('找不到这条浏览记录', 404);
        s.webHistory = s.webHistory.filter(h => h.url !== href);
      } else if (['deleteBookmark', 'renameBookmark', 'toggleBookmarkFavorite'].includes(action)) {
        const bookmark = s.webBookmarks.find(b => b.id === bookmarkId);
        if (!bookmark) fail('找不到网页书签', 404);
        if (action === 'deleteBookmark') s.webBookmarks = s.webBookmarks.filter(b => b !== bookmark);
        else if (action === 'renameBookmark') bookmark.title = text(title, 200) || webHost(bookmark.url);
        else bookmark.favorite = !bookmark.favorite;
      } else fail('无效的网页操作');
    });
  }

  function release(uploadId) {
    const session = uploads.get(uploadId);
    if (session) {
      clearTimeout(session.timer);
      inFlightBytes = Math.max(0, inFlightBytes - session.offset);
      uploads.delete(uploadId);
    }
  }
  function requireUpload(id) {
    return uploads.get(id) ?? fail('Upload not found or expired', 404);
  }
  const getInfo = async (id, poster) => fileInfo(requireItem(await load(), id), poster);

  return {
    limits,
    directory,
    indexPath,
    watchExternal,
    getState: async () => snapshot(await load()),
    updateConfig: patch => mutate(s => Object.assign(s, config(patch, s, { strict: true }))),
    web,
    select: (id, { slot } = {}) => mutate(s => choose(s, id, slot, limits.maxHistory)),
    swapPrevious: () =>
      mutate(s => {
        if (s.previousId) choose(s, s.previousId, undefined, limits.maxHistory);
      }),
    // Prev/next walk the active playlist when there is one (it is the play queue),
    // otherwise the whole library.
    step: direction =>
      mutate(s => {
        if (!['prev', 'next', 'random'].includes(direction)) fail('Invalid step direction');
        const known = new Set(s.items.map(i => i.id));
        const queued = (s.activePlaylistIds || []).filter(id => known.has(id));
        const ids = queued.length ? queued : s.items.map(i => i.id);
        const n = ids.length;
        if (!n) return;
        const at = ids.indexOf(s.activeId);
        const next =
          at < 0
            ? direction === 'prev'
              ? n - 1
              : direction === 'random'
                ? randomInt(n)
                : 0
            : (at + (direction === 'prev' ? n - 1 : direction === 'next' || n === 1 ? 1 : randomInt(1, n))) % n;
        choose(s, ids[next], undefined, limits.maxHistory);
      }),
    rotateOnce: ({ now, force = false } = {}) =>
      serialize(async () => {
        const s = await load();
        if (s.backdropMode === 'web') {
          // Web backdrop is playing: auto-rotate is a safe no-op until the user switches back.
          return { rotated: false, state: snapshot(s) };
        }
        if (force ? !s.enabled : (!s.enabled || !s.autoRotateEnabled || s.paused)) {
          return { rotated: false, state: snapshot(s) };
        }
        const pool = resolveRotatePool(s);
        if (pool.length < 2) {
          return { rotated: false, state: snapshot(s) };
        }
        const ts = Number.isSafeInteger(now) && now >= 0 ? now : Date.now();
        const poolIds = pool.map(i => i.id);
        if (s.layoutMode === 'triptych-multi') {
          const cur = Array.from({ length: 3 }, (_, i) => s.triptychSlots[i] || '');
          if (s.autoRotateOrder === 'random') {
            const next3 = nextRandomTriptych(cur, poolIds);
            const prevSet = new Set(cur.filter(Boolean));
            const uniqueNext = [...new Set(next3)];
            const introduced = uniqueNext.filter(id => !prevSet.has(id));
            s.triptychSlots = next3;
            recordUsed(s, introduced.length ? introduced : uniqueNext, limits.maxHistory, ts);
          } else {
            const { slots, nextId } = nextSequentialTriptych(cur, poolIds);
            const introduced = [];
            if (!cur[1] && slots[0]) introduced.push(slots[0]);
            if (!cur[2] && slots[1] && slots[1] !== slots[0]) introduced.push(slots[1]);
            const filtered = introduced.filter(id => id !== nextId);
            filtered.push(nextId);
            s.triptychSlots = slots;
            recordUsed(s, filtered, limits.maxHistory, ts);
          }
        } else if (s.autoRotateOrder === 'random') {
          const candidates = poolIds.filter(id => id !== s.activeId);
          const nextId = candidates[randomInt(candidates.length)];
          choose(s, nextId, undefined, limits.maxHistory, ts);
        } else {
          const at = poolIds.indexOf(s.activeId);
          const nextId = poolIds[at >= 0 ? (at + 1) % poolIds.length : 0];
          choose(s, nextId, undefined, limits.maxHistory, ts);
        }
        await persist(s);
        return { rotated: true, state: snapshot(s) };
      }),
    getLastUserActionAt: () => lastUserActionAt,
    noteActivity: now => noteUserAction(now),
    updateSlots: ({ action, slots, from, to, direction } = {}) =>
      mutate(s => {
        const a = s.triptychSlots;
        if (action === 'set') {
          if (!Array.isArray(slots) || slots.length !== 3) fail('Expected three triptych slots');
          s.triptychSlots = slots.map(id => (id == null || id === '' ? '' : requireItem(s, id).id));
        } else if (action === 'swap') {
          const i = slotIndex(from);
          const j = slotIndex(to);
          [a[i], a[j]] = [a[j], a[i]];
        } else if (action === 'rotate' && ['left', 'prev', 'right', 'next'].includes(direction)) {
          if (direction === 'left' || direction === 'prev') a.push(a.shift());
          else a.unshift(a.pop());
        } else if (action === 'fillFromActive') {
          s.triptychSlots = Array(3).fill(s.activeId);
        } else {
          fail('Invalid triptych operation');
        }
      }),
    reorder: ({ orderedIds, idA, idB } = {}) =>
      mutate(s => {
        if (Array.isArray(orderedIds)) {
          if (orderedIds.length !== s.items.length || new Set(orderedIds).size !== orderedIds.length) {
            fail('Expected each wallpaper exactly once');
          }
          s.items = orderedIds.map(id => requireItem(s, id));
        } else {
          const a = s.items.indexOf(requireItem(s, idA));
          const b = s.items.indexOf(requireItem(s, idB));
          [s.items[a], s.items[b]] = [s.items[b], s.items[a]];
        }
      }),
    updateItem: (id, patch = {}) =>
      mutate(s => {
        const item = requireItem(s, id);
        if (typeof patch.label === 'string') item.label = text(patch.label) || item.fileName || item.id;
        if (typeof patch.pinned === 'boolean') item.pinned = patch.pinned;
      }),
    removeItem: id =>
      serialize(async () => {
        const s = await load();
        const item = requireItem(s, id);
        const at = s.items.indexOf(item);
        s.items.splice(at, 1);
        s.history = s.history.filter(i => i !== id);
        s.triptychSlots = s.triptychSlots.map(i => (i === id ? '' : i));
        s.activePlaylistIds = (s.activePlaylistIds || []).filter(i => i !== id);
        if (Array.isArray(s.playlists)) {
          for (const pl of s.playlists) {
            if (Array.isArray(pl.itemIds)) {
              pl.itemIds = pl.itemIds.filter(i => i !== id);
            }
          }
        }
        if (s.activeId === id) s.activeId = s.items[at % (s.items.length || 1)]?.id || '';
        if (s.previousId === id || s.previousId === s.activeId) s.previousId = '';
        await persist(s);
        noteUserAction();
        // NEVER touch sourcePath or posterPath for linked local files; only remove managed blob and managed poster!
        if (item.kind !== 'link' && item.sha256) {
          await deleteFile('blobs', `${item.sha256}.${item.ext}`);
        }
        await deleteFile('posters', `${id}.jpg`);
        return snapshot(s);
      }),
    playlist: ({ action, itemId, direction, orderedIds, name, playlistId, favorite, activate = true } = {}) =>
      mutate(s => {
        if (!Array.isArray(s.activePlaylistIds)) s.activePlaylistIds = [];
        if (!Array.isArray(s.playlists)) s.playlists = [];
        const nowTs = Date.now();
        if (action === 'toggleItem') {
          const id = requireItem(s, itemId).id;
          const idx = s.activePlaylistIds.indexOf(id);
          if (idx >= 0) s.activePlaylistIds.splice(idx, 1);
          else s.activePlaylistIds.unshift(id);
        } else if (action === 'addItem') {
          const id = requireItem(s, itemId).id;
          if (!s.activePlaylistIds.includes(id)) s.activePlaylistIds.unshift(id);
        } else if (action === 'removeItem') {
          s.activePlaylistIds = s.activePlaylistIds.filter(id => id !== itemId);
        } else if (action === 'moveItem') {
          const idx = s.activePlaylistIds.indexOf(itemId);
          if (idx < 0) return;
          if (direction === 'left' || direction === 'prev') {
            if (idx > 0) {
              [s.activePlaylistIds[idx - 1], s.activePlaylistIds[idx]] = [s.activePlaylistIds[idx], s.activePlaylistIds[idx - 1]];
            }
          } else if (direction === 'right' || direction === 'next') {
            if (idx < s.activePlaylistIds.length - 1) {
              [s.activePlaylistIds[idx + 1], s.activePlaylistIds[idx]] = [s.activePlaylistIds[idx], s.activePlaylistIds[idx + 1]];
            }
          } else {
            fail('Invalid playlist move direction');
          }
        } else if (action === 'reorder') {
          if (!Array.isArray(orderedIds)) fail('Expected orderedIds array');
          const valid = [];
          const seen = new Set();
          for (const id of orderedIds) {
            if (seen.has(id)) continue;
            requireItem(s, id);
            seen.add(id);
            valid.push(id);
          }
          s.activePlaylistIds = valid;
        } else if (action === 'clear') {
          s.activePlaylistIds = [];
          s.activePlaylistId = '';
        } else if (action === 'save') {
          const cleanName = text(name, 120);
          if (!cleanName) fail('请输入播放列表名称');
          const validIds = [...new Set(s.activePlaylistIds.filter(id => s.items.some(i => i.id === id)))];
          let target =
            (playlistId && s.playlists.find(p => p.id === playlistId)) ||
            s.playlists.find(p => p.name.trim() === cleanName);
          if (target) {
            target.name = cleanName;
            target.itemIds = validIds;
            target.updatedAt = nowTs;
            if (typeof favorite === 'boolean') target.favorite = favorite;
          } else {
            target = {
              id: 'pl_' + randomBytes(6).toString('hex'),
              name: cleanName,
              itemIds: validIds,
              favorite: favorite === true,
              createdAt: nowTs,
              updatedAt: nowTs,
            };
            s.playlists.push(target);
          }
          s.playlists = sortPlaylistsForDisplay(s.playlists);
          s.activePlaylistId = target.id;
        } else if (action === 'load') {
          const pl = s.playlists.find(p => p.id === playlistId);
          if (!pl) fail('未找到指定播放列表', 404);
          const validIds = [...new Set(pl.itemIds.filter(id => s.items.some(i => i.id === id)))];
          s.activePlaylistIds = validIds;
          s.activePlaylistId = pl.id;
          if (activate !== false && validIds.length > 0) {
            if (s.layoutMode === 'triptych-multi') {
              const first3 = [
                validIds[0],
                validIds[1 % validIds.length],
                validIds[2 % validIds.length],
              ];
              s.triptychSlots = first3;
              choose(s, validIds[0], undefined, limits.maxHistory, nowTs);
              recordUsed(s, [...new Set(first3.slice(1))], limits.maxHistory, nowTs);
            } else {
              choose(s, validIds[0], undefined, limits.maxHistory, nowTs);
            }
          }
        } else if (action === 'deleteSaved') {
          const idx = s.playlists.findIndex(p => p.id === playlistId);
          if (idx < 0) fail('未找到指定播放列表', 404);
          s.playlists.splice(idx, 1);
          if (s.activePlaylistId === playlistId) s.activePlaylistId = '';
        } else if (action === 'renameSaved') {
          const pl = s.playlists.find(p => p.id === playlistId);
          if (!pl) fail('未找到指定播放列表', 404);
          const cleanName = text(name, 120);
          if (!cleanName) fail('请输入播放列表名称');
          pl.name = cleanName;
          pl.updatedAt = nowTs;
        } else if (action === 'toggleFavorite') {
          const pl = s.playlists.find(p => p.id === playlistId);
          if (!pl) fail('未找到指定播放列表', 404);
          pl.favorite = !pl.favorite;
          pl.updatedAt = nowTs;
          s.playlists = sortPlaylistsForDisplay(s.playlists);
        } else {
          fail('Invalid playlist action');
        }
      }),
    importSteamWallpaperEngine,
    clearHistory: () =>
      mutate(s => {
        s.history = [];
      }),
    importBuffer: async (raw = {}) => {
      const m = meta(raw);
      const bytes =
        raw.bytes != null
          ? boundedBytes(raw.bytes, limits.maxSingleBytes, 'wallpaper', false)
          : boundedBytes(raw.base64, limits.maxSingleBytes, 'wallpaper', true);
      return serialize(() => storeBytes(bytes, m, raw.posterBytes ?? raw.posterBase64));
    },
    linkLocalFile,
    linkLocalFiles,
    importBegin: async (raw = {}) => {
      const m = meta(raw);
      const declaredSize = raw.byteSize !== undefined ? raw.byteSize : raw.size;
      if (declaredSize !== undefined) {
        if (!Number.isSafeInteger(declaredSize) || declaredSize < 1) fail('Expected positive byteSize');
        if (declaredSize > limits.maxSingleBytes || declaredSize > limits.maxTotalBytes) {
          fail('Wallpaper exceeds byte limit', 413);
        }
      }
      if (uploads.size >= MAX_CONCURRENT_UPLOADS) fail('Too many concurrent wallpaper uploads', 429);
      const uploadId = randomUUID();
      const timer = setTimeout(() => release(uploadId), UPLOAD_TTL_MS);
      timer.unref();
      uploads.set(uploadId, { timer, m, declaredSize: declaredSize ?? null, chunks: [], offset: 0 });
      return { ok: true, uploadId, chunkSize: limits.chunkSize };
    },
    importChunk: async ({ uploadId, offset, base64 } = {}) => {
      const u = requireUpload(uploadId);
      if (offset !== undefined && offset !== u.offset) fail('Invalid upload offset', 409);
      const chunk = boundedBytes(base64, limits.chunkSize, 'chunk', true);
      const nextOffset = u.offset + chunk.length;
      if (u.declaredSize != null && nextOffset > u.declaredSize) fail('Upload exceeds declared byteSize', 413);
      if (nextOffset > limits.maxSingleBytes || nextOffset > limits.maxTotalBytes) {
        fail('Wallpaper exceeds byte limit', 413);
      }
      if (inFlightBytes + chunk.length > maxInFlightUploadBytes) {
        fail('Too many bytes in concurrent wallpaper uploads', 429);
      }
      u.chunks.push(chunk);
      u.offset = nextOffset;
      inFlightBytes += chunk.length;
      u.timer.refresh();
      return { ok: true, offset: u.offset };
    },
    importCommit: async ({ uploadId, posterBase64, posterBytes: pBytes } = {}) => {
      const u = requireUpload(uploadId);
      if (u.declaredSize != null && u.offset !== u.declaredSize) fail('Incomplete wallpaper upload', 409);
      if (u.offset < 1) fail('Missing wallpaper bytes');
      release(uploadId);
      const bytes = u.chunks.length === 1 ? u.chunks[0] : Buffer.concat(u.chunks, u.offset);
      return serialize(() => storeBytes(bytes, u.m, pBytes ?? posterBase64));
    },
    savePoster: (id, input) =>
      mutate(async s => {
        const i = requireItem(s, id);
        await atomicWrite('posters', `${id}.jpg`, posterBytes(input, limits.maxPosterBytes));
        i.hasPoster = true;
      }),
    readMediaMeta: async id => {
      const info = await getInfo(id, false);
      return { ok: true, id, mimeType: info.mimeType, byteSize: info.byteSize, chunkSize: limits.chunkSize };
    },
    readMediaChunk: async (id, offset, length = limits.chunkSize) => {
      const info = await getInfo(id, false);
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > info.byteSize ||
        !Number.isSafeInteger(length) ||
        length < 1 ||
        length > limits.chunkSize
      ) {
        fail('Invalid read range', 416);
      }
      const len = Math.min(length, info.byteSize - offset);
      if (len === 0) return { ok: true, id, offset, byteLength: 0, base64: '' };
      const buf = Buffer.alloc(len);
      const fh = await info.open();
      try {
        let pos = 0;
        while (pos < buf.length) {
          const { bytesRead } = await fh.read(buf, pos, buf.length - pos, offset + pos);
          if (!bytesRead) fail('Unexpected end of wallpaper', 409);
          pos += bytesRead;
        }
        return { ok: true, id, offset, byteLength: buf.length, base64: buf.toString('base64') };
      } finally {
        await fh.close();
      }
    },
    readPosterBase64: async id => {
      const i = requireItem(await load(), id);
      if (!i.hasPoster && !i.posterPath) return { ok: true, id, mimeType: 'image/jpeg', base64: '' };
      let info;
      try {
        info = await fileInfo(i, true);
      } catch (e) {
        if (e.statusCode === 404) return { ok: true, id, mimeType: 'image/jpeg', base64: '' };
        throw e;
      }
      const fh = await info.open();
      try {
        return { ok: true, id, mimeType: info.mimeType || 'image/jpeg', base64: (await fh.readFile()).toString('base64') };
      } finally {
        await fh.close();
      }
    },
    getMediaFileInfo: id => getInfo(id, false),
    getPosterFileInfo: id => getInfo(id, true),
  };
}

export function createWallpaperAutoRotator(store, { onRotate, clock, isEnabled } = {}) {
  const getNow = () =>
    typeof clock === 'function'
      ? clock()
      : typeof clock?.now === 'function'
        ? clock.now()
        : Date.now();
  const scheduleTimer = (fn, ms) =>
    typeof clock?.setTimeout === 'function' ? clock.setTimeout(fn, ms) : setTimeout(fn, ms);
  const cancelTimer = id =>
    typeof clock?.clearTimeout === 'function' ? clock.clearTimeout(id) : clearTimeout(id);

  let disposed = false;
  let timer = null;
  let nextRotateAt = 0;
  let lastUserActionAt = 0;
  let lastState = null;
  let generation = 0;
  let inFlight = false;

  function clearScheduled() {
    if (timer != null) {
      cancelTimer(timer);
      timer = null;
    }
    nextRotateAt = 0;
  }

  function resolveIntervalSec(state) {
    const raw = Number(state?.autoRotateIntervalSec);
    if (!Number.isFinite(raw)) return DEFAULTS.autoRotateIntervalSec;
    return Math.round(Math.max(RANGES.autoRotateIntervalSec[0], Math.min(RANGES.autoRotateIntervalSec[1], raw)));
  }

  async function tick(expectedGen) {
    if (disposed || expectedGen !== generation || inFlight) return;
    try {
      if (typeof isEnabled === 'function' && (await isEnabled()) === false) {
        clearScheduled();
        return;
      }
    } catch {
      return;
    }
    inFlight = true;
    try {
      const result = await store.rotateOnce({ now: getNow() });
      if (disposed || expectedGen !== generation) return;
      const nextState = result?.state || null;
      if (nextState) {
        applyState(nextState, { recordUserAction: false });
      }
      if (result?.rotated && typeof onRotate === 'function') {
        try {
          await onRotate(nextState);
        } catch {}
      }
    } catch {
      if (!disposed && expectedGen === generation) {
        try {
          const current = await store.getState();
          if (!disposed && expectedGen === generation) {
            applyState(current, { recordUserAction: false });
          }
        } catch {}
      }
    } finally {
      inFlight = false;
    }
  }

  function applyState(state, { recordUserAction = false } = {}) {
    if (disposed) {
      clearScheduled();
      return 0;
    }
    clearScheduled();
    if (state && typeof state === 'object') lastState = state;
    if (recordUserAction) lastUserActionAt = getNow();
    if (typeof isEnabled === 'function' && isEnabled() === false) return 0;
    if (!state || typeof state !== 'object') return 0;
    const items = Array.isArray(state.items) ? state.items : [];
    const scope = ENUMS.autoRotateScope.includes(state.autoRotateScope) ? state.autoRotateScope : 'auto';
    const plCount = Array.isArray(state.activePlaylistIds) ? state.activePlaylistIds.length : 0;
    if (
      !state.enabled ||
      !state.autoRotateEnabled ||
      state.paused ||
      state.backdropMode === 'web' ||
      items.length < 2 ||
      (scope === 'playlist' && plCount < 2)
    ) {
      return 0;
    }
    const delayMs = resolveIntervalSec(state) * 1000;
    const myGen = generation;
    nextRotateAt = getNow() + delayMs;
    timer = scheduleTimer(() => {
      if (disposed || myGen !== generation) return;
      timer = null;
      nextRotateAt = 0;
      return tick(myGen);
    }, delayMs);
    timer?.unref?.();
    return nextRotateAt;
  }

  function sync(state, { recordUserAction = true } = {}) {
    if (disposed) return 0;
    const myGen = ++generation;
    if (state && typeof state === 'object') {
      return applyState(state, { recordUserAction });
    }
    return Promise.resolve()
      .then(() => store.getState())
      .then(current => {
        if (disposed || myGen !== generation) return 0;
        return applyState(current, { recordUserAction: false });
      })
      .catch(() => 0);
  }

  function onActivity(state) {
    if (disposed) return 0;
    if (state && typeof state === 'object') {
      return sync(state, { recordUserAction: true });
    }
    if (lastState) {
      return sync(lastState, { recordUserAction: true });
    }
    lastUserActionAt = getNow();
    return sync(undefined, { recordUserAction: false });
  }

  return {
    sync: state => sync(state, { recordUserAction: Boolean(state && typeof state === 'object') }),
    onActivity,
    getNextRotateAt: () => (disposed ? 0 : nextRotateAt),
    getLastUserActionAt: () => lastUserActionAt,
    dispose() {
      disposed = true;
      generation++;
      clearScheduled();
    },
  };
}

export async function pickLocalWallpaperFiles({
  platform = process.platform,
  title = '选择本地壁纸或视频（零复制，不限大小）',
  execFile = nodeExecFile,
} = {}) {
  if (platform === 'win32') {
    const safeTitle = String(title || '选择本地壁纸或视频（零复制，不限大小）').replace(/'/g, "''");
    const psScript = [
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
      'Add-Type -AssemblyName System.Drawing | Out-Null',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      "$owner.StartPosition = 'Manual'",
      '$owner.Location = New-Object System.Drawing.Point(-32000, -32000)',
      '$owner.Size = New-Object System.Drawing.Size(1, 1)',
      '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
      `$dlg.Title = '${safeTitle}'`,
      "$dlg.Filter = '壁纸与视频 (*.mp4;*.m4v;*.webm;*.mov;*.mkv;*.gif;*.jpg;*.jpeg;*.png;*.webp;*.avif)|*.mp4;*.m4v;*.webm;*.mov;*.mkv;*.gif;*.jpg;*.jpeg;*.png;*.webp;*.avif|视频文件 (*.mp4;*.m4v;*.webm;*.mov;*.mkv)|*.mp4;*.m4v;*.webm;*.mov;*.mkv|图片与动图 (*.jpg;*.jpeg;*.png;*.webp;*.avif;*.gif)|*.jpg;*.jpeg;*.png;*.webp;*.avif;*.gif|所有文件 (*.*)|*.*'",
      '$dlg.Multiselect = $true',
      '$dlg.CheckFileExists = $true',
      'try {',
      '  $res = $dlg.ShowDialog($owner)',
      '  if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileNames.Length -gt 0) {',
      '    ConvertTo-Json -InputObject @($dlg.FileNames) -Compress',
      '  } else {',
      "    Write-Output '[]'",
      '  }',
      '} finally {',
      '  $dlg.Dispose()',
      '  $owner.Dispose()',
      '}',
    ].join('; ');
    const encodedCommand = Buffer.from(psScript, 'utf16le').toString('base64');
    const res = await runExecFile(
      execFile,
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encodedCommand],
      { windowsHide: true, timeout: 5 * 60 * 1000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }
    );
    if (res.err) {
      fail(`打开系统文件选择器失败: ${res.err.message || 'unknown error'}`, 500);
    }
    const raw = String(res.stdout || '').trim();
    if (!raw || raw === '[]') return { canceled: true, paths: [] };
    try {
      const parsed = JSON.parse(raw);
      const paths = (Array.isArray(parsed) ? parsed : typeof parsed === 'string' ? [parsed] : [])
        .filter(p => typeof p === 'string' && p.trim());
      return { canceled: paths.length === 0, paths };
    } catch {
      return { canceled: true, paths: [] };
    }
  }
  if (platform === 'darwin') {
    const safeTitle = String(title || 'Select local wallpapers or videos').replace(/["\\]/g, '');
    const appleScript = [
      `set chosen to choose file with prompt "${safeTitle}" with multiple selections allowed`,
      'set out to ""',
      'repeat with f in chosen',
      '  set out to out & (POSIX path of f) & linefeed',
      'end repeat',
      'return out',
    ].join('\n');
    const res = await runExecFile(
      execFile,
      'osascript',
      ['-e', appleScript],
      { timeout: 5 * 60 * 1000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }
    );
    if (res.err) {
      const msg = String(res.stderr || res.err.message || '');
      if (msg.includes('-128') || /cancel/i.test(msg)) {
        return { canceled: true, paths: [] };
      }
      fail(`打开系统文件选择器失败: ${msg || 'unknown error'}`, 500);
    }
    const paths = String(res.stdout || '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    return { canceled: paths.length === 0, paths };
  }
  fail('当前系统暂不支持原生文件选择器', 501);
}
