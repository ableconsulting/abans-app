/*
 * ABANS Payroll app.
 *
 * The app signs in with Google itself ("Continue with Google", company accounts only) and reads the dashboard files
 * straight from Drive with that person's own access, so it works whatever Google account the phone's browser uses.
 * (Google's own dashboards page always uses the browser's main account; see README.md.)
 *
 * Nothing is stored on the phone except the signed-in email (to skip the account chooser next time). The sign-in itself
 * lasts until the app is closed. Dashboards are shown in a sandboxed frame that cannot reach the sign-in.
 */
(function () {
  'use strict';
  var CFG = window.ABANS_APP || {};
  var CLIENT_ID = /^__/.test(CFG.clientId || '') ? '' : CFG.clientId;
  var WEB_URL = /^__/.test(CFG.dashboardsUrl || '') ? '' : CFG.dashboardsUrl;
  var SCOPE = 'openid email profile https://www.googleapis.com/auth/drive.readonly';
  // the developer console (dev.js) also needs this one: its Apps Script project calls GitHub. Asked only when a developer opens it.
  var DEV_SCOPE = 'https://www.googleapis.com/auth/script.external_request';
  // "Rajat's mail" (mail.js, office@ only) also reads Gmail and writes to Drive's staging and live folders. Asked only when opened.
  var MAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive';
  var MAIL_USER = 'office@ableconsulting.in';
  var CONSOLE_ID = /^AKfy[\w-]{20,}$/.test(CFG.consoleApi || '') ? CFG.consoleApi : '';
  // the live dashboard folders on Drive (not secret: they open only for people they are shared with)
  var MAIN_ROOT = '1vstwBbAg537afYtBD2AP8Qax6wxY7Zu-';   // ABANS Payroll Dashboard
  var OTHER_ROOT = '1Lt6IJcfSx--qVyF6mzJNUQATId7ws4d2';  // Other Dashboards, one folder per month
  // the TEST copy's folders (config/test.json in abans-payroll-code: mainDash, otherDash); shared with the developers only
  var TEST_ROOTS = { main: '1uJZsKd_uzHtkCejvPxt9gioPIoElmUlH', other: '1-8O2kpnxStrwg45UsvxRGvTDRj39lbiC' };
  var LIVE_ROOTS = { main: MAIN_ROOT, other: OTHER_ROOT };
  // SHA-256 of the two developer accounts (only shows the menu link; the console itself checks who you are)
  // the auditors (SHA-256 of the e-mail, as DEV_HASHES): AUDITORS in apps-script/refresh/Audit.gs of abans-payroll-code
  var AUDIT_HASHES = ['ad30439e05d57d4c568c2aa495998fc73cd910ddb11d0733c046f9c96c738ae7', 'b0bae52ed797656392f022552cefc664f25fb8fc1d8ec89a07b970aaad37e18f', 'a656c5fc7f6bb2e7d2b757fd8993fc08ba7821307fbd8586b7cc49879f92633d'];
  var auditor = false, auditUi = null, viewEnv = 'live';
  var DEV_HASHES = ['ad30439e05d57d4c568c2aa495998fc73cd910ddb11d0733c046f9c96c738ae7', 'b0bae52ed797656392f022552cefc664f25fb8fc1d8ec89a07b970aaad37e18f'];
  var REPORT_ORDER = ['Payroll JV Summary (MIS-01)', 'Grouped Payroll JV Summary (MIS-02)', 'Tax & Contributions Summary', 'Food Coupons', 'PF', 'ESIC', 'PT', 'Income Tax', 'Loan Deduction Summary', 'NPS'];
  var MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  var REDIRECT = location.origin + location.pathname.replace(/index\.html$/, '');

  var $ = function (id) { return document.getElementById(id); };
  // Chrome can block a site from storing anything (Site settings › Cookies: blocked); then sign-in cannot work
  var ss = null, ls = null;
  try { ss = window.sessionStorage; ls = window.localStorage; ss.setItem('abans_probe', '1'); ss.removeItem('abans_probe'); } catch (e) { ss = ls = null; }
  if (!ss) {
    document.getElementById('google').disabled = true;
    var n0 = document.getElementById('sg-note'); n0.className = 'sg-note err';
    n0.innerHTML = 'Chrome is blocking this site from saving data, so Google sign-in cannot work. Tap the icon left of the address › <b>Cookies and site data</b> › <b>Allowed</b> (or Reset permissions), then reload.';
    return;
  }
  var token = '', user = null, months = [], selected = '', fileCache = {};
  var env = 'live', loadSeq = 0; // 'live' or 'test' (the test copy, for whoever its folders are shared with)

  function show(id) { ['s-signin', 's-home', 's-dev', 's-mail', 's-view'].forEach(function (s) { $(s).hidden = s !== id; }); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function monthKey(s) { var m = /([A-Za-z]{3})-(\d{2})/.exec(s || ''); return m && MON[m[1]] !== undefined ? (2000 + Number(m[2])) * 12 + MON[m[1]] : -1; }
  function monthEnd(tag) {
    var m = /^([A-Z][a-z]{2})-(\d{2})$/.exec(tag); if (!m) return '';
    var y = 2000 + Number(m[2]), mi = MON[m[1]], d = new Date(Date.UTC(y, mi + 1, 0));
    return y + '-' + ('0' + (mi + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
  }
  function longMonth(tag) {
    var m = /^([A-Z][a-z]{2})-(\d{2})$/.exec(tag); if (!m) return tag;
    return new Date(2000 + Number(m[2]), MON[m[1]], 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  }

  // ------------------------------------------------------------------ sign-in (Google OAuth, browser redirect)

  function signIn(silent, dev, mail) {
    if (!CLIENT_ID) { note('The app is not connected to Google yet (GOOGLE_CLIENT_ID is not set; see README).', true); return; }
    var state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    ss.setItem('abans_state', state);
    var hint = ls.getItem('abans_email') || '';
    var q = {
      client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: 'token', scope: SCOPE + (dev || mail || hasDevScope() ? ' ' + DEV_SCOPE : '') + (mail || hasMailScope() ? ' ' + MAIL_SCOPE : ''),
      include_granted_scopes: 'true', state: state
    };
    // who may sign in is decided by Google: the client is "External" in Testing, and only its listed test users get in
    if (hint) q.login_hint = hint;
    q.prompt = silent ? 'none' : (hint ? '' : 'select_account'); // with a hint, Google asks only for what is new (e.g. the console's permission)
    if (!q.prompt) delete q.prompt;
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + Object.keys(q).map(function (k) { return k + '=' + encodeURIComponent(q[k]); }).join('&'));
  }

  // back from Google: #access_token=…&expires_in=…&state=…  or  #error=…
  function takeRedirect() {
    if (!/[#&](access_token|error)=/.test(location.hash)) return null;
    var p = {};
    location.hash.slice(1).split('&').forEach(function (kv) { var i = kv.indexOf('='); if (i > 0) p[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1)); });
    history.replaceState(null, '', REDIRECT);
    var want = ss.getItem('abans_state'); ss.removeItem('abans_state');
    if (!want || p.state !== want) return { error: 'state' };
    if (p.access_token) {
      ss.setItem('abans_token', p.access_token);
      ss.setItem('abans_exp', String(Date.now() + (Number(p.expires_in) || 3600) * 1000));
      ss.setItem('abans_scope', p.scope || '');
    }
    return p;
  }

  function signOut() {
    var t = token;
    ss.clear(); ls.removeItem('abans_email'); token = ''; user = null;
    if (t) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST' }).catch(function () {});
    $('menu').hidden = true;
    signinScreen('Signed out.');
  }

  function signinScreen(msg, err) {
    show('s-signin');
    $('google').disabled = !CLIENT_ID;
    var n = $('sg-note');
    n.className = 'sg-note' + (err ? ' err' : '');
    n.innerHTML = msg ? esc(msg) : (CLIENT_ID ? 'Sign in with the Google account you were given access with.' : 'Setup not finished: the app is not connected to Google yet.');
  }

  // ------------------------------------------------------------------ Google APIs

  function api(url, opt) {
    opt = opt || {};
    var h = { Authorization: 'Bearer ' + token };
    if (opt.range) h.Range = opt.range;
    return fetch(url, { headers: h }).then(function (r) {
      if (r.status === 401) {
        ss.removeItem('abans_token');
        // sign in again once (without a click); if Google still refuses, show the sign-in button instead of looping
        if (Date.now() - Number(ss.getItem('abans_retry') || 0) > 120000) { ss.setItem('abans_retry', String(Date.now())); signIn(true); }
        else signinScreen('Please sign in again.', true);
        throw new Error('signin');
      }
      if (!r.ok && r.status !== 206) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
      return opt.text ? r.text() : r.json();
    });
  }
  function drive(path) { return 'https://www.googleapis.com/drive/v3/' + path; }
  function children(folder, folders) {
    var q = "'" + folder + "' in parents and trashed=false and mimeType" + (folders ? '=' : '!=') + "'application/vnd.google-apps.folder'";
    var out = [];
    function page(tok) {
      return api(drive('files?pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,files(id,name,createdTime,modifiedTime,size)&q=' +
        encodeURIComponent(q) + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''))).then(function (r) {
        out = out.concat(r.files || []);
        return r.nextPageToken ? page(r.nextPageToken) : out;
      });
    }
    return page('');
  }
  // .html files, one per name (an old copy not yet deleted: keep the newest upload)
  function htmlFiles(list) {
    var seen = {};
    return list.filter(function (f) { return /\.html$/i.test(f.name); })
      .sort(function (a, b) { return a.name.localeCompare(b.name) || (b.createdTime > a.createdTime ? 1 : -1); })
      .filter(function (f) { if (seen[f.name]) return false; seen[f.name] = 1; return true; });
  }
  function content(id) {
    if (!fileCache[id]) fileCache[id] = api(drive('files/' + id + '?alt=media&supportsAllDrives=true'), { text: true }).catch(function (e) { delete fileCache[id]; throw e; });
    return fileCache[id];
  }
  // months a main dashboard file can show: its small "abans-meta" block near the top (remembered per file version)
  function mainMonths(f) {
    var key = 'abans_meta:' + f.id + ':' + f.modifiedTime, hit = ls.getItem(key);
    if (hit) return Promise.resolve(JSON.parse(hit));
    var parse = function (html) {
      var m = /<script id="abans-meta" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
      if (!m) return null;
      try { return JSON.parse(m[1]).months.map(function (x) { return x.tag; }); } catch (e) { return null; }
    };
    return api(drive('files/' + f.id + '?alt=media&supportsAllDrives=true'), { text: true, range: 'bytes=0-262143' }).then(function (head) {
      return parse(head) || content(f.id).then(parse);
    }).then(function (tags) {
      if (!tags || !tags.length) { var t = /([A-Z][a-z]{2}-\d{2})\.html$/.exec(f.name); tags = t ? [t[1]] : []; }
      try { ls.setItem(key, JSON.stringify(tags)); } catch (e) {}
      return tags;
    });
  }

  // ------------------------------------------------------------------ home

  function note(text, err) { var n = $('note'); n.textContent = text || ''; n.className = 'note' + (err ? ' err' : ''); }

  function loadUser() {
    return api('https://openidconnect.googleapis.com/v1/userinfo').then(function (u) {
      user = u;
      var email = String(u.email || '').toLowerCase();
      ls.setItem('abans_email', email);
      return email;
    });
  }

  function greet() {
    var h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' })) % 24, first = String(user.given_name || user.name || user.email || '').split(/[\s@.]/)[0];
    // Indian time: 5 am to noon morning, to 5 pm afternoon, to 10 pm evening, otherwise "Hello" (late night)
    $('hello').textContent = (h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : h >= 17 && h < 22 ? 'Good evening' : 'Hello') + (first ? ', ' + first.charAt(0).toUpperCase() + first.slice(1) : '');
    var me = $('me');
    me.textContent = (first || '?').charAt(0).toUpperCase();
    if (user.picture) { var img = new Image(); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.onload = function () { me.textContent = ''; me.appendChild(img); }; img.src = user.picture; }
    $('menu-who').textContent = 'Signed in as ' + user.email;
    if (WEB_URL) $('m-web').href = WEB_URL; else $('m-web').hidden = true;
    // the console inside the app once its Apps Script project is set up; until then the one on the dashboards page
    if (!CONSOLE_ID && WEB_URL) { $('m-dev').href = WEB_URL + (WEB_URL.indexOf('?') < 0 ? '?' : '&') + 'dev=1'; $('m-dev').target = '_blank'; $('m-dev').rel = 'noopener'; }
    if ((CONSOLE_ID || WEB_URL) && window.crypto && crypto.subtle) {
      crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(user.email).toLowerCase())).then(function (b) {
        var hex = Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
        $('m-dev').hidden = DEV_HASHES.indexOf(hex) < 0;
        // the Refresh button: developers, once the console is set up (an older cached page may not have it)
        if ($('refresh')) $('refresh').hidden = !(dev && DEV_HASHES.indexOf(hex) >= 0);
        // Rajat's mail reaches office@'s mailbox, and the files it stages must be owned by office@: office@ only
        if ($('m-mail')) $('m-mail').hidden = !(mail && DEV_HASHES.indexOf(hex) >= 0);
        // the Audit tab: auditors; it needs the console's permission once (developers have it already)
        auditor = !!dev && AUDIT_HASHES.indexOf(hex) >= 0;
        if ($('m-audit')) $('m-audit').hidden = !auditor || hasDevScope();
      });
    }
  }

  function loadIndex() {
    var R = env === 'test' ? TEST_ROOTS : LIVE_ROOTS, byTag = {}, newest = 0, visible = 0;
    var get = function (tag) { return byTag[tag] || (byTag[tag] = { tag: tag, key: monthKey(tag), main: null, reports: [] }); };
    var mainP = children(R.main, false).then(function (list) {
      visible++;
      var files = htmlFiles(list).sort(function (a, b) { return monthKey(b.name) - monthKey(a.name) || (b.createdTime > a.createdTime ? 1 : -1); });
      files.forEach(function (f) { newest = Math.max(newest, Date.parse(f.createdTime) || 0); });
      // each month opens in the newest file that has it
      return files.reduce(function (p, f) {
        return p.then(function () { return mainMonths(f).then(function (tags) { tags.forEach(function (t) { var x = get(t); if (!x.main) x.main = f; }); }); });
      }, Promise.resolve());
    }).catch(function (e) { if (e.message === 'signin') throw e; });
    var otherP = children(R.other, true).then(function (folders) {
      visible++;
      return Promise.all(folders.filter(function (f) { return monthKey(f.name) >= 0; }).map(function (f) {
        return children(f.id, false).then(function (list) { get(f.name).reports = htmlFiles(list); });
      }));
    }).catch(function (e) { if (e.message === 'signin') throw e; });
    return Promise.all([mainP, otherP]).then(function () {
      months = Object.keys(byTag).map(function (k) { return byTag[k]; }).filter(function (m) { return m.key >= 0; }).sort(function (a, b) { return b.key - a.key; });
      return { visible: visible, newest: newest };
    });
  }

  function renderHome(info) {
    $('loading').hidden = true;
    if (env === 'test' && !info.visible) { note('The test copy is not shared with ' + user.email + '.', true); return; }
    if (!info.visible) { note('The ABANS dashboards have not been shared with ' + user.email + '. Ask office@ableconsulting.in for access.', true); return; }
    if (!months.length) { note(env === 'test' ? 'The test copy has no dashboards yet: press Refresh on the test link first.' : 'No dashboards yet.'); return; }
    $('content').hidden = false;
    var want = ss.getItem('abans_month_' + env);
    selected = months.some(function (m) { return m.tag === want; }) ? want : months[0].tag;
    var box = $('months');
    box.innerHTML = months.map(function (m) { return '<button type="button" role="tab" data-m="' + esc(m.tag) + '">' + esc(m.tag) + '</button>'; }).join('');
    box.onclick = function (e) { var b = e.target.closest('button'); if (b) { selected = b.getAttribute('data-m'); ss.setItem('abans_month_' + env, selected); renderMonth(); } };
    renderMonth();
    if (info.newest) note((env === 'test' ? 'Test copy last refreshed ' : 'Dashboards last refreshed ') + new Date(info.newest).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' (IST).');
  }

  function renderMonth() {
    var m = months.filter(function (x) { return x.tag === selected; })[0];
    Array.prototype.forEach.call($('months').children, function (b) {
      var on = b.getAttribute('data-m') === selected; b.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'center' });
    });
    $('mh').textContent = longMonth(selected);
    var main = $('main');
    main.hidden = !m.main;
    if (m.main) {
      $('main-sub').textContent = 'Payroll, MIS and summaries for ' + selected;
      main.onclick = function (e) { e.preventDefault(); openFile(m.main, (env === 'test' ? 'TEST · ' : '') + 'ABANS Payroll Dashboard · ' + selected, monthEnd(selected)); };
    }
    var reps = m.reports.slice().sort(function (a, b) { return rank(a.name) - rank(b.name) || a.name.localeCompare(b.name); });
    $('rep-h').hidden = !reps.length;
    var list = $('reports');
    list.hidden = !reps.length;
    list.innerHTML = reps.map(function (f, i) {
      var name = f.name.replace(/\.html$/i, '').replace(/\s*-\s*[A-Z][a-z]{2}-\d{2}$/, '');
      var ab = (name.match(/\(([^)]+)\)/) || [])[1] || name.replace(/[^A-Za-z ]/g, '').split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 3);
      return '<button type="button" class="item" data-i="' + i + '"><span class="ic">' + esc(ab.replace(/^MIS-/, 'M')) + '</span><span class="tx">' + esc(name) + '</span><span class="go">›</span></button>';
    }).join('');
    list.onclick = function (e) { var b = e.target.closest('button'); if (b) { var f = reps[Number(b.getAttribute('data-i'))]; openFile(f, (env === 'test' ? 'TEST · ' : '') + f.name.replace(/\.html$/i, ''), ''); } };
    if (!m.main && !reps.length) { list.hidden = false; list.innerHTML = '<div class="empty">Nothing for this month yet.</div>'; }
  }
  function rank(name) { for (var i = 0; i < REPORT_ORDER.length; i++) if (name.indexOf(REPORT_ORDER[i] + ' - ') === 0) return i; return 99; }

  // ------------------------------------------------------------------ live / test copy

  // loads the home screen for the current env (a newer load wins over an older one still running)
  function reload() {
    var seq = ++loadSeq;
    document.body.classList.toggle('is-test', env === 'test');
    $('content').hidden = true; $('loading').hidden = false; note('');
    if ($('r-what')) $('r-what').textContent = env === 'test' ? 'test copy' : 'live';
    Array.prototype.forEach.call(document.querySelectorAll('#env button'), function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-env') === env)); });
    return loadIndex().then(function (info) { if (seq === loadSeq) renderHome(info); }).catch(function (e) {
      if (e.message === 'signin' || seq !== loadSeq) return;
      $('loading').hidden = true;
      note('Could not load the dashboards (' + e.message + '). Pull down or reopen the app to try again.', true);
    });
  }
  function setEnv(e) { if (e === env) return; env = e; ss.setItem('abans_env', e); reload(); }
  // the Live / Test switch appears only for people the test copy's folder is shared with
  // (an older cached page may not have the switch yet: then the app stays on live)
  function probeTest() {
    api(drive('files/' + TEST_ROOTS.main + '?fields=id&supportsAllDrives=true')).then(function () { if ($('env')) $('env').hidden = false; else if (env === 'test') setEnv('live'); })
      .catch(function () { if ($('env')) $('env').hidden = true; if (env === 'test') setEnv('live'); });
  }
  if ($('env')) $('env').addEventListener('click', function (e) { var b = e.target.closest('button[data-env]'); if (b) setEnv(b.getAttribute('data-env')); });
  env = ss.getItem('abans_env') === 'test' ? 'test' : 'live';

  // ------------------------------------------------------------------ Refresh (developers; through the console project)

  // runs the same Refresh as the Refresh page, on live or on the test copy, and shows how it ended
  function refreshNow(target, asked, changes) {
    if (!dev || !$('refresh')) return;
    var st = $('r-st'), go = $('r-go');
    if ($('r-map')) $('r-map').remove();
    function say(t, cls) { st.textContent = t; st.className = 'r-st' + (cls ? ' ' + cls : ''); }
    if (!asked && target === 'live' && !window.confirm('Refresh the LIVE dashboards?\n\nThis rebuilds the dashboards everyone sees from the files on Drive (about 2 minutes). Nothing is written if a check fails.')) return;
    if (!hasDevScope()) { ss.setItem('abans_after', 'refresh:' + target); return signIn(false, true); }
    var t0 = Date.now(), env0 = target;
    go.disabled = true; say('Refreshing ' + (target === 'test' ? 'the test copy' : 'live') + '… about 2 minutes. Keep the app open.');
    function done(r) {
      go.disabled = false;
      if (r.busy) return say('A refresh is already running' + (r.by ? ' (started by ' + r.by + ')' : '') + '. Try again in a few minutes.', 'err');
      if (r.needMap) {
        if (!r.unmapped || !r.unmapped.length) return say('New columns in the files need a JV group (' + r.columns + '). Open the Refresh page in a browser to choose them; nothing was changed.', 'err');
        say('Nothing was changed yet: ' + r.unmapped.length + ' new column' + (r.unmapped.length > 1 ? 's need' : ' needs') + ' a JV group (Grouped Payroll JV Summary, MIS-02). Choose one for each, then Save and refresh.', 'err');
        return askMap(r, target);
      }
      if (r.error) return say('Refresh failed: ' + r.error, 'err');
      say('Refresh done: all checks passed · ' + r.written + ' files written · ' + r.seconds + ' s.', 'ok');
      fileCache = {};
      if (env === env0) reload().then(function () { say('Refresh done: all checks passed · ' + r.written + ' files written · ' + r.seconds + ' s.', 'ok'); });
    }
    function poll() {
      if (Date.now() - t0 > 9 * 60000) { go.disabled = false; return say('No answer after 9 minutes. Open the Refresh page in a browser to see how it ended.', 'err'); }
      setTimeout(function () {
        dev.run('devRefreshState', [target]).then(function (r) {
          if (r && !r.running && r.done && Date.parse(r.done) >= t0 - 5000) done(r); else poll();
        }).catch(function (e) { if (e.message === 'signin') return; poll(); });
      }, 10000);
    }
    dev.run('devRefresh', changes ? [target, changes] : [target]).then(function (r) { if (r && r.running && !r.busy) poll(); else done(r || {}); })
      .catch(function (e) { if (e.message === 'signin') return; if (/HTTP 5\d\d|timed? ?out|deadline/i.test(e.message)) return poll(); go.disabled = false; say('Refresh failed: ' + e.message, 'err'); });
  }
  if ($('r-go')) $('r-go').addEventListener('click', function () { refreshNow(env); });

  // new columns with no JV group: one row each (amount in the latest month, a group of the same side, or a new group);
  // the Refresh app accepts groups only for the columns it just asked for, saves them with who chose them, then refreshes
  function askMap(r, target) {
    var inr = function (n) { return (+n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }); };
    var box = document.createElement('div'); box.className = 'r-map'; box.id = 'r-map';
    box.innerHTML = '<p class="r-mh">Map ' + r.unmapped.length + ' column' + (r.unmapped.length > 1 ? 's' : '') + ' to JV groups · ' + (target === 'test' ? 'test copy' : 'live') + '</p>' +
      '<p class="r-mn">' + (target === 'test' ? 'Saved in the test copy only: the live Refresh asks again.' : 'Saved for everyone; asked only once.') + ' A Debit column goes in a Debit group, a Credit column in a Credit group.</p>' +
      r.unmapped.map(function (u, i) {
        var opts = (r.groups || []).filter(function (g) { return g.side === u.side; }).sort(function (a, b) { return a.order - b.order; })
          .map(function (g) { return '<option' + (g.name === u.current ? ' selected' : '') + '>' + esc(g.name) + '</option>'; }).join('');
        return '<div class="r-row" data-i="' + i + '"><b>' + esc(u.col) + '</b><small>' + (u.side === 'Debit' ? 'Gross(A) component · Debit' : 'Total Deductions(C) component · Credit') +
          ' · ' + esc(r.latest || '') + ': ₹' + inr(u.amount) + '</small>' +
          '<select aria-label="Group for ' + esc(u.col) + '"><option value="">Choose a group…</option>' + opts + '<option value="__new">+ New group…</option></select></div>';
      }).join('') +
      '<div class="r-mf"><span id="r-left"></span><button type="button" id="r-cancel" class="o">Cancel</button><button type="button" id="r-save" disabled>Save and refresh</button></div>';
    $('refresh').appendChild(box);
    function val(row) { var s = row.querySelector('select'), n = row.querySelector('input'); return s.value === '__new' ? (n ? n.value.trim() : '') : s.value; }
    function upd() {
      var left = 0; Array.prototype.forEach.call(box.querySelectorAll('.r-row'), function (row) { if (!val(row)) left++; });
      $('r-left').textContent = left ? left + ' left' : 'All chosen'; $('r-save').disabled = !!left;
    }
    box.addEventListener('change', function (e) {
      var s = e.target.closest('select'); if (!s) return;
      var row = s.parentNode, n = row.querySelector('input');
      if (s.value === '__new') { if (!n) { row.insertAdjacentHTML('beforeend', '<input maxlength="60" placeholder="New group name" aria-label="New group name">'); n = row.querySelector('input'); } n.focus(); }
      else if (n) n.remove();
      upd();
    });
    box.addEventListener('input', upd);
    $('r-cancel').addEventListener('click', function () { box.remove(); $('r-st').textContent = 'Not refreshed: the new columns still need a JV group.'; });
    $('r-save').addEventListener('click', function () {
      var ch = Array.prototype.map.call(box.querySelectorAll('.r-row'), function (row) { var u = r.unmapped[+row.getAttribute('data-i')]; return { col: u.col, group: val(row), side: u.side }; });
      refreshNow(target, true, ch);
    });
    upd(); var f = box.querySelector('select'); if (f) f.focus();
  }

  // ------------------------------------------------------------------ a dashboard

  function openFile(f, title, month) {
    show('s-view');
    $('v-title').textContent = title;
    $('frame').hidden = true; $('v-loading').hidden = false;
    $('v-msg').textContent = 'Opening' + (f.size ? ' (' + (Number(f.size) / 1048576).toFixed(1) + ' MB)' : '') + '…';
    history.pushState({ v: 1 }, '', REDIRECT + '#view');
    viewEnv = env;
    content(f.id).then(function (html) {
      return withAudit(html).then(null, function () { return html; }); // the dashboard opens even if the Audit tab cannot be added
    }).then(function (html) {
      if ($('s-view').hidden) return;
      if (month) html = html.replace(/<head>/i, '<head><script>window.ABANS_MONTH=' + JSON.stringify(month) + ';</script>');
      var fr = $('frame');
      fr.srcdoc = html;
      fr.hidden = false; $('v-loading').hidden = true;
    }).catch(function (e) {
      if (e.message === 'signin') return;
      $('v-msg').textContent = e.status === 404 ? 'This dashboard is not shared with you.' : 'Could not open this dashboard (' + e.message + ').';
      $('v-loading').querySelector('.spin').hidden = true;
    });
  }
  // ------------------------------------------------------------------ the Audit tab (auditors only)
  // Its page code comes from the console project (devAuditUi, auditors only): it is not in this app's public files. In the
  // dashboard's frame, a stand-in for google.script.run passes each Audit tab request here; the app sends it on with the
  // person's own sign-in (devAudit, live or test copy) and passes the answer back. The frame never sees the sign-in.
  var AUDIT_BRIDGE = '(function(){var n=0,W={};window.addEventListener("message",function(e){var d=e.data;if(e.source!==parent||!d||!d.abansAuditReply)return;var w=W[d.id];if(!w)return;delete W[d.id];' +
    'if(d.ok){if(w.ok)w.ok(d.result);}else if(w.bad)w.bad(new Error(d.error));});function R(){var ok,bad,r={withSuccessHandler:function(f){ok=f;return r;},withFailureHandler:function(f){bad=f;return r;},' +
    'auditCall:function(a,o){var id=++n;W[id]={ok:ok,bad:bad};parent.postMessage({abansAudit:1,id:id,action:a,o:o},"*");}};return r;}window.google=window.google||{};google.script={get run(){return R();}};})();';
  function withAudit(html) {
    if (!auditor || !dev || !hasDevScope() || !/<script id="abans-meta"/.test(html)) return Promise.resolve(html);
    if (!auditUi) auditUi = dev.run('devAuditUi', []).catch(function (e) { auditUi = null; throw e; });
    return auditUi.then(function (u) {
      var cfg = { me: u.me, app: true };
      var js = String(u.js).replace(/<\/(script)/gi, '<\\/$1'), css = String(u.css).replace(/<\/(style)/gi, '<\\/$1');
      return html.replace(/<head>/i, function () {
        return '<head><style>' + css + '</style><script>window.ABANS_AUDIT=' + JSON.stringify(cfg).replace(/</g, '\\u003c') + ';</script><script>' + AUDIT_BRIDGE + '</script><script>' + js + '</script>';
      });
    });
  }
  window.addEventListener('message', function (e) {
    var fr = $('frame'), d = e.data;
    if (!fr || e.source !== fr.contentWindow || !d || d.abansAudit !== 1 || !dev) return;
    var reply = function (m) { m.abansAuditReply = 1; m.id = d.id; if (fr.contentWindow) fr.contentWindow.postMessage(m, '*'); };
    dev.run('devAudit', [viewEnv, String(d.action || ''), d.o || {}]).then(function (r) { reply({ ok: true, result: r }); },
      function (err) { reply({ ok: false, error: err.message === 'signin' ? 'Sign in again, then try again.' : err.message }); });
  });
  function turnOnAudit() { $('menu').hidden = true; signIn(false, true); }

  // ------------------------------------------------------------------ developer console (dev.js)

  function hasDevScope() { return (ss.getItem('abans_scope') || '').indexOf(DEV_SCOPE) >= 0; }
  function hasMailScope() { var g = ss.getItem('abans_scope') || ''; return MAIL_SCOPE.split(' ').every(function (x) { return g.indexOf(x) >= 0; }); }
  var dev = CONSOLE_ID && window.ABANS_DEV ? window.ABANS_DEV({
    id: CONSOLE_ID, esc: esc, $: $,
    openEnv: function (e) { history.back(); setEnv(e); window.scrollTo(0, 0); }, // console Home: live / test copy inside the app
    token: function () { return token; },
    needScope: function () { ss.setItem('abans_after', 'dev'); signIn(false, true); },
    signinAgain: function () { ss.removeItem('abans_token'); ss.setItem('abans_after', 'dev'); signIn(true); }
  }) : null;
  var mail = dev && window.ABANS_MAIL ? window.ABANS_MAIL({
    esc: esc, $: $,
    token: function () { return token; },
    me: function () { return user ? String(user.email).toLowerCase() : ''; },
    owner: MAIL_USER,
    run: function (fn, args) { return dev.run(fn, args); },
    refreshLive: function () { history.back(); setEnv('live'); setTimeout(function () { refreshNow('live'); }, 300); },
    needScope: function () { ss.setItem('abans_after', 'mail'); signIn(false, true, true); },
    signinAgain: function () { ss.removeItem('abans_token'); ss.setItem('abans_after', 'mail'); signIn(true); }
  }) : null;
  function openMail() {
    $('menu').hidden = true;
    if (!hasMailScope() || !hasDevScope()) { ss.setItem('abans_after', 'mail'); return signIn(false, true, true); } // one-time Google permission
    show('s-mail');
    history.pushState({ m: 1 }, '', REDIRECT + '#mail');
    mail.open();
  }
  function openDev() {
    $('menu').hidden = true;
    if (!hasDevScope()) { ss.setItem('abans_after', 'dev'); return signIn(false, true); } // one-time Google permission for the console
    show('s-dev');
    history.pushState({ d: 1 }, '', REDIRECT + '#dev');
    dev.open();
  }

  function closeView() { $('frame').srcdoc = ''; $('frame').hidden = true; $('v-loading').querySelector('.spin').hidden = false; show('s-home'); }

  // ------------------------------------------------------------------ start

  $('google').addEventListener('click', function () { signIn(false); });
  $('me').addEventListener('click', function (e) { e.stopPropagation(); $('menu').hidden = !$('menu').hidden; });
  document.addEventListener('click', function (e) { if (!$('menu').hidden && !$('menu').contains(e.target)) $('menu').hidden = true; });
  $('m-out').addEventListener('click', signOut);
  $('back').addEventListener('click', function () { history.back(); });
  $('d-back').addEventListener('click', function () { history.back(); });
  if ($('mb-back')) $('mb-back').addEventListener('click', function () { history.back(); });
  if ($('m-mail')) $('m-mail').addEventListener('click', function (e) { e.preventDefault(); if (mail) openMail(); });
  if ($('m-audit')) $('m-audit').addEventListener('click', function (e) { e.preventDefault(); turnOnAudit(); });
  $('m-dev').addEventListener('click', function (e) { if (dev) { e.preventDefault(); openDev(); } });
  window.addEventListener('popstate', function () { if (!$('s-view').hidden) closeView(); else if (!$('s-dev').hidden || ($('s-mail') && !$('s-mail').hidden)) show('s-home'); });

  function start() {
    var back = takeRedirect();
    if (back && back.error) {
      ss.removeItem('abans_token');
      if (back.error === 'state') return signinScreen('Sign-in did not finish. Please try again.', true);
      if (back.error === 'access_denied') return signinScreen('Sign-in was cancelled.');
      return signinScreen(); // e.g. silent sign-in needs the account chooser: just show the button
    }
    token = ss.getItem('abans_token') || '';
    if (!token || Number(ss.getItem('abans_exp') || 0) < Date.now() + 60000) {
      token = '';
      // signed in before: go back through Google without a click (comes straight back when still signed in)
      if (CLIENT_ID && ls.getItem('abans_email') && !back) return signIn(true);
      return signinScreen();
    }
    show('s-home');
    var after = ss.getItem('abans_after'); ss.removeItem('abans_after');
    loadUser().then(function () {
      greet(); if (after === 'dev' && dev && hasDevScope()) openDev(); if (after === 'mail' && mail && hasMailScope()) openMail(); probeTest(); reload();
      // back from Google's permission screen for a Refresh: run it (live was already confirmed before leaving)
      var rm = /^refresh:(live|test)$/.exec(after || ''); if (rm && dev && hasDevScope()) refreshNow(rm[1], true);
    }).catch(function (e) {
      if (e.message === 'signin') return;
      $('loading').hidden = true;
      note('Could not load the dashboards (' + e.message + '). Pull down or reopen the app to try again.', true);
    });
  }
  start();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
