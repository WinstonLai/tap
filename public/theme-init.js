// Apply saved or OS-preferred theme before first paint (external file because CSP forbids inline scripts).
try {
  var saved = window.localStorage.getItem('theme');
  var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  if (saved === 'dark' || (!saved && prefersDark)) {
    document.documentElement.classList.add('dark');
  }
} catch {
  // Storage blocked — leave default light theme
}
