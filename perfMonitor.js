/**
 * @uistate/perf: perfMonitor.js
 *
 * Non-invasive performance recorder for any EventState store.
 * Wraps store methods (prepend pattern) to capture timing, path frequency,
 * subscriber counts, batch stats, and a full event timeline.
 *
 * Usage:
 *   import { createPerfMonitor } from '@uistate/perf';
 *   const perf = createPerfMonitor(store);
 *   perf.mount(document.body);   // optional browser overlay
 *   perf.download('report.json');
 *
 * Copyright (c) 2026 Ajdin Imsirovic. MIT License.
 */

// == Helpers ================================================================

const now = typeof performance !== 'undefined'
  ? () => performance.now()
  : () => Date.now();

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// == createPerfMonitor ======================================================

export function createPerfMonitor(store, options = {}) {
  const {
    maxEvents = 10000,
    trackValues = false,
    trackGets  = false,
  } = options;

  // Ring buffer for timeline events
  const timeline = [];
  let totalEvents = 0;
  let dropped = 0;

  function record(event) {
    if (timeline.length >= maxEvents) {
      timeline.shift();
      dropped++;
    }
    event._seq = totalEvents++;
    timeline.push(event);
  }

  // Per-path stats
  const pathStats = new Map(); // path -> { sets, gets, fires, totalSetMs, subscriberCount }

  function ensurePath(path) {
    if (!pathStats.has(path)) {
      pathStats.set(path, {
        sets: 0,
        gets: 0,
        fires: 0,
        totalSetMs: 0,
        peakSetMs: 0,
        subscriberCount: 0,
      });
    }
    return pathStats.get(path);
  }

  // Batch tracking
  let batchDepth = 0;
  let batchSets = [];
  const batchStats = { count: 0, totalPaths: 0, totalCoalesced: 0 };

  // Subscribe tracking
  const activeSubs = new Map(); // subId -> { path, ts }
  let totalSubscribes = 0;
  let totalUnsubscribes = 0;

  // Session
  const sessionId = uid();
  const sessionStart = now();
  let destroyed = false;

  // == Wrap store.set =====================================================

  const _origSet = store.set;
  store.set = function perfSet(path, value) {
    const t0 = now();
    const result = _origSet(path, value);
    const dur = now() - t0;

    const ps = ensurePath(path);
    ps.sets++;
    ps.totalSetMs += dur;
    if (dur > ps.peakSetMs) ps.peakSetMs = dur;

    const evt = { type: 'set', path, dur, ts: t0 };
    if (trackValues) { evt.value = value; }
    if (batchDepth > 0) {
      evt.batched = true;
      batchSets.push(path);
    }
    record(evt);

    return result;
  };

  // == Wrap store.get =====================================================

  const _origGet = store.get;
  if (trackGets) {
    store.get = function perfGet(path) {
      const t0 = now();
      const result = _origGet(path);
      const dur = now() - t0;

      const ps = ensurePath(path);
      ps.gets++;

      record({ type: 'get', path, dur, ts: t0 });
      return result;
    };
  }

  // == Wrap store.subscribe ===============================================

  const _origSubscribe = store.subscribe;
  store.subscribe = function perfSubscribe(path, handler) {
    const subId = uid();
    const ts = now();

    totalSubscribes++;
    const ps = ensurePath(path);
    ps.subscriberCount++;

    // Wrap handler to track fires
    const wrappedHandler = function perfWrappedHandler(...args) {
      // Track fire on the subscribed path
      // For exact subs, the path is the subscribed path
      // For wildcard subs, we track against the wildcard pattern
      ps.fires++;

      const t0 = now();
      const result = handler.apply(this, args);
      const dur = now() - t0;

      record({ type: 'fire', path, dur, ts: t0, subId });
      return result;
    };

    const unsub = _origSubscribe(path, wrappedHandler);
    activeSubs.set(subId, { path, ts });
    record({ type: 'subscribe', path, ts, subId });

    return function perfUnsub() {
      const result = unsub();
      totalUnsubscribes++;
      ps.subscriberCount--;
      activeSubs.delete(subId);
      record({ type: 'unsubscribe', path, ts: now(), subId });
      return result;
    };
  };

  // == Wrap store.batch ===================================================

  const _origBatch = store.batch;
  store.batch = function perfBatch(fn) {
    batchDepth++;
    const prevSets = batchSets.length;
    const t0 = now();

    const result = _origBatch(fn);

    const dur = now() - t0;
    batchDepth--;

    if (batchDepth === 0) {
      const paths = batchSets.slice(prevSets);
      const unique = new Set(paths);
      batchStats.count++;
      batchStats.totalPaths += paths.length;
      batchStats.totalCoalesced += paths.length - unique.size;

      record({
        type: 'batch', dur, ts: t0,
        pathCount: paths.length,
        uniquePaths: unique.size,
        coalesced: paths.length - unique.size,
        paths: [...unique],
      });

      batchSets = [];
    }

    return result;
  };

  // == Wrap store.setMany =================================================

  const _origSetMany = store.setMany;
  store.setMany = function perfSetMany(entries) {
    const t0 = now();
    const result = _origSetMany(entries);
    const dur = now() - t0;

    let pathCount = 0;
    if (entries instanceof Map) pathCount = entries.size;
    else if (Array.isArray(entries)) pathCount = entries.length;
    else if (entries && typeof entries === 'object') pathCount = Object.keys(entries).length;

    record({ type: 'setMany', dur, ts: t0, pathCount });
    return result;
  };

  // == Report =============================================================

  function report() {
    const elapsed = now() - sessionStart;

    // Hot paths: sorted by set count
    const hotPaths = [...pathStats.entries()]
      .map(([path, s]) => ({
        path,
        sets: s.sets,
        gets: s.gets,
        fires: s.fires,
        avgSetMs: s.sets > 0 ? +(s.totalSetMs / s.sets).toFixed(4) : 0,
        peakSetMs: +s.peakSetMs.toFixed(4),
        subscriberCount: s.subscriberCount,
      }))
      .sort((a, b) => b.sets - a.sets);

    // Fire frequency: sorted by fire count
    const hotListeners = [...pathStats.entries()]
      .filter(([, s]) => s.fires > 0)
      .map(([path, s]) => ({
        path,
        fires: s.fires,
        firesPerSec: +(s.fires / (elapsed / 1000)).toFixed(2),
      }))
      .sort((a, b) => b.fires - a.fires);

    return {
      sessionId,
      elapsedMs: +elapsed.toFixed(2),
      totalEvents,
      dropped,
      summary: {
        totalSets: hotPaths.reduce((s, p) => s + p.sets, 0),
        totalGets: hotPaths.reduce((s, p) => s + p.gets, 0),
        totalFires: hotPaths.reduce((s, p) => s + p.fires, 0),
        uniquePaths: pathStats.size,
        totalSubscribes,
        totalUnsubscribes,
        activeSubscribers: activeSubs.size,
        setsPerSec: +(hotPaths.reduce((s, p) => s + p.sets, 0) / (elapsed / 1000)).toFixed(2),
      },
      batches: { ...batchStats },
      hotPaths: hotPaths.slice(0, 50),
      hotListeners: hotListeners.slice(0, 50),
      activeSubs: [...activeSubs.entries()].map(([id, s]) => ({ id, ...s })),
      timeline: timeline.slice(-200), // last 200 events in download
    };
  }

  // == Download ===========================================================

  function download(filename) {
    const data = report();
    data.timeline = [...timeline]; // include full timeline in download
    const json = JSON.stringify(data, null, 2);

    if (typeof document !== 'undefined') {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `uistate-perf-${sessionId}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }

    return data;
  }

  // == Reset ==============================================================

  function reset() {
    timeline.length = 0;
    totalEvents = 0;
    dropped = 0;
    pathStats.clear();
    batchSets = [];
    batchStats.count = 0;
    batchStats.totalPaths = 0;
    batchStats.totalCoalesced = 0;
    activeSubs.clear();
    totalSubscribes = 0;
    totalUnsubscribes = 0;
  }

  // == Destroy (unwrap) ===================================================

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    store.set = _origSet;
    if (trackGets) store.get = _origGet;
    store.subscribe = _origSubscribe;
    store.batch = _origBatch;
    store.setMany = _origSetMany;
  }

  return {
    report,
    download,
    reset,
    destroy,
    get timeline() { return timeline; },
    get pathStats() { return pathStats; },
    get sessionId() { return sessionId; },
  };
}
