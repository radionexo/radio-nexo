// Automatic HD Album Artwork lookup (iTunes Search API — free, zero API keys) + Recent Tracks History + Haptics

export interface RecentTrackItem {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string;
  playedAt: string;
}

const ARTWORK_CACHE_KEY = 'nexo_artwork_cache_v1';
const RECENT_TRACKS_KEY = 'nexo_recent_tracks_v1';
const DEFAULT_COVER = '/cover_default.webp';

const IGNORED_TITLES = /^(radio\s*nexo|dj\s*en\s*vivo|en\s*vivo|en\s*espera|summer\s*vibes|dj\s*nexo|transmisi[oó]n\s*en\s*vivo)$/i;

const memoryCache = new Map<string, string>();
let cacheLoaded = false;

function loadArtworkCache() {
  if (cacheLoaded || typeof window === 'undefined') return;
  cacheLoaded = true;
  try {
    const raw = localStorage.getItem(ARTWORK_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.entries(parsed).forEach(([k, v]) => {
          if (typeof v === 'string') memoryCache.set(k, v);
        });
      }
    }
  } catch {}
}

function saveArtworkCache() {
  if (typeof window === 'undefined') return;
  try {
    const entries = Array.from(memoryCache.entries()).slice(-80);
    localStorage.setItem(ARTWORK_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

export function hapticTap(durationMs = 12) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(durationMs);
    }
  } catch {}
}

export async function resolveTrackArtwork(title: string, artist: string): Promise<string> {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || '').trim();

  if (!cleanTitle || IGNORED_TITLES.test(cleanTitle)) {
    return DEFAULT_COVER;
  }

  loadArtworkCache();
  const isGenericArtist = /radio\s*nexo|dj\s*nexo|ronindj|sesi[oó]n|en\s*directo|en\s*vivo|spotify/i.test(cleanArtist);
  const query = isGenericArtist ? cleanTitle : `${cleanArtist} ${cleanTitle}`;
  const cacheKey = query.toLowerCase().replace(/\s+/g, ' ').trim();

  if (memoryCache.has(cacheKey)) {
    return memoryCache.get(cacheKey) || DEFAULT_COVER;
  }

  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
    if (!res.ok) return DEFAULT_COVER;
    const data = await res.json();
    const rawArt: string | undefined = data?.results?.[0]?.artworkUrl100;
    if (rawArt) {
      const hdArt = rawArt.replace(/100x100bb/i, '600x600bb');
      memoryCache.set(cacheKey, hdArt);
      saveArtworkCache();
      return hdArt;
    }
  } catch {}

  memoryCache.set(cacheKey, DEFAULT_COVER);
  saveArtworkCache();
  return DEFAULT_COVER;
}

export function getRecentTracks(): RecentTrackItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_TRACKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordRecentTrack(title: string, artist: string, artworkUrl: string): RecentTrackItem[] {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || 'Radio Nexo').trim();
  if (!cleanTitle || IGNORED_TITLES.test(cleanTitle)) {
    return getRecentTracks();
  }

  const current = getRecentTracks();
  const key = `${cleanTitle.toLowerCase()}::${cleanArtist.toLowerCase()}`;
  const filtered = current.filter(
    (item) => `${item.title.toLowerCase()}::${item.artist.toLowerCase()}` !== key
  );

  const nextItem: RecentTrackItem = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: cleanTitle,
    artist: cleanArtist,
    artworkUrl: artworkUrl || DEFAULT_COVER,
    playedAt: new Date().toISOString(),
  };

  const updated = [nextItem, ...filtered].slice(0, 12);
  try {
    localStorage.setItem(RECENT_TRACKS_KEY, JSON.stringify(updated));
  } catch {}
  return updated;
}

export function getSpotifySearchUrl(title: string, artist: string): string {
  const isGenericArtist = /radio\s*nexo|dj\s*nexo|ronindj|en\s*vivo/i.test(artist || '');
  const q = isGenericArtist ? title : `${title} ${artist}`;
  return `https://open.spotify.com/search/${encodeURIComponent(q.trim())}`;
}
