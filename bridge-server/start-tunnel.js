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
const CLOUDFLARE_TUNNEL_TOKEN = (process.env.CLOUDFLARE_TUNNEL_TOKEN || envVars.CLOUDFLARE_TUNNEL_TOKEN || '').trim();
const CLOUDFLARE_TUNNEL_NAME = (process.env.CLOUDFLARE_TUNNEL_NAME || envVars.CLOUDFLARE_TUNNEL_NAME || '').trim();
const CLOUDFLARE_TUNNEL_URL = (process.env.CLOUDFLARE_TUNNEL_URL || envVars.CLOUDFLARE_TUNNEL_URL || '').trim().replace(/\/+$/, '');

function syncBridgeUrlToSupabase(bridgeUrl) {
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
        console.log('  ✅ RADIO NEXO ONLINE — SINCRONIZADO CON RADIONEXO.CO');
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
  windowsHide: true,
});

bridgeProc.on('exit', (code) => {
  console.log(`[Bridge] Servidor detenido (código ${code}).`);
  process.exit(code || 0);
});

// 3. Start Cloudflare Quick Tunnel (100% gratis, tráfico ilimitado, HTTPS + WSS automático)
let tunnelProc = null;
let isShuttingDown = false;
let tunnelAttempt = 0;

function launchCloudflareTunnel() {
  if (isShuttingDown) return;
  if (!fs.existsSync(CLOUDFLARED_BIN)) {
    console.error('[Error] No se encontró bridge-server/cloudflared.exe');
    process.exit(1);
  }

  tunnelAttempt++;
  const useHttp2 = tunnelAttempt >= 2;

  // Permanent Cloudflare Named Tunnel mode (100% stable, fixed URL like https://antena.radionexo.co)
  if (CLOUDFLARE_TUNNEL_TOKEN || CLOUDFLARE_TUNNEL_NAME) {
    console.log(
      `[2/2] Conectando Túnel Permanente de Cloudflare (${CLOUDFLARE_TUNNEL_URL || CLOUDFLARE_TUNNEL_NAME})${useHttp2 ? ' (modo HTTP/2)' : ''}...`
    );
    const cfArgs = ['tunnel', '--no-autoupdate'];
    if (useHttp2) {
      cfArgs.push('--protocol', 'http2');
    }
    if (CLOUDFLARE_TUNNEL_TOKEN) {
      cfArgs.push('run', '--token', CLOUDFLARE_TUNNEL_TOKEN);
    } else {
      cfArgs.push('run', CLOUDFLARE_TUNNEL_NAME);
    }

    tunnelProc = spawn(CLOUDFLARED_BIN, cfArgs, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

    let syncedPermanent = false;
    let lastErrorLines = [];
    const handleNamedOutput = (chunk) => {
      const text = chunk.toString();
      if (!syncedPermanent && /Registered tunnel connection/i.test(text)) {
        syncedPermanent = true;
        tunnelAttempt = 0;
        if (CLOUDFLARE_TUNNEL_URL) {
          syncBridgeUrlToSupabase(CLOUDFLARE_TUNNEL_URL);
        } else {
          console.log('\n✅ Túnel Permanente conectado. Agrega CLOUDFLARE_TUNNEL_URL en .env.local para sincronizarlo automáticamente.\n');
        }
      }
      if (/ERR|failed|error/i.test(text)) {
        lastErrorLines = text.trim().split(/\r?\n/).slice(-3);
      }
    };

    tunnelProc.stdout.on('data', handleNamedOutput);
    tunnelProc.stderr.on('data', handleNamedOutput);

    tunnelProc.on('exit', (code) => {
      if (isShuttingDown) return;
      console.warn(`[Cloudflare Túnel Permanente] Cerrado (código ${code}).`);
      if (lastErrorLines.length > 0) {
        console.warn('[Cloudflare Detalle]', lastErrorLines.join(' | '));
      }
      console.log('[Cloudflare Túnel Permanente] Reconectando en 3 segundos...');
      setTimeout(launchCloudflareTunnel, 3000);
    });
    return;
  }

  console.log(
    `[2/2] Abriendo túnel HTTPS ilimitado con Cloudflare${useHttp2 ? ' (modo HTTP/2)' : ''}...`
  );

  const cfArgs = ['tunnel', '--url', `http://127.0.0.1:${PORT}`, '--no-autoupdate'];
  if (useHttp2) {
    cfArgs.push('--protocol', 'http2');
  }

  tunnelProc = spawn(CLOUDFLARED_BIN, cfArgs, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  let syncedUrl = null;
  let lastErrorLines = [];
  const handleTunnelOutput = (chunk) => {
    const text = chunk.toString();
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && match[0] !== syncedUrl) {
      syncedUrl = match[0];
      tunnelAttempt = 0;
      syncBridgeUrlToSupabase(syncedUrl);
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
    console.log('[Cloudflare Tunnel] Reintentando conexión en 3 segundos...');
    setTimeout(launchCloudflareTunnel, 3000);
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
