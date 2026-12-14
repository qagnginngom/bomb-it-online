"""Authoritative Bomb It-style multiplayer game simulation engine."""

from __future__ import annotations

import math
import random
import time
from dataclasses import dataclass, field
from typing import Any

GRID_W = 13
GRID_H = 11

# Tile types
TILE_EMPTY = 0
TILE_WALL = 1       # Indestructible wall
TILE_CRATE = 2      # Destructible crate
TILE_SUDDEN = 3     # Falling sudden-death indestructible block

POWERUP_TYPES = ["bomb", "fire", "speed", "kick", "shield", "heart"]
POWERUP_WEIGHTS = [26, 26, 20, 12, 10, 6]

CHARACTER_COLORS = ["cyan", "pink", "yellow", "mint"]

SPAWN_POINTS = [
    (1, 1),
    (GRID_W - 2, GRID_H - 2),
    (GRID_W - 2, 1),
    (1, GRID_H - 2),
]

DIRS = {
    "up": (0, -1),
    "down": (0, 1),
    "left": (-1, 0),
    "right": (1, 0),
}


@dataclass
class Player:
    id: str
    slot: int
    name: str
    color: str
    is_bot: bool = False
    x: float = 1.5
    y: float = 1.5
    facing: str = "down"
    moving: bool = False
    alive: bool = True
    lives: int = 3
    max_lives: int = 3
    max_bombs: int = 1
    blast_range: int = 2
    speed_level: int = 0
    can_kick: bool = False
    has_shield: bool = False
    invuln_timer: float = 0.0
    score: int = 0
    coins: int = 0
    kills: int = 0
    # Input state
    input_dir: str | None = None
    want_bomb: bool = False
    # Bot AI state
    bot_timer: float = 0.0
    bot_target_dir: str | None = None
    # Bomb pass-through: set of bomb IDs player is currently overlapping
    pass_through_bombs: set[int] = field(default_factory=set)

    @property
    def speed(self) -> float:
        # Tiles per second
        return 3.6 + self.speed_level * 0.52

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "slot": self.slot,
            "name": self.name,
            "color": self.color,
            "isBot": self.is_bot,
            "x": round(self.x, 3),
            "y": round(self.y, 3),
            "facing": self.facing,
            "moving": self.moving,
            "alive": self.alive,
            "lives": self.lives,
            "maxBombs": self.max_bombs,
            "blastRange": self.blast_range,
            "speedLevel": self.speed_level,
            "canKick": self.can_kick,
            "hasShield": self.has_shield,
            "invuln": round(self.invuln_timer, 2),
            "score": self.score,
            "coins": self.coins,
            "kills": self.kills,
        }


@dataclass
class Bomb:
    id: int
    owner_id: str
    gx: int
    gy: int
    x: float
    y: float
    blast_range: int
    timer: float = 2.4
    max_timer: float = 2.4
    vx: float = 0.0
    vy: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "ownerId": self.owner_id,
            "gx": self.gx,
            "gy": self.gy,
            "x": round(self.x, 3),
            "y": round(self.y, 3),
            "range": self.blast_range,
            "timer": round(self.timer, 2),
            "maxTimer": self.max_timer,
        }


@dataclass
class Explosion:
    id: int
    owner_id: str
    cells: list[tuple[int, int, str]]  # (gx, gy, kind: center|h|v|end_u|end_d|end_l|end_r)
    timer: float = 0.52
    max_timer: float = 0.52

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "cells": [[c[0], c[1], c[2]] for c in self.cells],
            "timer": round(self.timer, 2),
            "maxTimer": self.max_timer,
        }


@dataclass
class PowerUp:
    id: int
    gx: int
    gy: int
    kind: str  # bomb, fire, speed, kick, shield, heart, coin
    spawn_time: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "gx": self.gx,
            "gy": self.gy,
            "kind": self.kind,
        }


class BombItGame:
    """Self-contained simulation for a single Bomb It match."""

    def __init__(
        self,
        players_config: list[dict[str, Any]],
        map_theme: str = "candy",
        mode: str = "arcade",
    ) -> None:
        self.map_theme = map_theme
        self.mode = mode  # "arcade" or "coins"
        self.grid: list[list[int]] = [[TILE_EMPTY] * GRID_W for _ in range(GRID_H)]
        self.players: dict[str, Player] = {}
        self.bombs: dict[int, Bomb] = {}
        self.explosions: list[Explosion] = []
        self.powerups: dict[tuple[int, int], PowerUp] = {}
        self.events: list[dict[str, Any]] = []  # One-shot FX events sent per tick

        self._next_id = 1
        self.match_duration = 150.0 if mode == "arcade" else 120.0
        self.time_left = self.match_duration
        self.started_at = time.monotonic()
        self.finished = False
        self.winner_id: str | None = None
        self.winner_name: str | None = None
        self.win_reason: str = ""

        # Sudden death spiral state
        self.sudden_death_active = False
        self.sd_spiral: list[tuple[int, int]] = self._build_spiral()
        self.sd_index = 0
        self.sd_timer = 0.0

        self._generate_map()
        self._spawn_players(players_config)

    def _alloc_id(self) -> int:
        val = self._next_id
        self._next_id += 1
        return val

    def _build_spiral(self) -> list[tuple[int, int]]:
        cells: list[tuple[int, int]] = []
        left, right, top, bottom = 1, GRID_W - 2, 1, GRID_H - 2
        while left <= right and top <= bottom:
            for x in range(left, right + 1):
                cells.append((x, top))
            top += 1
            for y in range(top, bottom + 1):
                cells.append((right, y))
            right -= 1
            if top <= bottom:
                for x in range(right, left - 1, -1):
                    cells.append((x, bottom))
                bottom -= 1
            if left <= right:
                for y in range(bottom, top - 1, -1):
                    cells.append((left, y))
                left += 1
        # Keep center 3x3 open at the very end
        return cells[:-9]

    def _generate_map(self) -> None:
        # Outer border + checkerboard indestructible walls
        for y in range(GRID_H):
            for x in range(GRID_W):
                if x == 0 or y == 0 or x == GRID_W - 1 or y == GRID_H - 1:
                    self.grid[y][x] = TILE_WALL
                elif x % 2 == 0 and y % 2 == 0:
                    self.grid[y][x] = TILE_WALL
                else:
                    self.grid[y][x] = TILE_EMPTY

        # Keep spawn corners + adjacent tiles clear so players never start trapped
        safe_cells: set[tuple[int, int]] = set()
        for sx, sy in SPAWN_POINTS:
            safe_cells.add((sx, sy))
            for dx, dy in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
                nx, ny = sx + dx, sy + dy
                if 1 <= nx < GRID_W - 1 and 1 <= ny < GRID_H - 1:
                    safe_cells.add((nx, ny))

        # Fill destructible crates (~68% density for lively Bomb It layout)
        crate_prob = 0.72 if self.mode == "arcade" else 0.62
        for y in range(1, GRID_H - 1):
            for x in range(1, GRID_W - 1):
                if self.grid[y][x] == TILE_EMPTY and (x, y) not in safe_cells:
                    if random.random() < crate_prob:
                        self.grid[y][x] = TILE_CRATE

        # In Coin Rush, scatter some starter coins on open cells
        if self.mode == "coins":
            for y in range(1, GRID_H - 1):
                for x in range(1, GRID_W - 1):
                    if self.grid[y][x] == TILE_EMPTY and (x, y) not in safe_cells:
                        if random.random() < 0.35:
                            self.powerups[(x, y)] = PowerUp(
                                id=self._alloc_id(),
                                gx=x,
                                gy=y,
                                kind="coin",
                                spawn_time=time.monotonic(),
                            )

    def _spawn_players(self, configs: list[dict[str, Any]]) -> None:
        for idx, cfg in enumerate(configs[:4]):
            sx, sy = SPAWN_POINTS[idx]
            p = Player(
                id=cfg["id"],
                slot=idx,
                name=cfg["name"],
                color=cfg.get("color", CHARACTER_COLORS[idx % len(CHARACTER_COLORS)]),
                is_bot=cfg.get("isBot", False),
                x=sx + 0.5,
                y=sy + 0.5,
                facing="down" if sy < GRID_H // 2 else "up",
                lives=3 if self.mode == "arcade" else 5,
                max_lives=3 if self.mode == "arcade" else 5,
            )
            self.players[p.id] = p

    def set_input(self, player_id: str, direction: str | None, bomb: bool) -> None:
        p = self.players.get(player_id)
        if not p or p.is_bot or not p.alive:
            return
        p.input_dir = direction if direction in DIRS else None
        if bomb:
            p.want_bomb = True

    def step(self, dt: float) -> None:
        if self.finished:
            return

        self.events.clear()
        self.time_left = max(0.0, self.time_left - dt)

        # Sudden death in final 35 seconds (arcade mode)
        if self.mode == "arcade" and self.time_left <= 35.0:
            if not self.sudden_death_active:
                self.sudden_death_active = True
                self.events.append({"type": "sudden_death"})
            self._update_sudden_death(dt)

        # Update bots AI decisions
        danger_cells = self._compute_danger_cells()
        for p in self.players.values():
            if p.alive and p.is_bot:
                self._update_bot(p, dt, danger_cells)

        # Update players movement & bomb placement
        for p in self.players.values():
            if not p.alive:
                continue
            if p.invuln_timer > 0:
                p.invuln_timer = max(0.0, p.invuln_timer - dt)
            self._move_player(p, dt)
            if p.want_bomb:
                p.want_bomb = False
                self._try_place_bomb(p)
            self._check_powerup_pickup(p)

        # Update sliding/kicked bombs & fuse timers
        self._update_bombs(dt)

        # Update explosions & check player hits
        self._update_explosions(dt)

        # Check win conditions
        self._check_win_condition()

    def _update_sudden_death(self, dt: float) -> None:
        self.sd_timer += dt
        if self.sd_timer >= 0.48 and self.sd_index < len(self.sd_spiral):
            self.sd_timer = 0.0
            gx, gy = self.sd_spiral[self.sd_index]
            self.sd_index += 1
            if self.grid[gy][gx] != TILE_WALL:
                self.grid[gy][gx] = TILE_SUDDEN
                self.powerups.pop((gx, gy), None)
                # Remove any bomb on that tile
                for bid, b in list(self.bombs.items()):
                    if b.gx == gx and b.gy == gy:
                        del self.bombs[bid]
                # Crush players standing on that tile
                for p in self.players.values():
                    if p.alive and int(p.x) == gx and int(p.y) == gy:
                        p.lives = 0
                        p.alive = False
                        self.events.append({"type": "player_die", "playerId": p.id, "x": p.x, "y": p.y})
                self.events.append({"type": "sd_block", "gx": gx, "gy": gy})

    def _bomb_at(self, gx: int, gy: int) -> Bomb | None:
        for b in self.bombs.values():
            if b.gx == gx and b.gy == gy:
                return b
        return None

    def _is_tile_solid(self, gx: int, gy: int, player: Player | None = None) -> bool:
        if gx < 0 or gy < 0 or gx >= GRID_W or gy >= GRID_H:
            return True
        if self.grid[gy][gx] != TILE_EMPTY:
            return True
        b = self._bomb_at(gx, gy)
        if b is not None:
            if player is not None and b.id in player.pass_through_bombs:
                return False
            return True
        return False

    def _move_player(self, p: Player, dt: float) -> None:
        # Clean up pass-through bombs that the player no longer overlaps
        still_overlapping: set[int] = set()
        for bid in list(p.pass_through_bombs):
            b = self.bombs.get(bid)
            if b and abs(p.x - b.x) < 0.85 and abs(p.y - b.y) < 0.85:
                still_overlapping.add(bid)
        p.pass_through_bombs = still_overlapping

        if not p.input_dir:
            p.moving = False
            return

        dx, dy = DIRS[p.input_dir]
        p.facing = p.input_dir
        p.moving = True

        dist = p.speed * dt
        radius = 0.34

        # Check bomb kicking if moving into a bomb
        if p.can_kick:
            target_gx = int(p.x + dx * (radius + 0.18))
            target_gy = int(p.y + dy * (radius + 0.18))
            b = self._bomb_at(target_gx, target_gy)
            if b and b.id not in p.pass_through_bombs and b.vx == 0 and b.vy == 0:
                next_gx, next_gy = b.gx + dx, b.gy + dy
                if not self._is_tile_solid(next_gx, next_gy, None):
                    b.vx = dx * 7.8
                    b.vy = dy * 7.8
                    self.events.append({"type": "kick", "x": b.x, "y": b.y})

        # Corner-assist alignment (classic Bomberman/Bomb It smooth feel)
        align_speed = p.speed * dt * 1.15
        if dx != 0:
            center_y = math.floor(p.y) + 0.5
            diff_y = center_y - p.y
            next_gx = int(p.x + dx * (radius + dist))
            cur_gy = int(p.y)
            if not self._is_tile_solid(next_gx, cur_gy, p) and abs(diff_y) > 0.01:
                step_y = math.copysign(min(abs(diff_y), align_speed), diff_y)
                p.y += step_y
        elif dy != 0:
            center_x = math.floor(p.x) + 0.5
            diff_x = center_x - p.x
            next_gy = int(p.y + dy * (radius + dist))
            cur_gx = int(p.x)
            if not self._is_tile_solid(cur_gx, next_gy, p) and abs(diff_x) > 0.01:
                step_x = math.copysign(min(abs(diff_x), align_speed), diff_x)
                p.x += step_x

        # Attempt axis movement with bounding-box collision
        nx = p.x + dx * dist
        ny = p.y + dy * dist

        if dx != 0:
            if not self._collides_at(nx, p.y, radius, p):
                p.x = nx
            else:
                # Snap neatly to tile edge
                edge = (math.floor(p.x) + 1 - radius) if dx > 0 else (math.floor(p.x) + radius)
                if (dx > 0 and edge > p.x) or (dx < 0 and edge < p.x):
                    p.x = edge
        if dy != 0:
            if not self._collides_at(p.x, ny, radius, p):
                p.y = ny
            else:
                edge = (math.floor(p.y) + 1 - radius) if dy > 0 else (math.floor(p.y) + radius)
                if (dy > 0 and edge > p.y) or (dy < 0 and edge < p.y):
                    p.y = edge

    def _collides_at(self, x: float, y: float, r: float, p: Player) -> bool:
        corners = [
            (x - r, y - r),
            (x + r, y - r),
            (x - r, y + r),
            (x + r, y + r),
        ]
        for cx, cy in corners:
            gx, gy = int(math.floor(cx)), int(math.floor(cy))
            if self._is_tile_solid(gx, gy, p):
                return True
        return False

    def _try_place_bomb(self, p: Player) -> bool:
        active = sum(1 for b in self.bombs.values() if b.owner_id == p.id)
        if active >= p.max_bombs:
            return False
        gx, gy = int(p.x), int(p.y)
        if self.grid[gy][gx] != TILE_EMPTY:
            return False
        if self._bomb_at(gx, gy) is not None:
            return False

        bid = self._alloc_id()
        bomb = Bomb(
            id=bid,
            owner_id=p.id,
            gx=gx,
            gy=gy,
            x=gx + 0.5,
            y=gy + 0.5,
            blast_range=p.blast_range,
        )
        self.bombs[bid] = bomb
        # Allow any player currently standing on this tile to walk off it
        for other in self.players.values():
            if other.alive and abs(other.x - bomb.x) < 0.82 and abs(other.y - bomb.y) < 0.82:
                other.pass_through_bombs.add(bid)

        self.events.append({"type": "bomb_place", "gx": gx, "gy": gy, "playerId": p.id})
        return True

    def _check_powerup_pickup(self, p: Player) -> None:
        gx, gy = int(p.x), int(p.y)
        pu = self.powerups.get((gx, gy))
        if not pu:
            return
        del self.powerups[(gx, gy)]
        label = ""
        if pu.kind == "bomb":
            p.max_bombs = min(6, p.max_bombs + 1)
            label = "+1 BOM!"
        elif pu.kind == "fire":
            p.blast_range = min(6, p.blast_range + 1)
            label = "+1 LỬA!"
        elif pu.kind == "speed":
            p.speed_level = min(4, p.speed_level + 1)
            label = "TỐC ĐỘ!"
        elif pu.kind == "kick":
            p.can_kick = True
            label = "ĐÁ BOM!"
        elif pu.kind == "shield":
            p.has_shield = True
            label = "KHIÊN!"
        elif pu.kind == "heart":
            p.lives = min(p.max_lives, p.lives + 1)
            label = "+1 TIM!"
        elif pu.kind == "coin":
            p.coins += 1
            p.score += 100
            label = "+1 XU!"

        p.score += 50
        self.events.append({
            "type": "powerup",
            "kind": pu.kind,
            "label": label,
            "x": gx + 0.5,
            "y": gy + 0.5,
            "playerId": p.id,
        })

    def _update_bombs(self, dt: float) -> None:
        to_explode: list[int] = []

        for bid, b in list(self.bombs.items()):
            # Handle kicked sliding bombs
            if b.vx != 0 or b.vy != 0:
                nx = b.x + b.vx * dt
                ny = b.y + b.vy * dt
                dir_x = 1 if b.vx > 0 else (-1 if b.vx < 0 else 0)
                dir_y = 1 if b.vy > 0 else (-1 if b.vy < 0 else 0)
                check_gx = int(nx + dir_x * 0.45)
                check_gy = int(ny + dir_y * 0.45)

                blocked = False
                if check_gx < 0 or check_gy < 0 or check_gx >= GRID_W or check_gy >= GRID_H:
                    blocked = True
                elif self.grid[check_gy][check_gx] != TILE_EMPTY:
                    blocked = True
                else:
                    other_b = self._bomb_at(check_gx, check_gy)
                    if other_b is not None and other_b.id != b.id:
                        blocked = True
                    # Stop if hitting a player
                    for p in self.players.values():
                        if p.alive and abs(p.x - nx) < 0.65 and abs(p.y - ny) < 0.65:
                            if b.id not in p.pass_through_bombs:
                                blocked = True
                                break

                if blocked:
                    b.vx = 0.0
                    b.vy = 0.0
                    b.gx = int(b.x)
                    b.gy = int(b.y)
                    b.x = b.gx + 0.5
                    b.y = b.gy + 0.5
                else:
                    b.x = nx
                    b.y = ny
                    b.gx = int(b.x)
                    b.gy = int(b.y)

            b.timer -= dt
            if b.timer <= 0:
                to_explode.append(bid)

        for bid in to_explode:
            if bid in self.bombs:
                self._detonate_bomb(bid)

    def _detonate_bomb(self, bid: int) -> None:
        b = self.bombs.pop(bid, None)
        if not b:
            return

        cells: list[tuple[int, int, str]] = [(b.gx, b.gy, "center")]
        chain_bombs: list[int] = []

        dir_specs = [
            (0, -1, "v", "end_u"),
            (0, 1, "v", "end_d"),
            (-1, 0, "h", "end_l"),
            (1, 0, "h", "end_r"),
        ]

        for dx, dy, mid_kind, end_kind in dir_specs:
            for step in range(1, b.blast_range + 1):
                nx = b.gx + dx * step
                ny = b.gy + dy * step
                if nx < 0 or ny < 0 or nx >= GRID_W or ny >= GRID_H:
                    break
                tile = self.grid[ny][nx]
                if tile in (TILE_WALL, TILE_SUDDEN):
                    break

                is_end = step == b.blast_range
                if tile == TILE_CRATE:
                    self.grid[ny][nx] = TILE_EMPTY
                    cells.append((nx, ny, end_kind))
                    self._on_crate_destroyed(nx, ny, b.owner_id)
                    break

                # Destroy existing powerups caught in blast (except coins in coin rush)
                pu = self.powerups.get((nx, ny))
                if pu and pu.kind != "coin":
                    del self.powerups[(nx, ny)]

                # Chain-react another bomb
                other_b = self._bomb_at(nx, ny)
                if other_b is not None:
                    chain_bombs.append(other_b.id)

                cells.append((nx, ny, end_kind if is_end else mid_kind))

        exp = Explosion(
            id=self._alloc_id(),
            owner_id=b.owner_id,
            cells=cells,
        )
        self.explosions.append(exp)
        self.events.append({
            "type": "explode",
            "x": b.gx + 0.5,
            "y": b.gy + 0.5,
            "range": b.blast_range,
        })

        for cbid in chain_bombs:
            if cbid in self.bombs:
                self._detonate_bomb(cbid)

    def _on_crate_destroyed(self, gx: int, gy: int, owner_id: str) -> None:
        owner = self.players.get(owner_id)
        if owner:
            owner.score += 20

        self.events.append({"type": "crate_break", "gx": gx, "gy": gy})

        if self.mode == "coins":
            if random.random() < 0.55:
                kind = "coin" if random.random() < 0.65 else random.choices(POWERUP_TYPES, weights=POWERUP_WEIGHTS, k=1)[0]
                self.powerups[(gx, gy)] = PowerUp(
                    id=self._alloc_id(),
                    gx=gx,
                    gy=gy,
                    kind=kind,
                    spawn_time=time.monotonic(),
                )
        else:
            if random.random() < 0.38:
                kind = random.choices(POWERUP_TYPES, weights=POWERUP_WEIGHTS, k=1)[0]
                self.powerups[(gx, gy)] = PowerUp(
                    id=self._alloc_id(),
                    gx=gx,
                    gy=gy,
                    kind=kind,
                    spawn_time=time.monotonic(),
                )

    def _update_explosions(self, dt: float) -> None:
        active_exps: list[Explosion] = []
        hot_cells: dict[tuple[int, int], str] = {}

        for exp in self.explosions:
            exp.timer -= dt
            if exp.timer > 0:
                active_exps.append(exp)
                # Only damage during main flame window
                if exp.timer > 0.12:
                    for gx, gy, _ in exp.cells:
                        hot_cells[(gx, gy)] = exp.owner_id
        self.explosions = active_exps

        if not hot_cells:
            return

        for p in self.players.values():
            if not p.alive or p.invuln_timer > 0:
                continue
            pgx, pgy = int(p.x), int(p.y)
            if (pgx, pgy) in hot_cells:
                attacker_id = hot_cells[(pgx, pgy)]
                if p.has_shield:
                    p.has_shield = False
                    p.invuln_timer = 1.6
                    self.events.append({
                        "type": "shield_break",
                        "playerId": p.id,
                        "x": p.x,
                        "y": p.y,
                    })
                else:
                    p.lives -= 1
                    p.invuln_timer = 2.0
                    if attacker_id != p.id and attacker_id in self.players:
                        self.players[attacker_id].score += 150
                    if p.lives <= 0:
                        p.alive = False
                        if attacker_id != p.id and attacker_id in self.players:
                            self.players[attacker_id].kills += 1
                            self.players[attacker_id].score += 300
                        # Drop coins on death in coin mode
                        if self.mode == "coins" and p.coins > 0:
                            drop = min(3, p.coins)
                            p.coins -= drop
                            self.powerups[(pgx, pgy)] = PowerUp(
                                id=self._alloc_id(),
                                gx=pgx,
                                gy=pgy,
                                kind="coin",
                                spawn_time=time.monotonic(),
                            )
                        self.events.append({
                            "type": "player_die",
                            "playerId": p.id,
                            "name": p.name,
                            "x": p.x,
                            "y": p.y,
                        })
                    else:
                        self.events.append({
                            "type": "player_hit",
                            "playerId": p.id,
                            "x": p.x,
                            "y": p.y,
                            "lives": p.lives,
                        })

    def _check_win_condition(self) -> None:
        alive_players = [p for p in self.players.values() if p.alive]

        if self.mode == "arcade":
            if len(alive_players) == 1:
                w = alive_players[0]
                self.finished = True
                self.winner_id = w.id
                self.winner_name = w.name
                self.win_reason = "Người sống sót cuối cùng!"
            elif len(alive_players) == 0:
                self.finished = True
                self.winner_id = None
                self.winner_name = "Hòa!"
                self.win_reason = "Tất cả cùng nổ tung!"
            elif self.time_left <= 0:
                self.finished = True
                best = max(alive_players, key=lambda pl: (pl.lives, pl.score))
                self.winner_id = best.id
                self.winner_name = best.name
                self.win_reason = "Hết giờ - Nhiều tim & điểm nhất!"
        else:  # Coin Rush
            if self.time_left <= 0 or len(alive_players) <= 1:
                self.finished = True
                best = max(self.players.values(), key=lambda pl: (pl.coins, pl.score))
                self.winner_id = best.id
                self.winner_name = best.name
                self.win_reason = f"Vua nhặt xu ({best.coins} xu)!"

    # --- Bot AI ---

    def _compute_danger_cells(self) -> set[tuple[int, int]]:
        danger: set[tuple[int, int]] = set()
        for exp in self.explosions:
            for gx, gy, _ in exp.cells:
                danger.add((gx, gy))
        for b in self.bombs.values():
            danger.add((b.gx, b.gy))
            for dx, dy in [(0, -1), (0, 1), (-1, 0), (1, 0)]:
                for step in range(1, b.blast_range + 1):
                    nx, ny = b.gx + dx * step, b.gy + dy * step
                    if nx < 0 or ny < 0 or nx >= GRID_W or ny >= GRID_H:
                        break
                    if self.grid[ny][nx] != TILE_EMPTY:
                        break
                    danger.add((nx, ny))
        return danger

    def _update_bot(self, p: Player, dt: float, danger: set[tuple[int, int]]) -> None:
        p.bot_timer -= dt
        gx, gy = int(p.x), int(p.y)

        # If currently in danger, immediately seek nearest safe tile via BFS
        if (gx, gy) in danger:
            escape_dir = self._bfs_dir(gx, gy, p, lambda cx, cy: (cx, cy) not in danger, avoid_danger=False)
            if escape_dir:
                p.input_dir = escape_dir
                p.bot_target_dir = escape_dir
                p.bot_timer = 0.14
                return

        if p.bot_timer > 0 and p.bot_target_dir:
            # Verify next step isn't walking into danger
            dx, dy = DIRS[p.bot_target_dir]
            if (gx + dx, gy + dy) not in danger and not self._is_tile_solid(gx + dx, gy + dy, p):
                p.input_dir = p.bot_target_dir
                return

        p.bot_timer = random.uniform(0.22, 0.42)

        # 1. Grab nearby power-up if safe
        pu_dir = self._bfs_dir(
            gx, gy, p,
            lambda cx, cy: (cx, cy) in self.powerups and (cx, cy) not in danger,
            avoid_danger=True,
            max_depth=6,
        )
        if pu_dir:
            p.bot_target_dir = pu_dir
            p.input_dir = pu_dir
            return

        # 2. Check if adjacent to a crate or enemy -> place bomb if we have an escape route
        near_target = False
        for dx, dy in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
            nx, ny = gx + dx, gy + dy
            if 0 <= nx < GRID_W and 0 <= ny < GRID_H and self.grid[ny][nx] == TILE_CRATE:
                near_target = True
        for other in self.players.values():
            if other.id != p.id and other.alive:
                if abs(int(other.x) - gx) + abs(int(other.y) - gy) <= 2:
                    near_target = True

        active_bombs = sum(1 for b in self.bombs.values() if b.owner_id == p.id)
        if near_target and active_bombs < p.max_bombs and (gx, gy) not in danger:
            # Simulate if placing a bomb here leaves a safe escape
            sim_danger = set(danger)
            sim_danger.add((gx, gy))
            for dx, dy in [(0, -1), (0, 1), (-1, 0), (1, 0)]:
                for step in range(1, p.blast_range + 1):
                    nx, ny = gx + dx * step, gy + dy * step
                    if 0 <= nx < GRID_W and 0 <= ny < GRID_H and self.grid[ny][nx] == TILE_EMPTY:
                        sim_danger.add((nx, ny))
                    else:
                        break
            esc = self._bfs_dir(gx, gy, p, lambda cx, cy: (cx, cy) not in sim_danger, avoid_danger=False, max_depth=5)
            if esc:
                p.want_bomb = True
                p.bot_target_dir = esc
                p.input_dir = esc
                p.bot_timer = 0.28
                return

        # 3. Walk towards nearest crate or enemy
        goal_dir = self._bfs_dir(
            gx, gy, p,
            lambda cx, cy: any(
                0 <= cx + dx < GRID_W and 0 <= cy + dy < GRID_H and self.grid[cy + dy][cx + dx] == TILE_CRATE
                for dx, dy in [(1, 0), (-1, 0), (0, 1), (0, -1)]
            ),
            avoid_danger=True,
            max_depth=10,
            danger=danger,
        )
        if goal_dir:
            p.bot_target_dir = goal_dir
            p.input_dir = goal_dir
            return

        # 4. Random safe wander
        safe_dirs = []
        for dname, (dx, dy) in DIRS.items():
            nx, ny = gx + dx, gy + dy
            if not self._is_tile_solid(nx, ny, p) and (nx, ny) not in danger:
                safe_dirs.append(dname)
        if safe_dirs:
            chosen = random.choice(safe_dirs)
            p.bot_target_dir = chosen
            p.input_dir = chosen
        else:
            p.bot_target_dir = None
            p.input_dir = None

    def _bfs_dir(
        self,
        sx: int,
        sy: int,
        p: Player,
        goal_fn: Any,
        avoid_danger: bool = True,
        max_depth: int = 8,
        danger: set[tuple[int, int]] | None = None,
    ) -> str | None:
        from collections import deque

        if danger is None:
            danger = self._compute_danger_cells() if avoid_danger else set()

        q: deque[tuple[int, int, str | None, int]] = deque([(sx, sy, None, 0)])
        visited = {(sx, sy)}

        while q:
            cx, cy, first_dir, depth = q.popleft()
            if depth > 0 and goal_fn(cx, cy):
                return first_dir
            if depth >= max_depth:
                continue

            items = list(DIRS.items())
            random.shuffle(items)
            for dname, (dx, dy) in items:
                nx, ny = cx + dx, cy + dy
                if (nx, ny) in visited:
                    continue
                if self._is_tile_solid(nx, ny, p):
                    continue
                if avoid_danger and (nx, ny) in danger:
                    continue
                visited.add((nx, ny))
                q.append((nx, ny, first_dir or dname, depth + 1))
        return None

    def get_state(self) -> dict[str, Any]:
        return {
            "grid": self.grid,
            "mapTheme": self.map_theme,
            "mode": self.mode,
            "timeLeft": round(self.time_left, 1),
            "suddenDeath": self.sudden_death_active,
            "players": [p.to_dict() for p in self.players.values()],
            "bombs": [b.to_dict() for b in self.bombs.values()],
            "explosions": [e.to_dict() for e in self.explosions],
            "powerups": [pu.to_dict() for pu in self.powerups.values()],
            "events": list(self.events),
            "finished": self.finished,
            "winnerId": self.winner_id,
            "winnerName": self.winner_name,
            "winReason": self.win_reason,
        }
