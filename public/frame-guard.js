// Anti-framing guard (a meta CSP cannot set frame-ancestors).
try {
  if (window.top !== window.self) {
    document.documentElement.style.display = 'none';
  }
} catch {
  document.documentElement.style.display = 'none';
}
