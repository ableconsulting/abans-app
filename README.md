# ABANS Payroll app

The installable phone app for the ABANS payroll dashboards. It is one small launcher page published with GitHub Pages, with
the ABANS icon: two buttons, **Dashboards** and **Developer console**, open the live dashboards page (Google Apps Script)
in Chrome itself (on Android; a plain link elsewhere).

- **No salary data here.** The page only links to the dashboards page; everything shown still needs the person's own Google
  sign-in and Drive access. Nothing is cached on the phone (`sw.js` stores nothing).
- **The dashboards link is not in the repository.** It comes from the secret `DASHBOARDS_URL` when the page is published
  (`.github/workflows/pages.yml`).
- The app opens the address in `DASHBOARDS_URL` exactly as given (only anything after `/exec` is dropped). Copy it from
  Chrome while the dashboards page works there: a `/u/1/` in it makes Google use that phone's second account (e.g. the
  work account when a personal one is first).
- **Why a launcher, not a frame (20-12-26):** inside a frame Google's sign-in refuses to load ("www.google.com refused to
  connect"), even with a third-party-cookie exception. The app's own browser panel, even through Google's account chooser,
  showed "Sorry, unable to open the file at present" while the same address worked in a Chrome tab, so on Android the
  buttons open Chrome itself (an `intent://` link).
- The code, rules and history of the dashboards are in `ableconsulting/abans-payroll-code` (read its CLAUDE.md).

## One-time setup

1. **Settings › Secrets and variables › Actions › New repository secret:** `DASHBOARDS_URL` = the live dashboards page
   address (the same value as `DASHBOARDS_URL` in `abans-payroll-code`; ends in `/exec`).
2. **Settings › Pages › Build and deployment › Source:** GitHub Actions.
3. **Actions › Publish app › Run workflow.** The app's address is shown on the run and under Settings › Pages.

## Install on a phone

- **Android (Chrome):** open the app's address, sign in to Google with your work account if asked, then **⋮ › Install app**
  (or the Install banner). It appears in the app drawer as **ABANS**.
- **iPhone (Safari):** open the address, **Share › Add to Home Screen**.
