/**
 * @uistate/perf: Performance monitoring for EventState stores.
 *
 * Non-invasive recorder + browser overlay.
 * Wraps store methods via prepend pattern: zero core changes.
 *
 * Copyright (c) 2026 Ajdin Imsirovic. MIT License.
 */

export { createPerfMonitor } from './perfMonitor.js';
export { mountOverlay } from './overlay.js';
