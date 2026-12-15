# INSPEKTA Dashboard — Windows Setup

The default dashboard is the Next.js frontend. Flask remains the backend for
permit scraping, authentication, WhatsApp, and data APIs.

## First-time setup on a PC

1. Install **Python 3.11+** from <https://www.python.org/downloads/> and enable
   **Add python.exe to PATH**.
2. Install **Node.js 20.9+** (prefer the current LTS) from
   <https://nodejs.org/>. Restart Windows or open a new terminal after setup.
3. Copy the project files to the PC, but skip generated or archived folders:
   `.venv`, `_archive`, `NewTemplate\node_modules`, and `NewTemplate\.next`.
   Setup recreates the Python environment, installs frontend dependencies,
   and builds the dashboard on the target PC. Preserve the private `.env`,
   `credentials.json` when using Google Sheets sync, and any existing permit,
   settings, phone-directory, log data files, `swa_records.sqlite3`, and the
   `swa_evidence` folder if you need to keep existing SWA reports and evidence.
4. If `.env` is not present, copy `.env.example` to `.env` and enter the
   required credentials/settings. Never share `.env` publicly.
5. Double-click **`setup.bat`**. It installs Python packages and Chromium,
   installs the locked Next.js dependencies, builds the frontend, then starts
   the dashboard.

Setup does not overwrite `.env` or existing project data. If a copied `.venv`
still points to Python on another PC, setup detects that and recreates it.

## Everyday use

Double-click **`run_dashboard.bat`**. It starts Flask on localhost and the
Next.js dashboard on port 3000, then opens <http://localhost:3000>. Leave the
two server console windows open while the dashboard is in use. Close those
windows to stop the servers. `run_server.bat` remains as a shortcut to the new
launcher for compatibility.

Scheduled runs in **Kontrol Otomasi** can use multiple times on selected days.
Times use the server PC's local time, and each scheduled time runs at most once
per day while the app is running. Keep the host PC on and leave its server
windows open; schedules missed while the app is off are not replayed after a
restart. If another scrape or WhatsApp batch is active at a scheduled time,
automation queues it until that task finishes. Optional automatic WhatsApp
reminders send real messages to pending approvers with available phone numbers
after each successful scheduled scrape.

## Access from another PC on the same network

On the host PC:

1. Reserve a stable IP address for the PC in the router.
2. Allow inbound TCP port **3000** through Windows Firewall. For example, run
   this in an administrator Command Prompt:
   ```bat
   netsh advfirewall firewall add rule name="INSPEKTA Dashboard" dir=in action=allow protocol=TCP localport=3000
   ```
3. From another PC on that network, visit `http://<server-ip>:3000`.

The launcher exposes Next.js to the LAN but binds Flask to localhost on port
5001; do not open port 5001 to the network or expose Flask's development server
to the public internet. The `/swa` view is available on the same dashboard.
Anyone on the LAN who can reach the dashboard can create and edit SWA reports;
the entered editor name is recorded but is not independently authenticated.
Admin login is required to close an SWA report or send its WhatsApp notices.

## Optional: start automatically when Windows logs in

Press **Win+R**, enter `shell:startup`, and place a shortcut to
`run_dashboard.bat` in the Startup folder. This starts both servers when the
user logs in.

## Updating the project

Copy the updated source files to the PC while preserving its `.env` and runtime
data, then run `setup.bat` to reinstall dependencies and rebuild. Setup does
not download or update project source files by itself. Start it with
`run_dashboard.bat`.

## Troubleshooting

- **Python or Node.js not found:** install the required versions and rerun
  setup from a new terminal.
- **Port 3000 or 5001 is already in use:** stop the other service before
  starting INSPEKTA.
- **Flask starts but the dashboard does not:** check the Next.js console window
  for its startup error. The launcher checks Node.js and both ports before
  starting, and verifies that the response on port 3000 contains the INSPEKTA
  page. If Node.js was just installed, restart Windows and run `setup.bat`
  again. Ensure its production build exists at `NewTemplate\.next`.
- **Flask does not respond on port 5001:** the Flask console now stays open if
  startup fails. Read the traceback in the **INSPEKTA Flask API** window; common
  causes include missing Python packages, an invalid `.env` value, or a
  permission problem in the project folder.
- **Dashboard API errors:** confirm Flask starts in its console and the
  dashboard is configured to use `http://127.0.0.1:5001`. The dashboard API
  proxy reads this URL when Next.js starts, so rebuilding is not needed just to
  change Flask's port; restart `run_dashboard.bat` after updating its source.
- **Google Sheets sync fails:** ensure `credentials.json` is present and the
  sheet is shared with the service-account email.
- **Login session does not persist:** configure a stable, private
  `SECRET_KEY` in `.env`.
