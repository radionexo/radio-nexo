import { supabase, isSupabaseConfigured } from './supabase';

export interface TopSongEntry {
  key: string;
  title: string;
  artist: string;
  artworkUrl: string;
  likes: number;
  updatedAt: string;
}

const TOP_SONGS_ROW_ID = '99999999-9999-4999-8999-999999999999';
const TOP_SONGS_ROW_NAME = '__NEXO_TOP_SONGS__';
const LIKED_LOCAL_KEY = 'nexo_liked_songs_v1';

export function buildSongLikeKey(title: string, artist: string): string {
  return `${String(title || '').trim().toLowerCase()}:::${String(artist || '').trim().toLowerCase()}`;
}

export function hasLikedSongLocally(key: string): boolean {
  if (typeof window === 'undefined' || !key) return false;
  try {
    const arr = JSON.parse(localStorage.getItem(LIKED_LOCAL_KEY) || '[]');
    return Array.isArray(arr) && arr.includes(key);
  } catch {
    return false;
  }
}

function markLikedLocally(key: string) {
  if (typeof window === 'undefined' || !key) return;
  try {
    const arr = JSON.parse(localStorage.getItem(LIKED_LOCAL_KEY) || '[]');
    const next = Array.isArray(arr) ? Array.from(new Set([...arr, key])).slice(-200) : [key];
    localStorage.setItem(LIKED_LOCAL_KEY, JSON.stringify(next));
  } catch {}
}

export async function fetchTopSongs(): Promise<TopSongEntry[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from('playlists')
      .select('id, description')
      .eq('id', TOP_SONGS_ROW_ID)
      .maybeSingle();

    if (error || !data?.description) return [];
    const parsed = JSON.parse(data.description);
    if (!Array.isArray(parsed)) return [];
    return (parsed as TopSongEntry[])
      .filter((x) => x && x.title && x.likes > 0)
      .sort((a, b) => b.likes - a.likes);
  } catch {
    return [];
  }
}

export async function likeSong(
  title: string,
  artist: string,
  artworkUrl: string
): Promise<{ ok: boolean; likes: number; alreadyLiked?: boolean }> {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || 'Radio Nexo').trim();
  if (!cleanTitle || /^(dj\s*en\s*vivo|radio\s*nexo|en\s*espera)$/i.test(cleanTitle)) {
    return { ok: false, likes: 0 };
  }

  const key = buildSongLikeKey(cleanTitle, cleanArtist);
  const current = await fetchTopSongs();
  const existing = current.find((s) => s.key === key);

  if (hasLikedSongLocally(key)) {
    return { ok: true, likes: existing?.likes || 1, alreadyLiked: true };
  }

  let nextLikes = 1;
  let updated: TopSongEntry[];
  if (existing) {
    nextLikes = existing.likes + 1;
    updated = current.map((s) =>
      s.key === key
        ? {
            ...s,
            likes: nextLikes,
            artworkUrl: artworkUrl && artworkUrl.startsWith('http') ? artworkUrl : s.artworkUrl,
            updatedAt: new Date().toISOString(),
          }
        : s
    );
  } else {
    updated = [
      ...current,
      {
        key,
        title: cleanTitle,
        artist: cleanArtist,
        artworkUrl: artworkUrl || '/cover_default.webp',
        likes: 1,
        updatedAt: new Date().toISOString(),
      },
    ];
  }

  // Keep top 40 songs cleanly sorted
  updated = updated.sort((a, b) => b.likes - a.likes).slice(0, 40);
  markLikedLocally(key);

  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from('playlists').upsert(
        {
          id: TOP_SONGS_ROW_ID,
          name: TOP_SONGS_ROW_NAME,
          description: JSON.stringify(updated),
        },
        { onConflict: 'id' }
      );
    } catch {}
  }

  return { ok: true, likes: nextLikes };
}
