'use client';

import React, { useState, useEffect, useRef, useCallback, memo } from 'react';
import Link from 'next/link';
import {
  Mic,
  Radio,
  ExternalLink,
  Users,
  Settings2,
  Signal,
  Sliders,
  Sparkles,
  Check,
  Wifi,
  WifiOff,
  Type,
  BellRing,
  Activity,
  RefreshCw,
} from 'lucide-react';
import { audioEngine } from '@/lib/audioEngine';
import { radioStore } from '@/lib/radioStore';
import { chatStore } from '@/lib/chatStore';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  fetchDjPermissionsConfig,
  saveDjPermissionsConfig,
  resolveUserRadioPermissions,
  registerDjSeen,
  DEFAULT_GUEST_PERMS,
  normalizeEmail,
  DjPermissionsConfig,
  RadioPermissions,
} from '@/lib/djPermissions';
import { fetchTopSongs, TopSongEntry } from '@/lib/songLikesStore';
import {
  fetchActiveGiveaway,
  startLiveGiveaway,
  endLiveGiveaway,
  checkGiveawayGuess,
  LiveGiveaway,
} from '@/lib/giveawayStore';
import { broadcastMetricsStore } from '@/lib/broadcastMetricsStore';
import { reactionsBus, LiveReactionEvent } from '@/lib/reactionsBus';
import { StudioChatHub } from '@/components/studio/StudioChatHub';
import { StudioPushPanel } from '@/components/studio/StudioPushPanel';
import { MicrophoneSettingsModal } from '@/components/studio/MicrophoneSettingsModal';
import { OnlineListenersModal } from '@/components/studio/OnlineListenersModal';
import { DiscordSettingsModal } from '@/components/studio/DiscordSettingsModal';
import { StationState, OnlineListener } from '@/lib/types';

// Pre-allocated static index arrays to avoid GC allocations at 20fps
const VU_BARS = Array.from({ length: 24 }, (_, i) => i);
const WAVE_BARS = Array.from({ length: 28 }, (_, i) => i);
const EMPTY_SONGS: never[] = [];

const formatAirTime = (totalSecs: number) => {
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const s = Math.floor(totalSecs % 60);
  return `${h < 10 ? '0' : ''}${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
};

// Isolated Air Time Clock so 1-second ticks never re-render heavy sibling components
const AirTimeClock = memo(function AirTimeClock({
  className = 'text-2xl font-extrabold text-white font-mono tracking-wider drop-shadow-md',
}: {
  className?: string;
}) {
  const [secs, setSecs] = useState(() => audioEngine.getState().airTimeSeconds);

  useEffect(() => {
    const unsub = audioEngine.subscribe(() => {
      const next = audioEngine.getState().airTimeSeconds;
      setSecs((prev) => (prev === next ? prev : next));
    });
    return () => unsub();
  }, []);

  return <span className={className}>{formatAirTime(secs)}</span>;
});

const StudioMicVuMeter = memo(function StudioMicVuMeter() {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    let lastTime = 0;
    const unsub = audioEngine.subscribeLevels((lvl) => {
      const now = performance.now();
      if (now - lastTime >= 50) {
        lastTime = now;
        setLevel(lvl.mic);
      }
    });
    return () => unsub();
  }, []);

  const bars = VU_BARS.length;
  const peakIdx = Math.floor(bars * 0.8);
  const midIdx = Math.floor(bars * 0.55);

  return (
    <div className="h-2.5 w-full bg-neutral-900 rounded-full overflow-hidden flex gap-0.5 p-0.5">
      {VU_BARS.map((i) => {
        const isActive = (level / 100) * bars > i;
        return (
          <div
            key={i}
            className={`flex-1 rounded-sm transition-colors duration-75 ${
              isActive
                ? i > peakIdx
                  ? 'bg-rose-500 shadow-sm shadow-rose-500/50'
                  : i > midIdx
                  ? 'bg-amber-400'
                  : 'bg-emerald-400'
                : 'bg-neutral-800'
            }`}
          />
        );
      })}
    </div>
  );
});

const LiveWaveform = memo(function LiveWaveform({ isActive }: { isActive: boolean }) {
  const [micLevel, setMicLevel] = useState(0);

  useEffect(() => {
    if (!isActive) {
      setMicLevel(0);
      return;
    }
    let lastTime = 0;
    const unsub = audioEngine.subscribeLevels((lvl) => {
      const now = performance.now();
      if (now - lastTime >= 55) {
        lastTime = now;
        setMicLevel(lvl.mic);
      }
    });
    return () => unsub();
  }, [isActive]);

  return (
    <div className="flex items-center justify-center gap-1 h-12 py-1">
      {WAVE_BARS.map((i) => {
        const heightPercent = isActive
          ? Math.max(16, Math.min(100, (micLevel / 100) * 100 * (0.55 + Math.sin(i * 0.6) * 0.45)))
          : 14;
        return (
          <div
            key={i}
            className={`w-1 rounded-full transition-all duration-75 ${
              isActive ? 'bg-gradient-to-t from-rose-600 via-rose-400 to-[#e5b45f]' : 'bg-white/15'
            }`}
            style={{ height: `${heightPercent}%` }}
          />
        );
      })}
    </div>
  );
});

const MemoStudioChatHub = memo(StudioChatHub);

const SOUNDBOARD_EFFECTS: {
  id: 'airhorn' | 'applause' | 'riser' | 'chime' | 'boom' | 'jingle';
  label: string;
  emoji: string;
  keyHint: string;
}[] = [
  { id: 'airhorn', label: 'Airhorn DJ', emoji: '📯', keyHint: '1' },
  { id: 'applause', label: 'Aplausos', emoji: '👏', keyHint: '2' },
  { id: 'riser', label: 'Subida', emoji: '🚀', keyHint: '3' },
  { id: 'chime', label: 'Campana', emoji: '🔔', keyHint: '4' },
  { id: 'boom', label: 'Boom', emoji: '💥', keyHint: '5' },
  { id: 'jingle', label: 'Jingle Nexo', emoji: '✨', keyHint: '6' },
];

type ConsoleTab = 'mixer' | 'push' | 'signal' | 'top' | 'giveaway' | 'permissions';

export default function StudioDashboardPage() {
  const [stationState, setStationState] = useState<StationState>(radioStore.getStationState());
  const [isMicOnAir, setIsMicOnAir] = useState(() => audioEngine.getState().isMicOnAir);
  const [isBroadcasting, setIsBroadcasting] = useState(() => audioEngine.getState().isBroadcasting);
  const [micVolume, setMicVolume] = useState(() => audioEngine.getState().micVolume);
  const [masterVolume, setMasterVolume] = useState(() => audioEngine.getState().masterVolume);
  const [micMode, setMicMode] = useState(() => audioEngine.getState().micMode);

  const [micError, setMicError] = useState('');
  const [isMicModalOpen, setIsMicModalOpen] = useState(false);
  const [isListenersModalOpen, setIsListenersModalOpen] = useState(false);
  const [isDiscordModalOpen, setIsDiscordModalOpen] = useState(false);
  const [onlineListeners, setOnlineListeners] = useState<OnlineListener[]>([]);
  const [activeTab, setActiveTab] = useState<ConsoleTab>('mixer');

  // Live Show Title / Subtitle editor
  const [showTitleInput, setShowTitleInput] = useState(
    () => radioStore.getStationState().current_song_title || 'DJ EN VIVO'
  );
  const [showSubtitleInput, setShowSubtitleInput] = useState(
    () => radioStore.getStationState().current_song_artist || 'Sesión en Directo · Radio Nexo'
  );
  const [titleSavedToast, setTitleSavedToast] = useState(false);

  // Live Bridge / Tunnel Monitor + External Radio Simulcast State
  const [bridgeStatus, setBridgeStatus] = useState<{
    online: boolean;
    isBroadcasting: boolean;
    audioListeners: number;
    bitrate: number;
    hlsReady: boolean;
    broadcastTarget: 'nexo' | 'external' | 'both';
    activeTargets: { nexo: boolean; exodus: boolean; orion: boolean };
    externalRadioName: string;
    externalConfigured: boolean;
    externalRelayStatus: 'idle' | 'connecting' | 'connected' | 'error';
    externalRelayError: string | null;
    external2RadioName: string;
    external2Configured: boolean;
    external2RelayStatus: 'idle' | 'connecting' | 'connected' | 'error';
    external2RelayError: string | null;
    bridgeUrl: string;
  }>({
    online: false,
    isBroadcasting: false,
    audioListeners: 0,
    bitrate: 128,
    hlsReady: false,
    broadcastTarget: 'nexo',
    activeTargets: { nexo: true, exodus: false, orion: false },
    externalRadioName: 'Radio Exodus',
    externalConfigured: false,
    externalRelayStatus: 'idle',
    externalRelayError: null,
    external2RadioName: 'Radio Orion',
    external2Configured: false,
    external2RelayStatus: 'idle',
    external2RelayError: null,
    bridgeUrl: '',
  });
  const [isSwitchingTarget, setIsSwitchingTarget] = useState(false);
  const [userPerms, setUserPerms] = useState<RadioPermissions>(DEFAULT_GUEST_PERMS);
  const [isPermAdmin, setIsPermAdmin] = useState(false);
  const [permConfig, setPermConfig] = useState<DjPermissionsConfig>({ admins: [], users: {} });
  const [newPermEmail, setNewPermEmail] = useState('');
  const [savingPerms, setSavingPerms] = useState(false);
  const [permToast, setPermToast] = useState('');
  const [topSongs, setTopSongs] = useState<TopSongEntry[]>([]);
  const [loadingTopSongs, setLoadingTopSongs] = useState(false);

  // Live Giveaway ("Adivina el número") state
  const [activeGiveaway, setActiveGiveaway] = useState<LiveGiveaway | null>(null);
  const [gwPrize, setGwPrize] = useState('Premio Sorpresa Radio Nexo');
  const [gwMin, setGwMin] = useState('1');
  const [gwMax, setGwMax] = useState('100');
  const [gwSecret, setGwSecret] = useState('');
  const [gwBusy, setGwBusy] = useState(false);
  const [gwToast, setGwToast] = useState('');

  useEffect(() => {
    const syncGw = () => {
      fetchActiveGiveaway().then(setActiveGiveaway).catch(() => {});
    };
    syncGw();
    const timer = setInterval(syncGw, 4500);
    return () => clearInterval(timer);
  }, []);

  // Studio Referee: checks every incoming listener chat message against the active giveaway
  // so winners are declared instantly even if their phone hasn't reloaded the newest JS!
  const checkedGwMsgIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!activeGiveaway || activeGiveaway.status !== 'active') return;
    const startMs = new Date(activeGiveaway.startedAt).getTime() - 2000;

    const inspectMessage = async (msg: { id?: string; text?: string; user_name?: string; is_dj?: boolean; created_at?: string }) => {
      if (!msg || msg.is_dj || !msg.text || !/\d/.test(msg.text)) return;
      if (msg.id && checkedGwMsgIdsRef.current.has(msg.id)) return;
      const t = msg.created_at ? new Date(msg.created_at).getTime() : Date.now();
      if (t < startMs) return;
      if (msg.id) checkedGwMsgIdsRef.current.add(msg.id);

      const res = await checkGiveawayGuess(msg.text, msg.user_name || 'Oyente');
      if (res.won && res.giveaway) {
        setActiveGiveaway(res.giveaway);
        reactionsBus.send('🎉');
        setTimeout(() => reactionsBus.send('🔥'), 350);
        // Broadcast winner announcement via chatStore so every open screen sees it immediately
        chatStore
          .sendMessage(
            `🏆 ¡TENEMOS GANADOR! 🎉 ¡Felicidades ${res.giveaway.winnerName}! Adivinó el número secreto (${res.giveaway.winnerNumber}) y ganó: ${res.giveaway.prize} 🎁🔥`,
            { isDj: true }
          )
          .catch(() => {});
      }
    };

    // Check recent messages already in chatStore + subscribe to all incoming messages
    chatStore.getMessages().slice(-12).forEach((m) => {
      inspectMessage(m);
    });
    const unsubIncoming = chatStore.subscribeIncoming((msg) => {
      inspectMessage(msg);
    });
    const unsubAll = chatStore.subscribe(() => {
      const latest = chatStore.getMessages().slice(-5);
      latest.forEach((m) => inspectMessage(m));
    });

    return () => {
      unsubIncoming();
      unsubAll();
    };
  }, [activeGiveaway]);

  const handleRandomGiveawayNum = () => {
    const min = Math.max(0, parseInt(gwMin, 10) || 1);
    const max = Math.max(min + 1, parseInt(gwMax, 10) || 100);
    const pick = Math.floor(Math.random() * (max - min + 1)) + min;
    setGwSecret(String(pick));
  };

  const handleStartGiveaway = async (e: React.FormEvent) => {
    e.preventDefault();
    const min = Math.max(0, parseInt(gwMin, 10) || 1);
    const max = Math.max(min + 1, parseInt(gwMax, 10) || 100);
    const secret = parseInt(gwSecret, 10);
    if (Number.isNaN(secret) || secret < min || secret > max) {
      setGwToast(`El número secreto debe estar entre ${min} y ${max}`);
      setTimeout(() => setGwToast(''), 2500);
      return;
    }
    setGwBusy(true);
    const res = await startLiveGiveaway({
      prize: gwPrize.trim() || 'Premio Sorpresa Radio Nexo',
      secretNumber: secret,
      minNum: min,
      maxNum: max,
    });
    setGwBusy(false);
    if (res.ok && res.giveaway) {
      setActiveGiveaway(res.giveaway);
      setGwSecret('');
      setGwToast('🎉 ¡Sorteo lanzado en vivo en el chat!');
    } else {
      setGwToast('No se pudo lanzar el sorteo');
    }
    setTimeout(() => setGwToast(''), 3000);
  };

  const handleEndGiveaway = async () => {
    setGwBusy(true);
    await endLiveGiveaway();
    setActiveGiveaway(null);
    setGwBusy(false);
    setGwToast('Sorteo cerrado y limpiado');
    setTimeout(() => setGwToast(''), 2500);
  };

  const loadTopSongs = useCallback(async () => {
    setLoadingTopSongs(true);
    try {
      const list = await fetchTopSongs();
      setTopSongs(list);
    } finally {
      setLoadingTopSongs(false);
    }
  }, []);

  useEffect(() => {
    loadTopSongs();
  }, [loadTopSongs]);

  // Load current DJ's radio permissions from Supabase
  useEffect(() => {
    let mounted = true;
    const loadPermissions = async () => {
      let email = '';
      let metaAllowed: string[] | null = null;
      if (isSupabaseConfigured && supabase) {
        try {
          const { data } = await supabase.auth.getUser();
          if (data?.user?.email) {
            email = data.user.email;
            const rawAllowed =
              data.user.app_metadata?.allowed_radios ||
              data.user.user_metadata?.allowed_radios;
            if (Array.isArray(rawAllowed)) metaAllowed = rawAllowed;
          }
        } catch {}
      }
      if (!email && typeof window !== 'undefined') {
        try {
          const local = localStorage.getItem('nexo_studio_session');
          if (local) email = JSON.parse(local).email || '';
        } catch {}
      }
      const cfg = await fetchDjPermissionsConfig();
      if (!mounted) return;
      const resolved = resolveUserRadioPermissions(email, cfg, metaAllowed);
      setPermConfig(cfg);
      setIsPermAdmin(resolved.isAdmin);
      setUserPerms(resolved.permissions);
      if (email && !resolved.isAdmin) {
        registerDjSeen(email).catch(() => {});
      }
    };
    loadPermissions();
    return () => {
      mounted = false;
    };
  }, []);

  const handleRefreshPerms = async () => {
    setSavingPerms(true);
    const cfg = await fetchDjPermissionsConfig();
    setPermConfig(cfg);
    setSavingPerms(false);
    setPermToast('Lista actualizada desde Supabase');
    setTimeout(() => setPermToast(''), 2000);
  };

  const persistPermissions = async (nextConfig: DjPermissionsConfig, label: string) => {
    setSavingPerms(true);
    setPermConfig(nextConfig);
    const ok = await saveDjPermissionsConfig(nextConfig);
    setSavingPerms(false);
    setPermToast(ok ? label : 'Error guardando en Supabase');
    setTimeout(() => setPermToast(''), 2500);
  };

  const handleAddPermUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = normalizeEmail(newPermEmail);
    if (!email || !email.includes('@')) return;
    setNewPermEmail('');
    const nextConfig: DjPermissionsConfig = {
      ...permConfig,
      users: {
        ...permConfig.users,
        [email]: permConfig.users[email] || { nexo: true, exodus: false, orion: false },
      },
    };
    await persistPermissions(nextConfig, `Permisos guardados para ${email}`);
  };

  const handleToggleUserPerm = async (email: string, radioKey: keyof RadioPermissions) => {
    const cur = permConfig.users[email] || { nexo: true, exodus: false, orion: false };
    const nextConfig: DjPermissionsConfig = {
      ...permConfig,
      users: {
        ...permConfig.users,
        [email]: { ...cur, [radioKey]: !cur[radioKey] },
      },
    };
    await persistPermissions(nextConfig, `Actualizado: ${email}`);
  };

  const handleDeletePermUser = async (email: string) => {
    const nextUsers = { ...permConfig.users };
    delete nextUsers[email];
    await persistPermissions({ ...permConfig, users: nextUsers }, `Eliminado: ${email}`);
  };
  const [isRefreshingBridge, setIsRefreshingBridge] = useState(false);
  const checkBridgeRef = useRef<(() => Promise<void>) | null>(null);
  const [externalLiveDj, setExternalLiveDj] = useState<{ name: string; email: string } | null>(null);
  const [localDjName, setLocalDjName] = useState<string>('Locutor NEXO');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const s = JSON.parse(localStorage.getItem('nexo_studio_session') || '{}');
        if (s.name || s.email) {
          setLocalDjName(s.name || String(s.email).split('@')[0]);
        }
      } catch {}
    }
  }, []);

  // Incoming audience reactions floating in studio
  const [floatingReactions, setFloatingReactions] = useState<LiveReactionEvent[]>([]);
  const [activeFx, setActiveFx] = useState<string | null>(null);

  // Subscribe only to non-ticking audio engine properties so 1s clock ticks don't re-render the dashboard
  useEffect(() => {
    const syncEngineFlags = () => {
      const es = audioEngine.getState();
      setIsMicOnAir((prev) => (prev === es.isMicOnAir ? prev : es.isMicOnAir));
      setIsBroadcasting((prev) => (prev === es.isBroadcasting ? prev : es.isBroadcasting));
      setMicVolume((prev) => (prev === es.micVolume ? prev : es.micVolume));
      setMasterVolume((prev) => (prev === es.masterVolume ? prev : es.masterVolume));
      setMicMode((prev) => (prev === es.micMode ? prev : es.micMode));
    };

    const updateState = () => {
      setStationState(radioStore.getStationState());
      setOnlineListeners(radioStore.getOnlineListeners());
      syncEngineFlags();
    };

    const unsubStore = radioStore.subscribe(updateState);
    const unsubEngine = audioEngine.subscribe(syncEngineFlags);
    const unsubReactions = reactionsBus.subscribe((evt) => {
      setFloatingReactions((prev) => [...prev.slice(-12), evt]);
      setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((r) => r.id !== evt.id));
      }, 2500);
    });

    updateState();

    return () => {
      unsubStore();
      unsubEngine();
      unsubReactions();
    };
  }, []);

  // Poll active Cloudflare Tunnel / Bridge status every 5 seconds
  useEffect(() => {
    let mounted = true;
    const checkBridge = async (manual = false) => {
      if (manual && mounted) setIsRefreshingBridge(true);
      const rawUrl = radioStore.getStationState()?.current_song_url || '';
      const bridgeBase =
        rawUrl.startsWith('https://') && !rawUrl.endsWith('.mp3') && !rawUrl.includes('/songs/')
          ? rawUrl.replace(/\/live\/?$/, '').replace(/\/+$/, '')
          : '';
      if (!bridgeBase) {
        if (mounted) {
          setBridgeStatus((prev) => ({
            ...prev,
            online: false,
            isBroadcasting: false,
            audioListeners: 0,
            bridgeUrl: '',
          }));
          if (manual) setIsRefreshingBridge(false);
        }
        return;
      }
      try {
        const res = await fetch(`${bridgeBase}/status`, { cache: 'no-store' });
        if (!res.ok) throw new Error('offline');
        const data = await res.json();
        const remoteBroadcasting = Boolean(data.isBroadcasting);
        if (mounted) {
          setBridgeStatus({
            online: data.status === 'online',
            isBroadcasting: remoteBroadcasting,
            audioListeners: Number(data.listenersCount || 0),
            bitrate: Number(data.bitrate || 128),
            hlsReady: Boolean(data.hlsReady),
            broadcastTarget:
              data.broadcastTarget === 'external' || data.broadcastTarget === 'both'
                ? data.broadcastTarget
                : 'nexo',
            activeTargets: data.activeTargets || {
              nexo: data.broadcastTarget !== 'external',
              exodus: data.broadcastTarget === 'external' || data.broadcastTarget === 'both',
              orion: false,
            },
            externalRadioName: String(data.externalRadioName || 'Radio Exodus'),
            externalConfigured: Boolean(data.externalConfigured),
            externalRelayStatus: data.externalRelayStatus || 'idle',
            externalRelayError: data.externalRelayError || null,
            external2RadioName: String(data.external2RadioName || 'Radio Orion'),
            external2Configured: Boolean(data.external2Configured),
            external2RelayStatus: data.external2RelayStatus || 'idle',
            external2RelayError: data.external2RelayError || null,
            bridgeUrl: bridgeBase,
          });
        }

        // Check who is currently live from DJ NEXO / RoninDJ lock row in Supabase
        if (isSupabaseConfigured && supabase) {
          try {
            const { data: lockRow } = await supabase
              .from('playlists')
              .select('description')
              .eq('id', '77777777-7777-4777-8777-777777777777')
              .maybeSingle();
            if (mounted) {
              if (lockRow?.description) {
                const parsed = JSON.parse(lockRow.description);
                const isFresh =
                  Boolean(parsed?.active) &&
                  Boolean(parsed?.heartbeatAt) &&
                  Date.now() - Number(parsed.heartbeatAt) < 180000;
                if (isFresh && (parsed.djName || parsed.djEmail)) {
                  setExternalLiveDj({
                    name: parsed.djName || String(parsed.djEmail).split('@')[0],
                    email: parsed.djEmail || '',
                  });
                } else {
                  setExternalLiveDj(null);
                }
              } else {
                setExternalLiveDj(null);
              }
            }
          } catch {}
        }
      } catch {
        if (mounted) {
          setBridgeStatus((prev) => ({
            ...prev,
            online: false,
            isBroadcasting: false,
            bridgeUrl: bridgeBase,
          }));
        }
      } finally {
        if (manual && mounted) setIsRefreshingBridge(false);
      }
    };

    checkBridgeRef.current = () => checkBridge(true);
    checkBridge(false);
    const timer = setInterval(() => checkBridge(false), 5000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [stationState.current_song_url]);

  const handleTriggerFx = useCallback(
    (id: 'airhorn' | 'applause' | 'riser' | 'chime' | 'boom' | 'jingle') => {
      setActiveFx(id);
      audioEngine.playSoundEffect(id);
      setTimeout(() => setActiveFx((prev) => (prev === id ? null : prev)), 380);
    },
    []
  );

  // Keyboard shortcuts 1-6 for Soundboard FX (ignored while typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const match = SOUNDBOARD_EFFECTS.find((fx) => fx.keyHint === e.key);
      if (match) {
        e.preventDefault();
        handleTriggerFx(match.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTriggerFx]);

  // Toggle On-Air Microphone + Live Broadcast together
  const handleToggleMic = async () => {
    setMicError('');
    try {
      if (isMicOnAir || isBroadcasting) {
        if (isMicOnAir) audioEngine.exitOnAir();
        if (isBroadcasting) audioEngine.stopBroadcasting();
      } else {
        await audioEngine.enterOnAir();
        if (!audioEngine.getState().isBroadcasting) {
          audioEngine.startBroadcasting();
        }
      }
    } catch {
      setMicError('Acceso al micrófono denegado o no disponible en este dispositivo.');
    }
  };

  const handleSaveShowTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = showTitleInput.trim() || 'DJ EN VIVO';
    const cleanSub = showSubtitleInput.trim() || 'Sesión en Directo · Radio Nexo';
    radioStore.updateStationState({
      current_song_title: cleanTitle,
      current_song_artist: cleanSub,
    });

    // Also push the exact title/subtitle live to Radio Exodus (Icecast 2 metadata)
    const rawUrl = radioStore.getStationState()?.current_song_url || '';
    const bridgeBase =
      rawUrl.startsWith('https://') && !rawUrl.endsWith('.mp3') && !rawUrl.includes('/songs/')
        ? rawUrl.replace(/\/live\/?$/, '').replace(/\/+$/, '')
        : '';
    if (bridgeBase) {
      try {
        await fetch(`${bridgeBase}/external-metadata`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: cleanTitle, subtitle: cleanSub }),
        });
      } catch (err) {
        console.warn('[Studio] Error enviando metadata a radio aliada:', err);
      }
    }

    setTitleSavedToast(true);
    setTimeout(() => setTitleSavedToast(false), 2500);
  };

  const handleToggleRadioTarget = async (radioKey: 'nexo' | 'exodus' | 'orion') => {
    if (!userPerms[radioKey]) {
      return;
    }
    const rawUrl = radioStore.getStationState()?.current_song_url || '';
    const bridgeBase =
      rawUrl.startsWith('https://') && !rawUrl.endsWith('.mp3') && !rawUrl.includes('/songs/')
        ? rawUrl.replace(/\/live\/?$/, '').replace(/\/+$/, '')
        : '';
    if (!bridgeBase) return;

    const nextTargets = {
      ...bridgeStatus.activeTargets,
      [radioKey]: !bridgeStatus.activeTargets[radioKey],
    };
    // Keep at least one radio enabled
    if (!nextTargets.nexo && !nextTargets.exodus && !nextTargets.orion) {
      return;
    }

    setIsSwitchingTarget(true);
    try {
      const res = await fetch(`${bridgeBase}/broadcast-targets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets: nextTargets }),
      });
      if (res.ok) {
        const data = await res.json();
        setBridgeStatus((prev) => ({
          ...prev,
          broadcastTarget: data.broadcastTarget || prev.broadcastTarget,
          activeTargets: data.activeTargets || nextTargets,
          externalRelayStatus: data.externalRelayStatus || prev.externalRelayStatus,
          externalRelayError: data.externalRelayError || null,
          external2RelayStatus: data.external2RelayStatus || prev.external2RelayStatus,
          external2RelayError: data.external2RelayError || null,
        }));
      }
    } catch (err) {
      console.warn('[Studio] Error cambiando destino de transmisión:', err);
    } finally {
      setIsSwitchingTarget(false);
    }
  };

  const isLiveOnAir = isMicOnAir || isBroadcasting;
  const isRemoteLive = !isLiveOnAir && (bridgeStatus.isBroadcasting || Boolean(externalLiveDj));
  const isAnyLive = isLiveOnAir || isRemoteLive;
  const activeBroadcasterName = isLiveOnAir
    ? localDjName
    : externalLiveDj?.name || (bridgeStatus.isBroadcasting ? 'DJ NEXO (Consola)' : '');

  // Record weekly broadcast time per radio (Radio Nexo vs Radio Exodus) every 5s while live
  useEffect(() => {
    if (!isBroadcasting) return;
    const timer = setInterval(() => {
      broadcastMetricsStore.recordBroadcastSeconds(bridgeStatus.broadcastTarget, 5);
    }, 5000);
    return () => {
      clearInterval(timer);
      broadcastMetricsStore.flushToSupabase();
    };
  }, [isBroadcasting, bridgeStatus.broadcastTarget]);

  return (
    <div className="flex-1 flex flex-col p-3 sm:p-4 space-y-3 max-w-[1640px] w-full mx-auto">
      {/* ========================================================= */}
      {/* COMPACT TOP STATUS BAR */}
      {/* ========================================================= */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl glass-panel border border-white/5">
        <div className="flex items-center gap-2 flex-wrap">
          {isAnyLive ? (
            <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/40 text-rose-400 text-xs font-bold">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
              </span>
              <span>EN VIVO</span>
              {activeBroadcasterName && (
                <span className="text-[#f3c87a] font-semibold">
                  · 🎧 {activeBroadcasterName}
                </span>
              )}
              {isLiveOnAir && (
                <>
                  <span>·</span>
                  <AirTimeClock className="font-mono font-bold text-rose-300" />
                </>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-gray-300 text-xs font-semibold">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span>Cabina en espera</span>
            </div>
          )}

          {/* Clickable Real-time Antena Health Pill */}
          <button
            type="button"
            onClick={() => checkBridgeRef.current?.()}
            disabled={isRefreshingBridge}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold transition-all cursor-pointer active:scale-95 ${
              bridgeStatus.online
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-400 hover:bg-rose-500/20'
            }`}
            title={
              bridgeStatus.online
                ? `Conectado a ${bridgeStatus.bridgeUrl} (${bridgeStatus.bitrate}k MP3${bridgeStatus.hlsReady ? ' + Apple HLS' : ''}) · Clic para refrescar`
                : 'Abre iniciar-radio.bat en tu PC · Clic para volver a verificar'
            }
          >
            {isRefreshingBridge ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : bridgeStatus.online ? (
              <Wifi className="w-3.5 h-3.5" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            <span>
              {bridgeStatus.online
                ? `Antena Online (${bridgeStatus.bitrate}k${bridgeStatus.hlsReady ? ' + iOS' : ''})`
                : 'Antena Apagada (Abre iniciar-radio.bat)'}
            </span>
          </button>

          {/* Interactive Listeners Badge */}
          <button
            onClick={() => setIsListenersModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-gray-300 hover:text-white transition-all group active:scale-95 cursor-pointer"
            title={`Oyentes en web: ${stationState.listeners_count} · En stream de audio: ${bridgeStatus.audioListeners}`}
          >
            <Users className="w-3.5 h-3.5 text-[#e5b45f] group-hover:scale-110 transition-transform" />
            <span>
              <strong className="text-white font-bold">{stationState.listeners_count}</strong>{' '}
              {stationState.listeners_count === 1 ? 'oyente' : 'oyentes'}
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsDiscordModalOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#5865F2]/15 hover:bg-[#5865F2]/25 text-[#5865F2] hover:text-white border border-[#5865F2]/30 text-xs font-semibold transition-all active:scale-95 cursor-pointer"
            title="Cambiar enlace oficial de Discord"
          >
            <svg className="w-3.5 h-3.5 fill-current shrink-0" viewBox="0 0 24 24">
              <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
            </svg>
            <span className="hidden sm:inline">Discord</span>
          </button>

          <Link
            href="/"
            target="_blank"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-gray-300 hover:text-white border border-white/5 transition-all"
          >
            <span>Vista pública</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {micError && (
        <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center justify-between">
          <span>{micError}</span>
          <button onClick={() => setMicError('')} className="underline font-semibold ml-2 cursor-pointer">
            Entendido
          </button>
        </div>
      )}

      {/* ========================================================= */}
      {/* MAIN CABINA LAYOUT: LEFT PRO CONSOLE (7) + STICKY CHAT (5) */}
      {/* ========================================================= */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
        {/* LEFT COLUMN */}
        <div className="xl:col-span-7 flex flex-col gap-3 min-w-0">
          {/* COMPACT HERO ON-AIR STAGE */}
          <div className="rounded-3xl relative overflow-hidden min-h-[210px] flex flex-col justify-center p-5 sm:p-6 border border-white/10 shadow-2xl">
            <div
              className="absolute inset-0 bg-cover bg-center filter brightness-35"
              style={{ backgroundImage: `url('/bg_nexo_studio.webp')` }}
            />
            <div
              className={`absolute inset-0 transition-opacity duration-500 ${
                isAnyLive
                  ? 'bg-gradient-to-r from-black/90 via-rose-950/55 to-black/80'
                  : 'bg-gradient-to-r from-black/85 via-black/65 to-black/75'
              }`}
            />

            {/* Floating Live Audience Reactions */}
            <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
              {floatingReactions.map((r) => (
                <span
                  key={r.id}
                  className="absolute bottom-4 text-2xl sm:text-3xl animate-float-reaction select-none drop-shadow-lg"
                  style={{ left: `${r.x}%` }}
                >
                  {r.emoji}
                </span>
              ))}
            </div>

            <div className="relative z-10 flex flex-col sm:flex-row items-center justify-between gap-4">
              {/* Left: Status + Timer + Waveform */}
              <div className="flex flex-col items-center sm:items-start text-center sm:text-left space-y-2 min-w-0">
                <div
                  className={`inline-flex items-center gap-2 px-3 py-1 rounded-full font-bold text-[11px] shadow-lg border ${
                    isAnyLive
                      ? 'bg-rose-600/85 border-rose-400/50 text-white shadow-rose-600/40 red-glow'
                      : 'bg-white/10 border-white/15 text-gray-200'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isAnyLive ? 'bg-white animate-pulse' : 'bg-[#e5b45f]'
                    }`}
                  />
                  <span>
                    {isLiveOnAir
                      ? `● AL AIRE · ${activeBroadcasterName}`
                      : isRemoteLive
                      ? `● EN VIVO DESDE DJ NEXO · ${activeBroadcasterName}`
                      : 'CABINA EN ESPERA'}
                  </span>
                </div>

                {isRemoteLive ? (
                  <div className="space-y-0.5 max-w-md">
                    <p className="text-base sm:text-lg font-extrabold text-white truncate">
                      🎵 {stationState.current_song_title || 'Sesión en Directo'}
                    </p>
                    <p className="text-xs text-[#e5b45f] font-semibold truncate">
                      {stationState.current_song_artist || 'Radio Nexo'} · Transmitiendo: {activeBroadcasterName}
                    </p>
                  </div>
                ) : (
                  <div className="flex items-baseline gap-3">
                    <AirTimeClock className="text-3xl sm:text-4xl font-extrabold text-white font-mono tracking-wider drop-shadow-md" />
                  </div>
                )}

                <LiveWaveform isActive={isLiveOnAir} />
              </div>

              {/* Right: Primary On-Air CTA + Mic Settings */}
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  onClick={handleToggleMic}
                  className={`px-7 py-3.5 rounded-2xl font-black text-xs tracking-wider uppercase flex items-center gap-2.5 shadow-xl transition-all transform active:scale-95 cursor-pointer ${
                    isLiveOnAir
                      ? 'bg-rose-600 text-white red-glow hover:bg-rose-500 ring-4 ring-rose-500/25'
                      : 'bg-gradient-to-tr from-[#d9a149] to-[#f3c87a] text-black gold-glow hover:scale-[1.03]'
                  }`}
                >
                  <Mic className="w-4 h-4" />
                  <span>{isLiveOnAir ? '■ SALIR DEL AIRE' : 'ENTRAR AL AIRE'}</span>
                </button>

                <button
                  onClick={() => setIsMicModalOpen(true)}
                  className="p-3.5 rounded-2xl bg-white/10 hover:bg-white/20 text-white border border-white/15 transition-all shadow-md active:scale-95 cursor-pointer"
                  title="Configuración de micrófono y entrada de audio"
                >
                  <Settings2 className="w-4 h-4 text-[#e5b45f]" />
                </button>
              </div>
            </div>
          </div>

          {/* MULTI-RADIO SIMULCAST SWITCHER (INDEPENDENT TOGGLES: NEXO + EXODUS + ORION) */}
          <div className="rounded-2xl glass-panel p-4 border border-white/5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Signal className="w-4 h-4 text-[#e5b45f]" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-white">
                  Destinos de Transmisión (Multi-Simulcast)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-gray-400">
                  Activa 1, 2 o las 3 radios a la vez
                </span>
                <button
                type="button"
                onClick={() => {
                  setActiveTab('top');
                  loadTopSongs();
                }}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'top'
                    ? 'bg-[#e5b45f] text-black shadow-md shadow-[#e5b45f]/20'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span>❤️</span>
                <span>Top Votadas</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('giveaway')}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'giveaway'
                    ? 'bg-[#e5b45f] text-black shadow-md shadow-[#e5b45f]/20'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span>🎁</span>
                <span>Sorteos</span>
                {activeGiveaway?.status === 'active' && (
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                )}
              </button>

              {isPermAdmin && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('permissions')}
                    className="px-2 py-0.5 rounded-lg bg-[#e5b45f]/15 hover:bg-[#e5b45f]/25 border border-[#e5b45f]/40 text-[10px] font-bold text-[#e5b45f] cursor-pointer transition-colors"
                  >
                    🔐 Permisos
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {/* Radio Nexo */}
              <button
                type="button"
                disabled={isSwitchingTarget || !bridgeStatus.online || !userPerms.nexo}
                onClick={() => handleToggleRadioTarget('nexo')}
                className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer disabled:opacity-40 ${
                  bridgeStatus.activeTargets.nexo && userPerms.nexo
                    ? 'bg-[#e5b45f] text-black border-[#f3c87a] shadow-lg shadow-[#e5b45f]/25'
                    : 'bg-white/5 hover:bg-white/10 text-gray-300 border-white/10'
                }`}
              >
                <span>{userPerms.nexo ? '🎙️' : '🔒'} Radio Nexo</span>
                <span className={`text-[10px] font-semibold ${bridgeStatus.activeTargets.nexo && userPerms.nexo ? 'text-black/80' : 'text-gray-500'}`}>
                  {!userPerms.nexo
                    ? 'Sin permiso'
                    : bridgeStatus.activeTargets.nexo
                    ? '● ACTIVA · radionexo.co'
                    : 'Apagada'}
                </span>
              </button>

              {/* Radio Exodus */}
              <button
                type="button"
                disabled={isSwitchingTarget || !bridgeStatus.online || !bridgeStatus.externalConfigured || !userPerms.exodus}
                onClick={() => handleToggleRadioTarget('exodus')}
                className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer disabled:opacity-40 ${
                  bridgeStatus.activeTargets.exodus && userPerms.exodus
                    ? 'bg-sky-500 text-white border-sky-400 shadow-lg shadow-sky-500/25'
                    : 'bg-white/5 hover:bg-white/10 text-gray-300 border-white/10'
                }`}
              >
                <span>{userPerms.exodus ? '📡' : '🔒'} {bridgeStatus.externalRadioName}</span>
                <span className={`text-[10px] font-semibold ${bridgeStatus.activeTargets.exodus && userPerms.exodus ? 'text-white/90' : 'text-gray-500'}`}>
                  {!userPerms.exodus
                    ? 'Sin permiso'
                    : !bridgeStatus.externalConfigured
                    ? 'Reinicia iniciar-radio.bat'
                    : bridgeStatus.externalRelayStatus === 'connected'
                    ? '● EN VIVO'
                    : bridgeStatus.externalRelayStatus === 'connecting'
                    ? 'Conectando...'
                    : bridgeStatus.externalRelayStatus === 'error'
                    ? 'Error conexión'
                    : bridgeStatus.activeTargets.exodus
                    ? '● ACTIVA (en espera)'
                    : 'Apagada'}
                </span>
              </button>

              {/* Radio Orion */}
              <button
                type="button"
                disabled={isSwitchingTarget || !bridgeStatus.online || !bridgeStatus.external2Configured || !userPerms.orion}
                onClick={() => handleToggleRadioTarget('orion')}
                className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer disabled:opacity-40 ${
                  bridgeStatus.activeTargets.orion && userPerms.orion
                    ? 'bg-violet-500 text-white border-violet-400 shadow-lg shadow-violet-500/25'
                    : 'bg-white/5 hover:bg-white/10 text-gray-300 border-white/10'
                }`}
              >
                <span>{userPerms.orion ? '🌌' : '🔒'} {bridgeStatus.external2RadioName}</span>
                <span className={`text-[10px] font-semibold ${bridgeStatus.activeTargets.orion && userPerms.orion ? 'text-white/90' : 'text-gray-500'}`}>
                  {!userPerms.orion
                    ? 'Sin permiso'
                    : !bridgeStatus.external2Configured
                    ? 'Reinicia iniciar-radio.bat'
                    : bridgeStatus.external2RelayStatus === 'connected'
                    ? '● EN VIVO'
                    : bridgeStatus.external2RelayStatus === 'connecting'
                    ? 'Conectando...'
                    : bridgeStatus.external2RelayStatus === 'error'
                    ? 'Error conexión'
                    : bridgeStatus.activeTargets.orion
                    ? '● ACTIVA (en espera)'
                    : 'Apagada'}
                </span>
              </button>
            </div>

            {(bridgeStatus.externalRelayError || bridgeStatus.external2RelayError) && (
              <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-1.5">
                {bridgeStatus.externalRelayError || bridgeStatus.external2RelayError}
              </p>
            )}
          </div>

          {/* COMPACT SHOW TITLE & SUBTITLE BAR */}
          <form
            onSubmit={handleSaveShowTitle}
            className="rounded-2xl glass-panel p-4 border border-white/5 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Type className="w-4 h-4 text-[#e5b45f]" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-white">
                  Título en Pantalla (radionexo.co, Celulares y {bridgeStatus.externalRadioName})
                </span>
              </div>
              {titleSavedToast && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                  <Check className="w-3.5 h-3.5" />
                  Actualizado en vivo
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={showTitleInput}
                onChange={(e) => setShowTitleInput(e.target.value)}
                placeholder="Ej: Viernes de Salsa & Reggaetón"
                maxLength={60}
                className="sm:col-span-5 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#e5b45f]"
              />
              <input
                type="text"
                value={showSubtitleInput}
                onChange={(e) => setShowSubtitleInput(e.target.value)}
                placeholder="Ej: DJ Pedro · En Directo"
                maxLength={60}
                className="sm:col-span-5 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#e5b45f]"
              />
              <button
                type="submit"
                className="sm:col-span-2 px-3 py-2 rounded-xl bg-[#e5b45f] hover:bg-[#f3c87a] text-black font-bold text-xs transition-all active:scale-95 cursor-pointer"
              >
                Actualizar
              </button>
            </div>
          </form>

          {/* ========================================================= */}
          {/* TABBED PRO CONSOLE DOCK (ZERO SCROLLING) */}
          {/* ========================================================= */}
          <div className="rounded-2xl glass-panel border border-white/5 overflow-hidden">
            {/* Dock Tab Header */}
            <div className="flex items-center gap-1 p-2 border-b border-white/5 bg-black/25">
              <button
                type="button"
                onClick={() => setActiveTab('mixer')}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'mixer'
                    ? 'bg-[#e5b45f] text-black shadow-md shadow-[#e5b45f]/20'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Consola & Efectos</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('push')}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'push'
                    ? 'bg-[#e5b45f] text-black shadow-md shadow-[#e5b45f]/20'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Notificaciones Push</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('signal')}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'signal'
                    ? 'bg-[#e5b45f] text-black shadow-md shadow-[#e5b45f]/20'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Señal & Antena</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('top');
                  loadTopSongs();
                }}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'top'
                    ? 'bg-[#e5b45f] text-black shadow-md shadow-[#e5b45f]/20'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span>❤️</span>
                <span>Top Votadas</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('giveaway')}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'giveaway'
                    ? 'bg-[#e5b45f] text-black shadow-md shadow-[#e5b45f]/20'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span>🎁</span>
                <span>Sorteos</span>
                {activeGiveaway?.status === 'active' && (
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                )}
              </button>

              {isPermAdmin && (
                <button
                  type="button"
                  onClick={() => setActiveTab('permissions')}
                  className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'permissions'
                      ? 'bg-[#e5b45f] text-black shadow-md shadow-[#e5b45f]/20'
                      : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <span>🔐</span>
                  <span>Permisos</span>
                </button>
              )}
            </div>

            {/* Tab 1: Side-by-Side Mixer + Soundboard FX */}
            {activeTab === 'mixer' && (
              <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Mixer Controls (7 cols) */}
                <div className="lg:col-span-7 space-y-3.5 lg:pr-3 lg:border-r lg:border-white/5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-300 flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5 text-[#e5b45f]" />
                      Ganancia Micrófono / Consola
                    </span>
                    <button
                      onClick={() => setIsMicModalOpen(true)}
                      className="text-[11px] text-[#e5b45f] hover:underline font-semibold cursor-pointer"
                    >
                      Cambiar entrada
                    </button>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-gray-400">
                        {isMicOnAir ? 'Al Aire (Activo)' : 'En espera (Muteado)'}
                      </span>
                      <div className="flex items-center gap-2 font-mono">
                        {micVolume > 1.05 && (
                          <span className="text-[10px] text-amber-400 font-bold bg-amber-400/10 px-1.5 py-0.5 rounded">
                            {micVolume > 1.2 ? '⚠ Alto' : `+${Math.round((micVolume - 1) * 100)}%`}
                          </span>
                        )}
                        {Math.abs(micVolume - 1.0) > 0.02 && (
                          <button
                            type="button"
                            onClick={() => audioEngine.setMicVolume(1.0)}
                            className="text-[10px] text-[#e5b45f] hover:underline font-sans font-semibold cursor-pointer"
                          >
                            0 dB
                          </button>
                        )}
                        <span className="text-white font-bold">{Math.round(micVolume * 100)}%</span>
                      </div>
                    </div>
                    <StudioMicVuMeter />
                    <input
                      type="range"
                      min="0"
                      max="1.5"
                      step="0.05"
                      value={Math.min(1.5, micVolume)}
                      onChange={(e) => audioEngine.setMicVolume(parseFloat(e.target.value))}
                      className="w-full h-1.5 bg-neutral-800 rounded-lg appearance-none cursor-pointer accent-[#e5b45f]"
                    />
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-white/5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-gray-300 font-semibold">Master Salida</span>
                      <span className="font-mono text-white font-bold">{Math.round(masterVolume * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1.5"
                      step="0.01"
                      value={masterVolume}
                      onChange={(e) => audioEngine.setMasterVolume(parseFloat(e.target.value))}
                      className="w-full h-1.5 bg-neutral-800 rounded-lg appearance-none cursor-pointer accent-white"
                    />
                  </div>
                </div>

                {/* Soundboard FX (5 cols) */}
                <div className="lg:col-span-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-300 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#e5b45f]" />
                      Efectos en Vivo
                    </span>
                    <span className="text-[10px] text-gray-500">Teclas 1–6</span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {SOUNDBOARD_EFFECTS.map((fx) => (
                      <button
                        key={fx.id}
                        type="button"
                        onClick={() => handleTriggerFx(fx.id)}
                        className={`relative flex items-center gap-2 px-2.5 py-2 rounded-xl border text-xs font-semibold transition-all active:scale-95 cursor-pointer ${
                          activeFx === fx.id
                            ? 'bg-[#e5b45f] text-black border-[#f3c87a] shadow-lg shadow-[#e5b45f]/30 scale-[0.98]'
                            : 'bg-white/5 hover:bg-white/10 text-gray-200 border-white/10 hover:border-[#e5b45f]/40'
                        }`}
                      >
                        <span className="text-sm leading-none">{fx.emoji}</span>
                        <span className="truncate">{fx.label}</span>
                        <kbd
                          className={`ml-auto text-[9px] font-mono px-1 py-0.5 rounded ${
                            activeFx === fx.id ? 'bg-black/20 text-black' : 'bg-black/40 text-gray-500'
                          }`}
                        >
                          {fx.keyHint}
                        </kbd>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Tab 2: Push Notifications */}
            {activeTab === 'push' && (
              <div className="p-2">
                <StudioPushPanel currentShowTitle={stationState.current_song_title || 'DJ EN VIVO'} />
              </div>
            )}

            {/* Tab 3: Live Signal & Antenna Telemetry */}
            {activeTab === 'signal' && (
              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="flex items-center gap-2.5 p-3 rounded-xl bg-white/5 border border-white/5">
                  <Wifi className={`w-4 h-4 shrink-0 ${bridgeStatus.online ? 'text-emerald-400' : 'text-rose-400'}`} />
                  <div className="min-w-0">
                    <p className="text-[10px] text-gray-400 uppercase tracking-wider">Antena Activa</p>
                    <p className="text-xs font-bold text-white truncate">
                      {bridgeStatus.bridgeUrl || 'Sin conectar'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 p-3 rounded-xl bg-white/5 border border-white/5">
                  <Signal className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[10px] text-gray-400 uppercase tracking-wider">Señal de Salida</p>
                    <p className="text-xs font-bold text-white truncate">
                      MP3 {bridgeStatus.bitrate}k {bridgeStatus.hlsReady ? '+ Apple HLS (iOS) Activo' : '+ HLS en espera'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 p-3 rounded-xl bg-white/5 border border-white/5">
                  <Radio className="w-4 h-4 text-[#e5b45f] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[10px] text-gray-400 uppercase tracking-wider">Modo de Audio</p>
                    <p className="text-xs font-bold text-white truncate">
                      {micMode === 'studio' ? 'Estudio Hi-Fi (Sin filtros VoIP)' : 'Estándar'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 p-3 rounded-xl bg-white/5 border border-white/5">
                  <Users className="w-4 h-4 text-sky-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[10px] text-gray-400 uppercase tracking-wider">Conexiones de Audio</p>
                    <p className="text-xs font-bold text-white truncate">
                      {bridgeStatus.audioListeners} en stream · {stationState.listeners_count} en web
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 4: Community Top Liked Songs */}
            {activeTab === 'top' && (
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#e5b45f]">
                      ❤️ Canciones Más Votadas por los Oyentes
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Ranking en vivo basado en los corazones enviados desde radionexo.co.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadTopSongs}
                    disabled={loadingTopSongs}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-gray-200 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingTopSongs ? 'animate-spin' : ''}`} />
                    Actualizar
                  </button>
                </div>

                {topSongs.length === 0 ? (
                  <div className="p-5 rounded-xl bg-black/25 border border-white/5 text-center text-xs text-gray-400">
                    Aún no hay canciones votadas. Apenas los oyentes toquen el ❤️ en radionexo.co aparecerán aquí ordenadas por votos.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {topSongs.slice(0, 15).map((song, idx) => (
                      <div
                        key={song.key}
                        className="flex items-center gap-3 px-3 py-2 rounded-xl bg-white/5 border border-white/10"
                      >
                        <span className="w-6 text-center text-xs font-black text-[#e5b45f] shrink-0">
                          #{idx + 1}
                        </span>
                        <img
                          src={song.artworkUrl || '/cover_default.webp'}
                          alt={song.title}
                          className="w-9 h-9 rounded-lg object-cover border border-white/10 shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold text-white truncate">{song.title}</p>
                          <p className="text-[10px] text-gray-400 truncate">{song.artist}</p>
                        </div>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/15 border border-rose-400/35 text-rose-300 text-[11px] font-bold shrink-0">
                          ❤️ {song.likes}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Tab 5: Live Giveaway ("Adivina el número") */}
            {activeTab === 'giveaway' && (
              <div className="p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#e5b45f]">
                      🎁 Sorteo en Vivo — Adivina el Número
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Pon un número secreto y el primer oyente que lo escriba en el chat gana automáticamente (el número viaja encriptado, nadie puede hacer trampa).
                    </p>
                  </div>
                  {gwToast && (
                    <span className="text-[11px] font-semibold text-emerald-400">{gwToast}</span>
                  )}
                </div>

                {activeGiveaway ? (
                  <div
                    className={`p-4 rounded-2xl border space-y-3 ${
                      activeGiveaway.status === 'won'
                        ? 'bg-emerald-500/15 border-emerald-400/45'
                        : 'bg-[#e5b45f]/10 border-[#e5b45f]/40'
                    }`}
                  >
                    {activeGiveaway.status === 'won' ? (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black uppercase tracking-wider text-emerald-300">
                            🏆 ¡TENEMOS GANADOR!
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-200 text-[10px] font-bold">
                            Número #{activeGiveaway.winnerNumber}
                          </span>
                        </div>
                        <p className="text-base font-extrabold text-white">
                          🎉 {activeGiveaway.winnerName}
                        </p>
                        <p className="text-xs text-gray-300">
                          Premio ganado: <strong className="text-[#e5b45f]">{activeGiveaway.prize}</strong>
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black uppercase tracking-wider text-[#e5b45f]">
                            ● SORTEO ACTIVO EN EL CHAT
                          </span>
                          <span className="text-[11px] font-mono text-gray-300">
                            Rango: {activeGiveaway.minNum} – {activeGiveaway.maxNum}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-white">
                          Premio: {activeGiveaway.prize}
                        </p>
                        <p className="text-[11px] text-gray-400">
                          Esperando al primer oyente que adivine el número secreto en el chat...
                        </p>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={gwBusy}
                      onClick={handleEndGiveaway}
                      className="px-4 py-2 rounded-xl bg-white/10 hover:bg-rose-500/25 border border-white/15 hover:border-rose-400/40 text-xs font-bold text-white cursor-pointer transition-colors disabled:opacity-50"
                    >
                      {activeGiveaway.status === 'won' ? '🧹 Limpiar y preparar nuevo sorteo' : '🛑 Terminar sorteo actual'}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleStartGiveaway} className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                        Premio del sorteo
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={90}
                        value={gwPrize}
                        onChange={(e) => setGwPrize(e.target.value)}
                        placeholder="Ej: Recarga de $20.000, Boleto VIP, Camiseta..."
                        className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#e5b45f]"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                          Desde
                        </label>
                        <input
                          type="number"
                          required
                          min={0}
                          value={gwMin}
                          onChange={(e) => setGwMin(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white focus:outline-none focus:border-[#e5b45f]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                          Hasta
                        </label>
                        <input
                          type="number"
                          required
                          min={1}
                          value={gwMax}
                          onChange={(e) => setGwMax(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white focus:outline-none focus:border-[#e5b45f]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#e5b45f] mb-1">
                          Número ganador
                        </label>
                        <div className="flex gap-1">
                          <input
                            type="number"
                            required
                            value={gwSecret}
                            onChange={(e) => setGwSecret(e.target.value)}
                            placeholder="Ej: 47"
                            className="w-full min-w-0 px-2.5 py-2 rounded-xl bg-black/50 border border-[#e5b45f]/40 text-xs text-[#e5b45f] font-bold focus:outline-none focus:border-[#e5b45f]"
                          />
                          <button
                            type="button"
                            onClick={handleRandomGiveawayNum}
                            title="Generar número ganador al azar"
                            className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs cursor-pointer shrink-0"
                          >
                            🎲
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={gwBusy || !gwSecret}
                      className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#e5b45f] to-[#f5cd82] hover:from-[#f5cd82] hover:to-[#e5b45f] text-black font-extrabold text-xs uppercase tracking-wider shadow-lg shadow-[#e5b45f]/25 cursor-pointer disabled:opacity-40"
                    >
                      {gwBusy ? 'Lanzando sorteo...' : '🚀 Lanzar Sorteo en Vivo en el Chat'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Tab 6: Admin Radio Permissions per DJ (synced with Supabase & DJ NEXO) */}
            {activeTab === 'permissions' && isPermAdmin && (
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#e5b45f]">
                      🔐 Permisos de Transmisión por Locutor
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Cualquier locutor nuevo solo puede transmitir en <strong className="text-white">Radio Nexo</strong>. Activa o bloquea aquí dónde puede transmitir cada cuenta.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {permToast && (
                      <span className="text-[11px] font-semibold text-emerald-400">{permToast}</span>
                    )}
                    <button
                      type="button"
                      onClick={handleRefreshPerms}
                      disabled={savingPerms}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-gray-200 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${savingPerms ? 'animate-spin' : ''}`} />
                      Actualizar
                    </button>
                  </div>
                </div>

                {/* Add DJ email form */}
                <form onSubmit={handleAddPermUser} className="flex gap-2">
                  <input
                    type="email"
                    value={newPermEmail}
                    onChange={(e) => setNewPermEmail(e.target.value)}
                    placeholder="Agregar correo de locutor (ej: dj@gmail.com)"
                    required
                    className="flex-1 min-w-0 bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#e5b45f]"
                  />
                  <button
                    type="submit"
                    disabled={savingPerms}
                    className="px-4 py-2 rounded-xl bg-[#e5b45f] hover:bg-[#f3c87a] text-black text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    + Agregar
                  </button>
                </form>

                {/* Registered / Configured DJs List */}
                {Object.keys(permConfig.users).length === 0 ? (
                  <div className="p-4 rounded-xl bg-black/25 border border-white/5 text-center text-xs text-gray-400">
                    Aún no hay locutores invitados registrados. Aparecerán aquí automáticamente apenas inicien sesión en <strong>DJ NEXO</strong> o <strong>/studio</strong>, o agrégalos arriba con su correo.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {Object.entries(permConfig.users).map(([email, perms]) => (
                      <div
                        key={email}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/5 border border-white/10"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate max-w-[210px]" title={email}>
                            {perms.name ? `🎧 ${perms.name}` : email}
                          </p>
                          {perms.name && (
                            <p className="text-[10px] text-gray-400 truncate max-w-[210px]">{email}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={savingPerms}
                            onClick={() => handleToggleUserPerm(email, 'nexo')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                              perms.nexo
                                ? 'bg-[#e5b45f] text-black border-[#f3c87a]'
                                : 'bg-black/40 text-gray-500 border-white/10 hover:text-gray-300'
                            }`}
                          >
                            {perms.nexo ? '✓' : '🔒'} Nexo
                          </button>
                          <button
                            type="button"
                            disabled={savingPerms}
                            onClick={() => handleToggleUserPerm(email, 'exodus')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                              perms.exodus
                                ? 'bg-sky-500 text-white border-sky-400'
                                : 'bg-black/40 text-gray-500 border-white/10 hover:text-gray-300'
                            }`}
                          >
                            {perms.exodus ? '✓' : '🔒'} Exodus
                          </button>
                          <button
                            type="button"
                            disabled={savingPerms}
                            onClick={() => handleToggleUserPerm(email, 'orion')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                              perms.orion
                                ? 'bg-violet-500 text-white border-violet-400'
                                : 'bg-black/40 text-gray-500 border-white/10 hover:text-gray-300'
                            }`}
                          >
                            {perms.orion ? '✓' : '🔒'} Orion
                          </button>
                          <button
                            type="button"
                            disabled={savingPerms}
                            onClick={() => handleDeletePermUser(email)}
                            title="Quitar de la lista (vuelve a solo Radio Nexo)"
                            className="px-2 py-1 rounded-lg text-xs text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-1 text-[10px] text-gray-500">
                  👑 Administradores (acceso total a todas las radios): {(permConfig.admins || []).join(', ')}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: STICKY FULL-HEIGHT CHAT HUB & REQUESTS */}
        <div className="xl:col-span-5 flex flex-col min-w-0 xl:sticky xl:top-4">
          <MemoStudioChatHub
            allSongs={EMPTY_SONGS}
            className="h-[680px] xl:h-[calc(100vh-118px)] min-h-[600px] shadow-2xl"
          />
        </div>
      </div>

      {/* Modals */}
      <MicrophoneSettingsModal
        isOpen={isMicModalOpen}
        onClose={() => setIsMicModalOpen(false)}
      />
      <OnlineListenersModal
        isOpen={isListenersModalOpen}
        onClose={() => setIsListenersModalOpen(false)}
        listeners={onlineListeners}
      />
      <DiscordSettingsModal
        isOpen={isDiscordModalOpen}
        onClose={() => setIsDiscordModalOpen(false)}
      />
    </div>
  );
}
