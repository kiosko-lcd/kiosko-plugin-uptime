# kiosko-plugin-uptime

Your websites and services on the panel: up or down and since when, the time to answer, the day's uptime and how long each certificate has left. Checked from this machine (HTTP, TCP, TLS), or read from an Uptime Kuma status page or Gatus. And the providers you depend on (GitHub, Claude, Cloudflare, npm…): their incidents, from their public status pages. Quiet while all is well; a service down or a certificate near its end takes the screen.

A plugin for [Kiosko](https://github.com/kiosko-lcd/kiosko), the widget mosaic for small USB LCD panels.

![Services](docs/list-bar.png)

## Install

In Kiosko, **Plugins → Install from npm** → `kiosko-plugin-uptime`, then restart Kiosko. Or from a terminal:

```sh
npm install --prefix ~/.config/kiosko/plugins kiosko-plugin-uptime
```

(macOS: `~/Library/Application Support/Kiosko/plugins`, Windows: `%APPDATA%\Kiosko\plugins`.)

## Requirements

Nothing to install. The addresses to check, reachable from this machine. Optionally an [Uptime Kuma](https://github.com/louislam/uptime-kuma) **public status page**, or a [Gatus](https://github.com/TwiN/gatus), whose checks it reads as they are (no login). For the providers, nothing: their status pages are public (no account, no key).

## What it does on your machine

- **Network**: the addresses you type (`network: user`): your checks, the Uptime Kuma or Gatus you point it at, and status pages of your own. Nothing about them is sent anywhere. And, for the providers you pick, their public status pages (each declared: `www.githubstatus.com`, `status.claude.com`, `www.cloudflarestatus.com`, `status.npmjs.org`, `api.status.io` for GitLab, …), every 5 minutes while a card or the alerts need them.
- **Files**: only the CA file you name, if you name one (`files: user`). Its own history, a day of checks per profile, is kept in its data folder.
- It runs no programs.

## Widgets

### Services — `uptime/list`

Your services, problems first: down (for how long, and why), failing, slow, a certificate near its end; then the rest in your order, each with its time to answer. Detailed rows, where there is room, add the day's uptime, since when it has been up, its certificate and its address. On a wide bar the list flows into columns.

![Services](docs/list.png)

![Square](docs/list-square.png) ![Small](docs/list-small.png) ![Tall](docs/list-tall.png)

| Option | | Default |
|---|---|---|
| `services` | Which: names, addresses or Kuma/Gatus groups (`web`, `*.lan*`, `!backup*`) | all |
| `onlyProblems` | Only the ones that want a look; while there are none, it passes its turn | `false` |
| `rows`, `layout` | How many rows (0: as many as fit), `one-line` or `detailed` | auto |

### One service — `uptime/service`

One service in big: its time to answer (or *Down* and for how long), the last hour of answers (red where it failed), the day's uptime, its certificate. Empty: the one that most needs a look.

![One service](docs/service.png) ![Down](docs/service-down.png)

![Square](docs/service-square.png) ![Small](docs/service-small.png)

| Option | | Default |
|---|---|---|
| `service` | Its name or address, as in the list | the one that most needs a look |

### All good? — `uptime/summary`

At a glance: a quiet tick and *All 8 up* while every service is well (idle, so a panel set to sleep when idle can); when something isn't, how many of each problem and which, in red.

![All good](docs/summary-ok.png) ![Something isn't](docs/summary.png)

![As a strip](docs/summary-strip.png)

A **Services** page template (Editor → New page) puts the three together.

### Providers — `uptime/providers`

The incidents open at the providers you depend on, the worst first: who, how bad and how it stands (*Critical · Investigating*), for how long, what (as the provider writes it: in English), the parts it touches and its last update. Nothing while all is well: the card passes its turn, and lets the panel sleep (`showAllGood` keeps a quiet tick instead). A major or critical incident takes its tile. With no provider chosen yet, the card stays and says where to choose them. A part not working well with no incident to name (incident.io's pages say so per part) counts only if it is one of the parts followed.

![Providers](docs/providers.png)

![On a bar](docs/providers-bar.png)

![Small](docs/providers-small.png) ![All good, if asked](docs/providers-ok.png)

Uses: `uptime/providers`.

| Option | | Default |
|---|---|---|
| `providers` | Which, by name (`GitHub`, `Claude`, `!Zoom`) | all the source reads |
| `minImpact` | From what: any incident (providers open some of no impact while they look into reports), minor or worse, major or worse | any |
| `showAllGood` | While all is well, a quiet tick and the providers followed instead of passing its turn | `false` |

## Data sources

### Services — `uptime/services`

One **profile per set of services** if you like ("work", "home": Settings → Data sources → Services → *Add profile*); each widget picks its profile. Read every minute by default (from 10 s).

| Option | | |
|---|---|---|
| `checks` | The list: a `name` and a `target` each, and for web addresses an `expect`ed text, the `statuses` that count as up (`200-399` after redirects) and `ignoreCertificate` | network |
| `kuma` | An Uptime Kuma status page, as its address shows in the browser (`https://status.example.com/status/home`) | network |
| `gatus` | A Gatus' address (`https://gatus.example.com`) | network |
| `ca` | *Advanced*: a CA of your own (a PEM file): certificates it signed are trusted besides the system's | path |
| `downAfter` | Failures in a row before a service is down (2): one is a blip, shown as *failing* | |
| `latencyWarnMs`, `latencyAlertMs` | Amber, and *slow* in red, from these times to answer (0.8 s, 2 s) | |
| `certWarnDays`, `certAlertDays` | Amber, and red with an alert, from these days left (21, 7; 0: never) | |

What a target can be:

| Target | What is checked |
|---|---|
| `https://example.com/health` | The page answers with a good status (and the expected text), following redirects; the time to its first byte; **its certificate**: the chain (expired, self-signed, unknown issuer, an expired intermediate), the name, the days left |
| `example.com` | The same as `https://example.com` |
| `http://grafana.lan:3000` | The page, without TLS |
| `db.lan:5432`, `tcp://10.0.0.2:22`, `[fd00::2]:22` | A TCP connection opens |
| `tls://mail.example.com:993` | The TLS handshake and its certificate, for anything that isn't a web page (IMAPS, MQTT over TLS, LDAPS) |

A certificate problem makes the check fail, as it would make a browser refuse the site. For a lab's self-signed certificate, better than `ignoreCertificate` (shown, not failed): add your own CA in `ca`.

Uptime Kuma: its **public** status page, the monitors on it and their last beats; a page shows no reason for a failure, so none is made up. Gatus: every endpoint, its group and host, its last results and the condition that failed (`[STATUS] (503) == 200`).

### Providers — `uptime/providers`

Whether the services you depend on have an incident open, from their public status pages (no account), every 5 minutes (from 1 min). One **profile per set** if you like ("work": GitHub, npm; "AI": Claude, OpenAI).

| Option | | Default |
|---|---|---|
| `providers` | GitHub, Claude, Cloudflare, npm, GitLab, OpenAI, Google Cloud, Slack, Bitbucket, DigitalOcean, Discord, Docker, Dropbox, Figma, Linear, Netlify, PyPI, Vercel, Zoom | GitHub, Claude, Cloudflare, npm |
| `pages` | Other status pages: any Atlassian Statuspage, or one that answers like it (incident.io's), as its address shows in the browser | |
| `components` | Only these parts, as the pages name them (`Actions`, `Git Operations`, `!Copilot*`); an incident that names none always counts | all |
| `maintenance` | Maintenance under way too (planned work the provider has started) | `false` |
| `alertFrom` | A full-screen alert for incidents this bad: major or critical, critical only, never | major |

How it reads them, politely:

- **Statuspage** (GitHub, Claude, Cloudflare, npm and most): two small documents, the page's summary of itself (`/api/v2/status.json`, about 200 bytes) and its open incidents (`/api/v2/incidents/unresolved.json`), asked with the ETag of the last answer, so a page with nothing new answers *304* and nothing more. Never the full `summary.json` (Cloudflare's is 220 kB, with hundreds of data centres) unless the page has no list of open incidents: **incident.io**'s pages (OpenAI, Docker, Linear) answer as a Statuspage but only with their summary, a few kB, which names the parts not working well but not the incidents: while it says something is wrong, their last incidents too (`/api/v2/incidents.json`, with its ETag), and the open ones among them are shown and alerted.
- **GitLab** is on status.io: its public status (`api.status.io`), the parts not working well and its incidents.
- **Slack** and **Google Cloud** have their own: Slack's current incidents, Google Cloud's `incidents.json` (asked with `If-Modified-Since`).
- A page that answers *429* or *503* with a time to come back is left alone until then; one that fails keeps its last read for 30 minutes, then the card says it isn't answering (only when it is showing something else: a page that doesn't answer never breaks the quiet).

What it shows is what each provider writes, in its language (English, for all of these); the plugin's own words (how bad, how it stands, since when) are in yours.

Not tried for real: an incident open at GitLab, Slack or Google Cloud while this was written (their quiet answers are recorded, and Slack's and Google Cloud's past incidents are replayed in the tests; GitLab's incidents are read as status.io documents them). AWS and Azure have no status page of this kind and aren't offered.

### Going to a page of its own when something is down

The source's data says `anyDown` (and how many, `down`): with Kiosko's context pages (Editor → page → *Show this page when…*), a page can come up by itself while any service is down: *A source's value* · `uptime/services` · `anyDown` · *is on*. In the config:

```json
"showWhen": [{ "label": "a service down", "source": "uptime/services", "path": "anyDown" }]
```

Or, more simply, keep `uptime/summary` on your usual page: it takes its tile while something is down.

## Alerts

Full screen, from the source (also with no widget, if you turn on **Watch for alerts without a widget** for it in Settings → Data sources):

| | |
|---|---|
| **⟨Service⟩: down** (amber) | After `downAfter` failures in a row, with the reason; gone when it is back. A new outage is a new alert |
| **⟨Service⟩: certificate ends in N d** (amber) | Within `certAlertDays` of its end |
| **⟨Provider⟩: ⟨incident⟩** (amber, even if critical: it is someone else's to fix) | An incident of `alertFrom` or worse, in the parts followed; once per incident, and again if it gets worse |

## Tested against

- **Real servers on this machine**, in the unit tests (on Linux, macOS and Windows, no OpenSSL needed): HTTPS with a good certificate from a CA of the tests', with none trusted, expired, for another name, self-signed, and in date under an expired intermediate (`src/fixtures/tls`, made with `scripts/make-test-certs.sh`); HTTP answering 503, redirecting, in a loop, without the expected text, too slowly; TCP open and refused; TLS alone; a name that doesn't exist.
- **nginx, a slow service, Gatus and Uptime Kuma 2**, in Docker (`scripts/e2e.sh`, Kuma set up by `scripts/e2e/kuma-setup.ts` through its own API): every case above through nginx's published ports, and both monitors read live. Their answers are recorded in `src/fixtures` for the unit tests.
- **Kiosko 0.2.23**, in a sandbox, with the plugin isolated in its own process: a bar screen with the three widgets in Spanish, those servers checked, and the alerts raised and seen.
- **The providers' status pages**, recorded on 8 December 2026 (`src/fixtures/status`): GitHub, Claude, npm, OpenAI, GitLab and Slack quiet; Cloudflare with an incident open and data centres under maintenance; and the incidents of the days before (GitHub's and Claude's critical ones of 7 December, Slack's, Google Cloud's) replayed as they stood at a moment of them. And live, in a Kiosko 0.2.29 sandbox.

```sh
scripts/e2e.sh up
node --conditions=source scripts/e2e/kuma-setup.ts http://127.0.0.1:18001
UPTIME_E2E=1 npm test               # the e2e test too, against them
node --conditions=source scripts/capture-monitors.ts   # src/fixtures/kuma, src/fixtures/gatus
scripts/e2e.sh down
```

Not tried: Uptime Kuma 1.x (its status page API is the same one), status pages behind a login, and checks over IPv6 for real.

## Development

```sh
npm install
npm test          # node:test
npm run check     # TypeScript
npm run build     # dist/index.js, what Kiosko loads
node --conditions=source scripts/screenshots.ts   # docs/*.png
```

To try it in a running Kiosko without publishing: `kiosko plugins link .` and restart Kiosko.

Working on Kiosko and its plugins together: clone them side by side
(`kiosko/` and `kiosko-plugins/kiosko-plugin-uptime/`) and run `npm install` in
`kiosko/`; its workspaces link every plugin found in `../kiosko-plugins`.

## License

MIT. Uptime Kuma and Gatus are their authors'; this plugin reads their APIs and contains none of their code. The providers' status pages are theirs: the plugin reads them as any visitor would, and isn't affiliated with any of them.
