# ABANS Payroll app

The installable phone app for the ABANS payroll dashboards, published with GitHub Pages (`index.html`, `app.js`,
`app.css`). It opens on a **Continue with Google** screen (only the Google accounts listed on the sign-in client), then shows the months and the
dashboards, read straight from Drive with the signed-in person's own access, inside the app.

- **No salary data here.** The repository holds only the app. Dashboards are downloaded from Drive for whoever signs in,
  shown in a sandboxed frame, and never stored on the phone (`sw.js` caches nothing; only the signed-in email and the
  month list per file are remembered).
- **Why its own sign-in (20-12-26):** Google's Apps Script dashboards page always uses the browser's main Google account.
  On a phone whose Chrome uses a personal Gmail it shows "Sorry, unable to open the file at present" (it opened only in
  Incognito), and it refuses to load inside a frame. Reading the files through the Drive API with the app's own Google
  sign-in works whatever account the browser uses.
- **Audit tab** (auditors only): the executive Audit dashboard from Claude's Audit System Files; its code comes from the console project. **Good to go** on the Rajat's mail screen is refused until the month's audit allows it (an audit newer than the last staged file, complete, every Stop item closed).
- **What is not in the app yet:** saving JV remarks (needs the Apps Script page). The menu's
  **Open in browser** link opens the Apps Script page (`DASHBOARDS_URL`).
- **Test copy** (Live / Test switch on the home screen, and the console's Home): the test copy's dashboards, read from its own
  Drive folders (`TEST_ROOTS` in `app.js`, from `config/test.json` in abans-payroll-code), in an orange TEST look. The switch
  appears only for people those folders are shared with.
- **Developer console** (`dev.js`; avatar › Developer console, office@ and Jenil only): pull requests with their checks,
  **Merge and go live** (type the number to confirm), issues, comments, deploy runs, re-run, check. It calls the
  **ABANS Console API** Apps Script project (`apps-script/console` in abans-payroll-code) through the Apps Script API with
  the person's own sign-in; that project checks who is calling and holds the GitHub token, which never reaches the phone.
  The extra Google permission it needs (`script.external_request`) is asked only when a developer first opens it. Until the
  variable `CONSOLE_DEPLOYMENT_ID` is set, the link opens the console on the dashboards page instead.
- **Who can use it:** the Google sign-in client is **External** and stays in **Testing**: only the accounts listed under
  **Audience › Test users** (up to 100, company or Gmail) can sign in, and Google shows them an "unverified app" notice
  once. Don't press **Publish app**: that would open sign-in to every Google account and need Google's paid review for
  Drive access. Each person still sees only the dashboards shared with them on Drive.
- The dashboard folder IDs are in `app.js` (not secret: they open only for people they are shared with). The /exec address
  and the client ID come in at publish time (`.github/workflows/pages.yml`).
- The code, rules and history of the dashboards are in `ableconsulting/abans-payroll-code` (read its CLAUDE.md).

## One-time setup

1. **Settings › Secrets and variables › Actions › Secrets:** `DASHBOARDS_URL` = the live dashboards page address.
2. **Google sign-in client** (as office@ableconsulting.in, at console.cloud.google.com):
   1. Create a project, e.g. **ABANS App**.
   2. **APIs & Services › Library › Google Drive API › Enable.**
   3. **Google Auth Platform › Branding:** app name **ABANS Payroll**, support email office@; **Audience:** External, then
      **Audience › Test users › Add users** for everyone allowed.
   4. **Data access › Add or remove scopes:** `.../auth/drive.readonly`, `openid`, `.../auth/userinfo.email`,
      `.../auth/userinfo.profile`.
   5. **Clients › Create client › Web application**, name **ABANS app**. Authorised JavaScript origin
      `https://ableconsulting.github.io`; authorised redirect URI `https://ableconsulting.github.io/abans-app/`.
   6. Copy the **Client ID** (ends in `.apps.googleusercontent.com`; not secret).
3. **Settings › Secrets and variables › Actions › Variables:** `GOOGLE_CLIENT_ID` = that client ID.
4. **Settings › Pages › Source:** GitHub Actions. Then **Actions › Publish app › Run workflow.**
5. **Developer console:** follow abans-payroll-code DEPLOY.md, "Phone app developer console"; it ends with the variable
   `CONSOLE_DEPLOYMENT_ID` here (not secret).

## Install on a phone

- **Android (Chrome):** open `https://ableconsulting.github.io/abans-app/`, then **⋮ › Install app**. It appears as **ABANS**.
- **iPhone (Safari):** open the address, **Share › Add to Home Screen**.
