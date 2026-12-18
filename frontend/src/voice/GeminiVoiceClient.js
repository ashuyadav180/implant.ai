/**
 * Browser Microphone + Echo-Gated Energy VAD + Push-to-Talk Audio Capture for Direct Gemini Voice Turns.
 * Replaces Chromium's fragile cloud-dependent SpeechRecognition (avoiding "Mic notice: network" errors)
 * and prevents TTS self-echo loops by suspending capture while speechSynthesis is speaking.
 */

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || "");
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function pickAudioMimeType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return "";
}

export class GeminiVoiceClient {
  constructor({ onStateChange, onAudioUtterance, onLevel, onError } = {}) {
    this.onStateChange = onStateChange;
    this.onAudioUtterance = onAudioUtterance;
    this.onLevel = onLevel;
    this.onError = onError;

    this.stream = null;
    this.audioCtx = null;
    this.analyser = null;
    this.rafId = null;
    this.paused = false;
    this.speakingMuted = false;
    this.speakCooldownUntil = 0;
    this.disconnected = false;

    // Adaptive low-latency VAD state
    this.isRecording = false;
    this.pushToTalkActive = false;
    this.recorder = null;
    this.chunks = [];
    this.speechStartedAt = 0;
    this.lastVoiceAt = 0;
    this.peakRms = 0;
    this.noiseFloor = 0.005;
    this.mimeType = "";
    this.suppressNextFinish = false;
  }

  async connect() {
    this.disconnected = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is unavailable in this browser context.");
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        throw new Error("Microphone permission denied.");
      }
      if (err?.name === "NotFoundError") {
        throw new Error("No microphone device found.");
      }
      throw new Error(err?.message || "Failed to open microphone.");
    }

    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      this.audioCtx = new AC();
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 1024;
      source.connect(this.analyser);
    }

    this.mimeType = pickAudioMimeType();
    this.onStateChange?.({ connectionState: "listening", micActive: true });
    this._startVadLoop();
    return { connected: true };
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused && this.isRecording && !this.pushToTalkActive) {
      this._cancelRecording();
    }
    this.onStateChange?.({
      connectionState: this.paused ? "paused" : "listening",
      micActive: !this.paused,
    });
  }

  setSpeakingMuted(isSpeaking) {
    this.speakingMuted = Boolean(isSpeaking);
    if (isSpeaking) {
      // Discard any partial capture triggered by TTS spill-over
      if (this.isRecording && !this.pushToTalkActive) {
        this._cancelRecording();
      }
      this.speakCooldownUntil = Date.now() + 600;
    } else {
      // Extra acoustic tail guard after speechSynthesis ends
      this.speakCooldownUntil = Date.now() + 380;
    }
  }

  startPushToTalk() {
    if (this.disconnected || !this.stream || this.pushToTalkActive) return;
    this.pushToTalkActive = true;
    this.speakCooldownUntil = 0;
    this._beginRecording();
    this.onStateChange?.({ connectionState: "listening", micActive: true });
  }

  stopPushToTalk() {
    if (!this.pushToTalkActive) return;
    this.pushToTalkActive = false;
    this._finishRecording(true);
  }

  _startVadLoop() {
    if (!this.analyser) return;
    const data = new Float32Array(this.analyser.fftSize);

    const tick = () => {
      if (this.disconnected) return;
      this.analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        sum += data[i] * data[i];
      }
      const rms = Math.sqrt(sum / data.length);
      this.onLevel?.(Math.min(1, rms * 8));

      const now = Date.now();
      const canListen = !this.paused && !this.speakingMuted && now > this.speakCooldownUntil;
      if (canListen && !this.isRecording) {
        // Slowly track room background noise floor when idle
        this.noiseFloor = this.noiseFloor * 0.94 + Math.min(rms, 0.02) * 0.06;
      }
      const triggerRms = Math.max(0.009, Math.min(0.022, this.noiseFloor * 2.5));

      if (canListen && !this.pushToTalkActive) {
        if (rms > triggerRms) {
          this.lastVoiceAt = now;
          if (rms > this.peakRms) this.peakRms = rms;
          if (!this.isRecording) {
            this._beginRecording();
          }
        } else if (this.isRecording && now - this.lastVoiceAt > 310) {
          const duration = now - this.speechStartedAt;
          const valid = duration >= 180 && this.peakRms >= triggerRms * 1.1;
          this._finishRecording(valid);
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  cancelCurrentUtterance() {
    this.suppressNextFinish = true;
    this._cancelRecording();
  }

  _beginRecording() {
    if (!this.stream || typeof MediaRecorder === "undefined" || this.isRecording) return;
    try {
      this.chunks = [];
      this.peakRms = 0;
      this.suppressNextFinish = false;
      this.speechStartedAt = Date.now();
      this.lastVoiceAt = this.speechStartedAt;
      const opts = this.mimeType
        ? { mimeType: this.mimeType, audioBitsPerSecond: 16000 }
        : { audioBitsPerSecond: 16000 };
      this.recorder = new MediaRecorder(this.stream, opts);
      this.recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
      };
      this.isRecording = true;
      this.recorder.start(80);
    } catch (err) {
      this.isRecording = false;
      this.onError?.(err?.message || "MediaRecorder failed to start.");
    }
  }

  _cancelRecording() {
    this.isRecording = false;
    try {
      if (this.recorder && this.recorder.state !== "inactive") {
        this.recorder.onstop = null;
        this.recorder.stop();
      }
    } catch {}
    this.chunks = [];
    this.recorder = null;
  }

  _finishRecording(shouldDispatch) {
    if (!this.recorder || !this.isRecording) return;
    const rec = this.recorder;
    const recordedMime = this.mimeType || rec.mimeType || "audio/webm";
    this.isRecording = false;
    this.recorder = null;

    rec.onstop = async () => {
      if (!shouldDispatch || this.suppressNextFinish || this.chunks.length === 0) {
        this.chunks = [];
        this.suppressNextFinish = false;
        return;
      }
      const blob = new Blob(this.chunks, { type: recordedMime });
      this.chunks = [];
      if (blob.size < 250) return;
      try {
        const audioBase64 = await blobToBase64(blob);
        this.onAudioUtterance?.({ audioBase64, mimeType: recordedMime.split(";")[0] });
      } catch (err) {
        this.onError?.(err?.message || "Failed reading recorded audio.");
      }
    };
    try {
      if (rec.state !== "inactive") rec.stop();
    } catch {}
  }

  disconnect() {
    this.disconnected = true;
    this.pushToTalkActive = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this._cancelRecording();
    try {
      this.stream?.getTracks?.().forEach((t) => t.stop());
    } catch {}
    this.stream = null;
    try {
      this.audioCtx?.close?.();
    } catch {}
    this.audioCtx = null;
    this.analyser = null;
    this.onStateChange?.({ connectionState: "disconnected", micActive: false });
  }
}
