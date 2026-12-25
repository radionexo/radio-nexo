const { app, BrowserWindow, ipcMain, dialog, session, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const { spawn, execFile } = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
function findLocalBridgeRoot() {
  const candidates = [
    WORKSPACE_ROOT,
    path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'Nexo Radio'),
    path.join(os.homedir(), 'Nexo Radio'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'bridge-server', 'start-tunnel.js'))) {
      return dir;
    }
  }
  return WORKSPACE_ROOT;
}
const LOCAL_BRIDGE_ROOT = findLocalBridgeRoot();
const ENV_LOCAL_PATH = path.join(LOCAL_BRIDGE_ROOT, '.env.local');
const CANCIONES_DIR = path.join(os.homedir(), 'Downloads', 'canciones');
const DEFAULT_MUSIC_DIR = fs.existsSync(CANCIONES_DIR)
  ? CANCIONES_DIR
  : path.join(os.homedir(), 'Music');
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.mpeg']);

// Public Radio Nexo client defaults (used automatically in packaged Mac .dmg / Windows .exe builds)
const PUBLIC_DEFAULTS = {
  SUPABASE_URL: 'https://apijfnueadihbcjnbeij.supabase.co',
  SUPABASE_ANON_KEY:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFwaWpmbnVlYWRpaGJjam5iZWlqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUzODgyMjcsImV4cCI6MjExMDk2NDIyN30.f-e0FbDziepxobyuAHwaYDocZOOlY1KyKmVH22T2i14',
  EXTERNAL_RADIO_NAME: 'Radio Exodus',
  EXTERNAL2_RADIO_NAME: 'Radio Orion',
  TUNNEL_URL: 'https://antena.radionexo.co',
};

let mainWindow = null;
let mediaServer = null;
let mediaServerPort = 0;
let bridgeChild = null;

// Load ../.env.local
function loadEnvFile(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    vars[key] = val;
  }
  return vars;
}

const envVars = loadEnvFile(ENV_LOCAL_PATH);
const SUPABASE_URL = envVars.NEXT_PUBLIC_SUPABASE_URL || PUBLIC_DEFAULTS.SUPABASE_URL;
const SUPABASE_KEY = envVars.NEXT_PUBLIC_SUPABASE_ANON_KEY || PUBLIC_DEFAULTS.SUPABASE_ANON_KEY;
const EXTERNAL_RADIO_NAME = envVars.EXTERNAL_RADIO_NAME || PUBLIC_DEFAULTS.EXTERNAL_RADIO_NAME;
const EXTERNAL2_RADIO_NAME = envVars.EXTERNAL2_RADIO_NAME || PUBLIC_DEFAULTS.EXTERNAL2_RADIO_NAME;
const TUNNEL_URL = (envVars.CLOUDFLARE_TUNNEL_URL || PUBLIC_DEFAULTS.TUNNEL_URL).replace(/\/+$/, '');
const LIVE_LOCK_ROW_ID = '77777777-7777-4777-8777-777777777777';
const PERMISSIONS_ROW_ID = '88888888-8888-4888-8888-888888888888';
const VOICE_NOTES_ROW_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEFAULT_ADMIN_EMAILS = ['pedrojmcalderon@gmail.com', 'radionexo.co@gmail.com'];
const LOCK_TTL_MS = 180000; // 3 minutes auto-expiry safety

let activeSessionDj = null; // { email, name } of DJ holding broadcast lock in this window

// Parse "Artist - Title" cleanly from filename
function parseTrackMeta(fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext).trim();
  const dashIdx = base.indexOf(' - ');
  if (dashIdx !== -1) {
    const artist = base.slice(0, dashIdx).trim();
    const title = base.slice(dashIdx + 3).trim();
    if (artist && title) return { artist, title };
  }
  return { artist: 'DJ NEXO · Radio Nexo', title: base };
}

// Local HTTP Media Server with Range support + CORS (for Web Audio API & Canvas Waveform decoding)
function startLocalMediaServer() {
  return new Promise((resolve) => {
    const mimeMap = {
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.flac': 'audio/flac',
      '.mpeg': 'audio/mpeg',
    };

    mediaServer = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }

      const parsedUrl = new URL(req.url, 'http://127.0.0.1');
      if (parsedUrl.pathname !== '/track') {
        res.writeHead(404);
        return res.end('Not found');
      }

      const filePath = parsedUrl.searchParams.get('path');
      if (!filePath || !fs.existsSync(filePath)) {
        res.writeHead(404);
        return res.end('File not found');
      }

      const stat = fs.statSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = mimeMap[ext] || 'audio/mpeg';
      const range = req.headers.range;

      if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
        const chunkSize = end - start + 1;

        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': contentType,
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
          'Content-Type': contentType,
        });
        fs.createReadStream(filePath).pipe(res);
      }
    });

    mediaServer.listen(0, '127.0.0.1', () => {
      mediaServerPort = mediaServer.address().port;
      resolve(mediaServerPort);
    });
  });
}

// Scan music library folder recursively
function scanMusicFolder(rootDir) {
  const result = {
    rootDir,
    exists: false,
    folders: [],
    tracks: [],
  };
  if (!rootDir || !fs.existsSync(rootDir)) return result;
  result.exists = true;

  const folderCounts = new Map();
  let trackCounter = 1;

  function walk(dir, folderLabel) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'programas') continue;
        walk(fullPath, entry.name);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!AUDIO_EXTS.has(ext)) continue;
        let size = 0;
        try {
          size = fs.statSync(fullPath).size;
        } catch {}
        const { artist, title } = parseTrackMeta(entry.name);
        const genre = folderLabel || 'General';
        folderCounts.set(genre, (folderCounts.get(genre) || 0) + 1);
        result.tracks.push({
          id: `trk_${trackCounter++}`,
          fileName: entry.name,
          filePath: fullPath,
          url: `http://127.0.0.1:${mediaServerPort}/track?path=${encodeURIComponent(fullPath)}`,
          title,
          artist,
          genre,
          ext: ext.replace('.', '').toUpperCase(),
          sizeMB: (size / (1024 * 1024)).toFixed(1),
        });
      }
    }
  }

  walk(rootDir, 'General');

  result.tracks.sort((a, b) => a.title.localeCompare(b.title, 'es'));
  result.folders = Array.from(folderCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => {
      if (a.name.startsWith('_')) return 1;
      if (b.name.startsWith('_')) return -1;
      return b.count - a.count;
    });

  return result;
}

// Helper for local bridge HTTP requests (fast 800ms timeout)
function localBridgeRequest(method, route, payload) {
  return new Promise((resolve) => {
    const body = payload ? JSON.stringify(payload) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 8000,
        path: route,
        method,
        timeout: 800,
        headers: body
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          : {},
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(data), mode: 'local' });
          } catch {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data, mode: 'local' });
          }
        });
      }
    );
    req.on('error', () => resolve({ ok: false, error: 'offline' }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout' });
    });
    if (body) req.write(body);
    req.end();
  });
}

// Helper for remote permanent antenna HTTPS requests (https://antena.radionexo.co)
// Allows guest DJs on Mac or Windows anywhere to connect & broadcast directly!
function remoteBridgeRequest(method, route, payload, baseUrl = TUNNEL_URL) {
  return new Promise((resolve) => {
    if (!baseUrl || !baseUrl.startsWith('https://')) {
      return resolve({ ok: false, error: 'no-remote-url' });
    }
    const endpoint = new URL(route, baseUrl);
    const body = payload ? JSON.stringify(payload) : null;
    const req = https.request(
      endpoint,
      {
        method,
        timeout: 4000,
        headers: body
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          : {},
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve({
              ok: res.statusCode >= 200 && res.statusCode < 300,
              data: JSON.parse(data),
              mode: 'remote',
              baseUrl,
            });
          } catch {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data, mode: 'remote', baseUrl });
          }
        });
      }
    );
    req.on('error', () => resolve({ ok: false, error: 'remote-offline' }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'remote-timeout' });
    });
    if (body) req.write(body);
    req.end();
  });
}

// Smart Dual-Path Bridge Request: prefers local 127.0.0.1:8000, falls back seamlessly to https://antena.radionexo.co
async function smartBridgeRequest(method, route, payload) {
  const local = await localBridgeRequest(method, route, payload);
  if (local.ok) return local;
  return remoteBridgeRequest(method, route, payload, TUNNEL_URL);
}

// Resolve active WebSocket URL for live broadcast (local ws:// or remote wss://antena.radionexo.co/broadcast)
async function resolveBroadcastWsUrl() {
  const local = await localBridgeRequest('GET', '/status');
  if (local.ok) {
    return { ok: true, wsUrl: 'ws://127.0.0.1:8000/broadcast', mode: 'local' };
  }
  const remote = await remoteBridgeRequest('GET', '/status', null, TUNNEL_URL);
  if (remote.ok) {
    const wssBase = TUNNEL_URL.replace(/^https:\/\//i, 'wss://');
    return { ok: true, wsUrl: `${wssBase}/broadcast`, mode: 'remote' };
  }
  return { ok: false, error: 'La antena de Radio Nexo está apagada en este momento.' };
}

// Generic Supabase HTTPS JSON helper
function supabaseRequest(method, pathWithQuery, bodyObj, extraHeaders = {}) {
  return new Promise((resolve) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      return resolve({ ok: false, status: 0, error: 'Supabase no está configurado en .env.local' });
    }
    const endpoint = new URL(pathWithQuery, SUPABASE_URL);
    const body = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      ...extraHeaders,
    };
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(body);
    }

    const req = https.request(endpoint, { method, timeout: 6000, headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let parsed = data;
        try {
          parsed = data ? JSON.parse(data) : null;
        } catch {}
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          data: parsed,
        });
      });
    });
    req.on('error', (err) => resolve({ ok: false, status: 0, error: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, error: 'timeout' });
    });
    if (body) req.write(body);
    req.end();
  });
}

// Supabase Auth Login (same credentials as radionexo.co/studio)
async function supabaseLogin(email, password) {
  const res = await supabaseRequest(
    'POST',
    '/auth/v1/token?grant_type=password',
    { email: String(email || '').trim(), password: String(password || '') }
  );
  if (!res.ok || !res.data?.user) {
    const msg =
      res.data?.error_description || res.data?.msg || res.error || 'Correo o contraseña incorrectos.';
    return {
      ok: false,
      error: /invalid login credentials/i.test(msg)
        ? 'Correo o contraseña incorrectos.'
        : msg,
    };
  }
  const user = res.data.user;
  const name =
    user.user_metadata?.name ||
    (user.email ? user.email.split('@')[0] : 'Locutor NEXO');
  const rawAllowed = user.app_metadata?.allowed_radios || user.user_metadata?.allowed_radios;
  return {
    ok: true,
    user: {
      id: user.id,
      email: user.email,
      name,
      allowedRadios: Array.isArray(rawAllowed) ? rawAllowed : null,
    },
  };
}

// Resolve per-DJ Radio Permissions from Supabase (strict by default: guest DJs only get Radio Nexo)
async function getRadioPermissions(dj) {
  const normEmail = String(dj?.email || '').trim().toLowerCase();
  const defaultAdmins = new Set(DEFAULT_ADMIN_EMAILS.map((e) => e.toLowerCase()));
  let admins = new Set(defaultAdmins);
  let users = {};

  const res = await supabaseRequest(
    'GET',
    `/rest/v1/playlists?id=eq.${PERMISSIONS_ROW_ID}&select=id,description`
  );
  if (res.ok && Array.isArray(res.data) && res.data.length) {
    try {
      const parsed = JSON.parse(res.data[0].description || '{}');
      if (Array.isArray(parsed.admins)) {
        parsed.admins.forEach((a) => admins.add(String(a || '').trim().toLowerCase()));
      }
      if (parsed.users && typeof parsed.users === 'object') {
        for (const [k, v] of Object.entries(parsed.users)) {
          const nk = String(k || '').trim().toLowerCase();
          if (nk && v && typeof v === 'object') {
            users[nk] = {
              nexo: v.nexo !== false,
              exodus: Boolean(v.exodus),
              orion: Boolean(v.orion),
            };
          }
        }
      }
    } catch {}
  }

  if (normEmail && admins.has(normEmail)) {
    return { ok: true, isAdmin: true, permissions: { nexo: true, exodus: true, orion: true } };
  }

  // Auto-register guest DJs in Supabase permissions directory so admin sees them immediately in /studio -> Permisos
  if (normEmail && normEmail.includes('@') && !users[normEmail]) {
    const seededPerms = Array.isArray(dj?.allowedRadios)
      ? {
          nexo: dj.allowedRadios.map((r) => String(r).toLowerCase()).includes('nexo'),
          exodus: dj.allowedRadios.map((r) => String(r).toLowerCase()).includes('exodus'),
          orion: dj.allowedRadios.map((r) => String(r).toLowerCase()).includes('orion'),
        }
      : { nexo: true, exodus: false, orion: false };
    users[normEmail] = {
      ...seededPerms,
      name: String(dj?.name || normEmail.split('@')[0]).slice(0, 40),
      lastSeen: new Date().toISOString(),
    };
    supabaseRequest(
      'POST',
      '/rest/v1/playlists?on_conflict=id',
      {
        id: PERMISSIONS_ROW_ID,
        name: '__NEXO_DJ_PERMISSIONS__',
        description: JSON.stringify({ admins: Array.from(admins), users }),
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' }
    ).catch(() => {});
    return { ok: true, isAdmin: false, permissions: seededPerms };
  }

  if (normEmail && users[normEmail]) {
    return { ok: true, isAdmin: false, permissions: users[normEmail] };
  }
  if (Array.isArray(dj?.allowedRadios)) {
    const set = new Set(dj.allowedRadios.map((r) => String(r).toLowerCase().trim()));
    return {
      ok: true,
      isAdmin: false,
      permissions: {
        nexo: set.has('nexo'),
        exodus: set.has('exodus'),
        orion: set.has('orion'),
      },
    };
  }
  return { ok: true, isAdmin: false, permissions: { nexo: true, exodus: false, orion: false } };
}

// Broadcast Lock (prevents 2 DJs from transmitting simultaneously and colliding)
async function readBroadcastLock() {
  const res = await supabaseRequest(
    'GET',
    `/rest/v1/playlists?id=eq.${LIVE_LOCK_ROW_ID}&select=id,description`
  );
  if (!res.ok || !Array.isArray(res.data) || !res.data.length) return null;
  try {
    return JSON.parse(res.data[0].description || '{}');
  } catch {
    return null;
  }
}

async function writeBroadcastLock(lockPayload) {
  const row = {
    id: LIVE_LOCK_ROW_ID,
    name: '__RONINDJ_LIVE_LOCK__',
    description: JSON.stringify(lockPayload),
  };
  return supabaseRequest('POST', '/rest/v1/playlists?on_conflict=id', row, {
    Prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function acquireBroadcastLock(dj) {
  const current = await readBroadcastLock();
  const now = Date.now();
  if (
    current &&
    current.active &&
    current.heartbeatAt &&
    now - current.heartbeatAt < LOCK_TTL_MS &&
    current.djEmail &&
    current.djEmail !== dj.email
  ) {
    return {
      ok: false,
      lockedBy: current.djName || current.djEmail,
      error: `Cabina ocupada: ${current.djName || current.djEmail} está transmitiendo en vivo en este momento.`,
    };
  }

  activeSessionDj = dj;
  await writeBroadcastLock({
    active: true,
    djEmail: dj.email,
    djName: dj.name,
    heartbeatAt: now,
  });
  return { ok: true };
}

async function heartbeatBroadcastLock(dj) {
  if (!dj || !dj.email) return { ok: false };
  activeSessionDj = dj;
  await writeBroadcastLock({
    active: true,
    djEmail: dj.email,
    djName: dj.name,
    heartbeatAt: Date.now(),
  });
  return { ok: true };
}

async function releaseBroadcastLock(dj) {
  const target = dj || activeSessionDj;
  activeSessionDj = null;
  const current = await readBroadcastLock();
  if (!current || !target || current.djEmail === target.email) {
    await writeBroadcastLock({
      active: false,
      djEmail: '',
      djName: '',
      heartbeatAt: 0,
    });
  }
  return { ok: true };
}

// Sync Now Playing title/artist to Supabase + Radio Exodus Icecast metadata
async function syncNowPlaying(title, artist) {
  const cleanTitle = (title || 'DJ NEXO EN VIVO').trim().slice(0, 80);
  const cleanArtist = (artist || 'Radio Nexo · Sesión en Directo').trim().slice(0, 80);

  // 1. Push to active bridge-server (local or remote antena.radionexo.co) -> Radio Exodus Icecast 2 metadata
  await smartBridgeRequest('POST', '/external-metadata', {
    title: cleanTitle,
    subtitle: cleanArtist,
  });

  // 2. Push to Supabase station_state -> updates radionexo.co & mobile lock screens
  if (!SUPABASE_URL || !SUPABASE_KEY) return { ok: true, supabase: false };

  const updatedAt = new Date().toISOString();
  const patchRes = await supabaseRequest(
    'PATCH',
    '/rest/v1/station_state?id=eq.current',
    {
      current_song_title: cleanTitle,
      current_song_artist: cleanArtist,
      is_live: true,
      updated_at: updatedAt,
    },
    { Prefer: 'return=minimal' }
  );

  // 3. Instant Supabase Realtime Broadcast -> sub-second song title update on all open radionexo.co tabs
  await supabaseRequest('POST', '/realtime/v1/api/broadcast', {
    messages: [
      {
        topic: 'nexo_global_realtime',
        event: 'station_state',
        payload: {
          current_song_title: cleanTitle,
          current_song_artist: cleanArtist,
          is_live: true,
          updated_at: updatedAt,
        },
      },
    ],
  });

  return { ok: patchRes.ok, supabase: true };
}

function createWindow() {
  const customIcon = path.join(__dirname, 'renderer', 'logo-djnexo.png');
  const fallbackIcon = path.join(WORKSPACE_ROOT, 'public', 'isotipo_nexo.png');
  const iconPath = fs.existsSync(customIcon) ? customIcon : fallbackIcon;
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1180,
    minHeight: 740,
    title: 'DJ NEXO — Consola Profesional · Radio Nexo',
    backgroundColor: '#090a0d',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.maximize();
}

app.whenReady().then(async () => {
  await startLocalMediaServer();

  // Auto-grant microphone, audio output selection & Web MIDI permissions
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = new Set(['media', 'midi', 'midiSysex', 'speaker-selection', 'display-capture']);
    callback(allowed.has(permission));
  });

  // Native Windows WASAPI system audio loopback (captures Discord / PC audio for live guests)
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (!sources.length) return callback({});
      callback({ video: sources[0], audio: 'loopback' });
    } catch (err) {
      console.error('DisplayMedia loopback error:', err);
      callback({});
    }
  });

  // IPC Handlers
  ipcMain.handle('app:getConfig', () => ({
    defaultMusicDir: DEFAULT_MUSIC_DIR,
    mediaServerPort,
    externalRadioName: EXTERNAL_RADIO_NAME,
    external2RadioName: EXTERNAL2_RADIO_NAME,
    tunnelUrl: TUNNEL_URL,
    supabaseUrl: SUPABASE_URL,
    supabaseKey: SUPABASE_KEY,
  }));

  ipcMain.handle('library:scan', (_evt, dirPath) => {
    return scanMusicFolder(dirPath || DEFAULT_MUSIC_DIR);
  });

  ipcMain.handle('library:pickFolder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar carpeta de música para DJ NEXO',
      defaultPath: fs.existsSync(DEFAULT_MUSIC_DIR) ? DEFAULT_MUSIC_DIR : os.homedir(),
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('fx:pickAudioFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Elegir archivo de audio para Efecto / Jingle',
      defaultPath: fs.existsSync(DEFAULT_MUSIC_DIR) ? DEFAULT_MUSIC_DIR : os.homedir(),
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'ogg', 'flac'] }],
    });
    if (res.canceled || !res.filePaths.length) return null;
    const filePath = res.filePaths[0];
    const fileName = path.basename(filePath, path.extname(filePath));
    return {
      filePath,
      fileName,
      url: `http://127.0.0.1:${mediaServerPort}/track?path=${encodeURIComponent(filePath)}`,
    };
  });

  ipcMain.handle('bridge:status', () => smartBridgeRequest('GET', '/status'));

  ipcMain.handle('bridge:wsUrl', () => resolveBroadcastWsUrl());

  ipcMain.handle('bridge:setTarget', (_evt, target) =>
    smartBridgeRequest('POST', '/broadcast-target', { target })
  );

  ipcMain.handle('bridge:setTargets', (_evt, targets) =>
    smartBridgeRequest('POST', '/broadcast-targets', { targets })
  );

  ipcMain.handle('chat:list', async () => {
    const res = await supabaseRequest(
      'GET',
      '/rest/v1/chat_messages?select=id,user_name,text,is_dj,created_at&order=created_at.desc&limit=45'
    );
    if (!res.ok || !Array.isArray(res.data)) return { ok: false, messages: [] };
    return {
      ok: true,
      messages: res.data.reverse().map((m) => ({
        ...m,
        message: m.text || m.message || '',
      })),
    };
  });

  ipcMain.handle('chat:send', async (_evt, { userName, message }) => {
    const cleanMsg = String(message || '').trim().slice(0, 300);
    if (!cleanMsg) return { ok: false };
    const cleanName = String(userName || '🎧 DJ NEXO').trim().slice(0, 40);
    const res = await supabaseRequest(
      'POST',
      '/rest/v1/chat_messages',
      {
        user_name: cleanName,
        text: cleanMsg,
        is_dj: true,
        user_id: 'dj_nexo_desktop',
      },
      { Prefer: 'return=representation' }
    );
    return { ok: res.ok, data: res.data };
  });

  // Song Requests from radionexo.co (Supabase song_requests table)
  ipcMain.handle('requests:list', async () => {
    const res = await supabaseRequest(
      'GET',
      '/rest/v1/song_requests?select=id,name,song_title,artist,dedication,status,created_at&order=created_at.desc&limit=30'
    );
    if (!res.ok || !Array.isArray(res.data)) return { ok: false, requests: [] };
    return { ok: true, requests: res.data };
  });

  ipcMain.handle('requests:updateStatus', async (_evt, { id, status }) => {
    if (!id || !status) return { ok: false };
    const res = await supabaseRequest(
      'PATCH',
      `/rest/v1/song_requests?id=eq.${encodeURIComponent(id)}`,
      { status },
      { Prefer: 'return=minimal' }
    );
    return { ok: res.ok };
  });

  // Listener Voice Notes (Saludos en Audio desde radionexo.co)
  ipcMain.handle('voiceNotes:list', async () => {
    const res = await supabaseRequest(
      'GET',
      `/rest/v1/playlists?id=eq.${VOICE_NOTES_ROW_ID}&select=id,description`
    );
    if (!res.ok || !Array.isArray(res.data) || !res.data.length) return { ok: true, notes: [] };
    try {
      const parsed = JSON.parse(res.data[0].description || '[]');
      return { ok: true, notes: Array.isArray(parsed) ? parsed : [] };
    } catch {
      return { ok: true, notes: [] };
    }
  });

  ipcMain.handle('voiceNotes:markPlayed', async (_evt, id) => {
    const res = await supabaseRequest(
      'GET',
      `/rest/v1/playlists?id=eq.${VOICE_NOTES_ROW_ID}&select=id,description`
    );
    if (!res.ok || !Array.isArray(res.data) || !res.data.length) return { ok: false };
    try {
      const list = JSON.parse(res.data[0].description || '[]');
      const next = Array.isArray(list)
        ? list.map((n) => (n.id === id ? { ...n, played: true } : n))
        : [];
      await supabaseRequest(
        'POST',
        '/rest/v1/playlists?on_conflict=id',
        { id: VOICE_NOTES_ROW_ID, name: '__NEXO_VOICE_NOTES__', description: JSON.stringify(next) },
        { Prefer: 'resolution=merge-duplicates,return=minimal' }
      );
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('voiceNotes:delete', async (_evt, id) => {
    const res = await supabaseRequest(
      'GET',
      `/rest/v1/playlists?id=eq.${VOICE_NOTES_ROW_ID}&select=id,description`
    );
    if (!res.ok || !Array.isArray(res.data) || !res.data.length) return { ok: false };
    try {
      const list = JSON.parse(res.data[0].description || '[]');
      const next = Array.isArray(list) ? list.filter((n) => n.id !== id) : [];
      await supabaseRequest(
        'POST',
        '/rest/v1/playlists?on_conflict=id',
        { id: VOICE_NOTES_ROW_ID, name: '__NEXO_VOICE_NOTES__', description: JSON.stringify(next) },
        { Prefer: 'resolution=merge-duplicates,return=minimal' }
      );
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  // 1-Click Live Push Notification Alert to all radionexo.co PWA mobile subscribers
  ipcMain.handle('push:notifyLive', async (_evt, { djName, showTitle }) => {
    return new Promise((resolve) => {
      const payload = JSON.stringify({
        title: `🔴 ¡${djName || 'DJ NEXO'} está EN VIVO!`,
        body: showTitle
          ? `Sonando ahora: ${showTitle} · Toca para escuchar en Radio Nexo 🎧`
          : 'Sintoniza Radio Nexo ahora mismo y pide tu canción en cabina 🎧',
        url: '/',
      });
      const req = https.request(
        'https://radionexo.co/api/push/send',
        {
          method: 'POST',
          timeout: 8000,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (c) => (data += c));
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, ...parsed });
            } catch {
              resolve({ ok: res.statusCode >= 200 && res.statusCode < 300 });
            }
          });
        }
      );
      req.on('error', (err) => resolve({ ok: false, error: err.message }));
      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, error: 'timeout' });
      });
      req.write(payload);
      req.end();
    });
  });

  ipcMain.handle('bridge:start', async () => {
    const check = await smartBridgeRequest('GET', '/status');
    if (check.ok) return { ok: true, alreadyRunning: true, mode: check.mode };

    const bridgeRoot = findLocalBridgeRoot();
    const tunnelScript = path.join(bridgeRoot, 'bridge-server', 'start-tunnel.js');
    if (!fs.existsSync(tunnelScript)) {
      return { ok: false, error: 'La antena central de Radio Nexo está apagada. Pide al administrador encenderla.' };
    }
    const nodeBin = process.platform === 'win32' ? 'node.exe' : 'node';
    bridgeChild = spawn(nodeBin, [tunnelScript], {
      cwd: path.join(bridgeRoot, 'bridge-server'),
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    bridgeChild.unref();
    return { ok: true, started: true };
  });

  ipcMain.handle('radio:updateNowPlaying', (_evt, { title, artist }) =>
    syncNowPlaying(title, artist)
  );

  // Detect currently playing track from Spotify Desktop (Windows & macOS, zero API keys needed)
  ipcMain.handle('spotify:nowPlaying', () => {
    return new Promise((resolve) => {
      if (process.platform === 'win32') {
        const psScript =
          "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; " +
          "$p = Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim() -ne '' } | Select-Object -First 1; " +
          "if ($p) { Write-Output $p.MainWindowTitle } else { Write-Output '__NOT_RUNNING__' }";
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', psScript],
          { windowsHide: true, timeout: 2500 },
          (err, stdout) => {
            if (err) return resolve({ running: false, playing: false });
            const raw = String(stdout || '').trim();
            if (!raw || raw === '__NOT_RUNNING__') {
              return resolve({ running: false, playing: false });
            }
            if (/^(spotify(\s+(free|premium))?|advertisement|anuncio)$/i.test(raw)) {
              return resolve({ running: true, playing: false });
            }
            const sepIdx = raw.indexOf(' - ');
            if (sepIdx !== -1) {
              const artist = raw.slice(0, sepIdx).trim();
              const title = raw.slice(sepIdx + 3).trim();
              if (artist && title) {
                return resolve({ running: true, playing: true, artist, title });
              }
            }
            return resolve({ running: true, playing: true, artist: 'Spotify · Radio Nexo', title: raw });
          }
        );
        return;
      }

      if (process.platform === 'darwin') {
        const script =
          'if application "Spotify" is running then\n' +
          '  tell application "Spotify"\n' +
          '    if player state is playing then\n' +
          '      return (artist of current track) & " ||| " & (name of current track)\n' +
          '    else\n' +
          '      return "__PAUSED__"\n' +
          '    end if\n' +
          '  end tell\n' +
          'else\n' +
          '  return "__NOT_RUNNING__"\n' +
          'end if';
        execFile('osascript', ['-e', script], { timeout: 2500 }, (err, stdout) => {
          if (err) return resolve({ running: false, playing: false });
          const raw = String(stdout || '').trim();
          if (!raw || raw === '__NOT_RUNNING__') return resolve({ running: false, playing: false });
          if (raw === '__PAUSED__') return resolve({ running: true, playing: false });
          const parts = raw.split(' ||| ');
          if (parts.length === 2) {
            return resolve({ running: true, playing: true, artist: parts[0].trim(), title: parts[1].trim() });
          }
          return resolve({ running: true, playing: true, artist: 'Spotify · Radio Nexo', title: raw });
        });
        return;
      }

      resolve({ running: false, playing: false });
    });
  });

  ipcMain.handle('auth:login', (_evt, { email, password }) =>
    supabaseLogin(email, password)
  );

  ipcMain.handle('auth:permissions', (_evt, dj) => getRadioPermissions(dj));

  ipcMain.handle('lock:acquire', (_evt, dj) => acquireBroadcastLock(dj));
  ipcMain.handle('lock:heartbeat', (_evt, dj) => heartbeatBroadcastLock(dj));
  ipcMain.handle('lock:release', (_evt, dj) => releaseBroadcastLock(dj));
  ipcMain.handle('lock:status', () => readBroadcastLock());

  createWindow();
});

app.on('before-quit', async () => {
  if (activeSessionDj) {
    try {
      await releaseBroadcastLock(activeSessionDj);
    } catch {}
  }
});

app.on('window-all-closed', () => {
  if (mediaServer) {
    try {
      mediaServer.close();
    } catch {}
  }
  if (process.platform !== 'darwin') app.quit();
});
