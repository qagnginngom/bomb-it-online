/**
 * Bomb It! Web App - Canvas 2D Renderer
 */
const THEMES = {
  candy: {
    floorA: "#d7f9d0", floorB: "#c4f2bc",
    wallTop: "#ff7eb6", wallSide: "#d94e8a", wallAccent: "#ffe4f0",
    crateTop: "#ffd166", crateSide: "#e09f24", crateRibbon: "#ff5d9e",
  },
  toy: {
    floorA: "#fff3c4", floorB: "#ffe8a3",
    wallTop: "#4ea8de", wallSide: "#2b7ab0", wallAccent: "#bce3ff",
    crateTop: "#ff8c5a", crateSide: "#d45d2a", crateRibbon: "#ffe885",
  },
  ice: {
    floorA: "#dff6ff", floorB: "#c8eeff",
    wallTop: "#7b8cde", wallSide: "#4d5eb0", wallAccent: "#e4eaff",
    crateTop: "#70e1f5", crateSide: "#38b6d4", crateRibbon: "#ffffff",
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
    this.tile = 50;
    this.particles = [];
    this.popups = [];
    this.shakeTime = 0;
    this.shakeMag = 0;
    this.lerpPlayers = new Map();
    this.resize();
  }

  resize() {
    const isMobile = window.innerWidth <= 820 || window.matchMedia("(pointer: coarse)").matches;
    const padX = isMobile ? 6 : 36;
    const padY = isMobile ? 195 : 165;
    const maxW = Math.min(window.innerWidth - padX, 780);
    const maxH = Math.min(window.innerHeight - padY, 590);
    const t = Math.max(20, Math.floor(Math.min(maxW / this.gridW, maxH / this.gridH)));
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
        this.shakeTime = 0.2;
        this.shakeMag = 5;
        this._spawnParticles(ev.x, ev.y, "#ff9f1c", 14, 4);
        this._spawnParticles(ev.x, ev.y, "#fff3b0", 8, 2.6);
      } else if (ev.type === "crate_break") {
        this._spawnParticles(ev.gx + 0.5, ev.gy + 0.5, "#ffd166", 9, 2.5);
      } else if (ev.type === "powerup") {
        this.popups.push({ x: ev.x, y: ev.y - 0.3, text: ev.label || "+ITEM!", color: "#fff", bg: "#252042", life: 0.95, maxLife: 0.95 });
        this._spawnParticles(ev.x, ev.y, "#ffe885", 8, 2.1);
      } else if (ev.type === "player_hit" || ev.type === "player_die") {
        this.shakeTime = 0.22;
        this.shakeMag = 5.5;
        this._spawnParticles(ev.x, ev.y, "#ff4e6a", 16, 3.4);
        this.popups.push({
          x: ev.x, y: ev.y - 0.5,
          text: ev.type === "player_die" ? "BOOM! 💀" : "-1 ❤️",
          color: "#fff", bg: "#ff4e6a", life: 1.0, maxLife: 1.0,
        });
      } else if (ev.type === "shield_break") {
        this._spawnParticles(ev.x, ev.y, "#9b5de5", 12, 2.8);
        this.popups.push({ x: ev.x, y: ev.y - 0.5, text: "KHIÊN ĐỠ!", color: "#fff", bg: "#9b5de5", life: 0.9, maxLife: 0.9 });
      }
    }
  }

  _spawnParticles(gx, gy, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.4 + Math.random() * 0.8) * speed;
      this.particles.push({
        x: gx, y: gy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        r: 2.8 + Math.random() * 4, color, life: 0.35 + Math.random() * 0.25, maxLife: 0.6,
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
      ctx.translate((Math.random() - 0.5) * 2 * this.shakeMag, (Math.random() - 0.5) * 2 * this.shakeMag);
    }

    for (let y = 0; y < this.gridH; y++) {
      for (let x = 0; x < this.gridW; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? theme.floorA : theme.floorB;
        ctx.fillRect(x * T, y * T, T, T);
      }
    }

    for (const pu of state.powerups) this._drawPowerUp(ctx, pu, T, now);
    for (const b of state.bombs) this._drawBomb(ctx, b, T, now);

    for (let y = 0; y < this.gridH; y++) {
      for (let x = 0; x < this.gridW; x++) {
        const cell = state.grid[y][x];
        if (cell === 1) this._drawWall(ctx, x, y, T, theme);
        else if (cell === 2) this._drawCrate(ctx, x, y, T, theme);
        else if (cell === 3) this._drawSuddenBlock(ctx, x, y, T);
      }
    }

    for (const exp of state.explosions) this._drawExplosion(ctx, exp, T);

    const sorted = [...state.players].sort((a, b) => a.y - b.y);
    for (const p of sorted) {
      if (!p.alive) continue;
      let lp = this.lerpPlayers.get(p.id);
      if (!lp) {
        lp = { x: p.x, y: p.y };
        this.lerpPlayers.set(p.id, lp);
      } else {
        const alpha = Math.min(1, dt * 24);
        lp.x += (p.x - lp.x) * alpha;
        lp.y += (p.y - lp.y) * alpha;
      }
      this._drawPlayer(ctx, p, lp.x, lp.y, T, now);
    }

    this._drawParticles(ctx, T, dt);
    this._drawPopups(ctx, T, dt);
    ctx.restore();
  }

  _rr(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  _drawWall(ctx, gx, gy, T, theme) {
    const x = gx * T, y = gy * T, pad = 2;
    ctx.fillStyle = "rgba(37, 32, 66, 0.15)";
    this._rr(ctx, x + pad + 2, y + pad + 4, T - pad * 2, T - pad * 2, 7); ctx.fill();
    ctx.fillStyle = theme.wallSide;
    this._rr(ctx, x + pad, y + pad + 4, T - pad * 2, T - pad * 2 - 4, 7); ctx.fill();
    ctx.fillStyle = theme.wallTop;
    this._rr(ctx, x + pad, y + pad, T - pad * 2, T - pad * 2 - 6, 7); ctx.fill();
    ctx.fillStyle = theme.wallAccent;
    ctx.globalAlpha = 0.55;
    this._rr(ctx, x + pad + 6, y + pad + 5, T - pad * 2 - 12, 7, 4); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#252042"; ctx.lineWidth = 2;
    this._rr(ctx, x + pad, y + pad, T - pad * 2, T - pad * 2 - 1, 7); ctx.stroke();
  }

  _drawCrate(ctx, gx, gy, T, theme) {
    const x = gx * T, y = gy * T, pad = 3, w = T - pad * 2, h = T - pad * 2;
    ctx.fillStyle = "rgba(37, 32, 66, 0.14)";
    this._rr(ctx, x + pad + 2, y + pad + 4, w, h, 7); ctx.fill();
    ctx.fillStyle = theme.crateSide;
    this._rr(ctx, x + pad, y + pad + 3, w, h - 3, 7); ctx.fill();
    ctx.fillStyle = theme.crateTop;
    this._rr(ctx, x + pad, y + pad, w, h - 6, 7); ctx.fill();
    ctx.fillStyle = theme.crateRibbon;
    ctx.fillRect(x + T / 2 - 3.5, y + pad + 1, 7, h - 7);
    ctx.fillRect(x + pad + 1, y + pad + (h - 6) / 2 - 3.5, w - 2, 7);
    ctx.strokeStyle = "#252042"; ctx.lineWidth = 1.8;
    this._rr(ctx, x + pad, y + pad, w, h - 1, 7); ctx.stroke();
  }

  _drawSuddenBlock(ctx, gx, gy, T) {
    const x = gx * T + 2, y = gy * T + 2, s = T - 4;
    ctx.fillStyle = "#48426d";
    this._rr(ctx, x, y, s, s, 6); ctx.fill();
    ctx.strokeStyle = "#ff4e6a"; ctx.lineWidth = 2.2;
    this._rr(ctx, x + 3, y + 3, s - 6, s - 6, 4); ctx.stroke();
  }

  _drawPowerUp(ctx, pu, T, now) {
    const meta = POWERUP_META[pu.kind] || POWERUP_META.bomb;
    const cx = (pu.gx + 0.5) * T;
    const cy = (pu.gy + 0.5) * T + Math.sin(now * 5 + pu.id) * 2.5;
    const r = T * 0.31;
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.beginPath(); ctx.arc(cx, cy, r + 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = meta.bg;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#252042"; ctx.lineWidth = 2; ctx.stroke();
    ctx.font = `${Math.floor(T * 0.38)}px sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(meta.icon, cx, cy + 1);
  }

  _drawBomb(ctx, b, T, now) {
    const cx = b.x * T, cy = b.y * T;
    const urg = 1 - Math.max(0, b.timer / b.maxTimer);
    const pulse = 1 + Math.sin(now * (8 + urg * 18)) * (0.06 + urg * 0.08);
    const r = T * 0.32 * pulse;
    ctx.fillStyle = "rgba(37, 32, 66, 0.24)";
    ctx.beginPath(); ctx.ellipse(cx, cy + T * 0.28, r * 0.9, r * 0.32, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = urg > 0.72 && Math.floor(now * 16) % 2 === 0 ? "#ff4e6a" : "#2b2745";
    ctx.beginPath(); ctx.arc(cx, cy + 2, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#16132b"; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.beginPath(); ctx.ellipse(cx - r * 0.3, cy - r * 0.22, r * 0.24, r * 0.13, -0.6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(cx + r * 0.2, cy - r * 0.78);
    ctx.quadraticCurveTo(cx + r * 0.55, cy - r * 1.2, cx + r * 0.78, cy - r * 0.92); ctx.stroke();
    ctx.fillStyle = Math.floor(now * 20) % 2 === 0 ? "#fff3b0" : "#ff6b35";
    ctx.beginPath(); ctx.arc(cx + r * 0.78, cy - r * 0.92, 3.8, 0, Math.PI * 2); ctx.fill();
  }

  _drawExplosion(ctx, exp, T) {
    const ratio = Math.max(0, exp.timer / exp.maxTimer);
    const scale = 0.65 + Math.sin(ratio * Math.PI) * 0.35;
    for (const [gx, gy] of exp.cells) {
      const cx = (gx + 0.5) * T, cy = (gy + 0.5) * T;
      const outer = T * 0.47 * scale;
      ctx.save();
      ctx.globalAlpha = Math.min(1, ratio * 1.8);
      ctx.fillStyle = "#ff5d2a";
      this._rr(ctx, cx - outer, cy - outer, outer * 2, outer * 2, outer * 0.55); ctx.fill();
      ctx.fillStyle = "#ffd13b";
      this._rr(ctx, cx - outer * 0.7, cy - outer * 0.7, outer * 1.4, outer * 1.4, outer * 0.45); ctx.fill();
      ctx.fillStyle = "#fffbe6";
      ctx.beginPath(); ctx.arc(cx, cy, T * 0.26 * scale, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  _drawPlayer(ctx, p, px, py, T, now) {
    if (p.invuln > 0 && Math.floor(now * 14) % 2 === 0) return;
    const pal = PLAYER_PALETTES[p.color] || PLAYER_PALETTES.cyan;
    const cx = px * T, cy = py * T;
    const bob = p.moving ? Math.abs(Math.sin(now * 14)) * 3.5 : Math.sin(now * 4 + p.slot) * 1;
    const r = T * 0.35;

    ctx.save();
    ctx.fillStyle = "rgba(37, 32, 66, 0.2)";
    ctx.beginPath(); ctx.ellipse(cx, cy + T * 0.33, r * 0.88, r * 0.3, 0, 0, Math.PI * 2); ctx.fill();

    const foot = p.moving ? Math.sin(now * 16) * 3.5 : 0;
    ctx.fillStyle = pal.dark; ctx.strokeStyle = "#252042"; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.ellipse(cx - r * 0.36, cy + T * 0.24 + foot * 0.4, r * 0.25, r * 0.17, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx + r * 0.36, cy + T * 0.24 - foot * 0.4, r * 0.25, r * 0.17, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    const hy = cy - bob;
    ctx.strokeStyle = "#252042"; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(cx, hy - r * 0.85); ctx.lineTo(cx, hy - r * 1.24); ctx.stroke();
    ctx.fillStyle = pal.light;
    ctx.beginPath(); ctx.arc(cx, hy - r * 1.28, 3.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    ctx.fillStyle = pal.main;
    ctx.beginPath(); ctx.arc(cx, hy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#252042"; ctx.lineWidth = 2.3; ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.4)";
    ctx.beginPath(); ctx.ellipse(cx - r * 0.28, hy - r * 0.46, r * 0.32, r * 0.15, -0.4, 0, Math.PI * 2); ctx.fill();

    let ox = 0, oy = 1;
    if (p.facing === "left") ox = -3.5;
    else if (p.facing === "right") ox = 3.5;
    else if (p.facing === "up") oy = -3.5;
    else if (p.facing === "down") oy = 2.5;

    if (p.facing !== "up") {
      ctx.fillStyle = pal.visor;
      this._rr(ctx, cx - r * 0.6 + ox, hy - r * 0.2 + oy, r * 1.2, r * 0.65, 6); ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(cx - r * 0.25 + ox, hy + r * 0.1 + oy, 3, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.25 + ox, hy + r * 0.1 + oy, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    if (p.hasShield) {
      ctx.strokeStyle = "rgba(155, 93, 229, 0.9)";
      ctx.fillStyle = "rgba(155, 93, 229, 0.18)";
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(cx, hy, r + 5.5 + Math.sin(now * 6) * 1.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    ctx.font = "800 10px Nunito, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "bottom";
    const tw = ctx.measureText(p.name).width + 8;
    ctx.fillStyle = "rgba(37, 32, 66, 0.78)";
    this._rr(ctx, cx - tw / 2, hy - r - 21, tw, 14, 5); ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(p.name, cx, hy - r - 8);
    ctx.restore();
  }

  _drawParticles(ctx, T, dt) {
    const next = [];
    for (const pt of this.particles) {
      pt.life -= dt;
      if (pt.life <= 0) continue;
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      pt.vx *= 0.94; pt.vy *= 0.94;
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.arc(pt.x * T, pt.y * T, pt.r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      next.push(pt);
    }
    this.particles = next;
  }

  _drawPopups(ctx, T, dt) {
    const next = [];
    for (const pop of this.popups) {
      pop.life -= dt;
      if (pop.life <= 0) continue;
      pop.y -= dt * 0.9;
      ctx.save();
      ctx.globalAlpha = Math.min(1, pop.life * 1.6);
      ctx.font = "800 12px Fredoka, sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const tw = ctx.measureText(pop.text).width + 10;
      ctx.fillStyle = pop.bg;
      this._rr(ctx, pop.x * T - tw / 2, pop.y * T - 9, tw, 18, 7); ctx.fill();
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x * T, pop.y * T + 1);
      ctx.restore();
      next.push(pop);
    }
    this.popups = next;
  }
}

window.BombItRenderer = BombItRenderer;
