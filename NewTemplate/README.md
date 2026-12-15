# INSPEKTA Next.js frontend

This is the default dashboard UI. The Flask app continues to provide scraping,
authentication, permit data, WhatsApp, and other backend APIs. The Next.js
server forwards same-origin `/api/*` requests to Flask using `FLASK_API_URL`.

After admin login, the dashboard provides per-UP3 scraper settings, a durable
serialized scrape queue with non-blocking status/logs, individual WhatsApp
reminders beside pending approvals, and a bulk pending-approver send with
progress and cancellation.
The floating **Log WhatsApp** button opens recent send history for viewers and
admins.

## One-time setup on a Windows PC

1. Install Python 3.11+ and Node.js 20.9+ (the current Node.js LTS is
   recommended). Ensure both are available on `PATH`.
2. Copy the complete project folder to the PC, including the private `.env`,
   `credentials.json` (if Google Sheets sync is used), and the existing runtime
   data files you need to preserve.
3. Double-click `setup.bat` in the project root. It creates the Python
   environment, installs Python and frontend dependencies, downloads Chromium,
   builds the dashboard, and starts INSPEKTA.

The setup does not overwrite `.env` or existing data. If `.env` is missing,
copy `.env.example` to `.env`, fill in the actual credentials and settings,
then run setup again. Keep `.env` and `credentials.json` private.

## Everyday use

Double-click `run_dashboard.bat` in the project root. It starts the local Flask
API and the Next.js dashboard, then opens **http://localhost:3000**. Keep both
server console windows open while using the app. `run_server.bat` is retained
as a compatibility shortcut to this launcher.

## Access from other PCs on the same network

The launcher binds Next.js to all network interfaces and keeps Flask bound to
localhost, so only the dashboard server exposes an inbound port. On the host
PC, allow inbound TCP port **3000** through Windows Firewall and open
`http://<server-ip>:3000` from another PC. Reserve a stable LAN IP or DHCP
reservation for the host. Do not expose Flask's development or API server
directly to the public internet.

## Manual development

Create `NewTemplate/.env.local` with a Flask base URL reachable from the
Next.js server:

```text
FLASK_API_URL=http://127.0.0.1:5000
```

Then run Flask from the project root and, in another terminal, run `pnpm dev`
from `NewTemplate`. Restart Next.js after changing the URL.

For a remote deployment such as Vercel, configure `FLASK_API_URL` in the
deployment environment and use a properly secured HTTPS reverse proxy. A
private LAN address cannot be reached from Vercel.
