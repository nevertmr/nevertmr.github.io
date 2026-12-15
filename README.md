# nevertmr.github.io

A GitHub Pages gateway that checks whether my home server is reachable before forwarding shared links.

A shared link such as `/about` has no page of its own, so Pages serves `404.html`, the check page. It asks a Cloudflare Worker (`worker/monitor.mjs`) about the reverse proxy and then the site itself, and forwards the visitor when both answer. If a check fails and the route has a backup copy, the Worker returns that address and the page opens it, showing which layer failed. If the Worker itself cannot be reached, the page checks cloudflarestatus.com for a Workers outage, says so, and offers a direct link to the site.

- `npm test`, `npm run preview` (try `/about?demo=down&backup=1`)
- `npm run worker:deploy` deploys the monitor. Route settings are Worker secrets (`ROUTES`, `BACKUPS`), not part of this repository.
- The Pages workflow builds the site with the Worker address in the `MONITOR_URL` repository variable.
