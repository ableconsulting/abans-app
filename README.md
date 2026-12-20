# ABANS Payroll app

The installable phone app for the ABANS payroll dashboards. It is one small page published with GitHub Pages; it shows the
live dashboards page (Google Apps Script) inside its own window, with the ABANS icon and no browser address bar.

- **No salary data here.** The page only frames the dashboards page; everything shown still needs the person's own Google
  sign-in and Drive access. Nothing is cached on the phone (`sw.js` stores nothing).
- **The dashboards link is not in the repository.** It comes from the secret `DASHBOARDS_URL` when the page is published
  (`.github/workflows/pages.yml`).
- The app opens the address in `DASHBOARDS_URL` exactly as given (only anything after `/exec` is dropped). Copy it from
  Chrome while the dashboards page works there: a `/u/1/` in it makes Google use that phone's second account (e.g. the
  work account when a personal one is first).
- Opening a dashboard file shows it in an in-app browser panel with ✕ back to the app: Google's frame around Apps Script
  pages allows no more.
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
