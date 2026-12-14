// Anti-framing guard (a meta CSP cannot set frame-ancestors).
try {
  if (window.top !== window.self) {
    window.__TAP_FRAMED__ = true;
    document.documentElement.style.display = 'none';
    if (typeof window.stop === 'function') window.stop();
  }
} catch {
  window.__TAP_FRAMED__ = true;
  document.documentElement.style.display = 'none';
  if (typeof window.stop === 'function') window.stop();
}
