// ABANS Payroll app – "Rajat's mail": the monthly source files, from mail to the test copy and on to live.
// office@ and Jenil (the developers). Rajat mails Jenil; his Gmail forwards it to office@, so either mailbox has it. Follows the runbook in
// ableconsulting/abans-payroll-code README, "Monthly source files from mail":
//   0. staged files: keep, or move to superseded;
//   1-3. new attachments from rajat.dhanki@ (only his mail counts), in time order; the approver picks where each goes; the app
//        stages them in 0.Test/Incoming/<Mmm-yy>/ (a file created while Jenil is signed in is handed to office@ at once, so office@ owns every file);
//   4. the month's manifest and pull request "<Mmm-yy> source files" (through the console project; no salary data);
//      an attachment already kept on Drive (same name and size, saved after the mail; one file per attachment) is not asked
//      again ("Show them" lists them); old or unneeded ones
//      can be "marked done" (candidates/done.json, pull request "Attachments marked done") without staging anything;
//   5. the approver refreshes the test copy and checks it;
//   6. "Good to go": copy to the live month folder (an older live file of the same pay group goes to Archive first), record it,
//      merge once the checks pass, Refresh live, and move the staged month into superseded.
// Nothing is ever deleted: replaced files are moved, never trashed.
(function () {
  'use strict';
  window.ABANS_MAIL = function (ctx) {
    // ctx: { token(), esc, $, run(fn, args) (console project), refreshLive(), me() }
    var esc = ctx.esc, $ = ctx.$;
    var SENDER = 'rajat.dhanki@ableconsulting.in';
    var STAGING = '1GIP4qLOmxbbwfM2gw_NtKxwe_8kusN-H';   // 0.Test/Incoming (config/test.json "staging")
    var PROJECT = '14m-54BQxIycjjsPw-Sg23wYuXgkKS0Qo';   // ABANS Project (live month folders)
    var ARCHIVE = '1TUj2NPRejr9Wz7r2g1ap-qv9LQ09CuyA';   // ABANS Project/Archive
    var FOLDER = 'application/vnd.google-apps.folder';
    var GROUPS = [{ g: 'Default', p: '1. Default', k: 'default' }, { g: 'AFSL IFSC', p: '2. AFSL IFSC', k: 'afsl' }, { g: 'AGB IFSC', p: '3. AGB IFSC', k: 'agb' }];
    var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var CHOICES = [['', 'Choose where it goes…']].concat(
      GROUPS.map(function (x) { return ['out:' + x.g, 'Output file · ' + x.g]; }),
      GROUPS.map(function (x) { return ['loan:' + x.g, 'Loan file · ' + x.g]; }),
      [['input', 'Input file (new)'], ['input-replace', 'Input file (replaces the staged one)'], ['support', 'Supporting documents'], ['ignore', 'Ignore']]);
    var S = { staged: [], items: [], sources: {}, busy: false, pick: {} };

    // ---------------------------------------------------------------- Google APIs
    function http(method, url, body, raw) {
      var h = { Authorization: 'Bearer ' + ctx.token() };
      var o = { method: method, headers: h };
      if (body !== undefined && !raw) { h['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
      if (raw) { o.body = body; if (raw !== true) h['Content-Type'] = raw; }
      return fetch(url, o).then(function (r) {
        if (r.status === 401) { ctx.signinAgain(); throw new Error('signin'); }
        if (r.status === 403) return r.json().catch(function () { return {}; }).then(function (j) {
          var m = (j.error && j.error.message) || 'HTTP 403';
          if (/scope|insufficient/i.test(m)) { ctx.needScope(); throw new Error('signin'); }
          throw new Error(m);
        });
        if (!r.ok) return r.text().then(function (t) { var m = ''; try { m = JSON.parse(t).error.message; } catch (e) {} throw new Error('HTTP ' + r.status + (m ? ' ' + m : '')); });
        return r.status === 204 ? {} : r.json();
      });
    }
    var D = 'https://www.googleapis.com/drive/v3/', G = 'https://gmail.googleapis.com/gmail/v1/users/me/';
    function list(q, fields) {
      var out = [];
      function page(tok) {
        return http('GET', D + 'files?pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,files(' + (fields || 'id,name,mimeType,createdTime,parents,size') + ')&q=' +
          encodeURIComponent(q + ' and trashed=false') + (tok ? '&pageToken=' + encodeURIComponent(tok) : '')).then(function (r) {
          out = out.concat(r.files || []); return r.nextPageToken ? page(r.nextPageToken) : out;
        });
      }
      return page('');
    }
    function kids(parent) { return list("'" + parent + "' in parents"); }
    function folder(parent, name, create) {
      return list("'" + parent + "' in parents and mimeType='" + FOLDER + "' and name='" + name.replace(/'/g, "\\'") + "'").then(function (f) {
        if (f.length) return f[0].id;
        if (!create) return '';
        return http('POST', D + 'files?supportsAllDrives=true&fields=id', { name: name, mimeType: FOLDER, parents: [parent] }).then(own).then(function (x) { return x.id; });
      });
    }
    // Can the signed-in person move these files? (Signed in as Jenil, a file owned by office@ may refuse.) Checked before
    // anything is changed, so a refused move never leaves a step half done.
    function canMove(ids) {
      return Promise.all(ids.map(function (id) { return http('GET', D + 'files/' + id + '?supportsAllDrives=true&fields=id,name,capabilities(canMoveItemWithinDrive)'); })).then(function (fs) {
        var no = fs.filter(function (f) { return f.capabilities && f.capabilities.canMoveItemWithinDrive === false; });
        if (no.length) throw new Error('Google Drive does not let ' + ctx.me() + ' move ' + no.map(function (f) { return f.name; }).join(', ') + '. Nothing was changed. Sign in as ' + ctx.owner + ', or ask the owner of the file for access.');
      });
    }
    function move(id, from, to, name) {
      return http('PATCH', D + 'files/' + id + '?supportsAllDrives=true&addParents=' + to + '&removeParents=' + from + '&fields=id', name ? { name: name } : {});
    }
    function copy(id, parent, name) { return http('POST', D + 'files/' + id + '/copy?supportsAllDrives=true&fields=id,name', { name: name, parents: [parent] }).then(own); }
    function upload(parent, name, mime, bytes) {
      return fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name', {
        method: 'POST', headers: { Authorization: 'Bearer ' + ctx.token(), 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime || 'application/octet-stream' },
        body: JSON.stringify({ name: name, parents: [parent] })
      }).then(function (r) {
        if (!r.ok) throw new Error('Drive upload: HTTP ' + r.status);
        return fetch(r.headers.get('Location'), { method: 'PUT', headers: { 'Content-Type': mime || 'application/octet-stream' }, body: bytes });
      }).then(function (r) { if (!r.ok) throw new Error('Drive upload: HTTP ' + r.status); return r.json(); }).then(own);
    }
    // Everything under ABANS Project must stay owned by the account Refresh runs as. When someone else (Jenil) is signed in,
    // each folder and file this screen creates is handed to that account straight away (same Workspace domain: immediate).
    function own(x) {
      var id = x && (x.id || x);
      if (!id || !ctx.owner || ctx.me() === ctx.owner) return Promise.resolve(x);
      return http('POST', D + 'files/' + id + '/permissions?transferOwnership=true&supportsAllDrives=true&sendNotificationEmail=false&fields=id',
        { role: 'owner', type: 'user', emailAddress: ctx.owner }).then(function () { return x; }, function (e) {
        throw new Error('Could not make ' + ctx.owner + ' the owner of a new file (' + e.message + '). Ask office@ to check the file in Drive.');
      });
    }
    function b64bytes(s) { var b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/')); var u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }

    // ---------------------------------------------------------------- names and months
    function ist(ms) {
      var d = new Date(Number(ms) + 330 * 60000);
      return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2) + ' ' + ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
    }
    function monthIn(name) {
      var m = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s_.\-']*(?:20)?(\d{2})(?!\d)/i.exec(name || '');
      return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1, 3).toLowerCase() + '-' + m[2] : '';
    }
    function mailMonth(ms) { var d = new Date(Number(ms) + 330 * 60000); return MON[d.getUTCMonth()] + '-' + String(d.getUTCFullYear()).slice(2); }
    function key(tag) { var m = /^([A-Z][a-z]{2})-(\d{2})$/.exec(tag || ''); return m ? (2000 + Number(m[2])) * 12 + MON.indexOf(m[1]) : -1; }
    function liveFolderName(tag) { return (key(tag) - (2026 * 12 + 3)) + '.' + tag; } // n = months since Apr-26 (May-26 = 1)
    function group(name) { var n = String(name).toLowerCase(); return GROUPS.filter(function (x) { return n.indexOf(x.k) >= 0; }); }
    function suggest(a) {
      var n = a.name.toLowerCase(), gs = group(n), ext = (/\.[a-z0-9]+$/.exec(n) || [''])[0];
      if (a.unverified) return 'ignore';
      if (/ctc/.test(n)) return 'ignore';
      if (/^image\//.test(a.mime) || /\.(png|jpe?g|gif)$/.test(n)) return 'ignore';
      if (/loan emi/.test(n) && gs.length === 1) return 'loan:' + gs[0].g;
      if (/payregister/.test(n) && gs.length === 1 && /\.xls[xm]$/.test(ext)) return 'out:' + gs[0].g;
      if (/payroll info/.test(n)) return 'input';
      if (ext === '.zip') return 'support';
      return '';
    }
    function prefixOf(choice) { var p = choice.split(':'), g = GROUPS.filter(function (x) { return x.g === p[1]; })[0]; return g ? g.p + (p[0] === 'loan' ? ' Loan' : '') : ''; }
    // what is wrong with a choice (empty = fine)
    function problem(it, all) {
      var c = it.choice;
      if (!c) return 'Choose where it goes.';
      if (c === 'ignore') return '';
      if (it.unverified) return 'Google could not confirm that Rajat sent this mail: leave it on Ignore and ask him to send it again.';
      if (key(it.month) < 0) return 'Month must look like Nov-26.';
      if (c === 'input-replace') {
        var r = replacedInputs(it);
        if (r.length !== 1) return (r.length ? 'More than one' : 'No') + ' staged input file in ' + it.month + ' matches its pay group: press Supersede on the old one above, then choose Input file (new).';
      }
      if (/^(out|loan):/.test(c)) {
        if (!/\.xls[xm]$/i.test(it.name)) return 'Only .xlsx / .xlsm can be read: ask Rajat for .xlsx.';
        if (monthIn(it.name) !== it.month) return 'The file name must carry ' + it.month + ' (Refresh reads the month from it): ask Rajat to resend it named with the month.';
        var twin = all.filter(function (x) { return x !== it && x.choice === c && x.month === it.month; });
        if (twin.length) return 'Two files chosen for the same pay group and month: keep one, ignore the other.';
      }
      return '';
    }

    // ---------------------------------------------------------------- read: staged files, Rajat's mail, manifests
    // Every file already kept on Drive: live month folders (all their subfolders), Archive and 0.Test/Incoming (with superseded).
    // An attachment counts as handled when a file there has its original name (a staged "1. Default - " prefix removed),
    // exactly its size, and was made after the mail was sent (so a corrected file re-sent under the same name still shows).
    function walk(id, depth) {
      return list("'" + id + "' in parents", 'id,name,mimeType,createdTime,size').then(function (fs) {
        var files = fs.filter(function (f) { return f.mimeType !== FOLDER; });
        if (depth <= 0) return files;
        return Promise.all(fs.filter(function (f) { return f.mimeType === FOLDER; }).map(function (f) { return walk(f.id, depth - 1); }))
          .then(function (more) { return files.concat.apply(files, more); });
      });
    }
    function loadDrive() {
      return kids(PROJECT).then(function (top) {
        var roots = top.filter(function (f) { return f.mimeType === FOLDER && /^\d+\.[A-Z][a-z]{2}-\d{2}$/.test(f.name); }).map(function (f) { return f.id; }).concat([ARCHIVE, STAGING]);
        return Promise.all(roots.map(function (r) { return walk(r, 3); })).then(function (all) { all.liveCount = roots.length - 2; return all; });
      }).then(function (all) {
        var by = {}, liveNewest = 0;
        all.forEach(function (files, i) {
          files.forEach(function (f) {
            var n = String(f.name).replace(/^\d\. (Default|AFSL IFSC|AGB IFSC)( Loan)? - /, ''), made = Date.parse(f.createdTime);
            (by[n] = by[n] || []).push({ size: Number(f.size), made: made });
            if (i < all.liveCount && /\.(xlsx|xlsm|xls|csv)$/i.test(f.name) && made > liveNewest) liveNewest = made; // a payroll file in a live month folder
          });
        });
        return { by: by, liveNewest: liveNewest };
      });
    }
    // Which attachments Drive already has. One Drive file accounts for one attachment only: the newest attachment takes the
    // earliest file saved after it, so of two different files sent under the same name and size, one still shows.
    function splitOnDrive(items, by) {
      var used = [], hidden = [], shown = [];
      items.slice().sort(function (a, b) { return b.ms - a.ms; }).forEach(function (it) {
        var best = null;
        (by[it.name] || []).forEach(function (f) { if (used.indexOf(f) < 0 && f.size === Number(it.size) && f.made >= it.ms - 5 * 60000 && (!best || f.made < best.made)) best = f; });
        if (best) { used.push(best); hidden.push(it); } else shown.push(it);
      });
      var byMs = function (a, b) { return a.ms - b.ms; };
      return { shown: shown.sort(byMs), hidden: hidden.sort(byMs) };
    }
    function loadStaged() {
      return kids(STAGING).then(function (months) {
        months = months.filter(function (f) { return f.mimeType === FOLDER && key(f.name) >= 0; });
        return Promise.all(months.map(function (m) {
          return kids(m.id).then(function (inside) {
            var files = [], subs = [];
            inside.forEach(function (f) { if (f.mimeType === FOLDER) { if (f.name !== 'superseded') subs.push(f); } else files.push({ f: f, where: m.name, parent: m.id, month: m.name, monthId: m.id }); });
            return Promise.all(subs.map(function (s) {
              return kids(s.id).then(function (x) { x.forEach(function (f) { if (f.mimeType !== FOLDER) files.push({ f: f, where: m.name + '/' + s.name, parent: s.id, month: m.name, monthId: m.id }); }); });
            })).then(function () { return files; });
          });
        })).then(function (all) { return [].concat.apply([], all).sort(function (a, b) { return a.f.createdTime < b.f.createdTime ? -1 : 1; }); });
      });
    }
    function from(hs) { var f = (hs || []).filter(function (h) { return /^from$/i.test(h.name); })[0]; var m = /<([^>]+)>/.exec(f ? f.value : ''); return String(m ? m[1] : f ? f.value : '').trim().toLowerCase(); }
    function head(hs, n) { var f = (hs || []).filter(function (h) { return h.name.toLowerCase() === n; })[0]; return f ? f.value : ''; }
    function parts(p, out) { out = out || []; if (p.filename && p.body && p.body.attachmentId) out.push(p); (p.parts || []).forEach(function (q) { parts(q, out); }); return out; }
    // Google's own sender check of a mail that came from outside (Authentication-Results). A mail inside the company may
    // carry none: that is fine. A mail whose check failed (DMARC fail, or neither SPF nor DKIM passed) is not trusted.
    function verified(hs) {
      return (hs || []).filter(function (h) { return h.name.toLowerCase() === 'authentication-results'; }).every(function (h) {
        var v = String(h.value).toLowerCase();
        return !/dmarc=fail/.test(v) && (/dkim=pass/.test(v) || /spf=pass/.test(v));
      });
    }
    function loadMail(since) {
      // every thread with mail from Rajat since the given time, all pages, each read in full (a later reply in an older thread counts too)
      var q = encodeURIComponent('from:' + SENDER + ' after:' + Math.floor(since / 1000)), ids = [];
      function page(tok) {
        return http('GET', G + 'threads?maxResults=100&q=' + q + (tok ? '&pageToken=' + encodeURIComponent(tok) : '')).then(function (r) {
          (r.threads || []).forEach(function (t) { ids.push(t.id); });
          return r.nextPageToken && ids.length < 1000 ? page(r.nextPageToken) : null;
        });
      }
      return page('').then(function () {
        return Promise.all(ids.map(function (id) { return http('GET', G + 'threads/' + id + '?format=full'); }));
      }).then(function (threads) {
        var items = [], others = 0, last = 0;
        threads.forEach(function (t) {
          (t.messages || []).forEach(function (m) {
            var hs = m.payload && m.payload.headers, ps = parts(m.payload || {});
            var sent = Date.parse(head(hs, 'date')) || Number(m.internalDate); // Rajat's send time: the same in Jenil's mailbox and in the copy forwarded to office@
            if (from(hs) === SENDER && sent > last) last = sent;
            if (!ps.length) return;
            if (from(hs) !== SENDER) { others += ps.length; return; } // only Rajat's own mail counts (a forward by anyone else does not)
            var ok = verified(hs);
            ps.forEach(function (p) {
              items.push({ mail: m.id, ms: sent, received: ist(sent), subject: head(hs, 'subject'), name: p.filename, mime: p.mimeType, size: p.body.size, att: p.body.attachmentId, unverified: !ok });
            });
          });
        });
        return { items: items.sort(function (a, b) { return a.ms - b.ms; }), others: others, last: last, threads: ids.length };
      });
    }
    // When the newest live month went live, from the manifests' status ("LIVE 04-12-26 …" or "live (good to go 28-11-26 IST)")
    function lastLive(sources) {
      var best = 0, tag = '';
      Object.keys(sources).forEach(function (k) {
        var st = String(sources[k].status || ''), m = /live[^0-9]*?(\d{2})-(\d{2})-(\d{2})/i.exec(st);
        if (!/^\d{4}-\d{2}$/.test(k) || !m) return;
        var ms = Date.UTC(2000 + Number(m[3]), Number(m[2]) - 1, Number(m[1])) - 330 * 60000;
        if (ms > best) { best = ms; tag = sources[k].month || k; }
      });
      return { ms: best, month: tag };
    }

    // ---------------------------------------------------------------- screen
    function say(t, ok) { $('ml-msg').innerHTML = t ? '<div class="dmsg ' + (ok ? 'ok' : 'err') + '">' + esc(t) + '</div>' : ''; if (t) window.scrollTo(0, 0); }
    function busy(on, t) { S.busy = on; $('ml-out').style.opacity = on ? '.55' : ''; $('ml-prog').textContent = on ? (t || 'Working…') : ''; Array.prototype.forEach.call(document.querySelectorAll('#ml-out button, #ml-out select, #ml-out input'), function (b) { b.disabled = on; }); }
    function prog(t) { $('ml-prog').textContent = t; }
    function fail(e) { busy(false); if (e && e.message === 'signin') return; say(String(e && e.message || e)); }

    // A staged file is a duplicate when an earlier staged file in the same folder has the same name and the same size.
    function dupOf(x) {
      if (!x.f.size) return null;
      for (var i = 0; i < S.staged.length; i++) { var y = S.staged[i];
        if (y === x) return null;
        if (y.parent === x.parent && y.f.name === x.f.name && y.f.size === x.f.size && y.f.createdTime <= x.f.createdTime) return y; }
      return null;
    }
    function picked() { return S.staged.filter(function (x) { return S.pick[x.f.id]; }); }
    function supersedeSelected() {
      var xs = picked(); if (!xs.length) return;
      if (!window.confirm('Move these ' + xs.length + ' file(s) to superseded? They are kept, not deleted.\n\n' + xs.map(function (x) { return x.where + '/' + x.f.name + ' (staged ' + ist(Date.parse(x.f.createdTime)) + ')'; }).join('\n'))) return;
      busy(true, 'Checking Drive…');
      var sups = {}, done = 0, failed = [];
      canMove(xs.map(function (x) { return x.f.id; })).then(function () {
        return xs.reduce(function (q, x) { return q.then(function () {
          prog('Moving ' + (done + 1) + ' of ' + xs.length + ': ' + x.f.name + '…');
          return (sups[x.monthId] ? Promise.resolve(sups[x.monthId]) : folder(x.monthId, 'superseded', true).then(function (id) { sups[x.monthId] = id; return id; }))
            .then(function (sup) { return move(x.f.id, x.parent, sup); }).then(function () { done++; delete S.pick[x.f.id]; })
            // one file failing does not stop the others; each failure is named at the end
            .catch(function (e) { if (e && e.message === 'signin') throw e; failed.push(x.f.name + ': ' + String(e && e.message || e)); });
        }); }, Promise.resolve());
      }).then(function () {
        busy(false);
        if (failed.length) say('Moved ' + done + ' of ' + xs.length + ' file(s) to superseded. Not moved (still ticked, press Supersede selected again): ' + failed.join(' · '));
        else say('Moved ' + done + ' file(s) to superseded.', true);
        return load(true);
      }).catch(function (e) { if (done) { busy(false); say('Moved ' + done + ' of ' + xs.length + ' before an error: ' + String(e && e.message || e)); return load(true); } fail(e); });
    }

    function render() {
      var h = '';
      // step 0
      h += '<div class="card"><h3>1 · Already staged (test copy)</h3>' + (S.staged.length ? '<p class="mut">Everything in 0.Test/Incoming. Keep it, or move it to superseded (kept, not deleted).</p>' + S.staged.map(function (x, i) {
        return '<div class="row"><input type="checkbox" class="tick" data-pk="' + i + '"' + (S.pick[x.f.id] ? ' checked' : '') + ' aria-label="Select ' + esc(x.f.name) + '"><span class="t"><b>' + esc(x.f.name) + '</b><small>' + esc(x.where) + ' · staged ' + esc(ist(Date.parse(x.f.createdTime))) + (dupOf(x) ? ' · <span class="bad">duplicate of the copy staged ' + esc(ist(Date.parse(dupOf(x).f.createdTime))) + '</span>' : '') + '</small></span><button class="btn o sm" data-sup="' + i + '">Supersede</button></div>';
      }).join('') + (function () { var n = picked().length, d = S.staged.filter(dupOf).length;
        return '<div class="acts">' + (d ? '<button class="btn o sm" id="m-dups">Tick the ' + d + ' duplicate' + (d > 1 ? 's' : '') + '</button>' : '') + (n ? '<button class="btn o sm" id="m-none">Clear ticks</button>' : '') + '</div>' +
          '<button class="btn wide" id="m-supsel"' + (n ? '' : ' disabled') + '>Supersede selected (' + n + ')</button>'; })() : '<p class="mut">Nothing staged.</p>') + '</div>';
      // steps 1-3
      var fresh = S.items.filter(function (x) { return !x.done; }), DAY = 86400000;
      if (S.liveOk >= 0 && S.liveNewest > S.liveOk) h = '<div class="card warn"><b>Live is not refreshed.</b><p class="mut">A payroll file in the live folders (saved ' + esc(ist(S.liveNewest)) + ') is newer than the last live Refresh' + (S.liveOk ? ' (' + esc(ist(S.liveOk)) + ')' : '') + '. The live dashboards still show the old data.</p><button class="btn danger" id="m-refresh">Refresh live now</button></div>' + h;
      h += '<div class="card"><h3>2 · New from Rajat</h3>';
      h += '<p class="mut">Mail read since ' + esc(ist(S.since).slice(0, 10)) + (S.live.ms ? ' (30 days before ' + esc(S.live.month) + ' went live, at least 70 days)' : '') + '. Last mail from Rajat: ' + (S.lastMail ? esc(ist(S.lastMail)) + ' IST' : 'none') + '.</p>';
      if (!S.live.ms) h += '<p class="bad">No month is recorded as live, so only the last 70 days are read.</p>';
      if (!S.lastMail || Date.now() - S.lastMail > 35 * DAY) h += '<p class="bad">No mail from Rajat for ' + (S.lastMail ? Math.floor((Date.now() - S.lastMail) / DAY) + ' days' : 'the whole period') + '. If he has sent files, check the forwarding filter in Jenil\'s Gmail.</p>';
      if (S.others) h += '<p class="mut">' + S.others + ' attachment(s) in the same threads came from someone else: ignored (only ' + SENDER + ' counts).</p>';
      if (S.onDrive) h += '<p class="mut">' + S.onDrive + ' attachment(s) already on Drive (same name and size, saved after the mail): not shown. <button class="lnk" id="m-showd">Show them</button></p>';
      h += fresh.length ? '<p class="mut">In time order. Pick where each goes; Stage puts them in the test copy\'s Incoming folder and updates the month\'s pull request.</p>' + fresh.map(function (it) {
        var i = S.items.indexOf(it), pb = problem(it, fresh), rep = replaces(it);
        return '<div class="att"><b>' + esc(it.name) + '</b><small>' + esc(it.received) + ' IST · ' + esc(it.subject) + ' · ' + Math.round(it.size / 1024) + ' KB' + (it.fromDrive ? ' · was hidden: Drive has a file of this name and size' : '') + '</small>' +
          (it.unverified ? '<small class="bad">Google could not confirm that Rajat sent this mail (sender check failed). Do not use it: ask him to send it again.</small>' : '') +
          '<div class="pick"><select data-i="' + i + '">' + CHOICES.map(function (c) { return '<option value="' + c[0] + '"' + (c[0] === it.choice ? ' selected' : '') + '>' + esc(c[1]) + '</option>'; }).join('') + '</select>' +
          (it.choice && it.choice !== 'ignore' ? '<input type="text" class="mon" data-m="' + i + '" value="' + esc(it.month) + '" aria-label="Month">' : '') + '</div>' +
          (it.choice && it.choice !== 'ignore' && !pb ? '<small class="ok">→ ' + esc(target(it)) + (rep ? ' · replaces the staged ' + esc(rep) + ' (it moves to superseded)' : '') + '</small>' : '') +
          (pb && it.choice ? '<small class="bad">' + esc(pb) + '</small>' : '') + '</div>';
      }).join('') + '<button class="btn" id="m-stage">Stage ' + fresh.length + ' attachment(s)</button>' + doneButton(fresh) : '<p class="mut">No new attachments from Rajat.</p>';
      h += '</div>';
      // steps 5-6
      var open = Object.keys(S.sources).filter(function (k) { return /^\d{4}-\d{2}$/.test(k) && S.sources[k].ref !== 'main'; }).sort();
      h += '<div class="card"><h3>3 · Test, then good to go</h3>' + (open.length ? open.map(function (k) {
        var x = S.sources[k];
        var newest = stagedNewest(x.month), tested = S.testOk && S.testOk > newest;
        return '<div class="golive"><b>' + esc(x.month) + '</b><p class="mut">' + esc(x.status) + '</p><p class="mut">First: Test copy › Refresh test copy, and check the new month (Checks tabs say Match, no "Check" rows). Then:</p>' +
          '<p class="' + (tested ? 'mut' : 'bad') + '">' + (tested ? 'Test copy refreshed with every check passed at ' + esc(ist(S.testOk)) + ', after the last staged file.' : 'No passed test copy Refresh since the last staged file' + (newest ? ' (' + esc(ist(newest)) + ')' : '') + ': Good to go is refused until there is one.') + '</p>' +
          '<input type="text" class="gconf" data-k="' + k + '" placeholder="Type ' + esc(x.month) + ' to confirm"><button class="btn danger" data-go="' + k + '">Good to go: copy to live</button></div>';
      }).join('') : '<p class="mut">No month waiting to go live.</p>') + '</div>';
      $('ml-out').innerHTML = h;
    }
    // attachments with no destination chosen, or set to Ignore: "Mark as done" records them as handled without staging
    function rest(fresh) { return fresh.filter(function (x) { return !x.choice || x.choice === 'ignore'; }); }
    function doneButton(fresh) {
      var n = rest(fresh).length;
      return n ? '<div class="mdone"><p class="mut">Old mail handled before the app, or attachments you do not need: Mark as done records each one with no destination, or set to Ignore, as handled. Nothing is copied, moved or deleted, and they are not shown again.</p>' +
        '<button class="btn o" id="m-done">Mark ' + n + ' as done</button></div>' : '';
    }
    function stagedNewest(M) { return S.staged.filter(function (s) { return s.month === M; }).reduce(function (a, s) { return Math.max(a, Date.parse(s.f.createdTime)); }, 0); }
    function markDone() {
      var its = rest(S.items.filter(function (x) { return !x.done; }));
      if (!its.length) return;
      var after = S.live.ms ? its.filter(function (x) { return x.ms > S.live.ms; }).length : 0;
      var lines = its.slice(0, 25).map(function (x) { return '• ' + x.name + ' (' + x.received + ')'; });
      if (its.length > 25) lines.push('… and ' + (its.length - 25) + ' more');
      if (!window.confirm('Mark these ' + its.length + ' attachment(s) as done?\n\n' + lines.join('\n') +
        (after ? '\n\n' + after + ' of them were sent after ' + S.live.month + ' went live: make sure none is a new file.' : '') +
        '\n\nThey are recorded in the pull request "Attachments marked done" and not shown again. Nothing is staged, copied or deleted.')) return;
      busy(true, 'Recording ' + its.length + ' attachment(s) as done…');
      ctx.run('devMarkDone', [its.map(function (it) { return { mail: it.mail, received: it.received, attachment: it.name, decision: it.choice === 'ignore' ? 'ignored (phone app)' : 'marked done (phone app)' }; })]).then(function (r) {
        its.forEach(function (x) { x.done = true; });
        busy(false);
        say('Marked ' + its.length + ' as done' + (r && r.pr ? ' (pull request #' + r.pr + ' "Attachments marked done": merge it in the console when convenient)' : '') + '.', true);
        return load(true);
      }).catch(fail);
    }
    function target(it) {
      var c = it.choice, M = 'Incoming/' + it.month;
      if (/^(out|loan):/.test(c)) return M + '/Output Files/' + prefixOf(c) + ' - ' + it.name;
      if (/^input/.test(c)) return M + '/' + it.name;
      if (c === 'support') return M + '/Supporting Documents/' + (/\.zip$/i.test(it.name) ? '(unpacked)' : it.name);
      return '';
    }
    // the staged input file this one replaces: in the same month folder, an Excel file naming the same pay group(s)
    function replacedInputs(it) {
      var gs = group(it.name).map(function (x) { return x.g; }).join();
      return S.staged.filter(function (s) { return s.month === it.month && s.where === it.month && /\.xls[xm]?$/i.test(s.f.name) && group(s.f.name).map(function (x) { return x.g; }).join() === gs; });
    }
    function replaces(it) {
      if (it.choice === 'input-replace') { var r = replacedInputs(it); return r.length === 1 ? r[0].f.name : ''; }
      if (!/^(out|loan):/.test(it.choice)) return '';
      var p = prefixOf(it.choice) + ' - ';
      var x = S.staged.filter(function (s) { return s.month === it.month && /Output Files$/.test(s.where) && s.f.name.indexOf(p) === 0; })[0];
      return x ? x.f.name : '';
    }

    function load(keep) {
      if (!keep) say(''); busy(true, 'Reading staged files, Rajat\'s mail and the manifests…');
      var quiet = function (p) { return p.catch(function () { return null; }); };
      return ctx.run('devSources', []).then(function (src) {
        S.sources = src || {};
        // read back to 30 days before the newest month went live, and at least 70 days (at most a year)
        S.live = lastLive(S.sources);
        var now = Date.now(), DAY = 86400000;
        S.since = Math.max(now - 365 * DAY, Math.min(now - 70 * DAY, S.live.ms ? S.live.ms - 30 * DAY : now));
        return Promise.all([loadStaged(), loadMail(S.since), src, loadDrive(), quiet(ctx.run('devRefreshState', ['test'])), quiet(ctx.run('devRefreshState', ['live']))]);
      }).then(function (r) {
        S.staged = r[0]; S.others = r[1].others; S.lastMail = r[1].last;
        S.testOk = r[4] && r[4].lastOk ? Date.parse(r[4].lastOk) : 0; S.liveOk = r[5] && r[5].lastOk ? Date.parse(r[5].lastOk) : -1; S.liveNewest = r[3].liveNewest;
        var handled = {};
        Object.keys(S.sources).forEach(function (k) { (S.sources[k].handled || []).forEach(function (a) { handled[a.mail + '|' + a.attachment] = 1; if (a.received) handled[a.received + '|' + a.attachment] = 1; }); });
        S.items = r[1].items.filter(function (x) { return !handled[x.mail + '|' + x.name] && !handled[x.received + '|' + x.name]; });
        S.items.forEach(function (it) { it.choice = suggest(it); it.month = monthIn(it.name) || mailMonth(it.ms); });
        var sp = splitOnDrive(S.items, r[3].by);
        S.items = sp.shown; S.hiddenOnDrive = sp.hidden; S.onDrive = sp.hidden.length;
        busy(false); render();
      }).catch(fail);
    }

    // ---------------------------------------------------------------- stage (steps 2-4)
    function unzip(bytes) {
      var v = new DataView(bytes.buffer), e = bytes.length - 22;
      while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
      if (e < 0) return Promise.reject(new Error('Not a zip file.'));
      var n = v.getUint16(e + 10, true), p = v.getUint32(e + 16, true), files = [];
      for (var i = 0; i < n; i++) {
        var meth = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
        var name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl));
        var start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
        if (!/\/$/.test(name) && !/(^|\/)(__MACOSX|\.DS_Store)/.test(name)) files.push({ name: name, meth: meth, data: bytes.subarray(start, start + csize) });
        p += 46 + nl + xl + cl;
      }
      return Promise.all(files.map(function (f) {
        if (f.meth === 0) return { name: f.name, data: f.data };
        if (f.meth !== 8) throw new Error('Unsupported zip entry ' + f.name);
        return new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().then(function (b) { return { name: f.name, data: new Uint8Array(b) }; });
      }));
    }
    function stage() {
      var fresh = S.items.filter(function (x) { return !x.done; });
      var bad = fresh.filter(function (x) { return problem(x, fresh); });
      if (bad.length) return say('Fix first: ' + bad[0].name + ' – ' + problem(bad[0], fresh));
      // ignored attachments are recorded with the month being staged (so they are not asked again), else with their own month
      var months = {}, main = '';
      fresh.forEach(function (it) { if (it.choice !== 'ignore') { (months[it.month] = months[it.month] || []).push(it); main = main || it.month; } });
      // ignored attachments go with the month being staged; with nothing staged they go to the done list, so no month's
      // pull request is opened just to record them
      var ign = fresh.filter(function (it) { return it.choice === 'ignore'; });
      if (main) { months[main] = months[main].concat(ign); ign = []; }
      busy(true, 'Staging…');
      var chain = Promise.resolve(), done = [];
      if (ign.length) chain = chain.then(function () {
        return ctx.run('devMarkDone', [ign.map(function (it) { return { mail: it.mail, received: it.received, attachment: it.name, decision: 'ignored (phone app)' }; })]).then(function (r) {
          ign.forEach(function (x) { x.done = true; }); done.push(ign.length + ' ignored' + (r && r.pr ? ': pull request #' + r.pr : ''));
        });
      });
      Object.keys(months).forEach(function (M) {
        chain = chain.then(function () { return stageMonth(M, months[M]).then(function (r) { done.push(M + ': pull request #' + r.pr); }); });
      });
      chain.then(function () {
        busy(false); say('Staged. ' + done.join(' · ') + '. Next: Test copy › Refresh test copy, check the month, then come back for Good to go.', true);
        return load(true);
      }).catch(fail);
    }
    function stageMonth(M, its) {
      var st = {}, entries = [];
      var needs = its.some(function (x) { return x.choice !== 'ignore'; });
      var p = needs ? folder(STAGING, M, true).then(function (id) {
        st.monthFolder = id;
        return Promise.all([folder(id, 'Output Files', true), folder(id, 'superseded', true)]).then(function (r) { st.outputFiles = r[0]; st.superseded = r[1]; });
      }) : Promise.resolve();
      its.forEach(function (it) {
        p = p.then(function () {
          var c = it.choice, e = { mail: it.mail, received: it.received, attachment: it.name };
          if (c === 'ignore') { e.decision = 'ignored (phone app)'; entries.push(e); return; }
          prog('Downloading ' + it.name + '…');
          return http('GET', G + 'messages/' + it.mail + '/attachments/' + it.att).then(function (a) {
            var bytes = b64bytes(a.data);
            if (/^(out|loan):/.test(c)) {
              var pre = prefixOf(c), name = pre + ' - ' + it.name;
              e.decision = (c.indexOf('loan') === 0 ? 'loan file' : 'output file') + ' (phone app)'; e.payGroup = c.split(':')[1]; e.finalName = name;
              return kids(st.outputFiles).then(function (now) {
                var old = now.filter(function (f) { return f.mimeType !== FOLDER && f.name.indexOf(pre + ' - ') === 0; });
                if (old.length) e.decision += ', replaces ' + old.map(function (f) { return f.name; }).join(', ') + ' (moved to ' + M + '/superseded)';
                return canMove(old.map(function (f) { return f.id; })).then(function () { return Promise.all(old.map(function (f) { return move(f.id, st.outputFiles, st.superseded); })); });
              }).then(function () { prog('Saving ' + name + '…'); return upload(st.outputFiles, name, it.mime, bytes); }).then(function (f) { e.stagedId = f.id; entries.push(e); });
            }
            if (/^input/.test(c)) {
              e.decision = 'input file (phone app)'; e.finalName = it.name;
              var olds = c === 'input-replace' ? replacedInputs(it) : [];
              var pre2 = olds.length ? canMove([olds[0].f.id]).then(function () {
                e.decision += ', replaces ' + olds[0].f.name + ' (moved to ' + M + '/superseded)';
                return move(olds[0].f.id, olds[0].parent, st.superseded);
              }) : Promise.resolve();
              return pre2.then(function () { return upload(st.monthFolder, it.name, it.mime, bytes); }).then(function (f) { e.stagedId = f.id; entries.push(e); });
            }
            // supporting documents (a zip is unpacked)
            return folder(st.monthFolder, 'Supporting Documents', true).then(function (sd) {
              st.supportingDocuments = sd; e.decision = 'supporting documents (phone app)';
              if (!/\.zip$/i.test(it.name)) return list("'" + sd + "' in parents and name='" + it.name.replace(/'/g, "\\'") + "'", 'id,name,size').then(function (same) {
                var hit = same.filter(function (f) { return Number(f.size) === bytes.length; })[0];
                if (hit) { e.stagedId = hit.id; e.decision += ', already in Supporting Documents (not saved again)'; entries.push(e); return; }
                return upload(sd, it.name, it.mime, bytes).then(function (f) { e.stagedId = f.id; entries.push(e); });
              });
              // a document already in Supporting Documents (same name, same size) is not saved again (Dec-26 was unpacked twice)
              return Promise.all([unzip(bytes), list("'" + sd + "' in parents", 'id,name,size')]).then(function (r) {
                var files = r[0], have = {}, skipped = 0;
                r[1].forEach(function (f) { have[f.name + '|' + f.size] = 1; });
                return files.reduce(function (q, f) { return q.then(function () {
                  var nm = f.name.split('/').join(' - ');
                  if (have[nm + '|' + f.data.length]) { skipped++; return; }
                  prog('Saving ' + f.name + '…');
                  return upload(sd, nm, '', f.data).then(function () { have[nm + '|' + f.data.length] = 1; });
                }); }, Promise.resolve()).then(function () {
                  e.decision += ', unpacked ' + files.length + ' file(s)' + (skipped ? ', ' + skipped + ' already in Supporting Documents (not saved again)' : '');
                });
              }).then(function () { entries.push(e); });
            });
          });
        });
      });
      return p.then(function () { prog('Recording in the ' + M + ' pull request…'); return ctx.run('devRecord', [M, entries, st]); }).then(function (r) {
        its.forEach(function (x) { x.done = true; }); return r;
      });
    }

    // ---------------------------------------------------------------- good to go (step 6)
    function goLive(k) {
      var x = S.sources[k], M = x.month, typed = document.querySelector('.gconf[data-k="' + k + '"]');
      if (!typed || typed.value.trim() !== M) return say('Type ' + M + ' to confirm Good to go.');
      if (!window.confirm('Good to go for ' + M + '?\n\nThe staged files are copied to the LIVE folder ' + liveFolderName(M) + ' (an older live file of the same pay group moves to Archive), the pull request is merged once its checks pass, then you refresh live.')) return;
      busy(true, 'Good to go: checking first…');
      var stMonth, live = {}, copied = [], pr = 0;
      // before anything is copied: the pull request's checks passed, and a test copy Refresh passed after the last staged file
      ctx.run('devGoLiveState', [k]).then(function (g) {
        if (!g.pr) throw new Error('No open pull request "' + M + ' source files": nothing to put live.');
        if (g.checks !== 'pass') throw new Error('The checks of pull request #' + g.pr + ' have ' + (g.checks === 'fail' ? 'failed' : g.checks === 'running' ? 'not finished yet' : 'not run') + '. Nothing was copied. ' + (g.checks === 'running' ? 'Try again in a few minutes.' : 'Look at Deploys in the console.'));
        // the month's audit (Audit System Files): done in full, every Stop item closed on the Audit tab, and newer than the last staged file
        var au = g.audit || { ok: false, why: 'the console did not say whether the audit allows it' };
        if (!au.ok) throw new Error('The audit of ' + M + ' blocks Good to go: ' + au.why + '. Nothing was copied. See the Audit tab of the ' + M + ' dashboard (test copy).');
        if (!au.auditAt || Date.parse(au.auditAt) <= stagedNewest(M)) throw new Error('The audit of ' + M + ' (' + (au.auditAt ? ist(Date.parse(au.auditAt)) : 'no time') + ') is older than the last staged file (' + ist(stagedNewest(M)) + '). Nothing was copied. Ask Claude to run "Audit System Files ' + M + '" again.');
        return ctx.run('devRefreshState', ['test']);
      }).then(function (t) {
        var ok = t && t.lastOk ? Date.parse(t.lastOk) : 0, newest = stagedNewest(M);
        if (!ok || ok <= newest) throw new Error('The test copy has not been refreshed with every check passed since the last staged file (' + ist(newest) + '). Nothing was copied. Test copy › Refresh test copy, check it, then press Good to go again.');
        prog('Good to go: preparing ' + liveFolderName(M) + '…');
        return folder(STAGING, M, false);
      }).then(function (id) {
        if (!id) throw new Error('Nothing staged for ' + M + '.');
        stMonth = id;
        return folder(PROJECT, liveFolderName(M), true);
      }).then(function (lm) { live.month = lm; return folder(lm, 'Output Files', true); }).then(function (lo) {
        live.out = lo;
        return Promise.all([kids(stMonth), kids(live.out), kids(live.month)]);
      }).then(function (r) {
        var inside = r[0], liveOut = r[1], liveMonth = r[2];
        var outF = inside.filter(function (f) { return f.mimeType === FOLDER && f.name === 'Output Files'; })[0];
        return (outF ? kids(outF.id) : Promise.resolve([])).then(function (outFiles) {
          // every live file that will move to Archive must be movable by this person, else stop before copying anything
          var moving = [];
          outFiles.forEach(function (f) { if (f.mimeType === FOLDER) return; var pre = f.name.split(' - ')[0] + ' - '; liveOut.forEach(function (l) { if (l.mimeType !== FOLDER && l.name.indexOf(pre) === 0) moving.push(l.id); }); });
          inside.forEach(function (f) { if (f.mimeType === FOLDER) return; liveMonth.forEach(function (l) { if (l.mimeType !== FOLDER && l.name === f.name) moving.push(l.id); }); });
          return canMove(moving).then(function () { return r; });
        });
      }).then(function (r) {
        var inside = r[0], liveOut = r[1], liveMonth = r[2], q = Promise.resolve();
        var outF = inside.filter(function (f) { return f.mimeType === FOLDER && f.name === 'Output Files'; })[0];
        var supF = inside.filter(function (f) { return f.mimeType === FOLDER && f.name === 'Supporting Documents'; })[0];
        var inputs = inside.filter(function (f) { return f.mimeType !== FOLDER; });
        // 2a. output and loan files: an older live file of the same pay group goes to Archive first, never overwritten or deleted
        q = q.then(function () { return outF ? kids(outF.id) : []; }).then(function (files) {
          return files.filter(function (f) { return f.mimeType !== FOLDER; }).reduce(function (c, f) {
            return c.then(function () {
              var pre = f.name.split(' - ')[0] + ' - ';
              var old = liveOut.filter(function (l) { return l.mimeType !== FOLDER && l.name.indexOf(pre) === 0; });
              return Promise.all(old.map(function (l) { return move(l.id, live.out, ARCHIVE); })).then(function () { prog('Copying ' + f.name + '…'); return copy(f.id, live.out, f.name); })
                .then(function (c2) { copied.push(c2.name); });
            });
          }, Promise.resolve());
        });
        // 2b. input files directly in the month folder (same name already live: to Archive first)
        q = q.then(function () {
          return inputs.reduce(function (c, f) {
            return c.then(function () {
              var old = liveMonth.filter(function (l) { return l.mimeType !== FOLDER && l.name === f.name; });
              return Promise.all(old.map(function (l) { return move(l.id, live.month, ARCHIVE); })).then(function () { return copy(f.id, live.month, f.name); }).then(function (c2) { copied.push(c2.name); });
            });
          }, Promise.resolve());
        });
        // 2c. supporting documents
        q = q.then(function () {
          if (!supF) return;
          return Promise.all([kids(supF.id), folder(live.month, 'Supporting Documents', true)]).then(function (r2) {
            return r2[0].filter(function (f) { return f.mimeType !== FOLDER; }).reduce(function (c, f) { return c.then(function () { return copy(f.id, r2[1], f.name); }); }, Promise.resolve());
          });
        });
        return q;
      }).then(function () {
        // 3. check the copies are there
        return kids(live.out).then(function (now) {
          var names = now.map(function (f) { return f.name; }).concat([]);
          return kids(live.month).then(function (m2) {
            names = names.concat(m2.map(function (f) { return f.name; }));
            var missing = copied.filter(function (n) { return names.indexOf(n) < 0; });
            if (missing.length) throw new Error('Not found in the live folder after copying: ' + missing.join(', ') + '. Nothing was merged.');
          });
        });
      }).then(function () {
        var d = new Date(Date.now() + 330 * 60000), dd = ('0' + d.getUTCDate()).slice(-2) + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + String(d.getUTCFullYear()).slice(2);
        prog('Recording LIVE in the manifest…');
        return ctx.run('devRecord', [M, [], null, 'LIVE ' + dd + ' (phone app, ' + ctx.me() + '): ' + copied.length + ' file(s) copied to ' + liveFolderName(M)]);
      }).then(function (r) {
        pr = r.pr;
        // 4. merge once the checks of that last commit pass (about 3 minutes)
        var t0 = Date.now();
        function wait() {
          prog('Waiting for the pull request\'s checks (about 3 minutes)…');
          return new Promise(function (ok) { setTimeout(ok, 15000); }).then(function () { return ctx.run('devItem', [pr]); }).then(function (it) {
            if (it.pr.checks === 'pass') return ctx.run('devMerge', [pr, String(pr)]);
            if (it.pr.checks === 'fail') throw new Error('The pull request #' + pr + '\'s checks failed: the files are live but nothing was merged. Look at Deploys, fix, then merge #' + pr + ' in the console.');
            if (Date.now() - t0 > 12 * 60000) throw new Error('Checks still running after 12 minutes: merge #' + pr + ' in the console once they pass.');
            return wait();
          });
        }
        return wait();
      }).then(function () {
        // 6. the staged month moves into superseded, so staged copies can never override live in later tests
        var d = new Date(Date.now() + 330 * 60000), dd = ('0' + d.getUTCDate()).slice(-2) + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + String(d.getUTCFullYear()).slice(2);
        return folder(STAGING, 'superseded', true).then(function (sup) { return move(stMonth, STAGING, sup, M + ' - live ' + dd); });
      }).then(function () {
        busy(false);
        say(M + ' is live: ' + copied.length + ' file(s) in ' + liveFolderName(M) + ', pull request #' + pr + ' merged. Last step: Refresh live (button below). Until then this screen keeps reminding you.', true);
        $('ml-out').insertAdjacentHTML('afterbegin', '<div class="card"><button class="btn danger" id="m-refresh">Refresh live now</button></div>');
      }).catch(fail);
    }

    // ---------------------------------------------------------------- events
    $('ml-out').addEventListener('change', function (e) {
      var t = e.target;
      if (t.classList.contains('tick')) { var px = S.staged[Number(t.getAttribute('data-pk'))]; if (t.checked) S.pick[px.f.id] = 1; else delete S.pick[px.f.id]; render(); return; }
      if (t.tagName === 'SELECT') { S.items[Number(t.getAttribute('data-i'))].choice = t.value; render(); }
      if (t.classList.contains('mon')) { S.items[Number(t.getAttribute('data-m'))].month = t.value.trim(); render(); }
    });
    $('ml-out').addEventListener('click', function (e) {
      var t = e.target; if (S.busy) return;
      if (t.getAttribute('data-sup')) {
        var x = S.staged[Number(t.getAttribute('data-sup'))];
        if (!window.confirm('Move ' + x.f.name + ' to ' + x.month + '/superseded?')) return;
        busy(true, 'Moving…');
        canMove([x.f.id]).then(function () { return folder(x.monthId, 'superseded', true); }).then(function (sup) { return move(x.f.id, x.parent, sup); }).then(function () { busy(false); say('Moved to superseded.', true); return load(true); }).catch(fail);
      }
      if (t.id === 'm-dups') { S.staged.forEach(function (x) { if (dupOf(x)) S.pick[x.f.id] = 1; }); render(); }
      if (t.id === 'm-none') { S.pick = {}; render(); }
      if (t.id === 'm-supsel') supersedeSelected();
      if (t.id === 'm-stage') stage();
      if (t.id === 'm-done') markDone();
      if (t.id === 'm-showd') { (S.hiddenOnDrive || []).forEach(function (it) { it.fromDrive = true; S.items.push(it); }); S.items.sort(function (a, b) { return a.ms - b.ms; }); S.hiddenOnDrive = []; S.onDrive = 0; render(); }
      if (t.getAttribute('data-go')) goLive(t.getAttribute('data-go'));
      if (t.id === 'm-refresh') ctx.refreshLive();
    });

    return { open: function () { $('ml-out').innerHTML = ''; load(); } };
  };
})();
