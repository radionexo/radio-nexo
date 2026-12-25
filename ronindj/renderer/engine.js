/**
 * RoninDJ Pro Audio, Waveform, BPM, Cue, Auto-DJ, Broadcast & MIDI Engine
 */

class RoninDeck {
  constructor(id, engine) {
    this.id = id;
    this.engine = engine;
    this.track = null;
    this.bpm = 120;
    this.peaks = null;
    this.trimStart = 0; // Auto-detected end of leading silence (seconds)
    this.trimEnd = 0;   // Auto-detected start of trailing silence (seconds)
    this.pitchPercent = 0; // -12 to +12
    this.cuePoint = 0;
    this.hotCues = [null, null, null, null];
    this.loop = { active: false, start: 0, end: 0, beats: 0 };
    this.pflActive = false; // Pre-fader listen (Headphones Cue)
    this.volume = 0.9;
    this.filterVal = 0; // -1 (LPF) .. 0 (Flat) .. +1 (HPF)

    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';
    // Key-Lock: keep vocals natural when pitching/syncing BPM
    this.audio.preservesPitch = true;
    this.audio.webkitPreservesPitch = true;

    // Fallback: if track reaches true EOF while Auto-DJ is ON, immediately advance!
    this.audio.addEventListener('ended', () => {
      this.engine.handleDeckEnded(this.id);
    });

    // Web Audio nodes (initialized lazily on first interaction)
    this.source = null;
    this.eqLow = null;
    this.eqMid = null;
    this.eqHigh = null;
    this.filter = null;
    this.gainNode = null;
    this.xfadeGain = null;
    this.cueGain = null;
    this.analyser = null;
    this.vuData = null;
    this.connected = false;
  }

  connect(ctx, musicBus, cueBus) {
    if (this.connected) return;
    this.source = ctx.createMediaElementSource(this.audio);

    this.eqLow = ctx.createBiquadFilter();
    this.eqLow.type = 'lowshelf';
    this.eqLow.frequency.value = 250;
    this.eqLow.gain.value = 0;

    this.eqMid = ctx.createBiquadFilter();
    this.eqMid.type = 'peaking';
    this.eqMid.frequency.value = 1000;
    this.eqMid.Q.value = 1.0;
    this.eqMid.gain.value = 0;

    this.eqHigh = ctx.createBiquadFilter();
    this.eqHigh.type = 'highshelf';
    this.eqHigh.frequency.value = 4000;
    this.eqHigh.gain.value = 0;

    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'allpass';
    this.filter.frequency.value = 1000;
    this.filter.Q.value = 1.2;

    this.gainNode = ctx.createGain();
    this.gainNode.gain.value = this.volume;

    this.xfadeGain = ctx.createGain();
    this.xfadeGain.gain.value = 1.0;

    this.cueGain = ctx.createGain();
    this.cueGain.gain.value = 0;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.vuData = new Uint8Array(this.analyser.frequencyBinCount);

    this.source.connect(this.eqLow);
    this.eqLow.connect(this.eqMid);
    this.eqMid.connect(this.eqHigh);
    this.eqHigh.connect(this.filter);
    this.filter.connect(this.gainNode);

    // Master path
    this.gainNode.connect(this.xfadeGain);
    this.xfadeGain.connect(this.analyser);
    this.analyser.connect(musicBus);

    // Pre-fader Cue (Headphones) path
    this.filter.connect(this.cueGain);
    this.cueGain.connect(cueBus);

    this.connected = true;
  }

  get effectiveBpm() {
    return this.bpm * (1 + this.pitchPercent / 100);
  }

  get isPlaying() {
    return !this.audio.paused && !this.audio.ended;
  }

  get currentTime() {
    return this.audio.currentTime || 0;
  }

  get duration() {
    return Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
  }

  async loadTrack(track) {
    this.engine.ensureAudioContext();
    this.audio.pause();
    this.track = track;
    this.peaks = null;
    this.bpm = 120;
    this.trimStart = 0;
    this.trimEnd = 0;
    this.cuePoint = 0;
    this.hotCues = [null, null, null, null];
    this.loop = { active: false, start: 0, end: 0, beats: 0 };
    this.setPitch(0);

    // Apply cached BPM & silence trim immediately if analyzed before
    const cachedMeta = this.engine.getCachedTrackMeta(track.fileName);
    if (cachedMeta) {
      if (cachedMeta.bpm) this.bpm = cachedMeta.bpm;
      if (Number.isFinite(cachedMeta.trimStart)) {
        this.trimStart = cachedMeta.trimStart;
        this.cuePoint = cachedMeta.trimStart;
      }
      if (Number.isFinite(cachedMeta.trimEnd)) {
        this.trimEnd = cachedMeta.trimEnd;
      }
    }

    this.audio.src = track.url;
    this.audio.load();
    this.engine.emit('deckLoaded', { deckId: this.id, track });

    // Decode waveform peaks + estimate BPM + detect intro/outro silence in background
    this.analyzeAudio(track.url, track.fileName);
  }

  async analyzeAudio(url, cacheKey) {
    try {
      const cachedMeta = this.engine.getCachedTrackMeta(cacheKey);
      if (cachedMeta && cachedMeta.bpm) {
        this.bpm = cachedMeta.bpm;
        this.trimStart = cachedMeta.trimStart || 0;
        this.trimEnd = cachedMeta.trimEnd || 0;
        this.engine.emit('deckAnalyzed', { deckId: this.id, bpm: this.bpm, peaks: this.peaks });
      }

      const res = await fetch(url);
      if (!res.ok) return;
      const arrBuf = await res.arrayBuffer();
      const ctx = this.engine.ctx;
      const audioBuf = await ctx.decodeAudioData(arrBuf.slice(0));

      // 1. Extract 320 waveform peak bars
      const ch = audioBuf.getChannelData(0);
      const bars = 320;
      const blockSize = Math.max(1, Math.floor(ch.length / bars));
      const peaks = new Float32Array(bars);
      for (let i = 0; i < bars; i++) {
        let max = 0;
        const start = i * blockSize;
        const step = Math.max(1, Math.floor(blockSize / 48));
        for (let j = 0; j < blockSize; j += step) {
          const v = Math.abs(ch[start + j] || 0);
          if (v > max) max = v;
        }
        peaks[i] = max;
      }
      this.peaks = peaks;

      // 2. Detect leading & trailing silence bounds (Auto Cue-In & Auto Cue-Out)
      // Never overwrite if the DJ manually dragged & saved custom IN/OUT points!
      if (!cachedMeta || (!cachedMeta.manualTrim && !cachedMeta.trimEnd)) {
        const { trimStart, trimEnd } = detectSilenceBounds(audioBuf);
        this.trimStart = trimStart;
        this.trimEnd = trimEnd;
        if (this.cuePoint === 0 && trimStart > 0.3) {
          this.cuePoint = trimStart;
        }
        // If song just started playing inside leading silence, jump straight to audio!
        if (this.isPlaying && this.currentTime < trimStart && trimStart < 15) {
          this.seek(trimStart);
        }
      }

      // 3. Fast energy-envelope BPM estimation (skip if already cached)
      if (!cachedMeta || !cachedMeta.bpm) {
        this.bpm = estimateBpm(audioBuf);
      }

      this.engine.setCachedTrackMeta(cacheKey, {
        bpm: this.bpm,
        trimStart: this.trimStart,
        trimEnd: this.trimEnd,
        manualTrim: Boolean(cachedMeta?.manualTrim),
      });

      this.engine.emit('deckAnalyzed', { deckId: this.id, bpm: this.bpm, peaks: this.peaks });
    } catch (err) {
      console.warn(`[Deck ${this.id}] Waveform/BPM/Silence analysis skipped:`, err.message);
    }
  }

  async play() {
    if (!this.track) return;
    this.engine.ensureAudioContext();
    if (this.engine.ctx.state === 'suspended') {
      await this.engine.ctx.resume();
    }
    try {
      await this.audio.play();
      this.engine.checkNowPlayingSync();
      this.engine.emit('deckState', { deckId: this.id });
    } catch (e) {
      console.warn(`[Deck ${this.id}] Play error:`, e);
    }
  }

  pause() {
    this.audio.pause();
    this.engine.emit('deckState', { deckId: this.id });
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  cue() {
    if (!this.track) return;
    if (this.isPlaying) {
      this.audio.pause();
      this.audio.currentTime = this.cuePoint;
    } else {
      this.cuePoint = this.audio.currentTime || 0;
    }
    this.engine.emit('deckState', { deckId: this.id });
  }

  seek(seconds) {
    if (!this.duration) return;
    this.audio.currentTime = Math.max(0, Math.min(this.duration, seconds));
  }

  nudge(deltaSeconds) {
    this.seek(this.currentTime + deltaSeconds);
  }

  setPitch(percent) {
    this.pitchPercent = Math.max(-12, Math.min(12, percent));
    this.audio.playbackRate = Math.max(0.5, 1 + this.pitchPercent / 100);
    this.engine.emit('deckState', { deckId: this.id });
  }

  setEq(band, dbValue) {
    if (!this.connected) return;
    const clamped = Math.max(-24, Math.min(12, dbValue));
    const now = this.engine.ctx.currentTime;
    if (band === 'low') this.eqLow.gain.setTargetAtTime(clamped, now, 0.02);
    if (band === 'mid') this.eqMid.gain.setTargetAtTime(clamped, now, 0.02);
    if (band === 'high') this.eqHigh.gain.setTargetAtTime(clamped, now, 0.02);
  }

  setFilter(val) {
    this.filterVal = Math.max(-1, Math.min(1, val));
    if (!this.connected) return;
    const now = this.engine.ctx.currentTime;
    if (Math.abs(this.filterVal) < 0.05) {
      this.filter.type = 'allpass';
      this.filter.Q.setTargetAtTime(1, now, 0.02);
    } else if (this.filterVal < 0) {
      this.filter.type = 'lowpass';
      const freq = 200 * Math.pow(100, 1 + this.filterVal); // 200Hz..20kHz
      this.filter.frequency.setTargetAtTime(Math.max(180, Math.min(20000, freq)), now, 0.02);
      this.filter.Q.setTargetAtTime(2.5, now, 0.02);
    } else {
      this.filter.type = 'highpass';
      const freq = 40 * Math.pow(160, this.filterVal); // 40Hz..6400Hz
      this.filter.frequency.setTargetAtTime(Math.max(40, Math.min(8000, freq)), now, 0.02);
      this.filter.Q.setTargetAtTime(2.5, now, 0.02);
    }
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1.2, val));
    if (this.gainNode) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.engine.ctx.currentTime, 0.015);
    }
  }

  setPfl(active) {
    this.pflActive = Boolean(active);
    if (this.cueGain) {
      this.cueGain.gain.setTargetAtTime(this.pflActive ? 1.0 : 0.0, this.engine.ctx.currentTime, 0.02);
    }
    this.engine.emit('deckState', { deckId: this.id });
  }

  triggerHotCue(idx) {
    if (!this.track) return;
    if (this.hotCues[idx] === null) {
      this.hotCues[idx] = this.currentTime;
    } else {
      this.seek(this.hotCues[idx]);
      if (!this.isPlaying) this.play();
    }
    this.engine.emit('deckState', { deckId: this.id });
  }

  clearHotCue(idx) {
    this.hotCues[idx] = null;
    this.engine.emit('deckState', { deckId: this.id });
  }

  toggleLoop(beats) {
    if (!this.track || !this.duration) return;
    if (this.loop.active && this.loop.beats === beats) {
      this.loop = { active: false, start: 0, end: 0, beats: 0 };
    } else {
      const beatSec = 60 / Math.max(60, this.effectiveBpm);
      const start = this.currentTime;
      const end = Math.min(this.duration, start + beatSec * beats);
      this.loop = { active: true, start, end, beats };
    }
    this.engine.emit('deckState', { deckId: this.id });
  }

  setTrimPoints(trimStart, trimEnd, persist = false) {
    if (!this.track || !this.duration) return;
    const minGap = Math.min(3, this.duration * 0.2);
    const s = Math.max(0, Math.min(this.duration - minGap, Number(trimStart) || 0));
    const e = Math.max(s + minGap, Math.min(this.duration, Number(trimEnd) || this.duration));
    this.trimStart = s < 0.25 ? 0 : Number(s.toFixed(2));
    this.trimEnd = e > this.duration - 0.25 ? this.duration : Number(e.toFixed(2));
    this.cuePoint = this.trimStart;
    if (persist) {
      this.engine.setCachedTrackMeta(this.track.fileName, {
        bpm: this.bpm,
        trimStart: this.trimStart,
        trimEnd: this.trimEnd,
        manualTrim: true,
      });
    }
  }

  getVuLevel() {
    if (!this.analyser || !this.vuData || !this.isPlaying) return 0;
    this.analyser.getByteFrequencyData(this.vuData);
    let sum = 0;
    for (let i = 0; i < this.vuData.length; i++) sum += this.vuData[i];
    return Math.min(100, (sum / this.vuData.length / 160) * 100);
  }
}

// Detect leading & trailing silence in an AudioBuffer (50ms RMS windows)
// Returns { trimStart, trimEnd } in seconds so Auto-DJ never leaves dead air!
function detectSilenceBounds(audioBuffer) {
  try {
    const sr = audioBuffer.sampleRate;
    const dur = audioBuffer.duration;
    const ch = audioBuffer.getChannelData(0);
    const winSize = Math.max(1, Math.floor(sr * 0.05)); // 50ms
    const totalWins = Math.floor(ch.length / winSize);
    if (totalWins < 40) return { trimStart: 0, trimEnd: dur };

    const calcRms = (winIdx) => {
      const base = winIdx * winSize;
      let sum = 0;
      const step = 4;
      const count = Math.max(1, Math.floor(winSize / step));
      for (let j = 0; j < winSize; j += step) {
        const s = ch[base + j] || 0;
        sum += s * s;
      }
      return Math.sqrt(sum / count);
    };

    // Leading silence: find first window above -36dB (~0.015), max skip 25s
    const maxStartWin = Math.min(totalWins - 10, Math.floor(25 / 0.05));
    let startWin = 0;
    for (let w = 0; w < maxStartWin; w++) {
      if (calcRms(w) > 0.015) {
        startWin = w;
        break;
      }
    }
    const trimStart = Math.max(0, startWin * 0.05 - 0.12);

    // Trailing silence: scan backwards from end, find last window above -30dB (~0.03), max trim 35s
    const minEndWin = Math.max(startWin + 20, totalWins - Math.floor(35 / 0.05));
    let endWin = totalWins - 1;
    for (let w = totalWins - 1; w >= minEndWin; w--) {
      if (calcRms(w) > 0.03) {
        endWin = w;
        break;
      }
    }
    const trimEnd = Math.min(dur, (endWin + 1) * 0.05 + 0.25);

    return {
      trimStart: trimStart > 0.25 ? Number(trimStart.toFixed(2)) : 0,
      trimEnd: trimEnd < dur - 0.4 ? Number(trimEnd.toFixed(2)) : dur,
    };
  } catch {
    return { trimStart: 0, trimEnd: audioBuffer.duration || 0 };
  }
}

// Lightweight autocorrelation BPM detector (returns integer BPM in 72–160 range)
function estimateBpm(audioBuffer) {
  try {
    const sr = audioBuffer.sampleRate;
    const ch = audioBuffer.getChannelData(0);
    const segLen = Math.min(ch.length, sr * 25);
    const startOffset = Math.max(0, Math.floor((ch.length - segLen) / 2));

    // Downsample energy envelope to ~100 Hz
    const hop = Math.floor(sr / 100);
    const envLen = Math.floor(segLen / hop);
    if (envLen < 400) return 120;

    const env = new Float32Array(envLen);
    for (let i = 0; i < envLen; i++) {
      let sum = 0;
      const base = startOffset + i * hop;
      for (let j = 0; j < hop; j += 4) {
        const s = ch[base + j] || 0;
        sum += s * s;
      }
      env[i] = Math.sqrt(sum / (hop / 4));
    }

    // Half-wave rectified onset strength
    const onset = new Float32Array(envLen);
    for (let i = 1; i < envLen; i++) {
      onset[i] = Math.max(0, env[i] - env[i - 1]);
    }

    // Autocorrelate lags corresponding to 75..158 BPM
    const envRate = sr / hop;
    const minLag = Math.floor((60 / 158) * envRate);
    const maxLag = Math.ceil((60 / 75) * envRate);
    let bestLag = Math.round((60 / 120) * envRate);
    let bestScore = -1;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let score = 0;
      for (let i = 0; i < envLen - lag; i++) {
        score += onset[i] * onset[i + lag];
      }
      if (score > bestScore) {
        bestScore = score;
        bestLag = lag;
      }
    }

    let bpm = Math.round((60 * envRate) / bestLag);
    while (bpm < 78) bpm *= 2;
    while (bpm > 158) bpm = Math.round(bpm / 2);
    return bpm || 120;
  } catch {
    return 120;
  }
}

class RoninDJEngine {
  constructor() {
    this.ctx = null;
    this.musicBus = null;
    this.masterGain = null;
    this.masterCompressor = null;
    this.masterAnalyser = null;
    this.masterVuData = null;
    this.broadcastDest = null;

    // Cue (Headphones) bus
    this.cueBus = null;
    this.cueDest = null;
    this.cueAudioEl = null;

    // Microphone
    this.micStream = null;
    this.micSource = null;
    this.micGain = null;
    this.micAnalyser = null;
    this.micVuData = null;
    this.micActive = false;
    this.micDeviceId = '';
    this.talkoverActive = false;
    this.micVolume = 1.0;

    // System PC / Discord Loopback Audio (captured via WASAPI loopback, routed ONLY to broadcastDest = zero echo)
    this.directBroadcastGain = null;
    this.pcAudioStream = null;
    this.pcAudioSource = null;
    this.pcAudioGain = null;
    this.pcAudioActive = false;
    this.pcAudioVolume = 1.0;

    // Decks
    this.deckA = new RoninDeck('A', this);
    this.deckB = new RoninDeck('B', this);
    this.crossfader = 0; // -1 (Full A) .. 0 (Center) .. +1 (Full B)
    this.masterVolume = 0.95;

    // Broadcast WebSocket
    this.isBroadcasting = false;
    this.ws = null;
    this.mediaRecorder = null;
    this.lastSyncedTrackKey = '';

    // Auto-DJ (persistent playlist with non-destructive pointer)
    this.autoDjEnabled = false;
    this.autoDjQueue = [];
    this.autoDjCursor = -1; // Index of currently playing/last played item in queue
    this.autoDjCrossfadeSec = 8;
    this.autoDjTransitioning = false;

    // Live Anti-Dead-Air Failsafe + Smart DJ Suggestions
    this.neverSilenceLive = true; // Auto-picks & mixes next suggested track when live if nothing queued
    this.libraryTracks = [];
    this.recentHistory = []; // Recently played filePaths (last 20) to avoid repeats

    // MIDI
    this.midiAccess = null;
    this.midiDevices = [];
    this.midiLearnAction = null;
    this.midiMap = this.loadMidiMap();
    this.bpmCache = this.loadBpmCache();
    this.fxBufferCache = new Map(); // url -> AudioBuffer for 0ms custom FX pads
    this.activeFxSources = new Map(); // slotIdx -> AudioBufferSourceNode

    this.listeners = new Map();
    this.startLoopMonitor();
  }

  loadBpmCache() {
    try {
      return JSON.parse(localStorage.getItem('ronindj_track_meta_v2') || '{}');
    } catch {
      return {};
    }
  }

  getCachedTrackMeta(key) {
    return key ? this.bpmCache[key] || null : null;
  }

  setCachedTrackMeta(key, meta) {
    if (!key || !meta) return;
    this.bpmCache[key] = meta;
    try {
      localStorage.setItem('ronindj_track_meta_v2', JSON.stringify(this.bpmCache));
    } catch {}
  }

  // Persistent Auto-DJ Playlist Helpers
  saveQueue() {
    try {
      const compact = this.autoDjQueue.map((t) => t.filePath);
      localStorage.setItem('ronindj_autodj_playlist_v1', JSON.stringify(compact));
    } catch {}
  }

  restoreQueue(allTracks) {
    try {
      const saved = JSON.parse(localStorage.getItem('ronindj_autodj_playlist_v1') || '[]');
      if (!Array.isArray(saved) || !saved.length) return;
      const byPath = new Map(allTracks.map((t) => [t.filePath, t]));
      const restored = saved.map((p) => byPath.get(p)).filter(Boolean);
      if (restored.length) {
        this.autoDjQueue = restored;
        this.autoDjCursor = -1;
        this.emit('queueChanged', this.autoDjQueue);
      }
    } catch {}
  }

  shuffleQueue() {
    for (let i = this.autoDjQueue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.autoDjQueue[i], this.autoDjQueue[j]] = [this.autoDjQueue[j], this.autoDjQueue[i]];
    }
    this.autoDjCursor = -1;
    this.saveQueue();
    this.emit('queueChanged', this.autoDjQueue);
  }

  addManyToQueue(tracks, shuffle = false) {
    const copy = [...tracks];
    if (shuffle) {
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
    }
    this.autoDjQueue.push(...copy);
    this.saveQueue();
    this.emit('queueChanged', this.autoDjQueue);
  }

  clearQueue() {
    this.autoDjQueue = [];
    this.autoDjCursor = -1;
    this.saveQueue();
    this.emit('queueChanged', this.autoDjQueue);
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event).delete(fn);
  }

  emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return;
    set.forEach((fn) => {
      try {
        fn(payload);
      } catch (e) {
        console.error('Event error:', e);
      }
    });
  }

  ensureAudioContext() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: 'interactive' });

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = 1.0;

    this.masterCompressor = this.ctx.createDynamicsCompressor();
    this.masterCompressor.threshold.value = -4;
    this.masterCompressor.knee.value = 12;
    this.masterCompressor.ratio.value = 6;
    this.masterCompressor.attack.value = 0.005;
    this.masterCompressor.release.value = 0.12;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.masterVolume;

    this.masterAnalyser = this.ctx.createAnalyser();
    this.masterAnalyser.fftSize = 256;
    this.masterVuData = new Uint8Array(this.masterAnalyser.frequencyBinCount);

    this.broadcastDest = this.ctx.createMediaStreamDestination();

    // Cue (Headphones) bus
    this.cueBus = this.ctx.createGain();
    this.cueBus.gain.value = 1.0;
    this.cueDest = this.ctx.createMediaStreamDestination();
    this.cueBus.connect(this.cueDest);

    this.cueAudioEl = new Audio();
    this.cueAudioEl.srcObject = this.cueDest.stream;
    this.cueAudioEl.play().catch(() => {});

    // Wire Master graph
    this.musicBus.connect(this.masterCompressor);
    this.masterCompressor.connect(this.masterGain);
    this.masterGain.connect(this.masterAnalyser);
    this.masterAnalyser.connect(this.ctx.destination);

    // Direct broadcast feed (auto-muted smoothly while PC/Discord Loopback is ON to prevent double-audio echo)
    this.directBroadcastGain = this.ctx.createGain();
    this.directBroadcastGain.gain.value = 1.0;
    this.masterGain.connect(this.directBroadcastGain);
    this.directBroadcastGain.connect(this.broadcastDest);

    // Connect Decks
    this.deckA.connect(this.ctx, this.musicBus, this.cueBus);
    this.deckB.connect(this.ctx, this.musicBus, this.cueBus);
    this.setCrossfader(this.crossfader);
  }

  async setCueOutputDevice(deviceId) {
    this.ensureAudioContext();
    if (this.cueAudioEl && typeof this.cueAudioEl.setSinkId === 'function') {
      try {
        await this.cueAudioEl.setSinkId(deviceId || '');
        return true;
      } catch (e) {
        console.warn('setSinkId failed:', e);
      }
    }
    return false;
  }

  getDeck(id) {
    return id === 'A' ? this.deckA : this.deckB;
  }

  setCrossfader(val) {
    this.crossfader = Math.max(-1, Math.min(1, val));
    if (this.ctx && this.deckA.xfadeGain && this.deckB.xfadeGain) {
      // Equal-power crossfade curve (0..1)
      const norm = (this.crossfader + 1) / 2;
      const gainA = Math.cos(norm * 0.5 * Math.PI);
      const gainB = Math.cos((1 - norm) * 0.5 * Math.PI);
      const now = this.ctx.currentTime;
      this.deckA.xfadeGain.gain.setTargetAtTime(gainA, now, 0.015);
      this.deckB.xfadeGain.gain.setTargetAtTime(gainB, now, 0.015);
    }
    this.checkNowPlayingSync();
    this.emit('crossfader', this.crossfader);
  }

  setMasterVolume(val) {
    this.masterVolume = Math.max(0, Math.min(1.3, val));
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  syncDeck(targetId) {
    const target = this.getDeck(targetId);
    const other = this.getDeck(targetId === 'A' ? 'B' : 'A');
    if (!target.track || !other.track || !target.bpm) return;
    const ratio = other.effectiveBpm / target.bpm;
    const neededPercent = (ratio - 1) * 100;
    target.setPitch(neededPercent);
  }

  // Microphone + Auto-Ducking (Talkover)
  async openMicStream(deviceId) {
    this.ensureAudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    // Cleanly close any previous mic stream when switching devices
    if (this.micStream) {
      try {
        this.micStream.getTracks().forEach((t) => t.stop());
      } catch {}
      this.micStream = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {}
      this.micSource = null;
    }

    const baseAudioConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
    };

    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId
          ? { ...baseAudioConstraints, deviceId: { exact: deviceId } }
          : baseAudioConstraints,
      });
    } catch {
      // Fallback if exact deviceId is unavailable
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId
          ? { ...baseAudioConstraints, deviceId: { ideal: deviceId } }
          : baseAudioConstraints,
      });
    }

    this.micDeviceId = deviceId || '';
    this.micSource = this.ctx.createMediaStreamSource(this.micStream);

    if (!this.micGain) {
      this.micGain = this.ctx.createGain();
      this.micGain.gain.value = 0;

      // Broadcast vocal compressor/limiter (allows up to 400% preamp boost for quiet mics without clipping!)
      this.micCompressor = this.ctx.createDynamicsCompressor();
      this.micCompressor.threshold.value = -10;
      this.micCompressor.knee.value = 12;
      this.micCompressor.ratio.value = 8;
      this.micCompressor.attack.value = 0.003;
      this.micCompressor.release.value = 0.12;

      this.micAnalyser = this.ctx.createAnalyser();
      this.micAnalyser.fftSize = 256;
      this.micVuData = new Uint8Array(this.micAnalyser.frequencyBinCount);

      this.micGain.connect(this.micCompressor);
      this.micCompressor.connect(this.micAnalyser);
      // Send mic directly to Master Compressor (bypasses musicBus so ducking doesn't lower voice!)
      this.micAnalyser.connect(this.masterCompressor);
    }

    this.micSource.connect(this.micGain);
  }

  async setMicDevice(deviceId) {
    this.micDeviceId = deviceId || '';
    if (this.micActive) {
      try {
        await this.openMicStream(this.micDeviceId);
        this.micGain.gain.setTargetAtTime(this.micVolume, this.ctx.currentTime, 0.03);
      } catch (err) {
        console.error('Switch mic error:', err);
        this.emit('toast', 'No se pudo cambiar a ese micrófono.');
        return false;
      }
    }
    return true;
  }

  async toggleMic(deviceId) {
    this.ensureAudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    if (this.micActive) {
      this.micActive = false;
      if (this.micGain) this.micGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
      this.setTalkover(false);
      this.emit('micState', { active: false, talkover: false });
      return;
    }

    const targetId = deviceId !== undefined ? deviceId : this.micDeviceId;
    try {
      if (!this.micStream || targetId !== this.micDeviceId) {
        await this.openMicStream(targetId);
      }

      this.micActive = true;
      this.micGain.gain.setTargetAtTime(this.micVolume, this.ctx.currentTime, 0.03);
      this.emit('micState', { active: true, talkover: this.talkoverActive });
    } catch (err) {
      console.error('Mic error:', err);
      this.emit('toast', 'No se pudo acceder al micrófono. Revisa permisos en Windows.');
    }
  }

  setMicVolume(val) {
    this.micVolume = Math.max(0, Math.min(4.0, val));
    if (this.micActive && this.micGain) {
      this.micGain.gain.setTargetAtTime(this.micVolume, this.ctx.currentTime, 0.02);
    }
  }

  // System PC / Discord Audio Loopback (lets Discord voice channel guests be heard live on air with ZERO echo)
  async togglePcAudio() {
    this.ensureAudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    if (this.pcAudioActive) {
      this.stopPcAudio();
      this.emit('toast', '🖥️ Audio PC / Discord desconectado del aire');
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      // Immediately stop dummy video track so capture uses 0% GPU
      stream.getVideoTracks().forEach((t) => t.stop());

      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.length) {
        this.emit('toast', '⚠️ No se detectó audio del sistema (disponible en Windows).');
        return false;
      }

      this.pcAudioStream = new MediaStream(audioTracks);
      this.pcAudioSource = this.ctx.createMediaStreamSource(this.pcAudioStream);

      if (!this.pcAudioGain) {
        this.pcAudioGain = this.ctx.createGain();
        // Routed ONLY to broadcastDest (NEVER to ctx.destination) -> zero feedback loop!
        this.pcAudioGain.connect(this.broadcastDest);
      }

      this.pcAudioSource.connect(this.pcAudioGain);
      const now = this.ctx.currentTime;
      this.pcAudioGain.gain.setTargetAtTime(this.pcAudioVolume, now, 0.04);

      // Pause duplicate direct feed so DJ NEXO music + Discord are captured cleanly ONCE via system loopback
      if (this.directBroadcastGain) {
        this.directBroadcastGain.gain.setTargetAtTime(0, now, 0.04);
      }

      this.pcAudioActive = true;
      audioTracks[0].addEventListener('ended', () => {
        if (this.pcAudioActive) this.stopPcAudio();
      });

      this.emit('pcAudioState', { active: true });
      this.emit('toast', '🖥️ Audio PC / Discord AL AIRE (sin eco) — ya se escucha Discord en la radio');
      return true;
    } catch (err) {
      console.error('PC Audio capture error:', err);
      this.emit('toast', 'No se pudo capturar el audio del PC.');
      return false;
    }
  }

  stopPcAudio() {
    this.pcAudioActive = false;
    const now = this.ctx ? this.ctx.currentTime : 0;
    if (this.pcAudioGain && this.ctx) {
      this.pcAudioGain.gain.setTargetAtTime(0, now, 0.03);
    }
    if (this.directBroadcastGain && this.ctx) {
      this.directBroadcastGain.gain.setTargetAtTime(1.0, now, 0.04);
    }
    if (this.pcAudioSource) {
      try {
        this.pcAudioSource.disconnect();
      } catch {}
      this.pcAudioSource = null;
    }
    if (this.pcAudioStream) {
      try {
        this.pcAudioStream.getTracks().forEach((t) => t.stop());
      } catch {}
      this.pcAudioStream = null;
    }
    this.emit('pcAudioState', { active: false });
  }

  setPcAudioVolume(val) {
    this.pcAudioVolume = Math.max(0, Math.min(1.5, val));
    if (this.pcAudioGain && this.pcAudioActive && this.ctx) {
      this.pcAudioGain.gain.setTargetAtTime(this.pcAudioVolume, this.ctx.currentTime, 0.02);
    }
  }

  // Listener Voice Notes Playback: mode = 'cue' (private headphones) | 'onair' (live broadcast + auto-ducking!)
  stopVoiceNote() {
    if (this._activeVoiceAudio) {
      try {
        this._activeVoiceAudio.pause();
        this._activeVoiceAudio.src = '';
      } catch {}
      this._activeVoiceAudio = null;
    }
    if (this._activeVoiceSource) {
      try {
        this._activeVoiceSource.disconnect();
      } catch {}
      this._activeVoiceSource = null;
    }
    if (this._voiceDuckingActive && this.musicBus && this.ctx && !this.talkoverActive) {
      this._voiceDuckingActive = false;
      this.musicBus.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.14);
    }
  }

  async playVoiceNote(audioDataUrl, mode = 'cue') {
    if (!audioDataUrl) return false;
    this.ensureAudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    this.stopVoiceNote();

    try {
      const audio = new Audio(audioDataUrl);
      audio.crossOrigin = 'anonymous';
      const source = this.ctx.createMediaElementSource(audio);
      const gain = this.ctx.createGain();
      gain.gain.value = mode === 'onair' ? 1.35 : 1.0;

      source.connect(gain);
      if (mode === 'onair') {
        // Duck music smoothly like Talkover while listener's voice note plays ON AIR
        this._voiceDuckingActive = true;
        if (this.musicBus) {
          this.musicBus.gain.setTargetAtTime(0.22, this.ctx.currentTime, 0.08);
        }
        gain.connect(this.masterCompressor);
      } else {
        // Private Cue preview (headphones only — NEVER goes to broadcastDest!)
        gain.connect(this.cueBus);
      }

      this._activeVoiceAudio = audio;
      this._activeVoiceSource = source;

      const finish = () => {
        if (this._activeVoiceAudio === audio) {
          this.stopVoiceNote();
        }
      };
      audio.addEventListener('ended', finish);
      audio.addEventListener('error', finish);

      await audio.play();
      return true;
    } catch (err) {
      console.error('Voice note playback error:', err);
      this.stopVoiceNote();
      this.emit('toast', 'No se pudo reproducir esa nota de voz');
      return false;
    }
  }

  async setTalkover(active, deviceId) {
    this.ensureAudioContext();
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch {}
    }

    const next = Boolean(active);
    if (next) {
      // Automatically turn ON microphone if it wasn't already active
      if (!this.micActive) {
        this._micAutoOpenedByTalkover = true;
        await this.toggleMic(deviceId !== undefined ? deviceId : this.micDeviceId);
        if (!this.micActive) return; // mic permission failed
      }
      this.talkoverActive = true;
      if (this.musicBus && this.ctx) {
        this.musicBus.gain.setTargetAtTime(0.28, this.ctx.currentTime, 0.08);
      }
    } else {
      this.talkoverActive = false;
      if (this.musicBus && this.ctx) {
        this.musicBus.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.18);
      }
      // If Talkover auto-opened the mic, neatly close it again when Talkover ends
      if (this._micAutoOpenedByTalkover && this.micActive) {
        this._micAutoOpenedByTalkover = false;
        this.micActive = false;
        if (this.micGain && this.ctx) {
          this.micGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
        }
      }
    }
    this.emit('micState', { active: this.micActive, talkover: this.talkoverActive });
  }

  // Custom audio file FX pad playback (0ms cached AudioBuffer -> Master + Live Broadcast)
  async playCustomFx(slotIdx, url, volume = 1.0) {
    this.ensureAudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    // Retrigger cleanly if same pad is already playing
    const prev = this.activeFxSources.get(slotIdx);
    if (prev) {
      try { prev.stop(); } catch {}
      this.activeFxSources.delete(slotIdx);
    }

    try {
      let buffer = this.fxBufferCache.get(url);
      if (!buffer) {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Archivo no encontrado');
        const arr = await res.arrayBuffer();
        buffer = await this.ctx.decodeAudioData(arr);
        this.fxBufferCache.set(url, buffer);
      }

      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const gain = this.ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1.8, volume));
      src.connect(gain);
      gain.connect(this.masterCompressor);
      src.onended = () => {
        if (this.activeFxSources.get(slotIdx) === src) {
          this.activeFxSources.delete(slotIdx);
        }
      };
      this.activeFxSources.set(slotIdx, src);
      src.start(0);
    } catch (err) {
      console.warn('[FX] Custom audio error:', err);
      this.emit('toast', 'No se pudo reproducir el archivo de efecto. Verifica que siga en su carpeta.');
    }
  }

  stopAllCustomFx() {
    for (const src of this.activeFxSources.values()) {
      try { src.stop(); } catch {}
    }
    this.activeFxSources.clear();
  }

  // Synthesized DJ Soundboard FX (sent straight to Master + Live Broadcast)
  playFx(id) {
    this.ensureAudioContext();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const out = this.masterCompressor;

    const gain = ctx.createGain();
    gain.connect(out);

    if (id === 'airhorn') {
      const freqs = [440, 554.37, 659.25, 880];
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.32, now + 0.02);
      gain.gain.setValueAtTime(0.32, now + 0.55);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      freqs.forEach((f) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f * 0.96, now);
        osc.frequency.linearRampToValueAtTime(f, now + 0.05);
        osc.connect(gain);
        osc.start(now);
        osc.stop(now + 0.92);
      });
    } else if (id === 'boom') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.55);
      gain.gain.setValueAtTime(0.85, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.68);
    } else if (id === 'riser') {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(1400, now + 1.1);
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(400, now);
      flt.frequency.exponentialRampToValueAtTime(3200, now + 1.1);
      gain.gain.setValueAtTime(0.02, now);
      gain.gain.linearRampToValueAtTime(0.35, now + 0.95);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
      osc.connect(flt);
      flt.connect(gain);
      osc.start(now);
      osc.stop(now + 1.18);
    } else if (id === 'chime') {
      [880, 1318.5, 1760].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now + idx * 0.08);
        g.gain.linearRampToValueAtTime(0.28, now + idx * 0.08 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.7);
        osc.frequency.value = f;
        osc.connect(g);
        g.connect(out);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.72);
      });
    } else if (id === 'jingle') {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        const g = ctx.createGain();
        const t = now + idx * 0.1;
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.3, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
        osc.frequency.value = f;
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.48);
      });
    } else if (id === 'applause') {
      const bufSize = ctx.sampleRate * 1.4;
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * 0.5;
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400;
      bp.Q.value = 0.8;
      gain.gain.setValueAtTime(0.01, now);
      gain.gain.linearRampToValueAtTime(0.45, now + 0.15);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
      noise.connect(bp);
      bp.connect(gain);
      noise.start(now);
    }
  }

  // Live Broadcast to local or remote Radio Nexo antenna (ws://127.0.0.1:8000 or wss://antena.radionexo.co)
  async startBroadcast() {
    this.ensureAudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.isBroadcasting) return;

    let wsInfo = await window.roninAPI.getBroadcastWsUrl();
    if (!wsInfo.ok) {
      this.emit('toast', 'Buscando / encendiendo antena de Radio Nexo...');
      const startRes = await window.roninAPI.startBridge();
      if (startRes.ok) {
        await new Promise((r) => setTimeout(r, 2500));
        wsInfo = await window.roninAPI.getBroadcastWsUrl();
      }
    }

    if (!wsInfo.ok || !wsInfo.wsUrl) {
      this.emit('toast', wsInfo.error || 'La antena de Radio Nexo está apagada.');
      return false;
    }

    return new Promise((resolve) => {
      const ws = new WebSocket(wsInfo.wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm';
        this.mediaRecorder = new MediaRecorder(this.broadcastDest.stream, {
          mimeType,
          audioBitsPerSecond: 128000,
        });
        this.mediaRecorder.ondataavailable = (evt) => {
          if (evt.data && evt.data.size > 0 && ws.readyState === WebSocket.OPEN) {
            ws.send(evt.data);
          }
        };
        this.mediaRecorder.start(250);
        this.isBroadcasting = true;
        this.lastSyncedTrackKey = '';
        this.checkNowPlayingSync();
        this.emit('broadcastState', { active: true });
        this.emit(
          'toast',
          wsInfo.mode === 'remote'
            ? '📡 ¡AL AIRE conectado a antena.radionexo.co!'
            : '📡 ¡AL AIRE conectado a antena local!'
        );
        resolve(true);
      };

      ws.onerror = () => {
        this.stopBroadcast();
        this.emit('toast', 'No se pudo conectar con la antena de Radio Nexo.');
        resolve(false);
      };

      ws.onclose = () => {
        if (this.isBroadcasting) {
          this.stopBroadcast();
        }
      };
    });
  }

  stopBroadcast() {
    this.isBroadcasting = false;
    try {
      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.stop();
      }
    } catch {}
    this.mediaRecorder = null;
    try {
      if (this.ws && this.ws.readyState <= WebSocket.OPEN) this.ws.close();
    } catch {}
    this.ws = null;
    this.emit('broadcastState', { active: false });
  }

  // Automatically sync whichever deck is currently audible on air to Radio Nexo + Radio Exodus
  checkNowPlayingSync() {
    if (!this.isBroadcasting) return;
    let activeDeck = null;
    if (this.deckA.isPlaying && !this.deckB.isPlaying) activeDeck = this.deckA;
    else if (this.deckB.isPlaying && !this.deckA.isPlaying) activeDeck = this.deckB;
    else if (this.deckA.isPlaying && this.deckB.isPlaying) {
      activeDeck = this.crossfader <= 0 ? this.deckA : this.deckB;
    }

    if (!activeDeck || !activeDeck.track) return;
    const key = `${activeDeck.track.artist}::${activeDeck.track.title}`;
    if (key === this.lastSyncedTrackKey) return;
    this.lastSyncedTrackKey = key;

    window.roninAPI.updateNowPlaying(activeDeck.track.title, activeDeck.track.artist);
    this.recordPlayedTrack(activeDeck.track);
    this.emit('nowPlayingSynced', activeDeck.track);
  }

  setLibraryTracks(tracks) {
    this.libraryTracks = Array.isArray(tracks) ? tracks : [];
    this.emit('suggestionsUpdated', this.getSmartSuggestions(4));
  }

  recordPlayedTrack(track) {
    if (!track || !track.filePath) return;
    this.recentHistory = [
      track.filePath,
      ...this.recentHistory.filter((p) => p !== track.filePath),
    ].slice(0, 25);
    this.emit('suggestionsUpdated', this.getSmartSuggestions(4));
  }

  getActivePlayingDeck() {
    const aPlaying = this.deckA.isPlaying;
    const bPlaying = this.deckB.isPlaying;
    if (aPlaying && !bPlaying) return this.deckA;
    if (bPlaying && !aPlaying) return this.deckB;
    if (aPlaying && bPlaying) return this.crossfader <= 0 ? this.deckA : this.deckB;
    return this.deckA.track ? this.deckA : this.deckB.track ? this.deckB : null;
  }

  // Smart DJ Next-Track Suggestions: matches genre + closest cached BPM + avoids recent repeats
  getSmartSuggestions(limit = 4) {
    if (!this.libraryTracks.length) return [];
    const activeDeck = this.getActivePlayingDeck();
    const curTrack = activeDeck?.track || null;
    const curGenre = curTrack?.genre || '';
    const curBpm = activeDeck?.effectiveBpm || 120;

    const recentSet = new Set(this.recentHistory);
    if (this.deckA.track) recentSet.add(this.deckA.track.filePath);
    if (this.deckB.track) recentSet.add(this.deckB.track.filePath);

    // Filter out duplicates/podcasts/recently played
    let pool = this.libraryTracks.filter(
      (t) =>
        !recentSet.has(t.filePath) &&
        !t.genre.startsWith('_') &&
        t.genre !== 'Podcast_y_Otros'
    );
    if (!pool.length) {
      pool = this.libraryTracks.filter((t) => !curTrack || t.filePath !== curTrack.filePath);
    }

    const scored = pool.map((t) => {
      let score = Math.random() * 8; // light freshness variety
      if (curGenre && t.genre === curGenre) score += 50;
      const meta = this.getCachedTrackMeta(t.fileName);
      if (meta && meta.bpm) {
        const diff = Math.abs(meta.bpm - curBpm);
        score += Math.max(0, 25 - diff);
      }
      return { track: t, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => x.track);
  }

  // Auto-DJ Queue & Smooth Crossfade Automation (non-destructive persistent playlist!)
  peekNextQueueTrack() {
    if (!this.autoDjQueue.length) return null;
    const nextIdx = (this.autoDjCursor + 1) % this.autoDjQueue.length;
    return this.autoDjQueue[nextIdx] || null;
  }

  preloadNextIntoIdleDeck() {
    if (!this.autoDjEnabled || this.autoDjTransitioning || !this.autoDjQueue.length) return;
    const nextTrack = this.peekNextQueueTrack();
    if (!nextTrack) return;

    let idleDeck = null;
    if (this.deckA.isPlaying && !this.deckB.isPlaying) idleDeck = this.deckB;
    else if (this.deckB.isPlaying && !this.deckA.isPlaying) idleDeck = this.deckA;
    if (!idleDeck) return;

    // Avoid reloading if the exact next track is already mounted on the idle deck
    if (idleDeck.track && idleDeck.track.filePath === nextTrack.filePath) return;
    idleDeck.loadTrack(nextTrack);
  }

  addToQueue(track) {
    this.autoDjQueue.push(track);
    this.saveQueue();
    this.emit('queueChanged', this.autoDjQueue);
    this.preloadNextIntoIdleDeck();
  }

  insertInQueue(index, track) {
    this.autoDjQueue.splice(index, 0, track);
    if (this.autoDjCursor >= index) this.autoDjCursor++;
    this.saveQueue();
    this.emit('queueChanged', this.autoDjQueue);
    this.preloadNextIntoIdleDeck();
  }

  removeFromQueue(index) {
    this.autoDjQueue.splice(index, 1);
    if (this.autoDjCursor === index) this.autoDjCursor = Math.min(this.autoDjCursor, this.autoDjQueue.length - 1);
    else if (this.autoDjCursor > index) this.autoDjCursor--;
    this.saveQueue();
    this.emit('queueChanged', this.autoDjQueue);
    this.preloadNextIntoIdleDeck();
  }

  moveQueueItem(fromIdx, toIdx) {
    if (
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= this.autoDjQueue.length ||
      toIdx >= this.autoDjQueue.length
    ) {
      return;
    }
    const [item] = this.autoDjQueue.splice(fromIdx, 1);
    this.autoDjQueue.splice(toIdx, 0, item);
    if (this.autoDjCursor === fromIdx) {
      this.autoDjCursor = toIdx;
    } else if (fromIdx < this.autoDjCursor && toIdx >= this.autoDjCursor) {
      this.autoDjCursor--;
    } else if (fromIdx > this.autoDjCursor && toIdx <= this.autoDjCursor) {
      this.autoDjCursor++;
    }
    this.saveQueue();
    this.emit('queueChanged', this.autoDjQueue);
    this.preloadNextIntoIdleDeck();
  }

  getNextQueueTrack() {
    if (!this.autoDjQueue.length) return null;
    this.autoDjCursor = (this.autoDjCursor + 1) % this.autoDjQueue.length;
    const nextTrack = this.autoDjQueue[this.autoDjCursor];
    this.emit('queueChanged', this.autoDjQueue);
    return nextTrack;
  }

  setAutoDj(enabled) {
    this.autoDjEnabled = Boolean(enabled);
    this.emit('autoDjState', { enabled: this.autoDjEnabled });
    if (!this.autoDjEnabled || !this.autoDjQueue.length) return;

    if (!this.deckA.isPlaying && !this.deckB.isPlaying) {
      const next = this.getNextQueueTrack();
      if (next) {
        this.setCrossfader(-1);
        this.deckA.loadTrack(next).then(async () => {
          await this.deckA.play();
          // Immediately pre-load the following track onto Deck B!
          this.preloadNextIntoIdleDeck();
        });
      }
    } else {
      // One deck is already playing -> immediately mount the next song on the other deck!
      this.preloadNextIntoIdleDeck();
    }
  }

  handleDeckEnded(deckId) {
    this.emit('deckState', { deckId });
    if (this.autoDjTransitioning) return;
    const fromDeck = this.getDeck(deckId);
    const toDeck = this.getDeck(deckId === 'A' ? 'B' : 'A');
    if (toDeck.isPlaying) return;

    if (this.autoDjEnabled && this.autoDjQueue.length > 0) {
      this.triggerAutoMix(fromDeck, toDeck);
    } else if (this.isBroadcasting && this.neverSilenceLive) {
      // Live Anti-Dead-Air Failsafe: auto-mix a smart suggestion so the radio NEVER goes silent!
      const [suggested] = this.getSmartSuggestions(1);
      if (suggested) {
        this.emit('toast', `🛡️ Auto-respaldo en vivo: entrando "${suggested.title}"`);
        this.triggerAutoMixWithTrack(fromDeck, toDeck, suggested);
      }
    }
  }

  async triggerAutoMix(fromDeck, toDeck) {
    if (this.autoDjTransitioning || this.autoDjQueue.length === 0) return;
    const nextTrack = this.getNextQueueTrack();
    if (!nextTrack) return;
    return this.triggerAutoMixWithTrack(fromDeck, toDeck, nextTrack);
  }

  async triggerAutoMixWithTrack(fromDeck, toDeck, nextTrack) {
    if (this.autoDjTransitioning || !nextTrack) return;
    this.autoDjTransitioning = true;

    try {
      // Skip reload if the track was already pre-loaded onto toDeck!
      if (!toDeck.track || toDeck.track.filePath !== nextTrack.filePath) {
        await toDeck.loadTrack(nextTrack);
      }
      // Auto Cue-In: skip leading silence immediately before starting crossfade!
      if (toDeck.trimStart > 0.25) {
        const waitMeta = () =>
          new Promise((r) => {
            if (toDeck.duration > 0) return r();
            toDeck.audio.addEventListener('loadedmetadata', r, { once: true });
            setTimeout(r, 400);
          });
        await waitMeta();
        toDeck.seek(toDeck.trimStart);
      } else {
        toDeck.seek(0);
      }
      await toDeck.play();
      this.recordPlayedTrack(nextTrack);

      const startX = this.crossfader;
      const targetX = toDeck.id === 'A' ? -1 : 1;
      const durationMs = Math.max(1000, this.autoDjCrossfadeSec * 1000);
      const t0 = Date.now();

      // Use setInterval instead of requestAnimationFrame so crossfade NEVER freezes
      // when RoninDJ window is minimized or in the background!
      const fadeTimer = setInterval(() => {
        const p = Math.min(1, (Date.now() - t0) / durationMs);
        this.setCrossfader(startX + (targetX - startX) * p);
        if (p >= 1) {
          clearInterval(fadeTimer);
          fromDeck.pause();
          this.autoDjTransitioning = false;
          this.checkNowPlayingSync();
          // Immediately pre-load the next queued song onto the newly freed deck!
          this.preloadNextIntoIdleDeck();
        }
      }, 40);
    } catch (err) {
      console.error('[Auto-DJ] Transition error:', err);
      this.autoDjTransitioning = false;
    }
  }

  // Loop monitor + Auto-DJ + Live Anti-Dead-Air trigger (uses setInterval so it works even when minimized!)
  startLoopMonitor() {
    setInterval(() => {
      for (const deck of [this.deckA, this.deckB]) {
        if (deck.loop.active && deck.isPlaying && deck.currentTime >= deck.loop.end) {
          deck.seek(deck.loop.start);
        }
      }

      const shouldAutoAdvance =
        (this.autoDjEnabled && this.autoDjQueue.length > 0) ||
        (this.isBroadcasting && this.neverSilenceLive && this.libraryTracks.length > 0);

      // Check Auto-DJ / Anti-Dead-Air trigger using smart Cue-Out (skips trailing silence!)
      if (shouldAutoAdvance && !this.autoDjTransitioning) {
        const aPlaying = this.deckA.isPlaying;
        const bPlaying = this.deckB.isPlaying;

        // Pick the currently active audible deck
        let activeDeck = null;
        let idleDeck = null;
        if (aPlaying && !bPlaying) {
          activeDeck = this.deckA;
          idleDeck = this.deckB;
        } else if (bPlaying && !aPlaying) {
          activeDeck = this.deckB;
          idleDeck = this.deckA;
        } else if (aPlaying && bPlaying) {
          activeDeck = this.crossfader <= 0 ? this.deckA : this.deckB;
          idleDeck = activeDeck.id === 'A' ? this.deckB : this.deckA;
        }

        if (activeDeck && idleDeck && activeDeck.duration > 5) {
          const effectiveEnd =
            activeDeck.trimEnd > 5 && activeDeck.trimEnd <= activeDeck.duration
              ? activeDeck.trimEnd
              : activeDeck.duration;
          const rem = effectiveEnd - activeDeck.currentTime;
          if (rem <= this.autoDjCrossfadeSec) {
            if (this.autoDjEnabled && this.autoDjQueue.length > 0) {
              this.triggerAutoMix(activeDeck, idleDeck);
            } else if (this.isBroadcasting && this.neverSilenceLive) {
              // If DJ already mounted a song on the idle deck, play that one! Otherwise pick #1 smart suggestion!
              const nextTrack =
                idleDeck.track && idleDeck.track.filePath !== activeDeck.track?.filePath
                  ? idleDeck.track
                  : this.getSmartSuggestions(1)[0];
              if (nextTrack) {
                this.emit('toast', `🛡️ Nunca Silencio: mezclando "${nextTrack.title}"`);
                this.triggerAutoMixWithTrack(activeDeck, idleDeck, nextTrack);
              }
            }
          }
        }
      }
    }, 150);
  }

  getMasterVu() {
    if (!this.masterAnalyser || !this.masterVuData) return 0;
    this.masterAnalyser.getByteFrequencyData(this.masterVuData);
    let sum = 0;
    for (let i = 0; i < this.masterVuData.length; i++) sum += this.masterVuData[i];
    return Math.min(100, (sum / this.masterVuData.length / 155) * 100);
  }

  getMicVu() {
    if (!this.micAnalyser || !this.micVuData || !this.micActive) return 0;
    this.micAnalyser.getByteFrequencyData(this.micVuData);
    let sum = 0;
    for (let i = 0; i < this.micVuData.length; i++) sum += this.micVuData[i];
    return Math.min(100, (sum / this.micVuData.length / 140) * 100);
  }

  // Web MIDI API (Pioneer, Numark, Hercules, etc. + MIDI Learn)
  loadMidiMap() {
    try {
      return JSON.parse(localStorage.getItem('ronindj_midi_map_v1') || '{}');
    } catch {
      return {};
    }
  }

  saveMidiMap() {
    try {
      localStorage.setItem('ronindj_midi_map_v1', JSON.stringify(this.midiMap));
    } catch {}
  }

  async initMidi() {
    if (!navigator.requestMIDIAccess) return [];
    try {
      this.midiAccess = await navigator.requestMIDIAccess();
      const bindInputs = () => {
        const names = [];
        for (const input of this.midiAccess.inputs.values()) {
          names.push(input.name || 'Controlador MIDI');
          input.onmidimessage = (msg) => this.handleMidiMessage(msg);
        }
        this.midiDevices = names;
        this.emit('midiDevices', names);
      };
      bindInputs();
      this.midiAccess.onstatechange = bindInputs;
      return this.midiDevices;
    } catch {
      return [];
    }
  }

  handleMidiMessage(msg) {
    const [status, data1, data2] = msg.data;
    const type = status & 0xf0;
    const ch = status & 0x0f;
    const key = `${type}:${ch}:${data1}`;

    if (this.midiLearnAction) {
      this.midiMap[key] = this.midiLearnAction;
      this.saveMidiMap();
      const learned = this.midiLearnAction;
      this.midiLearnAction = null;
      this.emit('midiLearned', { action: learned, key });
      return;
    }

    const action = this.midiMap[key];
    if (!action) return;

    const norm = data2 / 127;
    if (type === 0x90 && data2 > 0) {
      // Note On buttons
      if (action === 'playA') this.deckA.togglePlay();
      else if (action === 'playB') this.deckB.togglePlay();
      else if (action === 'cueA') this.deckA.cue();
      else if (action === 'cueB') this.deckB.cue();
      else if (action === 'syncA') this.syncDeck('A');
      else if (action === 'syncB') this.syncDeck('B');
      else if (action === 'talkover') this.setTalkover(!this.talkoverActive);
    } else if (type === 0xb0) {
      // CC faders & knobs
      if (action === 'crossfader') this.setCrossfader(norm * 2 - 1);
      else if (action === 'volA') this.deckA.setVolume(norm * 1.2);
      else if (action === 'volB') this.deckB.setVolume(norm * 1.2);
      else if (action === 'pitchA') this.deckA.setPitch((norm * 2 - 1) * 12);
      else if (action === 'pitchB') this.deckB.setPitch((norm * 2 - 1) * 12);
      else if (action === 'filterA') this.deckA.setFilter(norm * 2 - 1);
      else if (action === 'filterB') this.deckB.setFilter(norm * 2 - 1);
    }
  }
}

window.roninEngine = new RoninDJEngine();
