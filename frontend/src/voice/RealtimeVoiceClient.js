/**
 * OpenAI Realtime API (gpt-realtime-2.1) WebRTC client for OrthoVoice 2.0.
 * Uses ephemeral client_secret minted by /api/voice/realtime/session so permanent API keys never touch browser code.
 */
import { api } from "../services/api";
import { actionRegistry } from "./actionRegistry";
import { latencyMonitor } from "./latencyMonitor";
import { workspaceContext } from "./workspaceContext";

export class RealtimeVoiceClient {
  constructor({ onStateChange, onTranscript, onFunctionResult }) {
    this.onStateChange = onStateChange;
    this.onTranscript = onTranscript;
    this.onFunctionResult = onFunctionResult;

    this.pc = null;
    this.dc = null;
    this.localStream = null;
    this.audioEl = null;
    this.sessionId = "";
    this.expiresAt = null;
    this.expiryTimer = null;
    this.paused = false;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 2;
    this.assistantBuffer = "";
    this.currentExecutionId = null;
  }

  _setState(state, extra = {}) {
    this.onStateChange?.({ connectionState: state, sessionId: this.sessionId, ...extra });
  }

  async connect() {
    this._setState("connecting");
    const snap = workspaceContext.getSnapshot();
    const tools = actionRegistry.getRealtimeToolDefinitions();

    let sessionRes;
    try {
      sessionRes = await api.createVoiceRealtimeSession({
        subject_id: snap.activeSubjectId,
        study_id: snap.activeStudyId,
        knee_side: snap.kneeSide,
        current_page: snap.currentPage,
        tools,
      });
    } catch (err) {
      this._setState("disconnected", { error: err?.message || "Failed to initialize voice session." });
      return { transport: "error", reason: err?.message };
    }

    this.sessionId = sessionRes.session_id || "";
    if (sessionRes.transport === "gemini_direct") {
      return {
        transport: "gemini_direct",
        sessionId: this.sessionId,
        model: sessionRes.model || "gemini-3.1-flash-lite",
        vadConfig: sessionRes.vad_config,
      };
    }
    if (sessionRes.transport !== "webrtc_realtime" || !sessionRes.client_secret) {
      return {
        transport: "local_fallback",
        sessionId: this.sessionId,
        reason: sessionRes.fallback_reason || "Using local deterministic engine.",
      };
    }

    // Request microphone access cleanly
    if (!navigator?.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      return {
        transport: "local_fallback",
        sessionId: this.sessionId,
        reason: "Browser WebRTC or getUserMedia unavailable; falling back to local voice/text engine.",
      };
    }

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      this._setState("disconnected", { micDenied: true, error: "Microphone permission denied." });
      return { transport: "mic_denied", reason: "Microphone permission denied by user or browser." };
    }

    try {
      const pc = new RTCPeerConnection();
      this.pc = pc;

      this.audioEl = document.createElement("audio");
      this.audioEl.autoplay = true;
      pc.ontrack = (e) => {
        if (this.audioEl && e.streams?.[0]) {
          this.audioEl.srcObject = e.streams[0];
        }
      };

      this.localStream.getTracks().forEach((track) => pc.addTrack(track, this.localStream));

      const dc = pc.createDataChannel("oai-events");
      this.dc = dc;
      dc.onopen = () => {
        this.reconnectAttempts = 0;
        this._setState("ready", { transport: "webrtc_realtime", micActive: true });
        this.pushContextSnapshot();
      };
      dc.onmessage = (ev) => this._handleRealtimeEvent(ev.data);
      dc.onerror = () => this._handleNetworkDrop("DataChannel error");

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          this._handleNetworkDrop(`WebRTC ${pc.connectionState}`);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpUrl = sessionRes.webrtc_calls_url || "https://api.openai.com/v1/realtime/calls";
      const sdpResp = await fetch(sdpUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionRes.client_secret}`,
          "Content-Type": "application/sdp",
        },
        body: offer.sdp,
      });
      if (!sdpResp.ok) {
        throw new Error(`OpenAI Realtime WebRTC SDP exchange failed (${sdpResp.status})`);
      }
      const answerSdp = await sdpResp.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });

      if (sessionRes.expires_at) {
        const msLeft = Math.max(5000, sessionRes.expires_at * 1000 - Date.now() - 10000);
        this.expiryTimer = setTimeout(() => {
          this._handleNetworkDrop("Session token nearing expiration");
        }, msLeft);
      }

      return { transport: "webrtc_realtime", sessionId: this.sessionId };
    } catch (err) {
      this.disconnect();
      return {
        transport: "local_fallback",
        sessionId: this.sessionId,
        reason: err?.message || "WebRTC handshake failed; local deterministic fallback active.",
      };
    }
  }

  _sendEvent(obj) {
    if (this.dc?.readyState === "open") {
      this.dc.send(JSON.stringify(obj));
    }
  }

  pushContextSnapshot() {
    const s = workspaceContext.getSnapshot();
    this._sendEvent({
      type: "session.update",
      session: {
        instructions:
          `OrthoVoice 2.0 clinical-research context: Subject=${s.subjectCode || "none"}, Side=${s.kneeSide || "unknown"}, Page=${s.currentPage}, ` +
          `View=${s.cameraPreset}, SelectedBone=${s.selectedBone || "none"}, CalibrationConfirmed=${s.calibrationConfirmed}, ` +
          `ReviewStatus=${s.reviewStatus}, Role=${s.userRole}. Execute registered function tools accurately; never invent measurements.`,
      },
    });
  }

  interruptSpeech() {
    this._sendEvent({ type: "response.cancel" });
    if (this.audioEl) {
      this.audioEl.muted = true;
      setTimeout(() => {
        if (this.audioEl) this.audioEl.muted = false;
      }, 250);
    }
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    this.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !this.paused;
    });
    this._setState(this.paused ? "paused" : "ready", { micActive: !this.paused });
  }

  async _handleRealtimeEvent(rawJson) {
    let evt;
    try {
      evt = JSON.parse(rawJson);
    } catch {
      return;
    }

    switch (evt.type) {
      case "input_audio_buffer.speech_started":
        this.interruptSpeech();
        this.currentExecutionId = `rt-${Date.now().toString(36)}`;
        latencyMonitor.startTrace(this.currentExecutionId, { speechStart: performance.now() });
        this._setState("listening");
        break;

      case "input_audio_buffer.speech_stopped":
        if (this.currentExecutionId) latencyMonitor.mark(this.currentExecutionId, "speechEnd");
        this._setState("understanding");
        break;

      case "conversation.item.input_audio_transcription.completed":
        if (evt.transcript) {
          this.onTranscript?.({ role: "user", text: evt.transcript });
        }
        break;

      case "response.audio_transcript.delta":
        if (evt.delta) {
          this.assistantBuffer += evt.delta;
          this.onTranscript?.({ role: "assistant", text: this.assistantBuffer, interim: true });
        }
        break;

      case "response.audio_transcript.done":
        if (evt.transcript) {
          this.onTranscript?.({ role: "assistant", text: evt.transcript, interim: false });
          this.assistantBuffer = "";
        }
        break;

      case "response.function_call_arguments.done": {
        this._setState("executing", { activeAction: evt.name });
        let parsedArgs = {};
        try {
          parsedArgs = evt.arguments ? JSON.parse(evt.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const res = await actionRegistry.execute(evt.name, parsedArgs, {
          executionId: this.currentExecutionId || undefined,
          transport: "webrtc_realtime",
          sessionId: this.sessionId,
        });
        this.onFunctionResult?.(res);
        this._sendEvent({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: evt.call_id,
            output: JSON.stringify(res),
          },
        });
        this._sendEvent({ type: "response.create" });
        this._setState(res.status === "confirmation_required" ? "confirmation_required" : res.success ? "completed" : "failed");
        break;
      }

      case "error":
        this._setState("failed", { error: evt.error?.message || "Realtime API error" });
        break;

      default:
        break;
    }
  }

  async _handleNetworkDrop(reason) {
    if (!this.pc) return;
    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.reconnectAttempts += 1;
      latencyMonitor.incrementReconnect();
      this._setState("reconnecting", { error: `${reason}. Reconnecting (${this.reconnectAttempts}/${this.maxReconnectAttempts})...` });
      this.disconnect(true);
      await this.connect();
    } else {
      this._setState("disconnected", { error: `Network connection interrupted: ${reason}. The requested action was not completed.` });
      this.disconnect(false);
    }
  }

  disconnect(keepState = false) {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    try { this.dc?.close(); } catch {}
    try { this.pc?.close(); } catch {}
    this.localStream?.getTracks().forEach((t) => {
      try { t.stop(); } catch {}
    });
    if (this.audioEl) {
      this.audioEl.srcObject = null;
      this.audioEl = null;
    }
    this.pc = null;
    this.dc = null;
    this.localStream = null;
    if (!keepState) this._setState("disconnected", { micActive: false });
  }
}
