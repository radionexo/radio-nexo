const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const { spawn } = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const ENV_LOCAL_PATH = path.join(WORKSPACE_ROOT, '.env.local');
const DEFAULT_MUSIC_DIR = path.join(os.homedir(), 'Downloads', 'canciones');
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.mpeg']);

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
const SUPABASE_URL = envVars.NEXT_PUBLIC_SUPABASE_URL || '';
const SUPABASE_KEY = envVars.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const EXTERNAL_RADIO_NAME = envVars.EXTERNAL_RADIO_NAME || 'Radio Exodus';
const TUNNEL_URL = envVars.CLOUDFLARE_TUNNEL_URL || 'https://antena.radionexo.co';
const LIVE_LOCK_ROW_ID = '77777777-7777-4777-8777-777777777777';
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
  return { artist: 'RoninDJ · Radio Nexo', title: base };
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

// Helper for local bridge HTTP requests
function localBridgeRequest(method, route, payload) {
  return new Promise((resolve) => {
    const body = payload ? JSON.stringify(payload) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 8000,
        path: route,
        method,
        timeout: 3000,
        headers: body
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          : {},
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(data) });
          } catch {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data });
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
  return {
    ok: true,
    user: { id: user.id, email: user.email, name },
  };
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
  const cleanTitle = (title || 'RoninDJ EN VIVO').trim().slice(0, 80);
  const cleanArtist = (artist || 'Radio Nexo · Sesión en Directo').trim().slice(0, 80);

  // 1. Push to local bridge-server -> Radio Exodus Icecast 2 metadata
  await localBridgeRequest('POST', '/external-metadata', {
    title: cleanTitle,
    subtitle: cleanArtist,
  });

  // 2. Push to Supabase station_state -> updates radionexo.co & mobile lock screens
  if (!SUPABASE_URL || !SUPABASE_KEY) return { ok: true, supabase: false };

  return new Promise((resolve) => {
    const endpoint = new URL('/rest/v1/station_state?id=eq.current', SUPABASE_URL);
    const body = JSON.stringify({
      current_song_title: cleanTitle,
      current_song_artist: cleanArtist,
      is_live: true,
      updated_at: new Date().toISOString(),
    });
    const req = https.request(
      endpoint,
      {
        method: 'PATCH',
        timeout: 5000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          Prefer: 'return=minimal',
        },
      },
      (res) => {
        res.resume();
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, supabase: true });
      }
    );
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout' });
    });
    req.write(body);
    req.end();
  });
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
    title: 'DJ NEXO · RoninDJ — Consola Profesional · Radio Nexo',
    backgroundColor: '#090a0d',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.maximize();
}

app.whenReady().then(async () => {
  await startLocalMediaServer();

  // Auto-grant microphone, audio output selection & Web MIDI permissions
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = new Set(['media', 'midi', 'midiSysex', 'speaker-selection']);
    callback(allowed.has(permission));
  });

  // IPC Handlers
  ipcMain.handle('app:getConfig', () => ({
    defaultMusicDir: DEFAULT_MUSIC_DIR,
    mediaServerPort,
    externalRadioName: EXTERNAL_RADIO_NAME,
    tunnelUrl: TUNNEL_URL,
  }));

  ipcMain.handle('library:scan', (_evt, dirPath) => {
    return scanMusicFolder(dirPath || DEFAULT_MUSIC_DIR);
  });

  ipcMain.handle('library:pickFolder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar carpeta de música para RoninDJ',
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

  ipcMain.handle('bridge:status', () => localBridgeRequest('GET', '/status'));

  ipcMain.handle('bridge:setTarget', (_evt, target) =>
    localBridgeRequest('POST', '/broadcast-target', { target })
  );

  ipcMain.handle('bridge:start', async () => {
    const check = await localBridgeRequest('GET', '/status');
    if (check.ok) return { ok: true, alreadyRunning: true };

    const tunnelScript = path.join(WORKSPACE_ROOT, 'bridge-server', 'start-tunnel.js');
    if (!fs.existsSync(tunnelScript)) {
      return { ok: false, error: 'No se encontró bridge-server/start-tunnel.js' };
    }
    bridgeChild = spawn(process.execPath, [tunnelScript], {
      cwd: path.join(WORKSPACE_ROOT, 'bridge-server'),
      detached: true,
      stdio: 'ignore',
    });
    bridgeChild.unref();
    return { ok: true, started: true };
  });

  ipcMain.handle('radio:updateNowPlaying', (_evt, { title, artist }) =>
    syncNowPlaying(title, artist)
  );

  ipcMain.handle('auth:login', (_evt, { email, password }) =>
    supabaseLogin(email, password)
  );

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
