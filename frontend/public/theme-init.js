// Apply the saved theme before first paint to avoid a light/dark flash. Kept out of index.html so the
// Content-Security-Policy (script-src 'self') does not need to allow inline scripts.
(function () {
  var t = localStorage.getItem('apiguardian.theme');
  var dark = t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  if (dark) document.documentElement.classList.add('dark');
})();
