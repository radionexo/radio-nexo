const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_LOCAL_PATH = path.join(ROOT_DIR, '.env.local');
const CLOUDFLARED_BIN = path.join(__dirname, 'cloudflared.exe');
const PORT = process.env.PORT || '8000';

// 1. Load Supabase credentials from ../.env.local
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
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || envVars.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || envVars.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function checkUrlReachable(bridgeUrl) {
  return new Promise((resolve) => {
    const req = https.get(`${bridgeUrl}/status`, { timeout: 4000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function syncBridgeUrlToSupabase(bridgeUrl, providerLabel = 'Cloudflare Tunnel') {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.warn('[Sync] Faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.local');
    return;
  }

  const endpoint = new URL('/rest/v1/station_state?id=eq.current', SUPABASE_URL);
  const body = JSON.stringify({
    current_song_url: bridgeUrl,
    updated_at: new Date().toISOString(),
  });

  const req = https.request(
    endpoint,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Prefer: 'return=minimal',
      },
    },
    (res) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        console.log('\n==============================================================');
        console.log(`  ✅ RADIO NEXO ONLINE — SINCRONIZADO CON RADIONEXO.CO (${providerLabel})`);
        console.log(`  📡 Túnel HTTPS:  ${bridgeUrl}`);
        console.log(`  🎧 Stream MP3:   ${bridgeUrl}/live`);
        console.log(`  🍎 Stream iOS:   ${bridgeUrl}/hls/live.m3u8`);
        console.log('  🎙️  Ya puedes abrir radionexo.co/studio y darle ENTRAR AL AIRE');
        console.log('  ⚠️  Deja esta ventana abierta mientras transmites.');
        console.log('==============================================================\n');
      } else {
        console.error(`[Sync] Error actualizando Supabase (HTTP ${res.statusCode})`);
      }
    }
  );

  req.on('error', (err) => {
    console.error('[Sync] Error de red con Supabase:', err.message);
  });

  req.write(body);
  req.end();
}

// 2. Start local MP3 + Apple HLS bridge-server
console.log('[1/2] Iniciando NEXO Radio Bridge Server (MP3 128k + Apple HLS iOS)...');
const bridgeProc = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
  env: {
    ...envVars,
    ...process.env,
    PORT,
    STREAM_BITRATE: process.env.STREAM_BITRATE || '128',
  },
  stdio: 'inherit',
});

bridgeProc.on('exit', (code) => {
  console.log(`[Bridge] Servidor detenido (código ${code}).`);
  process.exit(code || 0);
});

// 3. Start HTTPS Tunnel (Cloudflare primary + automatic localhost.run SSH failover if Cloudflare DNS fails)
let tunnelProc = null;
let isShuttingDown = false;
let tunnelAttempt = 0;

function stopActiveTunnel() {
  if (tunnelProc) {
    try {
      tunnelProc.removeAllListeners('exit');
      tunnelProc.kill();
    } catch {}
    tunnelProc = null;
  }
}

function launchBackupSshTunnel() {
  if (isShuttingDown) return;
  stopActiveTunnel();
  console.log('[2/2] ⚡ Activando túnel HTTPS de respaldo (localhost.run)...');

  tunnelProc = spawn(
    'ssh',
    [
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'UserKnownHostsFile=NUL',
      '-o', 'BatchMode=yes',
      '-o', 'ServerAliveInterval=30',
      '-o', 'ServerAliveCountMax=3',
      '-R', `80:127.0.0.1:${PORT}`,
      'nokey@localhost.run',
      '--',
      '--output',
      'json',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let syncedUrl = null;
  let outputBuffer = '';

  const handleSshOutput = (chunk) => {
    const text = chunk.toString();
    outputBuffer = (outputBuffer + text).slice(-8000);

    // Match either explicit https://*.lhr.life or JSON "address":"*.lhr.life"
    let foundUrl = null;
    const httpsMatch = outputBuffer.match(/https:\/\/[a-z0-9.-]+\.lhr\.life/i);
    if (httpsMatch) {
      foundUrl = httpsMatch[0];
    } else {
      const addrMatch = outputBuffer.match(/"address"\s*:\s*"([a-z0-9.-]+\.lhr\.life)"/i);
      if (addrMatch) {
        foundUrl = `https://${addrMatch[1]}`;
      }
    }

    if (foundUrl && foundUrl !== syncedUrl) {
      syncedUrl = foundUrl;
      syncBridgeUrlToSupabase(syncedUrl, 'Túnel Respaldo HTTPS');
    }
  };

  tunnelProc.stdout.on('data', handleSshOutput);
  tunnelProc.stderr.on('data', handleSshOutput);

  tunnelProc.on('exit', (code) => {
    if (isShuttingDown) return;
    console.warn(`[Túnel Respaldo] Cerrado (código ${code}). Reintentando en 3 segundos...`);
    setTimeout(launchBackupSshTunnel, 3000);
  });
}

function launchCloudflareTunnel() {
  if (isShuttingDown) return;
  stopActiveTunnel();

  if (!fs.existsSync(CLOUDFLARED_BIN)) {
    console.warn('[Aviso] No se encontró cloudflared.exe, usando túnel de respaldo...');
    launchBackupSshTunnel();
    return;
  }

  tunnelAttempt++;
  const useHttp2 = tunnelAttempt >= 2;
  console.log(
    `[2/2] Abriendo túnel HTTPS ilimitado con Cloudflare${useHttp2 ? ' (modo HTTP/2)' : ''}...`
  );

  const cfArgs = ['tunnel', '--url', `http://127.0.0.1:${PORT}`, '--no-autoupdate'];
  if (useHttp2) {
    cfArgs.push('--protocol', 'http2');
  }

  tunnelProc = spawn(CLOUDFLARED_BIN, cfArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

  let candidateUrl = null;
  let verified = false;
  let lastErrorLines = [];

  const verifyOrFailover = async (url) => {
    for (let i = 1; i <= 5; i++) {
      if (isShuttingDown || verified) return;
      await new Promise((r) => setTimeout(r, 2000));
      const ok = await checkUrlReachable(url);
      if (ok) {
        verified = true;
        tunnelAttempt = 0;
        syncBridgeUrlToSupabase(url, 'Cloudflare Tunnel');
        return;
      }
    }
    if (!isShuttingDown && !verified) {
      console.warn(
        `[Cloudflare Tunnel] El dominio ${url} no respondió (posible caída temporal de DNS de trycloudflare.com).`
      );
      launchBackupSshTunnel();
    }
  };

  const handleTunnelOutput = (chunk) => {
    const text = chunk.toString();
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && match[0] !== candidateUrl) {
      candidateUrl = match[0];
      console.log(`[Cloudflare Tunnel] URL generada: ${candidateUrl} — verificando conexión pública...`);
      verifyOrFailover(candidateUrl);
    }
    if (/ERR|failed|error/i.test(text)) {
      lastErrorLines = text.trim().split(/\r?\n/).slice(-3);
    }
  };

  tunnelProc.stdout.on('data', handleTunnelOutput);
  tunnelProc.stderr.on('data', handleTunnelOutput);

  tunnelProc.on('exit', (code) => {
    if (isShuttingDown) return;
    console.warn(`[Cloudflare Tunnel] Cerrado (código ${code}).`);
    if (lastErrorLines.length > 0) {
      console.warn('[Cloudflare Detalle]', lastErrorLines.join(' | '));
    }
    if (tunnelAttempt >= 2) {
      launchBackupSshTunnel();
    } else {
      console.log('[Cloudflare Tunnel] Reintentando en modo HTTP/2 en 3 segundos...');
      setTimeout(launchCloudflareTunnel, 3000);
    }
  });
}

setTimeout(launchCloudflareTunnel, 1000);

process.on('SIGINT', () => {
  isShuttingDown = true;
  console.log('\nCerrando transmisión de Radio Nexo...');
  try { if (tunnelProc) tunnelProc.kill(); } catch {}
  try { bridgeProc.kill(); } catch {}
  process.exit(0);
});
