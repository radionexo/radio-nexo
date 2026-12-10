'use client';

import { supabase, isSupabaseConfigured } from './supabase';

export interface DailyBroadcastMetrics {
  nexoSeconds: number;
  externalSeconds: number;
}

export type BroadcastMetricsMap = Record<string, DailyBroadcastMetrics>;

export interface WeeklyDayPoint {
  dateKey: string;
  dayLabel: string;
  nexoSeconds: number;
  externalSeconds: number;
  isToday: boolean;
}

const STORAGE_KEY = 'nexo_broadcast_metrics_v1';
const METRICS_ROW_ID = '88888888-8888-8888-8888-888888888888';
const METRICS_ROW_NAME = '__NEXO_BROADCAST_METRICS__';
const MAX_DAYS_RETAINED = 35;

const SHORT_DAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatBroadcastDuration(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  if (mins > 0) {
    return `${mins} min`;
  }
  return secs > 0 ? `${secs}s` : '0 min';
}

class BroadcastMetricsStore {
  private metrics: BroadcastMetricsMap = {};
  private listeners: Set<() => void> = new Set();
  private initialized = false;
  private lastSupabaseSyncAt = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      this.init();
    }
  }

  private init() {
    if (this.initialized) return;
    this.initialized = true;

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          this.metrics = parsed;
        }
      }
    } catch {}

    this.syncFromSupabase();
  }

  public async syncFromSupabase(): Promise<void> {
    if (!isSupabaseConfigured || !supabase) return;
    try {
      const { data, error } = await supabase
        .from('playlists')
        .select('description')
        .eq('id', METRICS_ROW_ID)
        .maybeSingle();

      if (!error && data?.description) {
        const remote = JSON.parse(data.description) as BroadcastMetricsMap;
        if (remote && typeof remote === 'object') {
          // Merge keeping the max value per day so we never lose local progress
          const merged: BroadcastMetricsMap = { ...this.metrics };
          for (const [dateKey, val] of Object.entries(remote)) {
            const cur = merged[dateKey] || { nexoSeconds: 0, externalSeconds: 0 };
            merged[dateKey] = {
              nexoSeconds: Math.max(cur.nexoSeconds || 0, val?.nexoSeconds || 0),
              externalSeconds: Math.max(cur.externalSeconds || 0, val?.externalSeconds || 0),
            };
          }
          this.metrics = this.pruneOldDays(merged);
          this.saveLocal();
          this.notify();
        }
      }
    } catch {}
  }

  private pruneOldDays(map: BroadcastMetricsMap): BroadcastMetricsMap {
    const keys = Object.keys(map).sort();
    if (keys.length <= MAX_DAYS_RETAINED) return map;
    const keep = keys.slice(-MAX_DAYS_RETAINED);
    const pruned: BroadcastMetricsMap = {};
    for (const k of keep) pruned[k] = map[k];
    return pruned;
  }

  private saveLocal() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.metrics));
    } catch {}
  }

  public async flushToSupabase(): Promise<void> {
    if (!isSupabaseConfigured || !supabase) return;
    this.lastSupabaseSyncAt = Date.now();
    try {
      await supabase.from('playlists').upsert(
        {
          id: METRICS_ROW_ID,
          name: METRICS_ROW_NAME,
          description: JSON.stringify(this.pruneOldDays(this.metrics)),
          cover_url: '/cover_default.webp',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    } catch {}
  }

  public recordBroadcastSeconds(target: 'nexo' | 'external' | 'both', deltaSeconds: number) {
    if (deltaSeconds <= 0) return;
    const key = getLocalDateKey();
    const cur = this.metrics[key] || { nexoSeconds: 0, externalSeconds: 0 };

    const addNexo = target === 'nexo' || target === 'both' ? deltaSeconds : 0;
    const addExt = target === 'external' || target === 'both' ? deltaSeconds : 0;

    this.metrics[key] = {
      nexoSeconds: (cur.nexoSeconds || 0) + addNexo,
      externalSeconds: (cur.externalSeconds || 0) + addExt,
    };

    this.metrics = this.pruneOldDays(this.metrics);
    this.saveLocal();
    this.notify();

    // Persist to Supabase every 30 seconds while live
    if (Date.now() - this.lastSupabaseSyncAt >= 30000) {
      this.flushToSupabase();
    }
  }

  public getWeeklySummary(): {
    days: WeeklyDayPoint[];
    totalNexoSeconds: number;
    totalExternalSeconds: number;
  } {
    const today = new Date();
    const todayKey = getLocalDateKey(today);
    const days: WeeklyDayPoint[] = [];
    let totalNexoSeconds = 0;
    let totalExternalSeconds = 0;

    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const key = getLocalDateKey(d);
      const entry = this.metrics[key] || { nexoSeconds: 0, externalSeconds: 0 };
      const nexo = entry.nexoSeconds || 0;
      const ext = entry.externalSeconds || 0;
      totalNexoSeconds += nexo;
      totalExternalSeconds += ext;

      days.push({
        dateKey: key,
        dayLabel: SHORT_DAYS_ES[d.getDay()],
        nexoSeconds: nexo,
        externalSeconds: ext,
        isToday: key === todayKey,
      });
    }

    return { days, totalNexoSeconds, totalExternalSeconds };
  }

  public async resetAllMetrics() {
    this.metrics = {};
    this.saveLocal();
    this.notify();
    await this.flushToSupabase();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    this.listeners.forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  }
}

export const broadcastMetricsStore = new BroadcastMetricsStore();
