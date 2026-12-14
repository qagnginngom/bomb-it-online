/**
 * BOMB IT! Web App - Pure JavaScript Game Engine
 * Runs 100% in the browser (for GitHub Pages + PeerJS P2P Host/Guest sync)
 */
(() => {
  const GRID_W = 13;
  const GRID_H = 11;
  const TILE_EMPTY = 0;
  const TILE_WALL = 1;
  const TILE_CRATE = 2;
  const TILE_SUDDEN = 3;

  const POWERUP_TYPES = ["bomb", "fire", "speed", "kick", "shield", "heart"];
  const POWERUP_WEIGHTS = [26, 26, 20, 12, 10, 6];
  const COLORS = ["cyan", "pink", "yellow", "mint"];

  const SPAWN_POINTS = [
    [1, 1],
    [GRID_W - 2, GRID_H - 2],
    [GRID_W - 2, 1],
    [1, GRID_H - 2],
  ];

  const DIRS = {
    up: [0, -1],
    down: [0, 1],
    left: [-1, 0],
    right: [1, 0],
  };

  function pickWeighted(items, weights) {
    let total = 0;
    for (const w of weights) total += w;
    let r = Math.random() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[0];
  }

  class BombItEngine {
    constructor(playersConfig, mapTheme = "candy", mode = "arcade") {
      this.mapTheme = mapTheme;
      this.mode = mode;
      this.grid = Array.from({ length: GRID_H }, () => Array(GRID_W).fill(TILE_EMPTY));
      this.players = new Map();
      this.bombs = new Map();
      this.explosions = [];
      this.powerups = new Map(); // "gx,gy" -> pu
      this.events = [];
      this._nextId = 1;

      this.matchDuration = mode === "arcade" ? 150 : 120;
      this.timeLeft = this.matchDuration;
      this.finished = false;
      this.winnerId = null;
      this.winnerName = null;
      this.winReason = "";

      this.suddenDeath = false;
      this.sdSpiral = this._buildSpiral();
      this.sdIndex = 0;
      this.sdTimer = 0;

      this._generateMap();
      this._spawnPlayers(playersConfig);
    }

    _allocId() {
      return this._nextId++;
    }

    _buildSpiral() {
      const cells = [];
      let left = 1, right = GRID_W - 2, top = 1, bottom = GRID_H - 2;
      while (left <= right && top <= bottom) {
        for (let x = left; x <= right; x++) cells.push([x, top]);
        top++;
        for (let y = top; y <= bottom; y++) cells.push([right, y]);
        right--;
        if (top <= bottom) {
          for (let x = right; x >= left; x--) cells.push([x, bottom]);
          bottom--;
        }
        if (left <= right) {
          for (let y = bottom; y >= top; y--) cells.push([left, y]);
          left++;
        }
      }
      return cells.slice(0, Math.max(0, cells.length - 9));
    }

    _generateMap() {
      for (let y = 0; y < GRID_H; y++) {
        for (let x = 0; x < GRID_W; x++) {
          if (x === 0 || y === 0 || x === GRID_W - 1 || y === GRID_H - 1) {
            this.grid[y][x] = TILE_WALL;
          } else if (x % 2 === 0 && y % 2 === 0) {
            this.grid[y][x] = TILE_WALL;
          } else {
            this.grid[y][x] = TILE_EMPTY;
          }
        }
      }

      const safe = new Set();
      for (const [sx, sy] of SPAWN_POINTS) {
        safe.add(`${sx},${sy}`);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = sx + dx, ny = sy + dy;
          if (nx >= 1 && nx < GRID_W - 1 && ny >= 1 && ny < GRID_H - 1) {
            safe.add(`${nx},${ny}`);
          }
        }
      }

      const crateProb = this.mode === "arcade" ? 0.72 : 0.62;
      for (let y = 1; y < GRID_H - 1; y++) {
        for (let x = 1; x < GRID_W - 1; x++) {
          if (this.grid[y][x] === TILE_EMPTY && !safe.has(`${x},${y}`)) {
            if (Math.random() < crateProb) {
              this.grid[y][x] = TILE_CRATE;
            }
          }
        }
      }

      if (this.mode === "coins") {
        for (let y = 1; y < GRID_H - 1; y++) {
          for (let x = 1; x < GRID_W - 1; x++) {
            if (this.grid[y][x] === TILE_EMPTY && !safe.has(`${x},${y}`) && Math.random() < 0.35) {
              this.powerups.set(`${x},${y}`, { id: this._allocId(), gx: x, gy: y, kind: "coin" });
            }
          }
        }
      }
    }

    _spawnPlayers(configs) {
      configs.slice(0, 4).forEach((cfg, idx) => {
        const [sx, sy] = SPAWN_POINTS[idx];
        const lives = this.mode === "arcade" ? 3 : 5;
        this.players.set(cfg.id, {
          id: cfg.id,
          slot: idx,
          name: cfg.name,
          color: cfg.color || COLORS[idx % COLORS.length],
          isBot: !!cfg.isBot,
          x: sx + 0.5,
          y: sy + 0.5,
          facing: sy < GRID_H / 2 ? "down" : "up",
          moving: false,
          alive: true,
          lives,
          maxLives: lives,
          maxBombs: 1,
          blastRange: 2,
          speedLevel: 0,
          canKick: false,
          hasShield: false,
          invuln: 0,
          score: 0,
          coins: 0,
          kills: 0,
          inputDir: null,
          wantBomb: false,
          botTimer: 0,
          botTargetDir: null,
          passThroughBombs: new Set(),
        });
      });
    }

    setInput(playerId, dir, bomb) {
      const p = this.players.get(playerId);
      if (!p || p.isBot || !p.alive) return;
      p.inputDir = dir && DIRS[dir] ? dir : null;
      if (bomb) p.wantBomb = true;
    }

    step(dt) {
      if (this.finished) return;
      this.events = [];
      this.timeLeft = Math.max(0, this.timeLeft - dt);

      if (this.mode === "arcade" && this.timeLeft <= 35) {
        if (!this.suddenDeath) {
          this.suddenDeath = true;
          this.events.push({ type: "sudden_death" });
        }
        this._updateSuddenDeath(dt);
      }

      const danger = this._computeDangerCells();
      for (const p of this.players.values()) {
        if (p.alive && p.isBot) this._updateBot(p, dt, danger);
      }

      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);
        this._movePlayer(p, dt);
        if (p.wantBomb) {
          p.wantBomb = false;
          this._tryPlaceBomb(p);
        }
        this._checkPowerupPickup(p);
      }

      this._updateBombs(dt);
      this._updateExplosions(dt);
      this._checkWinCondition();
    }

    _updateSuddenDeath(dt) {
      this.sdTimer += dt;
      if (this.sdTimer >= 0.48 && this.sdIndex < this.sdSpiral.length) {
        this.sdTimer = 0;
        const [gx, gy] = this.sdSpiral[this.sdIndex++];
        if (this.grid[gy][gx] !== TILE_WALL) {
          this.grid[gy][gx] = TILE_SUDDEN;
          this.powerups.delete(`${gx},${gy}`);
          for (const [bid, b] of this.bombs.entries()) {
            if (b.gx === gx && b.gy === gy) this.bombs.delete(bid);
          }
          for (const p of this.players.values()) {
            if (p.alive && Math.floor(p.x) === gx && Math.floor(p.y) === gy) {
              p.lives = 0;
              p.alive = false;
              this.events.push({ type: "player_die", playerId: p.id, x: p.x, y: p.y });
            }
          }
        }
      }
    }

    _bombAt(gx, gy) {
      for (const b of this.bombs.values()) {
        if (b.gx === gx && b.gy === gy) return b;
      }
      return null;
    }

    _isSolid(gx, gy, p = null) {
      if (gx < 0 || gy < 0 || gx >= GRID_W || gy >= GRID_H) return true;
      if (this.grid[gy][gx] !== TILE_EMPTY) return true;
      const b = this._bombAt(gx, gy);
      if (b) {
        if (p && p.passThroughBombs.has(b.id)) return false;
        return true;
      }
      return false;
    }

    _movePlayer(p, dt) {
      for (const bid of Array.from(p.passThroughBombs)) {
        const b = this.bombs.get(bid);
        if (!b || Math.abs(p.x - b.x) >= 0.85 || Math.abs(p.y - b.y) >= 0.85) {
          p.passThroughBombs.delete(bid);
        }
      }

      if (!p.inputDir) {
        p.moving = false;
        return;
      }

      const [dx, dy] = DIRS[p.inputDir];
      p.facing = p.inputDir;
      p.moving = true;

      const speed = 3.6 + p.speedLevel * 0.52;
      const dist = speed * dt;
      const r = 0.34;

      if (p.canKick) {
        const tgx = Math.floor(p.x + dx * (r + 0.18));
        const tgy = Math.floor(p.y + dy * (r + 0.18));
        const b = this._bombAt(tgx, tgy);
        if (b && !p.passThroughBombs.has(b.id) && b.vx === 0 && b.vy === 0) {
          if (!this._isSolid(b.gx + dx, b.gy + dy, null)) {
            b.vx = dx * 7.8;
            b.vy = dy * 7.8;
            this.events.push({ type: "kick", x: b.x, y: b.y });
          }
        }
      }

      // Smooth corner-assist sliding
      const align = speed * dt * 1.15;
      if (dx !== 0) {
        const cy = Math.floor(p.y) + 0.5;
        const diff = cy - p.y;
        const ngx = Math.floor(p.x + dx * (r + dist));
        if (!this._isSolid(ngx, Math.floor(p.y), p) && Math.abs(diff) > 0.01) {
          p.y += Math.sign(diff) * Math.min(Math.abs(diff), align);
        }
      } else if (dy !== 0) {
        const cx = Math.floor(p.x) + 0.5;
        const diff = cx - p.x;
        const ngy = Math.floor(p.y + dy * (r + dist));
        if (!this._isSolid(Math.floor(p.x), ngy, p) && Math.abs(diff) > 0.01) {
          p.x += Math.sign(diff) * Math.min(Math.abs(diff), align);
        }
      }

      const nx = p.x + dx * dist;
      const ny = p.y + dy * dist;

      if (dx !== 0) {
        if (!this._collides(nx, p.y, r, p)) {
          p.x = nx;
        } else {
          const edge = dx > 0 ? Math.floor(p.x) + 1 - r : Math.floor(p.x) + r;
          if ((dx > 0 && edge > p.x) || (dx < 0 && edge < p.x)) p.x = edge;
        }
      }
      if (dy !== 0) {
        if (!this._collides(p.x, ny, r, p)) {
          p.y = ny;
        } else {
          const edge = dy > 0 ? Math.floor(p.y) + 1 - r : Math.floor(p.y) + r;
          if ((dy > 0 && edge > p.y) || (dy < 0 && edge < p.y)) p.y = edge;
        }
      }
    }

    _collides(x, y, r, p) {
      const pts = [
        [x - r, y - r],
        [x + r, y - r],
        [x - r, y + r],
        [x + r, y + r],
      ];
      for (const [cx, cy] of pts) {
        if (this._isSolid(Math.floor(cx), Math.floor(cy), p)) return true;
      }
      return false;
    }

    _tryPlaceBomb(p) {
      let active = 0;
      for (const b of this.bombs.values()) if (b.ownerId === p.id) active++;
      if (active >= p.maxBombs) return false;
      const gx = Math.floor(p.x), gy = Math.floor(p.y);
      if (this.grid[gy][gx] !== TILE_EMPTY || this._bombAt(gx, gy)) return false;

      const bid = this._allocId();
      const bomb = {
        id: bid,
        ownerId: p.id,
        gx, gy,
        x: gx + 0.5,
        y: gy + 0.5,
        range: p.blastRange,
        timer: 2.4,
        maxTimer: 2.4,
        vx: 0,
        vy: 0,
      };
      this.bombs.set(bid, bomb);
      for (const other of this.players.values()) {
        if (other.alive && Math.abs(other.x - bomb.x) < 0.82 && Math.abs(other.y - bomb.y) < 0.82) {
          other.passThroughBombs.add(bid);
        }
      }
      this.events.push({ type: "bomb_place", gx, gy, playerId: p.id });
      return true;
    }

    _checkPowerupPickup(p) {
      const gx = Math.floor(p.x), gy = Math.floor(p.y);
      const key = `${gx},${gy}`;
      const pu = this.powerups.get(key);
      if (!pu) return;
      this.powerups.delete(key);

      let label = "";
      if (pu.kind === "bomb") { p.maxBombs = Math.min(6, p.maxBombs + 1); label = "+1 BOM!"; }
      else if (pu.kind === "fire") { p.blastRange = Math.min(6, p.blastRange + 1); label = "+1 LỬA!"; }
      else if (pu.kind === "speed") { p.speedLevel = Math.min(4, p.speedLevel + 1); label = "TỐC ĐỘ!"; }
      else if (pu.kind === "kick") { p.canKick = true; label = "ĐÁ BOM!"; }
      else if (pu.kind === "shield") { p.hasShield = true; label = "KHIÊN!"; }
      else if (pu.kind === "heart") { p.lives = Math.min(p.maxLives, p.lives + 1); label = "+1 TIM!"; }
      else if (pu.kind === "coin") { p.coins += 1; p.score += 100; label = "+1 XU!"; }

      p.score += 50;
      this.events.push({ type: "powerup", kind: pu.kind, label, x: gx + 0.5, y: gy + 0.5, playerId: p.id });
    }

    _updateBombs(dt) {
      const toExplode = [];
      for (const [bid, b] of this.bombs.entries()) {
        if (b.vx !== 0 || b.vy !== 0) {
          const nx = b.x + b.vx * dt;
          const ny = b.y + b.vy * dt;
          const dirX = Math.sign(b.vx), dirY = Math.sign(b.vy);
          const cgx = Math.floor(nx + dirX * 0.45);
          const cgy = Math.floor(ny + dirY * 0.45);
          let blocked = false;
          if (cgx < 0 || cgy < 0 || cgx >= GRID_W || cgy >= GRID_H || this.grid[cgy][cgx] !== TILE_EMPTY) {
            blocked = true;
          } else {
            const ob = this._bombAt(cgx, cgy);
            if (ob && ob.id !== b.id) blocked = true;
            for (const p of this.players.values()) {
              if (p.alive && Math.abs(p.x - nx) < 0.65 && Math.abs(p.y - ny) < 0.65 && !p.passThroughBombs.has(b.id)) {
                blocked = true;
                break;
              }
            }
          }
          if (blocked) {
            b.vx = 0; b.vy = 0;
            b.gx = Math.floor(b.x); b.gy = Math.floor(b.y);
            b.x = b.gx + 0.5; b.y = b.gy + 0.5;
          } else {
            b.x = nx; b.y = ny;
            b.gx = Math.floor(b.x); b.gy = Math.floor(b.y);
          }
        }
        b.timer -= dt;
        if (b.timer <= 0) toExplode.push(bid);
      }
      for (const bid of toExplode) {
        if (this.bombs.has(bid)) this._detonateBomb(bid);
      }
    }

    _detonateBomb(bid) {
      const b = this.bombs.get(bid);
      if (!b) return;
      this.bombs.delete(bid);

      const cells = [[b.gx, b.gy, "center"]];
      const chain = [];
      const specs = [
        [0, -1, "v", "end_u"],
        [0, 1, "v", "end_d"],
        [-1, 0, "h", "end_l"],
        [1, 0, "h", "end_r"],
      ];

      for (const [dx, dy, mid, end] of specs) {
        for (let step = 1; step <= b.range; step++) {
          const nx = b.gx + dx * step;
          const ny = b.gy + dy * step;
          if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) break;
          const tile = this.grid[ny][nx];
          if (tile === TILE_WALL || tile === TILE_SUDDEN) break;

          if (tile === TILE_CRATE) {
            this.grid[ny][nx] = TILE_EMPTY;
            cells.push([nx, ny, end]);
            this._onCrateBreak(nx, ny, b.ownerId);
            break;
          }

          const pu = this.powerups.get(`${nx},${ny}`);
          if (pu && pu.kind !== "coin") this.powerups.delete(`${nx},${ny}`);

          const ob = this._bombAt(nx, ny);
          if (ob) chain.push(ob.id);

          cells.push([nx, ny, step === b.range ? end : mid]);
        }
      }

      this.explosions.push({
        id: this._allocId(),
        ownerId: b.ownerId,
        cells,
        timer: 0.52,
        maxTimer: 0.52,
      });
      this.events.push({ type: "explode", x: b.gx + 0.5, y: b.gy + 0.5, range: b.range });

      for (const cid of chain) {
        if (this.bombs.has(cid)) this._detonateBomb(cid);
      }
    }

    _onCrateBreak(gx, gy, ownerId) {
      const owner = this.players.get(ownerId);
      if (owner) owner.score += 20;
      this.events.push({ type: "crate_break", gx, gy });

      if (this.mode === "coins") {
        if (Math.random() < 0.55) {
          const kind = Math.random() < 0.65 ? "coin" : pickWeighted(POWERUP_TYPES, POWERUP_WEIGHTS);
          this.powerups.set(`${gx},${gy}`, { id: this._allocId(), gx, gy, kind });
        }
      } else if (Math.random() < 0.38) {
        const kind = pickWeighted(POWERUP_TYPES, POWERUP_WEIGHTS);
        this.powerups.set(`${gx},${gy}`, { id: this._allocId(), gx, gy, kind });
      }
    }

    _updateExplosions(dt) {
      const next = [];
      const hot = new Map();
      for (const exp of this.explosions) {
        exp.timer -= dt;
        if (exp.timer > 0) {
          next.push(exp);
          if (exp.timer > 0.12) {
            for (const [gx, gy] of exp.cells) hot.set(`${gx},${gy}`, exp.ownerId);
          }
        }
      }
      this.explosions = next;
      if (hot.size === 0) return;

      for (const p of this.players.values()) {
        if (!p.alive || p.invuln > 0) continue;
        const key = `${Math.floor(p.x)},${Math.floor(p.y)}`;
        if (!hot.has(key)) continue;

        const attackerId = hot.get(key);
        if (p.hasShield) {
          p.hasShield = false;
          p.invuln = 1.6;
          this.events.push({ type: "shield_break", playerId: p.id, x: p.x, y: p.y });
        } else {
          p.lives -= 1;
          p.invuln = 2.0;
          const attacker = this.players.get(attackerId);
          if (attacker && attacker.id !== p.id) attacker.score += 150;
          if (p.lives <= 0) {
            p.alive = false;
            if (attacker && attacker.id !== p.id) {
              attacker.kills += 1;
              attacker.score += 300;
            }
            if (this.mode === "coins" && p.coins > 0) {
              p.coins = Math.max(0, p.coins - 3);
              const gx = Math.floor(p.x), gy = Math.floor(p.y);
              this.powerups.set(`${gx},${gy}`, { id: this._allocId(), gx, gy, kind: "coin" });
            }
            this.events.push({ type: "player_die", playerId: p.id, name: p.name, x: p.x, y: p.y });
          } else {
            this.events.push({ type: "player_hit", playerId: p.id, x: p.x, y: p.y, lives: p.lives });
          }
        }
      }
    }

    _checkWinCondition() {
      const alive = Array.from(this.players.values()).filter((p) => p.alive);
      if (this.mode === "arcade") {
        if (alive.length === 1) {
          this.finished = true;
          this.winnerId = alive[0].id;
          this.winnerName = alive[0].name;
          this.winReason = "Người sống sót cuối cùng!";
        } else if (alive.length === 0) {
          this.finished = true;
          this.winnerId = null;
          this.winnerName = "Hòa nhau!";
          this.winReason = "Tất cả cùng nổ tung!";
        } else if (this.timeLeft <= 0) {
          this.finished = true;
          alive.sort((a, b) => b.lives - a.lives || b.score - a.score);
          this.winnerId = alive[0].id;
          this.winnerName = alive[0].name;
          this.winReason = "Hết giờ - Nhiều tim & điểm nhất!";
        }
      } else if (this.timeLeft <= 0 || alive.length <= 1) {
        this.finished = true;
        const all = Array.from(this.players.values()).sort((a, b) => b.coins - a.coins || b.score - a.score);
        this.winnerId = all[0].id;
        this.winnerName = all[0].name;
        this.winReason = `Vua nhặt xu (${all[0].coins} xu)!`;
      }
    }

    _computeDangerCells() {
      const danger = new Set();
      for (const exp of this.explosions) {
        for (const [gx, gy] of exp.cells) danger.add(`${gx},${gy}`);
      }
      for (const b of this.bombs.values()) {
        danger.add(`${b.gx},${b.gy}`);
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
          for (let step = 1; step <= b.range; step++) {
            const nx = b.gx + dx * step, ny = b.gy + dy * step;
            if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H || this.grid[ny][nx] !== TILE_EMPTY) break;
            danger.add(`${nx},${ny}`);
          }
        }
      }
      return danger;
    }

    _updateBot(p, dt, danger) {
      p.botTimer -= dt;
      const gx = Math.floor(p.x), gy = Math.floor(p.y);

      if (danger.has(`${gx},${gy}`)) {
        const esc = this._bfsDir(gx, gy, p, (cx, cy) => !danger.has(`${cx},${cy}`), false, 7, danger);
        if (esc) {
          p.inputDir = esc;
          p.botTargetDir = esc;
          p.botTimer = 0.14;
          return;
        }
      }

      if (p.botTimer > 0 && p.botTargetDir) {
        const [dx, dy] = DIRS[p.botTargetDir];
        if (!danger.has(`${gx + dx},${gy + dy}`) && !this._isSolid(gx + dx, gy + dy, p)) {
          p.inputDir = p.botTargetDir;
          return;
        }
      }

      p.botTimer = 0.22 + Math.random() * 0.2;

      const puDir = this._bfsDir(gx, gy, p, (cx, cy) => this.powerups.has(`${cx},${cy}`) && !danger.has(`${cx},${cy}`), true, 6, danger);
      if (puDir) {
        p.botTargetDir = puDir;
        p.inputDir = puDir;
        return;
      }

      let nearTarget = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = gx + dx, ny = gy + dy;
        if (nx >= 0 && ny >= 0 && nx < GRID_W && ny < GRID_H && this.grid[ny][nx] === TILE_CRATE) nearTarget = true;
      }
      for (const other of this.players.values()) {
        if (other.id !== p.id && other.alive && Math.abs(Math.floor(other.x) - gx) + Math.abs(Math.floor(other.y) - gy) <= 2) {
          nearTarget = true;
        }
      }

      let activeBombs = 0;
      for (const b of this.bombs.values()) if (b.ownerId === p.id) activeBombs++;

      if (nearTarget && activeBombs < p.maxBombs && !danger.has(`${gx},${gy}`)) {
        const sim = new Set(danger);
        sim.add(`${gx},${gy}`);
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
          for (let step = 1; step <= p.blastRange; step++) {
            const nx = gx + dx * step, ny = gy + dy * step;
            if (nx >= 0 && ny >= 0 && nx < GRID_W && ny < GRID_H && this.grid[ny][nx] === TILE_EMPTY) sim.add(`${nx},${ny}`);
            else break;
          }
        }
        const esc = this._bfsDir(gx, gy, p, (cx, cy) => !sim.has(`${cx},${cy}`), false, 5, sim);
        if (esc) {
          p.wantBomb = true;
          p.botTargetDir = esc;
          p.inputDir = esc;
          p.botTimer = 0.28;
          return;
        }
      }

      const crateDir = this._bfsDir(
        gx, gy, p,
        (cx, cy) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
          const nx = cx + dx, ny = cy + dy;
          return nx >= 0 && ny >= 0 && nx < GRID_W && ny < GRID_H && this.grid[ny][nx] === TILE_CRATE;
        }),
        true, 9, danger
      );
      if (crateDir) {
        p.botTargetDir = crateDir;
        p.inputDir = crateDir;
        return;
      }

      const safeDirs = Object.entries(DIRS)
        .filter(([, [dx, dy]]) => !this._isSolid(gx + dx, gy + dy, p) && !danger.has(`${gx + dx},${gy + dy}`))
        .map(([k]) => k);
      if (safeDirs.length) {
        const ch = safeDirs[Math.floor(Math.random() * safeDirs.length)];
        p.botTargetDir = ch;
        p.inputDir = ch;
      } else {
        p.botTargetDir = null;
        p.inputDir = null;
      }
    }

    _bfsDir(sx, sy, p, goalFn, avoidDanger, maxDepth, danger) {
      const q = [[sx, sy, null, 0]];
      const visited = new Set([`${sx},${sy}`]);
      const dirList = Object.entries(DIRS);

      while (q.length) {
        const [cx, cy, firstDir, depth] = q.shift();
        if (depth > 0 && goalFn(cx, cy)) return firstDir;
        if (depth >= maxDepth) continue;

        for (let i = dirList.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [dirList[i], dirList[j]] = [dirList[j], dirList[i]];
        }
        for (const [dname, [dx, dy]] of dirList) {
          const nx = cx + dx, ny = cy + dy;
          const key = `${nx},${ny}`;
          if (visited.has(key) || this._isSolid(nx, ny, p)) continue;
          if (avoidDanger && danger.has(key)) continue;
          visited.add(key);
          q.push([nx, ny, firstDir || dname, depth + 1]);
        }
      }
      return null;
    }

    getState() {
      return {
        grid: this.grid,
        mapTheme: this.mapTheme,
        mode: this.mode,
        timeLeft: Number(this.timeLeft.toFixed(1)),
        suddenDeath: this.suddenDeath,
        players: Array.from(this.players.values()).map((p) => ({
          id: p.id,
          slot: p.slot,
          name: p.name,
          color: p.color,
          isBot: p.isBot,
          x: Number(p.x.toFixed(3)),
          y: Number(p.y.toFixed(3)),
          facing: p.facing,
          moving: p.moving,
          alive: p.alive,
          lives: p.lives,
          maxBombs: p.maxBombs,
          blastRange: p.blastRange,
          speedLevel: p.speedLevel,
          canKick: p.canKick,
          hasShield: p.hasShield,
          invuln: Number(p.invuln.toFixed(2)),
          score: p.score,
          coins: p.coins,
          kills: p.kills,
        })),
        bombs: Array.from(this.bombs.values()).map((b) => ({
          id: b.id,
          gx: b.gx,
          gy: b.gy,
          x: Number(b.x.toFixed(3)),
          y: Number(b.y.toFixed(3)),
          range: b.range,
          timer: Number(b.timer.toFixed(2)),
          maxTimer: b.maxTimer,
        })),
        explosions: this.explosions.map((e) => ({
          id: e.id,
          cells: e.cells,
          timer: Number(e.timer.toFixed(2)),
          maxTimer: e.maxTimer,
        })),
        powerups: Array.from(this.powerups.values()),
        events: this.events,
        finished: this.finished,
        winnerId: this.winnerId,
        winnerName: this.winnerName,
        winReason: this.winReason,
      };
    }
  }

  window.BombItEngine = BombItEngine;
})();
