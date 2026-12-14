/**
 * PeerJS P2P Multiplayer + Card-Game Style Mini Cam (Auto-off after 3 matches)
 */
(() => {
  const ROOM_PREFIX = "bombit-p2p-";
  const MAX_CAM_MATCHES = 3;

  class NetAndCamManager {
    constructor(callbacks) {
      this.cb = callbacks;
      this.peer = null;
      this.conn = null;
      this.mediaCall = null;
      this.role = null; // "host" | "guest" | null
      this.roomCode = null;
      this.remotePeerId = null;

      // Mini Cam state
      this.camOn = false;
      this.micMuted = false;
      this.camMatchesLeft = MAX_CAM_MATCHES;
      this.localStream = null;
      this.remoteStream = null;

      // DOM elements
      this.permGate = document.getElementById("perm-gate");
      this.permStatus = document.getElementById("perm-status");
      this.btnPermAllow = document.getElementById("btn-perm-allow");
      this.btnPermSkip = document.getElementById("btn-perm-skip");

      this.btnCam = document.getElementById("btn-cam-toggle");
      this.btnMic = document.getElementById("btn-mic-toggle");
      this.camCounter = document.getElementById("cam-counter");
      this.camDock = document.getElementById("cam-dock");
      this.localTile = document.getElementById("cam-tile-local");
      this.remoteTile = document.getElementById("cam-tile-remote");
      this.localVideo = document.getElementById("video-local");
      this.remoteVideo = document.getElementById("video-remote");
      this.localLabel = document.getElementById("cam-label-local");
      this.remoteLabel = document.getElementById("cam-label-remote");

      this._bindCamUI();
      this._initPermissionGate();
    }

    _initPermissionGate() {
      const enterGame = () => {
        if (this.permGate) this.permGate.classList.add("hidden");
      };

      const requestAndEnter = async (silent = false) => {
        if (this.permStatus) {
          this.permStatus.textContent = "Đang yêu cầu quyền Camera & Micro...";
        }
        const ok = await this.startCam(silent);
        if (ok) {
          enterGame();
        } else if (this.permStatus) {
          this.permStatus.textContent = "Hãy bấm nút bên dưới và chọn Cho phép (Allow) trên trình duyệt.";
        }
      };

      if (this.btnPermAllow) {
        this.btnPermAllow.addEventListener("click", () => requestAndEnter(false));
      }
      if (this.btnPermSkip) {
        this.btnPermSkip.addEventListener("click", () => enterGame());
      }

      // Immediately request Camera & Mic permission before loading into the game (like 13-card games)
      requestAndEnter(true);
    }

    _bindCamUI() {
      this.btnCam.addEventListener("click", () => {
        if (this.camOn) {
          this.stopCam("📹 Đã tắt Camera");
        } else {
          this.startCam();
        }
      });

      this.btnMic.addEventListener("click", () => {
        if (!this.camOn || !this.localStream) return;
        this.micMuted = !this.micMuted;
        this.localStream.getAudioTracks().forEach((t) => {
          t.enabled = !this.micMuted;
        });
        this._updateCamUI();
      });
    }

    _genCode() {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      let out = "";
      for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
      return out;
    }

    // --- P2P Room Host / Guest ---
    createRoom(onReady, onError) {
      this.disconnect();
      if (typeof window.Peer === "undefined") {
        onError("Không tải được PeerJS (kiểm tra mạng Internet).");
        return;
      }
      const code = this._genCode();
      this.roomCode = code;
      this.role = "host";

      this.peer = new window.Peer(ROOM_PREFIX + code, { debug: 0 });
      this.peer.on("open", () => {
        onReady(code);
      });
      this.peer.on("connection", (conn) => {
        if (this.conn && this.conn.open) {
          conn.on("open", () => {
            conn.send({ type: "error", message: "Phòng đã đủ 2 người!" });
            setTimeout(() => conn.close(), 200);
          });
          return;
        }
        this._attachConn(conn);
      });
      this.peer.on("call", (call) => this._handleIncomingCall(call));
      this.peer.on("error", (err) => {
        onError(`Lỗi tạo phòng: ${err.type || err.message}`);
      });
    }

    joinRoom(code, onConnected, onError) {
      this.disconnect();
      if (typeof window.Peer === "undefined") {
        onError("Không tải được PeerJS (kiểm tra mạng Internet).");
        return;
      }
      const clean = code.trim().toUpperCase();
      this.roomCode = clean;
      this.role = "guest";

      this.peer = new window.Peer({ debug: 0 });
      this.peer.on("open", () => {
        const targetId = ROOM_PREFIX + clean;
        this.remotePeerId = targetId;
        const conn = this.peer.connect(targetId, { reliable: true });
        this._attachConn(conn, onConnected);
      });
      this.peer.on("call", (call) => this._handleIncomingCall(call));
      this.peer.on("error", (err) => {
        onError(err.type === "peer-unavailable" ? `Không tìm thấy phòng ${clean}!` : `Lỗi kết nối: ${err.type}`);
      });
    }

    _attachConn(conn, onOpenCb) {
      this.conn = conn;
      this.remotePeerId = conn.peer;

      conn.on("open", () => {
        if (onOpenCb) onOpenCb();
        if (this.cb.onPeerConnected) this.cb.onPeerConnected(conn.peer);
        if (this.camOn && this.localStream) {
          this._callRemote();
        }
      });

      conn.on("data", (data) => {
        if (data && data.type === "cam_off_remote") {
          this._clearRemoteVideo();
          return;
        }
        if (this.cb.onData) this.cb.onData(data);
      });

      conn.on("close", () => {
        this._clearRemoteVideo();
        this.conn = null;
        if (this.cb.onPeerDisconnected) this.cb.onPeerDisconnected();
      });
    }

    send(payload) {
      if (this.conn && this.conn.open) {
        this.conn.send(payload);
      }
    }

    disconnect() {
      if (this.mediaCall) {
        try { this.mediaCall.close(); } catch (_) {}
        this.mediaCall = null;
      }
      this._clearRemoteVideo();
      if (this.conn) {
        try { this.conn.close(); } catch (_) {}
        this.conn = null;
      }
      if (this.peer) {
        try { this.peer.destroy(); } catch (_) {}
        this.peer = null;
      }
      this.role = null;
      this.roomCode = null;
      this.remotePeerId = null;
    }

    // --- Mini Cam (Auto-off after 3 matches) ---
    async startCam(silent = false) {
      if (this.camOn) return true;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!silent) this.cb.onToast?.("Cần HTTPS hoặc localhost để mở Camera!");
        return false;
      }
      try {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 240 }, height: { ideal: 240 }, facingMode: "user" },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
      } catch (_) {
        if (!silent) this.cb.onToast?.("Không mở được Camera/Mic (kiểm tra quyền trình duyệt)");
        return false;
      }

      this.camOn = true;
      this.micMuted = false;
      this.camMatchesLeft = MAX_CAM_MATCHES;
      this.localVideo.srcObject = this.localStream;
      this.localTile.classList.remove("hidden");
      this.camDock.classList.remove("hidden");
      this._updateCamUI();
      if (!silent) this.cb.onToast?.("Đã bật Camera (tự tắt sau 3 trận)");

      if (this.conn && this.conn.open && this.remotePeerId) {
        this._callRemote();
      }
      return true;
    }

    stopCam(reasonMsg) {
      if (!this.camOn) return;
      this.camOn = false;
      this.micMuted = false;

      if (this.localStream) {
        this.localStream.getTracks().forEach((t) => t.stop());
        this.localStream = null;
      }
      this.localVideo.srcObject = null;
      this.localTile.classList.add("hidden");

      if (this.mediaCall) {
        try { this.mediaCall.close(); } catch (_) {}
        this.mediaCall = null;
      }
      this.send({ type: "cam_off_remote" });

      if (this.remoteTile.classList.contains("hidden")) {
        this.camDock.classList.add("hidden");
      }
      this._updateCamUI();
      if (reasonMsg) this.cb.onToast?.(reasonMsg);
    }

    /**
     * Called every time a match finishes.
     * After 3 matches with Cam ON, automatically turns off the camera!
     */
    onMatchFinished() {
      if (!this.camOn) return;
      this.camMatchesLeft = Math.max(0, this.camMatchesLeft - 1);
      if (this.camMatchesLeft <= 0) {
        this.stopCam("📹 Đã chơi đủ 3 trận — Camera tự động tắt!");
      } else {
        this._updateCamUI();
        this.cb.onToast?.(`📹 Mini Cam còn ${this.camMatchesLeft}/${MAX_CAM_MATCHES} trận trước khi tự tắt`);
      }
    }

    setNames(localName, remoteName) {
      if (localName) this.localLabel.textContent = localName;
      if (remoteName) this.remoteLabel.textContent = remoteName;
    }

    _callRemote() {
      if (!this.peer || !this.remotePeerId || !this.localStream) return;
      try {
        const call = this.peer.call(this.remotePeerId, this.localStream);
        this._wireMediaCall(call);
      } catch (_) {}
    }

    _handleIncomingCall(call) {
      // Answer with our stream if cam is on, or receive-only if our cam is off
      if (this.camOn && this.localStream) {
        call.answer(this.localStream);
      } else {
        call.answer();
      }
      this._wireMediaCall(call);
    }

    _wireMediaCall(call) {
      this.mediaCall = call;
      call.on("stream", (stream) => {
        this.remoteStream = stream;
        this.remoteVideo.srcObject = stream;
        this.remoteTile.classList.remove("hidden");
        this.camDock.classList.remove("hidden");
      });
      call.on("close", () => this._clearRemoteVideo());
      call.on("error", () => this._clearRemoteVideo());
    }

    _clearRemoteVideo() {
      this.remoteStream = null;
      this.remoteVideo.srcObject = null;
      this.remoteTile.classList.add("hidden");
      if (!this.camOn) {
        this.camDock.classList.add("hidden");
      }
    }

    _updateCamUI() {
      this.btnCam.classList.toggle("active", this.camOn);
      this.btnCam.title = this.camOn ? "Tắt Camera" : "Bật Camera (tự tắt sau 3 trận)";
      this.btnMic.classList.toggle("hidden", !this.camOn);
      this.btnMic.classList.toggle("muted", this.micMuted);
      this.btnMic.textContent = this.micMuted ? "✕" : "●";
      this.btnMic.title = this.micMuted ? "Bật Mic" : "Tắt Mic";
      this.camCounter.classList.toggle("hidden", !this.camOn);
      this.camCounter.textContent = `${this.camMatchesLeft}/${MAX_CAM_MATCHES}`;
    }
  }

  window.NetAndCamManager = NetAndCamManager;
})();
