/**
 * Bomb It! Online - Vibrant Canvas 2D Renderer
 * Draws cute chibi robots, themed arenas, animated bombs, blasts, particles & popups.
 */

const THEMES = {
  candy: {
    floorA: "#d7f9d0",
    floorB: "#c4f2bc",
    wallTop: "#ff7eb6",
    wallSide: "#d94e8a",
    wallAccent: "#ffe4f0",
    crateTop: "#ffd166",
    crateSide: "#e09f24",
    crateRibbon: "#ff5d9e",
  },
  toy: {
    floorA: "#fff3c4",
    floorB: "#ffe8a3",
    wallTop: "#4ea8de",
    wallSide: "#2b7ab0",
    wallAccent: "#bce3ff",
    crateTop: "#ff8c5a",
    crateSide: "#d45d2a",
    crateRibbon: "#ffe885",
  },
  ice: {
    floorA: "#dff6ff",
    floorB: "#c8eeff",
    wallTop: "#7b8cde",
    wallSide: "#4d5eb0",
    wallAccent: "#e4eaff",
    crateTop: "#70e1f5",
    crateSide: "#38b6d4",
    crateRibbon: "#ffffff",
  },
};

const PLAYER_PALETTES = {
  cyan: { main: "#2ec4f1", dark: "#158bb5", light: "#a8ecff", visor: "#1e2246" },
  pink: { main: "#ff5d9e", dark: "#cc2d6e", light: "#ffc2db", visor: "#2b1636" },
  yellow: { main: "#ffd13b", dark: "#cf9900", light: "#fff1a8", visor: "#332611" },
  mint: { main: "#3dd68c", dark: "#1a9c5e", light: "#b5f7d5", visor: "#143326" },
};

const POWERUP_META = {
  bomb: { bg: "#3a365c", icon: "💣" },
  fire: { bg: "#ff6b35", icon: "🔥" },
  speed: { bg: "#ffd13b", icon: "⚡" },
  kick: { bg: "#2ec4f1", icon: "🥾" },
  shield: { bg: "#9b5de5", icon: "🛡️" },
  heart: { bg: "#ff4e6a", icon: "❤️" },
  coin: { bg: "#ffb703", icon: "🪙" },
};

class BombItRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.gridW = 13;
    this.gridH = 11;
    this.tile = 54;
    this.particles = [];
    this.popups = [];
    this.shakeTime = 0;
    this.shakeMag = 0;
    this.lerpPlayers = new Map();
    this.resize();
  }

  resize() {
    const maxW = Math.min(window.innerWidth - 36, 820);
    const maxH = Math.min(window.innerHeight - 165, 620);
    const t = Math.max(32, Math.floor(Math.min(maxW / this.gridW, maxH / this.gridH)));
    this.tile = t;
    const dpr = window.devicePixelRatio || 1;
    const w = this.gridW * t;
    const h = this.gridH * t;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  resetEffects() {
    this.particles = [];
    this.popups = [];
    this.lerpPlayers.clear();
    this.shakeTime = 0;
  }

  ingestEvents(events) {
    if (!events || !events.length) return;
    for (const ev of events) {
      if (ev.type === "explode") {
        this.shakeTime = 0.22;
        this.shakeMag = 5.5;
        this._spawnParticles(ev.x, ev.y, "#ff9f1c", 16, 4.2);
        this._spawnParticles(ev.x, ev.y, "#fff3b0", 10, 2.8);
      } else if (ev.type === "crate_break") {
        this._spawnParticles(ev.gx + 0.5, ev.gy + 0.5, "#ffd166", 10, 2.6);
      } else if (ev.type === "powerup") {
        this.popups.push({
          x: ev.x,
          y: ev.y - 0.3,
          text: ev.label || "+ITEM!",
          color: "#fff",
          bg: "#252042",
          life: 1.0,
          maxLife: 1.0,
        });
        this._spawnParticles(ev.x, ev.y, "#ffe885", 10, 2.2);
      } else if (ev.type === "player_hit" || ev.type === "player_die") {
        this.shakeTime = 0.25;
        this.shakeMag = 6;
        this._spawnParticles(ev.x, ev.y, "#ff4e6a", 18, 3.6);
        this.popups.push({
          x: ev.x,
          y: ev.y - 0.5,
          text: ev.type === "player_die" ? "BOOM! 💀" : "-1 ❤️",
          color: "#fff",
          bg: "#ff4e6a",
          life: 1.1,
          maxLife: 1.1,
        });
      } else if (ev.type === "shield_break") {
        this._spawnParticles(ev.x, ev.y, "#9b5de5", 14, 3.0);
        this.popups.push({
          x: ev.x,
          y: ev.y - 0.5,
          text: "KHIÊN ĐỠ!",
          color: "#fff",
          bg: "#9b5de5",
          life: 0.9,
          maxLife: 0.9,
        });
      }
    }
  }

  _spawnParticles(gx, gy, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.4 + Math.random() * 0.8) * speed;
      this.particles.push({
        x: gx,
        y: gy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 3 + Math.random() * 4.5,
        color,
        life: 0.35 + Math.random() * 0.3,
        maxLife: 0.65,
      });
    }
  }

  render(state, dt) {
    if (!state) return;
    const ctx = this.ctx;
    const T = this.tile;
    const theme = THEMES[state.mapTheme] || THEMES.candy;
    const now = performance.now() / 1000;

    ctx.save();
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const sx = (Math.random() - 0.5) * 2 * this.shakeMag;
      const sy = (Math.random() - 0.5) * 2 * this.shakeMag;
      ctx.translate(sx, sy);
    }

    // 1. Floor checkerboard
    for (let y = 0; y < this.gridH; y++) {
      for (let x = 0; x < this.gridW; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? theme.floorA : theme.floorB;
        ctx.fillRect(x * T, y * T, T, T);
      }
    }

    // 2. Powerups on floor
    for (const pu of state.powerups) {
      this._drawPowerUp(ctx, pu, T, now);
    }

    // 3. Bombs
    for (const b of state.bombs) {
      this._drawBomb(ctx, b, T, now);
    }

    // 4. Walls & Crates (with subtle 3D shadow)
    for (let y = 0; y < this.gridH; y++) {
      for (let x = 0; x < this.gridW; x++) {
        const cell = state.grid[y][x];
        if (cell === 1) {
          this._drawWall(ctx, x, y, T, theme);
        } else if (cell === 2) {
          this._drawCrate(ctx, x, y, T, theme);
        } else if (cell === 3) {
          this._drawSuddenBlock(ctx, x, y, T);
        }
      }
    }

    // 5. Explosions
    for (const exp of state.explosions) {
      this._drawExplosion(ctx, exp, T);
    }

    // 6. Players (sorted by Y for clean depth overlap)
    const sortedPlayers = [...state.players].sort((a, b) => a.y - b.y);
    for (const p of sortedPlayers) {
      if (!p.alive) continue;
      let lp = this.lerpPlayers.get(p.id);
      if (!lp) {
        lp = { x: p.x, y: p.y };
        this.lerpPlayers.set(p.id, lp);
      } else {
        const alpha = Math.min(1, dt * 22);
        lp.x += (p.x - lp.x) * alpha;
        lp.y += (p.y - lp.y) * alpha;
      }
      this._drawPlayer(ctx, p, lp.x, lp.y, T, now);
    }

    // 7. Particles
    this._updateAndDrawParticles(ctx, T, dt);

    // 8. Floating Popups
    this._updateAndDrawPopups(ctx, T, dt);

    ctx.restore();
  }

  _drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  _drawWall(ctx, gx, gy, T, theme) {
    const x = gx * T;
    const y = gy * T;
    const pad = 2;

    // Shadow
    ctx.fillStyle = "rgba(37, 32, 66, 0.16)";
    this._drawRoundRect(ctx, x + pad + 2, y + pad + 4, T - pad * 2, T - pad * 2, 8);
    ctx.fill();

    // Side extrusion
    ctx.fillStyle = theme.wallSide;
    this._drawRoundRect(ctx, x + pad, y + pad + 4, T - pad * 2, T - pad * 2 - 4, 8);
    ctx.fill();

    // Top glossy block
    ctx.fillStyle = theme.wallTop;
    this._drawRoundRect(ctx, x + pad, y + pad, T - pad * 2, T - pad * 2 - 6, 8);
    ctx.fill();

    // Cute highlight stud
    ctx.fillStyle = theme.wallAccent;
    ctx.globalAlpha = 0.55;
    this._drawRoundRect(ctx, x + pad + 6, y + pad + 5, T - pad * 2 - 12, 8, 4);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Crisp outline
    ctx.strokeStyle = "#252042";
    ctx.lineWidth = 2.2;
    this._drawRoundRect(ctx, x + pad, y + pad, T - pad * 2, T - pad * 2 - 1, 8);
    ctx.stroke();
  }

  _drawCrate(ctx, gx, gy, T, theme) {
    const x = gx * T;
    const y = gy * T;
    const pad = 3;
    const w = T - pad * 2;
    const h = T - pad * 2;

    // Shadow
    ctx.fillStyle = "rgba(37, 32, 66, 0.15)";
    this._drawRoundRect(ctx, x + pad + 2, y + pad + 4, w, h, 8);
    ctx.fill();

    // Side
    ctx.fillStyle = theme.crateSide;
    this._drawRoundRect(ctx, x + pad, y + pad + 3, w, h - 3, 8);
    ctx.fill();

    // Top face
    ctx.fillStyle = theme.crateTop;
    this._drawRoundRect(ctx, x + pad, y + pad, w, h - 6, 8);
    ctx.fill();

    // Gift ribbon cross (classic Bomb It cute box look!)
    ctx.fillStyle = theme.crateRibbon;
    ctx.fillRect(x + T / 2 - 4, y + pad + 1, 8, h - 7);
    ctx.fillRect(x + pad + 1, y + pad + (h - 6) / 2 - 4, w - 2, 8);

    // Outline
    ctx.strokeStyle = "#252042";
    ctx.lineWidth = 2;
    this._drawRoundRect(ctx, x + pad, y + pad, w, h - 1, 8);
    ctx.stroke();
  }

  _drawSuddenBlock(ctx, gx, gy, T) {
    const x = gx * T + 2;
    const y = gy * T + 2;
    const s = T - 4;
    ctx.fillStyle = "#48426d";
    this._drawRoundRect(ctx, x, y, s, s, 6);
    ctx.fill();
    ctx.strokeStyle = "#ff4e6a";
    ctx.lineWidth = 2.5;
    this._drawRoundRect(ctx, x + 3, y + 3, s - 6, s - 6, 4);
    ctx.stroke();
    // X rivets
    ctx.fillStyle = "#ff4e6a";
    ctx.beginPath();
    ctx.arc(x + s / 2, y + s / 2, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawPowerUp(ctx, pu, T, now) {
    const meta = POWERUP_META[pu.kind] || POWERUP_META.bomb;
    const cx = (pu.gx + 0.5) * T;
    const bob = Math.sin(now * 5 + pu.id) * 3;
    const cy = (pu.gy + 0.5) * T + bob;
    const r = T * 0.34;

    // Glow aura
    ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4 + Math.sin(now * 6) * 2, 0, Math.PI * 2);
    ctx.fill();

    // Badge circle
    ctx.fillStyle = meta.bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#252042";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Icon
    ctx.font = `${Math.floor(T * 0.42)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(meta.icon, cx, cy + 1);
  }

  _drawBomb(ctx, b, T, now) {
    const cx = b.x * T;
    const cy = b.y * T;
    const urgency = 1 - Math.max(0, b.timer / b.maxTimer);
    const pulse = 1 + Math.sin(now * (8 + urgency * 18)) * (0.06 + urgency * 0.08);
    const r = T * 0.34 * pulse;

    // Ground shadow
    ctx.fillStyle = "rgba(37, 32, 66, 0.25)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + T * 0.3, r * 0.9, r * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();

    // Bomb body (turns reddish right before blast)
    ctx.fillStyle = urgency > 0.72 && Math.floor(now * 16) % 2 === 0 ? "#ff4e6a" : "#2b2745";
    ctx.beginPath();
    ctx.arc(cx, cy + 2, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#16132b";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Glossy shine
    ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.32, cy - r * 0.25, r * 0.25, r * 0.14, -0.6, 0, Math.PI * 2);
    ctx.fill();

    // Fuse cap & spark
    ctx.strokeStyle = "#ffd166";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.2, cy - r * 0.8);
    ctx.quadraticCurveTo(cx + r * 0.55, cy - r * 1.25, cx + r * 0.8, cy - r * 0.95);
    ctx.stroke();

    // Spark star
    const spX = cx + r * 0.8;
    const spY = cy - r * 0.95;
    ctx.fillStyle = Math.floor(now * 20) % 2 === 0 ? "#fff3b0" : "#ff6b35";
    ctx.beginPath();
    ctx.arc(spX, spY, 4 + Math.random() * 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawExplosion(ctx, exp, T) {
    const ratio = Math.max(0, exp.timer / exp.maxTimer);
    const scale = 0.65 + Math.sin(ratio * Math.PI) * 0.35;

    for (const [gx, gy] of exp.cells) {
      const cx = (gx + 0.5) * T;
      const cy = (gy + 0.5) * T;
      const outer = T * 0.48 * scale;
      const inner = T * 0.28 * scale;

      ctx.save();
      ctx.globalAlpha = Math.min(1, ratio * 1.8);

      // Outer orange flame
      ctx.fillStyle = "#ff5d2a";
      this._drawRoundRect(ctx, cx - outer, cy - outer, outer * 2, outer * 2, outer * 0.55);
      ctx.fill();

      // Middle golden flame
      ctx.fillStyle = "#ffd13b";
      this._drawRoundRect(ctx, cx - outer * 0.72, cy - outer * 0.72, outer * 1.44, outer * 1.44, outer * 0.45);
      ctx.fill();

      // Hot white core
      ctx.fillStyle = "#fffbe6";
      ctx.beginPath();
      ctx.arc(cx, cy, inner, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  _drawPlayer(ctx, p, px, py, T, now) {
    // Blink during invulnerability
    if (p.invuln > 0 && Math.floor(now * 14) % 2 === 0) {
      return;
    }

    const pal = PLAYER_PALETTES[p.color] || PLAYER_PALETTES.cyan;
    const cx = px * T;
    const cy = py * T;
    const walkBob = p.moving ? Math.abs(Math.sin(now * 14)) * 4 : Math.sin(now * 4 + p.slot) * 1.2;
    const r = T * 0.36;

    ctx.save();

    // Ground shadow
    ctx.fillStyle = "rgba(37, 32, 66, 0.22)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + T * 0.34, r * 0.9, r * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cute little feet
    const footSwing = p.moving ? Math.sin(now * 16) * 4 : 0;
    ctx.fillStyle = pal.dark;
    ctx.strokeStyle = "#252042";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.38, cy + T * 0.25 + footSwing * 0.4, r * 0.26, r * 0.18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.38, cy + T * 0.25 - footSwing * 0.4, r * 0.26, r * 0.18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const headY = cy - walkBob;

    // Robot Antenna
    ctx.strokeStyle = "#252042";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, headY - r * 0.85);
    ctx.lineTo(cx, headY - r * 1.28);
    ctx.stroke();
    ctx.fillStyle = pal.light;
    ctx.beginPath();
    ctx.arc(cx, headY - r * 1.32, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Chibi Helmet / Body
    ctx.fillStyle = pal.main;
    ctx.beginPath();
    ctx.arc(cx, headY, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#252042";
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Glossy helmet highlight
    ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.28, headY - r * 0.48, r * 0.34, r * 0.16, -0.4, 0, Math.PI * 2);
    ctx.fill();

    // Face visor (shifts slightly based on facing direction)
    let ox = 0, oy = 1;
    if (p.facing === "left") ox = -4;
    else if (p.facing === "right") ox = 4;
    else if (p.facing === "up") oy = -4;
    else if (p.facing === "down") oy = 3;

    if (p.facing !== "up") {
      ctx.fillStyle = pal.visor;
      this._drawRoundRect(ctx, cx - r * 0.62 + ox, headY - r * 0.22 + oy, r * 1.24, r * 0.68, 7);
      ctx.fill();

      // Cute glowing eyes
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(cx - r * 0.26 + ox, headY + r * 0.1 + oy, 3.2, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.26 + ox, headY + r * 0.1 + oy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shield bubble if active
    if (p.hasShield) {
      ctx.strokeStyle = "rgba(155, 93, 229, 0.9)";
      ctx.fillStyle = "rgba(155, 93, 229, 0.18)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, headY, r + 6 + Math.sin(now * 6) * 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Floating compact name tag
    ctx.font = "800 11px Nunito, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const label = p.name;
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = "rgba(37, 32, 66, 0.78)";
    this._drawRoundRect(ctx, cx - tw / 2, headY - r - 23, tw, 15, 6);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(label, cx, headY - r - 9);

    ctx.restore();
  }

  _updateAndDrawParticles(ctx, T, dt) {
    const next = [];
    for (const pt of this.particles) {
      pt.life -= dt;
      if (pt.life <= 0) continue;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x * T, pt.y * T, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      next.push(pt);
    }
    this.particles = next;
  }

  _updateAndDrawPopups(ctx, T, dt) {
    const next = [];
    for (const pop of this.popups) {
      pop.life -= dt;
      if (pop.life <= 0) continue;
      pop.y -= dt * 0.9;
      ctx.save();
      ctx.globalAlpha = Math.min(1, pop.life * 1.6);
      ctx.font = "800 13px Fredoka, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const tw = ctx.measureText(pop.text).width + 12;
      ctx.fillStyle = pop.bg;
      this._drawRoundRect(ctx, pop.x * T - tw / 2, pop.y * T - 10, tw, 20, 8);
      ctx.fill();
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x * T, pop.y * T + 1);
      ctx.restore();
      next.push(pop);
    }
    this.popups = next;
  }
}

window.BombItRenderer = BombItRenderer;
