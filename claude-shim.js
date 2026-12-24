/* Biblioteka 🎮 Lulka & Miszki – warstwa zgodności dla samodzielnej apki (poza Claude).
   Daje stronie to samo `window.claude.use(nazwa)`, co artefakt w Claude (kontrakt 0.2.88), tylko że:
   - "db"          → baza w IndexedDB tego urządzenia (kolekcja/dokument, set/update/delete/get/onSnapshot, własne zapisy widać od razu);
                     gdy IndexedDB nie działa, use("db") daje null i strona przechodzi na swój tryb „tylko to urządzenie” (localStorage),
   - "sample"      → Claude przez API Anthropic z kluczem wpisanym w ustawieniach (strumień, narzędzia, json, limity, kody błędów jak w artefakcie),
   - "downloads"   → zwykłe pobranie pliku przez <a download>,
   - "permissions" → state("sample") = "granted", gdy klucz jest i Brat może pytać sam; "prompt", gdy klucz jest bez automatu; inaczej "denied".
   Do tego: rejestracja service workera (praca offline), pasek „Jest nowa wersja apki” i panel „Ustawienia apki” w zakładce Moje.
   Plik ładuje się przed skryptem apki i nic nie robi, gdy `window.claude` już istnieje (apka otwarta w Claude). */
(function () {
  "use strict";
  if (window.claude && typeof window.claude.use === "function") return;
  var APP_VER = (document.documentElement.getAttribute("data-app-ver") || "").trim();
  var SET_KEY = "cdg-sa-settings";
  var DEF = {
    key: "", auto: true,
    models: { quick: "claude-haiku-5-5", default: "claude-sonnet-5-5", complex: "claude-opus-5-5" },
    effort: { quick: "low", default: "medium", complex: "high" }
  };
  var MODELS = [
    ["claude-haiku-5-5", "Haiku 5.5 (najszybszy, najtańszy)"],
    ["claude-sonnet-5-5", "Sonnet 5.5 (zalecany do rozmów)"],
    ["claude-opus-5-5", "Opus 5.5 (najmądrzejszy, droższy)"]
  ];
  function isObj(x) { return !!x && typeof x === "object" && !Array.isArray(x); }
  function clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
  function loadSet() {
    var s = null; try { s = JSON.parse(localStorage.getItem(SET_KEY) || "null"); } catch (e) { s = null; }
    var o = clone(DEF);
    if (isObj(s)) {
      if (typeof s.key === "string") o.key = s.key.trim();
      if (typeof s.auto === "boolean") o.auto = s.auto;
      ["quick", "default", "complex"].forEach(function (t) { if (isObj(s.models) && typeof s.models[t] === "string" && s.models[t]) o.models[t] = s.models[t]; });
    }
    return o;
  }
  function saveSet(o) { try { localStorage.setItem(SET_KEY, JSON.stringify(o)); } catch (e) {} }
  var SET = loadSet();
  function hasKey() { return !!SET.key; }

  /* Teksty, które szablon podmienia, gdy działa poza Claude (window.__cdgSA.txt[klucz]). */
  window.__cdgSA = {
    standalone: true, ver: APP_VER,
    txt: {
      sync: "Zapis: w tej apce, na tym urządzeniu",
      noChat: "Czat potrzebuje klucza API Anthropic. Wpisz go w Moje → Ustawienia apki.",
      noAsk: "Pytania potrzebują klucza API Anthropic. Wpisz go w Moje → Ustawienia apki.",
      noOpis: "Opisy pisze Claude przez klucz API. Wpisz klucz w Moje → Ustawienia apki.",
      opisHint: "Opis napisze Claude przez Twój klucz API (koszt kilku groszy).",
      noAuto: "Automatyczne dane potrzebują klucza API Anthropic (Moje → Ustawienia apki).",
      noBrat: "Klucz API nie zadziałał (odrzucony albo brak środków na koncie), więc typy dobieram automatycznie. Sprawdź klucz w Moje → Ustawienia apki.",
      noDl: "Pobieranie pliku nie zadziałało w tej przeglądarce. Spróbuj w Chrome albo Safari.",
      noOpisErr: "Klucz API nie zadziałał, więc nie napiszę opisu. Sprawdź go w Moje → Ustawienia apki.",
      noAutoErr: "Klucz API nie zadziałał, więc nie uzupełnię danych. Sprawdź go w Moje → Ustawienia apki.",
      gtip: "Nowe przewodniki przychodzą z nowymi wersjami apki (Moje → Ustawienia apki → „Sprawdź aktualizację”). Zamówić je możesz w rozmowie z Claude, tam gdzie powstaje ta apka.",
      uwOk: "Zapisane w tej apce. Do poprawki trafi, gdy wczytasz kopię zapasową w apce otwartej w Claude.",
      noKnowTail: "Uzupełnij gatunek i czas gry ręcznie w karcie gry.",
      leaveNote: "W tej apce lista PS Plus nie odświeża się sama – terminy sprawdzisz w PS Store.",
      leaveEmpty: "Lista gier znikających z PS Plus nie jest tu odświeżana."
    },
    chatErr: {
      not_granted: "Klucz API nie działa (odrzucony przez Anthropic). Sprawdź go w Moje → Ustawienia apki.",
      sampling_disabled: "Konto API nie ma środków albo nie ma dostępu do tego modelu. Sprawdź konsolę Anthropic i model w Moje → Ustawienia apki.",
      session_expired: "Klucz API wygasł. Wpisz nowy w Moje → Ustawienia apki.",
      rate_limited: "Za dużo pytań naraz albo wyczerpany limit API. Spróbuj za chwilę.",
      invalid_request: "Anthropic odrzucił zapytanie (limit wydatków, brak środków albo model niedostępny). Sprawdź konsolę Anthropic."
    }
  };

  /* ================= DB: IndexedDB, jeden magazyn dokumentów ================= */
  var SEG_RE = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
  function checkPath(p, even) {
    if (typeof p !== "string" || !p) throw new TypeError("db: pusta ścieżka");
    var segs = p.split("/");
    if (segs.length > 16 || p.length > 1000) throw new TypeError("db: za długa ścieżka");
    segs.forEach(function (s) { if (!SEG_RE.test(s) || s === "." || s === "..") throw new TypeError("db: zły segment ścieżki: " + s); });
    if ((segs.length % 2 === 0) !== even) throw new TypeError("db: ścieżka " + p + " ma " + segs.length + " segmentów, " + (even ? "dokument potrzebuje parzystej" : "kolekcja nieparzystej") + " liczby");
    return segs;
  }
  function err(code, msg) { return { code: code, message: msg || code }; }
  function freeze(o) { if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach(function (k) { freeze(o[k]); }); } return o; }
  function deepMerge(a, b) { var r = isObj(a) ? clone(a) : {}; Object.keys(b || {}).forEach(function (k) { r[k] = isObj(b[k]) && isObj(r[k]) ? deepMerge(r[k], b[k]) : clone(b[k]); }); return r; }

  var DB_NAME = "cdg-app", STORE = "docs", idb = null, idbErr = null;
  var mem = {};        /* kopia w pamięci: kolekcja → id → dane */
  var vers = {}, vseq = 0, snapCache = {};  /* numer wersji dokumentu i gotowa, zamrożona migawka (jedna na dokument, przebudowywana po zapisie) */
  var loaded = false, loadWait = [];
  function attach(d) { d.onversionchange = d.onclose = function () { try { d.close(); } catch (e) {} if (idb === d) idb = null; }; }
  function openIdb() {
    return new Promise(function (res) {
      if (!window.indexedDB) { idbErr = "brak IndexedDB w tej przeglądarce"; return res(null); }
      var rq, settled = false;
      function done(d, e) { if (settled) return; settled = true; if (e) idbErr = e; if (d) attach(d); res(d); }
      try { rq = indexedDB.open(DB_NAME, 1); } catch (e) { return done(null, String(e && e.message || e)); }
      rq.onupgradeneeded = function () { var d = rq.result; if (!d.objectStoreNames.contains(STORE)) { var s = d.createObjectStore(STORE, { keyPath: "k" }); s.createIndex("c", "c", { unique: false }); } };
      rq.onsuccess = function () { done(rq.result, null); };
      rq.onerror = function () { done(null, String(rq.error && rq.error.message || rq.error || "nie udało się otworzyć bazy")); };
      rq.onblocked = function () { setTimeout(function () { done(null, "baza zablokowana przez inną kartę"); }, 5000); };
    });
  }
  function bump(c, id) { vers[c + "/" + id] = ++vseq; }
  function loadAll() {
    return openIdb().then(function (d) {
      idb = d;
      if (!d) return;
      return new Promise(function (res) {
        var tx, rq;
        try { tx = d.transaction(STORE, "readonly"); rq = tx.objectStore(STORE).openCursor(); } catch (e) { idbErr = String(e && e.message || e); return res(); }
        rq.onsuccess = function () {
          var cur = rq.result;
          if (!cur) return res();
          var v = cur.value; if (v && v.c && v.id && isObj(v.d)) { (mem[v.c] = mem[v.c] || {})[v.id] = v.d; bump(v.c, v.id); }
          cur.continue();
        };
        rq.onerror = function () { res(); };
        tx.onabort = function () { res(); };
      });
    }).catch(function (e) { idbErr = String(e && e.message || e); }).then(function () {
      loaded = true; var w = loadWait; loadWait = []; w.forEach(function (f) { f(); });
    });
  }
  function whenLoaded(f) { if (loaded) f(); else loadWait.push(f); }
  var loadP = loadAll();
  var persistAsked = false;
  function askPersist() {
    /* Prośba o trwałe miejsce (przeglądarka nie skasuje danych przy porządkach), raz, dopiero przy pierwszym zapisie użytkownika. */
    if (persistAsked || !navigator.storage || typeof navigator.storage.persist !== "function") return;
    persistAsked = true;
    navigator.storage.persist().then(function (ok) { persisted = ok; renderPanel(); }).catch(function () {});
  }
  function put(c, id, data) {
    return new Promise(function (res, rej) {
      function go(d) {
        var tx;
        try { tx = d.transaction(STORE, "readwrite"); } catch (e) { return rej(err("unavailable", String(e && e.message || e))); }
        var st = tx.objectStore(STORE), done = false;
        function fail(ev) {
          if (done) return; done = true;
          var e = tx.error || (ev && ev.target && ev.target.error);
          rej(err(e && e.name === "QuotaExceededError" ? "quota_exceeded" : "unavailable", String(e && e.message || e || "błąd zapisu")));
        }
        try { if (data === null) st.delete(c + "/" + id); else st.put({ k: c + "/" + id, c: c, id: id, d: data, at: Date.now() }); } catch (e) { return rej(err("unavailable", String(e && e.message || e))); }
        tx.oncomplete = function () { if (!done) { done = true; res(); } };
        tx.onabort = fail;
        tx.onerror = function (ev) { var e = ev && ev.target && ev.target.error; if (e && e.name === "QuotaExceededError") fail(ev); };
      }
      if (idb) return go(idb);
      /* Połączenie zamknięte (np. po uśpieniu apki na iPhonie): otwieram je jeszcze raz. */
      openIdb().then(function (d) { if (!d) return rej(err("unavailable", idbErr || "baza niedostępna")); idb = d; go(d); });
    });
  }
  /* Subskrypcje i powiadomienia (także między kartami tej samej przeglądarki). */
  var subs = [], bc = null;
  try { bc = window.BroadcastChannel ? new BroadcastChannel("cdg-app-db") : null; } catch (e) { bc = null; }
  if (bc) bc.onmessage = function (ev) {
    var m = ev && ev.data; if (!m || m.t !== "w" || typeof m.c !== "string" || typeof m.id !== "string") return;
    if (m.data === null) { if (mem[m.c]) delete mem[m.c][m.id]; } else if (isObj(m.data)) (mem[m.c] = mem[m.c] || {})[m.id] = m.data; else return;
    bump(m.c, m.id); notify(m.c, m.id);
  };
  var pending = {};  /* klucz → liczba niepotwierdzonych zapisów tej strony */
  function pendIn(c) { return Object.keys(pending).some(function (k) { return pending[k] > 0 && k.indexOf(c + "/") === 0; }); }
  function notify(c, id) { subs.slice().forEach(function (s) { if (!s.dead && s.c === c && (!s.id || !id || s.id === id)) { try { s.fire(); } catch (e) { try { console.error(e); } catch (x) {} } } }); }
  var seq = 0;
  function docSnap(c, id) {
    var key = c + "/" + id, v = vers[key] || 0, hit = snapCache[key];
    if (hit && hit.v === v) return hit.s;
    var d = mem[c] && mem[c][id], frozen = d === undefined ? undefined : freeze(clone(d));
    var s = { id: id, exists: d !== undefined, data: function () { return frozen; } };
    Object.defineProperty(s, "metadata", { enumerable: true, get: function () { return { fromCache: false, hasPendingWrites: (pending[key] || 0) > 0 }; } });
    snapCache[key] = { v: v, s: s };
    return s;
  }
  function write(c, id, mode, data) {
    var key = c + "/" + id;
    return new Promise(function (res, rej) {
      whenLoaded(function () {
        var cur = mem[c] && mem[c][id];
        if (mode === "update" && cur === undefined) return rej(err("invalid_argument", "update: document does not exist"));
        if (mode !== "delete" && !isObj(data)) return rej(err("invalid_argument", "document body must be an object"));
        var next = mode === "delete" ? null : mode === "update" ? deepMerge(cur, data) : clone(data);
        if (next !== null) { var s = JSON.stringify(next); if (s.length > 262144) return rej(err("invalid_argument", "document over 256 KiB")); }
        var prev = cur;
        pending[key] = (pending[key] || 0) + 1;
        if (next === null) { if (mem[c]) delete mem[c][id]; } else (mem[c] = mem[c] || {})[id] = next;
        bump(c, id); notify(c, id);
        put(c, id, next).then(function () {
          pending[key]--; if (!pending[key]) delete pending[key];
          if (bc) { try { bc.postMessage({ t: "w", c: c, id: id, data: next }); } catch (e) {} }
          askPersist();
          notify(c, id); res();
        }, function (e) {
          /* Zapis się nie udał: wracam do poprzedniej treści, żeby strona nie widziała niezapisanych danych jako potwierdzonych. */
          pending[key]--; if (!pending[key]) delete pending[key];
          if (prev === undefined) { if (mem[c]) delete mem[c][id]; } else (mem[c] = mem[c] || {})[id] = prev;
          bump(c, id); notify(c, id); rej(e);
        });
      });
    });
  }
  var leases = {};
  function docRef(c, id) {
    return {
      id: id, path: c + "/" + id,
      get: function () { return new Promise(function (r) { whenLoaded(function () { r(docSnap(c, id)); }); }); },
      set: function (d) { return write(c, id, "set", d); },
      update: function (d) { return write(c, id, "update", d); },
      delete: function () { return write(c, id, "delete", null); },
      acquire: function (o) {  /* prosta dzierżawa w pamięci: jedno urządzenie, więc wolna, chyba że ktoś ją trzyma */
        var k = c + "/" + id, now = Date.now(), ttl = Math.min(600000, Math.max(1000, (o && o.ttlMs) || 30000));
        leases[k] = leases[k] || { holder: "", exp: 0 };
        if (leases[k].exp > now && leases[k].holder !== (o && o.holder)) return Promise.resolve({ acquired: false, expiresAt: new Date(leases[k].exp).toISOString() });
        leases[k] = { holder: String(o && o.holder || ""), exp: now + ttl };
        var p = o && isObj(o.data) ? write(c, id, mem[c] && mem[c][id] ? "update" : "set", o.data) : Promise.resolve();
        return p.then(function () { return { acquired: true, version: ++seq, expiresAt: new Date(now + ttl).toISOString(), holder: leases[k].holder }; });
      },
      onSnapshot: function (next, error) {
        var s = { c: c, id: id, dead: false, fire: function () { next(docSnap(c, id)); } };
        subs.push(s); whenLoaded(function () { setTimeout(function () { if (!s.dead) s.fire(); }, 0); });
        return function () { s.dead = true; var i = subs.indexOf(s); if (i !== -1) subs.splice(i, 1); };
      },
      collection: function (p) { var segs = checkPath(p, false); return collRef(c + "/" + id + "/" + segs.join("/")); }
    };
  }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function matches(d, f) {
    var v = d[f.field], w = f.value;
    switch (f.op) {
      case "==": return v === w; case "!=": return v !== w; case "<": return v < w; case "<=": return v <= w; case ">": return v > w; case ">=": return v >= w;
      case "in": return Array.isArray(w) && w.indexOf(v) !== -1; case "not-in": return Array.isArray(w) && w.indexOf(v) === -1;
      case "array-contains": return Array.isArray(v) && v.indexOf(w) !== -1;
      default: return false;
    }
  }
  function query(c, filters, order, lim) {
    function run() {
      var m = mem[c] || {}, ids = Object.keys(m).sort();
      var docs = ids.filter(function (id) { return filters.every(function (f) { return matches(m[id], f); }); });
      if (order) docs.sort(function (a, b) { var x = m[a][order.field], y = m[b][order.field]; if (x === undefined && y === undefined) return cmp(a, b); if (x === undefined) return 1; if (y === undefined) return -1; return (order.dir === "desc" ? -1 : 1) * cmp(x, y) || cmp(a, b); });
      if (lim) docs = docs.slice(0, lim);
      return docs.map(function (id) { return docSnap(c, id); });
    }
    function qsnap(docs, ch) { return { docs: docs, size: docs.length, empty: !docs.length, docChanges: function () { return ch; }, metadata: { fromCache: false, hasPendingWrites: pendIn(c) } }; }
    var q = {
      where: function (f, op, v) { if (filters.length >= 10) throw new TypeError("db: za dużo filtrów"); return query(c, filters.concat([{ field: f, op: op, value: v }]), order, lim); },
      orderBy: function (f, dir) { return query(c, filters, { field: f, dir: dir || "asc" }, lim); },
      limit: function (n) { return query(c, filters, order, Math.max(1, Math.min(1000, n | 0))); },
      get: function () { return new Promise(function (r) { whenLoaded(function () { var docs = run(); r(qsnap(docs, docs.map(function (d, i) { return { type: "added", doc: d, oldIndex: -1, newIndex: i }; }))); }); }); },
      onSnapshot: function (next, error) {
        var prev = null, prevIdx = null;
        var s = { c: c, id: "", dead: false, fire: function () {
          var docs = run(), ch = [], idx = {};
          docs.forEach(function (d, i) { idx[d.id] = i; });
          if (prev) {
            /* Migawka dokumentu to ten sam obiekt, dopóki dokument się nie zmienił, więc wystarczy porównać tożsamość. */
            prev.forEach(function (d, i) { if (idx[d.id] === undefined) ch.push({ type: "removed", doc: d, oldIndex: i, newIndex: -1 }); });
            docs.forEach(function (d, i) { var pi = prevIdx[d.id]; if (pi === undefined) ch.push({ type: "added", doc: d, oldIndex: -1, newIndex: i }); else if (prev[pi] !== d || pi !== i) ch.push({ type: "modified", doc: d, oldIndex: pi, newIndex: i }); });
          } else docs.forEach(function (d, i) { ch.push({ type: "added", doc: d, oldIndex: -1, newIndex: i }); });
          prev = docs; prevIdx = idx;
          next(qsnap(docs, ch));
        } };
        if (subs.filter(function (x) { return !x.dead; }).length >= 64) { setTimeout(function () { if (error) error(err("resource_exhausted", "za dużo subskrypcji")); }, 0); return function () {}; }
        subs.push(s); whenLoaded(function () { setTimeout(function () { if (!s.dead) s.fire(); }, 0); });
        return function () { s.dead = true; var i = subs.indexOf(s); if (i !== -1) subs.splice(i, 1); };
      }
    };
    return q;
  }
  function collRef(c) {
    var q = query(c, [], null, 0);
    q.path = c;
    q.doc = function (id) { if (id === undefined) id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); checkPath(c + "/" + id, true); return docRef(c, String(id)); };
    q.add = function (d) { var r = q.doc(); return r.set(d).then(function () { return r; }); };
    return q;
  }
  var DB = Object.freeze({
    doc: function (p) { var segs = checkPath(p, true); return docRef(segs.slice(0, -1).join("/"), segs[segs.length - 1]); },
    collection: function (p) { checkPath(p, false); return collRef(p); }
  });
  /* Narzędzia dla kopii/diagnostyki (nie są częścią kontraktu). */
  window.__cdgDb = { dump: function () { return clone(mem); }, ready: function () { return loadP; }, error: function () { return idbErr; }, pending: function () { return clone(pending); } };

  /* ================= SAMPLE: Claude przez API Anthropic ================= */
  var API = "https://api.anthropic.com/v1/messages", API_VER = "2026-10-21", FALLBACK_BETA = "server-side-fallback-2026-07-01";
  var MAX_ROUNDS = 6, TOOL_MS = 150000;
  var fallbackOk = true;  /* po jednym 400 na parametr fallbacks apka przestaje go wysyłać */
  function sErr(code, message, text) { var e = { code: code, message: message || code }; if (typeof text === "string" && text) e.text = text; return e; }
  function tierOf(o) { var t = o && o.modelTier; return t === "quick" || t === "complex" ? t : "default"; }
  function modelFor(o) {
    var t = tierOf(o);
    if (o && typeof o.model === "string" && /^claude-[a-z0-9-]+$/.test(o.model)) return o.model;
    return SET.models[t] || DEF.models[t];
  }
  function effortFor(o) { var t = tierOf(o); var e = o && o.effort; if (e === "low" || e === "medium" || e === "high") return e; return SET.effort[t] || DEF.effort[t]; }
  function maxTokensFor(o) { return tierOf(o) === "quick" ? 32000 : 64000; }  /* strumień, więc duży limit nic nie kosztuje, a myślenie modelu też się w nim mieści */
  function normInput(input) {
    if (typeof input === "string") { if (!input.trim()) throw sErr("invalid_request", "input: pusty prompt"); return [{ role: "user", content: input }]; }
    if (!Array.isArray(input) || !input.length) throw sErr("invalid_request", "input: string albo lista tur");
    var out = [];
    input.forEach(function (m) {
      if (!isObj(m) || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string" || !m.content) throw sErr("invalid_request", "input: zła tura");
      if (out.length && out[out.length - 1].role === m.role) out[out.length - 1].content += "\n\n" + m.content; else out.push({ role: m.role, content: m.content });
    });
    if (out[0].role !== "user" || out[out.length - 1].role !== "user") throw sErr("invalid_request", "input: musi zaczynać się i kończyć turą user");
    var bytes = 0; out.forEach(function (m) { bytes += new Blob([m.content]).size; });
    if (bytes > 262144) throw sErr("prompt_too_large", "input ponad 256 KiB");
    return out;
  }
  function checkOpts(o) {
    if (o === undefined || o === null) return {};
    if (!isObj(o)) throw sErr("invalid_request", "options: musi być zwykłym obiektem");
    if (o.signal !== undefined && !(o.signal instanceof AbortSignal)) throw sErr("invalid_request", "options.signal: podaj ctl.signal");
    if (o.onText !== undefined && typeof o.onText !== "function") throw sErr("invalid_request", "options.onText: funkcja");
    if (o.modelTier !== undefined && ["quick", "default", "complex"].indexOf(o.modelTier) === -1) throw sErr("invalid_request", "options.modelTier");
    if (o.tools !== undefined) {
      if (!Array.isArray(o.tools)) throw sErr("invalid_request", "options.tools: tablica");
      if (o.tools.length > 16) throw sErr("invalid_request", "options.tools: najwyżej 16");
      var names = {};
      o.tools.forEach(function (t, i) {
        if (!isObj(t) || typeof t.name !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(t.name) || typeof t.description !== "string" || !t.description || typeof t.execute !== "function") throw sErr("invalid_request", "options.tools[" + i + "]: name, description, execute");
        if (names[t.name]) throw sErr("invalid_request", "options.tools: powtórzona nazwa " + t.name); names[t.name] = 1;
        if (t.inputSchema !== undefined && (!isObj(t.inputSchema) || t.inputSchema.type !== "object")) throw sErr("invalid_request", "options.tools[" + i + "].inputSchema");
      });
      if (o.cache !== undefined && o.cache !== false) throw sErr("invalid_request", "options.cache z tools: tylko false");
    }
    if (o.cache !== undefined && o.cache !== true && o.cache !== false && !(isObj(o.cache) && (o.cache.gcTime === undefined || (typeof o.cache.gcTime === "number" && o.cache.gcTime > 0)))) throw sErr("invalid_request", "options.cache");
    if (o.images !== undefined) throw sErr("images_unavailable", "ta apka nie wysyła obrazów");
    return o;
  }
  /* Pamięć odpowiedzi (jak w artefakcie: 5 min, per prompt + model). */
  var memo = {};
  function memoKey(turns, o, verb) { return verb + "|" + modelFor(o) + "|" + effortFor(o) + "|" + JSON.stringify(turns); }
  function gcTime(o) { var c = o && o.cache; return isObj(c) && typeof c.gcTime === "number" ? Math.min(86400000, c.gcTime) : 300000; }

  function httpCode(status, body) {
    var t = body && body.error && body.error.type;
    if (status === 401 || status === 403) return "not_granted";
    if (status === 402) return "sampling_disabled";
    if (status === 404) return "sampling_disabled";  /* model niedostępny dla tego konta albo wycofany */
    if (status === 429) return "rate_limited";
    if (status === 413) return "prompt_too_large";
    if (status === 400) return t === "invalid_request_error" ? "invalid_request" : "upstream_error";
    return "upstream_error";
  }
  /* Jedno zapytanie do API ze strumieniem. Zwraca { content: [bloki], stop: stop_reason, truncated, model }. onDelta(tekst) dla text_delta. */
  async function callApi(body, signal, onDelta) {
    var headers = { "content-type": "application/json", "x-api-key": SET.key, "anthropic-version": API_VER, "anthropic-dangerous-direct-browser-access": "true" };
    var b = Object.assign({}, body, { stream: true });
    if (fallbackOk) { b.fallbacks = "default"; headers["anthropic-beta"] = FALLBACK_BETA; }
    var r;
    try { r = await fetch(API, { method: "POST", headers: headers, body: JSON.stringify(b), signal: signal }); }
    catch (e) { if (signal && signal.aborted) throw sErr("cancelled", "stop"); throw sErr("upstream_error", "brak połączenia z api.anthropic.com: " + (e && e.message || e)); }
    if (!r.ok) {
      var j = null, txt = ""; try { txt = await r.text(); j = JSON.parse(txt); } catch (e) {}
      var msg = (j && j.error && j.error.message) || txt || ("http " + r.status);
      if (r.status === 400 && fallbackOk && /fallback|anthropic-beta|beta/i.test(msg)) { fallbackOk = false; return callApi(body, signal, onDelta); }
      try { console.warn("cdg: API Anthropic", r.status, msg); } catch (e) {}
      throw sErr(httpCode(r.status, j), msg);
    }
    var reader = r.body.getReader(), dec = new TextDecoder(), buf = "", blocks = [], stop = null, model = "", ev = "";
    function handle(evName, data) {
      var d; try { d = JSON.parse(data); } catch (e) { return; }
      var type = d.type || evName;
      if (type === "message_start") { model = d.message && d.message.model || ""; return; }
      if (type === "content_block_start") { var cb = d.content_block || {}; blocks[d.index] = cb.type === "tool_use" ? { type: "tool_use", id: cb.id, name: cb.name, _json: "" } : cb.type === "thinking" ? { type: "thinking", thinking: cb.thinking || "", signature: "" } : cb.type === "redacted_thinking" ? { type: "redacted_thinking", data: cb.data || "" } : cb.type === "text" ? { type: "text", text: cb.text || "" } : Object.assign({}, cb); return; }
      if (type === "content_block_delta") {
        var bl = blocks[d.index], dl = d.delta || {}; if (!bl) return;
        if (dl.type === "text_delta" && bl.type === "text") { bl.text += dl.text || ""; if (dl.text) onDelta(dl.text); }
        else if (dl.type === "input_json_delta" && bl.type === "tool_use") bl._json += dl.partial_json || "";
        else if (dl.type === "thinking_delta" && bl.type === "thinking") bl.thinking += dl.thinking || "";
        else if (dl.type === "signature_delta" && bl.type === "thinking") bl.signature += dl.signature || "";
        return;
      }
      if (type === "content_block_stop") { var bs = blocks[d.index]; if (bs && bs.type === "tool_use") { try { bs.input = bs._json ? JSON.parse(bs._json) : {}; } catch (e) { bs.input = {}; bs._bad = true; } delete bs._json; } return; }
      if (type === "message_delta") { if (d.delta && d.delta.stop_reason) stop = d.delta.stop_reason; return; }
      if (type === "error") { var ee = d.error || {}; throw sErr(ee.type === "rate_limit_error" ? "rate_limited" : "upstream_error", ee.message || "błąd strumienia"); }
    }
    try {
      for (;;) {
        var chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        var lines = buf.split("\n"); buf = lines.pop();
        for (var i = 0; i < lines.length; i++) {
          var ln = lines[i].replace(/\r$/, "");
          if (!ln) { ev = ""; continue; }
          if (ln.indexOf("event:") === 0) { ev = ln.slice(6).trim(); continue; }
          if (ln.indexOf("data:") === 0) handle(ev, ln.slice(5).trim());
        }
      }
    } catch (e) {
      try { reader.cancel(); } catch (x) {}
      if (signal && signal.aborted) throw sErr("cancelled", "stop");
      if (e && e.code) throw e;
      throw sErr("upstream_error", "strumień przerwany: " + (e && e.message || e));
    }
    if (stop === null) throw sErr("upstream_error", "strumień urwany przed końcem odpowiedzi");
    blocks = blocks.filter(Boolean);
    return { content: blocks, stop: stop, truncated: stop === "max_tokens", model: model };
  }
  function toolDefs(tools) { return (tools || []).map(function (t) { return { name: t.name, description: t.description.slice(0, 1024), input_schema: t.inputSchema || { type: "object", properties: {} } }; }); }
  function apiBlock(b) {  /* blok do odesłania w kolejnej rundzie */
    if (b.type === "text") return { type: "text", text: b.text };
    if (b.type === "tool_use") return { type: "tool_use", id: b.id, name: b.name, input: b.input || {} };
    if (b.type === "thinking") return { type: "thinking", thinking: b.thinking, signature: b.signature };
    if (b.type === "redacted_thinking") return { type: "redacted_thinking", data: b.data };
    return b;
  }
  function echoBlocks(content) {
    /* Po przełączeniu modelu w trakcie odpowiedzi (blok „fallback”) odsyła się tylko tekst sprzed przełączenia; myślenie i wywołania narzędzi sprzed niego pomija się. */
    var last = -1; content.forEach(function (b, i) { if (b.type === "fallback") last = i; });
    return content.filter(function (b, i) { return i > last || b.type === "text" || b.type === "fallback"; });
  }
  async function runTools(tools, uses, signal) {
    var ctl = new AbortController(), tm = setTimeout(function () { ctl.abort(); }, TOOL_MS);
    if (signal) signal.addEventListener("abort", function () { ctl.abort(); }, { once: true });
    var out = await Promise.all(uses.map(async function (u) {
      var t = tools.filter(function (x) { return x.name === u.name; })[0];
      if (!t) return { type: "tool_result", tool_use_id: u.id, content: "Error: unknown tool " + u.name, is_error: true };
      try {
        var r = await t.execute(isObj(u.input) ? u.input : {}, { signal: ctl.signal });
        var s = typeof r === "string" ? r : JSON.stringify(r === undefined ? null : r);
        if (s.length > 32768) s = s.slice(0, 32768);
        return { type: "tool_result", tool_use_id: u.id, content: s };
      } catch (e) { return { type: "tool_result", tool_use_id: u.id, content: "Error: " + (e && e.message || String(e)), is_error: true }; }
    }));
    clearTimeout(tm);
    return out;
  }
  async function sampleCore(input, opts, verb, keep) {
    var turns = normInput(input), o = checkOpts(opts), signal = o.signal, tools = o.tools || [];
    if (signal && signal.aborted) throw sErr("cancelled", "stop");
    if (!hasKey()) throw sErr("not_granted", "brak klucza API");
    var useMemo = !tools.length && o.cache !== false;
    var k = useMemo ? memoKey(turns, o, verb) : "", now = Date.now();
    if (useMemo && !(isObj(o.cache) && o.cache.refresh) && memo[k] && now - memo[k].at < Math.min(gcTime(o), memo[k].gc)) {
      var m = memo[k]; if (o.onText) setTimeout(function () { try { o.onText({ text: m.text, delta: m.text }); } catch (e) {} }, 0);
      return { text: m.text, truncated: m.truncated, modelTierApplied: tierOf(o), model: m.model };
    }
    var model = modelFor(o), effort = effortFor(o), sys = verb === "json" ? "Odpowiedź będzie czytana przez program: odpowiadaj wyłącznie jedną wartością JSON, bez komentarza przed ani po." : "";
    var msgs = turns.map(function (t) { return { role: t.role, content: t.content }; });
    var all = "", rounds = 0, truncated = false, lastText = "", finalRound = false;
    function emit(delta) { all += delta; if (o.onText && delta) { try { o.onText({ text: all, delta: delta }); } catch (e) { try { console.error(e); } catch (x) {} } } }
    for (;;) {
      if (signal && signal.aborted) throw sErr("cancelled", "stop", all);
      rounds++;
      var body = { model: model, max_tokens: maxTokensFor(o), messages: msgs, output_config: { effort: effort } };
      if (sys) body.system = sys;
      if (tools.length) { body.tools = toolDefs(tools); if (finalRound) body.tool_choice = { type: "none" }; }
      var res;
      try { res = await callApi(body, signal, function (d) { if (all && rounds > 1 && !lastText) emit("\n\n"); lastText += d; emit(d); }); }
      catch (e) { if (e && e.code && !e.text && all) e.text = all; throw e; }
      if (res.stop === "refusal") throw sErr("refused", "Claude odmówił odpowiedzi");
      truncated = truncated || res.truncated;
      var echo = echoBlocks(res.content), uses = echo.filter(function (b) { return b.type === "tool_use"; });
      if (finalRound || !uses.length || !tools.length || res.stop !== "tool_use") break;
      if (res.truncated) { throw sErr("upstream_error", "wywołanie narzędzia ucięte limitem", all); }
      if (rounds >= MAX_ROUNDS) {
        /* Ostatnia runda: narzędzia zostają w zapytaniu (API tego wymaga przy blokach tool_use/tool_result), ale model ma już odpowiedzieć tekstem. */
        msgs.push({ role: "assistant", content: echo.map(apiBlock) });
        msgs.push({ role: "user", content: uses.map(function (u) { return { type: "tool_result", tool_use_id: u.id, content: "Error: limit rund narzędzi, odpowiedz teraz tekstem", is_error: true }; }) });
        finalRound = true; lastText = ""; continue;
      }
      var results = await runTools(tools, uses, signal);
      if (signal && signal.aborted) throw sErr("cancelled", "stop", all);
      msgs.push({ role: "assistant", content: echo.map(apiBlock) });
      msgs.push({ role: "user", content: results });
      lastText = "";
    }
    if (!all.trim()) throw sErr("empty_completion", "pusta odpowiedź");
    if (useMemo && (!keep || keep(all, truncated))) memo[k] = { text: all, truncated: truncated, at: Date.now(), gc: gcTime(o), model: model };
    return { text: all, truncated: truncated, modelTierApplied: tierOf(o), model: model };
  }
  function parseJsonLoose(t) {
    try { return { ok: true, v: JSON.parse(t) }; } catch (e) {}
    var m = t.match(/```(?:json)?\s*([\s\S]*?)```/); if (m) { try { return { ok: true, v: JSON.parse(m[1]) }; } catch (e) {} }
    var a = t.search(/[\[{]/), b = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
    if (a !== -1 && b > a) { try { return { ok: true, v: JSON.parse(t.slice(a, b + 1)) }; } catch (e) {} }
    return { ok: false };
  }
  function sample(input, opts) {
    return new Promise(function (res, rej) { Promise.resolve().then(function () { return sampleCore(input, opts, "sample", null); }).then(function (r) { res({ text: r.text, truncated: r.truncated, modelTierApplied: r.modelTierApplied, modelApplied: opts && opts.model === r.model ? r.model : undefined }); }, function (e) { rej(e && e.code ? e : sErr("upstream_error", String(e && e.message || e))); }); });
  }
  sample.json = function (input, opts) {
    return new Promise(function (res, rej) { Promise.resolve().then(function () { return sampleCore(input, opts, "json", function (t, tr) { return !tr && parseJsonLoose(t).ok; }); }).then(function (r) {
      var p = parseJsonLoose(r.text);
      if (!p.ok || r.truncated) return rej(sErr("invalid_json", r.truncated ? "odpowiedź ucięta" : "brak JSON w odpowiedzi", r.text));
      res(p.v);
    }, function (e) { rej(e && e.code ? e : sErr("upstream_error", String(e && e.message || e))); }); });
  };
  sample.limits = function () { return Promise.resolve({ maxPromptBytes: 262144, tools: { maxCount: 16 } }); };
  Object.freeze(sample);

  /* ================= DOWNLOADS i PERMISSIONS ================= */
  var DL = Object.freeze({
    save: function (o) {
      return new Promise(function (res, rej) {
        try {
          if (!isObj(o) || typeof o.filename !== "string") return rej(err("invalid_argument", "save({filename, data})"));
          var data = o.data, blob = data instanceof Blob ? data : new Blob([typeof data === "string" ? data : JSON.stringify(data)], { type: o.mimeType || "application/json" });
          var a = document.createElement("a"), url = URL.createObjectURL(blob);
          a.href = url; a.download = o.filename.replace(/[\/\\]/g, "_"); a.style.display = "none"; document.body.appendChild(a); a.click();
          setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 4000);
          res();
        } catch (e) { rej(err("unavailable", String(e && e.message || e))); }
      });
    }
  });
  var PERMS = Object.freeze({ state: function (n) { return Promise.resolve(n === "sample" ? (hasKey() ? (SET.auto ? "granted" : "prompt") : "denied") : "unavailable"); }, request: function () { return Promise.resolve({ sample: hasKey() ? "granted" : "denied" }); } });

  window.claude = Object.freeze({
    use: function (name) {
      return new Promise(function (r) {
        if (name === "db") loadP.then(function () { r(idb ? DB : null); });  /* bez IndexedDB: null, strona bierze swój tryb „tylko to urządzenie” */
        else setTimeout(function () { r(name === "sample" ? (hasKey() ? sample : null) : name === "downloads" ? DL : name === "permissions" ? PERMS : null); }, 0);
      });
    }
  });

  /* ================= Instalacja, nowa wersja, ustawienia ================= */
  var deferredInstall = null, swReg = null, waitingSw = null, updateAsked = false, persisted = null;
  var swStatus = "none", swErr = "";  /* none | unsupported | installing | ready | failed */
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferredInstall = e; renderPanel(); });
  window.addEventListener("appinstalled", function () { deferredInstall = null; renderPanel(); });
  function standaloneMode() { return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true; }
  function isIos() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); }
  function swTell(msg) { try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage(msg); } catch (e) {} }
  if (!("serviceWorker" in navigator) || !window.isSecureContext) swStatus = "unsupported";
  else {
    swStatus = "installing";
    navigator.serviceWorker.addEventListener("message", function (e) {
      var m = e && e.data; if (!m) return;
      if (m.t === "install-error") { swErr = String(m.m || ""); if (!navigator.serviceWorker.controller) swStatus = "failed"; renderPanel(); }
    });
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js").then(function (reg) {
        swReg = reg;
        if (navigator.serviceWorker.controller) swStatus = "ready";
        if (reg.waiting && navigator.serviceWorker.controller) { waitingSw = reg.waiting; showUpdate(); }
        reg.addEventListener("updatefound", function () {
          var nw = reg.installing; if (!nw) return;
          nw.addEventListener("statechange", function () {
            if (nw.state === "installed" && navigator.serviceWorker.controller) { waitingSw = nw; showUpdate(); }
            if (nw.state === "redundant" && !navigator.serviceWorker.controller) swStatus = "failed";
            renderPanel();
          });
        });
        renderPanel();
      }).catch(function (e) { swStatus = "failed"; swErr = String(e && e.message || e); try { console.warn("cdg: service worker", e); } catch (x) {} renderPanel(); });
      /* Przeładowanie tylko przy zmianie wersji (strona już była pod kontrolą workera albo użytkownik kliknął Odśwież); przy pierwszej instalacji worker tylko przejmuje stronę. */
      var hadController = !!navigator.serviceWorker.controller, reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", function () {
        if (reloaded) return;
        if (!hadController && !updateAsked) { hadController = true; swStatus = "ready"; swTell({ t: "fill" }); renderPanel(); return; }
        reloaded = true; location.reload();
      });
      navigator.serviceWorker.ready.then(function () { if (navigator.serviceWorker.controller) swStatus = "ready"; swTell({ t: "fill" }); renderPanel(); }).catch(function () {});
    });
    window.addEventListener("online", function () { swTell({ t: "fill" }); });
  }
  if (navigator.storage && typeof navigator.storage.persisted === "function") navigator.storage.persisted().then(function (ok) { persisted = ok; renderPanel(); }).catch(function () {});
  function showUpdate() {
    var old = document.getElementById("sa-upd"); if (old) return;
    var box = document.createElement("div"); box.id = "sa-upd"; box.className = "sa-upd";
    box.innerHTML = '<span>Jest nowa wersja apki.</span><button type="button" class="btn primary" id="sa-upd-go">Odśwież</button><button type="button" class="btn ghost" id="sa-upd-x" aria-label="Później">Później</button>';
    document.body.appendChild(box);
    document.getElementById("sa-upd-go").onclick = function () { updateAsked = true; if (waitingSw) waitingSw.postMessage({ t: "skip" }); else location.reload(); };
    document.getElementById("sa-upd-x").onclick = function () { box.remove(); };
  }
  function checkUpdate() {
    if (waitingSw) { showUpdate(); return; }
    if (!swReg) { if (swStatus === "unsupported") toastSa("Ta przeglądarka nie obsługuje pracy bez internetu."); else location.reload(); return; }
    toastSa("Sprawdzam…");
    swReg.update().then(function (reg) {
      var w = reg.installing;
      if (!w) { if (reg.waiting) { waitingSw = reg.waiting; showUpdate(); } else toastSa("Masz najnowszą wersję."); return; }
      toastSa("Pobieram nową wersję…");
      w.addEventListener("statechange", function () {
        if (w.state === "installed") { waitingSw = w; showUpdate(); }
        else if (w.state === "redundant") toastSa("Nie udało się pobrać nowej wersji. Spróbuję następnym razem.");
      });
    }).catch(function () { toastSa("Nie udało się sprawdzić – brak internetu?"); });
  }
  function h(tag, attrs, kids) { var e = document.createElement(tag); Object.keys(attrs || {}).forEach(function (k) { if (k === "text") e.textContent = attrs[k]; else if (k.indexOf("on") === 0) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); }); (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); }); return e; }
  function panelHost() {
    var host = document.getElementById("sa-panel");
    if (host) return host;
    var porz = document.querySelector("#v-moje .sec.porz");
    if (!porz) return null;
    host = h("details", { class: "sec fold sa-fold", id: "sa-panel" }, [h("summary", {}, [h("div", { class: "sec-h" }, [h("h4", { text: "Ustawienia apki" }), h("span", { class: "count", id: "sa-count" })])]), h("div", { class: "sa-body", id: "sa-body" })]);
    porz.appendChild(host);
    return host;
  }
  function saveKey(inp) {
    var v = inp.value.trim();
    if (!v) { toastSa(hasKey() ? "Wklej nowy klucz albo użyj „Usuń klucz”." : "Wklej klucz API."); return; }
    if (!/^sk-ant-/.test(v) && !confirm("To nie wygląda jak klucz Anthropic (zaczyna się od sk-ant-). Zapisać mimo to?")) return;
    SET.key = v; saveSet(SET); location.reload();
  }
  function dropKey() { if (confirm("Usunąć klucz API z tego urządzenia?")) { SET.key = ""; saveSet(SET); location.reload(); } }
  function swLine() {
    if (swStatus === "ready") return "gotowa do pracy bez internetu";
    if (swStatus === "unsupported") return "praca bez internetu niedostępna w tej przeglądarce (potrzebny adres https)";
    if (swStatus === "failed") return "nie udało się pobrać plików do pracy offline" + (swErr ? " (" + swErr.slice(0, 120) + ")" : "") + " – sprawdź internet i stuknij „Sprawdź aktualizację”";
    return "pobieram pliki do pracy offline…";
  }
  function renderPanel() {
    var host = panelHost(); if (!host) return;
    var body = document.getElementById("sa-body"), cnt = document.getElementById("sa-count");
    /* Wpisywany klucz i fokus przeżywają przerysowanie (panel odświeża się też po zdarzeniach service workera). */
    var oldKey = document.getElementById("sa-key"), keep = oldKey ? { v: oldKey.value, f: document.activeElement === oldKey, s: oldKey.selectionStart, e: oldKey.selectionEnd } : null;
    cnt.textContent = hasKey() ? "klucz API ✓" : "bez klucza API";
    body.textContent = "";
    /* Instalacja */
    var inst = h("div", { class: "sa-sec" });
    inst.appendChild(h("b", { text: "Na ekranie telefonu" }));
    if (standaloneMode()) inst.appendChild(h("p", { class: "muted", text: "Apka jest zainstalowana i działa w swoim oknie." }));
    else if (deferredInstall) inst.appendChild(h("div", { class: "acts" }, [h("button", { type: "button", class: "btn primary", onclick: function () { var p = deferredInstall; deferredInstall = null; renderPanel(); p.prompt(); p.userChoice.then(function () { renderPanel(); }); } }, ["Zainstaluj apkę"])]));
    else if (isIos()) inst.appendChild(h("p", { class: "muted", text: "Na iPhonie: w Safari stuknij Udostępnij (kwadrat ze strzałką) → „Do ekranu początkowego”. Najpierw zainstaluj, a dopiero potem wczytuj kopię zapasową i zaznaczaj gry: apka z ikony ma na iPhonie osobne dane niż karta Safari." }));
    else inst.appendChild(h("p", { class: "muted", text: "W Chrome na Androidzie: menu ⋮ → „Dodaj do ekranu głównego” albo „Zainstaluj aplikację”. Na komputerze: ikona instalacji w pasku adresu." }));
    body.appendChild(inst);
    /* Klucz API */
    var ai = h("div", { class: "sa-sec" });
    ai.appendChild(h("b", { text: "Claude w apce (Zapytaj, Brat poleca, opisy gier)" }));
    ai.appendChild(h("p", { class: "muted", text: hasKey() ? "Klucz API jest zapisany tylko w tej przeglądarce. Każde pytanie kosztuje zwykle od ułamka grosza do kilkunastu groszy, z Twojego konta API." : "Bez klucza apka działa normalnie, tylko bez rozmów z Claude. Klucz zrobisz w konsoli Anthropic (platform.claude.com → API keys); zostaje tylko na tym urządzeniu." }));
    var inp = h("input", { type: "password", id: "sa-key", autocomplete: "off", spellcheck: "false", enterkeyhint: "done", placeholder: hasKey() ? "Klucz zapisany – wklej nowy, żeby zmienić" : "sk-ant-…", "aria-label": "Klucz API Anthropic" });
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); saveKey(inp); } });
    ai.appendChild(h("div", { class: "sa-row" }, [inp, h("button", { type: "button", class: "btn primary", id: "sa-key-save", onclick: function () { saveKey(inp); } }, [hasKey() ? "Zmień" : "Zapisz"])]));
    if (keep) inp.value = keep.v;
    if (hasKey()) {
      ai.appendChild(h("div", { class: "acts" }, [h("button", { type: "button", class: "btn", id: "sa-key-drop", onclick: dropKey }, ["Usuń klucz"])]));
      var sel = function (tier, label) {
        var s = h("select", { "aria-label": label });
        MODELS.forEach(function (m) { var op = h("option", { value: m[0], text: m[1] }); if (SET.models[tier] === m[0]) op.selected = true; s.appendChild(op); });
        s.addEventListener("change", function () { SET.models[tier] = s.value; saveSet(SET); });
        return h("label", { class: "sa-lab" }, [label, s]);
      };
      ai.appendChild(h("div", { class: "sa-grid" }, [sel("default", "Zwykłe pytania i opisy"), sel("quick", "Tryb „szybko” w czacie")]));
      var cb = h("input", { type: "checkbox", id: "sa-auto" }); cb.checked = !!SET.auto;
      cb.addEventListener("change", function () { SET.auto = cb.checked; saveSet(SET); });
      ai.appendChild(h("label", { class: "sa-chk" }, [cb, "Brat poleca sam, raz dziennie przy otwarciu apki (jedno pytanie do Claude)"]));
    }
    body.appendChild(ai);
    if (keep && keep.f) { try { inp.focus(); inp.setSelectionRange(keep.s, keep.e); } catch (e) {} }  /* fokus dopiero, gdy pole jest już w dokumencie */
    /* Dane i wersja */
    var dat = h("div", { class: "sa-sec" });
    dat.appendChild(h("b", { text: "Dane i wersja" }));
    dat.appendChild(h("p", { class: "muted", text: "Statusy, postępy i ustawienia są zapisane w tej apce, na tym urządzeniu" + (idbErr ? " (uwaga: baza przeglądarki nie działa – " + idbErr + "; zapis idzie do pamięci strony, zrób kopię zapasową)" : "") + ". Na drugie urządzenie przenosisz je kopią zapasową (wyżej)." + (persisted === true ? " Przeglądarka obiecała nie kasować tych danych przy porządkach." : persisted === false ? " Zainstaluj apkę na ekranie i rób kopie: przeglądarka może skasować dane strony, gdy brakuje jej miejsca." : "") }));
    dat.appendChild(h("p", { class: "muted", id: "sa-ver", text: "Wersja " + (APP_VER || "?") + " · " + swLine() }));
    dat.appendChild(h("div", { class: "acts" }, [h("button", { type: "button", class: "btn", id: "sa-upd-check", onclick: checkUpdate }, ["Sprawdź aktualizację"])]));
    body.appendChild(dat);
  }
  function toastSa(t) { var old = document.getElementById("sa-toast"); if (old) old.remove(); var b = h("div", { class: "sa-upd", id: "sa-toast", text: t }); document.body.appendChild(b); setTimeout(function () { b.remove(); }, 2500); }
  var css = document.createElement("style");
  css.textContent = ".sa-upd{position:fixed;left:50%;bottom:calc(var(--nav-h,74px) + 14px + env(safe-area-inset-bottom,0px));translate:-50% 0;z-index:60;display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:14px;background:var(--surface,#10121c);color:var(--ink,#fff);border:1px solid var(--line,#20243a);box-shadow:0 14px 32px -12px rgba(0,0,0,.5);font-weight:600;max-width:calc(100vw - 24px)}@media(min-width:760px){.sa-upd{bottom:18px}}.sa-body{display:grid;gap:14px;padding:4px 0 6px}.sa-sec{display:grid;gap:8px;background:var(--surface,#10121c);border:1px solid var(--line,#20243a);border-radius:14px;padding:12px}.sa-sec p{margin:0}.sa-row{display:flex;gap:8px}.sa-row input{flex:1;min-width:0;border:1px solid var(--line,#20243a);background:var(--surface-2,#171a28);color:var(--ink,#fff);border-radius:10px;padding:9px 10px;font-size:1rem;min-height:44px}.sa-grid{display:grid;gap:8px}.sa-lab{display:grid;gap:4px;font-size:.82rem;color:var(--muted,#9aa0bb);font-weight:700}.sa-lab select{border:1px solid var(--line,#20243a);background:var(--surface-2,#171a28);color:var(--ink,#fff);border-radius:10px;padding:8px 10px;font-size:.95rem;min-height:44px;width:100%}.sa-chk{display:flex;gap:8px;align-items:flex-start;font-size:.92rem;min-height:44px}.sa-chk input{width:20px;height:20px;margin:2px 0 0;flex:none}";
  css.textContent += ".sa-sign{position:fixed;inset:0;z-index:300;background:rgba(7,8,15,.96);color:#f2f3f7;display:grid;place-items:center;overflow:auto;padding:calc(20px + env(safe-area-inset-top,0px)) max(20px,env(safe-area-inset-right,0px)) calc(20px + env(safe-area-inset-bottom,0px)) max(20px,env(safe-area-inset-left,0px))}" +
    ".sa-sign-in{max-width:420px;display:grid;gap:14px}.sa-sign-in h2{margin:0;font-size:1.45rem;line-height:1.2}.sa-sign-in p{margin:0;line-height:1.45}" +
    ".sa-sign-in .btn{display:flex;align-items:center;justify-content:center;min-height:50px;text-decoration:none;text-align:center}.sa-sign-n{font-size:.86rem;opacity:.72}";
  document.head.appendChild(css);
  function fixIntro() {
    /* Zdanie we wstępie mówi o Claude wybierającym typy; poza Claude działa to dopiero z kluczem API. */
    var li = document.getElementById("intro-brat"); if (!li) return;
    var t = li.textContent, a = "Wybiera je raz dziennie Claude (albo apka sama, gdy Claude nie odpowie).";
    if (t.indexOf(a) !== -1) li.textContent = t.replace(a, "W tej apce wybiera je Claude raz dziennie dopiero po wpisaniu klucza API (Moje → Ustawienia apki); bez klucza wybiera apka.");
  }
  /* v118: tabliczka. Użytkownik wybrał jedną apkę (tę w Claude, z jedną bazą), więc samodzielna wersja przy każdym uruchomieniu mówi wprost,
     że jej dane są osobne i nieaktualne, i odsyła do Claude. Niczego nie kasuje: „Zostań w tej wersji” zamyka tabliczkę do następnego uruchomienia
     (znacznik w sessionStorage, więc odświeżenie strony w tej samej sesji jej nie przywraca). */
  var CLAUDE_URL = "https://claude.ai/artifact/GcbJsb1cFnsLfDzSJjmwHb", SIGN_KEY = "cdg-sa-sign-x";
  function showSign() {
    var off = false; try { off = sessionStorage.getItem(SIGN_KEY) === "1"; } catch (e) { off = false; }
    if (off || document.getElementById("sa-sign")) return;
    var box = h("div", { id: "sa-sign", class: "sa-sign", role: "dialog", "aria-modal": "true", "aria-labelledby": "sa-sign-h" }, [
      h("div", { class: "sa-sign-in" }, [
        h("h2", { id: "sa-sign-h", text: "Ta wersja ma stare dane" }),
        h("p", { text: "Biblioteka działa teraz w Claude. Tam jest jedna baza na wszystkie urządzenia i tam trafiają zakupy, PS Plus i nowe przewodniki." }),
        h("p", { text: "Ta apka trzyma osobne dane tylko na tym urządzeniu i sama ich nie odświeży." }),
        h("a", { class: "btn primary", id: "sa-sign-go", href: CLAUDE_URL, target: "_blank", rel: "noopener", text: "Otwórz Bibliotekę w Claude" }),
        h("button", { type: "button", class: "btn ghost", id: "sa-sign-stay", text: "Zostań w tej wersji", onclick: function () { try { sessionStorage.setItem(SIGN_KEY, "1"); } catch (e) {} box.remove(); } }),
        h("p", { class: "sa-sign-n", text: "Zaznaczałeś coś tutaj po 20 grudnia? Zrób kopię zapasową w zakładce Moje i daj ją Claude w rozmowie o apce, a wpisy trafią do głównej bazy." })
      ])]);
    document.body.appendChild(box);
    var go = document.getElementById("sa-sign-go"); if (go) go.focus();
  }
  function boot() { fixIntro(); renderPanel(); showSign(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
  /* Widok Moje bywa rysowany później: dokładam panel także, gdy pojawi się jego kontener. */
  var tries = 0, tmr = setInterval(function () { if (document.getElementById("sa-panel") || ++tries > 40) { clearInterval(tmr); return; } renderPanel(); }, 250);
})();
