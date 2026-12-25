import { supabase, isSupabaseConfigured } from './supabase';

export interface VoiceNoteItem {
  id: string;
  senderName: string;
  note?: string;
  durationSec: number;
  mimeType: string;
  audioDataUrl: string;
  played?: boolean;
  createdAt: string;
}

export const VOICE_NOTES_ROW_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const VOICE_NOTES_ROW_NAME = '__NEXO_VOICE_NOTES__';
const MAX_STORED_NOTES = 12;

export async function fetchVoiceNotes(): Promise<VoiceNoteItem[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from('playlists')
      .select('id, description')
      .eq('id', VOICE_NOTES_ROW_ID)
      .maybeSingle();

    if (error || !data?.description) return [];
    const parsed = JSON.parse(data.description);
    return Array.isArray(parsed) ? (parsed as VoiceNoteItem[]) : [];
  } catch {
    return [];
  }
}

async function saveVoiceNotes(items: VoiceNoteItem[]): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const { error } = await supabase.from('playlists').upsert(
      {
        id: VOICE_NOTES_ROW_ID,
        name: VOICE_NOTES_ROW_NAME,
        description: JSON.stringify(items.slice(0, MAX_STORED_NOTES)),
      },
      { onConflict: 'id' }
    );
    return !error;
  } catch {
    return false;
  }
}

export async function submitVoiceNote(params: {
  senderName: string;
  note?: string;
  durationSec: number;
  mimeType: string;
  audioDataUrl: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!params.audioDataUrl || params.audioDataUrl.length > 350000) {
    return { ok: false, error: 'El audio es demasiado pesado. Intenta grabar menos de 15 segundos.' };
  }

  const current = await fetchVoiceNotes();
  const nextItem: VoiceNoteItem = {
    id: `vn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    senderName: String(params.senderName || 'Oyente').trim().slice(0, 40),
    note: String(params.note || '').trim().slice(0, 120) || undefined,
    durationSec: Math.max(1, Math.min(15, Math.round(params.durationSec))),
    mimeType: params.mimeType || 'audio/webm',
    audioDataUrl: params.audioDataUrl,
    played: false,
    createdAt: new Date().toISOString(),
  };

  const ok = await saveVoiceNotes([nextItem, ...current].slice(0, MAX_STORED_NOTES));
  return ok ? { ok: true } : { ok: false, error: 'No se pudo enviar el audio a cabina. Intenta de nuevo.' };
}

export async function deleteVoiceNote(id: string): Promise<boolean> {
  const current = await fetchVoiceNotes();
  return saveVoiceNotes(current.filter((n) => n.id !== id));
}
