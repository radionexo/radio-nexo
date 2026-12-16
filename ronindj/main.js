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
  const iconPath = path.join(WORKSPACE_ROOT, 'public', 'isotipo_nexo.png');
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1180,
    minHeight: 740,
    title: 'RoninDJ — Consola Profesional · Radio Nexo',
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

  createWindow();
});

app.on('window-all-closed', () => {
  if (mediaServer) {
    try {
      mediaServer.close();
    } catch {}
  }
  if (process.platform !== 'darwin') app.quit();
});
