/* ═══════════════════════════════════════
   THEME (Dark / Light)
═══════════════════════════════════════ */
function setTheme(mode) {
    const html = document.documentElement;
    const wrap = document.getElementById('themeToggleWrap');
    if (mode === 'light') {
        html.classList.add('light');
        document.getElementById('themeDarkBtn').classList.remove('active');
        document.getElementById('themeLightBtn').classList.add('active');
        document.getElementById('themeDesc').textContent = 'Light Mode active hai';
        if (wrap) wrap.classList.add('is-light');
    } else {
        html.classList.remove('light');
        document.getElementById('themeDarkBtn').classList.add('active');
        document.getElementById('themeLightBtn').classList.remove('active');
        document.getElementById('themeDesc').textContent = 'Dark Mode active hai';
        if (wrap) wrap.classList.remove('is-light');
    }
    AppDB.set('theme', mode);
}

// Apply saved theme on boot — redesign default DARK (approved mockup).
// Ek dafa migration se purana default/saved light dark ho jata hai;
// uske baad Settings ka Dark/Light toggle user ki choice respect karta hai.
(function() {
    if (AppDB.get('themeRedesignDark20261230', null) !== '1') {
        AppDB.set('themeRedesignDark20261230', '1');
        setTheme('dark');
        return;
    }
    setTheme(AppDB.get('theme', 'dark') === 'light' ? 'light' : 'dark');
})();
