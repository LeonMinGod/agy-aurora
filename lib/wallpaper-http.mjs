import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { pickLocalWallpaperFiles } from './wallpaper-store.mjs';

const DEFAULT_MEDIA_TICKET_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_STUDIO_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_MAX_SINGLE_BYTES = 256 * 1024 * 1024;
const MAX_JSON_CONTROL_BYTES = 256 * 1024;
const MAX_POSTER_JSON_BYTES = 6 * 1024 * 1024;
const MAX_TOKEN_LENGTH = 4096;
const MAX_TICKET_CACHE_ENTRIES = 1024;
const WALLPAPER_ID_RE = /^wp_[a-f0-9]{16}$/;
const MUTATION_METHODS = new Set(['POST', 'PATCH', 'DELETE', 'PUT']);

const DEFAULT_ASSETS = Object.freeze({
  'engine.js': fileURLToPath(new URL('./wallpaper-engine.js', import.meta.url)),
  'ui.js': fileURLToPath(new URL('./wallpaper-ui.js', import.meta.url))
});

const BASE_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer'
});

const NO_STORE_HEADERS = Object.freeze({
  ...BASE_SECURITY_HEADERS,
  'Cache-Control': 'no-store'
});

const MEDIA_CORS_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length, Content-Type',
  'Referrer-Policy': 'no-referrer'
});

const MEDIA_PREFLIGHT_HEADERS = Object.freeze({
  ...MEDIA_CORS_HEADERS,
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, If-Range, Content-Type',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store'
});

const MEDIA_SECURITY_HEADERS = Object.freeze({
  ...MEDIA_CORS_HEADERS,
  'Cache-Control': 'private, max-age=3600',
  'Accept-Ranges': 'bytes'
});

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Electron renderers are not same-origin with this loopback server: the main
 * window is a `file://` / `vscode-file://` document (or a `null` origin), so its
 * `Origin` header can never equal our `Host`. Those documents are exactly the
 * ones the user is already running, so a token-authenticated JSON call from them
 * is allowed and answered with explicit CORS headers.
 *
 * Everything else — every arbitrary web origin — is still refused outright, and
 * *every* request still needs a valid timing-safe studio/master token.
 */
function isTrustedRendererOrigin(origin) {
  const raw = typeof origin === 'string' ? origin.trim().toLowerCase() : '';
  if (!raw) return false;
  if (raw === 'null') return true;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol === 'file:' || parsed.protocol === 'vscode-file:') return true;
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  }
  return false;
}

/** Every method the token-authenticated Studio API answers from the host window. */
const RENDERER_ALLOWED_METHODS = 'GET, HEAD, POST, PATCH, DELETE, OPTIONS';

/** Every request header the Studio UI sends (upload metadata included). */
const RENDERER_ALLOWED_HEADERS = [
  'Content-Type',
  'X-Agy-Sidecar-Token',
  'X-Sidecar-Token',
  'X-Wp-Filename',
  'X-Wp-Mime',
  'X-Wp-Label',
  'X-Wp-Width',
  'X-Wp-Height',
  'X-Wp-Duration',
  'X-Wp-Activate',
  'X-Wp-Slot'
].join(', ');

const RENDERER_EXPOSED_HEADERS = 'Content-Type, Content-Length, Range, Accept-Ranges, Content-Range';

function applyRendererCors(res, origin) {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Credentials', 'false');
  res.setHeader('Access-Control-Allow-Methods', RENDERER_ALLOWED_METHODS);
  res.setHeader('Access-Control-Allow-Headers', RENDERER_ALLOWED_HEADERS);
  res.setHeader('Access-Control-Expose-Headers', RENDERER_EXPOSED_HEADERS);
  res.setHeader('Access-Control-Max-Age', '86400');
}


function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function safeJsonForHtml(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, ch => ({
    '<': '\\u003c',
    '>': '\\u003e',
    '&': '\\u0026',
    '\u2028': '\\u2028',
    '\u2029': '\\u2029'
  })[ch]);
}

function sanitizeLocale(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  return /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(raw) ? raw : 'zh-CN';
}

function firstHeader(req, name) {
  const raw = req.headers?.[name];
  if (Array.isArray(raw)) return typeof raw[0] === 'string' ? raw[0] : '';
  return typeof raw === 'string' ? raw : '';
}

function isValidLoopbackHost(req) {
  const host = firstHeader(req, 'host').trim().toLowerCase();
  if (!host) return false;
  const localPort = req.socket?.localPort;
  if (Number.isInteger(localPort) && localPort > 0 && localPort <= 65535) {
    if (host === `127.0.0.1:${localPort}` || host === `localhost:${localPort}` || host === `[::1]:${localPort}`) {
      return true;
    }
    return localPort === 80 && (host === '127.0.0.1' || host === 'localhost' || host === '[::1]');
  }
  const match = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/.exec(host);
  if (!match) return false;
  if (!match[1]) return true;
  const port = Number(match[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isSameOriginRequest(req) {
  const origin = firstHeader(req, 'origin').trim().toLowerCase();
  if (origin) {
    const host = firstHeader(req, 'host').trim().toLowerCase();
    if (!host || origin !== `http://${host}`) return false;
  }
  if (MUTATION_METHODS.has(req.method)) {
    const fetchSite = firstHeader(req, 'sec-fetch-site').trim().toLowerCase();
    if (fetchSite && fetchSite !== 'same-origin') return false;
  }
  return true;
}

function sendJson(res, status, data, extraHeaders = {}, headOnly = false) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    ...NO_STORE_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    ...extraHeaders
  });
  res.end(headOnly ? undefined : body);
}

function sendHtml(res, status, html, headOnly = false, extraHeaders = {}) {
  const body = Buffer.from(html, 'utf8');
  res.writeHead(status, {
    ...NO_STORE_HEADERS,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': String(body.length),
    ...extraHeaders
  });
  res.end(headOnly ? undefined : body);
}

/**
 * Headers for the Studio page.
 *
 * `X-Frame-Options: SAMEORIGIN` is only meaningful for a plain browser tab: an
 * Electron renderer (`vscode-file://` / `file://` / `null` origin) is *never*
 * same-origin with this loopback server, so frame-ancestors checking would block
 * the embed and leave a blank white rectangle. `embed=1` is therefore served
 * without the header, and the trusted-renderer CORS allowance covers the rest.
 */
function studioPageHeaders(embed) {
  return embed === true ? { ...BASE_SECURITY_HEADERS } : { 'X-Frame-Options': 'SAMEORIGIN' };
}

function renderStudioHtml({ apiBase, token, locale, engineTicket, uiTicket, studioMutePreview = false, embed = false }) {
  const lang = sanitizeLocale(locale);
  const bootJson = safeJsonForHtml({
    apiBase,
    token,
    locale: lang,
    studioMutePreview: studioMutePreview === true,
    embed: embed === true
  });
  const engineSrc = `/api/wallpaper/assets/engine.js?wt=${encodeURIComponent(engineTicket)}`;
  const uiSrc = `/api/wallpaper/assets/ui.js?wt=${encodeURIComponent(uiTicket)}`;
  return `<!doctype html>
<html lang="${lang}"${embed === true ? ' data-agy-aurora-embed="on"' : ''}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <link rel="icon" href="data:," />
  <title>AGY Aurora Studio</title>
</head>
<body>
  <div id="studio"></div>
  <script id="agy-wallpaper-boot" type="application/json">${bootJson}</script>
  <script src="${engineSrc}" referrerpolicy="no-referrer"></script>
  <script src="${uiSrc}" referrerpolicy="no-referrer"></script>
  <script>
  (() => {
    'use strict';
    try {
      const keepQuery = ${embed === true ? 'true' : 'false'};
      if (location.search && !keepQuery) {
        history.replaceState(null, '', location.pathname + location.hash);
      }
    } catch {}
    const bootEl = document.getElementById('agy-wallpaper-boot');
    const root = document.getElementById('studio');
    if (!bootEl || !root) return;
    let config = null;
    try {
      config = JSON.parse(bootEl.textContent || '{}');
    } catch {
      return;
    }
    bootEl.remove();
    if (globalThis.__agyWallpaperStudio && typeof globalThis.__agyWallpaperStudio.mount === 'function') {
      globalThis.__agyWallpaperStudio.mount(root, {
        apiBase: typeof config.apiBase === 'string' ? config.apiBase : '/api/wallpaper',
        token: typeof config.token === 'string' ? config.token : '',
        locale: typeof config.locale === 'string' ? config.locale : undefined,
        studioMutePreview: config.studioMutePreview === true,
        embed: config.embed === true
      });
    }
  })();
  </script>
</body>
</html>`;
}

function decodeHeaderText(req, name) {
  const value = firstHeader(req, name);
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    throw httpError(`Invalid ${name} header encoding`, 400);
  }
}

function parseOptionalNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function parseOptionalBoolean(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw httpError('Invalid boolean parameter', 400);
}

function normalizeSlot(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number') return value;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === '0' || normalized === '1' || normalized === '2') return Number(normalized);
  return normalized;
}

async function readRawBody(req, maxBytes) {
  const rawLength = firstHeader(req, 'content-length').trim();
  if (rawLength) {
    if (!/^\d+$/.test(rawLength)) throw httpError('Invalid Content-Length header', 400);
    const declared = Number(rawLength);
    if (!Number.isSafeInteger(declared)) throw httpError('Invalid Content-Length header', 400);
    if (declared > maxBytes) {
      req.resume();
      throw httpError('Request body exceeds size limit', 413);
    }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > maxBytes) {
      req.resume();
      throw httpError('Request body exceeds size limit', 413);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, size);
}

async function readJsonBody(req, maxBytes = MAX_JSON_CONTROL_BYTES, { allowEmpty = false } = {}) {
  const buf = await readRawBody(req, maxBytes);
  const raw = buf.toString('utf8').trim();
  if (!raw) {
    if (allowEmpty) return {};
    throw httpError('Expected JSON request body', 400);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw httpError('Invalid JSON request body', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError('Expected JSON object body', 400);
  }
  return parsed;
}

function decodeStrictBase64(value, maxBytes, label) {
  if (typeof value !== 'string' || !value.length) throw httpError(`Missing ${label} base64`, 400);
  if (value.length > 4 * Math.ceil(maxBytes / 3)) throw httpError(`${label} exceeds byte limit`, 413);
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw httpError(`Invalid ${label} base64`, 400);
  }
  const buf = Buffer.from(value, 'base64');
  if (!buf.length) throw httpError(`Missing ${label} bytes`, 400);
  if (buf.length > maxBytes) throw httpError(`${label} exceeds byte limit`, 413);
  return buf;
}

/**
 * Parses a single RFC 7233 byte-range header.
 * Returns:
 *   - { type: 'none' } when no Range header or multi-range falls back to 200
 *   - { type: 'range', start, end } for a satisfiable single byte range
 *   - { type: 'unsatisfiable' } when malformed or outside [0, byteSize - 1]
 */
function parseByteRange(rangeHeader, byteSize) {
  if (!rangeHeader) return { type: 'none' };
  const trimmed = rangeHeader.trim();
  if (!/^bytes=/i.test(trimmed)) return { type: 'unsatisfiable' };
  const spec = trimmed.slice(6).trim();
  if (!spec) return { type: 'unsatisfiable' };
  if (spec.includes(',')) {
    // Validate parts minimally; single-range server ignores multi-range per RFC 9110 §14.2.
    const parts = spec.split(',').map(p => p.trim());
    if (parts.some(p => !/^(?:\d+-\d*|\-\d+)$/.test(p))) return { type: 'unsatisfiable' };
    return { type: 'none' };
  }
  if (byteSize <= 0) return { type: 'unsatisfiable' };
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { type: 'unsatisfiable' };
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return { type: 'unsatisfiable' };

  if (!startStr) {
    // Suffix byte range: bytes=-N
    const suffix = Number(endStr);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { type: 'unsatisfiable' };
    const start = Math.max(0, byteSize - suffix);
    return { type: 'range', start, end: byteSize - 1 };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= byteSize) {
    return { type: 'unsatisfiable' };
  }
  if (!endStr) {
    return { type: 'range', start, end: byteSize - 1 };
  }
  const requestedEnd = Number(endStr);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return { type: 'unsatisfiable' };
  }
  return { type: 'range', start, end: Math.min(requestedEnd, byteSize - 1) };
}

async function openFileHandle(fileInfo) {
  if (typeof fileInfo.open === 'function') {
    return fileInfo.open();
  }
  return open(fileInfo.path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
}

async function streamFileResponse(req, res, fileInfo, extraHeaders = MEDIA_SECURITY_HEADERS) {
  const byteSize = Number(fileInfo.byteSize);
  if (!Number.isSafeInteger(byteSize) || byteSize < 0) {
    throw httpError('Invalid media size', 500);
  }
  const headOnly = req.method === 'HEAD';
  const rangeHeader = firstHeader(req, 'range');
  const parsedRange = parseByteRange(rangeHeader, byteSize);

  if (parsedRange.type === 'unsatisfiable') {
    res.writeHead(416, {
      ...MEDIA_CORS_HEADERS,
      'Cache-Control': 'no-store',
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes */${byteSize}`
    });
    res.end();
    return;
  }

  const fh = await openFileHandle(fileInfo);
  let handedToStream = false;
  try {
    const start = parsedRange.type === 'range' ? parsedRange.start : 0;
    const end = parsedRange.type === 'range' ? parsedRange.end : byteSize - 1;
    const contentLength = byteSize === 0 ? 0 : (end - start + 1);
    const status = parsedRange.type === 'range' ? 206 : 200;
    const headers = {
      ...extraHeaders,
      'Content-Type': fileInfo.mimeType || 'application/octet-stream',
      'Content-Length': String(contentLength)
    };
    if (status === 206) {
      headers['Content-Range'] = `bytes ${start}-${end}/${byteSize}`;
    }

    res.writeHead(status, headers);
    if (headOnly || contentLength === 0) {
      res.end();
      return;
    }

    handedToStream = true;
    const stream = fh.createReadStream({ start, end, autoClose: true });
    await new Promise(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        fh.close().catch(() => {});
        resolve();
      };
      pipeline(stream, res, () => done());
      res.once('close', () => {
        if (!stream.destroyed) stream.destroy();
        done();
      });
    });
  } finally {
    if (!handedToStream) {
      await fh.close().catch(() => {});
    }
  }
}

async function streamStaticAsset(req, res, assetPath) {
  let fh;
  try {
    fh = await open(assetPath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  } catch (error) {
    if (error?.code === 'ENOENT') throw httpError('Wallpaper asset not found', 404);
    throw error;
  }
  let handedToStream = false;
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw httpError('Wallpaper asset unavailable', 404);
    const size = Number(st.size);
    res.writeHead(200, {
      ...NO_STORE_HEADERS,
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Length': String(size)
    });
    if (req.method === 'HEAD' || size === 0) {
      res.end();
      return;
    }
    handedToStream = true;
    const stream = fh.createReadStream({ autoClose: true });
    await new Promise(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        fh.close().catch(() => {});
        resolve();
      };
      pipeline(stream, res, () => done());
      res.once('close', () => {
        if (!stream.destroyed) stream.destroy();
        done();
      });
    });
  } finally {
    if (!handedToStream) {
      await fh.close().catch(() => {});
    }
  }
}

function parseRoute(pathname) {
  // The Studio is served at `/` (native sidecar aux pane) and at `/wallpaper` for compatibility.
  if (pathname === '/' || pathname === '/wallpaper') return { kind: 'studio-page', methods: ['GET', 'HEAD'] };
  if (pathname === '/api/wallpaper/state') return { kind: 'state', methods: ['GET'] };
  if (pathname === '/api/wallpaper/import') return { kind: 'import', methods: ['POST'] };
  if (pathname === '/api/wallpaper/pick-local') return { kind: 'pick-local', methods: ['POST'] };
  if (pathname === '/api/wallpaper/link-local') return { kind: 'link-local', methods: ['POST'] };
  if (pathname === '/api/wallpaper/web') return { kind: 'web', methods: ['POST'] };
  if (pathname === '/api/wallpaper/playlist') return { kind: 'playlist', methods: ['POST'] };
  if (pathname === '/api/wallpaper/import-steam-we') return { kind: 'import-steam-we', methods: ['POST'] };
  if (pathname === '/api/wallpaper/config') return { kind: 'config', methods: ['POST'] };
  if (pathname === '/api/wallpaper/select') return { kind: 'select', methods: ['POST'] };
  if (pathname === '/api/wallpaper/swap-previous') return { kind: 'swap-previous', methods: ['POST'] };
  if (pathname === '/api/wallpaper/step') return { kind: 'step', methods: ['POST'] };
  if (pathname === '/api/wallpaper/rotate-now') return { kind: 'rotate-now', methods: ['POST'] };
  if (pathname === '/api/wallpaper/slots') return { kind: 'slots', methods: ['POST'] };
  if (pathname === '/api/wallpaper/reorder') return { kind: 'reorder', methods: ['POST'] };
  if (pathname === '/api/wallpaper/history/clear') return { kind: 'history-clear', methods: ['POST'] };

  const assetMatch = /^\/api\/wallpaper\/assets\/([^/]+)$/.exec(pathname);
  if (assetMatch) return { kind: 'asset', assetName: assetMatch[1], methods: ['GET', 'HEAD'] };

  const mediaMatch = /^\/api\/wallpaper\/media\/([^/]+)$/.exec(pathname);
  if (mediaMatch) return { kind: 'media', rawId: mediaMatch[1], methods: ['GET', 'HEAD', 'OPTIONS'] };

  const posterMatch = /^\/api\/wallpaper\/poster\/([^/]+)$/.exec(pathname);
  if (posterMatch) return { kind: 'poster', rawId: posterMatch[1], methods: ['GET', 'HEAD', 'OPTIONS', 'POST'] };

  const itemMatch = /^\/api\/wallpaper\/item\/([^/]+)$/.exec(pathname);
  if (itemMatch) return { kind: 'item', rawId: itemMatch[1], methods: ['PATCH', 'DELETE'] };

  return { kind: 'not-found', methods: [] };
}

function decodeSegmentId(rawId) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawId);
  } catch {
    return '';
  }
  return WALLPAPER_ID_RE.test(decoded) ? decoded : '';
}

export function createWallpaperHttpHandler(store, opts = {}) {
  const {
    token = '',
    isEnabled = () => true,
    onConfig,
    onChange,
    getNextRotateAt,
    studioMutePreview = false,
    pickLocalFiles = pickLocalWallpaperFiles,
    getLanguage = () => 'zh-CN',
    studioTokenTtlMs = DEFAULT_STUDIO_TOKEN_TTL_MS,
    mediaTicketTtlMs = DEFAULT_MEDIA_TICKET_TTL_MS,
    now = () => Date.now(),
    assets = DEFAULT_ASSETS
  } = opts;

  const assetPaths = { ...DEFAULT_ASSETS, ...(assets && typeof assets === 'object' ? assets : {}) };
  const ticketSecret = randomBytes(32);
  const cleanMasterToken = typeof token === 'string' ? token.trim() : '';
  const masterDigest = cleanMasterToken
    ? createHmac('sha256', ticketSecret).update(`master:${cleanMasterToken}`).digest()
    : null;

  const cachedMediaTickets = new Map();

  function matchesMasterToken(provided) {
    if (!masterDigest || typeof provided !== 'string' || !provided || provided.length > MAX_TOKEN_LENGTH) {
      return false;
    }
    const providedDigest = createHmac('sha256', ticketSecret).update(`master:${provided}`).digest();
    return timingSafeEqual(providedDigest, masterDigest);
  }

  function signTicket(purpose, subject, ttlMs) {
    const exp = now() + ttlMs;
    const nonce = randomBytes(12).toString('base64url');
    const payload = `${purpose}:${subject}:${exp}:${nonce}`;
    const encoded = Buffer.from(payload, 'utf8').toString('base64url');
    const sig = createHmac('sha256', ticketSecret).update(payload).digest('base64url');
    return { token: `${encoded}.${sig}`, exp };
  }

  function verifyTicket(expectedPurpose, expectedSubject, rawToken) {
    if (typeof rawToken !== 'string' || !rawToken || rawToken.length > 512) return false;
    const dot = rawToken.indexOf('.');
    if (dot <= 0 || dot !== rawToken.lastIndexOf('.')) return false;
    const encoded = rawToken.slice(0, dot);
    const providedSig = rawToken.slice(dot + 1);
    if (!/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[A-Za-z0-9_-]+$/.test(providedSig)) return false;

    const payload = Buffer.from(encoded, 'base64url').toString('utf8');
    const expectedSigBuf = createHmac('sha256', ticketSecret).update(payload).digest();
    const providedSigBuf = Buffer.from(providedSig, 'base64url');
    if (providedSigBuf.length !== expectedSigBuf.length) return false;
    if (!timingSafeEqual(providedSigBuf, expectedSigBuf)) return false;
    if (providedSigBuf.toString('base64url') !== providedSig) return false;

    const parts = payload.split(':');
    if (parts.length !== 4) return false;
    const [purpose, subject, expStr] = parts;
    if (purpose !== expectedPurpose || subject !== expectedSubject) return false;
    if (!/^\d+$/.test(expStr)) return false;
    const exp = Number(expStr);
    return Number.isSafeInteger(exp) && exp > now();
  }

  function issueStudioToken() {
    return signTicket('studio', '-', studioTokenTtlMs).token;
  }

  function issueAssetTicket(assetName) {
    return signTicket('asset', assetName, mediaTicketTtlMs).token;
  }

  function pruneTicketCache(currentNow) {
    for (const [key, entry] of cachedMediaTickets) {
      if (entry.exp <= currentNow) cachedMediaTickets.delete(key);
    }
    while (cachedMediaTickets.size >= MAX_TICKET_CACHE_ENTRIES) {
      cachedMediaTickets.delete(cachedMediaTickets.keys().next().value);
    }
  }

  function issueMediaTicket(purpose, id) {
    const currentNow = now();
    const key = `${purpose}:${id}`;
    const existing = cachedMediaTickets.get(key);
    const reuseFloor = Math.floor(mediaTicketTtlMs / 2);
    if (existing && existing.exp - currentNow > reuseFloor) {
      return existing.token;
    }
    pruneTicketCache(currentNow);
    const created = signTicket(purpose, id, mediaTicketTtlMs);
    cachedMediaTickets.set(key, created);
    return created.token;
  }

  function evictMediaTickets(id, { posterOnly = false } = {}) {
    cachedMediaTickets.delete(`poster:${id}`);
    if (!posterOnly) cachedMediaTickets.delete(`media:${id}`);
  }

  function normalizeBaseUrl(baseUrl) {
    if (typeof baseUrl !== 'string') return '';
    return baseUrl.trim().replace(/\/+$/, '');
  }

  function issueMediaUrl(baseUrl, itemId) {
    if (!WALLPAPER_ID_RE.test(String(itemId || ''))) return '';
    const prefix = normalizeBaseUrl(baseUrl);
    const encodedId = encodeURIComponent(itemId);
    const ticket = issueMediaTicket('media', itemId);
    return `${prefix}/api/wallpaper/media/${encodedId}?wt=${encodeURIComponent(ticket)}`;
  }

  function issuePosterUrl(baseUrl, itemId, item = null) {
    if (!WALLPAPER_ID_RE.test(String(itemId || ''))) return '';
    if (item && item.hasPoster !== true && !item.posterPath && item.mediaType === 'video') return '';
    const prefix = normalizeBaseUrl(baseUrl);
    const encodedId = encodeURIComponent(itemId);
    const ticket = issueMediaTicket('poster', itemId);
    return `${prefix}/api/wallpaper/poster/${encodedId}?wt=${encodeURIComponent(ticket)}`;
  }

  function enrichItem(item, baseUrl = '') {
    if (!item || typeof item !== 'object' || !WALLPAPER_ID_RE.test(String(item.id || ''))) return item;
    const mediaUrl = issueMediaUrl(baseUrl, item.id);
    const posterUrl = issuePosterUrl(baseUrl, item.id, item);
    return { ...item, mediaUrl, posterUrl };
  }

  function readNextRotateAt() {
    if (typeof getNextRotateAt !== 'function') return 0;
    try {
      const value = Number(getNextRotateAt());
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    } catch {
      return 0;
    }
  }

  function enrichState(state, baseUrl = '') {
    if (!state || typeof state !== 'object') return state;
    const out = { ...state, nextRotateAt: readNextRotateAt() };
    if (Array.isArray(state.items)) {
      out.items = state.items.map(item => enrichItem(item, baseUrl));
    }
    if (state.item && typeof state.item === 'object') {
      out.item = enrichItem(state.item, baseUrl);
    }
    return out;
  }

  function readApiToken(req, url) {
    const primary = firstHeader(req, 'x-agy-sidecar-token').trim();
    if (primary) return primary;
    const compat = firstHeader(req, 'x-sidecar-token').trim();
    if (compat) return compat;
    return (url.searchParams.get('token') || '').trim();
  }

  function isAuthorizedApi(req, url) {
    const provided = readApiToken(req, url);
    if (!provided) return false;
    return matchesMasterToken(provided) || verifyTicket('studio', '-', provided);
  }

  async function resolveMaxSingleBytes() {
    if (Number.isSafeInteger(store?.limits?.maxSingleBytes) && store.limits.maxSingleBytes > 0) {
      return store.limits.maxSingleBytes;
    }
    try {
      const state = await store.getState();
      if (Number.isSafeInteger(state?.stats?.maxSingleBytes) && state.stats.maxSingleBytes > 0) {
        return state.stats.maxSingleBytes;
      }
    } catch {}
    return DEFAULT_MAX_SINGLE_BYTES;
  }

  async function notifyChange(state) {
    if (typeof onChange !== 'function') return;
    try {
      await onChange(state);
    } catch {}
  }

  async function resolvePosterFile(id) {
    try {
      return await store.getPosterFileInfo(id);
    } catch (error) {
      if (error?.statusCode !== 404) throw error;
      const mediaInfo = await store.getMediaFileInfo(id);
      if (mediaInfo && !String(mediaInfo.mimeType || '').toLowerCase().startsWith('video/')) {
        return mediaInfo;
      }
      throw httpError('No wallpaper poster', 404);
    }
  }

  async function handleWallpaperRequest(req, res, url) {
    const rawUrl = String(req.url || '/');
    const rawPath = rawUrl.split(/[?#]/)[0];
    let parsedUrl = url;
    if (!(parsedUrl instanceof URL)) {
      try {
        parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
      } catch {
        return false;
      }
    }

    const matchesPrefix = path =>
      path === '/' ||
      path === '/wallpaper' ||
      path === '/api/wallpaper' ||
      path.startsWith('/api/wallpaper/');
    if (!matchesPrefix(rawPath) && !matchesPrefix(parsedUrl.pathname)) {
      return false;
    }

    const headOnly = req.method === 'HEAD';

    try {
      // Loopback Host & anti-SW checks first.
      if (!isValidLoopbackHost(req) || req.headers?.['service-worker'] !== undefined) {
        sendJson(res, 403, { ok: false, error: 'Forbidden host' }, {}, headOnly);
        return true;
      }

      // Reject dot-segment traversal or backslash tricks in raw path.
      if (/(?:^|\/)\.\.?(?:\/|$)/.test(rawPath) || rawPath.includes('\\') || /%2e/i.test(rawPath)) {
        sendJson(res, 400, { ok: false, error: 'Invalid wallpaper path' }, {}, headOnly);
        return true;
      }

      const route = parseRoute(parsedUrl.pathname);
      const isCrossOriginMediaRead =
        (route.kind === 'media' || route.kind === 'poster') &&
        (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS');

      // A request from the host's own Electron renderer (file://, vscode-file://,
      // null, loopback) is not same-origin with this server, but it *is* the window
      // the backdrop is drawn in. Let it through CORS — the token check below is
      // unchanged and still mandatory — while every other web origin is refused.
      const requestOrigin = firstHeader(req, 'origin').trim();
      const trustedRendererOrigin = isTrustedRendererOrigin(requestOrigin) ? requestOrigin : '';
      if (!isCrossOriginMediaRead && !isSameOriginRequest(req) && !trustedRendererOrigin) {
        sendJson(res, 403, { ok: false, error: 'Cross-origin request forbidden' }, {}, headOnly);
        return true;
      }

      if (isCrossOriginMediaRead && req.method === 'OPTIONS') {
        if (await isEnabled() !== true) {
          sendJson(res, 403, { ok: false, error: 'Wallpaper service is disabled' }, MEDIA_CORS_HEADERS, false);
          return true;
        }
        res.writeHead(204, MEDIA_PREFLIGHT_HEADERS);
        res.end();
        return true;
      }

      // CORS preflight for a token-authenticated JSON call made from the main
      // window. It is answered before any route/method check so PATCH/DELETE on
      // `/item/:id` and POST uploads preflight cleanly too; the real request that
      // follows still needs a valid timing-safe token.
      if (!isCrossOriginMediaRead && req.method === 'OPTIONS' && trustedRendererOrigin) {
        res.writeHead(204, {
          ...NO_STORE_HEADERS,
          'Access-Control-Allow-Origin': trustedRendererOrigin,
          'Vary': 'Origin',
          'Access-Control-Allow-Credentials': 'false',
          'Access-Control-Allow-Methods': RENDERER_ALLOWED_METHODS,
          'Access-Control-Allow-Headers': RENDERER_ALLOWED_HEADERS,
          'Access-Control-Expose-Headers': RENDERER_EXPOSED_HEADERS,
          'Access-Control-Max-Age': '86400'
        });
        res.end();
        return true;
      }

      if (trustedRendererOrigin) applyRendererCors(res, trustedRendererOrigin);

      // Route-specific authorization before enabled/method checks so probes stay opaque.
      if (route.kind === 'media') {
        const id = decodeSegmentId(route.rawId);
        const wt = (parsedUrl.searchParams.get('wt') || '').trim();
        if (!id || !verifyTicket('media', id, wt)) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized media ticket' }, MEDIA_CORS_HEADERS, headOnly);
          return true;
        }
      } else if (route.kind === 'poster' && (req.method === 'GET' || req.method === 'HEAD')) {
        const id = decodeSegmentId(route.rawId);
        const wt = (parsedUrl.searchParams.get('wt') || '').trim();
        if (!id || !verifyTicket('poster', id, wt)) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized poster ticket' }, MEDIA_CORS_HEADERS, headOnly);
          return true;
        }
      } else if (route.kind === 'asset') {
        const wt = (parsedUrl.searchParams.get('wt') || '').trim();
        const assetAllowed =
          (Object.hasOwn(assetPaths, route.assetName) && verifyTicket('asset', route.assetName, wt)) ||
          isAuthorizedApi(req, parsedUrl);
        if (!assetAllowed) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized' }, {}, headOnly);
          return true;
        }
      } else {
        if (!isAuthorizedApi(req, parsedUrl)) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized' }, {}, headOnly);
          return true;
        }
      }

      if (await isEnabled() !== true) {
        sendJson(res, 403, { ok: false, error: 'Wallpaper service is disabled' }, {}, headOnly);
        return true;
      }

      if (route.kind === 'not-found') {
        sendJson(res, 404, { ok: false, error: 'Not found' }, {}, headOnly);
        return true;
      }

      if (!route.methods.includes(req.method)) {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' }, { Allow: route.methods.join(', ') }, headOnly);
        return true;
      }

      if (route.kind === 'studio-page') {
        const studioToken = issueStudioToken();
        const engineTicket = issueAssetTicket('engine.js');
        const uiTicket = issueAssetTicket('ui.js');
        const locale = sanitizeLocale(await getLanguage());
        // `?embed=1` means the Studio is being shown inside the AGY Lab / Antigravity
        // overlay, on top of a backdrop that is already playing the same media — so
        // its own preview must stay silent no matter what the service default is.
        const embed = parsedUrl.searchParams.get('embed') === '1';
        const html = renderStudioHtml({
          apiBase: '/api/wallpaper',
          token: studioToken,
          locale,
          engineTicket,
          uiTicket,
          studioMutePreview: studioMutePreview === true || embed,
          embed
        });
        sendHtml(res, 200, html, headOnly, studioPageHeaders(embed));
        return true;
      }

      if (route.kind === 'asset') {
        if (!Object.hasOwn(assetPaths, route.assetName)) {
          sendJson(res, 404, { ok: false, error: 'Wallpaper asset not found' }, {}, headOnly);
          return true;
        }
        await streamStaticAsset(req, res, assetPaths[route.assetName]);
        return true;
      }

      if (route.kind === 'media') {
        const id = decodeSegmentId(route.rawId);
        const fileInfo = await store.getMediaFileInfo(id);
        await streamFileResponse(req, res, fileInfo, MEDIA_SECURITY_HEADERS);
        return true;
      }

      if (route.kind === 'poster' && (req.method === 'GET' || req.method === 'HEAD')) {
        const id = decodeSegmentId(route.rawId);
        const fileInfo = await resolvePosterFile(id);
        await streamFileResponse(req, res, fileInfo, MEDIA_SECURITY_HEADERS);
        return true;
      }

      if (route.kind === 'poster' && req.method === 'POST') {
        const id = decodeSegmentId(route.rawId);
        if (!id) throw httpError('Unknown wallpaper', 404);
        const body = await readJsonBody(req, MAX_POSTER_JSON_BYTES);
        if (typeof body.posterBase64 !== 'string' || !body.posterBase64.length) {
          throw httpError('Missing posterBase64', 400);
        }
        const state = await store.savePoster(id, body.posterBase64);
        evictMediaTickets(id, { posterOnly: true });
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'state') {
        const state = await store.getState();
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'import') {
        const maxSingleBytes = await resolveMaxSingleBytes();
        const rawContentType = firstHeader(req, 'content-type').split(';')[0].trim().toLowerCase();
        let result;
        if (rawContentType === 'application/octet-stream') {
          const fileName = decodeHeaderText(req, 'x-wp-filename');
          if (!fileName) throw httpError('Missing x-wp-filename header', 400);
          const bytes = await readRawBody(req, maxSingleBytes);
          if (!bytes.length) throw httpError('Missing wallpaper bytes', 400);
          result = await store.importBuffer({
            bytes,
            fileName,
            mimeType: firstHeader(req, 'x-wp-mime').trim(),
            label: decodeHeaderText(req, 'x-wp-label'),
            width: parseOptionalNumber(firstHeader(req, 'x-wp-width')),
            height: parseOptionalNumber(firstHeader(req, 'x-wp-height')),
            durationSec: parseOptionalNumber(firstHeader(req, 'x-wp-duration')),
            activate: parseOptionalBoolean(firstHeader(req, 'x-wp-activate'), true),
            slot: normalizeSlot(firstHeader(req, 'x-wp-slot'))
          });
        } else if (rawContentType === 'application/json') {
          const maxJsonBytes = 4 * Math.ceil(maxSingleBytes / 3) + MAX_POSTER_JSON_BYTES;
          const body = await readJsonBody(req, maxJsonBytes);
          const bytes = decodeStrictBase64(body.base64, maxSingleBytes, 'wallpaper');
          result = await store.importBuffer({
            bytes,
            fileName: body.fileName,
            mimeType: body.mimeType,
            posterBase64: body.posterBase64,
            width: body.width,
            height: body.height,
            durationSec: body.durationSec ?? body.duration,
            label: body.label,
            activate: body.activate,
            slot: normalizeSlot(body.slot)
          });
        } else {
          throw httpError('Unsupported import Content-Type', 415);
        }
        if (result?.id) evictMediaTickets(result.id, { posterOnly: true });
        await notifyChange(result);
        sendJson(res, 200, enrichState(result));
        return true;
      }

      if (route.kind === 'pick-local') {
        const body = await readJsonBody(req, MAX_JSON_CONTROL_BYTES, { allowEmpty: true });
        if (typeof pickLocalFiles !== 'function') {
          throw httpError('Local file picker unavailable', 501);
        }
        const picked = await pickLocalFiles({ title: typeof body.title === 'string' ? body.title : undefined });
        const paths = Array.isArray(picked?.paths) ? picked.paths : [];
        if (picked?.canceled || !paths.length) {
          const state = await store.getState();
          sendJson(res, 200, {
            ok: true,
            canceled: true,
            imported: [],
            errors: [],
            state: enrichState(state)
          });
          return true;
        }
        const result = await store.linkLocalFiles(paths, {
          activate: body.activate,
          slot: normalizeSlot(body.slot)
        });
        for (const item of result.imported || []) {
          if (item?.id) evictMediaTickets(item.id, { posterOnly: true });
        }
        const state = result.state || await store.getState();
        if (result.imported?.length) {
          await notifyChange(state);
        }
        sendJson(res, 200, {
          ok: true,
          canceled: false,
          imported: (result.imported || []).map(item => enrichItem(item)),
          errors: result.errors || [],
          state: enrichState(state)
        });
        return true;
      }

      if (route.kind === 'link-local') {
        const body = await readJsonBody(req, MAX_JSON_CONTROL_BYTES);
        const paths = Array.isArray(body.paths)
          ? body.paths
          : (typeof body.path === 'string' ? [body.path] : []);
        if (!paths.length) {
          throw httpError('Expected local file paths', 400);
        }
        const result = await store.linkLocalFiles(paths, {
          label: body.label,
          activate: body.activate,
          slot: normalizeSlot(body.slot)
        });
        for (const item of result.imported || []) {
          if (item?.id) evictMediaTickets(item.id, { posterOnly: true });
        }
        const state = result.state || await store.getState();
        if (result.imported?.length) {
          await notifyChange(state);
        }
        sendJson(res, 200, {
          ok: true,
          canceled: false,
          imported: (result.imported || []).map(item => enrichItem(item)),
          errors: result.errors || [],
          state: enrichState(state)
        });
        return true;
      }

      if (route.kind === 'web') {
        const state = await store.web(await readJsonBody(req));
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'playlist') {
        const body = await readJsonBody(req);
        const state = await store.playlist({
          action: body.action,
          itemId: body.itemId,
          direction: body.direction,
          orderedIds: body.orderedIds,
          name: body.name,
          playlistId: body.playlistId,
          favorite: body.favorite,
          activate: body.activate
        });
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'import-steam-we') {
        const body = await readJsonBody(req, MAX_JSON_CONTROL_BYTES, { allowEmpty: true });
        const result = await store.importSteamWallpaperEngine({
          includePlaylists: body.includePlaylists !== false
        });
        const state = result?.state || await store.getState();
        await notifyChange(state);
        sendJson(res, 200, {
          ...result,
          state: enrichState(state)
        });
        return true;
      }

      if (route.kind === 'config') {
        const body = await readJsonBody(req);
        if (!body.patch || typeof body.patch !== 'object' || Array.isArray(body.patch)) {
          throw httpError('Expected config patch object', 400);
        }
        const state = await store.updateConfig(body.patch);
        await onConfig?.(body.patch, state);
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'select') {
        const body = await readJsonBody(req);
        const state = await store.select(body.id, { slot: normalizeSlot(body.slot) });
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'swap-previous') {
        await readJsonBody(req, MAX_JSON_CONTROL_BYTES, { allowEmpty: true });
        const state = await store.swapPrevious();
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'step') {
        const body = await readJsonBody(req);
        const state = await store.step(body.direction);
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'rotate-now') {
        const body = await readJsonBody(req, MAX_JSON_CONTROL_BYTES, { allowEmpty: true });
        const result = await store.rotateOnce({ force: body.force === true });
        const state = result?.state || await store.getState();
        if (result?.rotated) {
          await notifyChange(state);
        }
        sendJson(res, 200, { ...enrichState(state), rotated: Boolean(result?.rotated) });
        return true;
      }

      if (route.kind === 'slots') {
        const body = await readJsonBody(req);
        const state = await store.updateSlots({
          action: body.action,
          slots: body.slots,
          from: normalizeSlot(body.from),
          to: normalizeSlot(body.to),
          direction: body.direction
        });
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'reorder') {
        const body = await readJsonBody(req);
        const state = await store.reorder({
          orderedIds: body.orderedIds,
          idA: body.idA,
          idB: body.idB
        });
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'item') {
        const id = decodeSegmentId(route.rawId);
        if (!id) throw httpError('Unknown wallpaper', 404);
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const state = await store.updateItem(id, {
            label: body.label,
            pinned: body.pinned
          });
          await notifyChange(state);
          sendJson(res, 200, enrichState(state));
          return true;
        }
        const state = await store.removeItem(id);
        evictMediaTickets(id);
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      if (route.kind === 'history-clear') {
        await readJsonBody(req, MAX_JSON_CONTROL_BYTES, { allowEmpty: true });
        const state = await store.clearHistory();
        await notifyChange(state);
        sendJson(res, 200, enrichState(state));
        return true;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' }, {}, headOnly);
      return true;
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return true;
      }
      const status = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode
        : 500;
      const message = status >= 500 && !error?.statusCode
        ? 'Internal wallpaper error'
        : String(error?.message || 'Request failed');
      sendJson(res, status, { ok: false, error: message }, {}, headOnly);
      return true;
    }
  }

  handleWallpaperRequest.issueStudioToken = issueStudioToken;
  handleWallpaperRequest.verifyStudioToken = raw => verifyTicket('studio', '-', raw);
  handleWallpaperRequest.issueMediaUrl = issueMediaUrl;
  handleWallpaperRequest.issuePosterUrl = issuePosterUrl;
  handleWallpaperRequest.enrichStateWithBaseUrl = enrichState;
  handleWallpaperRequest.evictMediaTickets = evictMediaTickets;
  return handleWallpaperRequest;
}
