/* ═══════════════════════════════════════
   INTERNET CONNECTIVITY MONITOR
   v2: Ab alag se GAS ko ping nahi karta. Iske bajaye
   database.js ke har gasCall() (info check, 8-sec poll,
   download) ke result se hi connectivity signal milta hai
   (window.__reportConnectivity). Isse ek separate network
   request kam ho gayi hai — app startup ab sirf 1 GAS call
   (getDbInfo) karta hai, 2 nahi.
   - navigator.onLine PRIMARY check (instant, koi network call nahi)
   - gasCall() success/fail SECONDARY signal (real server reachability)
   - Require 2 consecutive failures before showing overlay
═══════════════════════════════════════ */
(function() {
    var overlay        = document.getElementById('netOverlay');
    var retryBtn       = document.getElementById('netRetryBtn');
    var chip           = document.getElementById('netStatusChip');
    var isOffline      = false;
    var failCount      = 0;       // consecutive fail counter
    var FAIL_THRESHOLD = 2;       // show overlay only after 2 consecutive failures

    function showOffline() {
        if (isOffline) return;
        isOffline = true;
        if (overlay) { overlay.style.display = 'flex'; overlay.style.flexDirection = 'column'; }
        if (chip) { chip.textContent = '❌ Internet nahi hai — Scan/Search kaam nahi karega'; chip.style.color = '#ff5252'; }
        // App ke baaki parts disable nahi hote - sirf sync kaam nahi karta
    }

    function hideOffline() {
        isOffline = false;
        failCount = 0;
        if (overlay) overlay.style.display = 'none';
        if (chip) { chip.textContent = '✅ Connected'; chip.style.color = '#00e676'; }
        // 3 sec baad chip reset
        setTimeout(function() {
            if (!isOffline && chip) { chip.textContent = ''; chip.style.color = ''; }
        }, 3000);
    }

    /* ── database.js ke gasCall() se call hota hai (info check, 8-sec
       poll, download — sab isi se guzarte hain) — alag ping ki zarurat
       nahi. ok=true → request server tak pahunchi (chahe data.success
       false ho); ok=false → network/timeout fail hua. ── */
    window.__reportConnectivity = function(ok) {
        if (!navigator.onLine) {
            failCount++;
        } else if (ok) {
            hideOffline();
            return;
        } else {
            failCount++;
        }
        if (failCount >= FAIL_THRESHOLD) showOffline();
    };

    if (retryBtn) {
        retryBtn.onclick = function() {
            if (chip) chip.textContent = 'Checking...';
            if (!navigator.onLine) { failCount = FAIL_THRESHOLD; showOffline(); return; }
            // Agla gasCall (poll/scan/etc.) khud fresh status report kar dega.
            // Yahan hum sirf turant UI reset karte hain taake user ko lage
            // ke retry kaam kar raha hai.
            failCount = 0;
            hideOffline();
        };
    }

    window.addEventListener('online',  hideOffline);
    window.addEventListener('offline', showOffline);
})();
