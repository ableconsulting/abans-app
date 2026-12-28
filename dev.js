// ABANS Payroll app – the developer console (office@ and Jenil only).
// It calls the "ABANS Console API" Apps Script project (apps-script/console in ableconsulting/abans-payroll-code) with the
// signed-in person's own Google sign-in, through the Apps Script API (scripts.run). That project checks who is calling,
// holds the GitHub token (never sent to the phone) and talks to GitHub. This file only shows what it returns.
(function () {
  'use strict';
  window.ABANS_DEV = function (ctx) {
    // ctx: { id, token(), needScope(), signinAgain(), esc, $ }
    var esc = ctx.esc, $ = ctx.$, S = null, TAB = 'home', busy = 0, loadingS = false;

    function when(s) { return s ? new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : ''; }
    function badge(s) {
      var L = { pass: 'checks passed', fail: 'checks failed', running: 'checks running', none: 'no checks', success: 'success', failure: 'failed', cancelled: 'cancelled', in_progress: 'running', queued: 'queued', skipped: 'skipped' };
      var c = s === 'success' || s === 'pass' ? 'pass' : s === 'failure' || s === 'fail' || s === 'cancelled' ? 'fail' : s === 'running' || s === 'in_progress' || s === 'queued' ? 'run' : '';
      return '<span class="b ' + c + '">' + esc(L[s] || s || '') + '</span>';
    }
    function say(t, ok) { $('d-msg').innerHTML = t ? '<div class="dmsg ' + (ok ? 'ok' : 'err') + '">' + esc(t) + '</div>' : ''; if (t) window.scrollTo(0, 0); }

    // one call to the console project; resolves with the function's result
    function run(fn, args) {
      return fetch('https://script.googleapis.com/v1/scripts/' + encodeURIComponent(ctx.id) + ':run', {
        method: 'POST', headers: { Authorization: 'Bearer ' + ctx.token(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ 'function': fn, parameters: args || [], devMode: false })
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          var m = (j.error && j.error.message) || '';
          if (r.status === 401) { ctx.signinAgain(); throw new Error('signin'); }
          if (r.status === 403 && /scope/i.test(m)) { ctx.needScope(); throw new Error('signin'); }
          if (r.status === 404) throw new Error('The console is not published yet (Apps Script API: not found). See the setup steps in README.');
          if (r.status === 403) throw new Error('Google refused the console call (' + m + '). Check that the console project is linked to the ABANS App Cloud project and that the Apps Script API is on there.');
          if (!r.ok) throw new Error('Console: HTTP ' + r.status + (m ? ' ' + m : ''));
          if (j.error) {
            var d = (j.error.details || [])[0] || {};
            throw new Error(d.errorMessage || m || 'The console could not do that.');
          }
          return j.response ? j.response.result : null;
        });
      });
    }
    function call(fn, args, done, keep) { // keep: leave the last message (a reload right after a success)
      if (!keep) say(''); busy++; $('d-out').style.opacity = '.5';
      run(fn, args).then(function (x) { if (!--busy) $('d-out').style.opacity = ''; done(x); })
        .catch(function (e) { if (!--busy) $('d-out').style.opacity = ''; if (e.message !== 'signin') say(e.message || String(e)); });
    }

    function home() {
      var h = '';
      if (!S.connected) h += '<div class="card"><h3>GitHub is not connected</h3><p class="mut">Open Settings to connect it. Until then only the links below work.</p></div>';
      // both open inside the app (read from Drive with this sign-in); the Apps Script pages only as a browser link
      h += '<div class="card"><h3>Dashboards</h3><div class="acts"><button class="btn" data-env="live">Live dashboards</button><button class="btn test" data-env="test">Test copy</button></div>';
      h += S.testPr ? '<p class="mut">The test copy shows <b>#' + S.testPr.number + '</b> ' + esc(S.testPr.title) + ' (commit ' + esc(S.testPr.sha) + ', ' + when(S.testPr.at) + ').</p>' :
        (S.connected ? '<p class="mut">No pull request on the test copy yet.</p>' : '');
      h += '<p class="mut">Both open here in the app. In a browser: ' + (S.links.live ? '<a href="' + esc(S.links.live) + '" target="_blank" rel="noopener">live page</a>' : '') +
        (S.links.live && S.links.test ? ' · ' : '') + (S.links.test ? '<a href="' + esc(S.links.test) + '" target="_blank" rel="noopener">test page</a>' : '') + '.</p></div>';
      if (S.error) h += '<div class="dmsg err">' + esc(S.error) + '</div>';
      $('d-out').innerHTML = h;
    }
    function prs(L) {
      return '<div class="card"><h3>Open pull requests</h3>' + (L.prs.length ? L.prs.map(function (p) {
        return '<button class="row" data-n="' + p.number + '"><span class="t"><b>#' + p.number + ' ' + esc(p.title) + '</b><small>' + esc(p.user) + ' · ' + esc(p.branch) + ' · ' + when(p.updated) + (p.draft ? ' · draft' : '') + '</small></span>' + badge(p.checks) + '</button>';
      }).join('') : '<p class="mut">None open.</p>') + '</div>';
    }
    function issues(L) {
      return '<div class="card"><h3>New issue</h3><input type="text" id="it" placeholder="Title"><textarea id="ib" placeholder="What should change? (no salary figures)"></textarea><button class="btn" id="inew">Open issue</button></div>' +
        '<div class="card"><h3>Open issues</h3>' + (L.issues.length ? L.issues.map(function (i) {
          return '<button class="row" data-n="' + i.number + '"><span class="t"><b>#' + i.number + ' ' + esc(i.title) + '</b><small>' + esc(i.user) + ' · ' + i.comments + ' comment' + (i.comments === 1 ? '' : 's') + ' · ' + when(i.updated) + '</small></span></button>';
        }).join('') : '<p class="mut">None open.</p>') + '</div>';
    }
    function runs(L) {
      return '<div class="card"><h3>Check the live deploy</h3><p class="mut">Starts a read-only run that says what a deploy would change.</p><button class="btn o" id="rcheck">Run a check</button></div>' +
        '<div class="card"><h3>Latest runs</h3>' + (L.runs.length ? L.runs.map(function (r) {
          return '<div class="row"><span class="t"><b>' + esc(r.title) + '</b><small>' + esc(r.event) + ' · ' + esc(r.branch) + ' · ' + when(r.at) + '</small></span>' + badge(r.status === 'completed' ? r.conclusion : r.status) +
            (r.status === 'completed' && r.conclusion === 'failure' ? '<button class="btn o sm" data-rerun="' + r.id + '">Re-run</button>' : '') + '</div>';
        }).join('') : '<p class="mut">No runs.</p>') + '</div>';
    }
    function list(keep) {
      if (!S.connected) { $('d-out').innerHTML = '<div class="card"><h3>GitHub is not connected</h3><p class="mut">Open Settings to connect it.</p></div>'; return; }
      var tab = TAB;
      call('devList', [], function (L) { if (TAB !== tab) return; $('d-out').innerHTML = tab === 'prs' ? prs(L) : tab === 'issues' ? issues(L) : runs(L); }, keep);
    }
    function item(n, keep) {
      call('devItem', [n], function (x) {
        var h = '<div class="card"><button class="link" id="iback">‹ All ' + (x.isPr ? 'pull requests' : 'issues') + '</button><h3 class="it">#' + x.number + ' ' + esc(x.title) + '</h3>' +
          '<p class="mut">' + esc(x.user) + ' · ' + esc(x.state) + ' · <a href="' + esc(x.url) + '" target="_blank" rel="noopener">GitHub</a></p>';
        if (x.pr) {
          h += '<p>' + badge(x.pr.checks) + (x.pr.merged ? ' <span class="b pass">merged</span>' : '') + (x.pr.mergeable === false ? ' <span class="b fail">merge conflicts</span>' : '') + '</p>' +
            '<p class="mut">' + x.pr.runs.map(function (r) { return esc(r.name) + ': ' + esc(r.status === 'completed' ? r.conclusion : r.status); }).join(' · ') + '</p>';
          if (!x.pr.merged) h += '<div class="golive"><h3>Go live</h3><p class="mut">Merging publishes it to the live dashboards. Then press Refresh on the live dashboards page if the dashboards themselves changed.</p>' +
            (x.pr.checks === 'pass' ? '<input type="text" id="mconf" inputmode="numeric" placeholder="Type ' + x.number + ' to confirm"><button class="btn danger" id="mgo" data-n="' + x.number + '">Merge and go live</button>' :
              '<p class="mut"><b>Not yet:</b> every check must pass first.</p>') + '</div>';
        }
        h += '<pre class="body">' + esc(x.body) + '</pre></div><div class="card"><h3>Comments</h3>' +
          (x.comments.length ? x.comments.map(function (c) { return '<div class="cm"><small>' + esc(c.user) + ' · ' + when(c.at) + '</small>' + esc(c.body) + '</div>'; }).join('') : '<p class="mut">No comments.</p>') +
          '<textarea id="ctext" placeholder="Add a comment (no salary figures)"></textarea><button class="btn" id="cgo" data-n="' + x.number + '">Comment</button></div>';
        $('d-out').innerHTML = h;
      }, keep);
    }
    function settings() {
      $('d-out').innerHTML = '<div class="card"><h3>GitHub</h3><p class="mut">Repository ' + esc(S.repo) + '. Signed in as ' + esc(S.email) + '.</p>' +
        (S.connected ? '<p><span class="b pass">connected</span></p><button class="btn o" id="gdis">Disconnect</button>' :
          '<p class="mut">Paste a fine-grained GitHub token for this repository only (Contents, Pull requests, Issues and Actions: Read and write). It is saved on Google, in the console project, and never comes back to the phone.</p>' +
          '<input type="password" id="gtok" autocomplete="off" placeholder="github_pat_…"><button class="btn" id="gcon">Connect</button>') + '</div>';
    }
    function tab(t) {
      TAB = t;
      Array.prototype.forEach.call(document.querySelectorAll('#d-tabs button'), function (b) { var on = b.getAttribute('data-t') === t; b.setAttribute('aria-selected', String(on)); if (on && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
      say('');
      // a tab tapped before the console's state has arrived (or after it failed): load it first, then show that tab
      if (!S) { $('d-out').innerHTML = '<div class="loading"><span class="spin"></span>Loading…</div>'; if (!loadingS) { loadingS = true; run('devState', []).then(function (x) { loadingS = false; S = x; tab(TAB); }, function (e) { loadingS = false; if (e.message !== 'signin') $('d-out').innerHTML = '<div class="card"><h3>The console did not answer</h3><p class="mut">' + esc(e.message || String(e)) + '</p><p class="mut">Tap a tab to try again.</p></div>'; }); } return; }
      if (t === 'home') home(); else if (t === 'settings') settings(); else list();
    }

    $('d-tabs').onclick = function (e) { var b = e.target.closest('button[data-t]'); if (b) tab(b.getAttribute('data-t')); };
    $('d-out').onclick = function (e) {
      var t = e.target, r = t.closest('.row[data-n]');
      if (t.id === 'iback') { tab(TAB); return; }
      if (t.getAttribute('data-env')) { ctx.openEnv(t.getAttribute('data-env')); return; }
      if (t.getAttribute('data-rerun')) { call('devRerun', [t.getAttribute('data-rerun')], function () { say('Re-run started.', 1); list(1); }); return; }
      if (t.id === 'rcheck') { call('devCheck', [], function () { say('Check started. It shows in the list in a minute.', 1); }); return; }
      if (t.id === 'inew') { call('devNewIssue', [$('it').value, $('ib').value], function (x) { say('Issue #' + x.number + ' opened.', 1); list(1); }); return; }
      if (t.id === 'cgo') { var cn = t.getAttribute('data-n'); call('devComment', [cn, $('ctext').value], function () { say('Comment sent.', 1); item(cn, 1); }); return; }
      if (t.id === 'mgo') { var mn = t.getAttribute('data-n'); call('devMerge', [mn, $('mconf').value], function (x) { say('#' + mn + ' merged (' + x.sha + '). The live deploy starts now: watch it on the Deploys tab.', 1); item(mn, 1); }); return; }
      if (t.id === 'gcon') { var v = $('gtok').value; $('gtok').value = ''; call('devConnect', [v], function (x) { S = x; say('GitHub connected.', 1); settings(); }); return; }
      if (t.id === 'gdis') { call('devDisconnect', [], function (x) { S = x; say('GitHub disconnected.', 1); settings(); }); return; }
      if (r && (TAB === 'prs' || TAB === 'issues')) item(r.getAttribute('data-n'));
    };

    return {
      run: run, // for the home screen's Refresh button (app.js)
      open: function () {
        S = null; $('d-out').innerHTML = '<div class="loading"><span class="spin"></span>Loading…</div>'; say('');
        TAB = 'home'; tab('home'); // loads the state first
      }
    };
  };
})();
