import { supabase, isSupabaseConfigured } from './supabase';

export interface RadioPermissions {
  nexo: boolean;
  exodus: boolean;
  orion: boolean;
  name?: string;
  lastSeen?: string;
}

export interface DjPermissionsConfig {
  admins: string[];
  users: Record<string, RadioPermissions>;
}

export const PERMISSIONS_ROW_ID = '88888888-8888-4888-8888-888888888888';
export const PERMISSIONS_ROW_NAME = '__NEXO_DJ_PERMISSIONS__';

export const DEFAULT_ADMINS = [
  'pedrojmcalderon@gmail.com',
  'radionexo.co@gmail.com',
];

export const DEFAULT_GUEST_PERMS: RadioPermissions = {
  nexo: true,
  exodus: false,
  orion: false,
};

export const FULL_ADMIN_PERMS: RadioPermissions = {
  nexo: true,
  exodus: true,
  orion: true,
};

export function normalizeEmail(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

export function isAdminEmail(email: string | null | undefined, config: DjPermissionsConfig): boolean {
  const norm = normalizeEmail(email);
  if (!norm) return false;
  const adminSet = new Set([
    ...DEFAULT_ADMINS.map(normalizeEmail),
    ...(config.admins || []).map(normalizeEmail),
  ]);
  return adminSet.has(norm);
}

export function resolveUserRadioPermissions(
  email: string | null | undefined,
  config: DjPermissionsConfig,
  metadataAllowed?: string[] | null
): { isAdmin: boolean; permissions: RadioPermissions } {
  const norm = normalizeEmail(email);
  const admin = isAdminEmail(norm, config);
  if (admin) {
    return { isAdmin: true, permissions: { ...FULL_ADMIN_PERMS } };
  }

  // 1. Explicit Supabase permissions table override (highest priority)
  const direct = config.users?.[norm];
  if (direct) {
    return {
      isAdmin: false,
      permissions: {
        nexo: Boolean(direct.nexo),
        exodus: Boolean(direct.exodus),
        orion: Boolean(direct.orion),
      },
    };
  }

  // 2. Optional Supabase Auth app_metadata / user_metadata allowed_radios array
  if (Array.isArray(metadataAllowed)) {
    const set = new Set(metadataAllowed.map((r) => String(r).toLowerCase().trim()));
    return {
      isAdmin: false,
      permissions: {
        nexo: set.has('nexo'),
        exodus: set.has('exodus'),
        orion: set.has('orion'),
      },
    };
  }

  // 3. Safe strict default: non-admin DJs can ONLY broadcast to Radio Nexo
  return { isAdmin: false, permissions: { ...DEFAULT_GUEST_PERMS } };
}

export async function fetchDjPermissionsConfig(): Promise<DjPermissionsConfig> {
  const fallback: DjPermissionsConfig = {
    admins: [...DEFAULT_ADMINS],
    users: {},
  };
  if (!isSupabaseConfigured || !supabase) return fallback;

  try {
    const { data, error } = await supabase
      .from('playlists')
      .select('id, description')
      .eq('id', PERMISSIONS_ROW_ID)
      .maybeSingle();

    if (error || !data?.description) return fallback;
    const parsed = JSON.parse(data.description);
    const users: Record<string, RadioPermissions> = {};
    if (parsed?.users && typeof parsed.users === 'object') {
      for (const [k, v] of Object.entries(parsed.users)) {
        const nk = normalizeEmail(k);
        if (!nk || !v || typeof v !== 'object') continue;
        const val = v as Partial<RadioPermissions>;
        users[nk] = {
          nexo: val.nexo !== false,
          exodus: Boolean(val.exodus),
          orion: Boolean(val.orion),
          ...(val.name ? { name: String(val.name).slice(0, 40) } : {}),
          ...(val.lastSeen ? { lastSeen: String(val.lastSeen) } : {}),
        };
      }
    }
    const admins = Array.isArray(parsed?.admins)
      ? Array.from(new Set([...DEFAULT_ADMINS, ...parsed.admins.map(normalizeEmail)]))
      : [...DEFAULT_ADMINS];
    return { admins, users };
  } catch {
    return fallback;
  }
}

export async function saveDjPermissionsConfig(config: DjPermissionsConfig): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const cleanUsers: Record<string, RadioPermissions> = {};
    for (const [k, v] of Object.entries(config.users || {})) {
      const nk = normalizeEmail(k);
      if (!nk) continue;
      cleanUsers[nk] = {
        nexo: Boolean(v.nexo),
        exodus: Boolean(v.exodus),
        orion: Boolean(v.orion),
        ...(v.name ? { name: String(v.name).slice(0, 40) } : {}),
        ...(v.lastSeen ? { lastSeen: String(v.lastSeen) } : {}),
      };
    }
    const payload: DjPermissionsConfig = {
      admins: Array.from(new Set([...DEFAULT_ADMINS, ...(config.admins || []).map(normalizeEmail)])),
      users: cleanUsers,
    };

    const { error } = await supabase.from('playlists').upsert(
      {
        id: PERMISSIONS_ROW_ID,
        name: PERMISSIONS_ROW_NAME,
        description: JSON.stringify(payload),
      },
      { onConflict: 'id' }
    );
    return !error;
  } catch {
    return false;
  }
}

// Auto-register any DJ who signs in so they appear automatically in /studio -> Permisos
export async function registerDjSeen(email: string, name?: string): Promise<void> {
  const norm = normalizeEmail(email);
  if (!norm || !norm.includes('@')) return;
  const cfg = await fetchDjPermissionsConfig();
  if (isAdminEmail(norm, cfg)) return;
  const existing = cfg.users[norm];
  const nowIso = new Date().toISOString();
  cfg.users[norm] = existing
    ? { ...existing, name: name || existing.name, lastSeen: nowIso }
    : { ...DEFAULT_GUEST_PERMS, name: name || norm.split('@')[0], lastSeen: nowIso };
  await saveDjPermissionsConfig(cfg);
}
