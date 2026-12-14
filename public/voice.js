/**
 * Compact WebRTC Voice Call Manager (Card-game style mini voice bar)
 */
class VoiceCallManager {
  constructor(sendFn, getClientIdFn) {
    this.send = sendFn;
    this.getClientId = getClientIdFn;
    this.inCall = false;
    this.muted = false;
    this.localStream = null;
    this.peers = new Map(); // peerId -> { pc, audioEl, analyser, dataArr }
    this.voiceRoster = [];
    this.speakingIds = new Set();
    this.audioCtx = null;
    this.localAnalyser = null;
    this.localDataArr = null;

    this.barEl = document.getElementById("voice-bar");
    this.btnToggleCall = document.getElementById("btn-voice-call");
    this.btnMute = document.getElementById("btn-voice-mute");
    this.peersEl = document.getElementById("voice-peers");
    this.statusEl = document.getElementById("voice-status");

    this.iceConfig = {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
      ],
    };

    this._bindUI();
    this._startSpeakingMonitor();
  }

  _bindUI() {
    this.btnToggleCall.addEventListener("click", () => {
      if (this.inCall) {
        this.leaveCall();
      } else {
        this.joinCall();
      }
    });

    this.btnMute.addEventListener("click", () => {
      if (!this.inCall || !this.localStream) return;
      this.muted = !this.muted;
      this.localStream.getAudioTracks().forEach((t) => {
        t.enabled = !this.muted;
      });
      this.send({ type: "voice_mute", muted: this.muted });
      this._renderUI();
    });
  }

  setVisible(visible) {
    this.barEl.classList.toggle("hidden", !visible);
    if (!visible && this.inCall) {
      this.leaveCall(false);
    }
  }

  async joinCall() {
    if (this.inCall) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this._flashStatus("Cần HTTPS hoặc localhost để bật mic!");
      return;
    }

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      this._flashStatus("Không mở được mic (kiểm tra quyền trình duyệt)");
      return;
    }

    this.inCall = true;
    this.muted = false;
    this._setupLocalAnalyser(this.localStream);
    this.send({ type: "voice_join" });
    this._renderUI();
  }

  leaveCall(notifyServer = true) {
    if (!this.inCall) return;
    this.inCall = false;
    this.muted = false;
    if (notifyServer) {
      this.send({ type: "voice_leave" });
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    this.localAnalyser = null;
    for (const peerId of Array.from(this.peers.keys())) {
      this._closePeer(peerId);
    }
    this.speakingIds.clear();
    this._renderUI();
  }

  handleMessage(msg) {
    if (msg.type === "voice_peers") {
      this.voiceRoster = msg.peers || [];
      this._renderUI();
    } else if (msg.type === "voice_peer_joined") {
      if (this.inCall && msg.peerId !== this.getClientId()) {
        this._initiateOffer(msg.peerId);
      }
    } else if (msg.type === "voice_peer_left") {
      this._closePeer(msg.peerId);
      this.speakingIds.delete(msg.peerId);
      this._renderUI();
    } else if (msg.type === "voice_signal") {
      if (this.inCall) {
        this._handleSignal(msg.fromId, msg.signal);
      }
    }
  }

  _ensureAudioCtx() {
    if (!this.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.audioCtx = new AC();
    }
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  _setupLocalAnalyser(stream) {
    const ctx = this._ensureAudioCtx();
    if (!ctx) return;
    try {
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this.localAnalyser = analyser;
      this.localDataArr = new Uint8Array(analyser.frequencyBinCount);
    } catch (_) {}
  }

  _createPeer(peerId) {
    if (this.peers.has(peerId)) {
      return this.peers.get(peerId);
    }

    const pc = new RTCPeerConnection(this.iceConfig);
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        pc.addTrack(track, this.localStream);
      });
    }

    const audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    document.body.appendChild(audioEl);

    const entry = { pc, audioEl, analyser: null, dataArr: null };
    this.peers.set(peerId, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.send({
          type: "voice_signal",
          targetId: peerId,
          signal: { type: "ice", candidate: ev.candidate },
        });
      }
    };

    pc.ontrack = (ev) => {
      const [remoteStream] = ev.streams;
      if (remoteStream) {
        audioEl.srcObject = remoteStream;
        audioEl.play().catch(() => {});
        const ctx = this._ensureAudioCtx();
        if (ctx) {
          try {
            const src = ctx.createMediaStreamSource(remoteStream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            src.connect(analyser);
            entry.analyser = analyser;
            entry.dataArr = new Uint8Array(analyser.frequencyBinCount);
          } catch (_) {}
        }
      }
    };

    pc.onconnectionstatechange = () => {
      if (["failed", "closed", "disconnected"].includes(pc.connectionState)) {
        this._closePeer(peerId);
      }
    };

    return entry;
  }

  async _initiateOffer(peerId) {
    const entry = this._createPeer(peerId);
    try {
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      this.send({
        type: "voice_signal",
        targetId: peerId,
        signal: { type: "offer", sdp: entry.pc.localDescription },
      });
    } catch (_) {}
  }

  async _handleSignal(fromId, signal) {
    if (!signal) return;
    const entry = this._createPeer(fromId);
    try {
      if (signal.type === "offer") {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        this.send({
          type: "voice_signal",
          targetId: fromId,
          signal: { type: "answer", sdp: entry.pc.localDescription },
        });
      } else if (signal.type === "answer") {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      } else if (signal.type === "ice" && signal.candidate) {
        await entry.pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
      }
    } catch (_) {}
  }

  _closePeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    try {
      entry.pc.close();
    } catch (_) {}
    if (entry.audioEl && entry.audioEl.parentNode) {
      entry.audioEl.srcObject = null;
      entry.audioEl.parentNode.removeChild(entry.audioEl);
    }
    this.peers.delete(peerId);
  }

  _startSpeakingMonitor() {
    const checkLevel = (analyser, arr) => {
      if (!analyser || !arr) return false;
      analyser.getByteFrequencyData(arr);
      let sum = 0;
      for (let i = 0; i < arr.length; i++) sum += arr[i];
      return sum / arr.length > 18;
    };

    setInterval(() => {
      if (!this.inCall && this.voiceRoster.length === 0) return;
      let changed = false;
      const myId = this.getClientId();

      const meSpeaking = this.inCall && !this.muted && checkLevel(this.localAnalyser, this.localDataArr);
      if (meSpeaking !== this.speakingIds.has(myId)) {
        if (meSpeaking) this.speakingIds.add(myId);
        else this.speakingIds.delete(myId);
        changed = true;
      }

      for (const [peerId, entry] of this.peers.entries()) {
        const sp = checkLevel(entry.analyser, entry.dataArr);
        if (sp !== this.speakingIds.has(peerId)) {
          if (sp) this.speakingIds.add(peerId);
          else this.speakingIds.delete(peerId);
          changed = true;
        }
      }

      if (changed) this._renderPeersOnly();
    }, 140);
  }

  _flashStatus(text) {
    this.statusEl.textContent = text;
    this.statusEl.classList.remove("hidden");
    clearTimeout(this._statusTimer);
    this._statusTimer = setTimeout(() => {
      this.statusEl.classList.add("hidden");
    }, 3200);
  }

  _renderUI() {
    this.btnToggleCall.classList.toggle("active", this.inCall);
    this.btnToggleCall.title = this.inCall ? "Rời thoại" : "Bật mic nói chuyện";
    this.btnToggleCall.textContent = this.inCall ? "📞 Đang gọi" : "📞 Call";

    this.btnMute.classList.toggle("hidden", !this.inCall);
    this.btnMute.classList.toggle("muted", this.muted);
    this.btnMute.textContent = this.muted ? "🔇" : "🎤";
    this.btnMute.title = this.muted ? "Bật mic" : "Tắt mic";

    this._renderPeersOnly();
  }

  _renderPeersOnly() {
    if (!this.voiceRoster.length) {
      this.peersEl.innerHTML = "";
      return;
    }
    this.peersEl.innerHTML = this.voiceRoster
      .map((p) => {
        const speaking = !p.muted && this.speakingIds.has(p.id);
        const initial = (p.name || "?").trim().charAt(0).toUpperCase();
        return `
          <span class="v-dot ${p.color} ${speaking ? "speaking" : ""} ${p.muted ? "is-muted" : ""}"
                title="${p.name}${p.muted ? " (đang tắt mic)" : ""}">
            ${initial}
          </span>
        `;
      })
      .join("");
  }
}

window.VoiceCallManager = VoiceCallManager;
