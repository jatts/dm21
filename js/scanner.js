/* ── EVENT BANNER — Google Sheet Config se fetch ─────
   Config sheet A2:B9 (Key/Value):
     JDot:    event B3, DB update date B4
     Almirah: event B7, DB update date B8
   (B5/B9 banner cells marquee mein use nahi hote)
   Brand session / DB_STATE se, refresh har 10 minute
   ──────────────────────────────────────────────────── */
(function() {
    var SHEET_ID  = '1VVDJTYuP4ounKW_CLsM0Xkkt-WtvC0hnQpoo437o-OY';
    var SEPARATOR = ' \u2022 ';
    var lastBrand = '';

    function setMarqueeText(text) {
        var t1 = document.getElementById('eventBannerText');
        var t2 = document.getElementById('eventBannerText2');
        if (t1) t1.textContent = text + SEPARATOR;
        if (t2) t2.textContent = text + SEPARATOR;
    }

    // Sheet ki date cell GAS se ISO/GMT string ban kar aati hai
    // (maslan 2026-12-14T19:00:00.000Z) — user ko simple Pakistan
    // date dikhao, GMT/time nahi. Plain text date waisi hi rakho.
    function formatDbDate(raw) {
        var v = String(raw || '').trim();
        if (!v) return '';
        var d = null;
        if (/T\d{2}:\d{2}/.test(v) || /GMT|UTC/i.test(v)) {
            d = new Date(v);
        } else {
            var m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
            if (m) d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], 12));
        }
        if (d && !isNaN(d.getTime())) {
            try {
                return new Intl.DateTimeFormat('en-GB', {
                    timeZone: 'Asia/Karachi', day: '2-digit',
                    month: 'short', year: 'numeric'
                }).format(d);
            } catch (e) {}
        }
        return v.replace(/\s+\d{1,2}:\d{2}(:\d{2})?.*$/, '').trim();
    }
    window.formatDbDate = formatDbDate;

    // GAS getDbInfo se aaya event (database.js pass karta hai)
    function setMarqueeFromDbInfo(info) {
        if (!info) return false;
        var name = String(info.event || '').trim();
        var date = formatDbDate(info.dbUpdateDate);
        if (!name && !date) return false;
        var text = name + (name && date ? '  \u2014  ' : '') + date;
        setMarqueeText(text);
        console.log('[Event Banner] GAS: ' + text);
        return true;
    }
    window.setMarqueeFromDbInfo = setMarqueeFromDbInfo;
    window.setMarqueeText = setMarqueeText;

    function currentBrand() {
        var b = '';
        try {
            if (window.DB_STATE && window.DB_STATE.activeBrand && window.DB_STATE.activeBrand !== '?')
                b = window.DB_STATE.activeBrand;
            else if (typeof gsGetSession === 'function') {
                var sess = gsGetSession();
                if (sess && sess.brand) b = sess.brand;
            }
        } catch (e) {}
        b = String(b || '').toLowerCase();
        if (b.indexOf('almirah') !== -1) return 'Almirah';
        if (b.indexOf('junaid') !== -1 || b.indexOf('jdot') !== -1 || b.indexOf('j.') !== -1) return 'JDot';
        return '';
    }

    // Proper CSV parse: quoted fields, commas/quotes/newlines inside quotes
    function parseCsv(text) {
        var rows = [], row = [], field = '', inQuotes = false;
        for (var i = 0; i < text.length; i++) {
            var c = text[i];
            if (inQuotes) {
                if (c === '"') {
                    if (text[i + 1] === '"') { field += '"'; i++; }
                    else inQuotes = false;
                } else field += c;
            } else if (c === '"') inQuotes = true;
            else if (c === ',') { row.push(field); field = ''; }
            else if (c === '\n' || c === '\r') {
                if (c === '\r' && text[i + 1] === '\n') i++;
                row.push(field); field = '';
                if (row.length > 1 || row[0] !== '') rows.push(row);
                row = [];
            } else field += c;
        }
        row.push(field);
        if (row.length > 1 || row[0] !== '') rows.push(row);
        return rows;
    }

    var gasRetry = 0;
    var fetchInFlight = false;
    function fetchEventInfo() {
        // Cached text sirf display ke liye hai — sheet mein change ho to
        // naya text laane ke liye har dafa GAS se FRESH fetch karni hai.
        // (Pehle cache milte hi return ho jata tha, is liye sheet change
        // ke baad bhi purana event chalta rehta tha.)
        if (window.__dbEventInfo) setMarqueeFromDbInfo(window.__dbEventInfo);
        if (fetchInFlight) return;
        var brand = currentBrand() || 'JDot';
        lastBrand = brand;
        var sess = null;
        try { if (typeof gsGetSession === 'function') sess = gsGetSession(); } catch(e) {}
        if (!sess || !sess.playerId || typeof window.gasCall !== 'function') {
            if (gasRetry < 20) { gasRetry++; setTimeout(fetchEventInfo, 3000); } else { setMarqueeText('Koi event nahi'); gasRetry = 0; }
            return;
        }
        // Database check wala hi signed/authenticated raasta — alag unsigned fetch nahi
        fetchInFlight = true;
        window.gasCall(sess, brand, 'info')
        .then(function(data){
            fetchInFlight = false;
            console.log('[Event Banner] GAS response', data && data.success, data && data.event);
            if (data && data.success && setMarqueeFromDbInfo(data)) {
                window.__dbEventInfo = data; gasRetry = 0; return;
            }
            throw new Error((data && data.message) || 'event empty');
        })
        .catch(function(e){
            fetchInFlight = false;
            console.log('[Event Banner] GAS fail:', e.message);
            var msg = (e && e.message) || '';
            if (msg.indexOf('Session invalid') !== -1) {
                // Purana token tha, IndexedDB se fresh session aa sakta hai —
                // ready ke baad ek retry, phir bhi invalid ho to login message
                if (gasRetry < 2 && typeof AppDB !== 'undefined' && AppDB.ready) {
                    gasRetry++;
                    AppDB.ready(function(){ setTimeout(fetchEventInfo, 500); });
                    return;
                }
                setMarqueeText('Event ke liye dobara login karein'); gasRetry = 0; return;
            }
            if (gasRetry < 3) { gasRetry++; setTimeout(fetchEventInfo, 3000); }
            else { if (!window.__dbEventInfo) setMarqueeText('Koi event nahi'); gasRetry = 0; }
        });
    }
    window.fetchEventInfo = fetchEventInfo;

    function scheduleFirstFetch() {
        // Session IndexedDB se load hone ke baad hi pehli fetch —
        // warna purana/khaali token ja kar Session invalid aa jata tha
        if (typeof AppDB !== 'undefined' && AppDB.ready) {
            AppDB.ready(function(){ setTimeout(fetchEventInfo, 500); });
        } else {
            setTimeout(fetchEventInfo, 1500);
        }
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', scheduleFirstFetch);
    } else {
        scheduleFirstFetch();
    }

    // Login / DB init ke baad brand set/change ho to foran refresh
    setInterval(function() {
        var b = currentBrand();
        if (b && b !== lastBrand) fetchEventInfo();
    }, 3000);

    // Refresh har 10 minute
    setInterval(fetchEventInfo, 10 * 60 * 1000);

    // App background se wapas aaye (Android WebView page reload nahi
    // karta, wahi purani page resume hoti hai) to sheet ka naya
    // event foran load karo
    document.addEventListener('visibilitychange', function() {
        if (!document.hidden) fetchEventInfo();
    });
    window.addEventListener('pageshow', function() { fetchEventInfo(); });
})();

/* ═══════════════════════════════════════
   INLINE CAMERA BARCODE SCANNER
   - Continuous mode: camera OFF + countdown overlay → restart
   - Flashlight / torch
   - Beep on detect (Web Audio API)
   - Fast rAF detection loop
═══════════════════════════════════════ */
let videoStream     = null;
let barcodeDetector = null;
let scannerActive   = false;
let scannerRAF      = null;
let torchOn         = false;
let torchTrack      = null;
let cdInterval      = null;   // countdown interval
let cdRemaining     = 0;      // seconds left in countdown

/* ── Beep (Web Audio API) ── */
let audioCtx = null;
function beep(freq=1800, dur=90, vol=0.45) {
    try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const osc  = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.type = 'square';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(vol, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur/1000);
        osc.start(audioCtx.currentTime);
        osc.stop(audioCtx.currentTime + dur/1000);
    } catch(e) {}
}

function setStatus(msg) {
    const el = document.getElementById('scannerStatus');
    if (el) el.textContent = msg;
}

function setFabIcon(mode) {
    const fab = document.getElementById('fabBtn');
    fab.innerHTML = mode === 'close'
        ? '<i class="fas fa-times"></i>'
        : '<i class="fas fa-barcode"></i>';
}

function getDelaySec() {
    return parseInt(document.getElementById('delaySelect').value) || 3;
}

function isContinuous() {
    return document.getElementById('contScanToggle').checked;
}

/* ── Continuous toggle label ── */
document.getElementById('contScanToggle').addEventListener('change', function() {
    const lbl = document.getElementById('contLabel');
    lbl.className = 'cont-label' + (this.checked ? ' cont-active' : '');
    lbl.textContent = this.checked ? '\uD83D\uDD04 Continuous ON' : 'Continuous';
});

// FALLBACK: Android WebView mein <label> ke andar <div> hone se kabhi kabhi
// auto-toggle (label click -> checkbox check) reliably kaam nahi karta.
// Explicit click handler lagate hain taake toggle hamesha kaam kare.
(function() {
    var toggleLabel = document.querySelector('.cont-toggle-wrap .toggle');
    var checkbox     = document.getElementById('contScanToggle');
    if (toggleLabel && checkbox) {
        toggleLabel.addEventListener('click', function(e) {
            // Agar click seedha checkbox pe hi laga ho to double-toggle se bacho
            if (e.target === checkbox) return;
            e.preventDefault();
            checkbox.checked = !checkbox.checked;
            checkbox.dispatchEvent(new Event('change', { bubbles: true }));
        });
    }
})();

/* ════════════════════════════
   OPEN SCANNER (start camera)
════════════════════════════ */
async function openScanner() {
    // Unlock AudioContext on first user gesture
    if (!audioCtx) {
        try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch(e) {}
    }

    // Hide countdown overlay if visible
    hideCountdown();

    const box = document.getElementById('scannerBox');
    box.classList.add('open');
    scannerActive = true;
    torchOn = false;
    document.getElementById('torchBtn').classList.remove('on');
    setFabIcon('close');
    setStatus('Camera shuru ho raha hai...');

    // Init BarcodeDetector once
    if (!barcodeDetector && 'BarcodeDetector' in window) {
        try {
            barcodeDetector = new BarcodeDetector({
                formats: ['ean_13','ean_8','code_128','code_39','upc_a','upc_e','itf','codabar','qr_code']
            });
        } catch(e) { barcodeDetector = null; }
    }

    try {
        videoStream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: { ideal: 'environment' },
                width:  { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30 }
            }
        });
        const video = document.getElementById('cameraFeed');
        video.srcObject = videoStream;
        await video.play();
        torchTrack = videoStream.getVideoTracks()[0];

        if (barcodeDetector) {
            setStatus('Barcode saamne rakho...');
            startFastDetection(video);
        } else {
            setStatus('\u26A0\uFE0F BarcodeDetector support nahi - browser update karein');
        }
    } catch(err) {
        setStatus(err.name === 'NotAllowedError' ? '\u274C Camera permission chahiye' : '\u274C ' + err.message);
    }
}

/* ════════════════════════════
   STOP CAMERA (but keep box)
════════════════════════════ */
function stopCamera() {
    scannerActive = false;
    if (scannerRAF) { cancelAnimationFrame(scannerRAF); scannerRAF = null; }
    if (torchTrack && torchOn) {
        try { torchTrack.applyConstraints({ advanced: [{ torch: false }] }); } catch(e) {}
    }
    torchOn = false; torchTrack = null;
    if (videoStream) { videoStream.getTracks().forEach(t => t.stop()); videoStream = null; }
    const video = document.getElementById('cameraFeed');
    video.srcObject = null;
    document.getElementById('torchBtn').classList.remove('on');
}

/* ════════════════════════════
   CLOSE SCANNER (full close)
════════════════════════════ */
function closeScanner() {
    stopCamera();
    hideCountdown();
    setFabIcon('barcode');
    document.getElementById('scannerBox').classList.remove('open');
}

/* ════════════════════════════
   COUNTDOWN OVERLAY
════════════════════════════ */
function showCountdown(seconds, onDone) {
    if (cdInterval) { clearInterval(cdInterval); cdInterval = null; }
    cdRemaining = seconds;

    const overlay = document.getElementById('countdownOverlay');
    const numEl   = document.getElementById('cdNumber');
    const barEl   = document.getElementById('cdBarFill');

    numEl.textContent = cdRemaining;
    barEl.style.transition = 'none';
    barEl.style.width = '100%';
    overlay.classList.add('show');

    // Force reflow so transition re-triggers
    void barEl.offsetWidth;
    barEl.style.transition = `width ${seconds}s linear`;
    barEl.style.width = '0%';

    cdInterval = setInterval(() => {
        cdRemaining--;
        numEl.textContent = cdRemaining;
        if (cdRemaining <= 0) {
            clearInterval(cdInterval); cdInterval = null;
            hideCountdown();
            onDone();
        }
    }, 1000);

    // Skip button
    document.getElementById('cdSkipBtn').onclick = () => {
        clearInterval(cdInterval); cdInterval = null;
        hideCountdown();
        onDone();
    };
}

function hideCountdown() {
    if (cdInterval) { clearInterval(cdInterval); cdInterval = null; }
    document.getElementById('countdownOverlay').classList.remove('show');
}

/* ════════════════════════════
   FAST DETECTION LOOP
════════════════════════════ */
function startFastDetection(video) {
    let detecting = false;
    scannerActive = true;

    async function loop() {
        if (!scannerActive) return;
        if (!detecting && video.readyState >= 2) {
            detecting = true;
            try {
                const results = await barcodeDetector.detect(video);
                if (results.length > 0) {
                    onBarcodeDetected(results[0].rawValue);
                    return;
                }
            } catch(e) {}
            detecting = false;
        }
        scannerRAF = requestAnimationFrame(loop);
    }
    scannerRAF = requestAnimationFrame(loop);
}

/* ════════════════════════════
   ON BARCODE DETECTED
════════════════════════════ */
function onBarcodeDetected(code) {
    // Stop detection loop immediately
    if (scannerRAF) { cancelAnimationFrame(scannerRAF); scannerRAF = null; }

    // Beep + vibrate (respect settings)
    if (document.getElementById('settingBeep')?.checked !== false) beep(1800, 90);
    if (document.getElementById('settingVibrate')?.checked !== false) {
        if ('vibrate' in navigator) navigator.vibrate(55);
    }

    // Green flash
    const flash = document.createElement('div');
    flash.className = 'scan-flash';
    document.getElementById('scannerBox').appendChild(flash);
    setTimeout(() => flash.remove(), 350);

    setStatus('\u2705 ' + code);

    // DB lookup (silent - no input field update needed)
    lookupBarcode(code);

    if (isContinuous()) {
        const delaySec = getDelaySec();
        // Scan hote hi camera TURANT band karo (black screen) — countdown ke
        // dauran camera band rehni chahiye, khatam hone par dobara khulegi
        stopCamera();
        showCountdown(delaySec, () => {
            if (document.getElementById('scannerBox').classList.contains('open')) {
                openScanner(); // camera fresh restart
            }
        });
    } else {
        setTimeout(() => closeScanner(), 350);
    }
}

/* ── Torch ── */
async function toggleTorch() {
    if (!torchTrack) { showToast('Camera pehle open karein', 'warn'); return; }
    try {
        const caps = torchTrack.getCapabilities();
        if (!caps.torch) { showToast('Is camera mein torch nahi hai', 'warn'); return; }
        torchOn = !torchOn;
        await torchTrack.applyConstraints({ advanced: [{ torch: torchOn }] });
        document.getElementById('torchBtn').classList.toggle('on', torchOn);
        setStatus(torchOn ? '\uD83D\uDD26 Torch on' : 'Barcode saamne rakho...');
    } catch(e) { showToast('Torch error: ' + e.message, 'error'); }
}

/* ── Button wiring ── */
const _scanBtnEl = document.getElementById('scanBtn');
if (_scanBtnEl) _scanBtnEl.onclick = openScanner;

// FAB: opens scanner, icon becomes X; press again → close, icon becomes barcode
document.getElementById('fabBtn').onclick = function() {
    const box = document.getElementById('scannerBox');
    if (box.classList.contains('open')) {
        closeScanner();
        setFabIcon('barcode');
    } else {
        openScanner();
    }
};

document.getElementById('torchBtn').onclick = toggleTorch;
