/**
 * PeerJS P2P Multiplayer + Card-Game Style Mini Cam
 * - Requests Camera permission ONCE and reuses the stream (avoids repeat iOS/Messenger prompts)
 * - Clicking the cam dot toggles the 2 mini cam panels (hidden by default)
 * - Live cam activates for the first 7s of each match, then pauses cleanly without blocking toast
 */
(() => {
  const ROOM_PREFIX = "bombit-p2p-";
  const CAM_MATCH_SECONDS = 7;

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
      this.permissionGranted = false;
      this.camOn = false;
      this.panelsVisible = false; // 2 mini cam panels hidden until cam dot is clicked
      this.localStream = null;
      this.remoteStream = null;
      this.camTimeLeft = 0;
      this.camCountdownTimer = null;

      // DOM elements
      this.btnCam = document.getElementById("btn-cam-toggle");
      this.camCounter = document.getElementById("cam-counter");
      this.camDock = document.getElementById("cam-dock");
      this.localTile = document.getElementById("cam-tile-local");
      this.remoteTile = document.getElementById("cam-tile-remote");
      this.localVideo = document.getElementById("video-local");
      this.remoteVideo = document.getElementById("video-remote");
      this.localLabel = document.getElementById("cam-label-local");
      this.remoteLabel = document.getElementById("cam-label-remote");

      this._bindCamUI();
      // Request native browser Camera permission ONCE on page load
      this._ensureStream(true, false);
    }

    _hasLiveStream() {
      if (!this.localStream) return false;
      const tracks = this.localStream.getVideoTracks();
      return tracks.length > 0 && tracks[0].readyState === "live";
    }

    async _ensureStream(silent = true, enableImmediately = true) {
      if (this._hasLiveStream()) {
        this.localStream.getVideoTracks().forEach((t) => {
          t.enabled = enableImmediately;
        });
        this.localVideo.srcObject = this.localStream;
        this.permissionGranted = true;
        return true;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!silent) this.cb.onToast?.("Cần HTTPS hoặc localhost để mở Camera!");
        return false;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 240 }, height: { ideal: 240 }, facingMode: "user" },
          audio: false,
        });
        this.localStream = stream;
        this.permissionGranted = true;
        // Keep stream alive (do NOT stop tracks) so iOS/Messenger never re-prompts on next match
        stream.getVideoTracks().forEach((t) => {
          t.enabled = enableImmediately;
        });
        this.localVideo.srcObject = stream;
        this._updateCamUI();
        return true;
      } catch (_) {
        this.permissionGranted = false;
        return false;
      }
    }

    _bindCamUI() {
      this.btnCam.addEventListener("click", async () => {
        if (this.panelsVisible) {
          this.panelsVisible = false;
          if (this.camTimeLeft <= 0 && this.camOn) {
            this.pauseCam();
          } else {
            this._updateCamUI();
          }
        } else {
          // Always open the 2 mini cam panels so user can view opponent's cam even without own cam permission
          this.panelsVisible = true;
          this._updateCamUI();
          if (!this.camOn) {
            await this.startCam(true);
            this._updateCamUI();
          }
        }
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
      this.peer.on("open", () => onReady(code));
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
      this.peer.on("error", (err) => onError(`Lỗi tạo phòng: ${err.type || err.message}`));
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
        if (this.camOn && this._hasLiveStream()) {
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
      this._clearCamCountdown();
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

    // --- Mini Cam (First 7s of each match + Click dot to show/hide 2 panels) ---
    async startCam(silent = true) {
      const ok = await this._ensureStream(silent, true);
      if (!ok) return false;

      this.camOn = true;
      this._updateCamUI();

      if (this.conn && this.conn.open && this.remotePeerId) {
        this._callRemote();
      }
      return true;
    }

    /**
     * Pauses camera output without killing the underlying track,
     * so starting the next match does NOT trigger a repeat OS/browser permission dialog.
     */
    pauseCam() {
      this._clearCamCountdown();
      this.camOn = false;
      this.panelsVisible = false;

      if (this.localStream) {
        this.localStream.getVideoTracks().forEach((t) => {
          t.enabled = false;
        });
      }
      if (this.mediaCall) {
        try { this.mediaCall.close(); } catch (_) {}
        this.mediaCall = null;
      }
      this.send({ type: "cam_off_remote" });
      this._updateCamUI();
    }

    async onMatchStart() {
      this._clearCamCountdown();
      if (!this.permissionGranted && !this._hasLiveStream()) return;

      const ok = await this.startCam(true);
      if (!ok) return;

      this.camTimeLeft = CAM_MATCH_SECONDS;
      this._updateCamUI();

      this.camCountdownTimer = setInterval(() => {
        this.camTimeLeft = Math.max(0, this.camTimeLeft - 1);
        if (this.camTimeLeft <= 0) {
          this.pauseCam();
        } else {
          this._updateCamUI();
        }
      }, 1000);
    }

    onMatchFinished() {
      if (this.camTimeLeft > 0) {
        this.pauseCam();
      }
    }

    _clearCamCountdown() {
      if (this.camCountdownTimer) {
        clearInterval(this.camCountdownTimer);
        this.camCountdownTimer = null;
      }
      this.camTimeLeft = 0;
    }

    setNames(localName, remoteName) {
      if (localName) this.localLabel.textContent = localName;
      if (remoteName) this.remoteLabel.textContent = remoteName;
    }

    _callRemote() {
      if (!this.peer || !this.remotePeerId || !this._hasLiveStream()) return;
      if (this.mediaCall) {
        try { this.mediaCall.close(); } catch (_) {}
      }
      try {
        const call = this.peer.call(this.remotePeerId, this.localStream);
        this._wireMediaCall(call);
      } catch (_) {}
    }

    _handleIncomingCall(call) {
      if (this.camOn && this._hasLiveStream()) {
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
        this._updateCamUI();
      });
      call.on("close", () => this._clearRemoteVideo());
      call.on("error", () => this._clearRemoteVideo());
    }

    _clearRemoteVideo() {
      this.remoteStream = null;
      this.remoteVideo.srcObject = null;
      this._updateCamUI();
    }

    _updateCamUI() {
      this.btnCam.classList.toggle("active", this.camOn || !!this.remoteStream);
      this.btnCam.title = this.panelsVisible ? "Ẩn 2 khung Camera" : "Hiện 2 khung Camera";

      const showTimer = this.camOn && this.camTimeLeft > 0;
      this.camCounter.classList.toggle("hidden", !showTimer);
      if (showTimer) {
        this.camCounter.textContent = `${this.camTimeLeft}s`;
      }

      this.camDock.classList.toggle("hidden", !this.panelsVisible);
      this.localTile.classList.toggle("hidden", !this.panelsVisible);
      this.remoteTile.classList.toggle("hidden", !this.panelsVisible);
    }
  }

  window.NetAndCamManager = NetAndCamManager;
})();
