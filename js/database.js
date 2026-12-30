/* ═══════════════════════════════════════════════════════
   DATABASE — Brand-based DB via GAS Proxy
   ═══════════════════════════════════════════════════════
   Flow:
   1. Login ke baad brand detect (session se)
   2. GAS ko request → validate → GitHub latest info return
   3. Cached version == latest? → IDB se load (fast)
   4. Naya version → forced update UI → ZIP download (% progress)
   5. 3 retry logic → corrupt check → extract → cache → mount
   6. No internet + no cache → block (AdMob app, no offline)
   ═══════════════════════════════════════════════════════ */

'use strict';

/* ── Version helpers for naming: dm.al.XX.X / dm.j.XX.X ─ */
function parseDbVer(verStr) {
    // "44.1" → 44001 for comparison
    if (!verStr) return 0;
    const parts = String(verStr).split('.');
    if (parts.length >= 2) return parseInt(parts[0]) * 1000 + parseInt(parts[1]);
    return parseInt(parts[0]) || 0;
}
function extractVerFromName(filename) {
    // Naya GitHub naming system:
    //   JDot     → dm.j.01.1.zip        (01.1, 01.2 ... 01.10, phir 02.1)
    //   Almirah  → dm.almirah.01.1.zip  (same pattern)
    // dm.j.01.1.zip or dm.almirah.01.1.zip → "01.1"
    const m = filename.match(/dm\.(?:j|almirah)\.(\d+\.\d+)/i);
    return m ? m[1] : null;
}


/* ── CONFIG ─────────────────────────────────────────── */
const DB_CFG = {
    IDB_DB     : 'DM_DbCache',
    STORE      : 'files',
    KEY_BLOB   : 'active_blob',
    KEY_VER    : 'active_ver',
    KEY_BRAND  : 'active_brand',
    KEY_LOADED : 'active_loaded_ts',
    KEY_SIZE   : 'active_size',
    MAX_RETRY  : 3,
    TIMEOUT_INFO_MS     : 20000, // "info" check — sheet-based, fast honi chahiye (GAS cold-start ke liye margin)
    TIMEOUT_DOWNLOAD_MS : 45000, // ZIP download — base64 mein bhejna hai, thora zyada time
};

/* ── STATE (settings.js reads this) ─────────────────── */
window.DB_STATE = {
    activeVersion : '?',
    activeSize    : 0,
    activeLoaded  : null,
    activeBrand   : '?',
};

/* ── BRAND MAP ───────────────────────────────────────── */
// Brand name (from session) → folder name on GitHub
function getBrandFolder(brand) {
    if (!brand) return null;
    const b = brand.toLowerCase();
    if (b.includes('almirah'))          return 'Almirah';
    if (b.includes('junaid') || b.includes('jdot') || b.includes('j.')) return 'JDot';
    return null;
}

/* ── IndexedDB helpers ───────────────────────────────── */
let _idb = null;
async function idbOpen() {
    if (_idb) return _idb;
    return new Promise((res, rej) => {
        const req = indexedDB.open(DB_CFG.IDB_DB, 1);
        req.onupgradeneeded = e => e.target.result.createObjectStore(DB_CFG.STORE);
        req.onsuccess = e => { _idb = e.target.result; res(_idb); };
        req.onerror   = e => rej(e.target.error);
    });
}
async function idbGet(key) {
    const d = await idbOpen();
    return new Promise((res, rej) => {
        const req = d.transaction(DB_CFG.STORE, 'readonly').objectStore(DB_CFG.STORE).get(key);
        req.onsuccess = e => res(e.target.result ?? null);
        req.onerror   = e => rej(e.target.error);
    });
}
async function idbSet(key, val) {
    const d = await idbOpen();
    return new Promise((res, rej) => {
        const req = d.transaction(DB_CFG.STORE, 'readwrite').objectStore(DB_CFG.STORE).put(val, key);
        req.onsuccess = () => res();
        req.onerror   = e  => rej(e.target.error);
    });
}
async function idbDel(key) {
    const d = await idbOpen();
    return new Promise((res, rej) => {
        const req = d.transaction(DB_CFG.STORE, 'readwrite').objectStore(DB_CFG.STORE).delete(key);
        req.onsuccess = () => res();
        req.onerror   = e  => rej(e.target.error);
    });
}

/* ── Loading UI helpers ──────────────────────────────── */
function ldMsg(text) { const e = document.getElementById('loadingMsg'); if (e) e.textContent = text; }
function ldSub(text) { const e = document.getElementById('loadingSub'); if (e) e.textContent = text; }
function ldPct(pct) {
    const wrap = document.getElementById('loadingBarWrap');
    const fill = document.getElementById('loadingBarFill');
    const lbl  = document.getElementById('loadingBarPct');
    if (!wrap) return;
    if (pct < 0) { wrap.style.display = 'none'; return; }
    wrap.style.display = 'flex';
    if (fill) fill.style.width  = Math.min(pct, 100) + '%';
    if (lbl)  lbl.textContent   = Math.min(pct, 100) + '%';
}
function hideLoading() {
    const el = document.getElementById('loading');
    if (!el) return;
    el.style.display = 'none';
}
function fmtSize(bytes) {
    if (!bytes) return '?';
    return bytes > 1048576
        ? (bytes / 1048576).toFixed(1) + ' MB'
        : (bytes / 1024).toFixed(0) + ' KB';
}
function fmtDate(ts) {
    if (!ts) return '?';
    const d = new Date(ts);
    return d.toLocaleDateString('ur-PK') + ' ' + d.toLocaleTimeString('ur-PK', { hour: '2-digit', minute: '2-digit' });
}

/* ── Show update banner (forced — no skip) ───────────── */
function showUpdateBanner(oldVer, newVer, onConfirm) {
    // Remove existing
    const old = document.getElementById('dbUpdateBanner');
    if (old) old.remove();

    const banner = document.createElement('div');
    banner.id = 'dbUpdateBanner';
    banner.style.cssText = [
        'position:fixed','inset:0','z-index:99999',
        'background:rgba(0,0,0,0.88)','backdrop-filter:blur(6px)',
        'display:flex','align-items:center','justify-content:center',
        'padding:24px'
    ].join(';');

    banner.innerHTML = `
        <div style="background:var(--surface,#1e1e2e);border:1px solid var(--border,#333);
                    border-radius:20px;padding:24px 20px;width:100%;max-width:340px;text-align:center">
            <div style="font-size:28px;margin-bottom:10px">🔄</div>
            <div style="font-size:15px;font-weight:700;color:var(--text,#fff);margin-bottom:6px">
                Naya Database Available!
            </div>
            <div style="font-size:12px;color:var(--muted,#888);margin-bottom:16px">
                v${oldVer} &rarr; <span style="color:var(--accent,#00e5ff);font-weight:700">v${newVer}</span>
                <br>Download zaruri hai — app is ke baghair kaam nahi kar sakti
            </div>
            <button id="dbUpdateBtn" style="width:100%;padding:12px;border:none;border-radius:12px;
                    background:linear-gradient(135deg,var(--accent2,#7c4dff),var(--accent,#00e5ff));
                    color:#fff;font-size:14px;font-weight:700;cursor:pointer">
                ⬇️ Abhi Download Karo
            </button>
        </div>`;

    document.body.appendChild(banner);
    document.getElementById('dbUpdateBtn').onclick = function () {
        banner.remove();
        onConfirm();
    };
}

/* ── Show error screen (no cache, no internet) ────────── */
function showBlockScreen(msg) {
    ldMsg('❌ ' + msg);
    ldSub('Internet check karein aur app reload karein');
    ldPct(-1);
    // Keep loading screen visible — app is blocked
}

/* ── ZIP extract (native DecompressionStream) ─────────── */
function parseZip(buffer) {
    const v = new DataView(buffer), b = new Uint8Array(buffer);
    const files = new Map();
    let off = 0;
    while (off + 30 < b.length) {
        if (v.getUint32(off, true) !== 0x04034b50) break;
        const comp  = v.getUint16(off + 8,  true);
        const cSize = v.getUint32(off + 18, true);
        const uSize = v.getUint32(off + 22, true);
        const fnLen = v.getUint16(off + 26, true);
        const exLen = v.getUint16(off + 28, true);
        const name  = new TextDecoder().decode(b.slice(off + 30, off + 30 + fnLen));
        const dOff  = off + 30 + fnLen + exLen;
        files.set(name, { data: b.slice(dOff, dOff + (comp === 0 ? uSize : cSize)), comp, uSize });
        off = dOff + cSize;
    }
    return files;
}
async function deflateRaw(compressed) {
    const ds = new DecompressionStream('deflate-raw');
    const w  = ds.writable.getWriter();
    const r  = ds.readable.getReader();
    w.write(compressed); w.close();
    const chunks = []; let total = 0;
    while (true) {
        const { done, value } = await r.read();
        if (done) break;
        chunks.push(value); total += value.length;
    }
    const out = new Uint8Array(total); let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
}
async function extractDbFromZip(arrayBuffer) {
    const entries = parseZip(arrayBuffer);
    for (const [name, entry] of entries) {
        if (name.endsWith('.db') || /\.db$/i.test(name)) {
            return entry.comp === 8 ? await deflateRaw(entry.data) : entry.data;
        }
    }
    throw new Error('ZIP ke andar .db file nahi mili');
}

/* ── Validate extracted DB bytes ──────────────────────── */
function validateDbBytes(bytes) {
    if (!bytes || bytes.length < 100) throw new Error('DB file bahut chhoti hai (corrupt?)');
    // SQLite magic header: "SQLite format 3\0"
    const magic = String.fromCharCode(...bytes.slice(0, 15));
    if (!magic.startsWith('SQLite format 3')) throw new Error('DB file valid SQLite nahi hai (corrupt?)');
    return true;
}

/* ── SQL.js (WASM, 613KB) ko turant PARALLEL mein load karna shuru
   karo — GAS version-check ka wait nahi karta. Pehle ye sequential
   tha (check khatam hone ke baad WASM load hota tha, dono time add
   ho jate thay); ab dono ek sath chalte hain, jo bhi pehle khatam
   ho jaye. mountSqlDb() isi shared promise ko await karta hai. ── */
let _sqlJsReadyPromise = null;
function getSqlJsReady() {
    if (!_sqlJsReadyPromise) {
        _sqlJsReadyPromise = initSqlJs({ locateFile: f => 'assets/js/' + f });
    }
    return _sqlJsReadyPromise;
}
if (typeof initSqlJs === 'function') {
    getSqlJsReady().catch(function (e) { console.warn('[DB] SQL.js preload fail:', e.message); });
}

/* ── SQL.js mount ─────────────────────────────────────── */
let _db = null;
async function mountSqlDb(uint8) {
    const SQL = await getSqlJsReady();
    _db = new SQL.Database(uint8);
    window.sqlDB = _db;  // global reference
    window.db    = _db;  // legacy alias — search.js/lookup.js use this
    window._dbInitRunning = false;
}

/* ── window.__reportConnectivity ko inform karo — connectivity.js isi se
   apna online/offline status decide karta hai, alag se ping nahi karta ── */
function _reportNet(ok) {
    if (typeof window.__reportConnectivity === 'function') window.__reportConnectivity(ok);
}

/* ── GAS: get DB info (version + download URL) ────────── */
async function gasCall(session, brandFolder, mode, _retriedFresh) {
    const gasUrl = (typeof GS_SCRIPT_URL !== 'undefined') ? GS_SCRIPT_URL : null;
    if (!gasUrl) throw new Error('Server URL missing — auth.js load order check karo');

    // ── Timeout guard — slow/dead connection par request hamesha ke liye
    //    latakti nahi rehti, chahe koi timeout na diya gaya ho ──
    const timeoutMs = mode === 'download' ? DB_CFG.TIMEOUT_DOWNLOAD_MS : DB_CFG.TIMEOUT_INFO_MS;
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, timeoutMs);

    let resp;
    try {
        resp = await fetch(gasUrl, {
            method: 'POST', redirect: 'follow', cache: 'no-store',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ action: 'getDbInfo', playerId: session.playerId,
                token: session.token, brand: brandFolder, mode: mode || 'info', timestamp: Date.now() }),
            signal: controller.signal
        });
    } catch (e) {
        clearTimeout(timer);
        _reportNet(false);
        if (e.name === 'AbortError') {
            throw new Error('Connection slow hai — ' + (timeoutMs / 1000) + 's mein response nahi mila');
        }
        throw new Error('Network error: ' + (e.message || e));
    }
    clearTimeout(timer);

    if (!resp.ok) { _reportNet(false); throw new Error('Server response: ' + resp.status); }
    const data = await resp.json();
    // Server tak request pahunchi aur response mil gaya — matlab internet/GAS
    // reachable hai, chahe data.success false ho (e.g. session expired). Ye
    // connectivity issue nahi hai, isliye "online" report karte hain.
    _reportNet(true);
    if (!data.success) {
        // Session invalid ho to ek dafa fresh stored session se retry —
        // boot par purana token parha gaya ho aur IndexedDB se naya token
        // baad mein aaya ho to manual logout/login ki zaroorat nahi.
        var _msg = String(data.message || '');
        if (!_retriedFresh && /session|token|login/i.test(_msg) &&
            typeof gsGetSession === 'function') {
            var _fresh = null;
            try { _fresh = gsGetSession(); } catch (e) {}
            if (_fresh && _fresh.playerId && _fresh.token &&
                _fresh.token !== session.token) {
                return gasCall(_fresh, brandFolder, mode, true);
            }
            // Token wahi hai — AppDB ready ka wait karke ek retry
            if (typeof AppDB !== 'undefined' && AppDB.ready) {
                await new Promise(function (res) { AppDB.ready(res); });
                try { _fresh = gsGetSession(); } catch (e) {}
                if (_fresh && _fresh.playerId && _fresh.token &&
                    _fresh.token !== session.token) {
                    return gasCall(_fresh, brandFolder, mode, true);
                }
            }
        }
        throw new Error(data.message || 'Server error');
    }
    // Marquee event info GAS se (Config sheet private hai, direct fetch nahi)
    if (data.event !== undefined || data.dbUpdateDate !== undefined) {
        window.__dbEventInfo = {
            event: data.event || '',
            dbUpdateDate: data.dbUpdateDate || '',
            brand: brandFolder || ''
        };
        if (typeof window.setMarqueeFromDbInfo === 'function') {
            window.setMarqueeFromDbInfo(window.__dbEventInfo);
        } else {
            // scanner.js load na ho to bhi marquee Loading par na atke
            var _mn = String(window.__dbEventInfo.event || '').trim();
            var _md = (typeof window.formatDbDate === 'function') ? window.formatDbDate(window.__dbEventInfo.dbUpdateDate) : String(window.__dbEventInfo.dbUpdateDate || '').trim();
            if (_mn || _md) {
                var _mt = _mn + (_mn && _md ? '  \u2014  ' : '') + _md + ' \u2022 ';
                var _e1 = document.getElementById('eventBannerText');
                var _e2 = document.getElementById('eventBannerText2');
                if (_e1) _e1.textContent = _mt;
                if (_e2) _e2.textContent = _mt;
            }
        }
    }
    return data;
}

window.gasCall = gasCall;

// Alias for version check
async function gasGetDbInfo(session, brandFolder) {
    return gasCall(session, brandFolder, 'info');
}

/* ── Download ZIP via GAS proxy (base64) — 3 retry ──────── */
async function downloadViaGas(session, brandFolder, expectedSize) {
    let lastError;
    for (let attempt = 1; attempt <= DB_CFG.MAX_RETRY; attempt++) {
        try {
            if (attempt > 1) {
                ldMsg('Retry ' + attempt + '/' + DB_CFG.MAX_RETRY + '...');
                ldSub(''); ldPct(0);
                await new Promise(r => setTimeout(r, 2000));
            }

            ldMsg('Data download ho rahi hai...');
            ldSub(fmtSize(expectedSize) + ' - please wait...');
            ldPct(10);

            const data = await gasCall(session, brandFolder, 'download');

            ldPct(80);
            ldSub('Decoding...');

            if (!data.data) throw new Error('Data nahi mila');

            const b64    = data.data;
            const binary = atob(b64);
            const bytes  = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

            ldPct(100);
            ldSub(fmtSize(bytes.length) + ' received');

            if (expectedSize && bytes.length < expectedSize * 0.3) {
                throw new Error('Data incomplete: ' + fmtSize(bytes.length));
            }

            return bytes.buffer;

        } catch (e) {
            lastError = e;
            console.warn('[DB] Download attempt ' + attempt + ' fail:', e.message);
            ldSub('Fail: ' + e.message);
        }
    }
    throw new Error('3 retry ke baad bhi download fail: ' + lastError.message);
}

/* ── Full download + extract + save + mount ───────────── */
async function downloadAndInstall(info, session, brandFolder, cachedVer) {
    // Download
    ldMsg('Database download ho rahi hai...');
    ldSub('v' + cachedVer + ' → v' + info.version);
    ldPct(0);

    const zipBuffer = await downloadViaGas(session, brandFolder, info.size);

    // Extract
    ldMsg('ZIP extract ho rahi hai...'); ldSub(''); ldPct(-1);
    const dbBytes = await extractDbFromZip(zipBuffer);

    // Validate
    ldMsg('Database verify ho rahi hai...');
    validateDbBytes(dbBytes);  // throws if corrupt

    // Clear old cache
    ldMsg('Purana cache clear ho raha hai...');
    try { await idbDel(DB_CFG.KEY_BLOB); } catch (e) {}

    // Save new
    ldMsg('Naya database save ho raha hai...');
    await idbSet(DB_CFG.KEY_BLOB,   dbBytes);
    await idbSet(DB_CFG.KEY_VER,    info.version);
    await idbSet(DB_CFG.KEY_BRAND,  brandFolder);
    await idbSet(DB_CFG.KEY_LOADED, Date.now());
    await idbSet(DB_CFG.KEY_SIZE,   dbBytes.length);
    AppDB.set('dmDbVer_' + brandFolder, info.version);

    // Update state
    window.DB_STATE.activeVersion = info.version;
    window.DB_STATE.activeBrand   = brandFolder;
    window.DB_STATE.activeSize    = dbBytes.length;
    window.DB_STATE.activeLoaded  = Date.now();

    // Mount
    ldMsg('Database mount ho rahi hai...');
    await mountSqlDb(dbBytes);
    console.log('✅ DB v' + info.version + ' (' + brandFolder + ') ready — ' + fmtSize(dbBytes.length));
}

/* ══════════════════════════════════════════════════════
   BACKGROUND POLLING — app khuli hi rahe tab bhi
   naya version check karta hai. Agar naya version mile to
   forced update banner dikha deta hai (auto-download nahi
   karta).
   NOTE: Pehle 8 sec tha — har active user har 8 sec mein
   GAS ko call kar raha tha, jo bohot users hone par GAS
   ki concurrent-execution limit (~30 simultaneous, free
   tier) exceed kar deta tha aur users ko timeout milta
   tha ("Connection slow hai"). Version check itni
   frequent hone ki zarurat nahi — 90 sec kar diya, load
   ~11x kam ho gaya, timeouts bhi kam honge.
══════════════════════════════════════════════════════ */
const DB_POLL_INTERVAL_MS = 90000; // 90 sec
let _dbPollTimer = null;

function startDbVersionPolling(session, brandFolder) {
    // Pehle se chal raha hai to dobara start na karo
    if (_dbPollTimer) return;

    _dbPollTimer = setInterval(async function () {
        try {
            // Skip agar: download/install already chal raha hai,
            // banner already dikh raha hai, ya internet nahi hai
            if (window._dbInitRunning) return;
            if (document.getElementById('dbUpdateBanner')) return;
            if (!navigator.onLine) return;

            const gasInfo   = await gasGetDbInfo(session, brandFolder);
            const latestVer = gasInfo.version;
            const activeVer = window.DB_STATE.activeVersion;

            if (activeVer === '?' || !latestVer) return;

            if (parseDbVer(latestVer) > parseDbVer(activeVer)) {
                console.log('[DB] Background poll: naya version mila v' + latestVer);
                showUpdateBanner(activeVer, latestVer, async function () {
                    const ld = document.getElementById('loading');
                    if (ld) { ld.style.display = 'flex'; ld.classList.remove('fade'); }
                    ldMsg('Update download ho rahi hai...');
                    ldSub(''); ldPct(0);
                    try {
                        await downloadAndInstall(gasInfo, session, brandFolder, activeVer);
                        settingsDbUpdate();
                        hideLoading();
                        if (typeof showToast === 'function') showToast('✅ DB v' + latestVer + ' update ho gayi!', 'success', 3000);
                    } catch (e) {
                        showBlockScreen('Update fail: ' + e.message);
                    }
                });
            }
        } catch (e) {
            // Background check chup chaap fail ho — user ko disturb mat karo
            console.warn('[DB] Background version poll fail:', e.message);
        }
    }, DB_POLL_INTERVAL_MS);
}

function stopDbVersionPolling() {
    if (_dbPollTimer) { clearInterval(_dbPollTimer); _dbPollTimer = null; }
}

/* ══════════════════════════════════════════════════════
   MAIN: initDatabase()
   Called from boot.js AFTER login (session must exist)
══════════════════════════════════════════════════════ */
async function initDatabase() {
    // Guard: agar already run ho raha hai to skip
    if (window._dbInitRunning) return;
    window._dbInitRunning = true;

    ldMsg('Database check ho rahi hai...');
    ldSub(''); ldPct(-1);

    // ── 1. Session + brand check ──
    if (typeof gsGetSession !== 'function') {
        // auth.js abhi load nahi hua — silently return
        window._dbInitRunning = false;
        return;
    }
    const session = gsGetSession();
    if (!session || !session.playerId) {
        // Not logged in yet — boot.js/auth.js handles this.
        // Guard reset zaroori hai, warna AppDB-ready/login ke baad
        // initDatabase dobara kabhi nahi chalegi aur start par
        // database version check missing rahega.
        window._dbInitRunning = false;
        return;
    }

    const brandFolder = getBrandFolder(session.brand);
    if (!brandFolder) {
        showBlockScreen('Brand identify nahi hua (' + (session.brand || 'empty') + ')');
        window._dbInitRunning = false; return;
    }

    ldSub('Database load ho rahi hai...');

    const cachedVer   = AppDB.get('dmDbVer_' + brandFolder, '0');
    const cachedBrand = await idbGet(DB_CFG.KEY_BRAND);

    // ── 2. Brand switch? → clear old cache ──
    if (cachedBrand && cachedBrand !== brandFolder) {
        ldMsg('Brand change detect hua — purana cache clear...');
        try { await idbDel(DB_CFG.KEY_BLOB); } catch (e) {}
        try { await idbDel(DB_CFG.KEY_VER);  } catch (e) {}
    }

    /* ══════════════════════════════════════════════════
       CACHE-FIRST — agar valid cached DB pehle se maujood
       hai, USE KARO TURANT, GAS ka wait mat karo. Pehle app
       hamesha GAS check se pehle block hoti thi — GAS
       slow/down hone par users apni already-downloaded DB
       tak use nahi kar pate thay. Ab: cache turant mount,
       version-check background mein (bilkul us 90-sec poll
       jaisa jo already exist karta hai) — GAS slow ho to
       bhi app turant khulti hai, sirf update-banner thora
       der se aayega.
       ══════════════════════════════════════════════════ */
    let cachedBlob = null;
    if (cachedVer !== '0') {
        try { cachedBlob = await idbGet(DB_CFG.KEY_BLOB); } catch (e) {}
    }

    if (cachedBlob && cachedBlob.length > 100) {
        try {
            const size   = await idbGet(DB_CFG.KEY_SIZE)   || cachedBlob.length;
            const loaded = await idbGet(DB_CFG.KEY_LOADED) || null;

            ldMsg('Database load ho rahi hai...');
            ldSub('v' + cachedVer + ' · ' + fmtSize(size));
            await mountSqlDb(cachedBlob);

            window.DB_STATE.activeVersion = cachedVer;
            window.DB_STATE.activeBrand   = brandFolder;
            window.DB_STATE.activeSize    = size;
            window.DB_STATE.activeLoaded  = loaded;

            settingsDbUpdate();
            hideLoading();
            requestAdAfterDbLoad();
            console.log('✅ DB v' + cachedVer + ' loaded from cache (instant, GAS ka wait nahi kiya)');
            window._dbInitRunning = false;

            // Background mein version check — GAS slow/fail ho to bhi
            // user disturb nahi hota, wo apni cached DB use kar raha hai
            checkForUpdateInBackground(session, brandFolder, cachedVer);
            startDbVersionPolling(session, brandFolder);
            return;
        } catch (e) {
            console.warn('[DB] Cache load fail, network se try karenge:', e.message);
            // cache corrupt nikla — neeche wale network-required path par jao
        }
    }

    /* ══════════════════════════════════════════════════
       Cache nahi hai (pehli install / brand switch / cache
       corrupt) — yahan network ke bina koi chara nahi.
       ══════════════════════════════════════════════════ */
    const isOnline = navigator.onLine;
    if (!isOnline) {
        showBlockScreen('Koi DB cache nahi aur internet bhi nahi');
        window._dbInitRunning = false;
        return;
    }

    let gasInfo = null;
    ldMsg('Update check ho raha hai...');
    try {
        gasInfo = await gasGetDbInfo(session, brandFolder);
    } catch (e) {
        console.warn('[DB] GAS check fail:', e.message);
        const msg = e.message || '';

        // Session invalid → silently logout aur login page dikhao
        if (msg.includes('Session invalid') || msg.includes('session') || msg.includes('login karein') || msg.includes('Unauthorized')) {
            console.warn('[DB] Session expired — clearing session, showing login');
            if (typeof gsClearSession === 'function') gsClearSession();
            window._dbInitRunning = false;
            const ldEl = document.getElementById('loading');
            if (ldEl) ldEl.style.display = 'none';
            if (typeof showLoginOverlay === 'function') {
                showLoginOverlay();
            } else {
                const loginEl = document.getElementById('loginOverlay');
                if (loginEl) loginEl.classList.add('show');
            }
            return;
        }

        showBlockScreen('Server se connect nahi ho raha aur koi cache bhi nahi (' + msg + ')');
        window._dbInitRunning = false;
        return;
    }

    const latestVer       = gasInfo.version;
    const isFirstInstall  = cachedVer === '0';

    ldMsg(isFirstInstall ? 'Pehli baar DB download ho rahi hai...' : 'Update download ho rahi hai...');
    ldSub('v' + latestVer);
    ldPct(0);
    try {
        await downloadAndInstall(gasInfo, session, brandFolder, cachedVer);
        settingsDbUpdate();
        hideLoading();
        requestAdAfterDbLoad();
        if (typeof showToast === 'function') {
            showToast(isFirstInstall ? ('Database ready! v' + latestVer) : ('✅ DB v' + latestVer + ' update ho gayi!'), 'success', 3000);
        }
        startDbVersionPolling(session, brandFolder);
    } catch (e) {
        showBlockScreen('Download fail: ' + e.message);
    }
    window._dbInitRunning = false;
}

/* ── DB load complete hone ke baad banner ad request — pehle ye
   sirf Capacitor 'capacitorPluginsReady' event par depend karta
   tha (DB state se bilkul independent). Ab DB load hone ke baad
   bhi explicitly try karte hain, taake dono raaste se reliably
   ad request jaye.

   ⚠️ RACE CONDITION FIX: DB ab bohot fast load hoti hai (cache-
   first) — itni fast ke Capacitor ka apna plugin-detection
   (index.html ka tryInitPlugins loop, jo window.Capacitor ke
   liye har 100ms poll karta hai) abhi tak complete nahi hua
   hota. Agar hum turant showAdBanner() call karein us waqt,
   window.CapAdMob abhi tak set hi nahi hota — showAdBanner()
   andar hi andar silently return kar deta hai (koi error nahi,
   bas warning log), aur banner kabhi nahi dikhti. Isliye: agar
   Capacitor abhi ready nahi, to 'capacitorPluginsReady' event
   ka wait karo, phir call karo — bajaye turant ek dafa try karke
   chup chaap chore dene ke. ── */
function requestAdAfterDbLoad() {
    if (typeof window.showAdBanner !== 'function') {
        if (typeof showToast === 'function') showToast('🔧 Banner: showAdBanner function hi nahi mili (boot.js load order)', 'warn', 4000);
        return;
    }
    if (window._dbAdRequested) return; // ek hi run mein dobara na ho
    window._dbAdRequested = true;

    if (window.__capacitorReady) {
        if (typeof showToast === 'function') showToast('🔧 Banner: DB load hone ke baad turant try (Capacitor already ready)', 'info', 2500);
        window.showAdBanner();
    } else {
        if (typeof showToast === 'function') showToast('🔧 Banner: Capacitor abhi ready nahi, event ka wait...', 'info', 2500);
        window.addEventListener('capacitorPluginsReady', function onDbReadyForAd() {
            window.removeEventListener('capacitorPluginsReady', onDbReadyForAd);
            if (typeof showToast === 'function') showToast('🔧 Banner: Capacitor ready ho gaya, ab try karta hoon', 'info', 2500);
            window.showAdBanner();
        });
    }
}

/* ── Cache se load hone ke baad ek dafa turant background version
   check — user ko block nahi karti. Naya version mile to update
   banner deti hai; GAS slow/down ho to chup chaap fail (user
   already apni cached DB use kar raha hai, koi masla nahi). ── */
let _dbBgCheckRunning = false;
async function checkForUpdateInBackground(session, brandFolder, cachedVer) {
    if (_dbBgCheckRunning || window._dbInitRunning) return;
    if (document.getElementById('dbUpdateBanner')) return;
    _dbBgCheckRunning = true;
    try {
        const gasInfo   = await gasGetDbInfo(session, brandFolder);
        const latestVer = gasInfo.version;
        const isSame    = cachedVer === latestVer || parseDbVer(cachedVer) >= parseDbVer(latestVer);
        if (isSame) return;

        showUpdateBanner(cachedVer, latestVer, async function () {
            const ld = document.getElementById('loading');
            if (ld) { ld.style.display = 'flex'; ld.classList.remove('fade'); }
            ldMsg('Update download ho rahi hai...');
            ldSub(''); ldPct(0);
            try {
                await downloadAndInstall(gasInfo, session, brandFolder, cachedVer);
                settingsDbUpdate();
                hideLoading();
                requestAdAfterDbLoad();
                if (typeof showToast === 'function') showToast('✅ DB v' + latestVer + ' update ho gayi!', 'success', 3000);
            } catch (e) {
                showBlockScreen('Update fail: ' + e.message);
            }
        });
    } catch (e) {
        // Chup chaap fail — user already apni cached DB use kar raha hai
        console.warn('[DB] Background initial version check fail:', e.message);
    } finally {
        _dbBgCheckRunning = false;
    }
}

// App background se wapas aaye to bhi sheet version check karo —
// Android WebView resume par page reload nahi karta, is liye
// sirf boot check par bharosa karne se update miss ho sakta hai.
function _dbCheckOnResume() {
    try {
        if (document.hidden || !navigator.onLine) return;
        if (typeof gsGetSession !== 'function') return;
        var sess = gsGetSession();
        var brand = window.DB_STATE && window.DB_STATE.activeBrand;
        var ver = window.DB_STATE && window.DB_STATE.activeVersion;
        if (!sess || !sess.playerId || !brand || brand === '?' || !ver || ver === '?') return;
        checkForUpdateInBackground(sess, brand, ver);
    } catch (e) {}
}
document.addEventListener('visibilitychange', _dbCheckOnResume);
window.addEventListener('pageshow', _dbCheckOnResume);

/* ── Query helper (used by lookup.js, search.js etc.) ── */
function queryDB(sql, params) {
    params = params || [];
    if (!_db) return [];
    try {
        const stmt = _db.prepare(sql);
        stmt.bind(params);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.free();
        return rows;
    } catch (e) {
        console.error('[DB] query error:', e);
        return [];
    }
}

function getDbVersion() { return window.DB_STATE.activeVersion; }

/* ── Settings UI update ───────────────────────────────── */
function settingsDbUpdate() {
    const s = window.DB_STATE;
    const badge  = document.getElementById('dbVerBadge');
    const desc   = document.getElementById('dbInfoDesc');
    const footer = document.getElementById('dbVerFooter');
    const sizeTag= document.getElementById('dbSizeTag');

    if (badge)   badge.textContent  = 'v' + s.activeVersion;
    if (footer)  footer.textContent = 'v' + s.activeVersion;
    if (desc)    desc.textContent   = s.activeBrand + ' · ' + fmtSize(s.activeSize) + ' · ' + fmtDate(s.activeLoaded);
    if (sizeTag) sizeTag.textContent = fmtSize(s.activeSize);
}