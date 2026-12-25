import { supabase, isSupabaseConfigured } from './supabase';

export interface LiveGiveaway {
  id: string;
  prize: string;
  minNum: number;
  maxNum: number;
  secretHash: string;
  status: 'active' | 'won' | 'ended';
  winnerName?: string;
  winnerNumber?: number;
  startedAt: string;
  wonAt?: string;
}

export const GIVEAWAY_ROW_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const GIVEAWAY_ROW_NAME = '__NEXO_GIVEAWAY__';

// Pure deterministic 64-bit hex hash (100% identical across HTTPS, HTTP, iOS, Android & Desktop)
function hashStringDeterministic(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export async function hashGiveawayNumber(giveawayId: string, num: number): Promise<string> {
  return hashStringDeterministic(`nexo_giveaway::${giveawayId}::${Math.trunc(num)}`);
}

export async function fetchActiveGiveaway(): Promise<LiveGiveaway | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from('playlists')
      .select('id, description')
      .eq('id', GIVEAWAY_ROW_ID)
      .maybeSingle();

    if (error || !data?.description) return null;
    const parsed = JSON.parse(data.description) as LiveGiveaway;
    if (!parsed || !parsed.id || parsed.status === 'ended') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function saveGiveawayRow(giveaway: LiveGiveaway | null): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const payload: LiveGiveaway = giveaway || {
      id: 'none',
      prize: '',
      minNum: 1,
      maxNum: 100,
      secretHash: '',
      status: 'ended',
      startedAt: new Date().toISOString(),
    };

    const { error } = await supabase.from('playlists').upsert(
      {
        id: GIVEAWAY_ROW_ID,
        name: GIVEAWAY_ROW_NAME,
        description: JSON.stringify(payload),
      },
      { onConflict: 'id' }
    );
    return !error;
  } catch {
    return false;
  }
}

export async function startLiveGiveaway(params: {
  prize: string;
  secretNumber: number;
  minNum: number;
  maxNum: number;
}): Promise<{ ok: boolean; giveaway?: LiveGiveaway }> {
  const id = `gw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const secretHash = await hashGiveawayNumber(id, params.secretNumber);

  const giveaway: LiveGiveaway = {
    id,
    prize: String(params.prize || 'Premio Sorpresa Radio Nexo').trim().slice(0, 100),
    minNum: Math.trunc(params.minNum),
    maxNum: Math.trunc(params.maxNum),
    secretHash,
    status: 'active',
    startedAt: new Date().toISOString(),
  };

  const ok = await saveGiveawayRow(giveaway);
  if (ok && isSupabaseConfigured && supabase) {
    // Announce giveaway automatically in live chat
    try {
      await supabase.from('chat_messages').insert({
        user_name: '🎁 SORTEO RADIO NEXO',
        text: `🎉 ¡SORTEO EN VIVO! Premio: ${giveaway.prize}. El primero que escriba el número secreto (del ${giveaway.minNum} al ${giveaway.maxNum}) ¡GANA!`,
        is_dj: true,
        user_id: 'nexo_giveaway_bot',
      });
    } catch {}
  }

  return ok ? { ok: true, giveaway } : { ok: false };
}

export async function endLiveGiveaway(): Promise<boolean> {
  return saveGiveawayRow(null);
}

// Check if a listener's chat message contains the exact winning number
export async function checkGiveawayGuess(
  messageText: string,
  senderName: string
): Promise<{ won: boolean; giveaway?: LiveGiveaway }> {
  const trimmed = String(messageText || '').trim();
  // Extract a clean standalone integer guess (e.g. "42", "#42", "es el 42")
  const match = trimmed.match(/^-?#?\s*(\d{1,6})\s*$/i) || trimmed.match(/\b(\d{1,6})\b/);
  if (!match) return { won: false };

  const guessedNum = parseInt(match[1], 10);
  if (Number.isNaN(guessedNum)) return { won: false };

  const current = await fetchActiveGiveaway();
  if (!current || current.status !== 'active') return { won: false };
  if (guessedNum < current.minNum || guessedNum > current.maxNum) return { won: false };

  const guessHash = await hashGiveawayNumber(current.id, guessedNum);
  if (guessHash !== current.secretHash) return { won: false };

  // Re-verify from Supabase right before claiming win so only the FIRST person wins
  const fresh = await fetchActiveGiveaway();
  if (!fresh || fresh.status !== 'active' || fresh.id !== current.id) {
    return { won: false };
  }

  const wonGiveaway: LiveGiveaway = {
    ...fresh,
    status: 'won',
    winnerName: String(senderName || 'Oyente').trim().slice(0, 40),
    winnerNumber: guessedNum,
    wonAt: new Date().toISOString(),
  };

  const saved = await saveGiveawayRow(wonGiveaway);
  if (!saved) return { won: false };

  // Post official celebration message in chat
  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from('chat_messages').insert({
        user_name: '🏆 ¡TENEMOS GANADOR!',
        text: `🎉 ¡FELICIDADES ${wonGiveaway.winnerName}! Adivinó el número secreto (${guessedNum}) y ganó: ${wonGiveaway.prize} 🎁🔥`,
        is_dj: true,
        user_id: 'nexo_giveaway_bot',
      });
    } catch {}
  }

  return { won: true, giveaway: wonGiveaway };
}
