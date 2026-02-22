/**
 * @uistate/perf: overlay.js
 *
 * Floating browser overlay that displays live perf stats from a perfMonitor.
 * Inject into any UIstate-powered page with: perf.mount(document.body)
 *
 * Copyright (c) 2026 Ajdin Imsirovic. MIT License.
 */

const STYLES = `
  .uiperf-overlay {
    position: fixed; bottom: 12px; right: 12px; z-index: 99999;
    font-family: monospace; font-size: 10px; color: #c9d1d9;
    background: #0d1117; border: 1px solid #30363d; border-radius: 8px;
    box-shadow: 0 4px 24px rgba(0,0,0,0.5); width: 340px;
    max-height: 80vh; display: flex; flex-direction: column;
    user-select: none; overflow: hidden;
  }
  .uiperf-overlay.collapsed { max-height: 32px; }
  .uiperf-overlay.collapsed .uiperf-body { display: none; }

  .uiperf-header {
    display: flex; align-items: center; gap: 6px;
    padding: 6px 10px; background: #161b22; border-bottom: 1px solid #30363d;
    cursor: grab; flex-shrink: 0;
  }
  .uiperf-header:active { cursor: grabbing; }
  .uiperf-title { color: #58a6ff; font-weight: 700; font-size: 11px; flex: 1; }
  .uiperf-badge {
    background: #1f6feb; color: #fff; padding: 1px 6px;
    border-radius: 9px; font-size: 9px;
  }
  .uiperf-btn {
    background: #21262d; color: #c9d1d9; border: 1px solid #30363d;
    padding: 2px 6px; border-radius: 3px; cursor: pointer; font-family: monospace;
    font-size: 9px;
  }
  .uiperf-btn:hover { background: #30363d; }
  .uiperf-btn.download { background: #238636; border-color: #2ea043; }
  .uiperf-btn.download:hover { background: #2ea043; }

  .uiperf-body {
    overflow-y: auto; flex: 1; padding: 8px 10px;
  }

  .uiperf-section { margin-top: 8px; padding-top: 6px; border-top: 1px solid #21262d; }
  .uiperf-section:first-child { margin-top: 0; padding-top: 0; border-top: none; }
  .uiperf-section-title { color: #d2a8ff; font-weight: 600; margin-bottom: 4px; }

  .uiperf-row { display: flex; justify-content: space-between; line-height: 1.6; }
  .uiperf-label { color: #8b949e; }
  .uiperf-val { color: #79c0ff; }
  .uiperf-val.hot { color: #f0883e; }
  .uiperf-val.ok { color: #3fb950; }

  .uiperf-table { width: 100%; border-collapse: collapse; margin-top: 4px; }
  .uiperf-table th {
    text-align: left; color: #8b949e; border-bottom: 1px solid #21262d;
    padding: 2px 4px; font-weight: normal;
  }
  .uiperf-table td { padding: 2px 4px; }
  .uiperf-table tr:hover { background: #161b22; }
  .uiperf-path { color: #a5d6ff; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .uiperf-num { color: #79c0ff; text-align: right; }
  .uiperf-ms { color: #3fb950; text-align: right; }

  .uiperf-bar-wrap { height: 3px; background: #21262d; border-radius: 2px; margin-top: 1px; }
  .uiperf-bar { height: 3px; background: #1f6feb; border-radius: 2px; transition: width 0.3s; }
`;

export function mountOverlay(monitor, container) {
  if (typeof document === 'undefined') return () => {};

  // Inject styles
  const styleEl = document.createElement('style');
  styleEl.textContent = STYLES;
  document.head.appendChild(styleEl);

  // Build DOM
  const overlay = document.createElement('div');
  overlay.className = 'uiperf-overlay';
  overlay.innerHTML = `
    <div class="uiperf-header">
      <span class="uiperf-title">@uistate/perf</span>
      <span class="uiperf-badge" id="uiperf-live">0 events</span>
      <button class="uiperf-btn" id="uiperf-toggle">_</button>
      <button class="uiperf-btn" id="uiperf-reset">↺</button>
      <button class="uiperf-btn download" id="uiperf-dl">↓ JSON</button>
    </div>
    <div class="uiperf-body" id="uiperf-body"></div>
  `;
  container.appendChild(overlay);

  const body = overlay.querySelector('#uiperf-body');
  const liveEl = overlay.querySelector('#uiperf-live');
  const toggleBtn = overlay.querySelector('#uiperf-toggle');
  const resetBtn = overlay.querySelector('#uiperf-reset');
  const dlBtn = overlay.querySelector('#uiperf-dl');

  // Toggle collapse
  let collapsed = false;
  toggleBtn.addEventListener('click', () => {
    collapsed = !collapsed;
    overlay.classList.toggle('collapsed', collapsed);
    toggleBtn.textContent = collapsed ? '□' : '_';
  });

  // Reset
  resetBtn.addEventListener('click', () => {
    monitor.reset();
    render();
  });

  // Download
  dlBtn.addEventListener('click', () => {
    monitor.download();
  });

  // Drag support
  let dragX = 0, dragY = 0, isDragging = false;
  const header = overlay.querySelector('.uiperf-header');
  header.addEventListener('mousedown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    isDragging = true;
    dragX = e.clientX - overlay.offsetLeft;
    dragY = e.clientY - overlay.offsetTop;
  });
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    overlay.style.right = 'auto';
    overlay.style.bottom = 'auto';
    overlay.style.left = (e.clientX - dragX) + 'px';
    overlay.style.top = (e.clientY - dragY) + 'px';
  });
  document.addEventListener('mouseup', () => { isDragging = false; });

  // Render
  function render() {
    const r = monitor.report();

    liveEl.textContent = `${r.totalEvents} events`;

    let html = '';

    // Summary
    html += `<div class="uiperf-section">`;
    html += `<div class="uiperf-section-title">Summary</div>`;
    html += row('Elapsed', fmtMs(r.elapsedMs));
    html += row('Total sets', r.summary.totalSets);
    html += row('Total fires', r.summary.totalFires);
    html += row('Sets/sec', r.summary.setsPerSec, r.summary.setsPerSec > 100 ? 'hot' : 'ok');
    html += row('Unique paths', r.summary.uniquePaths);
    html += row('Active subs', r.summary.activeSubscribers);
    html += row('Subscribes', `${r.summary.totalSubscribes} / unsubs: ${r.summary.totalUnsubscribes}`);
    html += `</div>`;

    // Batches
    if (r.batches.count > 0) {
      html += `<div class="uiperf-section">`;
      html += `<div class="uiperf-section-title">Batches</div>`;
      html += row('Batch calls', r.batches.count);
      html += row('Total paths', r.batches.totalPaths);
      html += row('Coalesced', r.batches.totalCoalesced, r.batches.totalCoalesced > 0 ? 'ok' : '');
      html += `</div>`;
    }

    // Hot paths (top 15)
    const top = r.hotPaths.slice(0, 15);
    if (top.length > 0) {
      const maxSets = top[0].sets || 1;
      html += `<div class="uiperf-section">`;
      html += `<div class="uiperf-section-title">Hot Paths (by sets)</div>`;
      html += `<table class="uiperf-table">`;
      html += `<tr><th>Path</th><th style="text-align:right">Sets</th><th style="text-align:right">Fires</th><th style="text-align:right">Avg ms</th></tr>`;
      for (const p of top) {
        const pct = Math.round((p.sets / maxSets) * 100);
        html += `<tr>`;
        html += `<td><span class="uiperf-path" title="${p.path}">${truncPath(p.path)}</span>`;
        html += `<div class="uiperf-bar-wrap"><div class="uiperf-bar" style="width:${pct}%"></div></div></td>`;
        html += `<td class="uiperf-num">${p.sets}</td>`;
        html += `<td class="uiperf-num">${p.fires}</td>`;
        html += `<td class="uiperf-ms">${p.avgSetMs.toFixed(3)}</td>`;
        html += `</tr>`;
      }
      html += `</table>`;
      html += `</div>`;
    }

    // Hot listeners (top 10)
    const topFires = r.hotListeners.slice(0, 10);
    if (topFires.length > 0) {
      html += `<div class="uiperf-section">`;
      html += `<div class="uiperf-section-title">Hot Listeners (by fires)</div>`;
      html += `<table class="uiperf-table">`;
      html += `<tr><th>Path</th><th style="text-align:right">Fires</th><th style="text-align:right">/sec</th></tr>`;
      for (const p of topFires) {
        html += `<tr>`;
        html += `<td class="uiperf-path" title="${p.path}">${truncPath(p.path)}</td>`;
        html += `<td class="uiperf-num">${p.fires}</td>`;
        html += `<td class="uiperf-num">${p.firesPerSec}</td>`;
        html += `</tr>`;
      }
      html += `</table>`;
      html += `</div>`;
    }

    // Recent events (last 20)
    const recent = r.timeline.slice(-20).reverse();
    if (recent.length > 0) {
      html += `<div class="uiperf-section">`;
      html += `<div class="uiperf-section-title">Recent Events (${r.totalEvents} total${r.dropped ? `, ${r.dropped} dropped` : ''})</div>`;
      html += `<table class="uiperf-table">`;
      html += `<tr><th>Type</th><th>Path</th><th style="text-align:right">ms</th></tr>`;
      for (const e of recent) {
        const cls = e.type === 'fire' ? 'hot' : '';
        html += `<tr>`;
        html += `<td class="uiperf-val ${cls}">${e.type}</td>`;
        html += `<td class="uiperf-path" title="${e.path || ''}">${truncPath(e.path || e.paths?.join(', ') || '-')}</td>`;
        html += `<td class="uiperf-ms">${e.dur !== undefined ? e.dur.toFixed(3) : '-'}</td>`;
        html += `</tr>`;
      }
      html += `</table>`;
      html += `</div>`;
    }

    body.innerHTML = html;
  }

  function row(label, value, cls) {
    return `<div class="uiperf-row"><span class="uiperf-label">${label}</span><span class="uiperf-val ${cls || ''}">${value}</span></div>`;
  }

  function fmtMs(ms) {
    if (ms < 1000) return ms.toFixed(0) + ' ms';
    return (ms / 1000).toFixed(1) + ' s';
  }

  function truncPath(p) {
    if (!p) return '-';
    return p.length > 28 ? '…' + p.slice(-27) : p;
  }

  // Auto-refresh at ~2 fps
  let rafId = null;
  let lastRender = 0;
  function tick() {
    const t = Date.now();
    if (t - lastRender > 500) {
      lastRender = t;
      if (!collapsed) render();
    }
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);
  render();

  // Cleanup
  return function unmount() {
    cancelAnimationFrame(rafId);
    overlay.remove();
    styleEl.remove();
  };
}
