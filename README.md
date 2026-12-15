# INSPEKTA Working Permit Scraper

This project logs into the HSSE working-permit site, scrapes selected workflow statuses concurrently, extracts the requested detail fields, and writes them to an Excel workbook.

Web app version: **1.5.0**

## Setup

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m playwright install chromium
```

The default web dashboard is the Next.js frontend in `NewTemplate`. Install
Python 3.11+ and Node.js 20.9+ on Windows, preserve the private `.env`, then
double-click `setup.bat` for first-time installation and build. For daily use,
double-click `run_dashboard.bat`; it starts Flask and Next.js and opens
http://localhost:3000. See [SETUP.md](SETUP.md) for transfer and LAN access
instructions.

Credentials and the listing URL are stored in `.env`. The committed-safe
template is `.env.example`.

## Run

```powershell
python scraper.py
```

The web dashboard lets an admin choose which statuses to scrape. Selected statuses are discovered concurrently, and permit pages are processed with a shared limit of three browser pages at a time across all statuses. Pending and Approved process every available page, while In Progress and Done each have their own page limit (1–1000). A partial scrape updates the selected statuses and retains previously saved records from statuses that were not selected. On each scrape, permits with WP Status Done are automatically marked Done in the separate Status column once their end date is at least two weeks in the past. Scraper and automation settings are saved in `dashboard_settings.json`.

Dashboard and scheduled scrapes are stored in the durable `scrape_jobs.sqlite3`
queue and run one at a time across Unit Pelaksana scopes. Admins can enqueue
every registered unit with **Antrikan semua unit**; jobs use the selected
statuses and page limits and are inserted atomically in unit-list order.
The **Antrean khusus** editor allows selecting, removing, and drag-reordering
units before enqueueing; keyboard-accessible move-up/down controls are also
provided. Selected queued jobs are reordered as requested, while a running job
cannot be interrupted.
Queued work survives an app restart; an interrupted scrape is requeued when
the app starts. The dashboard
shows each job's scope and status while saved data remains available. Direct
`python scraper.py` runs bypass this queue, so do not run the CLI scraper while
the dashboard worker is active. Include `scrape_jobs.sqlite3` in backups if
queued jobs and job history need to be preserved.

The dashboard currently supports the ten UP3s and four UP2 units listed in
`scraper.py`. New units are available for manual selection, but their portal
filters should be verified with a small scrape before enabling schedules or
automatic WhatsApp reminders.

The **Monitoring Unit Pelaksana** dashboard tab compares permit-status counts
across all registered units without adding charts to the main permit view. Its
approval rate counts Approved, In Progress, and Done permits as approved,
divided by all permits for that unit; Pending permits are not counted as
approved.

The **WP Arsip** dashboard section reads all permit rows from the accumulating Google Sheets **Working Permits** worksheet. It requires `SPREADSHEET_ID`, `credentials.json`, and access for the configured service account.

The **Cetak Laporan** tab filters current scraped permits by company, work type,
and status, then exports the selected permits with all scraped columns to XLSX.

The separate **Form SWA** view is available at `/swa` on the same dashboard.
It creates monthly numbered Stop Work Authority reports from scraped permits,
tracks findings and edits, and stores up to two photo evidence files per report
(100 MB each). Reports can be saved as findings and activated when the initial
details are ready. Each report can be printed or saved as PDF from the browser.
Anyone on the dashboard network can create or edit reports; each edit asks
for an editor name and records the before/after values, but the name is not
verified with an individual account. Only admins can send WhatsApp notifications
to the company leader, WP Direksi, or WP Pengawas Pekerjaan. Back up `swa_records.sqlite3` together
with the `swa_evidence` folder to preserve reports, audit history, and evidence.

Admins can update the HSSE username and password from the dashboard. The
password is stored in the server's private `.env` file and is never returned
to the browser.

Admins can configure **Kontrol Otomasi** independently for each Unit Pelaksana,
or apply one shared schedule to all units, with multiple selected times on
selected weekdays using the server's local time. Applying a shared schedule
replaces the per-unit schedules. Each unit/time slot is enqueued at most once.
Due schedules missed during a restart are recovered for up to 24 hours, then
processed serially by the same queue. Optional automatic WhatsApp reminders
run for each unit immediately after its successful scrape and finish before
the next queued scrape starts. The server PC and dashboard
process must remain running for schedules to be detected.

The manual **Kirim ke Pending** WhatsApp batch lets admins select which Unit
Pelaksana are included; recipient preview and send both use the same selection.

For command-line runs, `MAX_PAGES` sets the In Progress and Done limits (default `1`); set it to `0` to process all pages for those two statuses. Pending and Approved always process every available page. Set `HEADLESS=false` to watch the browser while testing.

The output is `working_permits.xlsx` unless `OUTPUT_FILE` is changed in `.env`.
