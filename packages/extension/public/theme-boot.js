// Loaded as a classic script in each page's <head> so the saved theme
// override applies before first paint (the extension CSP blocks inline
// scripts). With no override saved, the CSS follows prefers-color-scheme.
try {
  var theme = localStorage.getItem('enkrypt_theme');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  }
} catch (e) {
  // storage unavailable: follow the system theme
}
