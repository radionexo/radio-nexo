'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Play, Pause, Volume2, Volume1, VolumeX, Music2, Share2, Check, Sparkles, Moon, History, Car, X, ExternalLink, Heart, Trophy } from 'lucide-react';
import { radioStore } from '@/lib/radioStore';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { reactionsBus, ReactionEmoji, LiveReactionEvent } from '@/lib/reactionsBus';
import { liveInteractiveBus, OnAirDedication } from '@/lib/liveInteractiveBus';
import { publicPlayerBus } from '@/lib/publicPlayerBus';
import {
  resolveTrackArtwork,
  recordRecentTrack,
  getRecentTracks,
  getSpotifySearchUrl,
  hapticTap,
  RecentTrackItem,
} from '@/lib/artworkService';
import { generateAndShareStoryCard } from '@/lib/storyCardGenerator';
import {
  fetchTopSongs,
  likeSong,
  buildSongLikeKey,
  hasLikedSongLocally,
  TopSongEntry,
} from '@/lib/songLikesStore';
import { StationState } from '@/lib/types';

const VOLUME_STORAGE_KEY = 'nexo_listener_volume_v1';
const MUTED_STORAGE_KEY = 'nexo_listener_muted_v1';
const WAS_PLAYING_SESSION_KEY = 'nexo_listener_was_playing_v1';
const REACTION_EMOJIS: ReactionEmoji[] = ['🔥', '❤️', '🎉', '👏', '💃'];

interface PublicPlayerProps {
  onOpenRequestModal: () => void;
}

export default function PublicPlayer({ onOpenRequestModal }: PublicPlayerProps) {
  const [stationState, setStationState] = useState<StationState>(radioStore.getStationState());
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [isIOSDevice, setIsIOSDevice] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [sleepSecondsLeft, setSleepSecondsLeft] = useState<number | null>(null);
  const [floatingReactions, setFloatingReactions] = useState<LiveReactionEvent[]>([]);
  const [onAirDedication, setOnAirDedication] = useState<OnAirDedication | null>(null);
  const [liveDjName, setLiveDjName] = useState<string | null>(null);
  const [artworkUrl, setArtworkUrl] = useState<string>('/cover_default.webp');
  const [recentTracks, setRecentTracks] = useState<RecentTrackItem[]>([]);
  const [topSongs, setTopSongs] = useState<TopSongEntry[]>([]);
  const [historyTab, setHistoryTab] = useState<'recent' | 'top'>('recent');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isCarMode, setIsCarMode] = useState(false);
  const [isGeneratingStory, setIsGeneratingStory] = useState(false);
  const [currentLiked, setCurrentLiked] = useState(false);
  const [currentLikeCount, setCurrentLikeCount] = useState(0);
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Fetch active live DJ name (from DJ NEXO / RoninDJ) on load & every 30s
  useEffect(() => {
    let mounted = true;
    const fetchLiveDj = async () => {
      if (!isSupabaseConfigured || !supabase) return;
      try {
        const { data } = await supabase
          .from('playlists')
          .select('description')
          .eq('id', '77777777-7777-4777-8777-777777777777')
          .maybeSingle();
        if (!mounted) return;
        if (data?.description) {
          const parsed = JSON.parse(data.description);
          const fresh =
            Boolean(parsed?.active) &&
            Boolean(parsed?.heartbeatAt) &&
            Date.now() - Number(parsed.heartbeatAt) < 180000;
          setLiveDjName(fresh && parsed.djName ? String(parsed.djName) : null);
        } else {
          setLiveDjName(null);
        }
      } catch {}
    };
    fetchLiveDj();
    const timer = setInterval(fetchLiveDj, 30000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isPlayingRef = useRef(false);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // Detect iOS / iPadOS (Apple locks HTMLAudioElement.volume as read-only; only .muted works natively)
  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      const ua = navigator.userAgent || '';
      const ios =
        /iPad|iPhone|iPod/.test(ua) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      setIsIOSDevice(ios);
    }
  }, []);

  // Subscribe to real-time floating reactions & on-air dedications
  useEffect(() => {
    const unsub = reactionsBus.subscribe((evt) => {
      setFloatingReactions((prev) => [...prev.slice(-16), evt]);
      setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((r) => r.id !== evt.id));
      }, 2500);
    });
    setOnAirDedication(liveInteractiveBus.getActiveDedication());
    const unsubInteractive = liveInteractiveBus.subscribe(() => {
      setOnAirDedication(liveInteractiveBus.getActiveDedication());
    });
    return () => {
      unsub();
      unsubInteractive();
    };
  }, []);

  // Restore saved volume and muted state from localStorage
  useEffect(() => {
    try {
      const savedVol = localStorage.getItem(VOLUME_STORAGE_KEY);
      if (savedVol !== null) {
        const parsed = parseFloat(savedVol);
        if (!isNaN(parsed) && parsed >= 0 && parsed <= 1) {
          setVolume(parsed);
          if (audioRef.current) {
            audioRef.current.volume = parsed;
          }
        }
      }
      const savedMuted = localStorage.getItem(MUTED_STORAGE_KEY);
      if (savedMuted !== null) {
        setIsMuted(savedMuted === 'true');
      }
    } catch (e) {
      console.warn('Could not read volume preference:', e);
    }
  }, []);

  const handleVolumeChange = (newVal: number) => {
    const clamped = Math.max(0, Math.min(1, newVal));
    setVolume(clamped);
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : clamped;
      audioRef.current.muted = isMuted || clamped === 0;
    }
    if (clamped > 0 && isMuted) {
      setIsMuted(false);
      if (audioRef.current) audioRef.current.muted = false;
      try {
        localStorage.setItem(MUTED_STORAGE_KEY, 'false');
      } catch {}
    }
    if (clamped === 0 && !isMuted) {
      setIsMuted(true);
      if (audioRef.current) audioRef.current.muted = true;
      try {
        localStorage.setItem(MUTED_STORAGE_KEY, 'true');
      } catch {}
    }
    try {
      if (clamped > 0) {
        localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
      }
    } catch {}
  };

  const handleToggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev;
      if (audioRef.current) {
        audioRef.current.muted = next;
        audioRef.current.volume = next ? 0 : volume;
      }
      try {
        localStorage.setItem(MUTED_STORAGE_KEY, String(next));
      } catch {}
      return next;
    });
  };

  const handleShareRadio = async () => {
    if (isGeneratingStory) return;
    hapticTap(14);
    setIsGeneratingStory(true);
    const result = await generateAndShareStoryCard({
      title: displayTitle,
      artist: displaySubtitle,
      artworkUrl,
      djName: liveDjName,
    });
    setIsGeneratingStory(false);

    if (result === 'shared' || result === 'downloaded') {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
      return;
    }

    // Fallback to standard link share if story image fails
    const shareData = {
      title: 'RADIO NEXO · En Vivo',
      text: `🔴 ¡Estoy escuchando ${displayTitle} en RADIO NEXO en vivo! Escúchala aquí:`,
      url: 'https://radionexo.co',
    };
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share(shareData);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(`${shareData.text} ${shareData.url}`);
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2500);
      }
    } catch {}
  };

  const handleLikeCurrentSong = async () => {
    hapticTap(16);
    const res = await likeSong(displayTitle, displaySubtitle, artworkUrl);
    if (res.ok) {
      setCurrentLiked(true);
      setCurrentLikeCount(res.likes);
      fetchTopSongs().then(setTopSongs).catch(() => {});
    }
  };

  // Cycle Sleep Timer: Off -> 15m -> 30m -> 60m -> Off
  const handleCycleSleepTimer = () => {
    setSleepSecondsLeft((prev) => {
      if (prev === null) return 15 * 60;
      if (prev <= 15 * 60) return 30 * 60;
      if (prev <= 30 * 60) return 60 * 60;
      return null;
    });
  };

  useEffect(() => {
    if (sleepSecondsLeft === null) return;
    if (sleepSecondsLeft <= 0) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      setIsPlaying(false);
      setIsLoading(false);
      setSleepSecondsLeft(null);
      setStatusNotice('🌙 Temporizador finalizado. ¡Buenas noches!');
      try {
        sessionStorage.setItem(WAS_PLAYING_SESSION_KEY, 'false');
      } catch {}
      return;
    }

    const timer = setTimeout(() => {
      setSleepSecondsLeft((s) => (s !== null ? s - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [sleepSecondsLeft]);

  const formatSleepCountdown = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  // Sync station state in real-time
  useEffect(() => {
    const update = () => {
      setStationState(radioStore.getStationState());
    };
    const unsubscribe = radioStore.subscribe(update);
    update();
    return () => unsubscribe();
  }, []);

  const isAppleHlsDevice = (audio?: HTMLAudioElement | null) => {
    if (typeof window === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const nativeHls = Boolean(
      audio &&
        (audio.canPlayType('application/vnd.apple.mpegurl') !== '' ||
          audio.canPlayType('audio/mpegurl') !== '')
    );
    return isIOS || nativeHls;
  };

  // Dynamically resolve active Bridge base URL from Supabase (auto-synced by Cloudflare Tunnel)
  const getActiveBridgeBase = () => {
    const raw = radioStore.getStationState()?.current_song_url || stationState.current_song_url || '';
    if (raw.startsWith('https://') && !raw.endsWith('.mp3') && !raw.includes('/songs/')) {
      return raw.replace(/\/+$/, '');
    }
    return '';
  };

  const getBestLiveStreamUrl = (audio?: HTMLAudioElement | null, forceMp3 = false) => {
    const base = getActiveBridgeBase();
    const mp3Url = base
      ? `${base}/live`
      : (process.env.NEXT_PUBLIC_STREAM_URL || 'https://nexo-radio-bridge-axxt.onrender.com/live');
    const hlsUrl = base
      ? `${base}/hls/live.m3u8`
      : (process.env.NEXT_PUBLIC_HLS_URL || mp3Url.replace(/\/(live|stream)(\.mp3)?\/?$/, '/hls/live.m3u8'));

    if (!forceMp3 && isAppleHlsDevice(audio) && hlsUrl) {
      return `${hlsUrl}?t=${Date.now()}`;
    }
    return `${mp3Url}?t=${Date.now()}`;
  };

  // Initialize audio element with iOS-friendly attributes
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'none';
    audio.setAttribute('playsinline', 'true');
    audio.setAttribute('webkit-playsinline', 'true');
    audioRef.current = audio;

    audio.addEventListener('playing', () => {
      setIsPlaying(true);
      setIsLoading(false);
      setStatusNotice(null);
    });

    audio.addEventListener('canplay', () => {
      setIsLoading(false);
    });

    audio.addEventListener('waiting', () => {
      if (isPlayingRef.current) {
        setIsLoading(true);
      }
    });

    audio.addEventListener('ended', () => {
      if (!isPlayingRef.current) return;
      console.log('[Player] Stream live cerrado/reciclado, reconectando...');
      setTimeout(() => {
        if (audioRef.current && isPlayingRef.current) {
          audioRef.current.src = getBestLiveStreamUrl(audioRef.current);
          audioRef.current.play().catch(console.warn);
        }
      }, 800);
    });

    audio.addEventListener('error', () => {
      if (!isPlayingRef.current) {
        setIsLoading(false);
        return;
      }
      const wasHls = (audio.src || '').includes('.m3u8');
      console.warn(`[Player] Reconectando señal en vivo (${wasHls ? 'HLS' : 'MP3'})...`);
      setTimeout(() => {
        if (audioRef.current && isPlayingRef.current) {
          audioRef.current.src = getBestLiveStreamUrl(audioRef.current, false);
          audioRef.current.play().catch(() => {
            setIsLoading(false);
          });
        }
      }, wasHls ? 1500 : 1000);
    });

    return () => {
      audio.pause();
      audio.src = '';
    };
  }, []);

  // Auto-resume live playback after F5 if the listener was already listening (Desktop/Android autoplay-permissive browsers)
  const autoResumeAttemptedRef = useRef(false);
  useEffect(() => {
    if (autoResumeAttemptedRef.current || isPlayingRef.current) return;
    if (typeof window === 'undefined') return;
    const wasPlaying = sessionStorage.getItem(WAS_PLAYING_SESSION_KEY) === 'true';
    if (!wasPlaying) return;

    const base = getActiveBridgeBase();
    if (!base && !stationState.is_live) return;

    const audio = audioRef.current;
    if (!audio) return;

    autoResumeAttemptedRef.current = true;
    audio.src = getBestLiveStreamUrl(audio);
    audio.muted = isMuted || volume === 0;
    audio.volume = isMuted ? 0 : (volume || 0.85);
    audio
      .play()
      .then(() => {
        setIsPlaying(true);
        setIsLoading(false);
        setStatusNotice(null);
      })
      .catch(() => {
        // Browser blocked autoplay (e.g. iOS Safari): stay cleanly paused for 1-tap play
        audio.src = '';
        setIsLoading(false);
      });
  }, [stationState.current_song_url, stationState.is_live, isMuted, volume]);

  // Update volume & muted state (using .muted guarantees iOS Safari compatibility)
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = isMuted || volume === 0;
      audioRef.current.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted]);

  // Active Live Stream Watchdog: Detects silent mobile 4G/5G freezes (>7.5s) and cleanly reconnects
  useEffect(() => {
    if (!isPlaying) return;

    let lastObservedTime = -1;
    let frozenChecks = 0;

    const interval = setInterval(() => {
      const audio = audioRef.current;
      if (!audio || !isPlayingRef.current) return;

      if (!audio.paused) {
        if (Math.abs(audio.currentTime - lastObservedTime) < 0.05) {
          frozenChecks++;
          if (frozenChecks >= 3) {
            console.warn('[Player Watchdog] Señal congelada por red (>7.5s), reconectando...');
            frozenChecks = 0;
            lastObservedTime = -1;
            audio.src = getBestLiveStreamUrl(audio);
            audio.play().catch(console.warn);
          }
        } else {
          frozenChecks = 0;
          lastObservedTime = audio.currentTime;
        }
      } else if (!isLoading) {
        audio.play().catch(console.warn);
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [isPlaying, isLoading]);

  const rawTitle = stationState.current_song_title || '';
  const isLegacyPlaceholder = rawTitle === 'Summer Vibes' || rawTitle === 'NEXO Stream' || !rawTitle;
  const displayTitle = isLegacyPlaceholder ? 'DJ EN VIVO' : rawTitle;
  const displaySubtitle =
    isLegacyPlaceholder || !stationState.current_song_artist
      ? 'Sesión en Directo · Radio Nexo'
      : stationState.current_song_artist;

  // Load initial recent tracks history & community Top 5 songs
  useEffect(() => {
    setRecentTracks(getRecentTracks());
    fetchTopSongs().then(setTopSongs).catch(() => {});
  }, []);

  // Sync current track like status & vote count whenever song changes
  useEffect(() => {
    const key = buildSongLikeKey(displayTitle, displaySubtitle);
    setCurrentLiked(hasLikedSongLocally(key));
    const match = topSongs.find((s) => s.key === key);
    setCurrentLikeCount(match?.likes || 0);
  }, [displayTitle, displaySubtitle, topSongs]);

  // Automatically fetch HD Album Artwork & record Recent Tracks whenever song changes
  useEffect(() => {
    let cancelled = false;
    resolveTrackArtwork(displayTitle, displaySubtitle).then((art) => {
      if (cancelled) return;
      setArtworkUrl(art);
      const updated = recordRecentTrack(displayTitle, displaySubtitle, art);
      setRecentTracks(updated);
    });
    return () => {
      cancelled = true;
    };
  }, [displayTitle, displaySubtitle]);

  // Smooth 40-bar Golden Radial Spectrum Visualizer around the Vinyl Disc (runs only while playing)
  useEffect(() => {
    const canvas = spectrumCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 320;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!isPlaying) {
      ctx.clearRect(0, 0, size, size);
      return;
    }

    let rafId = 0;
    let lastDraw = 0;
    const bars = 44;
    const cx = size / 2;
    const cy = size / 2;
    const innerR = 124;

    const draw = (ts: number) => {
      rafId = requestAnimationFrame(draw);
      if (document.hidden || ts - lastDraw < 33) return; // ~30fps battery-friendly
      lastDraw = ts;

      ctx.clearRect(0, 0, size, size);
      const t = ts * 0.0032;

      for (let i = 0; i < bars; i++) {
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        const wave =
          Math.sin(t * 1.9 + i * 0.55) * 0.45 +
          Math.sin(t * 3.1 - i * 0.9) * 0.3 +
          Math.cos(t * 1.1 + i * 0.3) * 0.25;
        const amp = Math.max(0.12, (wave + 1) * 0.5);
        const len = 5 + amp * 20;

        const x1 = cx + Math.cos(angle) * innerR;
        const y1 = cy + Math.sin(angle) * innerR;
        const x2 = cx + Math.cos(angle) * (innerR + len);
        const y2 = cy + Math.sin(angle) * (innerR + len);

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineCap = 'round';
        ctx.lineWidth = 2.6;
        ctx.strokeStyle =
          amp > 0.72
            ? 'rgba(245, 205, 130, 0.92)'
            : `rgba(229, 180, 95, ${(0.28 + amp * 0.52).toFixed(2)})`;
        ctx.stroke();
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // iOS Lock Screen & Control Center integration (Media Session API with real HD Album Art)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      const isExternalArt = artworkUrl.startsWith('http');
      navigator.mediaSession.metadata = new MediaMetadata({
        title: displayTitle,
        artist: displaySubtitle,
        album: 'RADIO NEXO · En Vivo',
        artwork: [
          {
            src: artworkUrl || '/cover_default.webp',
            sizes: isExternalArt ? '600x600' : '512x512',
            type: isExternalArt ? 'image/jpeg' : 'image/webp',
          },
        ],
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => {
        if (audioRef.current) {
          audioRef.current.src = getBestLiveStreamUrl(audioRef.current);
          audioRef.current.play().then(() => setIsPlaying(true)).catch(console.warn);
        }
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (audioRef.current) {
          audioRef.current.pause();
          setIsPlaying(false);
        }
      });
    } catch {}
  }, [isPlaying, displayTitle, displaySubtitle, artworkUrl]);

  // 100% Synchronous Play/Pause handler (iOS Safari user-gesture safe)
  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      audio.pause();
      audio.src = '';
      setIsPlaying(false);
      setIsLoading(false);
      setStatusNotice(null);
      try {
        sessionStorage.setItem(WAS_PLAYING_SESSION_KEY, 'false');
      } catch {}
      return;
    }

    setIsLoading(true);
    setStatusNotice(null);

    try {
      audio.src = getBestLiveStreamUrl(audio);
      audio.volume = isMuted ? 0 : (volume || 0.85);
      await audio.play();
      setIsPlaying(true);
      setIsLoading(false);
      try {
        sessionStorage.setItem(WAS_PLAYING_SESSION_KEY, 'true');
      } catch {}
    } catch (err) {
      console.warn('Error iniciando stream principal:', err);
      if (isAppleHlsDevice(audio)) {
        try {
          audio.src = getBestLiveStreamUrl(audio, true);
          audio.volume = isMuted ? 0 : (volume || 0.85);
          await audio.play();
          setIsPlaying(true);
          setIsLoading(false);
          return;
        } catch {}
      }
      setIsPlaying(false);
      setIsLoading(false);
      setStatusNotice('La transmisión en vivo no está activa en este momento.');
      setTimeout(() => setStatusNotice(null), 4000);
    }
  };

  const isDjLive = Boolean(
    stationState.is_live ||
    stationState.is_mic_active ||
    stationState.current_song_title === 'DJ EN VIVO'
  );

  // Sync live state & Play/Pause trigger with Mobile Floating Mini-Player
  const togglePlayRef = useRef(togglePlay);
  togglePlayRef.current = togglePlay;

  useEffect(() => {
    publicPlayerBus.registerToggleHandler(() => togglePlayRef.current());
    return () => publicPlayerBus.registerToggleHandler(null);
  }, []);

  useEffect(() => {
    publicPlayerBus.publish({
      isPlaying,
      isLoading,
      title: displayTitle,
      subtitle: displaySubtitle,
      liveDjName,
      artworkUrl,
    });
  }, [isPlaying, isLoading, displayTitle, displaySubtitle, liveDjName, artworkUrl]);

  const handleTogglePlayWithHaptic = () => {
    hapticTap(16);
    togglePlay();
  };

  return (
    <div className="relative flex flex-col items-center justify-center w-full max-w-xl mx-auto px-4 py-1 sm:py-2 select-none">
      {/* Dynamic Ambient Album Art Color Backdrop (Apple Music Style) */}
      {artworkUrl !== '/cover_default.webp' && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-1000 z-0 opacity-25"
          style={{
            backgroundImage: `url(${artworkUrl})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            filter: 'blur(72px) saturate(160%)',
            transform: 'scale(1.25)',
          }}
        />
      )}
      {/* Floating Live Reactions Overlay */}
      <div className="pointer-events-none fixed sm:absolute inset-x-0 bottom-28 sm:bottom-16 h-56 overflow-hidden z-30">
        {floatingReactions.map((r) => (
          <span
            key={r.id}
            className="absolute bottom-0 text-2xl sm:text-3xl animate-float-reaction select-none drop-shadow-lg"
            style={{ left: `${r.x}%` }}
          >
            {r.emoji}
          </span>
        ))}
      </div>

      {/* On-Air Highlighted Dedication Banner (Controlled from DJ Studio) */}
      {onAirDedication && (
        <div className="mb-3 z-20 w-full max-w-md px-4 py-2.5 rounded-2xl bg-gradient-to-r from-[#e5b45f]/25 via-[#14110b]/95 to-[#e5b45f]/20 border border-[#e5b45f]/50 shadow-2xl shadow-[#e5b45f]/15 backdrop-blur-xl animate-in fade-in slide-in-from-top-3 duration-300 text-center">
          <div className="flex items-center justify-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest text-[#e5b45f] mb-0.5">
            <Sparkles className="w-3 h-3 animate-pulse" />
            <span>Dedicatoria al Aire · De {onAirDedication.from}</span>
            <Sparkles className="w-3 h-3 animate-pulse" />
          </div>
          <p className="text-xs font-bold text-white truncate">
            🎵 {onAirDedication.songTitle} — {onAirDedication.artist}
          </p>
          {onAirDedication.message && (
            <p className="text-[11px] text-amber-100/90 italic mt-0.5 line-clamp-2">
              &ldquo;{onAirDedication.message}&rdquo;
            </p>
          )}
        </div>
      )}

      {/* Top Live Status Badge + Animated Equalizer (Elevated with Emerald Live Glow) */}
      <div
        className={`mb-7 sm:mb-8 inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full border backdrop-blur-xl transition-all z-10 ${
          isDjLive || liveDjName
            ? 'border-emerald-400/45 bg-emerald-500/15 shadow-[0_0_24px_rgba(16,185,129,0.22)]'
            : 'border-[#e5b45f]/35 bg-[#e5b45f]/10 shadow-[0_0_24px_rgba(229,180,95,0.12)]'
        }`}
      >
        {isPlaying ? (
          <span className="flex items-end gap-[2.5px] h-3">
            <span className={`w-[2.5px] h-full rounded-full eq-bar eq-bar-1 ${isDjLive || liveDjName ? 'bg-emerald-400' : 'bg-[#e5b45f]'}`} />
            <span className={`w-[2.5px] h-full rounded-full eq-bar eq-bar-2 ${isDjLive || liveDjName ? 'bg-emerald-400' : 'bg-[#e5b45f]'}`} />
            <span className={`w-[2.5px] h-full rounded-full eq-bar eq-bar-3 ${isDjLive || liveDjName ? 'bg-emerald-400' : 'bg-[#e5b45f]'}`} />
            <span className={`w-[2.5px] h-full rounded-full eq-bar eq-bar-4 ${isDjLive || liveDjName ? 'bg-emerald-400' : 'bg-[#e5b45f]'}`} />
          </span>
        ) : (
          <span className="relative flex h-2 w-2">
            <span
              className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                isDjLive || liveDjName ? 'bg-emerald-400' : 'bg-[#e5b45f]'
              }`}
            />
            <span
              className={`relative inline-flex rounded-full h-2 w-2 ${
                isDjLive || liveDjName ? 'bg-emerald-400' : 'bg-[#e5b45f]'
              }`}
            />
          </span>
        )}
        <span
          className={`text-[10px] sm:text-[11px] font-extrabold tracking-[0.16em] uppercase ${
            isDjLive || liveDjName ? 'text-emerald-300' : 'text-[#e5b45f]'
          }`}
        >
          {liveDjName
            ? `AL AIRE · 🎧 ${liveDjName}`
            : isDjLive
            ? 'EN VIVO · AL AIRE'
            : 'RADIO NEXO · SEÑAL HD'}
        </span>
      </div>

      {/* Museum-Grade Studio Vinyl / Artwork Stage */}
      <div className="relative flex items-center justify-center my-1 sm:my-2 group">
        {/* Soft Dynamic Ambient Halo */}
        <div
          className={`absolute w-64 h-64 sm:w-80 sm:h-80 rounded-full blur-3xl transition-all duration-1000 pointer-events-none ${
            isPlaying
              ? 'bg-gradient-to-tr from-[#e5b45f]/25 via-[#f43f5e]/12 to-[#e5b45f]/20 opacity-100 scale-105'
              : 'bg-[#e5b45f]/10 opacity-40 scale-95'
          }`}
        />

        {/* Subtle Orbital Studio Ring */}
        <div
          className={`absolute w-[232px] h-[232px] sm:w-[286px] sm:h-[286px] rounded-full border border-white/[0.07] transition-transform duration-1000 ${
            isPlaying ? 'scale-100' : 'scale-95 opacity-60'
          }`}
        />
        <div
          className={`absolute w-[214px] h-[214px] sm:w-[266px] sm:h-[266px] rounded-full border border-dashed border-[#e5b45f]/30 transition-all duration-700 ${
            isPlaying ? 'animate-spin-slow opacity-90' : 'opacity-25'
          }`}
        />

        {/* Live 44-Bar Golden Radial Audio Spectrum Canvas */}
        <canvas
          ref={spectrumCanvasRef}
          className="absolute w-[256px] h-[256px] sm:w-[316px] sm:h-[316px] pointer-events-none transition-opacity duration-500"
          style={{ opacity: isPlaying ? 1 : 0 }}
        />

        {/* Metallic Gold Bezel + Rotating Disc with Real HD Album Art */}
        <button
          type="button"
          onClick={handleTogglePlayWithHaptic}
          aria-label={isPlaying ? 'Pausar transmisión' : 'Reproducir en vivo'}
          className="relative w-44 h-44 sm:w-60 sm:h-60 rounded-full p-[3px] bg-gradient-to-tr from-[#9e7027] via-[#f5cd82] to-[#7c5318] shadow-[0_20px_60px_rgba(0,0,0,0.75),0_0_40px_rgba(229,180,95,0.22)] cursor-pointer active:scale-[0.98] transition-transform"
        >
          <div
            className={`w-full h-full rounded-full overflow-hidden relative bg-[#090a0d] ${
              isPlaying ? 'animate-spin-slow' : ''
            }`}
          >
            <img
              src={artworkUrl}
              onError={() => setArtworkUrl('/cover_default.webp')}
              alt={displayTitle}
              className="w-full h-full object-cover object-center brightness-95 contrast-105 transition-all duration-700"
            />
            {/* Specular Vinyl Groove Sheen */}
            <div className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_30%_25%,rgba(255,255,255,0.18),transparent_55%),radial-gradient(circle_at_center,transparent_58%,rgba(0,0,0,0.55)_100%)] pointer-events-none" />

            {/* Precision Center Spindle */}
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-gradient-to-br from-[#1a1d26] to-[#07080b] border-2 border-[#e5b45f]/70 shadow-xl flex items-center justify-center">
              <div className="w-2.5 h-2.5 rounded-full bg-[#e5b45f] shadow-[0_0_8px_rgba(229,180,95,0.9)]" />
            </div>
          </div>
        </button>
      </div>

      {/* Crisp Typography Track Metadata + Discreet Like Heart */}
      <div className="text-center mt-3 sm:mt-5 z-10 w-full max-w-md px-2">
        <div className="flex items-center justify-center gap-2">
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight truncate leading-tight text-white">
            {displayTitle}
          </h2>
          {displayTitle !== 'DJ EN VIVO' && (
            <button
              type="button"
              onClick={handleLikeCurrentSong}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-full border transition-all active:scale-90 cursor-pointer shrink-0 ${
                currentLiked
                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-400'
                  : 'bg-white/[0.04] border-white/10 text-gray-400 hover:text-rose-400 hover:border-rose-400/40'
              }`}
              title={currentLiked ? '¡Te gusta esta canción!' : 'Me gusta esta canción (suma al Top 5)'}
              aria-label="Me gusta esta canción"
            >
              <Heart className={`w-3.5 h-3.5 ${currentLiked ? 'fill-current' : ''}`} />
              {currentLikeCount > 0 && (
                <span className="text-[10px] font-bold font-mono">{currentLikeCount}</span>
              )}
            </button>
          )}
        </div>
        <p className="text-xs sm:text-sm font-medium text-[#e5b45f] mt-1 tracking-wide truncate">
          {displaySubtitle}
        </p>
      </div>

      {statusNotice && (
        <div className="mt-2.5 px-3.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[11px] font-medium z-10">
          {statusNotice}
        </div>
      )}

      {/* Primary Native Transport Controls (Request | Play/Pause | Share) */}
      <div className="flex items-center justify-center gap-6 sm:gap-8 mt-4 sm:mt-6 z-10">
        {/* Pedir Canción */}
        <button
          type="button"
          onClick={onOpenRequestModal}
          className="flex flex-col items-center gap-1.5 group cursor-pointer active:scale-90 transition-transform"
          title="Pedir una canción a la cabina"
          aria-label="Pedir canción"
        >
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full glass-panel flex items-center justify-center text-gray-200 group-hover:text-[#e5b45f] group-hover:border-[#e5b45f]/40 transition-all">
            <Music2 className="w-5 h-5" />
          </div>
          <span className="text-[10px] font-semibold text-gray-400 group-hover:text-white transition-colors">
            Pedir
          </span>
        </button>

        {/* Centerpiece Tactile Play / Pause */}
        <button
          type="button"
          onClick={handleTogglePlayWithHaptic}
          aria-label={isPlaying ? 'Pausar transmisión' : 'Escuchar en vivo'}
          className={`w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-full flex items-center justify-center transition-all duration-300 active:scale-90 cursor-pointer ${
            isPlaying
              ? 'bg-gradient-to-tr from-[#d9a149] via-[#f5cd82] to-[#e5b45f] text-black shadow-[0_0_38px_rgba(229,180,95,0.5)] ring-4 ring-[#e5b45f]/20'
              : 'bg-gradient-to-tr from-[#d9a149] to-[#f5cd82] text-black shadow-[0_12px_35px_rgba(229,180,95,0.35)] hover:scale-105'
          }`}
        >
          {isLoading ? (
            <div className="w-7 h-7 border-[3px] border-black border-t-transparent rounded-full animate-spin" />
          ) : isPlaying ? (
            <Pause className="w-7 h-7 sm:w-8 sm:h-8 fill-current" />
          ) : (
            <Play className="w-7 h-7 sm:w-8 sm:h-8 fill-current ml-1" />
          )}
        </button>

        {/* Compartir Historia 9:16 */}
        <button
          type="button"
          onClick={handleShareRadio}
          disabled={isGeneratingStory}
          className="flex flex-col items-center gap-1.5 group cursor-pointer active:scale-90 transition-transform disabled:opacity-60"
          title="Crear tarjeta vertical 9:16 para Historias de Instagram / Estados de WhatsApp"
          aria-label="Compartir historia"
        >
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full glass-panel flex items-center justify-center text-gray-200 group-hover:text-[#e5b45f] group-hover:border-[#e5b45f]/40 transition-all">
            {isGeneratingStory ? (
              <div className="w-4 h-4 border-2 border-[#e5b45f] border-t-transparent rounded-full animate-spin" />
            ) : shareCopied ? (
              <Check className="w-5 h-5 text-emerald-400" />
            ) : (
              <Share2 className="w-5 h-5" />
            )}
          </div>
          <span className={`text-[10px] font-semibold transition-colors ${shareCopied ? 'text-emerald-400' : 'text-gray-400 group-hover:text-white'}`}>
            {isGeneratingStory ? 'Creando...' : shareCopied ? '¡Listo!' : 'Historia'}
          </span>
        </button>
      </div>

      {/* Sleek Volume + Sleep Timer Row */}
      <div className="mt-4 sm:mt-5 flex items-center justify-center gap-2 w-full max-w-xs z-10">
        <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-full glass-panel-subtle">
          <button
            type="button"
            onClick={handleToggleMute}
            className={`flex items-center gap-1.5 rounded-full transition-all active:scale-90 cursor-pointer ${
              isMuted || volume === 0 ? 'text-rose-400' : 'text-[#e5b45f]'
            }`}
            title={isMuted ? 'Activar sonido' : 'Silenciar'}
            aria-label={isMuted ? 'Activar sonido' : 'Silenciar'}
          >
            {isMuted || volume === 0 ? (
              <VolumeX className="w-4 h-4" />
            ) : volume < 0.5 && !isIOSDevice ? (
              <Volume1 className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4" />
            )}
            {isIOSDevice && (
              <span className="text-[11px] font-semibold text-gray-200">
                {isMuted ? 'Silenciado' : 'Sonido Activo'}
              </span>
            )}
          </button>

          {!isIOSDevice && (
            <>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                className="flex-1 accent-[#e5b45f] h-1 bg-white/15 rounded-full cursor-pointer"
                title={`Volumen: ${Math.round((isMuted ? 0 : volume) * 100)}%`}
                aria-label="Control de volumen"
              />
              <span className="text-[10px] font-mono text-gray-400 w-7 text-right">
                {Math.round((isMuted ? 0 : volume) * 100)}%
              </span>
            </>
          )}
        </div>

        {/* Sleep Timer Pill */}
        <button
          type="button"
          onClick={() => {
            hapticTap(10);
            handleCycleSleepTimer();
          }}
          className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-full border text-[11px] font-semibold transition-all active:scale-95 cursor-pointer shrink-0 ${
            sleepSecondsLeft !== null
              ? 'border-indigo-400/60 bg-indigo-500/20 text-indigo-200'
              : 'border-white/10 bg-white/[0.04] hover:bg-white/10 text-gray-300'
          }`}
          title="Temporizador de sueño (15 / 30 / 60 min)"
          aria-label="Temporizador de sueño"
        >
          <Moon className={`w-3.5 h-3.5 ${sleepSecondsLeft !== null ? 'text-indigo-300' : 'text-[#e5b45f]'}`} />
          <span>{sleepSecondsLeft !== null ? formatSleepCountdown(sleepSecondsLeft) : 'Dormir'}</span>
        </button>

        {/* Recent Tracks History Button */}
        <button
          type="button"
          onClick={() => {
            hapticTap(10);
            setIsHistoryOpen(true);
          }}
          className="inline-flex items-center justify-center w-9 h-9 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/10 text-gray-300 hover:text-[#e5b45f] transition-all active:scale-90 cursor-pointer shrink-0"
          title="Recién sonó (historial de canciones)"
          aria-label="Recién sonó"
        >
          <History className="w-4 h-4" />
        </button>

        {/* Car Mode Button */}
        <button
          type="button"
          onClick={() => {
            hapticTap(14);
            setIsCarMode(true);
          }}
          className="inline-flex items-center justify-center w-9 h-9 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/10 text-gray-300 hover:text-[#e5b45f] transition-all active:scale-90 cursor-pointer shrink-0"
          title="Modo Carro (controles gigantes para conducir)"
          aria-label="Modo Carro"
        >
          <Car className="w-4 h-4" />
        </button>
      </div>

      {/* Interactive Live Reactions Dock */}
      <div className="mt-3.5 flex items-center justify-center gap-1.5 px-3 py-1 rounded-full glass-panel-subtle z-10">
        {REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => {
              hapticTap(8);
              reactionsBus.send(emoji);
            }}
            className="w-9 h-9 rounded-full flex items-center justify-center text-base hover:bg-white/10 hover:scale-125 active:scale-90 transition-all cursor-pointer"
            title={`Enviar reacción ${emoji}`}
            aria-label={`Enviar reacción ${emoji}`}
          >
            {emoji}
          </button>
        ))}
      </div>

      {/* ========================================================= */}
      {/* RECIÉN SONÓ (PORTALED ABOVE ALL NAV/HEADERS) */}
      {/* ========================================================= */}
      {isHistoryOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-md p-0 sm:p-4 animate-in fade-in duration-200">
            <div className="absolute inset-0" onClick={() => setIsHistoryOpen(false)} />
            <div className="relative z-10 w-full max-w-md max-h-[80dvh] rounded-t-3xl sm:rounded-3xl glass-panel border border-white/10 shadow-2xl flex flex-col overflow-hidden pb-6 sm:pb-0">
              <div className="w-10 h-1 bg-white/20 rounded-full mx-auto mt-2.5 sm:hidden" />
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.07]">
                <div className="flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/5">
                  <button
                    type="button"
                    onClick={() => setHistoryTab('recent')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      historyTab === 'recent'
                        ? 'bg-[#e5b45f] text-black'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>Recién Sonó</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryTab('top');
                      fetchTopSongs().then(setTopSongs).catch(() => {});
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      historyTab === 'top'
                        ? 'bg-[#e5b45f] text-black'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    <span>Top 5</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setIsHistoryOpen(false)}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
                {historyTab === 'top' ? (
                  topSongs.length === 0 ? (
                    <div className="py-10 text-center text-xs text-gray-400">
                      Toca el corazón ❤️ junto a tu canción favorita para armar el Top 5 de Radio Nexo.
                    </div>
                  ) : (
                    topSongs.slice(0, 5).map((song, idx) => (
                      <div
                        key={song.key}
                        className="flex items-center gap-3 p-2.5 rounded-2xl bg-white/[0.04] border border-white/[0.06]"
                      >
                        <span className="w-6 text-center font-display text-sm font-black text-[#e5b45f] shrink-0">
                          #{idx + 1}
                        </span>
                        <img
                          src={song.artworkUrl || '/cover_default.webp'}
                          alt={song.title}
                          className="w-11 h-11 rounded-xl object-cover shrink-0 border border-white/10"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold text-white truncate">{song.title}</p>
                          <p className="text-[11px] text-gray-400 truncate">{song.artist}</p>
                        </div>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/15 border border-rose-400/35 text-rose-300 text-[10px] font-bold shrink-0">
                          <Heart className="w-3 h-3 fill-current" />
                          {song.likes}
                        </span>
                      </div>
                    ))
                  )
                ) : recentTracks.length === 0 ? (
                  <div className="py-10 text-center text-xs text-gray-400">
                    Las canciones que vayan sonando en vivo aparecerán aquí automáticamente.
                  </div>
                ) : (
                  recentTracks.map((trk, idx) => (
                    <div
                      key={trk.id}
                      className="flex items-center gap-3 p-2.5 rounded-2xl bg-white/[0.04] border border-white/[0.06]"
                    >
                      <img
                        src={trk.artworkUrl || '/cover_default.webp'}
                        alt={trk.title}
                        className="w-11 h-11 rounded-xl object-cover shrink-0 border border-white/10"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-white truncate">
                          {idx === 0 && (
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1.5 align-middle" />
                          )}
                          {trk.title}
                        </p>
                        <p className="text-[11px] text-gray-400 truncate">{trk.artist}</p>
                      </div>
                      <a
                        href={getSpotifySearchUrl(trk.title, trk.artist)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#1db954]/15 hover:bg-[#1db954]/25 border border-[#1db954]/35 text-[#4ade80] text-[10px] font-bold shrink-0 transition-colors"
                        title="Buscar esta canción en Spotify"
                      >
                        <span>Spotify</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ========================================================= */}
      {/* MODO CARRO (PORTALED ABOVE ALL NAV/HEADERS — 1-TAP EXIT) */}
      {/* ========================================================= */}
      {isCarMode &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[130] bg-[#050608] flex flex-col justify-between px-5 py-6 animate-in fade-in duration-200 select-none">
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#e5b45f]/15 border border-[#e5b45f]/40 text-[#e5b45f] text-xs font-extrabold uppercase tracking-wider">
                <Car className="w-4 h-4" />
                <span>Modo Carro</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  hapticTap(12);
                  setIsCarMode(false);
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-white text-xs font-extrabold active:scale-95 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Salir</span>
              </button>
            </div>

            <div className="flex flex-col items-center text-center gap-4 my-auto px-2">
              <div className="w-32 h-32 sm:w-36 sm:h-36 rounded-3xl overflow-hidden border-2 border-[#e5b45f]/50 shadow-2xl shadow-[#e5b45f]/20">
                <img
                  src={artworkUrl}
                  alt={displayTitle}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="w-full max-w-md">
                <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-400 mb-1">
                  {liveDjName ? `● AL AIRE · 🎧 ${liveDjName}` : '● EN VIVO · SEÑAL HD'}
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold text-white leading-tight line-clamp-2">
                  {displayTitle}
                </h2>
                <p className="text-base text-[#e5b45f] font-semibold mt-1 truncate">
                  {displaySubtitle}
                </p>
              </div>

              <button
                type="button"
                onClick={handleTogglePlayWithHaptic}
                className="w-28 h-28 sm:w-32 sm:h-32 rounded-full bg-gradient-to-tr from-[#d9a149] via-[#f5cd82] to-[#e5b45f] text-black flex items-center justify-center shadow-[0_0_50px_rgba(229,180,95,0.5)] active:scale-90 transition-transform cursor-pointer mt-1"
                aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
              >
                {isLoading ? (
                  <div className="w-11 h-11 border-4 border-black border-t-transparent rounded-full animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-12 h-12 fill-current" />
                ) : (
                  <Play className="w-12 h-12 fill-current ml-1.5" />
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 max-w-md w-full mx-auto pb-2">
              <button
                type="button"
                onClick={() => {
                  hapticTap(12);
                  setIsCarMode(false);
                  onOpenRequestModal();
                }}
                className="py-3.5 rounded-2xl glass-panel-gold text-[#e5b45f] font-bold text-sm flex items-center justify-center gap-2 active:scale-95 cursor-pointer"
              >
                <Music2 className="w-5 h-5" />
                <span>Pedir</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTap(12);
                  handleToggleMute();
                }}
                className={`py-3.5 rounded-2xl border font-bold text-sm flex items-center justify-center gap-2 active:scale-95 cursor-pointer ${
                  isMuted
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                    : 'glass-panel text-white'
                }`}
              >
                {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5 text-[#e5b45f]" />}
                <span>{isMuted ? 'Silenciado' : 'Sonido ON'}</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
