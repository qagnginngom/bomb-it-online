"""Bomb It Online - Real-time Multiplayer Server (aiohttp + WebSocket)."""

from __future__ import annotations

import asyncio
import json
import os
import random
import socket
import string
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web

from game_engine import BombItGame, CHARACTER_COLORS

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
TICK_RATE = 30.0
TICK_DT = 1.0 / TICK_RATE

ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def generate_room_code(existing: set[str]) -> str:
    for _ in range(100):
        code = "".join(random.choices(ROOM_ALPHABET, k=4))
        if code not in existing:
            return code
    return "".join(random.choices(ROOM_ALPHABET, k=5))


@dataclass
class Client:
    id: str
    ws: web.WebSocketResponse
    name: str = "Player"
    room_code: str | None = None
    color: str = "cyan"
    ready: bool = False
    voice_joined: bool = False
    voice_muted: bool = False


@dataclass
class Room:
    code: str
    host_id: str
    is_local_2p: bool = False
    is_solo: bool = False
    map_theme: str = "candy"
    mode: str = "arcade"
    bot_count: int = 2
    clients: list[Client] = field(default_factory=list)
    game: BombItGame | None = None
    loop_task: asyncio.Task[None] | None = None
    status: str = "lobby"  # "lobby" | "playing" | "finished"

    def lobby_payload(self) -> dict[str, Any]:
        return {
            "type": "room_state",
            "code": self.code,
            "hostId": self.host_id,
            "status": self.status,
            "mapTheme": self.map_theme,
            "mode": self.mode,
            "botCount": self.bot_count,
            "isLocal2P": self.is_local_2p,
            "isSolo": self.is_solo,
            "players": [
                {
                    "id": c.id,
                    "name": c.name,
                    "color": c.color,
                    "ready": c.ready,
                    "isHost": c.id == self.host_id,
                    "voiceJoined": c.voice_joined,
                    "voiceMuted": c.voice_muted,
                }
                for c in self.clients
            ],
        }

    def voice_payload(self) -> dict[str, Any]:
        return {
            "type": "voice_peers",
            "peers": [
                {
                    "id": c.id,
                    "name": c.name,
                    "color": c.color,
                    "muted": c.voice_muted,
                }
                for c in self.clients
                if c.voice_joined
            ],
        }


class ServerState:
    def __init__(self) -> None:
        self.rooms: dict[str, Room] = {}
        self._client_seq = 1

    def next_client_id(self) -> str:
        cid = f"p{self._client_seq}"
        self._client_seq += 1
        return cid

    async def send(self, ws: web.WebSocketResponse, payload: dict[str, Any]) -> None:
        if not ws.closed:
            try:
                await ws.send_str(json.dumps(payload))
            except Exception:
                pass

    async def broadcast_room(self, room: Room, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload)
        for c in list(room.clients):
            if not c.ws.closed:
                try:
                    await c.ws.send_str(raw)
                except Exception:
                    pass

    def _pick_unused_color(self, room: Room) -> str:
        used = {c.color for c in room.clients}
        for col in CHARACTER_COLORS:
            if col not in used:
                return col
        return CHARACTER_COLORS[len(room.clients) % len(CHARACTER_COLORS)]

    async def leave_room(self, client: Client) -> None:
        if not client.room_code:
            return
        room = self.rooms.get(client.room_code)
        was_in_voice = client.voice_joined
        client.room_code = None
        client.ready = False
        client.voice_joined = False
        client.voice_muted = False
        if not room:
            return

        if client in room.clients:
            room.clients.remove(client)

        if not room.clients:
            if room.loop_task:
                room.loop_task.cancel()
            self.rooms.pop(room.code, None)
            return

        if room.host_id == client.id:
            room.host_id = room.clients[0].id
            room.clients[0].ready = True

        # If a human leaves mid-game, turn their character into a bot or kill it
        if room.game and client.id in room.game.players:
            room.game.players[client.id].is_bot = True
            room.game.players[client.id].name += " (Bot)"

        if was_in_voice:
            await self.broadcast_room(room, {"type": "voice_peer_left", "peerId": client.id})
            await self.broadcast_room(room, room.voice_payload())

        await self.broadcast_room(room, room.lobby_payload())

    async def start_match(self, room: Room) -> None:
        if room.loop_task:
            room.loop_task.cancel()
            room.loop_task = None

        players_cfg: list[dict[str, Any]] = []
        used_colors: set[str] = set()

        if room.is_local_2p and room.clients:
            host = room.clients[0]
            players_cfg.append({
                "id": "local_p1",
                "name": "Người chơi 1",
                "color": "cyan",
                "isBot": False,
            })
            players_cfg.append({
                "id": "local_p2",
                "name": "Người chơi 2",
                "color": "pink",
                "isBot": False,
            })
            used_colors.update(["cyan", "pink"])
        else:
            for c in room.clients[:4]:
                players_cfg.append({
                    "id": c.id,
                    "name": c.name,
                    "color": c.color,
                    "isBot": False,
                })
                used_colors.add(c.color)

        # Fill bots up to 4 total players
        avail_colors = [col for col in CHARACTER_COLORS if col not in used_colors]
        max_bots = max(0, 4 - len(players_cfg))
        num_bots = min(room.bot_count, max_bots)
        # Ensure at least 2 participants
        if len(players_cfg) + num_bots < 2:
            num_bots = 1

        bot_names = ["Robo-X", "Bomber-Z", "Boom-Bot", "Sparky"]
        for i in range(num_bots):
            col = avail_colors[i] if i < len(avail_colors) else CHARACTER_COLORS[(len(players_cfg) + i) % 4]
            players_cfg.append({
                "id": f"bot_{i+1}",
                "name": bot_names[i % len(bot_names)],
                "color": col,
                "isBot": True,
            })

        room.game = BombItGame(
            players_config=players_cfg,
            map_theme=room.map_theme,
            mode=room.mode,
        )
        room.status = "playing"

        await self.broadcast_room(room, {
            "type": "game_start",
            "isLocal2P": room.is_local_2p,
            "state": room.game.get_state(),
        })

        room.loop_task = asyncio.create_task(self._run_game_loop(room))

    async def _run_game_loop(self, room: Room) -> None:
        try:
            last = time.monotonic()
            while room.game and room.status == "playing":
                now = time.monotonic()
                dt = min(0.05, now - last)
                last = now

                room.game.step(dt)
                state = room.game.get_state()

                await self.broadcast_room(room, {
                    "type": "game_state",
                    "state": state,
                })

                if room.game.finished:
                    room.status = "finished"
                    await self.broadcast_room(room, {
                        "type": "game_over",
                        "winnerId": room.game.winner_id,
                        "winnerName": room.game.winner_name,
                        "winReason": room.game.win_reason,
                        "state": state,
                    })
                    break

                elapsed = time.monotonic() - now
                await asyncio.sleep(max(0.005, TICK_DT - elapsed))
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            print(f"[Room {room.code}] Loop error: {exc}")


state = ServerState()


async def ws_handler(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse(heartbeat=20.0)
    await ws.prepare(request)

    client = Client(id=state.next_client_id(), ws=ws)
    await state.send(ws, {"type": "welcome", "clientId": client.id})

    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
            except json.JSONDecodeError:
                continue

            mtype = data.get("type")

            if mtype == "create_room":
                await state.leave_room(client)
                name = str(data.get("name", "Player 1")).strip()[:16] or "Player 1"
                client.name = name
                code = generate_room_code(set(state.rooms.keys()))
                room = Room(
                    code=code,
                    host_id=client.id,
                    map_theme=data.get("mapTheme", "candy"),
                    mode=data.get("mode", "arcade"),
                    bot_count=int(data.get("botCount", 2)),
                )
                client.color = CHARACTER_COLORS[0]
                client.ready = True
                client.room_code = code
                room.clients.append(client)
                state.rooms[code] = room
                await state.broadcast_room(room, room.lobby_payload())

            elif mtype == "join_room":
                code = str(data.get("code", "")).strip().upper()
                name = str(data.get("name", "Player 2")).strip()[:16] or "Player 2"
                room = state.rooms.get(code)
                if not room or room.is_local_2p or room.is_solo:
                    await state.send(ws, {"type": "error", "message": f"Không tìm thấy phòng {code}!"})
                    continue
                if room.status == "playing":
                    await state.send(ws, {"type": "error", "message": "Phòng này đang trong trận rồi!"})
                    continue
                if len(room.clients) >= 4:
                    await state.send(ws, {"type": "error", "message": "Phòng đã đủ 4 người chơi!"})
                    continue

                await state.leave_room(client)
                client.name = name
                client.color = state._pick_unused_color(room)
                client.ready = True
                client.room_code = code
                room.clients.append(client)
                await state.broadcast_room(room, room.lobby_payload())
                await state.send(ws, room.voice_payload())

            elif mtype == "start_quick":
                # Quick Local 2P or Solo vs Bots
                await state.leave_room(client)
                quick_mode = data.get("quickMode", "local2p")  # "local2p" | "solo"
                name = str(data.get("name", "Player 1")).strip()[:16] or "Player 1"
                client.name = name
                client.color = "cyan"
                client.ready = True
                code = generate_room_code(set(state.rooms.keys()))
                room = Room(
                    code=code,
                    host_id=client.id,
                    is_local_2p=(quick_mode == "local2p"),
                    is_solo=(quick_mode == "solo"),
                    map_theme=data.get("mapTheme", "candy"),
                    mode=data.get("mode", "arcade"),
                    bot_count=2 if quick_mode == "local2p" else 3,
                )
                client.room_code = code
                room.clients.append(client)
                state.rooms[code] = room
                await state.start_match(room)

            elif mtype == "update_settings":
                room = state.rooms.get(client.room_code or "")
                if not room or room.host_id != client.id:
                    continue
                if "mapTheme" in data and data["mapTheme"] in ("candy", "toy", "ice"):
                    room.map_theme = data["mapTheme"]
                if "mode" in data and data["mode"] in ("arcade", "coins"):
                    room.mode = data["mode"]
                if "botCount" in data:
                    room.bot_count = max(0, min(3, int(data["botCount"])))
                await state.broadcast_room(room, room.lobby_payload())

            elif mtype == "select_color":
                room = state.rooms.get(client.room_code or "")
                color = data.get("color")
                if not room or color not in CHARACTER_COLORS:
                    continue
                # Allow swap or free pick
                if all(c.color != color or c.id == client.id for c in room.clients):
                    client.color = color
                    await state.broadcast_room(room, room.lobby_payload())

            elif mtype == "start_game":
                room = state.rooms.get(client.room_code or "")
                if not room or room.host_id != client.id:
                    continue
                await state.start_match(room)

            elif mtype == "rematch":
                room = state.rooms.get(client.room_code or "")
                if not room:
                    continue
                if room.host_id == client.id or room.is_local_2p or room.is_solo:
                    await state.start_match(room)

            elif mtype == "back_to_lobby":
                room = state.rooms.get(client.room_code or "")
                if not room:
                    continue
                if room.is_local_2p or room.is_solo:
                    await state.leave_room(client)
                    await state.send(ws, {"type": "left_room"})
                elif room.host_id == client.id:
                    if room.loop_task:
                        room.loop_task.cancel()
                        room.loop_task = None
                    room.game = None
                    room.status = "lobby"
                    await state.broadcast_room(room, room.lobby_payload())

            elif mtype == "leave_room":
                await state.leave_room(client)
                await state.send(ws, {"type": "left_room"})

            elif mtype == "input":
                room = state.rooms.get(client.room_code or "")
                if not room or not room.game or room.status != "playing":
                    continue
                target_id = data.get("playerId") if room.is_local_2p else client.id
                if target_id:
                    room.game.set_input(
                        player_id=str(target_id),
                        direction=data.get("dir"),
                        bomb=bool(data.get("bomb", False)),
                    )

            elif mtype == "voice_join":
                room = state.rooms.get(client.room_code or "")
                if not room:
                    continue
                client.voice_joined = True
                client.voice_muted = False
                # Notify existing voice peers so they initiate WebRTC offers to the newcomer
                for other in room.clients:
                    if other.id != client.id and other.voice_joined:
                        await state.send(other.ws, {
                            "type": "voice_peer_joined",
                            "peerId": client.id,
                            "name": client.name,
                            "color": client.color,
                        })
                await state.broadcast_room(room, room.voice_payload())

            elif mtype == "voice_leave":
                room = state.rooms.get(client.room_code or "")
                if not room:
                    continue
                if client.voice_joined:
                    client.voice_joined = False
                    client.voice_muted = False
                    await state.broadcast_room(room, {"type": "voice_peer_left", "peerId": client.id})
                    await state.broadcast_room(room, room.voice_payload())

            elif mtype == "voice_mute":
                room = state.rooms.get(client.room_code or "")
                if not room or not client.voice_joined:
                    continue
                client.voice_muted = bool(data.get("muted", False))
                await state.broadcast_room(room, room.voice_payload())

            elif mtype == "voice_signal":
                room = state.rooms.get(client.room_code or "")
                target_id = data.get("targetId")
                if not room or not target_id:
                    continue
                for other in room.clients:
                    if other.id == target_id:
                        await state.send(other.ws, {
                            "type": "voice_signal",
                            "fromId": client.id,
                            "signal": data.get("signal"),
                        })
                        break
    finally:
        await state.leave_room(client)

    return ws


async def index_handler(request: web.Request) -> web.FileResponse:
    return web.FileResponse(PUBLIC_DIR / "index.html")


def get_local_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"


def create_app() -> web.Application:
    app = web.Application()
    app.router.add_get("/", index_handler)
    app.router.add_get("/ws", ws_handler)
    app.router.add_static("/", PUBLIC_DIR, show_index=False)
    return app


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    local_ip = get_local_ip()
    print("=" * 56)
    print("  BOMB IT! ONLINE - 2-Player Multiplayer Server")
    print("=" * 56)
    print(f"  Local URL : http://localhost:{port}")
    print(f"  LAN URL   : http://{local_ip}:{port}")
    print("  Press Ctrl+C to stop.")
    print("=" * 56)
    web.run_app(create_app(), host="0.0.0.0", port=port, print=None)
