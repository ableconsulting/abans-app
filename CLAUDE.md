# CLAUDE.md

This repository only holds the installable phone app page for the ABANS payroll dashboards (see README.md). All rules,
decisions and the shared record are in `ableconsulting/abans-payroll-code`: read its CLAUDE.md first, and record decisions
there, not here.

- Never put salary data, the /exec addresses or any other secret in this repository: the dashboards link comes from the
  `DASHBOARDS_URL` secret at publish time.
- The page must not cache anything on the phone, and dashboards stay in the sandboxed frame (no `allow-same-origin`), so
  their code can never reach the sign-in.
- The Google client ID is a repository variable (`GOOGLE_CLIENT_ID`), not a secret.
- The developer console (`dev.js`) never holds a GitHub token: it only calls the ABANS Console API project, which does.
  `CONSOLE_DEPLOYMENT_ID` is a repository variable, not a secret.
