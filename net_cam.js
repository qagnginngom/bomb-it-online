/**
 * PeerJS P2P Multiplayer + Card-Game Style Mini Cam
 * - Clicking the cam dot toggles the 2 mini cam panels (hidden by default)
 * - When permission is granted, live cam activates for the first 30s of each match, then auto-stops
 */
(() => {
  const ROOM_PREFIX = "bombit-p2p-";
  const CAM_MATCH_SECONDS = 30;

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
      this.micMuted = false;
      this.localStream = null;
      this.remoteStream = null;
      this.camTimeLeft = 0;
      this.camCountdownTimer = null;

      // DOM elements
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
      // Request native browser Camera & Mic permission right on load (no blocking overlay)
      this._requestInitialPermission();
    }

    async _requestInitialPermission() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 240 }, height: { ideal: 240 }, facingMode: "user" },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        this.permissionGranted = true;
        // Stop immediately after permission check; cam turns on for the first 30s of each match (or when user toggles panels)
        stream.getTracks().forEach((t) => t.stop());
        this._updateCamUI();
      } catch (_) {
        this.permissionGranted = false;
      }
    }

    _bindCamUI() {
      this.btnCam.addEventListener("click", async () => {
        if (this.panelsVisible) {
          // Hide the 2 mini cam panels (if not in 30s match window, also stop stream)
          this.panelsVisible = false;
          if (this.camTimeLeft <= 0 && this.camOn) {
            this.stopCam();
          } else {
            this._updateCamUI();
          }
        } else {
          // Show the 2 mini cam panels; start cam if not already running
          this.panelsVisible = true;
          if (!this.camOn) {
            const ok = await this.startCam(false);
            if (!ok) {
              this.panelsVisible = false;
            }
          }
          this._updateCamUI();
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

    // --- Mini Cam (First 30s of each match + Click dot to show/hide 2 panels) ---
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

      this.permissionGranted = true;
      this.camOn = true;
      this.micMuted = false;
      this.localVideo.srcObject = this.localStream;
      this._updateCamUI();

      if (this.conn && this.conn.open && this.remotePeerId) {
        this._callRemote();
      }
      return true;
    }

    stopCam(reasonMsg) {
      this._clearCamCountdown();
      if (!this.camOn) {
        this._updateCamUI();
        return;
      }
      this.camOn = false;
      this.micMuted = false;
      this.panelsVisible = false;

      if (this.localStream) {
        this.localStream.getTracks().forEach((t) => t.stop());
        this.localStream = null;
      }
      this.localVideo.srcObject = null;

      if (this.mediaCall) {
        try { this.mediaCall.close(); } catch (_) {}
        this.mediaCall = null;
      }
      this.send({ type: "cam_off_remote" });
      this._updateCamUI();
      if (reasonMsg) this.cb.onToast?.(reasonMsg);
    }

    /**
     * Called when each match starts:
     * If Camera permission was granted, run live cam for the first 30 seconds of the match, then auto-stop.
     */
    async onMatchStart() {
      this._clearCamCountdown();
      if (!this.permissionGranted) return;

      const ok = await this.startCam(true);
      if (!ok) return;

      this.camTimeLeft = CAM_MATCH_SECONDS;
      this._updateCamUI();

      this.camCountdownTimer = setInterval(() => {
        this.camTimeLeft = Math.max(0, this.camTimeLeft - 1);
        if (this.camTimeLeft <= 0) {
          this.stopCam("Đã hết 30s đầu trận — Camera tự động tắt!");
        } else {
          this._updateCamUI();
        }
      }, 1000);
    }

    onMatchFinished() {
      // Stop any remaining match cam countdown when match ends
      if (this.camTimeLeft > 0) {
        this.stopCam();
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
      if (!this.peer || !this.remotePeerId || !this.localStream) return;
      try {
        const call = this.peer.call(this.remotePeerId, this.localStream);
        this._wireMediaCall(call);
      } catch (_) {}
    }

    _handleIncomingCall(call) {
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
      // Cam dot glows green when active
      this.btnCam.classList.toggle("active", this.camOn);
      this.btnCam.title = this.panelsVisible ? "Ẩn 2 khung Camera" : "Hiện 2 khung Camera";

      this.btnMic.classList.toggle("hidden", !this.camOn);
      this.btnMic.classList.toggle("muted", this.micMuted);
      this.btnMic.textContent = this.micMuted ? "✕" : "●";
      this.btnMic.title = this.micMuted ? "Bật Mic" : "Tắt Mic";

      // Show 30s countdown badge when active during first 30s of a match
      const showTimer = this.camOn && this.camTimeLeft > 0;
      this.camCounter.classList.toggle("hidden", !showTimer);
      if (showTimer) {
        this.camCounter.textContent = `${this.camTimeLeft}s`;
      }

      // Only show the 2 mini cam panels when user clicked the cam dot!
      this.camDock.classList.toggle("hidden", !this.panelsVisible);
      this.localTile.classList.toggle("hidden", !this.panelsVisible);
      this.remoteTile.classList.toggle("hidden", !this.panelsVisible);
    }
  }

  window.NetAndCamManager = NetAndCamManager;
})();
