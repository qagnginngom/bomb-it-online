/**
 * Bomb It! Online - Multiplayer Client & Input Controller
 */

(() => {
  const screens = {
    menu: document.getElementById("screen-menu"),
    lobby: document.getElementById("screen-lobby"),
    game: document.getElementById("screen-game"),
  };

  const els = {
    nameInput: document.getElementById("input-name"),
    roomCodeInput: document.getElementById("input-room-code"),
    menuError: document.getElementById("menu-error"),
    btnCreateRoom: document.getElementById("btn-create-room"),
    btnJoinRoom: document.getElementById("btn-join-room"),
    btnLocal2P: document.getElementById("btn-local-2p"),
    btnSolo: document.getElementById("btn-solo"),
    menuMap: document.getElementById("menu-map-select"),
    menuMode: document.getElementById("menu-mode-select"),

    lobbyCode: document.getElementById("lobby-code"),
    btnCopyLink: document.getElementById("btn-copy-link"),
    btnLeaveLobby: document.getElementById("btn-leave-lobby"),
    lobbyPlayers: document.getElementById("lobby-players"),
    colorDots: document.getElementById("color-dots"),
    lobbyMap: document.getElementById("lobby-map-select"),
    lobbyMode: document.getElementById("lobby-mode-select"),
    lobbyBot: document.getElementById("lobby-bot-select"),
    btnStartGame: document.getElementById("btn-start-game"),
    lobbyWaitMsg: document.getElementById("lobby-wait-msg"),

    hudLeft: document.getElementById("hud-left"),
    hudRight: document.getElementById("hud-right"),
    hudTimer: document.getElementById("hud-timer"),
    hudBanner: document.getElementById("hud-banner"),
    canvas: document.getElementById("game-canvas"),
    controlsHint: document.getElementById("controls-hint"),
    btnExitGame: document.getElementById("btn-exit-game"),

    overlayGameOver: document.getElementById("overlay-gameover"),
    resultTitle: document.getElementById("result-title"),
    resultReason: document.getElementById("result-reason"),
    resultScoreboard: document.getElementById("result-scoreboard"),
    btnRematch: document.getElementById("btn-rematch"),
    btnBackLobby: document.getElementById("btn-back-lobby"),

    btnSfx: document.getElementById("btn-sfx"),
    btnBgm: document.getElementById("btn-bgm"),
  };

  let ws = null;
  let clientId = null;
  let currentRoom = null;
  let isLocal2P = false;
  let latestGameState = null;
  let menuMapTheme = "candy";
  let menuMode = "arcade";

  const renderer = new window.BombItRenderer(els.canvas);
  const voice = new window.VoiceCallManager(send, () => clientId);
  window.addEventListener("resize", () => renderer.resize());

  // --- Screen Helper ---
  function showScreen(name) {
    Object.entries(screens).forEach(([k, el]) => {
      el.classList.toggle("active", k === name);
    });
    if (name === "game") {
      renderer.resize();
    }
  }

  function showError(msg) {
    els.menuError.textContent = msg;
    els.menuError.classList.remove("hidden");
    setTimeout(() => els.menuError.classList.add("hidden"), 4000);
  }

  // --- Segmented Controls Helper ---
  function wireSegmented(container, onChange) {
    container.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        container.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        onChange(btn.dataset.val);
      });
    });
  }

  function setSegmentedValue(container, val) {
    container.querySelectorAll("button").forEach((b) => {
      b.classList.toggle("active", b.dataset.val === String(val));
    });
  }

  wireSegmented(els.menuMap, (v) => (menuMapTheme = v));
  wireSegmented(els.menuMode, (v) => (menuMode = v));

  wireSegmented(els.lobbyMap, (v) => send({ type: "update_settings", mapTheme: v }));
  wireSegmented(els.lobbyMode, (v) => send({ type: "update_settings", mode: v }));
  wireSegmented(els.lobbyBot, (v) => send({ type: "update_settings", botCount: Number(v) }));

  // --- Audio toggles ---
  els.btnBgm.classList.add("muted");
  els.btnSfx.addEventListener("click", () => {
    const on = window.soundEngine.toggleSfx();
    els.btnSfx.classList.toggle("muted", !on);
  });
  els.btnBgm.addEventListener("click", () => {
    const on = window.soundEngine.toggleBgm();
    els.btnBgm.classList.toggle("muted", !on);
  });

  // --- WebSocket Connection ---
  function connect() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${proto}//${location.host}/ws`);

    ws.onopen = () => {
      // Auto-fill room code from URL ?room=XXXX
      const params = new URLSearchParams(location.search);
      const urlRoom = params.get("room");
      if (urlRoom) {
        els.roomCodeInput.value = urlRoom.toUpperCase();
      }
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      handleMessage(msg);
    };

    ws.onclose = () => {
      setTimeout(connect, 1500);
    };
  }

  function send(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case "welcome":
        clientId = msg.clientId;
        break;

      case "error":
        showError(msg.message);
        break;

      case "left_room":
        currentRoom = null;
        latestGameState = null;
        voice.setVisible(false);
        els.overlayGameOver.classList.add("hidden");
        showScreen("menu");
        break;

      case "room_state":
        currentRoom = msg;
        voice.setVisible(!msg.isLocal2P && !msg.isSolo);
        renderLobby(msg);
        if (msg.status === "lobby") {
          els.overlayGameOver.classList.add("hidden");
          showScreen("lobby");
        }
        break;

      case "voice_peers":
      case "voice_peer_joined":
      case "voice_peer_left":
      case "voice_signal":
        voice.handleMessage(msg);
        break;

      case "game_start":
        isLocal2P = !!msg.isLocal2P;
        latestGameState = msg.state;
        renderer.resetEffects();
        els.overlayGameOver.classList.add("hidden");
        els.controlsHint.innerHTML = isLocal2P
          ? "P1: <b>WASD</b> + <b>Space</b> &nbsp;|&nbsp; P2: <b>Phím mũi tên</b> + <b>Enter</b>"
          : "Di chuyển: <b>WASD</b> hoặc <b>Phím mũi tên</b> · Đặt bom: <b>Space</b>";
        showScreen("game");
        updateHud(msg.state);
        break;

      case "game_state":
        latestGameState = msg.state;
        handleGameEvents(msg.state.events);
        renderer.ingestEvents(msg.state.events);
        updateHud(msg.state);
        break;

      case "game_over":
        latestGameState = msg.state;
        updateHud(msg.state);
        showGameOver(msg);
        window.soundEngine.playWin();
        break;
    }
  }

  function handleGameEvents(events) {
    if (!events || !events.length) return;
    for (const ev of events) {
      if (ev.type === "bomb_place") window.soundEngine.playPlaceBomb();
      else if (ev.type === "explode") window.soundEngine.playExplode();
      else if (ev.type === "powerup") window.soundEngine.playPowerup();
      else if (ev.type === "kick") window.soundEngine.playKick();
      else if (ev.type === "player_hit" || ev.type === "player_die") window.soundEngine.playHurt();
    }
  }

  // --- Lobby Rendering ---
  function renderLobby(room) {
    els.lobbyCode.textContent = room.code;
    const isHost = room.hostId === clientId;

    setSegmentedValue(els.lobbyMap, room.mapTheme);
    setSegmentedValue(els.lobbyMode, room.mode);
    setSegmentedValue(els.lobbyBot, room.botCount);

    [els.lobbyMap, els.lobbyMode, els.lobbyBot].forEach((c) => {
      c.classList.toggle("disabled", !isHost);
    });

    els.btnStartGame.classList.toggle("hidden", !isHost);
    els.lobbyWaitMsg.classList.toggle("hidden", isHost);

    // Highlight my color
    const me = room.players.find((p) => p.id === clientId);
    els.colorDots.querySelectorAll(".color-dot").forEach((dot) => {
      dot.classList.toggle("selected", me && dot.dataset.color === me.color);
    });

    // Render 4 slots (humans + bots + empty)
    const slots = [];
    for (const p of room.players) {
      slots.push(`
        <div class="slot-card">
          <div class="slot-avatar ${p.color}"></div>
          <div class="slot-info">
            <span class="slot-name">${escapeHtml(p.name)} ${p.id === clientId ? "(Bạn)" : ""}</span>
            <span class="slot-tag">${p.isHost ? "👑 Chủ phòng" : "✅ Đã vào phòng"}</span>
          </div>
        </div>
      `);
    }
    const maxBots = Math.max(0, 4 - room.players.length);
    const bots = Math.min(room.botCount, maxBots);
    for (let i = 0; i < bots; i++) {
      slots.push(`
        <div class="slot-card">
          <div class="slot-avatar bot"></div>
          <div class="slot-info">
            <span class="slot-name">Bot AI #${i + 1}</span>
            <span class="slot-tag">🤖 Máy điều khiển</span>
          </div>
        </div>
      `);
    }
    while (slots.length < 4) {
      slots.push(`
        <div class="slot-card empty">
          <div class="slot-avatar"></div>
          <div class="slot-info">
            <span class="slot-name">Đang chờ người chơi...</span>
            <span class="slot-tag">Gửi mã ${room.code} cho bạn bè</span>
          </div>
        </div>
      `);
    }
    els.lobbyPlayers.innerHTML = slots.join("");
  }

  // --- HUD Rendering ---
  function updateHud(st) {
    const secs = Math.max(0, Math.ceil(st.timeLeft));
    const mm = String(Math.floor(secs / 60)).padStart(2, "0");
    const ss = String(secs % 60).padStart(2, "0");
    els.hudTimer.textContent = `${mm}:${ss}`;
    els.hudBanner.classList.toggle("hidden", !st.suddenDeath);

    const makePill = (p) => {
      const hearts = p.alive ? "❤️".repeat(Math.max(0, p.lives)) : "💀";
      const extra = st.mode === "coins" ? `🪙${p.coins}` : `💣${p.maxBombs} 🔥${p.blastRange}`;
      return `
        <div class="hud-pill ${p.alive ? "" : "dead"}">
          <div class="hud-dot ${p.color}"></div>
          <div class="hud-meta">
            <span class="hud-name">${escapeHtml(p.name)}</span>
            <span class="hud-stats">${hearts} · ${extra}</span>
          </div>
        </div>
      `;
    };

    const leftPlayers = st.players.slice(0, 2);
    const rightPlayers = st.players.slice(2, 4);
    els.hudLeft.innerHTML = leftPlayers.map(makePill).join("");
    els.hudRight.innerHTML = rightPlayers.map(makePill).join("");
  }

  function showGameOver(msg) {
    els.resultTitle.textContent = msg.winnerName ? `🏆 ${msg.winnerName} THẮNG!` : "🤝 HÒA NHAU!";
    els.resultReason.textContent = msg.winReason || "";

    const sorted = [...msg.state.players].sort((a, b) => {
      if (msg.state.mode === "coins") return b.coins - a.coins || b.score - a.score;
      return (b.alive ? 1 : 0) - (a.alive ? 1 : 0) || b.lives - a.lives || b.score - a.score;
    });

    els.resultScoreboard.innerHTML = sorted
      .map((p, idx) => {
        const stat = msg.state.mode === "coins" ? `🪙 ${p.coins} xu` : `❤️ ${p.lives} · 💥 ${p.kills} hạ`;
        return `
          <div class="score-row">
            <span>#${idx + 1} ${escapeHtml(p.name)}</span>
            <span>${stat} · ${p.score}đ</span>
          </div>
        `;
      })
      .join("");

    const canControl = !currentRoom || currentRoom.hostId === clientId || currentRoom.isLocal2P || currentRoom.isSolo;
    els.btnRematch.classList.toggle("hidden", !canControl);
    els.overlayGameOver.classList.remove("hidden");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // --- UI Button Events ---
  els.btnCreateRoom.addEventListener("click", () => {
    send({
      type: "create_room",
      name: els.nameInput.value.trim() || "Player 1",
      mapTheme: menuMapTheme,
      mode: menuMode,
      botCount: 2,
    });
  });

  els.btnJoinRoom.addEventListener("click", () => {
    const code = els.roomCodeInput.value.trim().toUpperCase();
    if (!code) {
      showError("Hãy nhập mã phòng trước nhé!");
      return;
    }
    send({
      type: "join_room",
      code,
      name: els.nameInput.value.trim() || "Player 2",
    });
  });

  els.btnLocal2P.addEventListener("click", () => {
    send({
      type: "start_quick",
      quickMode: "local2p",
      name: els.nameInput.value.trim() || "Player 1",
      mapTheme: menuMapTheme,
      mode: menuMode,
    });
  });

  els.btnSolo.addEventListener("click", () => {
    send({
      type: "start_quick",
      quickMode: "solo",
      name: els.nameInput.value.trim() || "Player 1",
      mapTheme: menuMapTheme,
      mode: menuMode,
    });
  });

  els.colorDots.querySelectorAll(".color-dot").forEach((dot) => {
    dot.addEventListener("click", () => {
      send({ type: "select_color", color: dot.dataset.color });
    });
  });

  els.btnCopyLink.addEventListener("click", () => {
    if (!currentRoom) return;
    const url = `${location.origin}/?room=${currentRoom.code}`;
    navigator.clipboard?.writeText(url).then(() => {
      els.btnCopyLink.textContent = "✅ Đã copy link!";
      setTimeout(() => (els.btnCopyLink.textContent = "📋 Copy Link Mời"), 1800);
    }).catch(() => {
      prompt("Copy link này gửi cho bạn bè:", url);
    });
  });

  els.btnStartGame.addEventListener("click", () => send({ type: "start_game" }));
  els.btnLeaveLobby.addEventListener("click", () => send({ type: "leave_room" }));
  els.btnRematch.addEventListener("click", () => send({ type: "rematch" }));
  els.btnBackLobby.addEventListener("click", () => send({ type: "back_to_lobby" }));
  els.btnExitGame.addEventListener("click", () => send({ type: "leave_room" }));

  // --- Crisp Keyboard Input (Most-Recently-Pressed Direction Stack) ---
  const p1DirStack = [];
  const p2DirStack = [];

  const P1_KEYS = { KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right" };
  const P2_KEYS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

  function pushDir(stack, dir) {
    const idx = stack.indexOf(dir);
    if (idx !== -1) stack.splice(idx, 1);
    stack.push(dir);
  }

  function removeDir(stack, dir) {
    const idx = stack.indexOf(dir);
    if (idx !== -1) stack.splice(idx, 1);
  }

  function emitInput(playerId, stack, bomb = false) {
    const dir = stack.length ? stack[stack.length - 1] : null;
    send({ type: "input", playerId, dir, bomb });
  }

  window.addEventListener("keydown", (e) => {
    if (!screens.game.classList.contains("active")) return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault();
    }

    if (isLocal2P) {
      if (P1_KEYS[e.code]) {
        pushDir(p1DirStack, P1_KEYS[e.code]);
        emitInput("local_p1", p1DirStack, false);
      } else if (e.code === "Space" && !e.repeat) {
        emitInput("local_p1", p1DirStack, true);
      } else if (P2_KEYS[e.code]) {
        pushDir(p2DirStack, P2_KEYS[e.code]);
        emitInput("local_p2", p2DirStack, false);
      } else if ((e.code === "Enter" || e.code === "Numpad0") && !e.repeat) {
        emitInput("local_p2", p2DirStack, true);
      }
    } else {
      const dir = P1_KEYS[e.code] || P2_KEYS[e.code];
      if (dir) {
        pushDir(p1DirStack, dir);
        emitInput(null, p1DirStack, false);
      } else if ((e.code === "Space" || e.code === "Enter") && !e.repeat) {
        emitInput(null, p1DirStack, true);
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    if (!screens.game.classList.contains("active")) return;
    if (isLocal2P) {
      if (P1_KEYS[e.code]) {
        removeDir(p1DirStack, P1_KEYS[e.code]);
        emitInput("local_p1", p1DirStack, false);
      } else if (P2_KEYS[e.code]) {
        removeDir(p2DirStack, P2_KEYS[e.code]);
        emitInput("local_p2", p2DirStack, false);
      }
    } else {
      const dir = P1_KEYS[e.code] || P2_KEYS[e.code];
      if (dir) {
        removeDir(p1DirStack, dir);
        emitInput(null, p1DirStack, false);
      }
    }
  });

  // --- 60fps Render Loop ---
  let lastFrame = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    if (screens.game.classList.contains("active") && latestGameState) {
      renderer.render(latestGameState, dt);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  connect();
})();
