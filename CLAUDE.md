# CLAUDE.md

This repository only holds the installable phone app page for the ABANS payroll dashboards (see README.md). All rules,
decisions and the shared record are in `ableconsulting/abans-payroll-code`: read its CLAUDE.md first, and record decisions
there, not here.

- Never put salary data, the /exec addresses or any other secret in this repository: the dashboards link comes from the
  `DASHBOARDS_URL` secret at publish time.
- The page must not cache anything on the phone.
