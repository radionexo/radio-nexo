/**
 * RoninDJ UI Controller — Connects Decks, Waveforms, Library, Auto-DJ, MIDI & Radio Nexo Broadcast
 */
(async function initRoninDJ() {
  const engine = window.roninEngine;
  const api = window.roninAPI;

  let config = await api.getConfig();
  let currentMusicDir = localStorage.getItem('ronindj_music_dir') || config.defaultMusicDir;
  let allTracks = [];
  let folders = [];
  let selectedFolder = 'TODAS';
  let selectedPlaylistId = null;
  let customPlaylists = [];
  try {
    const savedPl = JSON.parse(localStorage.getItem('ronindj_playlists_v1') || '[]');
    if (Array.isArray(savedPl)) customPlaylists = savedPl;
  } catch {}
  let searchQuery = '';
  let selectedMicId = localStorage.getItem('ronindj_mic_id') || '';
  let selectedCueOutId = localStorage.getItem('ronindj_cue_out_id') || '';
  let currentDj = null;
  let lockHeartbeatTimer = null;

  try {
    const savedDj = localStorage.getItem('ronindj_dj_user');
    if (savedDj) currentDj = JSON.parse(savedDj);
  } catch {}

  const loginOverlay = document.getElementById('login-overlay');
  const loginForm = document.getElementById('login-form');
  const loginError = document.getElementById('login-error');
  const djBadge = document.getElementById('dj-user-badge');

  function applyAuthUI() {
    if (currentDj && currentDj.email) {
      loginOverlay.classList.add('hidden');
      const displayName = currentDj.name || currentDj.email.split('@')[0];
      djBadge.textContent = `🎧 ${displayName} ✎`;
      djBadge.title = `Locutor: ${displayName} (${currentDj.email}) · Clic para cambiar nombre`;
      const nameInput = document.getElementById('input-dj-name');
      if (nameInput) nameInput.value = displayName;
    } else {
      loginOverlay.classList.remove('hidden');
    }
  }
  applyAuthUI();

  // Save custom DJ Name (persisted per email & synced live to /studio if on air)
  document.getElementById('btn-save-dj-name').addEventListener('click', async () => {
    const input = document.getElementById('input-dj-name');
    const cleanName = (input.value || '').trim().slice(0, 32);
    if (!cleanName || !currentDj) return;
    currentDj.name = cleanName;
    localStorage.setItem('ronindj_dj_user', JSON.stringify(currentDj));
    localStorage.setItem(`ronindj_name_${currentDj.email}`, cleanName);
    applyAuthUI();
    if (engine.isBroadcasting) {
      await api.heartbeatBroadcastLock(currentDj);
    }
    showToast(`🏷️ Nombre de DJ actualizado a: ${cleanName}`);
  });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.remove('show');
    const btn = document.getElementById('btn-login-submit');
    btn.disabled = true;
    btn.textContent = 'VERIFICANDO...';

    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const res = await api.login(email, password);

    btn.disabled = false;
    btn.textContent = 'INICIAR SESIÓN EN CABINA';

    if (!res.ok) {
      loginError.textContent = res.error || 'No se pudo iniciar sesión.';
      loginError.classList.add('show');
      return;
    }

    currentDj = res.user;
    const savedCustomName = localStorage.getItem(`ronindj_name_${currentDj.email}`);
    if (savedCustomName) currentDj.name = savedCustomName;
    localStorage.setItem('ronindj_dj_user', JSON.stringify(currentDj));
    applyAuthUI();
    if (typeof refreshRadioPermissions === 'function') {
      await refreshRadioPermissions();
    }
    showToast(`Bienvenido a DJ NEXO, ${currentDj.name}`);
  });

  document.getElementById('btn-logout').addEventListener('click', async () => {
    if (engine.isBroadcasting) {
      engine.stopBroadcast();
    }
    if (currentDj) {
      await api.releaseBroadcastLock(currentDj);
    }
    clearInterval(lockHeartbeatTimer);
    currentDj = null;
    localStorage.removeItem('ronindj_dj_user');
    document.getElementById('login-password').value = '';
    applyAuthUI();
    showToast('Sesión cerrada correctamente');
  });
  let showRemaining = { A: false, B: false };
  const lastTimeText = { A: '', B: '' };
  const waveCache = { A: null, B: null }; // Offscreen static waveform bitmap cache

  const jogAngle = { A: 0, B: 0 };

  // Toast helper
  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
  }
  engine.on('toast', showToast);

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }

  // =========================================================================
  // 1. LIBRARY & CUSTOM PLAYLISTS LOADING & RENDERING
  // =========================================================================
  function savePlaylists() {
    try {
      localStorage.setItem('ronindj_playlists_v1', JSON.stringify(customPlaylists));
    } catch {}
  }

  function getActivePlaylist() {
    if (!selectedPlaylistId) return null;
    return customPlaylists.find((p) => p.id === selectedPlaylistId) || null;
  }

  function addTrackToPlaylist(playlistId, track) {
    const pl = customPlaylists.find((p) => p.id === playlistId);
    if (!pl || !track?.filePath) return false;
    if (pl.trackPaths.includes(track.filePath)) {
      showToast(`Ya estaba en "${pl.name}": ${track.title}`);
      return false;
    }
    pl.trackPaths.push(track.filePath);
    savePlaylists();
    renderPlaylists();
    if (selectedPlaylistId === playlistId) renderTracks();
    showToast(`🎶 Agregada a "${pl.name}": ${track.title}`);
    return true;
  }

  function removeTrackFromPlaylist(playlistId, filePath) {
    const pl = customPlaylists.find((p) => p.id === playlistId);
    if (!pl) return;
    pl.trackPaths = pl.trackPaths.filter((p) => p !== filePath);
    savePlaylists();
    renderPlaylists();
    if (selectedPlaylistId === playlistId) renderTracks();
  }

  // Playlist Modal (Create / Rename / Save Auto-DJ Queue)
  const playlistModal = document.getElementById('playlist-modal');
  const playlistModalForm = document.getElementById('playlist-modal-form');
  const playlistModalTitle = document.getElementById('playlist-modal-title');
  const playlistNameInput = document.getElementById('playlist-name-input');
  const playlistModalHint = document.getElementById('playlist-modal-hint');
  let playlistModalMode = 'create'; // 'create' | 'rename' | 'from-queue' | 'from-track'
  let playlistModalTargetId = null;
  let playlistModalSeedTrack = null;

  function openPlaylistModal(mode, opts = {}) {
    playlistModalMode = mode;
    playlistModalTargetId = opts.playlistId || null;
    playlistModalSeedTrack = opts.track || null;
    if (mode === 'rename') {
      const pl = customPlaylists.find((p) => p.id === opts.playlistId);
      playlistModalTitle.textContent = '✎ Renombrar Lista';
      playlistNameInput.value = pl ? pl.name : '';
      playlistModalHint.textContent = 'Escribe el nuevo nombre para tu lista de reproducción.';
    } else if (mode === 'from-queue') {
      playlistModalTitle.textContent = '💾 Guardar Cola Auto-DJ como Lista';
      playlistNameInput.value = '';
      playlistModalHint.textContent = `Se guardarán las ${engine.autoDjQueue.length} canciones actuales de tu cola en este mismo orden.`;
    } else if (mode === 'from-track' && opts.track) {
      playlistModalTitle.textContent = '🎶 Nueva Lista de Reproducción';
      playlistNameInput.value = '';
      playlistModalHint.textContent = `Se creará la lista con "${opts.track.title}".`;
    } else {
      playlistModalTitle.textContent = '🎶 Nueva Lista de Reproducción';
      playlistNameInput.value = '';
      playlistModalHint.innerHTML = 'Arrastra canciones desde la biblioteca sobre cualquier lista o usa el botón <strong>+📋</strong> en cada canción.';
    }
    playlistModal.classList.add('open');
    setTimeout(() => playlistNameInput.focus(), 40);
  }

  function closePlaylistModal() {
    playlistModal.classList.remove('open');
  }

  document.getElementById('btn-new-playlist').addEventListener('click', () => openPlaylistModal('create'));
  document.getElementById('btn-close-playlist-modal').addEventListener('click', closePlaylistModal);
  document.getElementById('btn-cancel-playlist').addEventListener('click', closePlaylistModal);

  const btnSaveQueuePl = document.getElementById('btn-save-queue-playlist');
  if (btnSaveQueuePl) {
    btnSaveQueuePl.addEventListener('click', () => {
      if (!engine.autoDjQueue.length) {
        showToast('La cola Auto-DJ está vacía');
        return;
      }
      openPlaylistModal('from-queue');
    });
  }

  playlistModalForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = playlistNameInput.value.trim().slice(0, 40);
    if (!name) return;

    if (playlistModalMode === 'rename' && playlistModalTargetId) {
      const pl = customPlaylists.find((p) => p.id === playlistModalTargetId);
      if (pl) {
        pl.name = name;
        savePlaylists();
        renderPlaylists();
        if (selectedPlaylistId === pl.id) renderTracks();
        showToast(`✎ Lista renombrada a: ${name}`);
      }
    } else {
      let trackPaths = [];
      if (playlistModalMode === 'from-queue') {
        const seen = new Set();
        trackPaths = engine.autoDjQueue
          .map((t) => t.filePath)
          .filter((fp) => fp && !seen.has(fp) && seen.add(fp));
      } else if (playlistModalMode === 'from-track' && playlistModalSeedTrack?.filePath) {
        trackPaths = [playlistModalSeedTrack.filePath];
      }
      const newPl = {
        id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        trackPaths,
      };
      customPlaylists.push(newPl);
      savePlaylists();
      selectedPlaylistId = newPl.id;
      renderPlaylists();
      renderFolders();
      renderTracks();
      showToast(`🎶 Lista creada: ${name} (${trackPaths.length} canciones)`);
    }
    closePlaylistModal();
  });

  // Floating Popover for "+📋" button on tracks
  const playlistPopover = document.getElementById('playlist-popover');
  function closePlaylistPopover() {
    playlistPopover.classList.add('hidden');
  }
  document.addEventListener('click', (e) => {
    if (!playlistPopover.classList.contains('hidden') && !playlistPopover.contains(e.target) && !e.target.closest('[data-pl-add]')) {
      closePlaylistPopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePlaylistPopover();
      closePlaylistModal();
    }
  });

  function openPlaylistPopover(track, anchorEl) {
    const rows = customPlaylists
      .map((pl) => {
        const inside = pl.trackPaths.includes(track.filePath);
        return `<button class="pl-pop-btn ${inside ? 'in-list' : ''}" data-pop-pl="${pl.id}">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${inside ? '✓ ' : '🎵 '}${escapeHtml(pl.name)}</span>
          <span style="font-size:10px;opacity:0.7;">${pl.trackPaths.length}</span>
        </button>`;
      })
      .join('');

    playlistPopover.innerHTML = `
      <div class="pl-pop-title" title="${escapeHtml(track.title)}">Agregar: ${escapeHtml(track.title)}</div>
      ${rows || `<div style="padding:6px 8px;font-size:10px;color:var(--muted);">Aún no tienes listas creadas</div>`}
      <button class="pl-pop-btn new-pl" data-pop-new="1">＋ Crear nueva lista...</button>
    `;

    playlistPopover.classList.remove('hidden');
    const rect = anchorEl.getBoundingClientRect();
    const popW = Math.max(195, playlistPopover.offsetWidth);
    const popH = playlistPopover.offsetHeight;
    let left = rect.right - popW;
    let top = rect.bottom + 4;
    if (left < 8) left = 8;
    if (top + popH > window.innerHeight - 10) top = Math.max(8, rect.top - popH - 4);
    playlistPopover.style.left = `${left}px`;
    playlistPopover.style.top = `${top}px`;

    playlistPopover.querySelectorAll('[data-pop-pl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const plId = btn.dataset.popPl;
        const pl = customPlaylists.find((p) => p.id === plId);
        if (!pl) return;
        if (pl.trackPaths.includes(track.filePath)) {
          removeTrackFromPlaylist(plId, track.filePath);
          showToast(`Quitada de "${pl.name}": ${track.title}`);
        } else {
          addTrackToPlaylist(plId, track);
        }
        closePlaylistPopover();
      });
    });

    const newBtn = playlistPopover.querySelector('[data-pop-new]');
    if (newBtn) {
      newBtn.addEventListener('click', () => {
        closePlaylistPopover();
        openPlaylistModal('from-track', { track });
      });
    }
  }

  let pendingDeletePlId = null;
  let pendingDeleteTimer = null;

  function renderPlaylists() {
    const el = document.getElementById('playlist-list');
    if (!el) return;
    if (!customPlaylists.length) {
      el.innerHTML = `<div class="playlist-empty">Sin listas aún · Pulsa <strong>+ Nueva</strong> o <strong>💾</strong> en Auto-DJ</div>`;
      return;
    }

    const trackPathSet = new Set(allTracks.map((t) => t.filePath));
    el.innerHTML = customPlaylists
      .map((pl) => {
        const validCount = allTracks.length
          ? pl.trackPaths.filter((fp) => trackPathSet.has(fp)).length
          : pl.trackPaths.length;
        const isConfirming = pendingDeletePlId === pl.id;
        return `
        <div class="playlist-item ${selectedPlaylistId === pl.id ? 'active' : ''}" data-pl-id="${pl.id}" title="Clic para abrir · Arrastra canciones aquí para agregar">
          <span class="playlist-item-name">🎶 ${escapeHtml(pl.name)}</span>
          <div class="playlist-item-actions">
            <button class="pl-mini-btn" data-pl-rename="${pl.id}" title="Renombrar lista">✎</button>
            <button class="pl-mini-btn del" data-pl-del="${pl.id}" title="${isConfirming ? 'Clic otra vez para confirmar' : 'Eliminar lista'}">${isConfirming ? '¿Sí?' : '✕'}</button>
          </div>
          <span class="folder-count">${validCount}</span>
        </div>`;
      })
      .join('');

    el.querySelectorAll('.playlist-item').forEach((row) => {
      const plId = row.dataset.plId;
      row.addEventListener('click', (e) => {
        if (e.target.closest('.pl-mini-btn')) return;
        selectedPlaylistId = plId;
        renderPlaylists();
        renderFolders();
        renderTracks();
      });

      // Drag & drop songs from Biblioteca directly onto a playlist
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('drag-over');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        row.classList.remove('drag-over');
        const trkId = e.dataTransfer?.getData('text/plain');
        const trk = allTracks.find((x) => x.id === trkId);
        if (trk) addTrackToPlaylist(plId, trk);
      });
    });

    el.querySelectorAll('[data-pl-rename]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openPlaylistModal('rename', { playlistId: btn.dataset.plRename });
      });
    });

    el.querySelectorAll('[data-pl-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const plId = btn.dataset.plDel;
        if (pendingDeletePlId !== plId) {
          pendingDeletePlId = plId;
          clearTimeout(pendingDeleteTimer);
          pendingDeleteTimer = setTimeout(() => {
            pendingDeletePlId = null;
            renderPlaylists();
          }, 3000);
          renderPlaylists();
          return;
        }
        const pl = customPlaylists.find((p) => p.id === plId);
        customPlaylists = customPlaylists.filter((p) => p.id !== plId);
        pendingDeletePlId = null;
        if (selectedPlaylistId === plId) selectedPlaylistId = null;
        savePlaylists();
        renderPlaylists();
        renderFolders();
        renderTracks();
        if (pl) showToast(`🗑 Lista eliminada: ${pl.name}`);
      });
    });
  }

  async function loadLibrary(dir) {
    const res = await api.scanLibrary(dir);
    allTracks = res.tracks || [];
    folders = res.folders || [];
    engine.setLibraryTracks(allTracks);
    renderPlaylists();
    renderFolders();
    renderTracks();
  }

  function renderFolders() {
    const el = document.getElementById('folder-list');
    const items = [{ name: 'TODAS', count: allTracks.length }, ...folders];
    el.innerHTML = items
      .map(
        (f) => `
      <button class="folder-item ${!selectedPlaylistId && selectedFolder === f.name ? 'active' : ''}" data-folder="${escapeHtml(f.name)}">
        <span>${f.name === 'TODAS' ? '📀 Todas las canciones' : '📁 ' + escapeHtml(f.name.replace(/_/g, ' '))}</span>
        <span class="folder-count">${f.count}</span>
      </button>`
      )
      .join('');

    el.querySelectorAll('.folder-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedPlaylistId = null;
        selectedFolder = btn.dataset.folder;
        renderPlaylists();
        renderFolders();
        renderTracks();
      });
    });
  }

  function getFilteredTracks() {
    const q = searchQuery.trim().toLowerCase();
    const activePl = getActivePlaylist();
    let baseList = allTracks;

    if (activePl) {
      const byPath = new Map(allTracks.map((t) => [t.filePath, t]));
      baseList = activePl.trackPaths.map((fp) => byPath.get(fp)).filter(Boolean);
    } else if (selectedFolder !== 'TODAS') {
      baseList = allTracks.filter((t) => t.genre === selectedFolder);
    }

    if (!q) return baseList;
    return baseList.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q)
    );
  }

  const trackListEl = document.getElementById('track-list');

  function renderTracks() {
    const list = getFilteredTracks();
    const activePl = getActivePlaylist();
    document.getElementById('lib-count').textContent = activePl
      ? `🎶 ${activePl.name} (${list.length})`
      : `🎵 Biblioteca (${list.length})`;

    if (!list.length && activePl) {
      trackListEl.innerHTML = `<div style="padding:36px 18px;text-align:center;font-size:12px;color:var(--muted);line-height:1.6;">Esta lista aún no tiene canciones.<br/>Ve a <strong>Todas las canciones</strong> y arrastra tus temas sobre <strong>🎶 ${escapeHtml(activePl.name)}</strong> o pulsa <strong>+📋</strong> en cualquier canción.</div>`;
      return;
    }

    trackListEl.innerHTML = list
      .slice(0, 350)
      .map(
        (t) => `
      <div class="track-row" draggable="true" data-id="${t.id}">
        <div class="t-name" title="${escapeHtml(t.fileName)}">${escapeHtml(t.title)}</div>
        <div class="t-art">${escapeHtml(t.artist)}</div>
        <div class="t-gen">${escapeHtml(t.genre.replace(/_/g, ' '))}</div>
        <div class="load-btns">
          <button class="load-btn a" data-load="A" data-id="${t.id}">A</button>
          <button class="load-btn b" data-load="B" data-id="${t.id}">B</button>
          <button class="load-btn q" data-queue="${t.id}" title="Agregar a cola Auto-DJ">+Cola</button>
          ${
            activePl
              ? `<button class="load-btn rm" data-pl-rm="${t.id}" title="Quitar de esta lista">✕</button>`
              : `<button class="load-btn pl" data-pl-add="${t.id}" title="Agregar a una lista de reproducción">+📋</button>`
          }
        </div>
      </div>`
      )
      .join('');
  }

  // Single delegated listeners on #track-list (zero per-row listener overhead)
  trackListEl.addEventListener('click', (e) => {
    const loadBtn = e.target.closest('[data-load]');
    if (loadBtn) {
      const trk = allTracks.find((x) => x.id === loadBtn.dataset.id);
      if (trk) engine.getDeck(loadBtn.dataset.load).loadTrack(trk);
      return;
    }
    const qBtn = e.target.closest('[data-queue]');
    if (qBtn) {
      const trk = allTracks.find((x) => x.id === qBtn.dataset.queue);
      if (trk) {
        engine.addToQueue(trk);
        showToast(`+ Cola Auto-DJ: ${trk.title}`);
      }
      return;
    }
    const plAddBtn = e.target.closest('[data-pl-add]');
    if (plAddBtn) {
      e.stopPropagation();
      const trk = allTracks.find((x) => x.id === plAddBtn.dataset.plAdd);
      if (trk) openPlaylistPopover(trk, plAddBtn);
      return;
    }
    const plRmBtn = e.target.closest('[data-pl-rm]');
    if (plRmBtn && selectedPlaylistId) {
      const trk = allTracks.find((x) => x.id === plRmBtn.dataset.plRm);
      if (trk) {
        removeTrackFromPlaylist(selectedPlaylistId, trk.filePath);
        showToast(`Quitada de la lista: ${trk.title}`);
      }
    }
  });

  trackListEl.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.track-row');
    if (!row) return;
    const trk = allTracks.find((x) => x.id === row.dataset.id);
    if (!trk) return;

    // Smart double-click: if Auto-DJ is ON, send straight to Auto-DJ queue (and start playing if idle)
    if (engine.autoDjEnabled) {
      if (!engine.deckA.isPlaying && !engine.deckB.isPlaying) {
        engine.setCrossfader(-1);
        engine.deckA.loadTrack(trk).then(() => engine.deckA.play());
        showToast(`▶ Reproduciendo en Deck A: ${trk.title}`);
      } else {
        engine.addToQueue(trk);
        showToast(`🤖 + Cola Auto-DJ: ${trk.title}`);
      }
      return;
    }

    // If Auto-DJ is OFF: load into idle deck (and auto-play if both decks are stopped)
    if (!engine.deckA.isPlaying && !engine.deckB.isPlaying) {
      engine.deckA.loadTrack(trk).then(() => engine.deckA.play());
      showToast(`▶ Reproduciendo en Deck A: ${trk.title}`);
    } else {
      const targetDeck = !engine.deckA.isPlaying ? engine.deckA : !engine.deckB.isPlaying ? engine.deckB : engine.deckA;
      targetDeck.loadTrack(trk);
      showToast(`Cargado listo en Deck ${targetDeck.id}: ${trk.title}`);
    }
  });

  // Drag & Drop tracks directly onto Deck A, Deck B, OR the Auto-DJ Queue panel
  trackListEl.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.track-row');
    if (row && e.dataTransfer) {
      e.dataTransfer.setData('text/plain', row.dataset.id);
    }
  });

  ['A', 'B'].forEach((id) => {
    const card = document.getElementById(`deck-${id}`);
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      card.classList.add('drag-over');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag-over');
      const trkId = e.dataTransfer?.getData('text/plain');
      const trk = allTracks.find((x) => x.id === trkId);
      if (trk) {
        engine.getDeck(id).loadTrack(trk);
        showToast(`Cargado en Deck ${id}: ${trk.title}`);
      }
    });
  });

  // Drop tracks straight onto the Auto-DJ / Queue panel (works anywhere on the right panel!)
  const queueListEl = document.getElementById('queue-list');
  const queuePanel = queueListEl.closest('.lib-panel');
  if (queuePanel) {
    queuePanel.addEventListener('dragover', (e) => {
      e.preventDefault();
      queuePanel.classList.add('drag-over');
    });
    queuePanel.addEventListener('dragleave', (e) => {
      if (!queuePanel.contains(e.relatedTarget)) {
        queuePanel.classList.remove('drag-over');
      }
    });
    queuePanel.addEventListener('drop', (e) => {
      e.preventDefault();
      queuePanel.classList.remove('drag-over');
      // If dragging an existing queue item for reordering, do not duplicate-add it
      const fromQIdx = e.dataTransfer?.getData('application/x-ronin-qidx');
      if (fromQIdx !== '' && fromQIdx !== undefined) return;

      const trkId = e.dataTransfer?.getData('text/plain');
      if (!trkId) return;
      const trk = allTracks.find((x) => x.id === trkId);
      if (trk) {
        engine.addToQueue(trk);
        // Auto-start if Auto-DJ is ON and nothing is playing
        if (engine.autoDjEnabled && !engine.deckA.isPlaying && !engine.deckB.isPlaying) {
          engine.setAutoDj(true);
        }
        showToast(`🤖 Agregada a Auto-DJ: ${trk.title}`);
      }
    });
  }

  // Debounced search (80ms)
  let searchDebounce = null;
  document.getElementById('search-input').addEventListener('input', (e) => {
    clearTimeout(searchDebounce);
    const val = e.target.value;
    searchDebounce = setTimeout(() => {
      searchQuery = val;
      renderTracks();
    }, 80);
  });

  document.getElementById('btn-queue-folder').addEventListener('click', () => {
    const list = getFilteredTracks();
    if (!list.length) return;
    const activePl = getActivePlaylist();
    engine.addManyToQueue(list, !activePl);
    showToast(
      activePl
        ? `🎶 Lista "${activePl.name}" (${list.length} canciones) agregada en orden a Auto-DJ`
        : `🔀 ${list.length} canciones agregadas a la cola Auto-DJ`
    );
  });

  document.getElementById('btn-shuffle-queue').addEventListener('click', () => {
    engine.shuffleQueue();
    showToast('🔀 Cola mezclada aleatoriamente');
  });

  document.getElementById('btn-clear-queue').addEventListener('click', () => {
    engine.clearQueue();
    showToast('Cola vaciada');
  });

  document.getElementById('btn-rescan').addEventListener('click', () => {
    loadLibrary(currentMusicDir);
    showToast('Biblioteca actualizada');
  });

  document.getElementById('btn-pick-folder').addEventListener('click', async () => {
    const picked = await api.pickFolder();
    if (picked) {
      currentMusicDir = picked;
      localStorage.setItem('ronindj_music_dir', picked);
      selectedFolder = 'TODAS';
      await loadLibrary(picked);
      showToast(`Carpeta cargada: ${picked}`);
    }
  });

  // =========================================================================
  // 2. DECK BINDINGS (A & B)
  // =========================================================================
  ['A', 'B'].forEach((id) => {
    const deck = engine.getDeck(id);

    document.getElementById(`play-${id}`).addEventListener('click', () => deck.togglePlay());
    document.getElementById(`cue-${id}`).addEventListener('click', () => deck.cue());
    document.getElementById(`sync-${id}`).addEventListener('click', () => {
      engine.syncDeck(id);
      document.getElementById(`pitch-${id}`).value = deck.pitchPercent.toFixed(1);
      document.getElementById(`pitch-val-${id}`).textContent = `${deck.pitchPercent >= 0 ? '+' : ''}${deck.pitchPercent.toFixed(1)}%`;
      showToast(`Deck ${id} sincronizado (${Math.round(deck.effectiveBpm)} BPM)`);
    });

    document.getElementById(`pfl-${id}`).addEventListener('click', () => {
      deck.setPfl(!deck.pflActive);
    });

    // Pitch slider
    const pitchEl = document.getElementById(`pitch-${id}`);
    pitchEl.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      deck.setPitch(val);
      document.getElementById(`pitch-val-${id}`).textContent = `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
    });
    pitchEl.addEventListener('dblclick', () => {
      pitchEl.value = 0;
      deck.setPitch(0);
      document.getElementById(`pitch-val-${id}`).textContent = '0.0%';
    });

    // EQ & Filter & Volume
    ['hi', 'mid', 'low'].forEach((band) => {
      const bandName = band === 'hi' ? 'high' : band;
      const el = document.getElementById(`eq-${band}-${id}`);
      el.addEventListener('input', (e) => deck.setEq(bandName, parseFloat(e.target.value)));
      el.addEventListener('dblclick', () => {
        el.value = 0;
        deck.setEq(bandName, 0);
      });
    });

    const fltEl = document.getElementById(`flt-${id}`);
    fltEl.addEventListener('input', (e) => deck.setFilter(parseFloat(e.target.value)));
    fltEl.addEventListener('dblclick', () => {
      fltEl.value = 0;
      deck.setFilter(0);
    });

    document.getElementById(`vol-${id}`).addEventListener('input', (e) => {
      deck.setVolume(parseFloat(e.target.value));
    });

    // Hot Cues (left click = set/jump, right click = clear)
    document.querySelectorAll(`.pad-btn[data-deck="${id}"]`).forEach((btn) => {
      const idx = parseInt(btn.dataset.cue, 10);
      btn.addEventListener('click', () => deck.triggerHotCue(idx));
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        deck.clearHotCue(idx);
      });
    });

    // Auto-Loops
    document.querySelectorAll(`.loop-btn[data-deck="${id}"]`).forEach((btn) => {
      const beats = parseInt(btn.dataset.loop, 10);
      btn.addEventListener('click', () => deck.toggleLoop(beats));
    });

    // Waveform: drag red IN/OUT trim lines OR click anywhere else to seek!
    const wrap = document.getElementById(`wave-wrap-${id}`);
    wrap.title = 'Clic: saltar · Arrastra las líneas rojas (IN/OUT) para fijar inicio y fin de mezcla';
    let draggingTrim = null; // 'start' | 'end' | null

    const getTrimHit = (clientX) => {
      if (!deck.duration) return null;
      const rect = wrap.getBoundingClientRect();
      const x = clientX - rect.left;
      const sx = ((deck.trimStart || 0) / deck.duration) * rect.width;
      const effectiveEnd = deck.trimEnd > 0 && deck.trimEnd <= deck.duration ? deck.trimEnd : deck.duration;
      const ex = (effectiveEnd / deck.duration) * rect.width;
      const distS = Math.abs(x - sx);
      const distE = Math.abs(x - ex);
      if (distS <= 11 && distS <= distE) return 'start';
      if (distE <= 11) return 'end';
      return null;
    };

    wrap.addEventListener('mousemove', (e) => {
      if (draggingTrim) return;
      wrap.style.cursor = getTrimHit(e.clientX) ? 'ew-resize' : 'pointer';
    });

    wrap.addEventListener('mousedown', (e) => {
      if (!deck.duration) return;
      const hit = getTrimHit(e.clientX);
      if (hit) {
        e.preventDefault();
        draggingTrim = hit;
        document.body.style.cursor = 'ew-resize';
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!draggingTrim || !deck.duration) return;
      const rect = wrap.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const sec = ratio * deck.duration;
      const curEnd = deck.trimEnd > 0 && deck.trimEnd <= deck.duration ? deck.trimEnd : deck.duration;
      if (draggingTrim === 'start') {
        deck.setTrimPoints(sec, curEnd, false);
      } else {
        deck.setTrimPoints(deck.trimStart || 0, sec, false);
      }
    });

    window.addEventListener('mouseup', () => {
      if (!draggingTrim) return;
      const curEnd = deck.trimEnd > 0 && deck.trimEnd <= deck.duration ? deck.trimEnd : deck.duration;
      deck.setTrimPoints(deck.trimStart || 0, curEnd, true);
      draggingTrim = null;
      document.body.style.cursor = '';
      showToast(`✂️ Guardado (${deck.track?.title || 'Deck ' + id}): IN ${fmtTime(deck.trimStart)} · OUT ${fmtTime(deck.trimEnd)}`);
    });

    wrap.addEventListener('click', (e) => {
      if (!deck.duration || draggingTrim) return;
      if (getTrimHit(e.clientX)) return; // Don't seek when clicking directly on trim handle
      const rect = wrap.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      deck.seek(ratio * deck.duration);
    });

    // Jog wheel drag nudge/scratch
    const jog = document.getElementById(`jog-${id}`);
    let dragging = false;
    let lastX = 0;
    jog.addEventListener('mousedown', (e) => {
      dragging = true;
      lastX = e.clientX;
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      deck.nudge(dx * 0.04);
      jogAngle[id] += dx * 2;
    });
    window.addEventListener('mouseup', () => {
      dragging = false;
    });
  });

  function refreshDeckUI(id) {
    const deck = engine.getDeck(id);
    if (deck.track) {
      document.getElementById(`title-${id}`).textContent = deck.track.title;
      document.getElementById(`artist-${id}`).textContent = deck.track.artist;
    }
    document.getElementById(`bpm-${id}`).textContent = deck.track
      ? `${Math.round(deck.effectiveBpm)} BPM`
      : '--- BPM';

    const playBtn = document.getElementById(`play-${id}`);
    playBtn.textContent = deck.isPlaying ? '⏸ PAUSE' : '▶ PLAY';
    playBtn.classList.toggle('play-active', deck.isPlaying);

    document.getElementById(`jog-${id}`).classList.toggle('playing', deck.isPlaying);
    document.getElementById(`pfl-${id}`).classList.toggle('pfl-active', deck.pflActive);

    document.querySelectorAll(`.pad-btn[data-deck="${id}"]`).forEach((btn) => {
      const idx = parseInt(btn.dataset.cue, 10);
      btn.classList.toggle('set', deck.hotCues[idx] !== null);
    });

    document.querySelectorAll(`.loop-btn[data-deck="${id}"]`).forEach((btn) => {
      const beats = parseInt(btn.dataset.loop, 10);
      btn.classList.toggle('active', deck.loop.active && deck.loop.beats === beats);
    });
  }

  engine.on('deckLoaded', ({ deckId }) => {
    waveCache[deckId] = null;
    refreshDeckUI(deckId);
  });
  engine.on('deckAnalyzed', ({ deckId }) => {
    waveCache[deckId] = null;
    refreshDeckUI(deckId);
  });
  engine.on('deckState', ({ deckId }) => refreshDeckUI(deckId));

  // Click time display to toggle Elapsed vs Remaining (-MM:SS)
  ['A', 'B'].forEach((id) => {
    document.getElementById(`time-${id}`).addEventListener('click', () => {
      showRemaining[id] = !showRemaining[id];
      lastTimeText[id] = '';
    });
  });

  // Pro DJ Keyboard Shortcuts (ignored while typing in search/inputs)
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const k = e.key.toLowerCase();
    if (k === 'q') engine.deckA.togglePlay();
    else if (k === 'w') engine.deckA.cue();
    else if (k === 'e') { engine.syncDeck('A'); refreshDeckUI('A'); }
    else if (k === 'p') engine.deckB.togglePlay();
    else if (k === 'o') engine.deckB.cue();
    else if (k === 'i') { engine.syncDeck('B'); refreshDeckUI('B'); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); engine.setCrossfader(engine.crossfader - 0.12); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); engine.setCrossfader(engine.crossfader + 0.12); }
    else if (e.code === 'Space') { e.preventDefault(); engine.setTalkover(!engine.talkoverActive, selectedMicId); }
    else if (e.key >= '1' && e.key <= '6') { triggerFxSlot(parseInt(e.key, 10) - 1); }
  });

  // =========================================================================
  // 3. MIXER, MIC, FX & CROSSFADER
  // =========================================================================
  const xfEl = document.getElementById('crossfader');
  xfEl.addEventListener('input', (e) => engine.setCrossfader(parseFloat(e.target.value)));
  document.getElementById('xf-snap-a').addEventListener('click', () => {
    xfEl.value = -1;
    engine.setCrossfader(-1);
  });
  document.getElementById('xf-snap-c').addEventListener('click', () => {
    xfEl.value = 0;
    engine.setCrossfader(0);
  });
  document.getElementById('xf-snap-b').addEventListener('click', () => {
    xfEl.value = 1;
    engine.setCrossfader(1);
  });
  engine.on('crossfader', (val) => {
    xfEl.value = val;
  });

  document.getElementById('vol-master').addEventListener('input', (e) => {
    engine.setMasterVolume(parseFloat(e.target.value));
  });

  document.getElementById('btn-mic').addEventListener('click', () => engine.toggleMic(selectedMicId));
  document.getElementById('btn-talkover').addEventListener('click', () => {
    engine.setTalkover(!engine.talkoverActive, selectedMicId);
  });
  const volMicEl = document.getElementById('vol-mic');
  const volMicValEl = document.getElementById('vol-mic-val');
  const savedMicVol = parseFloat(localStorage.getItem('ronindj_mic_vol') || '1.5');
  const initialMicVol = Number.isFinite(savedMicVol) ? Math.max(0, Math.min(4, savedMicVol)) : 1.5;
  volMicEl.value = String(initialMicVol);
  engine.setMicVolume(initialMicVol);
  if (volMicValEl) volMicValEl.textContent = `${Math.round(initialMicVol * 100)}%`;

  volMicEl.addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    engine.setMicVolume(v);
    localStorage.setItem('ronindj_mic_vol', String(v));
    if (volMicValEl) volMicValEl.textContent = `${Math.round(v * 100)}%`;
  });
  engine.on('micState', ({ active, talkover }) => {
    document.getElementById('btn-mic').classList.toggle('active', active);
    document.getElementById('btn-talkover').classList.toggle('talk-active', talkover);
  });

  // Discord & Spotify System Audio Capture (mutually exclusive clean modes)
  const btnPcAudio = document.getElementById('btn-pc-audio');
  const btnSpotify = document.getElementById('btn-spotify');
  const pcAudioBadge = document.getElementById('pc-audio-badge');
  const volPcAudio = document.getElementById('vol-pc-audio');

  let activeAudioMode = null; // null | 'discord' | 'spotify'
  let spotifyPollTimer = null;
  let lastSpotifyTrackKey = '';

  function renderExternalAudioUI() {
    const isDiscord = activeAudioMode === 'discord' && engine.pcAudioActive;
    const isSpotify = activeAudioMode === 'spotify' && engine.pcAudioActive;
    if (btnPcAudio) btnPcAudio.classList.toggle('pc-active', isDiscord);
    if (btnSpotify) btnSpotify.classList.toggle('spotify-active', isSpotify);
    if (pcAudioBadge) {
      if (isSpotify) {
        pcAudioBadge.textContent = 'SPOTIFY';
        pcAudioBadge.style.color = '#4ade80';
      } else if (isDiscord) {
        pcAudioBadge.textContent = 'DISCORD';
        pcAudioBadge.style.color = '#818cf8';
      } else {
        pcAudioBadge.textContent = 'OFF';
        pcAudioBadge.style.color = 'var(--muted)';
      }
    }
  }

  async function pollSpotifyNowPlaying(isFirst = false) {
    if (activeAudioMode !== 'spotify') return;
    try {
      const info = await api.getSpotifyNowPlaying();
      if (activeAudioMode !== 'spotify') return;
      if (info?.playing && info.title) {
        const key = `${info.artist || ''}:::${info.title}`;
        if (key !== lastSpotifyTrackKey) {
          lastSpotifyTrackKey = key;
          const cleanArtist = info.artist || 'Spotify · Radio Nexo';
          document.getElementById('pill-nowplaying').textContent = `🟢 ${info.title} — ${cleanArtist}`;
          await api.updateNowPlaying(info.title, cleanArtist);
        }
      } else if (isFirst) {
        if (!info?.running) {
          showToast('🟢 Modo Spotify activo — abre tu app de Spotify y dale Play');
        } else {
          showToast('🟢 Spotify conectado — dale Play a una canción para sincronizar el título');
        }
      }
    } catch {}
  }

  function clearSpotifyPoller() {
    lastSpotifyTrackKey = '';
    clearInterval(spotifyPollTimer);
    spotifyPollTimer = null;
  }

  if (btnSpotify) {
    btnSpotify.addEventListener('click', async () => {
      if (activeAudioMode === 'spotify') {
        activeAudioMode = null;
        clearSpotifyPoller();
        if (engine.pcAudioActive) engine.stopPcAudio();
        renderExternalAudioUI();
        showToast('🟢 Modo Spotify desconectado');
        return;
      }

      if (!engine.pcAudioActive) {
        const ok = await engine.togglePcAudio();
        if (!ok) return;
      }

      activeAudioMode = 'spotify';
      lastSpotifyTrackKey = '';
      renderExternalAudioUI();
      await pollSpotifyNowPlaying(true);
      clearInterval(spotifyPollTimer);
      spotifyPollTimer = setInterval(() => pollSpotifyNowPlaying(false), 3500);
    });
  }

  if (btnPcAudio) {
    btnPcAudio.addEventListener('click', async () => {
      if (activeAudioMode === 'discord') {
        activeAudioMode = null;
        clearSpotifyPoller();
        if (engine.pcAudioActive) engine.stopPcAudio();
        renderExternalAudioUI();
        showToast('🎧 Modo Discord desconectado');
        return;
      }

      clearSpotifyPoller();
      if (!engine.pcAudioActive) {
        const ok = await engine.togglePcAudio();
        if (!ok) return;
      }

      activeAudioMode = 'discord';
      renderExternalAudioUI();
      showToast('🎧 Discord AL AIRE (sin eco) — invitados en cabina activos');
    });
  }

  if (volPcAudio) {
    volPcAudio.addEventListener('input', (e) => engine.setPcAudioVolume(parseFloat(e.target.value)));
  }

  engine.on('pcAudioState', ({ active }) => {
    if (!active) {
      activeAudioMode = null;
      clearSpotifyPoller();
    }
    renderExternalAudioUI();
  });

  // =========================================================================
  // 3B. CUSTOMIZABLE 6-PAD FX SOUNDBOARD (Right-click any pad to customize!)
  // =========================================================================
  const DEFAULT_FX_PADS = [
    { id: 'airhorn', emoji: '📯', label: 'Airhorn', filePath: '', volume: 1.0 },
    { id: 'applause', emoji: '👏', label: 'Aplausos', filePath: '', volume: 1.0 },
    { id: 'riser', emoji: '🚀', label: 'Subida', filePath: '', volume: 1.0 },
    { id: 'chime', emoji: '🔔', label: 'Campana', filePath: '', volume: 1.0 },
    { id: 'boom', emoji: '💥', label: 'Boom', filePath: '', volume: 1.0 },
    { id: 'jingle', emoji: '✨', label: 'Jingle', filePath: '', volume: 1.0 },
  ];

  let fxPads = DEFAULT_FX_PADS.map((p) => ({ ...p }));
  try {
    const savedFx = JSON.parse(localStorage.getItem('ronindj_custom_fx_v1') || 'null');
    if (Array.isArray(savedFx) && savedFx.length === 6) {
      fxPads = DEFAULT_FX_PADS.map((def, i) => ({ ...def, ...(savedFx[i] || {}) }));
    }
  } catch {}

  function saveFxPads() {
    try {
      localStorage.setItem('ronindj_custom_fx_v1', JSON.stringify(fxPads));
    } catch {}
  }

  function getFxFileUrl(filePath) {
    if (!filePath) return '';
    return `http://127.0.0.1:${config.mediaServerPort}/track?path=${encodeURIComponent(filePath)}`;
  }

  function triggerFxSlot(slotIdx) {
    const pad = fxPads[slotIdx];
    if (!pad) return;
    if (pad.filePath) {
      engine.playCustomFx(slotIdx, getFxFileUrl(pad.filePath), pad.volume ?? 1.0);
    } else {
      engine.playFx(pad.id);
    }
  }

  function renderFxButtons() {
    document.querySelectorAll('[data-fx-slot]').forEach((btn) => {
      const idx = parseInt(btn.dataset.fxSlot, 10);
      const pad = fxPads[idx];
      if (!pad) return;
      btn.textContent = `${pad.emoji || '🔊'} ${pad.label}`;
      btn.style.borderColor = pad.filePath ? 'rgba(229, 180, 95, 0.5)' : '';
      btn.title = `${pad.label} (Tecla ${idx + 1}) · Clic: sonar · Clic derecho: personalizar · Shift+Clic: detener`;
    });
  }
  renderFxButtons();

  // FX Modal editor state
  const fxModal = document.getElementById('fx-modal');
  let editingFxSlot = -1;
  let draftFxFilePath = '';

  function openFxEditor(slotIdx) {
    editingFxSlot = slotIdx;
    const pad = fxPads[slotIdx];
    draftFxFilePath = pad.filePath || '';
    document.getElementById('fx-modal-title').textContent = `🎛️ Personalizar Efecto #${slotIdx + 1} (Tecla ${slotIdx + 1})`;
    document.getElementById('fx-edit-emoji').value = pad.emoji || '🔊';
    document.getElementById('fx-edit-label').value = pad.label || '';
    const vol = pad.volume ?? 1.0;
    document.getElementById('fx-edit-vol').value = vol;
    document.getElementById('fx-edit-vol-val').textContent = `${Math.round(vol * 100)}%`;
    document.getElementById('fx-edit-file-label').textContent = draftFxFilePath
      ? draftFxFilePath.split(/[\\/]/).pop()
      : 'Efecto integrado por defecto';
    fxModal.classList.add('open');
  }

  document.querySelectorAll('[data-fx-slot]').forEach((btn) => {
    const idx = parseInt(btn.dataset.fxSlot, 10);
    btn.addEventListener('click', (e) => {
      if (e.shiftKey) {
        engine.stopAllCustomFx();
        showToast('Efectos detenidos');
        return;
      }
      triggerFxSlot(idx);
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openFxEditor(idx);
    });
  });

  document.getElementById('btn-close-fx-modal').addEventListener('click', () => fxModal.classList.remove('open'));
  document.getElementById('fx-edit-vol').addEventListener('input', (e) => {
    document.getElementById('fx-edit-vol-val').textContent = `${Math.round(parseFloat(e.target.value) * 100)}%`;
  });

  document.getElementById('btn-pick-fx-file').addEventListener('click', async () => {
    const picked = await api.pickFxAudioFile();
    if (!picked) return;
    draftFxFilePath = picked.filePath;
    document.getElementById('fx-edit-file-label').textContent = picked.fileName;
    const labelInput = document.getElementById('fx-edit-label');
    if (!labelInput.value.trim() || DEFAULT_FX_PADS[editingFxSlot].label === labelInput.value.trim()) {
      labelInput.value = picked.fileName.slice(0, 16);
    }
  });

  document.getElementById('btn-test-fx').addEventListener('click', () => {
    if (editingFxSlot < 0) return;
    const vol = parseFloat(document.getElementById('fx-edit-vol').value) || 1.0;
    if (draftFxFilePath) {
      engine.playCustomFx(editingFxSlot, getFxFileUrl(draftFxFilePath), vol);
    } else {
      engine.playFx(DEFAULT_FX_PADS[editingFxSlot].id);
    }
  });

  document.getElementById('btn-reset-fx').addEventListener('click', () => {
    if (editingFxSlot < 0) return;
    fxPads[editingFxSlot] = { ...DEFAULT_FX_PADS[editingFxSlot] };
    saveFxPads();
    renderFxButtons();
    fxModal.classList.remove('open');
    showToast(`Efecto #${editingFxSlot + 1} restaurado al original`);
  });

  document.getElementById('btn-save-fx').addEventListener('click', () => {
    if (editingFxSlot < 0) return;
    fxPads[editingFxSlot] = {
      ...fxPads[editingFxSlot],
      emoji: document.getElementById('fx-edit-emoji').value.trim() || '🔊',
      label: document.getElementById('fx-edit-label').value.trim() || DEFAULT_FX_PADS[editingFxSlot].label,
      filePath: draftFxFilePath,
      volume: parseFloat(document.getElementById('fx-edit-vol').value) || 1.0,
    };
    saveFxPads();
    renderFxButtons();
    fxModal.classList.remove('open');
    showToast(`✅ Efecto #${editingFxSlot + 1} guardado: ${fxPads[editingFxSlot].label}`);
  });

  // =========================================================================
  // 4. AUTO-DJ QUEUE
  // =========================================================================
  function renderQueue(queue) {
    const el = document.getElementById('queue-list');
    if (!queue.length) {
      el.innerHTML = `<div style="padding:18px 10px;text-align:center;font-size:11px;color:var(--muted);line-height:1.5;">Arrastra canciones aquí o haz <strong>doble clic</strong> con Auto-DJ encendido</div>`;
      return;
    }
    el.innerHTML = queue
      .map(
        (t, idx) => {
          const isCurrent = idx === engine.autoDjCursor;
          return `
      <div class="queue-item ${isCurrent ? 'now-playing' : ''}" draggable="true" data-qidx="${idx}" data-id="${t.id}" title="Arrastra arriba/abajo para reordenar · Doble clic para sonar ahora">
        <span style="color:var(--muted);font-size:10px;flex:0 0 auto;cursor:grab;">${isCurrent ? '▶' : '⋮⋮'}</span>
        <span>${idx + 1}. ${escapeHtml(t.title)} — <em style="color:var(--muted)">${escapeHtml(t.artist)}</em></span>
        <div class="queue-actions">
          <button class="queue-move" data-up="${idx}" title="Subir">▲</button>
          <button class="queue-move" data-down="${idx}" title="Bajar">▼</button>
          <button class="queue-del" data-rm="${idx}" title="Quitar">✕</button>
        </div>
      </div>`;
        }
      )
      .join('');

    el.querySelectorAll('.queue-del').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        engine.removeFromQueue(parseInt(btn.dataset.rm, 10));
      });
    });

    el.querySelectorAll('[data-up]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.up, 10);
        engine.moveQueueItem(idx, idx - 1);
      });
    });

    el.querySelectorAll('[data-down]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.down, 10);
        engine.moveQueueItem(idx, idx + 1);
      });
    });

    el.querySelectorAll('.queue-item').forEach((item) => {
      const idx = parseInt(item.dataset.qidx, 10);

      item.addEventListener('dragstart', (e) => {
        item.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.setData('application/x-ronin-qidx', String(idx));
          e.dataTransfer.setData('text/plain', item.dataset.id);
          e.dataTransfer.effectAllowed = 'move';
        }
      });

      item.addEventListener('dragend', () => {
        item.classList.remove('dragging');
        el.querySelectorAll('.drop-target').forEach((n) => n.classList.remove('drop-target'));
      });

      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        item.classList.add('drop-target');
      });

      item.addEventListener('dragleave', () => {
        item.classList.remove('drop-target');
      });

      item.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        item.classList.remove('drop-target');
        const fromStr = e.dataTransfer?.getData('application/x-ronin-qidx');
        if (fromStr !== '' && fromStr !== undefined) {
          const fromIdx = parseInt(fromStr, 10);
          if (!Number.isNaN(fromIdx)) {
            engine.moveQueueItem(fromIdx, idx);
          }
          return;
        }
        // Or if dropped from library directly onto a specific position in queue, insert right there!
        const trkId = e.dataTransfer?.getData('text/plain');
        const trk = allTracks.find((x) => x.id === trkId);
        if (trk) {
          engine.insertInQueue(idx, trk);
          showToast(`🤖 Insertada en posición #${idx + 1}: ${trk.title}`);
        }
      });

      item.addEventListener('dblclick', () => {
        const trk = engine.autoDjQueue[idx];
        if (!trk) return;
        engine.autoDjCursor = idx;
        renderQueue(engine.autoDjQueue);
        const targetDeck = !engine.deckA.isPlaying ? engine.deckA : !engine.deckB.isPlaying ? engine.deckB : engine.deckA;
        targetDeck.loadTrack(trk).then(() => targetDeck.play());
        showToast(`▶ Sonando en Deck ${targetDeck.id}: ${trk.title}`);
      });
    });
  }
  renderQueue([]);
  engine.on('queueChanged', renderQueue);

  const btnAutoDj = document.getElementById('btn-autodj');
  btnAutoDj.addEventListener('click', () => engine.setAutoDj(!engine.autoDjEnabled));
  engine.on('autoDjState', ({ enabled }) => {
    btnAutoDj.textContent = enabled ? 'ON' : 'OFF';
    btnAutoDj.style.background = enabled ? '#10b981' : '';
    btnAutoDj.style.color = enabled ? '#051b11' : '';
  });

  document.getElementById('autodj-sec').addEventListener('change', (e) => {
    engine.autoDjCrossfadeSec = parseInt(e.target.value, 10) || 8;
  });

  document.getElementById('btn-mix-now').addEventListener('click', () => {
    if (!engine.autoDjQueue.length) {
      showToast('Agrega al menos 1 canción a la cola');
      return;
    }
    if (engine.deckA.isPlaying) engine.triggerAutoMix(engine.deckA, engine.deckB);
    else if (engine.deckB.isPlaying) engine.triggerAutoMix(engine.deckB, engine.deckA);
    else {
      const next = engine.getNextQueueTrack();
      if (next) {
        engine.setCrossfader(-1);
        engine.deckA.loadTrack(next).then(() => engine.deckA.play());
      }
    }
  });

  // =========================================================================
  // 5. LIVE BROADCAST (RADIO NEXO + RADIO EXODUS + ANTI-CONFLICT LOCK)
  // =========================================================================
  const btnOnAir = document.getElementById('btn-onair');
  btnOnAir.addEventListener('click', async () => {
    if (!currentDj || !currentDj.email) {
      applyAuthUI();
      showToast('Inicia sesión para transmitir al aire');
      return;
    }

    if (engine.isBroadcasting) {
      engine.stopBroadcast();
      clearInterval(lockHeartbeatTimer);
      await api.releaseBroadcastLock(currentDj);
      showToast('Transmisión detenida · Cabina libre');
      return;
    }

    // Refresh radio permissions from Supabase and enforce them before going live
    await refreshRadioPermissions();
    const enforcedTargets = {
      nexo: radioPerms.nexo ? activeRadioTargets.nexo : false,
      exodus: radioPerms.exodus ? activeRadioTargets.exodus : false,
      orion: radioPerms.orion ? activeRadioTargets.orion : false,
    };
    if (!enforcedTargets.nexo && !enforcedTargets.exodus && !enforcedTargets.orion) {
      if (radioPerms.nexo) enforcedTargets.nexo = true;
      else if (radioPerms.exodus) enforcedTargets.exodus = true;
      else if (radioPerms.orion) enforcedTargets.orion = true;
      else {
        showToast('⛔ Tu cuenta no tiene permiso para transmitir en ninguna radio.');
        return;
      }
    }

    // Acquire exclusive live lock before connecting so 2 DJs never collide
    const lockRes = await api.acquireBroadcastLock(currentDj);
    if (!lockRes.ok) {
      showToast(`⛔ ${lockRes.error}`);
      return;
    }

    const started = await engine.startBroadcast();
    if (!started) {
      await api.releaseBroadcastLock(currentDj);
      return;
    }

    // Ensure antenna only streams to radios allowed for this DJ (prevents leaking into Exodus/Orion)
    try {
      const targetRes = await api.setBroadcastTargets(enforcedTargets);
      if (targetRes?.ok) updateSimButtons(targetRes.data?.activeTargets || enforcedTargets);
    } catch {}

    clearInterval(lockHeartbeatTimer);
    lockHeartbeatTimer = setInterval(() => {
      if (engine.isBroadcasting && currentDj) {
        api.heartbeatBroadcastLock(currentDj);
      }
    }, 120000); // Every 2 minutes (ultra-low Supabase usage)
  });

  engine.on('broadcastState', ({ active }) => {
    btnOnAir.classList.toggle('live', active);
    document.getElementById('onair-label').textContent = active ? 'AL AIRE · DETENER' : 'TRANSMITIR EN VIVO';
    if (!active) {
      clearInterval(lockHeartbeatTimer);
      if (currentDj) api.releaseBroadcastLock(currentDj);
    }
  });

  engine.on('nowPlayingSynced', (track) => {
    document.getElementById('pill-nowplaying').textContent = `🎵 ${track.title} — ${track.artist}`;
  });

  document.getElementById('sim-ext-btn').textContent = `📡 ${config.externalRadioName || 'Exodus'}`;
  const simExt2Btn = document.getElementById('sim-ext2-btn');
  if (simExt2Btn) simExt2Btn.textContent = `🌌 ${config.external2RadioName || 'Radio Orion'}`;

  let activeRadioTargets = { nexo: true, exodus: false, orion: false };
  let radioPerms = { nexo: true, exodus: false, orion: false };
  const simBtns = document.querySelectorAll('.sim-btn[data-radio]');

  function renderRadioPermissionLabels() {
    const nexoBtn = document.querySelector('.sim-btn[data-radio="nexo"]');
    const extBtn = document.getElementById('sim-ext-btn');
    const ext2Btn = document.getElementById('sim-ext2-btn');
    if (nexoBtn) {
      nexoBtn.textContent = `${radioPerms.nexo ? '🎙️' : '🔒'} Nexo`;
      nexoBtn.classList.toggle('locked', !radioPerms.nexo);
      nexoBtn.title = radioPerms.nexo ? 'Transmitir en Radio Nexo' : 'Sin permiso para Radio Nexo';
    }
    if (extBtn) {
      extBtn.textContent = `${radioPerms.exodus ? '📡' : '🔒'} ${config.externalRadioName || 'Exodus'}`;
      extBtn.classList.toggle('locked', !radioPerms.exodus);
      extBtn.title = radioPerms.exodus ? `Transmitir en ${config.externalRadioName || 'Radio Exodus'}` : 'Sin permiso para esta radio (restringido por admin)';
    }
    if (ext2Btn) {
      ext2Btn.textContent = `${radioPerms.orion ? '🌌' : '🔒'} ${config.external2RadioName || 'Radio Orion'}`;
      ext2Btn.classList.toggle('locked', !radioPerms.orion);
      ext2Btn.title = radioPerms.orion ? `Transmitir en ${config.external2RadioName || 'Radio Orion'}` : 'Sin permiso para esta radio (restringido por admin)';
    }
  }

  function updateSimButtons(targets) {
    if (targets) activeRadioTargets = { ...activeRadioTargets, ...targets };
    simBtns.forEach((b) => {
      const r = b.dataset.radio;
      const allowed = Boolean(radioPerms[r]);
      b.classList.remove('active', 'active-ext', 'active-orion', 'active-both');
      if (allowed && activeRadioTargets[r]) {
        if (r === 'exodus') b.classList.add('active-ext');
        else if (r === 'orion') b.classList.add('active-orion');
        else b.classList.add('active');
      }
    });
  }

  async function refreshRadioPermissions() {
    if (!currentDj || !currentDj.email) {
      radioPerms = { nexo: true, exodus: false, orion: false };
      renderRadioPermissionLabels();
      updateSimButtons();
      return;
    }
    try {
      const res = await api.getRadioPermissions(currentDj);
      if (res?.ok && res.permissions) {
        radioPerms = res.permissions;
      }
    } catch {}
    renderRadioPermissionLabels();
    updateSimButtons();
  }

  renderRadioPermissionLabels();
  updateSimButtons(activeRadioTargets);
  refreshRadioPermissions();

  simBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.radio;
      if (!radioPerms[key]) {
        showToast('🔒 No tienes permiso para transmitir en esa radio');
        return;
      }
      const next = {
        nexo: radioPerms.nexo ? activeRadioTargets.nexo : false,
        exodus: radioPerms.exodus ? activeRadioTargets.exodus : false,
        orion: radioPerms.orion ? activeRadioTargets.orion : false,
        [key]: !activeRadioTargets[key],
      };
      if (!next.nexo && !next.exodus && !next.orion) {
        showToast('Debe quedar al menos 1 radio activa');
        return;
      }
      const res = await api.setBroadcastTargets(next);
      if (res.ok) {
        updateSimButtons(res.data?.activeTargets || next);
        const onList = [];
        if (activeRadioTargets.nexo) onList.push('Radio Nexo');
        if (activeRadioTargets.exodus) onList.push(config.externalRadioName || 'Radio Exodus');
        if (activeRadioTargets.orion) onList.push(config.external2RadioName || 'Radio Orion');
        showToast(`📡 Transmitiendo en: ${onList.join(' + ')}`);
      } else {
        showToast('Enciende la antena primero para cambiar radios');
      }
    });
  });

  let streamAudioListeners = 0;

  async function pollBridge() {
    const res = await api.getBridgeStatus();
    const pill = document.getElementById('pill-antenna');
    const txt = document.getElementById('antenna-text');
    if (res.ok && res.data && res.data.status === 'online') {
      pill.classList.remove('offline');
      pill.classList.add('online');
      txt.textContent = `Antena Online (${res.data.bitrate || 128}k)`;
      streamAudioListeners = Number(res.data.listenersCount || 0);
      if (typeof renderOnlineListenersUI === 'function') renderOnlineListenersUI();
      if (res.data.activeTargets) {
        updateSimButtons(res.data.activeTargets);
      } else if (res.data.broadcastTarget) {
        updateSimButtons({
          nexo: res.data.broadcastTarget !== 'external',
          exodus: res.data.broadcastTarget === 'external' || res.data.broadcastTarget === 'both',
        });
      }
    } else {
      pill.classList.remove('online');
      pill.classList.add('offline');
      txt.textContent = 'Antena Apagada';
      streamAudioListeners = 0;
      if (typeof renderOnlineListenersUI === 'function') renderOnlineListenersUI();
    }
  }
  pollBridge();
  setInterval(pollBridge, 4000);

  // =========================================================================
  // 5A-2. REAL-TIME ONLINE LISTENERS (SUPABASE REALTIME PRESENCE)
  // =========================================================================
  const listenersPill = document.getElementById('pill-listeners');
  const listenersCountText = document.getElementById('listeners-count-text');
  const listenersModal = document.getElementById('listeners-modal');
  const listenersModalList = document.getElementById('listeners-modal-list');
  const listenersModalSub = document.getElementById('listeners-modal-sub');
  const presenceMap = new Map(); // key -> { user_name, is_dj, joined_at }

  function renderOnlineListenersUI() {
    const allPresent = Array.from(presenceMap.values());
    const webListeners = allPresent.filter((u) => !u.is_dj);
    const totalShown = Math.max(webListeners.length, streamAudioListeners);

    if (listenersCountText) {
      listenersCountText.textContent = String(totalShown);
    }
    if (listenersModalSub) {
      listenersModalSub.textContent = `${webListeners.length} en radionexo.co · ${streamAudioListeners} escuchando audio HD`;
    }
    if (!listenersModalList) return;

    if (!allPresent.length) {
      listenersModalList.innerHTML = `<div style="padding:22px 10px;text-align:center;font-size:12px;color:var(--muted);">Aún no hay oyentes conectados en la web en este instante.</div>`;
      return;
    }

    const sorted = [...allPresent].sort((a, b) => (a.is_dj === b.is_dj ? 0 : a.is_dj ? -1 : 1));
    listenersModalList.innerHTML = sorted
      .map((u) => {
        const letter = (u.user_name || 'O').replace(/^[^\p{L}\p{N}]+/u, '').slice(0, 1).toUpperCase() || 'O';
        const badge = u.is_dj
          ? `<span style="font-size:9px;padding:2px 6px;border-radius:99px;background:rgba(229,180,95,0.2);color:var(--gold);border:1px solid rgba(229,180,95,0.4);font-weight:800;">CABINA</span>`
          : `<span style="font-size:9px;padding:2px 6px;border-radius:99px;background:rgba(16,185,129,0.15);color:#34d399;border:1px solid rgba(16,185,129,0.35);font-weight:700;">● EN LÍNEA</span>`;
        return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid var(--border);">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <div style="width:28px;height:28px;border-radius:50%;background:${u.is_dj ? 'var(--gold)' : 'rgba(229,180,95,0.15)'};color:${u.is_dj ? '#090a0d' : 'var(--gold)'};display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;flex-shrink:0;">
              ${u.is_dj ? '🎧' : escapeHtml(letter)}
            </div>
            <span style="font-size:12px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(u.user_name || 'Oyente')}</span>
          </div>
          ${badge}
        </div>`;
      })
      .join('');
  }

  if (listenersPill && listenersModal) {
    listenersPill.addEventListener('click', () => {
      renderOnlineListenersUI();
      listenersModal.classList.add('open');
    });
    document.getElementById('btn-close-listeners-modal')?.addEventListener('click', () => {
      listenersModal.classList.remove('open');
    });
    listenersModal.addEventListener('click', (e) => {
      if (e.target === listenersModal) listenersModal.classList.remove('open');
    });
  }

  function connectSupabasePresence() {
    if (!config?.supabaseUrl || !config?.supabaseKey) return;
    const wsBase = config.supabaseUrl.replace(/^https:\/\//i, 'wss://').replace(/\/+$/, '');
    const wsUrl = `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(config.supabaseKey)}&vsn=1.0.0`;
    let ws = null;
    let hbTimer = null;
    let refId = 1;

    const open = () => {
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setTimeout(open, 6000);
        return;
      }

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            topic: 'realtime:nexo_global_realtime',
            event: 'phx_join',
            payload: {
              config: {
                broadcast: { ack: false, self: false },
                presence: { key: 'djnexo_console', enabled: true },
                postgres_changes: [],
              },
              access_token: config.supabaseKey,
            },
            ref: String(refId++),
          })
        );
        clearInterval(hbTimer);
        hbTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(refId++) }));
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.event === 'presence_state' && msg.payload) {
            presenceMap.clear();
            for (const [k, v] of Object.entries(msg.payload)) {
              const meta = v?.metas?.[0];
              if (meta) {
                presenceMap.set(k, {
                  user_name: meta.user_name || 'Oyente',
                  is_dj: Boolean(meta.is_dj),
                  joined_at: meta.joined_at || '',
                });
              }
            }
            renderOnlineListenersUI();
          } else if (msg.event === 'presence_diff' && msg.payload) {
            if (msg.payload.joins) {
              for (const [k, v] of Object.entries(msg.payload.joins)) {
                const meta = v?.metas?.[0];
                if (meta) {
                  presenceMap.set(k, {
                    user_name: meta.user_name || 'Oyente',
                    is_dj: Boolean(meta.is_dj),
                    joined_at: meta.joined_at || '',
                  });
                }
              }
            }
            if (msg.payload.leaves) {
              for (const k of Object.keys(msg.payload.leaves)) {
                presenceMap.delete(k);
              }
            }
            renderOnlineListenersUI();
          }
        } catch {}
      };

      ws.onclose = () => {
        clearInterval(hbTimer);
        setTimeout(open, 5000);
      };
      ws.onerror = () => {
        try { ws.close(); } catch {}
      };
    };

    open();
  }
  connectSupabasePresence();

  // =========================================================================
  // 5B. LIVE RADIO NEXO CHAT + SONG REQUESTS + PUSH ALERT IN DJ NEXO
  // =========================================================================
  const btnPushLive = document.getElementById('btn-push-live');
  if (btnPushLive) {
    btnPushLive.addEventListener('click', async () => {
      btnPushLive.disabled = true;
      const oldTxt = btnPushLive.textContent;
      btnPushLive.textContent = '⏳...';
      const djLabel = currentDj?.name || 'DJ NEXO';
      const nowPlayingTxt = document.getElementById('pill-nowplaying')?.textContent?.replace(/^[^\p{L}\p{N}]+/u, '').trim() || '';
      const cleanShow = nowPlayingTxt && !/en espera/i.test(nowPlayingTxt) ? nowPlayingTxt : '';
      const res = await api.sendLivePushAlert(djLabel, cleanShow);
      btnPushLive.disabled = false;
      btnPushLive.textContent = oldTxt;
      if (res?.ok) {
        showToast(`🔔 Alerta Push enviada a ${res.sent ?? 0} celulares`);
      } else {
        showToast('No se pudo enviar la notificación Push');
      }
    });
  }

  const tabAutoDj = document.getElementById('tab-autodj');
  const tabChat = document.getElementById('tab-chat');
  const tabRequests = document.getElementById('tab-requests');
  const viewAutoDj = document.getElementById('view-autodj');
  const viewChat = document.getElementById('view-chat');
  const viewRequests = document.getElementById('view-requests');
  const chatMessagesEl = document.getElementById('chat-messages');
  const chatUnreadBadge = document.getElementById('chat-unread-badge');
  const requestsListEl = document.getElementById('requests-list');
  const reqPendingBadge = document.getElementById('req-pending-badge');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');

  let activeRightTab = 'autodj';
  let lastSeenChatId = null;
  let unreadChatCount = 0;

  function switchRightTab(tab) {
    activeRightTab = tab;
    tabAutoDj.classList.toggle('active', tab === 'autodj');
    tabChat.classList.toggle('active', tab === 'chat');
    if (tabRequests) tabRequests.classList.toggle('active', tab === 'requests');
    viewAutoDj.classList.toggle('hidden', tab !== 'autodj');
    viewChat.classList.toggle('hidden', tab !== 'chat');
    if (viewRequests) viewRequests.classList.toggle('hidden', tab !== 'requests');
    if (tab === 'chat') {
      unreadChatCount = 0;
      chatUnreadBadge.classList.add('hidden');
      chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
    }
    if (tab === 'requests') {
      pollSongRequests();
    }
  }

  tabAutoDj.addEventListener('click', () => switchRightTab('autodj'));
  if (tabRequests) tabRequests.addEventListener('click', () => switchRightTab('requests'));

  let cachedVoiceNotes = [];

  async function pollSongRequests() {
    if (!requestsListEl) return;
    const [reqRes, vnRes] = await Promise.all([api.getSongRequests(), api.getVoiceNotes()]);
    const reqs = reqRes?.ok ? reqRes.requests || [] : [];
    const voiceNotes = vnRes?.ok ? vnRes.notes || [] : [];
    cachedVoiceNotes = voiceNotes;

    const pendingReqs = reqs.filter((r) => r.status === 'pending');
    const unplayedVoices = voiceNotes.filter((v) => !v.played);
    const totalBadge = pendingReqs.length + unplayedVoices.length;

    if (reqPendingBadge) {
      if (totalBadge > 0) {
        reqPendingBadge.textContent = String(totalBadge);
        reqPendingBadge.classList.remove('hidden');
      } else {
        reqPendingBadge.classList.add('hidden');
      }
    }

    const visibleReqs = reqs.filter((r) => r.status !== 'discarded').slice(0, 18);
    if (!voiceNotes.length && !visibleReqs.length) {
      requestsListEl.innerHTML = `<div style="padding:18px 10px;text-align:center;font-size:11px;color:var(--muted);">No hay saludos de voz ni pedidos pendientes.</div>`;
      return;
    }

    const voiceHtml = voiceNotes.length
      ? `<div style="font-size:10px;font-weight:800;color:var(--gold);letter-spacing:0.08em;padding:2px 4px 4px;text-transform:uppercase;">🎙️ Saludos de Voz (${voiceNotes.length})</div>` +
        voiceNotes
          .map((v) => {
            const isPlayed = Boolean(v.played);
            return `
            <div class="chat-msg ${isPlayed ? '' : 'dj'}" style="opacity:${isPlayed ? '0.62' : '1'};border-left:3px solid ${isPlayed ? '#64748b' : '#10b981'};">
              <div class="chat-author">
                <span>🎙️ ${escapeHtml(v.senderName || 'Oyente')}</span>
                <span class="chat-time">${v.durationSec || 5}s ${isPlayed ? '· ✓ Salió' : '· Nuevo'}</span>
              </div>
              ${v.note ? `<div style="font-size:10px;color:#fcd34d;font-style:italic;margin-bottom:4px;">"${escapeHtml(v.note)}"</div>` : ''}
              <div style="display:flex;gap:4px;margin-top:4px;flex-wrap:wrap;">
                <button class="load-btn" data-vn-cue="${v.id}" title="Pre-escucha privada solo en tus audífonos (NO sale al aire)">🎧 Escuchar</button>
                <button class="load-btn q" data-vn-air="${v.id}" title="Poner al aire (baja la música automáticamente)">📡 AL AIRE</button>
                <button class="load-btn rm" data-vn-del="${v.id}" title="Eliminar nota de voz">✕</button>
              </div>
            </div>`;
          })
          .join('')
      : '';

    const reqHtml = visibleReqs.length
      ? `<div style="font-size:10px;font-weight:800;color:var(--muted);letter-spacing:0.08em;padding:${voiceNotes.length ? '8px' : '2px'} 4px 4px;text-transform:uppercase;">🎵 Pedidos Musicales (${visibleReqs.length})</div>` +
        visibleReqs
          .map((r) => {
            const isPlayed = r.status === 'played';
            return `
            <div class="chat-msg ${isPlayed ? '' : 'dj'}" style="opacity:${isPlayed ? '0.55' : '1'};">
              <div class="chat-author">
                <span>🎵 ${escapeHtml(r.song_title || '')}</span>
                <span class="chat-time">${isPlayed ? '✓ Sonó' : 'Pendiente'}</span>
              </div>
              <div style="font-size:10px;color:var(--muted);margin-bottom:3px;">
                ${escapeHtml(r.artist || '')} · Pedido por <strong style="color:#fff;">${escapeHtml(r.name || 'Oyente')}</strong>
              </div>
              ${r.dedication ? `<div style="font-size:10px;font-style:italic;color:#fcd34d;margin-bottom:4px;">"${escapeHtml(r.dedication)}"</div>` : ''}
              <div style="display:flex;gap:4px;margin-top:4px;">
                <button class="load-btn" data-req-search="${escapeHtml(r.song_title || '')}" title="Buscar esta canción en tu biblioteca">🔍 Buscar</button>
                ${!isPlayed ? `<button class="load-btn q" data-req-done="${r.id}" title="Marcar como reproducida">✓ Sonó</button>` : ''}
                <button class="load-btn rm" data-req-del="${r.id}" title="Descartar pedido">✕</button>
              </div>
            </div>`;
          })
          .join('')
      : '';

    requestsListEl.innerHTML = voiceHtml + reqHtml;

    requestsListEl.querySelectorAll('[data-vn-cue]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const vn = cachedVoiceNotes.find((x) => x.id === btn.dataset.vnCue);
        if (!vn) return;
        const ok = await engine.playVoiceNote(vn.audioDataUrl, 'cue');
        if (ok) showToast(`🎧 Pre-escuchando saludo de ${vn.senderName} (solo audífonos)`);
      });
    });

    requestsListEl.querySelectorAll('[data-vn-air]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const vn = cachedVoiceNotes.find((x) => x.id === btn.dataset.vnAir);
        if (!vn) return;
        const ok = await engine.playVoiceNote(vn.audioDataUrl, 'onair');
        if (ok) {
          showToast(`📡 Saludo de ${vn.senderName} AL AIRE (música atenuada automáticamente)`);
          await api.markVoiceNotePlayed(vn.id);
          pollSongRequests();
        }
      });
    });

    requestsListEl.querySelectorAll('[data-vn-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api.deleteVoiceNote(btn.dataset.vnDel);
        showToast('🗑 Saludo de voz eliminado');
        pollSongRequests();
      });
    });

    requestsListEl.querySelectorAll('[data-req-search]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.reqSearch || '';
        const searchEl = document.getElementById('search-input');
        if (searchEl) {
          selectedPlaylistId = null;
          selectedFolder = 'TODAS';
          searchQuery = q;
          searchEl.value = q;
          renderPlaylists();
          renderFolders();
          renderTracks();
          showToast(`🔍 Buscando en biblioteca: ${q}`);
        }
      });
    });

    requestsListEl.querySelectorAll('[data-req-done]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api.updateRequestStatus(btn.dataset.reqDone, 'played');
        showToast('✅ Pedido marcado como reproducido');
        pollSongRequests();
      });
    });

    requestsListEl.querySelectorAll('[data-req-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api.updateRequestStatus(btn.dataset.reqDel, 'discarded');
        pollSongRequests();
      });
    });
  }
  pollSongRequests();
  setInterval(pollSongRequests, 7000);
  tabChat.addEventListener('click', () => switchRightTab('chat'));

  async function pollLiveChat() {
    const res = await api.getChatMessages();
    if (!res.ok || !Array.isArray(res.messages)) return;
    const msgs = res.messages;
    const newestId = msgs.length ? msgs[msgs.length - 1].id : null;

    if (newestId && lastSeenChatId && newestId !== lastSeenChatId && activeRightTab !== 'chat') {
      const lastIdx = msgs.findIndex((m) => m.id === lastSeenChatId);
      const added = lastIdx >= 0 ? msgs.length - 1 - lastIdx : 1;
      unreadChatCount += Math.max(1, added);
      chatUnreadBadge.textContent = String(unreadChatCount);
      chatUnreadBadge.classList.remove('hidden');
    }
    if (newestId) lastSeenChatId = newestId;

    const wasAtBottom =
      chatMessagesEl.scrollHeight - chatMessagesEl.scrollTop - chatMessagesEl.clientHeight < 60;

    if (!msgs.length) {
      chatMessagesEl.innerHTML = `<div style="padding:18px 10px;text-align:center;font-size:11px;color:var(--muted);">Aún no hay mensajes en el chat en vivo.</div>`;
    } else {
      chatMessagesEl.innerHTML = msgs
        .map((m) => {
          const time = m.created_at
            ? new Date(m.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })
            : '';
          return `
          <div class="chat-msg ${m.is_dj ? 'dj' : ''}">
            <div class="chat-author">
              <span>${escapeHtml(m.user_name || 'Oyente')}</span>
              <span class="chat-time">${time}</span>
            </div>
            <div>${escapeHtml(m.message || '')}</div>
          </div>`;
        })
        .join('');
      if (wasAtBottom || activeRightTab === 'chat') {
        chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
      }
    }
  }

  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const txt = chatInput.value.trim();
    if (!txt) return;
    chatInput.value = '';
    const djLabel = currentDj?.name ? `🎧 ${currentDj.name}` : '🎧 DJ NEXO';
    const res = await api.sendChatMessage(djLabel, txt);
    if (res.ok) {
      await pollLiveChat();
    } else {
      showToast('No se pudo enviar el mensaje al chat');
    }
  });

  pollLiveChat();
  setInterval(pollLiveChat, 5000);

  // =========================================================================
  // 6. AUDIO DEVICES, HEADPHONES CUE & MIDI SETTINGS MODAL
  // =========================================================================
  const modal = document.getElementById('settings-modal');
  const openAudioModal = async () => {
    modal.classList.add('open');
    await populateAudioDevices();
  };
  document.getElementById('btn-midi-status').addEventListener('click', openAudioModal);
  document.getElementById('btn-mic-cfg').addEventListener('click', openAudioModal);
  djBadge.addEventListener('click', openAudioModal);
  document.getElementById('btn-refresh-devices').addEventListener('click', async () => {
    await populateAudioDevices();
    showToast('🔄 Lista de micrófonos y audífonos actualizada');
  });
  document.getElementById('btn-close-modal').addEventListener('click', () => {
    engine.midiLearnAction = null;
    modal.classList.remove('open');
  });

  async function populateAudioDevices() {
    try {
      // Request audio permission briefly so Windows/Electron reveals real device names & IDs
      try {
        const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        tempStream.getTracks().forEach((t) => t.stop());
      } catch {}

      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((d) => d.kind === 'audioinput' && d.deviceId);
      const outs = devices.filter((d) => d.kind === 'audiooutput' && d.deviceId);

      const micSel = document.getElementById('select-mic');
      if (!mics.length) {
        micSel.innerHTML = `<option value="">No se detectaron micrófonos</option>`;
      } else {
        micSel.innerHTML = mics
          .map(
            (m, i) =>
              `<option value="${escapeHtml(m.deviceId)}">${escapeHtml(
                m.label || `Micrófono ${i + 1}`
              )}</option>`
          )
          .join('');
        if (selectedMicId && mics.some((m) => m.deviceId === selectedMicId)) {
          micSel.value = selectedMicId;
        } else {
          selectedMicId = mics[0].deviceId;
          micSel.value = selectedMicId;
        }
      }

      micSel.onchange = async () => {
        selectedMicId = micSel.value;
        localStorage.setItem('ronindj_mic_id', selectedMicId);
        const label = micSel.options[micSel.selectedIndex]?.text || 'Micrófono';
        await engine.setMicDevice(selectedMicId);
        showToast(`🎙️ Micrófono seleccionado: ${label}`);
      };

      const cueSel = document.getElementById('select-cue-out');
      if (!outs.length) {
        cueSel.innerHTML = `<option value="">Salida predeterminada</option>`;
      } else {
        cueSel.innerHTML = outs
          .map(
            (o, i) =>
              `<option value="${escapeHtml(o.deviceId)}">${escapeHtml(
                o.label || `Salida ${i + 1}`
              )}</option>`
          )
          .join('');
        if (selectedCueOutId && outs.some((o) => o.deviceId === selectedCueOutId)) {
          cueSel.value = selectedCueOutId;
        }
      }

      cueSel.onchange = async () => {
        selectedCueOutId = cueSel.value;
        localStorage.setItem('ronindj_cue_out_id', selectedCueOutId);
        const ok = await engine.setCueOutputDevice(selectedCueOutId);
        showToast(ok ? '🎧 Salida de audífonos (Cue) actualizada' : 'No se pudo cambiar salida Cue');
      };
    } catch (err) {
      console.error('Error enumerating devices:', err);
    }
  }

  engine.on('midiDevices', (names) => {
    document.getElementById('midi-device-list').textContent = names.length
      ? `✅ Conectado: ${names.join(', ')}`
      : 'Ningún controlador MIDI USB conectado (conecta tu Pioneer/Numark/Hercules para activarlo).';
  });
  engine.on('midiLearned', ({ action }) => {
    showToast(`🎹 MIDI asignado correctamente a: ${action}`);
  });
  engine.initMidi();

  document.querySelectorAll('[data-learn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.midiLearnAction = btn.dataset.learn;
      showToast(`Mueve un botón o fader en tu controlador MIDI para "${btn.textContent}"...`);
    });
  });

  // =========================================================================
  // 7. OPTIMIZED ANIMATION LOOP (OFFSCREEN WAVEFORM CACHE + ZERO IDLE DOM WRITES)
  // =========================================================================
  function buildWaveformCache(deck, w, h, color) {
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d');
    const peaks = deck.peaks;
    const mid = h / 2;

    if (peaks && peaks.length) {
      const barW = w / peaks.length;
      for (let i = 0; i < peaks.length; i++) {
        const amp = Math.max(2, peaks[i] * (h * 0.44));
        const x = i * barW;
        octx.fillStyle = color;
        octx.fillRect(x, mid - amp, Math.max(1, barW - 0.6), amp * 2);
      }
    } else {
      octx.fillStyle = 'rgba(255,255,255,0.12)';
      octx.fillRect(0, mid - 1, w, 2);
    }
    return off;
  }

  function drawWaveform(deck, canvas, color) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(100, Math.floor(rect.width));
    const h = Math.max(40, Math.floor(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      waveCache[deck.id] = null;
    }

    if (!waveCache[deck.id] || waveCache[deck.id].w !== w) {
      waveCache[deck.id] = {
        w,
        played: buildWaveformCache(deck, w, h, color),
        unplayed: buildWaveformCache(deck, w, h, 'rgba(255,255,255,0.22)'),
      };
    }

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    // Loop region highlight
    if (deck.loop.active && deck.duration > 0) {
      const lx1 = (deck.loop.start / deck.duration) * w;
      const lx2 = (deck.loop.end / deck.duration) * w;
      ctx.fillStyle = 'rgba(14, 165, 233, 0.25)';
      ctx.fillRect(lx1, 0, Math.max(2, lx2 - lx1), h);
    }

    const progress = deck.duration > 0 ? deck.currentTime / deck.duration : 0;
    const px = Math.floor(progress * w);

    // Blit cached unplayed waveform, then clip & blit played colored waveform (10x faster than 320 fillRects!)
    ctx.drawImage(waveCache[deck.id].unplayed, 0, 0);
    if (px > 0) {
      ctx.drawImage(waveCache[deck.id].played, 0, 0, px, h, 0, 0, px, h);
    }

    // Visual & Draggable IN / OUT Trim lines (leading & trailing dead-air markers)
    if (deck.duration > 0) {
      const trimS = Math.max(0, deck.trimStart || 0);
      const trimE = deck.trimEnd > 0 && deck.trimEnd <= deck.duration ? deck.trimEnd : deck.duration;
      const sx = Math.max(2, (trimS / deck.duration) * w);
      const ex = Math.min(w - 2, (trimE / deck.duration) * w);

      // Leading trimmed zone + draggable IN handle
      if (trimS > 0.2) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
        ctx.fillRect(0, 0, sx, h);
      }
      ctx.fillStyle = '#fb7185';
      ctx.fillRect(sx - 1, 0, 2, h);
      // Top handle triangle for IN
      ctx.beginPath();
      ctx.moveTo(sx - 1, 0);
      ctx.lineTo(sx + 8, 0);
      ctx.lineTo(sx - 1, 9);
      ctx.closePath();
      ctx.fill();

      // Trailing trimmed zone + draggable OUT handle
      if (trimE < deck.duration - 0.2) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
        ctx.fillRect(ex, 0, w - ex, h);
      }
      ctx.fillStyle = '#fb7185';
      ctx.fillRect(ex - 1, 0, 2, h);
      // Top handle triangle for OUT
      ctx.beginPath();
      ctx.moveTo(ex + 1, 0);
      ctx.lineTo(ex - 8, 0);
      ctx.lineTo(ex + 1, 9);
      ctx.closePath();
      ctx.fill();
    }

    // Hot Cue markers
    if (deck.duration > 0) {
      deck.hotCues.forEach((c) => {
        if (c === null) return;
        const cx = (c / deck.duration) * w;
        ctx.fillStyle = '#e5b45f';
        ctx.fillRect(cx - 1, 0, 2, h);
      });
    }

    // Playhead
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px - 1, 0, 2, h);
  }

  const canvasA = document.getElementById('wave-A');
  const canvasB = document.getElementById('wave-B');
  const jogAEl = document.getElementById('jog-A');
  const jogBEl = document.getElementById('jog-B');
  const deckCardA = document.getElementById('deck-A');
  const deckCardB = document.getElementById('deck-B');
  const timeAEl = document.getElementById('time-A');
  const timeBEl = document.getElementById('time-B');
  const vuAEl = document.getElementById('vu-A');
  const vuBEl = document.getElementById('vu-B');
  const vuMEl = document.getElementById('vu-M');
  const modalMicVuEl = document.getElementById('modal-mic-vu');

  let frameCounter = 0;

  function updateDeckTime(deck, el) {
    const rem = Math.max(0, deck.duration - deck.currentTime);
    const txt = showRemaining[deck.id]
      ? `-${fmtTime(rem)} / ${fmtTime(deck.duration)}`
      : `${fmtTime(deck.currentTime)} / ${fmtTime(deck.duration)}`;
    if (lastTimeText[deck.id] !== txt) {
      lastTimeText[deck.id] = txt;
      el.textContent = txt;
      el.classList.toggle('ending-soon', deck.isPlaying && deck.duration > 25 && rem <= 20);
    }
  }

  function animate() {
    frameCounter++;
    // Draw waveforms at 30fps (or every frame when playing) to keep CPU ultra-low
    if (frameCounter % 2 === 0) {
      drawWaveform(engine.deckA, canvasA, '#38bdf8');
      drawWaveform(engine.deckB, canvasB, '#f43f5e');
      vuAEl.style.height = `${engine.deckA.getVuLevel()}%`;
      vuBEl.style.height = `${engine.deckB.getVuLevel()}%`;
      vuMEl.style.height = `${engine.getMasterVu()}%`;
      if (modalMicVuEl && modal.classList.contains('open')) {
        modalMicVuEl.style.width = `${engine.getMicVu()}%`;
      }
    }

    updateDeckTime(engine.deckA, timeAEl);
    updateDeckTime(engine.deckB, timeBEl);

    // Highlight active ON-AIR deck(s)
    deckCardA.classList.toggle('on-air', engine.deckA.isPlaying && engine.crossfader < 0.85);
    deckCardB.classList.toggle('on-air', engine.deckB.isPlaying && engine.crossfader > -0.85);

    if (engine.deckA.isPlaying) {
      jogAngle.A = (jogAngle.A + 1.8 * engine.deckA.audio.playbackRate) % 360;
      jogAEl.style.transform = `rotate(${jogAngle.A}deg)`;
    }
    if (engine.deckB.isPlaying) {
      jogAngle.B = (jogAngle.B + 1.8 * engine.deckB.audio.playbackRate) % 360;
      jogBEl.style.transform = `rotate(${jogAngle.B}deg)`;
    }

    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);

  // Smart DJ Suggestions + Live Anti-Dead-Air toggle
  function renderSuggestions(list) {
    const el = document.getElementById('suggestions-list');
    if (!el) return;
    if (!list || !list.length) {
      el.innerHTML = `<div style="padding:6px;text-align:center;font-size:10px;color:var(--muted);">Carga música para ver sugerencias</div>`;
      return;
    }
    el.innerHTML = list
      .map(
        (t) => `
      <div class="sugg-item" title="${escapeHtml(t.title)} — ${escapeHtml(t.artist)} (${escapeHtml(t.genre.replace(/_/g, ' '))})">
        <span class="sugg-text">✨ ${escapeHtml(t.title)} <em style="color:var(--muted)">· ${escapeHtml(t.artist)}</em></span>
        <div style="display:flex;gap:3px;flex-shrink:0;">
          <button class="load-btn q" data-sugg-q="${t.id}" title="Agregar a cola Auto-DJ">+</button>
          <button class="load-btn" data-sugg-mix="${t.id}" title="Mezclar ahora">▶</button>
        </div>
      </div>`
      )
      .join('');

    el.querySelectorAll('[data-sugg-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const trk = allTracks.find((x) => x.id === btn.dataset.suggQ);
        if (trk) {
          engine.addToQueue(trk);
          showToast(`+ Cola: ${trk.title}`);
          renderSuggestions(engine.getSmartSuggestions(4));
        }
      });
    });

    el.querySelectorAll('[data-sugg-mix]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const trk = allTracks.find((x) => x.id === btn.dataset.suggMix);
        if (!trk) return;
        if (engine.deckA.isPlaying) engine.triggerAutoMixWithTrack(engine.deckA, engine.deckB, trk);
        else if (engine.deckB.isPlaying) engine.triggerAutoMixWithTrack(engine.deckB, engine.deckA, trk);
        else engine.deckA.loadTrack(trk).then(() => engine.deckA.play());
      });
    });
  }

  engine.on('suggestionsUpdated', renderSuggestions);
  engine.on('deckLoaded', () => renderSuggestions(engine.getSmartSuggestions(4)));

  document.getElementById('btn-refresh-sugg').addEventListener('click', () => {
    renderSuggestions(engine.getSmartSuggestions(4));
  });

  const btnNeverSilence = document.getElementById('btn-never-silence');
  btnNeverSilence.addEventListener('click', () => {
    engine.neverSilenceLive = !engine.neverSilenceLive;
    btnNeverSilence.style.background = engine.neverSilenceLive ? 'rgba(16,185,129,0.2)' : '';
    btnNeverSilence.style.color = engine.neverSilenceLive ? '#34d399' : 'var(--muted)';
    btnNeverSilence.style.borderColor = engine.neverSilenceLive ? 'rgba(16,185,129,0.4)' : '';
    showToast(
      engine.neverSilenceLive
        ? '🛡️ Anti-Silencio EN VIVO activado (nunca quedará sin música)'
        : 'Anti-Silencio desactivado'
    );
  });

  // Initial library scan + restore saved Auto-DJ playlist automatically
  await loadLibrary(currentMusicDir);
  engine.restoreQueue(allTracks);

  // =========================================================================
  // 8. RESIZABLE SPLIT PANELS (GÉNEROS | BIBLIOTECA | AUTO-DJ)
  // =========================================================================
  const panelGenres = document.getElementById('panel-genres');
  const panelAutodj = document.getElementById('panel-autodj');
  const resizerLeft = document.getElementById('resizer-left');
  const resizerRight = document.getElementById('resizer-right');

  const DEFAULT_GENRES_W = 210;
  const DEFAULT_AUTODJ_W = 290;

  function applySavedPanelWidths() {
    try {
      const saved = JSON.parse(localStorage.getItem('ronindj_panel_widths_v1') || 'null');
      if (saved) {
        if (saved.genres) panelGenres.style.width = `${Math.max(140, Math.min(440, saved.genres))}px`;
        if (saved.autodj) panelAutodj.style.width = `${Math.max(200, Math.min(600, saved.autodj))}px`;
      }
    } catch {}
  }
  applySavedPanelWidths();

  function savePanelWidths() {
    try {
      localStorage.setItem(
        'ronindj_panel_widths_v1',
        JSON.stringify({
          genres: Math.round(panelGenres.getBoundingClientRect().width),
          autodj: Math.round(panelAutodj.getBoundingClientRect().width),
        })
      );
    } catch {}
  }

  function bindResizer(handleEl, panelEl, direction, minW, maxW, defaultW) {
    let dragging = false;
    let startX = 0;
    let startW = 0;

    handleEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startW = panelEl.getBoundingClientRect().width;
      handleEl.classList.add('active');
      document.body.style.cursor = 'col-resize';
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const nextW = Math.max(minW, Math.min(maxW, startW + dx * direction));
      panelEl.style.width = `${Math.round(nextW)}px`;
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      handleEl.classList.remove('active');
      document.body.style.cursor = '';
      savePanelWidths();
    });

    handleEl.addEventListener('dblclick', () => {
      panelEl.style.width = `${defaultW}px`;
      savePanelWidths();
    });
  }

  bindResizer(resizerLeft, panelGenres, 1, 140, 440, DEFAULT_GENRES_W);
  bindResizer(resizerRight, panelAutodj, -1, 200, 600, DEFAULT_AUTODJ_W);

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
})();
