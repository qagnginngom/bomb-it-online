/**
 * BOMB IT! Web App - Main Controller (Online P2P, Local 2P, Solo vs Bots)
 */
(() => {
  const COLORS = ["cyan", "pink", "yellow", "mint"];

  const screens = {
    menu: document.getElementById("screen-menu"),
    lobby: document.getElementById("screen-lobby"),
    game: document.getElementById("screen-game"),
  };

  const els = {
    nameInput: document.getElementById("input-name"),
    roomCodeInput: document.getElementById("input-room-code"),
    toast: document.getElementById("toast"),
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
    btnMobileExit: document.getElementById("btn-mobile-exit"),
  };

  let sessionType = null; // "online_host" | "online_guest" | "local2p" | "solo"
  let menuMapTheme = "candy";
  let menuMode = "arcade";
  let roomState = null;
  let engine = null;
  let latestState = null;
  let simTimer = null;
  let matchEndedHandled = false;

  const renderer = new window.BombItRenderer(els.canvas);
  window.addEventListener("resize", () => renderer.resize());

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 3400);
  }

  const net = new window.NetAndCamManager({
    onToast: showToast,
    onPeerConnected: () => {
      if (sessionType === "online_guest") {
        net.send({
          type: "hello_guest",
          name: els.nameInput.value.trim() || "Player 2",
        });
      }
    },
    onPeerDisconnected: () => {
      showToast("Người chơi kia đã rời phòng!");
      if (sessionType === "online_host" && roomState) {
        roomState.players = roomState.players.filter((p) => p.id === "host");
        if (engine && engine.players.has("guest")) {
          const gp = engine.players.get("guest");
          gp.isBot = true;
          gp.name += " (Bot)";
        }
        renderLobby();
      } else if (sessionType === "online_guest") {
        exitToMenu();
      }
    },
    onData: (msg) => handlePeerMessage(msg),
  });

  function tryMobileFullscreen() {
    const isMobile = window.innerWidth <= 820 || window.matchMedia("(pointer: coarse)").matches;
    if (!isMobile || document.fullscreenElement) return;
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) {
      try { req.call(el).catch?.(() => {}); } catch (_) {}
    }
  }

  function showScreen(name) {
    Object.entries(screens).forEach(([k, el]) => el.classList.toggle("active", k === name));
    const isMobile = window.innerWidth <= 820 || window.matchMedia("(pointer: coarse)").matches;
    els.btnMobileExit?.classList.toggle("hidden", !(name === "game" && isMobile));
    if (name === "game") {
      tryMobileFullscreen();
      setTimeout(() => renderer.resize(), 80);
    }
  }

  function wireSegmented(container, onChange) {
    container.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        container.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        onChange(btn.dataset.val);
      });
    });
  }

  function setSegmented(container, val) {
    container.querySelectorAll("button").forEach((b) => {
      b.classList.toggle("active", b.dataset.val === String(val));
    });
  }

  wireSegmented(els.menuMap, (v) => (menuMapTheme = v));
  wireSegmented(els.menuMode, (v) => (menuMode = v));

  wireSegmented(els.lobbyMap, (v) => {
    if (sessionType === "online_host" && roomState) {
      roomState.mapTheme = v;
      syncRoomToGuest();
    }
  });
  wireSegmented(els.lobbyMode, (v) => {
    if (sessionType === "online_host" && roomState) {
      roomState.mode = v;
      syncRoomToGuest();
    }
  });
  wireSegmented(els.lobbyBot, (v) => {
    if (sessionType === "online_host" && roomState) {
      roomState.botCount = Number(v);
      syncRoomToGuest();
    }
  });

  // Audio toggles
  els.btnSfx.addEventListener("click", () => {
    const on = window.soundEngine.toggleSfx();
    els.btnSfx.classList.toggle("muted", !on);
  });
  els.btnBgm.addEventListener("click", () => {
    const on = window.soundEngine.toggleBgm();
    els.btnBgm.classList.toggle("muted", !on);
  });

  // --- Peer Message Handling ---
  function handlePeerMessage(msg) {
    if (!msg || !msg.type) return;

    if (sessionType === "online_host") {
      if (msg.type === "hello_guest" && roomState) {
        const hostColor = roomState.players[0].color;
        const guestColor = COLORS.find((c) => c !== hostColor) || "pink";
        roomState.players = [
          roomState.players[0],
          { id: "guest", name: String(msg.name || "Player 2").slice(0, 16), color: guestColor, isHost: false },
        ];
        net.setNames(roomState.players[0].name, roomState.players[1].name);
        showToast(`${roomState.players[1].name} đã vào phòng!`);
        syncRoomToGuest();
      } else if (msg.type === "select_color" && roomState) {
        const guest = roomState.players.find((p) => p.id === "guest");
        const host = roomState.players[0];
        if (guest && COLORS.includes(msg.color) && msg.color !== host.color) {
          guest.color = msg.color;
          syncRoomToGuest();
        }
      } else if (msg.type === "input" && engine) {
        engine.setInput("guest", msg.dir, !!msg.bomb);
      }
    } else if (sessionType === "online_guest") {
      if (msg.type === "error") {
        showToast(msg.message);
        exitToMenu();
      } else if (msg.type === "room_state") {
        roomState = msg.room;
        const host = roomState.players[0];
        const guest = roomState.players[1];
        if (guest && host) net.setNames(guest.name, host.name);
        renderLobby();
        if (roomState.status === "lobby") {
          els.overlayGameOver.classList.add("hidden");
          showScreen("lobby");
        }
      } else if (msg.type === "game_start") {
        matchEndedHandled = false;
        latestState = msg.state;
        renderer.resetEffects();
        els.overlayGameOver.classList.add("hidden");
        els.controlsHint.innerHTML = "Di chuyển: <b>WASD</b> hoặc <b>Mũi tên</b> · Đặt bom: <b>Space</b>";
        showScreen("game");
        updateHud(msg.state);
        net.onMatchStart();
      } else if (msg.type === "game_state") {
        latestState = msg.state;
        handleEvents(msg.state.events);
        renderer.ingestEvents(msg.state.events);
        updateHud(msg.state);
      } else if (msg.type === "game_over") {
        latestState = msg.state;
        updateHud(msg.state);
        onMatchOver(msg.state);
      }
    }
  }

  function syncRoomToGuest() {
    renderLobby();
    net.send({ type: "room_state", room: roomState });
  }

  function renderLobby() {
    if (!roomState) return;
    els.lobbyCode.textContent = roomState.code;
    const isHost = sessionType === "online_host";
    const myId = isHost ? "host" : "guest";

    setSegmented(els.lobbyMap, roomState.mapTheme);
    setSegmented(els.lobbyMode, roomState.mode);
    setSegmented(els.lobbyBot, roomState.botCount);
    [els.lobbyMap, els.lobbyMode, els.lobbyBot].forEach((c) => c.classList.toggle("disabled", !isHost));

    els.btnStartGame.classList.toggle("hidden", !isHost);
    els.lobbyWaitMsg.classList.toggle("hidden", isHost);

    const me = roomState.players.find((p) => p.id === myId);
    els.colorDots.querySelectorAll(".color-dot").forEach((dot) => {
      dot.classList.toggle("selected", me && dot.dataset.color === me.color);
    });

    const slots = [];
    for (const p of roomState.players) {
      slots.push(`
        <div class="slot-card">
          <div class="slot-avatar ${p.color}"></div>
          <div class="slot-info">
            <span class="slot-name">${escapeHtml(p.name)} ${p.id === myId ? "(Bạn)" : ""}</span>
            <span class="slot-tag">${p.isHost ? "👑 Chủ phòng" : "✅ Đã vào"}</span>
          </div>
        </div>
      `);
    }
    const maxBots = Math.max(0, 4 - roomState.players.length);
    const bots = Math.min(roomState.botCount, maxBots);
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
            <span class="slot-name">Chờ bạn vào...</span>
            <span class="slot-tag">Mã phòng: ${roomState.code}</span>
          </div>
        </div>
      `);
    }
    els.lobbyPlayers.innerHTML = slots.join("");
  }

  // --- Start Match (Host / Local 2P / Solo) ---
  function startAuthoritativeMatch() {
    stopSimLoop();
    matchEndedHandled = false;

    const playersCfg = [];
    const usedColors = new Set();
    let mapTheme = menuMapTheme;
    let mode = menuMode;
    let botCount = 2;

    if (sessionType === "online_host" && roomState) {
      mapTheme = roomState.mapTheme;
      mode = roomState.mode;
      botCount = roomState.botCount;
      for (const p of roomState.players) {
        playersCfg.push({ id: p.id, name: p.name, color: p.color, isBot: false });
        usedColors.add(p.color);
      }
      roomState.status = "playing";
    } else if (sessionType === "local2p") {
      playersCfg.push({ id: "p1", name: "Người chơi 1", color: "cyan", isBot: false });
      playersCfg.push({ id: "p2", name: "Người chơi 2", color: "pink", isBot: false });
      usedColors.add("cyan");
      usedColors.add("pink");
      botCount = 2;
    } else {
      const myName = els.nameInput.value.trim() || "Bomber";
      playersCfg.push({ id: "p1", name: myName, color: "cyan", isBot: false });
      usedColors.add("cyan");
      botCount = 3;
    }

    const avail = COLORS.filter((c) => !usedColors.has(c));
    const maxBots = Math.max(0, 4 - playersCfg.length);
    let nBots = Math.min(botCount, maxBots);
    if (playersCfg.length + nBots < 2) nBots = 1;
    const botNames = ["Robo-X", "Bomber-Z", "Boom-Bot", "Sparky"];
    for (let i = 0; i < nBots; i++) {
      playersCfg.push({
        id: `bot_${i + 1}`,
        name: botNames[i % botNames.length],
        color: avail[i] || COLORS[(playersCfg.length + i) % 4],
        isBot: true,
      });
    }

    engine = new window.BombItEngine(playersCfg, mapTheme, mode);
    latestState = engine.getState();
    renderer.resetEffects();
    els.overlayGameOver.classList.add("hidden");
    els.controlsHint.innerHTML = sessionType === "local2p"
      ? "P1: <b>WASD</b> + <b>Space</b> &nbsp;|&nbsp; P2: <b>Mũi tên</b> + <b>Enter</b>"
      : "Di chuyển: <b>WASD</b> hoặc <b>Mũi tên</b> · Đặt bom: <b>Space</b>";
    showScreen("game");
    updateHud(latestState);
    net.onMatchStart();

    if (sessionType === "online_host") {
      net.send({ type: "game_start", state: latestState });
    }

    let last = performance.now();
    simTimer = setInterval(() => {
      if (!engine) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      engine.step(dt);
      const st = engine.getState();
      latestState = st;
      handleEvents(st.events);
      renderer.ingestEvents(st.events);
      updateHud(st);

      if (sessionType === "online_host") {
        net.send({ type: "game_state", state: st });
      }

      if (st.finished) {
        stopSimLoop();
        if (sessionType === "online_host") {
          roomState.status = "finished";
          net.send({ type: "game_over", state: st });
        }
        onMatchOver(st);
      }
    }, 33);
  }

  function stopSimLoop() {
    if (simTimer) {
      clearInterval(simTimer);
      simTimer = null;
    }
  }

  function onMatchOver(st) {
    if (matchEndedHandled) return;
    matchEndedHandled = true;
    window.soundEngine.playWin();

    // Trigger 3-match Mini Cam auto-off counter!
    net.onMatchFinished();

    els.resultTitle.textContent = st.winnerName ? `🏆 ${st.winnerName} THẮNG!` : "🤝 HÒA NHAU!";
    els.resultReason.textContent = st.winReason || "";

    const sorted = [...st.players].sort((a, b) => {
      if (st.mode === "coins") return b.coins - a.coins || b.score - a.score;
      return (b.alive ? 1 : 0) - (a.alive ? 1 : 0) || b.lives - a.lives || b.score - a.score;
    });
    els.resultScoreboard.innerHTML = sorted
      .map((p, i) => {
        const stat = st.mode === "coins" ? `🪙 ${p.coins} xu` : `❤️ ${p.lives} · 💥 ${p.kills}`;
        return `<div class="score-row"><span>#${i + 1} ${escapeHtml(p.name)}</span><span>${stat} · ${p.score}đ</span></div>`;
      })
      .join("");

    els.btnRematch.classList.toggle("hidden", sessionType === "online_guest");
    els.overlayGameOver.classList.remove("hidden");
  }

  function handleEvents(events) {
    if (!events || !events.length) return;
    for (const ev of events) {
      if (ev.type === "bomb_place") window.soundEngine.playPlaceBomb();
      else if (ev.type === "explode") window.soundEngine.playExplode();
      else if (ev.type === "powerup") window.soundEngine.playPowerup();
      else if (ev.type === "kick") window.soundEngine.playKick();
      else if (ev.type === "player_hit" || ev.type === "player_die") window.soundEngine.playHurt();
    }
  }

  function updateHud(st) {
    const secs = Math.max(0, Math.ceil(st.timeLeft));
    els.hudTimer.textContent = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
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
    els.hudLeft.innerHTML = st.players.slice(0, 2).map(makePill).join("");
    els.hudRight.innerHTML = st.players.slice(2, 4).map(makePill).join("");
  }

  function exitToMenu() {
    stopSimLoop();
    net.disconnect();
    engine = null;
    latestState = null;
    roomState = null;
    sessionType = null;
    els.overlayGameOver.classList.add("hidden");
    showScreen("menu");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // --- Menu & Lobby Buttons ---
  els.btnCreateRoom.addEventListener("click", () => {
    const myName = els.nameInput.value.trim() || "Player 1";
    sessionType = "online_host";
    net.setNames(myName, "Bạn chơi");
    showToast("Đang tạo phòng P2P...");
    net.createRoom(
      (code) => {
        roomState = {
          code,
          status: "lobby",
          mapTheme: menuMapTheme,
          mode: menuMode,
          botCount: 2,
          players: [{ id: "host", name: myName, color: "cyan", isHost: true }],
        };
        renderLobby();
        showScreen("lobby");
        showToast(`Đã tạo phòng ${code}!`);
      },
      (err) => {
        showToast(err);
        exitToMenu();
      }
    );
  });

  els.btnJoinRoom.addEventListener("click", () => {
    const code = els.roomCodeInput.value.trim().toUpperCase();
    if (!code) {
      showToast("Hãy nhập mã phòng trước nhé!");
      return;
    }
    sessionType = "online_guest";
    showToast(`Đang kết nối tới phòng ${code}...`);
    net.joinRoom(
      code,
      () => showToast(`Đã vào phòng ${code}!`),
      (err) => {
        showToast(err);
        exitToMenu();
      }
    );
  });

  els.btnLocal2P.addEventListener("click", () => {
    sessionType = "local2p";
    net.setNames("Người chơi 1", "Người chơi 2");
    startAuthoritativeMatch();
  });

  els.btnSolo.addEventListener("click", () => {
    sessionType = "solo";
    net.setNames(els.nameInput.value.trim() || "Bomber", "");
    startAuthoritativeMatch();
  });

  els.colorDots.querySelectorAll(".color-dot").forEach((dot) => {
    dot.addEventListener("click", () => {
      const col = dot.dataset.color;
      if (sessionType === "online_host" && roomState) {
        const guest = roomState.players.find((p) => p.id === "guest");
        if (!guest || guest.color !== col) {
          roomState.players[0].color = col;
          syncRoomToGuest();
        }
      } else if (sessionType === "online_guest") {
        net.send({ type: "select_color", color: col });
      }
    });
  });

  els.btnCopyLink.addEventListener("click", () => {
    if (!roomState) return;
    const base = `${location.origin}${location.pathname}`;
    const url = `${base}?room=${roomState.code}`;
    navigator.clipboard?.writeText(url).then(() => {
      showToast("📋 Đã copy link mời! Gửi cho bạn bè ngay.");
    }).catch(() => prompt("Copy link mời:", url));
  });

  els.btnStartGame.addEventListener("click", () => {
    if (sessionType === "online_host") startAuthoritativeMatch();
  });
  els.btnLeaveLobby.addEventListener("click", exitToMenu);
  els.btnExitGame.addEventListener("click", exitToMenu);
  els.btnMobileExit?.addEventListener("click", exitToMenu);

  els.btnRematch.addEventListener("click", () => {
    if (sessionType !== "online_guest") startAuthoritativeMatch();
  });

  els.btnBackLobby.addEventListener("click", () => {
    if (sessionType === "online_host" && roomState) {
      stopSimLoop();
      roomState.status = "lobby";
      els.overlayGameOver.classList.add("hidden");
      syncRoomToGuest();
      showScreen("lobby");
    } else {
      exitToMenu();
    }
  });

  // --- Keyboard Input ---
  const p1Stack = [];
  const p2Stack = [];
  const P1_KEYS = { KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right" };
  const P2_KEYS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

  const pushDir = (st, d) => {
    const i = st.indexOf(d);
    if (i !== -1) st.splice(i, 1);
    st.push(d);
  };
  const popDir = (st, d) => {
    const i = st.indexOf(d);
    if (i !== -1) st.splice(i, 1);
  };

  function sendPlayerInput(playerId, stack, bomb) {
    const dir = stack.length ? stack[stack.length - 1] : null;
    if (sessionType === "online_guest") {
      net.send({ type: "input", dir, bomb });
    } else if (engine) {
      engine.setInput(playerId, dir, bomb);
    }
  }

  window.addEventListener("keydown", (e) => {
    if (!screens.game.classList.contains("active")) return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();

    if (sessionType === "local2p") {
      if (P1_KEYS[e.code]) { pushDir(p1Stack, P1_KEYS[e.code]); sendPlayerInput("p1", p1Stack, false); }
      else if (e.code === "Space" && !e.repeat) { sendPlayerInput("p1", p1Stack, true); }
      else if (P2_KEYS[e.code]) { pushDir(p2Stack, P2_KEYS[e.code]); sendPlayerInput("p2", p2Stack, false); }
      else if ((e.code === "Enter" || e.code === "Numpad0") && !e.repeat) { sendPlayerInput("p2", p2Stack, true); }
    } else {
      const pid = sessionType === "online_host" ? "host" : "p1";
      const d = P1_KEYS[e.code] || P2_KEYS[e.code];
      if (d) { pushDir(p1Stack, d); sendPlayerInput(pid, p1Stack, false); }
      else if ((e.code === "Space" || e.code === "Enter") && !e.repeat) { sendPlayerInput(pid, p1Stack, true); }
    }
  });

  window.addEventListener("keyup", (e) => {
    if (!screens.game.classList.contains("active")) return;
    if (sessionType === "local2p") {
      if (P1_KEYS[e.code]) { popDir(p1Stack, P1_KEYS[e.code]); sendPlayerInput("p1", p1Stack, false); }
      else if (P2_KEYS[e.code]) { popDir(p2Stack, P2_KEYS[e.code]); sendPlayerInput("p2", p2Stack, false); }
    } else {
      const pid = sessionType === "online_host" ? "host" : "p1";
      const d = P1_KEYS[e.code] || P2_KEYS[e.code];
      if (d) { popDir(p1Stack, d); sendPlayerInput(pid, p1Stack, false); }
    }
  });

  // --- Mobile On-Screen Touch Controls (Free Fire-style Virtual Joystick + Bomb) ---
  const touchJoystick = document.getElementById("touch-joystick");
  const joyKnob = document.getElementById("joy-knob");
  const btnTouchBomb = document.getElementById("btn-touch-bomb");
  let activeTouchDir = null;

  function setTouchDir(dir) {
    if (activeTouchDir === dir) return;
    activeTouchDir = dir;
    const pid = sessionType === "online_host" ? "host" : "p1";
    if (sessionType === "online_guest") {
      net.send({ type: "input", dir, bomb: false });
    } else if (engine) {
      engine.setInput(pid, dir, false);
    }
  }

  function updateJoystickFromPoint(clientX, clientY) {
    if (!touchJoystick || !joyKnob) return;
    const rect = touchJoystick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const maxR = rect.width * 0.34;
    const clamped = Math.min(dist, maxR);
    const ang = Math.atan2(dy, dx);
    const kx = dist > 1 ? Math.cos(ang) * clamped : 0;
    const ky = dist > 1 ? Math.sin(ang) * clamped : 0;
    joyKnob.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;

    if (dist < 10) {
      setTouchDir(null);
    } else {
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up");
      setTouchDir(dir);
    }
  }

  if (touchJoystick) {
    let joyPointerId = null;
    touchJoystick.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      joyPointerId = e.pointerId;
      touchJoystick.classList.add("active");
      touchJoystick.setPointerCapture?.(e.pointerId);
      updateJoystickFromPoint(e.clientX, e.clientY);
    });
    touchJoystick.addEventListener("pointermove", (e) => {
      if (joyPointerId !== e.pointerId) return;
      e.preventDefault();
      updateJoystickFromPoint(e.clientX, e.clientY);
    });
    const endJoy = (e) => {
      if (joyPointerId !== e.pointerId) return;
      joyPointerId = null;
      touchJoystick.classList.remove("active");
      if (joyKnob) joyKnob.style.transform = "translate(0px, 0px)";
      setTouchDir(null);
    };
    touchJoystick.addEventListener("pointerup", endJoy);
    touchJoystick.addEventListener("pointercancel", endJoy);
  }

  if (btnTouchBomb) {
    btnTouchBomb.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      btnTouchBomb.classList.add("pressed");
      const pid = sessionType === "online_host" ? "host" : "p1";
      if (sessionType === "online_guest") {
        net.send({ type: "input", dir: activeTouchDir, bomb: true });
      } else if (engine) {
        engine.setInput(pid, activeTouchDir, true);
      }
    });
    const endBomb = () => btnTouchBomb.classList.remove("pressed");
    btnTouchBomb.addEventListener("pointerup", endBomb);
    btnTouchBomb.addEventListener("pointercancel", endBomb);
  }

  // Auto-fill room code from ?room=XXXX
  const urlRoom = new URLSearchParams(location.search).get("room");
  if (urlRoom) {
    els.roomCodeInput.value = urlRoom.toUpperCase();
  }

  // 60fps Render Loop
  let lastFrame = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    if (screens.game.classList.contains("active") && latestState) {
      renderer.render(latestState, dt);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
