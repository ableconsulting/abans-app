// ABANS Payroll app – "Rajat's mail": the monthly source files, from mail to the test copy and on to live.
// office@ and Jenil (the developers). Rajat mails Jenil; his Gmail forwards it to office@, so either mailbox has it. Follows the runbook in
// ableconsulting/abans-payroll-code README, "Monthly source files from mail":
//   0. staged files: keep, or move to superseded;
//   1-3. new attachments from rajat.dhanki@ (only his mail counts), in time order; the approver picks where each goes; the app
//        stages them in 0.Test/Incoming/<Mmm-yy>/ (a file created while Jenil is signed in is handed to office@ at once, so office@ owns every file);
//   4. the month's manifest and pull request "<Mmm-yy> source files" (through the console project; no salary data);
//      an attachment already kept on Drive (same name and size, saved after the mail) is not asked again; old or unneeded ones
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
    var S = { staged: [], items: [], sources: {}, busy: false };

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
        return http('GET', D + 'files?pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,files(' + (fields || 'id,name,mimeType,createdTime,parents') + ')&q=' +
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
      if (key(it.month) < 0) return 'Month must look like Nov-26.';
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
        return Promise.all(roots.map(function (r) { return walk(r, 3); }));
      }).then(function (all) {
        var by = {};
        [].concat.apply([], all).forEach(function (f) {
          var n = String(f.name).replace(/^\d\. (Default|AFSL IFSC|AGB IFSC)( Loan)? - /, '');
          (by[n] = by[n] || []).push({ size: Number(f.size), made: Date.parse(f.createdTime) });
        });
        return by;
      });
    }
    function onDrive(by, it) {
      return (by[it.name] || []).some(function (f) { return f.size === Number(it.size) && f.made >= it.ms - 5 * 60000; });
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
    function loadMail() {
      // every thread with mail from Rajat in the last 70 days, each read in full (a later reply in an older thread counts too)
      return http('GET', G + 'threads?maxResults=50&q=' + encodeURIComponent('from:' + SENDER + ' newer_than:70d')).then(function (r) {
        return Promise.all((r.threads || []).map(function (t) { return http('GET', G + 'threads/' + t.id + '?format=full'); }));
      }).then(function (threads) {
        var items = [], others = 0;
        threads.forEach(function (t) {
          (t.messages || []).forEach(function (m) {
            var hs = m.payload && m.payload.headers, ps = parts(m.payload || {});
            if (!ps.length) return;
            if (from(hs) !== SENDER) { others += ps.length; return; } // only Rajat's own mail counts (a forward by anyone else does not)
            ps.forEach(function (p) {
              var sent = Date.parse(head(hs, 'date')) || Number(m.internalDate); // Rajat's send time: the same in Jenil's mailbox and in the copy forwarded to office@
              items.push({ mail: m.id, ms: sent, received: ist(sent), subject: head(hs, 'subject'), name: p.filename, mime: p.mimeType, size: p.body.size, att: p.body.attachmentId });
            });
          });
        });
        return { items: items.sort(function (a, b) { return a.ms - b.ms; }), others: others };
      });
    }

    // ---------------------------------------------------------------- screen
    function say(t, ok) { $('ml-msg').innerHTML = t ? '<div class="dmsg ' + (ok ? 'ok' : 'err') + '">' + esc(t) + '</div>' : ''; if (t) window.scrollTo(0, 0); }
    function busy(on, t) { S.busy = on; $('ml-out').style.opacity = on ? '.55' : ''; $('ml-prog').textContent = on ? (t || 'Working…') : ''; Array.prototype.forEach.call(document.querySelectorAll('#ml-out button, #ml-out select, #ml-out input'), function (b) { b.disabled = on; }); }
    function prog(t) { $('ml-prog').textContent = t; }
    function fail(e) { busy(false); if (e && e.message === 'signin') return; say(String(e && e.message || e)); }

    function render() {
      var h = '';
      // step 0
      h += '<div class="card"><h3>1 · Already staged (test copy)</h3>' + (S.staged.length ? '<p class="mut">Everything in 0.Test/Incoming. Keep it, or move it to superseded (kept, not deleted).</p>' + S.staged.map(function (x, i) {
        return '<div class="row"><span class="t"><b>' + esc(x.f.name) + '</b><small>' + esc(x.where) + ' · staged ' + esc(ist(Date.parse(x.f.createdTime))) + '</small></span><button class="btn o sm" data-sup="' + i + '">Supersede</button></div>';
      }).join('') : '<p class="mut">Nothing staged.</p>') + '</div>';
      // steps 1-3
      var fresh = S.items.filter(function (x) { return !x.done; });
      h += '<div class="card"><h3>2 · New from Rajat</h3>';
      if (S.others) h += '<p class="mut">' + S.others + ' attachment(s) in the same threads came from someone else: ignored (only ' + SENDER + ' counts).</p>';
      if (S.onDrive) h += '<p class="mut">' + S.onDrive + ' attachment(s) already on Drive (same name and size, saved after the mail): not shown.</p>';
      h += fresh.length ? '<p class="mut">In time order. Pick where each goes; Stage puts them in the test copy\'s Incoming folder and updates the month\'s pull request.</p>' + fresh.map(function (it) {
        var i = S.items.indexOf(it), pb = problem(it, fresh), rep = replaces(it);
        return '<div class="att"><b>' + esc(it.name) + '</b><small>' + esc(it.received) + ' IST · ' + esc(it.subject) + ' · ' + Math.round(it.size / 1024) + ' KB</small>' +
          '<div class="pick"><select data-i="' + i + '">' + CHOICES.map(function (c) { return '<option value="' + c[0] + '"' + (c[0] === it.choice ? ' selected' : '') + '>' + esc(c[1]) + '</option>'; }).join('') + '</select>' +
          (it.choice && it.choice !== 'ignore' ? '<input type="text" class="mon" data-m="' + i + '" value="' + esc(it.month) + '" aria-label="Month">' : '') + '</div>' +
          (it.choice && it.choice !== 'ignore' && !pb ? '<small class="ok">→ ' + esc(target(it)) + (rep ? ' · replaces the staged ' + esc(rep) + ' (it moves to superseded)' : '') + '</small>' : '') +
          (pb && it.choice ? '<small class="bad">' + esc(pb) + '</small>' : '') + '</div>';
      }).join('') + '<button class="btn" id="m-stage">Stage ' + fresh.length + ' attachment(s)</button>' + doneButton(fresh) : '<p class="mut">No new attachments from Rajat in the last 70 days.</p>';
      h += '</div>';
      // steps 5-6
      var open = Object.keys(S.sources).filter(function (k) { return /^\d{4}-\d{2}$/.test(k) && S.sources[k].ref !== 'main'; }).sort();
      h += '<div class="card"><h3>3 · Test, then good to go</h3>' + (open.length ? open.map(function (k) {
        var x = S.sources[k];
        return '<div class="golive"><b>' + esc(x.month) + '</b><p class="mut">' + esc(x.status) + '</p><p class="mut">First: Test copy › Refresh test copy, and check the new month (Checks tabs say Match, no "Check" rows). Then:</p>' +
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
    function markDone() {
      var its = rest(S.items.filter(function (x) { return !x.done; }));
      if (!its.length) return;
      var last = its[its.length - 1];
      if (!window.confirm('Mark ' + its.length + ' attachment(s) as done?\n\nThe newest is ' + last.name + ' (' + last.received + ' IST). They are recorded in the pull request "Attachments marked done" and not shown again. Nothing is staged, copied or deleted.')) return;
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
    function replaces(it) {
      if (!/^(out|loan):/.test(it.choice)) return '';
      var p = prefixOf(it.choice) + ' - ';
      var x = S.staged.filter(function (s) { return s.month === it.month && /Output Files$/.test(s.where) && s.f.name.indexOf(p) === 0; })[0];
      return x ? x.f.name : '';
    }

    function load(keep) {
      if (!keep) say(''); busy(true, 'Reading staged files, Rajat\'s mail and the manifests…');
      return Promise.all([loadStaged(), loadMail(), ctx.run('devSources', []), loadDrive()]).then(function (r) {
        S.staged = r[0]; S.others = r[1].others; S.sources = r[2] || {};
        var handled = {};
        Object.keys(S.sources).forEach(function (k) { (S.sources[k].handled || []).forEach(function (a) { handled[a.mail + '|' + a.attachment] = 1; if (a.received) handled[a.received + '|' + a.attachment] = 1; }); });
        S.items = r[1].items.filter(function (x) { return !handled[x.mail + '|' + x.name] && !handled[x.received + '|' + x.name]; });
        var n0 = S.items.length;
        S.items = S.items.filter(function (x) { return !onDrive(r[3], x); });
        S.onDrive = n0 - S.items.length;
        S.items.forEach(function (it) { it.choice = suggest(it); it.month = monthIn(it.name) || mailMonth(it.ms); });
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
                return Promise.all(old.map(function (f) { return move(f.id, st.outputFiles, st.superseded); }));
              }).then(function () { prog('Saving ' + name + '…'); return upload(st.outputFiles, name, it.mime, bytes); }).then(function (f) { e.stagedId = f.id; entries.push(e); });
            }
            if (/^input/.test(c)) {
              e.decision = 'input file (phone app)'; e.finalName = it.name;
              var pre2 = c === 'input-replace' ? kids(st.monthFolder).then(function (now) {
                var old = now.filter(function (f) { return f.mimeType !== FOLDER && /\.xls[xm]?$/i.test(f.name); });
                if (old.length) e.decision += ', replaces ' + old.map(function (f) { return f.name; }).join(', ') + ' (moved to ' + M + '/superseded)';
                return Promise.all(old.map(function (f) { return move(f.id, st.monthFolder, st.superseded); }));
              }) : Promise.resolve();
              return pre2.then(function () { return upload(st.monthFolder, it.name, it.mime, bytes); }).then(function (f) { e.stagedId = f.id; entries.push(e); });
            }
            // supporting documents (a zip is unpacked)
            return folder(st.monthFolder, 'Supporting Documents', true).then(function (sd) {
              st.supportingDocuments = sd; e.decision = 'supporting documents (phone app)';
              if (!/\.zip$/i.test(it.name)) return upload(sd, it.name, it.mime, bytes).then(function (f) { e.stagedId = f.id; entries.push(e); });
              return unzip(bytes).then(function (files) {
                e.decision += ', unpacked ' + files.length + ' file(s)';
                return files.reduce(function (q, f) { return q.then(function () { prog('Saving ' + f.name + '…'); return upload(sd, f.name.split('/').join(' - '), '', f.data); }); }, Promise.resolve());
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
      busy(true, 'Good to go: preparing ' + liveFolderName(M) + '…');
      var stMonth, live = {}, copied = [], pr = 0;
      folder(STAGING, M, false).then(function (id) {
        if (!id) throw new Error('Nothing staged for ' + M + '.');
        stMonth = id;
        return folder(PROJECT, liveFolderName(M), true);
      }).then(function (lm) { live.month = lm; return folder(lm, 'Output Files', true); }).then(function (lo) {
        live.out = lo;
        return Promise.all([kids(stMonth), kids(live.out), kids(live.month)]);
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
        say(M + ' is live: ' + copied.length + ' file(s) in ' + liveFolderName(M) + ', pull request #' + pr + ' merged. Last step: Refresh live (button below).', true);
        $('ml-out').insertAdjacentHTML('afterbegin', '<div class="card"><button class="btn danger" id="m-refresh">Refresh live now</button></div>');
      }).catch(fail);
    }

    // ---------------------------------------------------------------- events
    $('ml-out').addEventListener('change', function (e) {
      var t = e.target;
      if (t.tagName === 'SELECT') { S.items[Number(t.getAttribute('data-i'))].choice = t.value; render(); }
      if (t.classList.contains('mon')) { S.items[Number(t.getAttribute('data-m'))].month = t.value.trim(); render(); }
    });
    $('ml-out').addEventListener('click', function (e) {
      var t = e.target; if (S.busy) return;
      if (t.getAttribute('data-sup')) {
        var x = S.staged[Number(t.getAttribute('data-sup'))];
        if (!window.confirm('Move ' + x.f.name + ' to ' + x.month + '/superseded?')) return;
        busy(true, 'Moving…');
        folder(x.monthId, 'superseded', true).then(function (sup) { return move(x.f.id, x.parent, sup); }).then(function () { busy(false); say('Moved to superseded.', true); return load(true); }).catch(fail);
      }
      if (t.id === 'm-stage') stage();
      if (t.id === 'm-done') markDone();
      if (t.getAttribute('data-go')) goLive(t.getAttribute('data-go'));
      if (t.id === 'm-refresh') ctx.refreshLive();
    });

    return { open: function () { $('ml-out').innerHTML = ''; load(); } };
  };
})();
