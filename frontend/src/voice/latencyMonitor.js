/**
 * Performance & Latency Telemetry Monitor for OrthoVoice 2.0.
 * Tracks stage timestamps, tool-call counts, failure counts, reconnections, and P50/P90/P95 latencies.
 * Stores no raw audio or identifiable patient data.
 */

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

class LatencyMonitor {
  constructor() {
    this.traces = [];
    this.active = new Map();
    this.toolCalls = 0;
    this.toolFailures = 0;
    this.reconnectCount = 0;
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    const snap = this.getSummary();
    this.listeners.forEach((fn) => fn(snap));
  }

  startTrace(executionId, initialMarks = {}) {
    this.active.set(executionId, {
      executionId,
      audioInputStart: initialMarks.audioInputStart ?? performance.now(),
      speechStart: initialMarks.speechStart ?? null,
      speechEnd: initialMarks.speechEnd ?? null,
      intentDone: initialMarks.intentDone ?? null,
      validationDone: null,
      execStart: null,
      execDone: null,
      verifiedAt: null,
      firstAudioAt: null,
      success: null,
    });
  }

  mark(executionId, stage) {
    const rec = this.active.get(executionId);
    if (!rec) return;
    rec[stage] = performance.now();
  }

  finishTrace(executionId, success = true) {
    const rec = this.active.get(executionId);
    if (!rec) return null;
    rec.verifiedAt = rec.verifiedAt ?? performance.now();
    rec.success = Boolean(success);
    this.active.delete(executionId);

    const anchor = rec.speechEnd || rec.intentDone || rec.audioInputStart;
    const totalMs = Math.max(0, Math.round(rec.verifiedAt - anchor));
    const localExecMs = rec.execStart && rec.execDone ? Math.max(0, Math.round(rec.execDone - rec.execStart)) : null;

    const entry = {
      executionId,
      totalMs,
      localExecMs,
      success: rec.success,
      stages: rec,
      recordedAt: Date.now(),
    };
    this.traces = [entry, ...this.traces].slice(0, 120);
    this.toolCalls += 1;
    if (!success) this.toolFailures += 1;
    this._emit();
    return entry;
  }

  incrementReconnect() {
    this.reconnectCount += 1;
    this._emit();
  }

  reset() {
    this.traces = [];
    this.active.clear();
    this.toolCalls = 0;
    this.toolFailures = 0;
    this.reconnectCount = 0;
    this._emit();
  }

  getSummary() {
    const totals = this.traces.map((t) => t.totalMs).sort((a, b) => a - b);
    return {
      toolCalls: this.toolCalls,
      toolFailures: this.toolFailures,
      reconnectCount: this.reconnectCount,
      medianMs: quantile(totals, 0.5),
      p90Ms: quantile(totals, 0.9),
      p95Ms: quantile(totals, 0.95),
      lastLatencyMs: this.traces[0]?.totalMs ?? null,
      recentTraces: this.traces.slice(0, 8),
    };
  }
}

export const latencyMonitor = new LatencyMonitor();
