"""Flask dashboard for the Ping WP working-permits scraper.

Endpoints:
  GET  /            - dashboard page (live data, filters, refresh, logs, WA buttons)
  GET  /api/data    - JSON: all records + unapproved records
  POST /api/refresh - trigger a scraper run in the background (one at a time)
  GET  /api/logs    - JSON: captured scraper log lines + running state
  POST /api/whatsapp/send - send the approval template to a person (Part IV)
"""
from __future__ import annotations

import os
import json
import mimetypes
import re
import secrets
import sqlite3
import threading
import time
import uuid
from contextvars import ContextVar
from contextlib import closing
from datetime import datetime, timedelta
from hmac import compare_digest
from io import BytesIO
from pathlib import Path
from typing import Any

import requests
from dotenv import set_key
from flask import Flask, jsonify, redirect, request, send_file, session
from openpyxl import Workbook
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.utils import secure_filename

import scraper
import scrape_queue
import swa_store

app = Flask(__name__, static_folder="Asset", static_url_path="/asset")
app.secret_key = os.environ.get("SECRET_KEY", secrets.token_hex(32))
app.config["MAX_CONTENT_LENGTH"] = 210 * 1024 * 1024
APP_VERSION = "1.5.0"
SWA_MAX_FILE_BYTES = 100 * 1024 * 1024
SWA_ALLOWED_EXTENSIONS = {
    ".bmp", ".gif", ".heic", ".heif", ".jpeg", ".jpg", ".png", ".webp",
}
SWA_HAZARD_CATEGORIES = (
    "Bahaya Kelistrikan (Electrical Hazards)",
    "Bahaya Ketinggian (Working at Height Hazards)",
    "Bahaya Mekanis & Fisik (Mechanical & Physical Hazards)",
    "Bahaya Lingkungan & Lalu Lintas (Environmental & Traffic Hazards)",
    "Bahaya Ergonomi & Faktor Manusia (Ergonomic & Human Factors)",
    "Bahaya Ruang Terbatas (Confined Space Hazards)",
    "Bahaya Kimia & Material Berbahaya / B3 (Chemical & Hazardous Material Hazards)",
    "Bahaya Pekerjaan Galian & Sipil (Excavation & Civil Work Hazards)",
    "Bahaya Sosial & Keamanan Publik (Social & Public Security Hazards)",
)
# ---- Admin authentication --------------------------------------------------
ADMIN_USER = os.environ.get("ADMIN_USER", "K3L")
ADMIN_PASS = os.environ.get("ADMIN_PASS", "0Accident")
SWA_COMPANY_PHONE_PATH = "/api/swa/company-phones"
# Endpoints a viewer must never reach, even by calling them directly.
ADMIN_ONLY_ENDPOINTS = {
    "/api/refresh", "/api/refresh-all", "/api/refresh-custom",
    "/api/scrape-jobs/notifications/clear",
    "/api/permits/mark-done", "/api/permits/mark-undone",
    "/api/whatsapp/send", "/api/whatsapp/send-pending",
    "/api/whatsapp/cancel-batch", "/api/whatsapp/pending-preview",
    "/api/phones", "/api/settings", "/api/automation",
    "/api/hsse-credentials", SWA_COMPANY_PHONE_PATH,
}
ACTIVE_QUEUE_JOB_ID: ContextVar[str | None] = ContextVar(
    "active_queue_job_id",
    default=None,
)


def is_admin() -> bool:
    return bool(session.get("admin"))


def management_representative_unlocked(record: dict[str, str]) -> bool:
    required_roles = (
        "Pengawas Pekerjaan",
        "Supervisor K3L",
        "Direksi Pekerjaan",
    )
    return all(
        record.get(scraper.ROLE_STATUS_FIELDS[role], "").strip().upper() == "APPROVED"
        for role in required_roles
    )


@app.before_request
def require_admin_for_protected_endpoints():
    # Static files and the page itself stay open; only mutating/data APIs are gated.
    indexed_phone_mutation = (
        request.method in {"PUT", "DELETE"}
        and re.fullmatch(r"/api/phones/\d+", request.path) is not None
    )
    company_phone_mutation = (
        request.path == SWA_COMPANY_PHONE_PATH and request.method == "POST"
    ) or (
        request.method in {"PUT", "DELETE"}
        and re.fullmatch(r"/api/swa/company-phones/[0-9a-f]{32}", request.path) is not None
    )
    protected_swa_action = re.fullmatch(
        r"/api/swa/[0-9a-f]{32}/notify/[a-z_]+",
        request.path,
    ) is not None
    protected_scrape_job_logs = (
        request.method == "GET"
        and re.fullmatch(r"/api/scrape-jobs/[0-9a-f]{32}/logs", request.path) is not None
    )
    if (
        request.path in ADMIN_ONLY_ENDPOINTS
        or indexed_phone_mutation
        or company_phone_mutation
        or protected_swa_action
        or protected_scrape_job_logs
    ) and not is_admin():
        return jsonify(ok=False, error="Admin login required."), 403
    return None


@app.errorhandler(413)
def request_too_large(error: RequestEntityTooLarge):
    return jsonify(ok=False, error="Ukuran unggahan melebihi batas server."), error.code or 413


@app.post("/api/auth/login")
def auth_login():
    payload = request.get_json(silent=True) or {}
    user = str(payload.get("user", ""))
    password = str(payload.get("pass", ""))
    if compare_digest(user, ADMIN_USER) and compare_digest(password, ADMIN_PASS):
        session["admin"] = True
        session.permanent = True
        return jsonify(ok=True)
    time.sleep(1)  # slow down brute-force attempts
    return jsonify(ok=False, error="Invalid credentials."), 401


@app.post("/api/auth/logout")
def auth_logout():
    session.pop("admin", None)
    return jsonify(ok=True)


@app.get("/api/auth/status")
def auth_status():
    return jsonify(admin=is_admin(), spreadsheet_url=scraper.SPREADSHEET_ID and
                   f"https://docs.google.com/spreadsheets/d/{scraper.SPREADSHEET_ID}" or None)

# ---- Scraper state ---------------------------------------------------------
STATE_LOCK = threading.Lock()
RUN_LOCK = threading.Lock()  # only one scraper run at a time
QUEUE_WORKER_THREAD: threading.Thread | None = None
QUEUE_WORKER_LOCK = threading.Lock()
SCRAPE_QUEUE_DB_PATH = scrape_queue.QUEUE_DB_PATH
LOG_LINES: list[str] = []
RUNNING = False
LAST_RUN: str = "never"
LAST_SCRAPED: str = "never"
RECORDS: list[dict[str, str]] = []
UNAPPROVED: list[dict[str, str]] = []
SETTINGS_FILE = scraper.ROOT / "dashboard_settings.json"
SETTINGS_LOCK = threading.Lock()
AUTOMATION_WEEKDAYS = (
    "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY",
    "FRIDAY", "SATURDAY", "SUNDAY",
)
AUTOMATION_THREAD: threading.Thread | None = None
AUTOMATION_THREAD_LOCK = threading.Lock()
SCRAPE_STATUSES = list(scraper.STATUS_IDS)
SCRAPE_PAGE_LIMITS = {
    "IN_PROGRESS": scraper.MAX_PAGES,
    "DONE": scraper.MAX_PAGES,
}
SCRAPE_SCOPE_ID = scraper.DEFAULT_SCOPE_ID
ALL_UNITS_SCOPE_ID = "all"
PHONE_FILE = scraper.PHONE_FILE
DIRECTORY_LOCK = threading.Lock()
BATCH_LOCK = threading.Lock()
BATCH_CANCEL = threading.Event()
BATCH_DELAY_SECONDS = 2
BATCH_STATUS: dict[str, object] = {
    "running": False,
    "total": 0,
    "sent": 0,
    "failed": 0,
    "current": "",
    "cancel_requested": False,
    "started_at": None,
    "finished_at": None,
    "errors": [],
}
WEBHOOK_DB = scraper.ROOT / "webhook_events.sqlite3"
WA_LOG_DB = scraper.ROOT / "wa_send_log.sqlite3"
WEBHOOK_TOKEN_FILE = scraper.ROOT / ".webhook_token"
WEBHOOK_TOKEN = os.environ.get("WA_WEBHOOK_TOKEN", "").strip()
HSSE_CREDENTIAL_LOCK = threading.Lock()


def initialize_wa_log_db() -> None:
    with closing(sqlite3.connect(WA_LOG_DB)) as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS wa_send_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                permit_no TEXT NOT NULL,
                role TEXT NOT NULL,
                target TEXT NOT NULL,
                phone TEXT NOT NULL,
                ok INTEGER NOT NULL,
                error TEXT,
                sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        connection.commit()


def log_wa_send(permit_no: str, role: str, target: str, phone: str, ok: bool, error: str = "") -> None:
    try:
        with closing(sqlite3.connect(WA_LOG_DB)) as connection:
            connection.execute(
                "INSERT INTO wa_send_log (permit_no, role, target, phone, ok, error, sent_at) VALUES (?,?,?,?,?,?,?)",
                (
                    permit_no, role, target, phone,
                    1 if ok else 0, error,
                    datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                ),
            )
            connection.commit()
    except sqlite3.Error:
        pass


def wa_log_for_permit(permit_no: str) -> list[dict[str, str]]:
    try:
        with closing(sqlite3.connect(WA_LOG_DB)) as connection:
            connection.row_factory = sqlite3.Row
            rows = connection.execute(
                "SELECT permit_no, role, target, phone, ok, error, sent_at FROM wa_send_log"
                " WHERE permit_no = ? ORDER BY sent_at DESC, id DESC",
                (permit_no,),
            ).fetchall()
        return [dict(row) for row in rows]
    except sqlite3.Error:
        return []


def webhook_token() -> str:
    global WEBHOOK_TOKEN
    if WEBHOOK_TOKEN:
        return WEBHOOK_TOKEN
    try:
        WEBHOOK_TOKEN = WEBHOOK_TOKEN_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        WEBHOOK_TOKEN = secrets.token_urlsafe(32)
        WEBHOOK_TOKEN_FILE.write_text(WEBHOOK_TOKEN, encoding="utf-8")
    return WEBHOOK_TOKEN


def initialize_webhook_db() -> None:
    with closing(sqlite3.connect(WEBHOOK_DB)) as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS webhook_events (
                event_id TEXT PRIMARY KEY,
                event_type TEXT NOT NULL,
                occurred_at TEXT,
                message_id TEXT,
                customer_id TEXT,
                customer_phone TEXT,
                channel TEXT,
                direction TEXT,
                message_type TEXT,
                content TEXT,
                payload_json TEXT NOT NULL,
                received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        connection.commit()


webhook_token()
initialize_webhook_db()
initialize_wa_log_db()
swa_store.initialize()


def read_persisted_dashboard_settings() -> dict[str, object]:
    try:
        settings = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        app.logger.exception("Could not read dashboard settings from %s", SETTINGS_FILE)
        return {}
    if not isinstance(settings, dict):
        app.logger.warning("Dashboard settings in %s must be a JSON object.", SETTINGS_FILE)
        return {}
    return settings


def write_persisted_dashboard_settings(settings: dict[str, object]) -> None:
    temporary_file = SETTINGS_FILE.with_name(f"{SETTINGS_FILE.name}.tmp")
    temporary_file.write_text(
        json.dumps(settings, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary_file.replace(SETTINGS_FILE)


def load_dashboard_settings() -> dict[str, object]:
    global SCRAPE_STATUSES, SCRAPE_PAGE_LIMITS, SCRAPE_SCOPE_ID
    legacy_max_pages = scraper.MAX_PAGES
    settings = read_persisted_dashboard_settings()
    try:
        legacy_max_pages = int(settings.get("max_pages", legacy_max_pages))
        selected_statuses = settings.get("selected_statuses", list(scraper.STATUS_IDS))
        if isinstance(selected_statuses, list):
            valid_statuses = [status for status in selected_statuses if status in scraper.STATUS_IDS]
            if valid_statuses:
                SCRAPE_STATUSES = list(dict.fromkeys(valid_statuses))
        page_limits = settings.get("page_limits", {})
        if not isinstance(page_limits, dict):
            page_limits = {}
        for status in ("IN_PROGRESS", "DONE"):
            raw_limit = page_limits.get(status, legacy_max_pages)
            try:
                limit = int(raw_limit)
            except (TypeError, ValueError):
                limit = legacy_max_pages
            SCRAPE_PAGE_LIMITS[status] = max(1, min(limit, 1000))
        scope_id = settings.get("unit_scope_id", scraper.DEFAULT_SCOPE_ID)
        valid_scope_ids = {scope["id"] for scope in scraper.UP3_SCOPES}
        SCRAPE_SCOPE_ID = (
            scope_id
            if isinstance(scope_id, str) and scope_id in valid_scope_ids
            else scraper.DEFAULT_SCOPE_ID
        )
    except (TypeError, ValueError):
        app.logger.exception("Dashboard scrape settings contain invalid values.")
    return {
        "selected_statuses": SCRAPE_STATUSES,
        "in_progress_max_pages": SCRAPE_PAGE_LIMITS["IN_PROGRESS"],
        "done_max_pages": SCRAPE_PAGE_LIMITS["DONE"],
        "unit_scope_id": SCRAPE_SCOPE_ID,
        "up3_scopes": scraper.UP3_SCOPES,
    }


def save_dashboard_settings(
    selected_statuses: list[str],
    page_limits: dict[str, int],
    scope_id: str = scraper.DEFAULT_SCOPE_ID,
) -> None:
    global SCRAPE_STATUSES, SCRAPE_PAGE_LIMITS, SCRAPE_SCOPE_ID
    SCRAPE_STATUSES = selected_statuses
    SCRAPE_PAGE_LIMITS = dict(page_limits)
    SCRAPE_SCOPE_ID = scope_id
    with SETTINGS_LOCK:
        settings = read_persisted_dashboard_settings()
        settings.update({
            "selected_statuses": SCRAPE_STATUSES,
            "page_limits": SCRAPE_PAGE_LIMITS,
            "unit_scope_id": SCRAPE_SCOPE_ID,
        })
        write_persisted_dashboard_settings(settings)


def load_automation_settings(
    scope_id: str = scraper.DEFAULT_SCOPE_ID,
) -> dict[str, object]:
    raw_automation = read_persisted_dashboard_settings().get("automation", {})
    if not isinstance(raw_automation, dict):
        raw_automation = {}
    per_scope = raw_automation.get("per_scope", {})
    per_scope = per_scope if isinstance(per_scope, dict) else {}
    raw = per_scope.get(scope_id)
    if not isinstance(raw, dict):
        raw = raw_automation if scope_id == scraper.DEFAULT_SCOPE_ID else {}
    days = raw.get("days", [])
    if not isinstance(days, list):
        days = []
    selected_days = list(dict.fromkeys(day for day in days if day in AUTOMATION_WEEKDAYS))
    raw_times = raw.get("times", [raw.get("time", "08:00")])
    if not isinstance(raw_times, list):
        raw_times = []
    times = sorted({
        run_time for run_time in raw_times
        if isinstance(run_time, str) and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", run_time)
    })
    if not times:
        times = ["08:00"]
    raw_run_keys = raw.get("last_run_keys", [])
    last_run_keys = list(dict.fromkeys(
        key for key in raw_run_keys
        if isinstance(key, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}@(?:[01]\d|2[0-3]):[0-5]\d", key)
    )) if isinstance(raw_run_keys, list) else []
    legacy_last_run_date = raw.get("last_run_date", "")
    if isinstance(legacy_last_run_date, str) and legacy_last_run_date:
        last_run_keys.append(f"{legacy_last_run_date}@{raw.get('time', times[0])}")
        last_run_keys = list(dict.fromkeys(last_run_keys))
    return {
        "unit_scope_id": scope_id,
        "updated_at": raw.get("updated_at", "") if isinstance(raw.get("updated_at", ""), str) else "",
        "days": selected_days,
        "times": times,
        "send_whatsapp": raw.get("send_whatsapp") is True,
        "last_run_date": legacy_last_run_date if isinstance(legacy_last_run_date, str) else "",
        "last_run_keys": last_run_keys[-100:],
    }


def load_all_automation_settings() -> dict[str, object]:
    settings = [
        load_automation_settings(scope["id"])
        for scope in scraper.UP3_SCOPES
    ]
    first = settings[0]
    same_schedule = all(
        (item["days"], item["times"], item["send_whatsapp"])
        == (first["days"], first["times"], first["send_whatsapp"])
        for item in settings[1:]
    )
    return {
        "unit_scope_id": ALL_UNITS_SCOPE_ID,
        "updated_at": max(str(item["updated_at"]) for item in settings),
        "days": first["days"] if same_schedule else [],
        "times": first["times"] if same_schedule else ["08:00"],
        "send_whatsapp": first["send_whatsapp"] if same_schedule else False,
        "last_run_date": max(str(item["last_run_date"]) for item in settings),
        "last_run_keys": [],
        "mixed_settings": not same_schedule,
    }


def save_automation_settings(
    days: list[str],
    times: list[str],
    send_whatsapp: bool,
    scope_id: str = scraper.DEFAULT_SCOPE_ID,
) -> None:
    if scope_id not in {scope["id"] for scope in scraper.UP3_SCOPES}:
        raise ValueError(f"Unsupported Unit Pelaksana scope: {scope_id}")
    with SETTINGS_LOCK:
        settings = read_persisted_dashboard_settings()
        automation = settings.get("automation", {})
        automation = dict(automation) if isinstance(automation, dict) else {}
        per_scope = automation.get("per_scope", {})
        per_scope = dict(per_scope) if isinstance(per_scope, dict) else {}
        current_settings = load_automation_settings(scope_id)
        saved = {
            "days": days,
            "times": times,
            "send_whatsapp": send_whatsapp,
            "updated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "last_run_date": current_settings["last_run_date"],
            "last_run_keys": current_settings["last_run_keys"],
        }
        per_scope[scope_id] = saved
        automation["per_scope"] = per_scope
        if scope_id == scraper.DEFAULT_SCOPE_ID:
            automation.update(saved)
        settings["automation"] = automation
        write_persisted_dashboard_settings(settings)


def save_automation_settings_for_all(
    days: list[str],
    times: list[str],
    send_whatsapp: bool,
) -> None:
    with SETTINGS_LOCK:
        settings = read_persisted_dashboard_settings()
        automation = settings.get("automation", {})
        automation = dict(automation) if isinstance(automation, dict) else {}
        per_scope = automation.get("per_scope", {})
        per_scope = dict(per_scope) if isinstance(per_scope, dict) else {}
        updated_at = datetime.now().astimezone().isoformat(timespec="seconds")
        for scope in scraper.UP3_SCOPES:
            scope_id = scope["id"]
            current_settings = load_automation_settings(scope_id)
            saved = {
                "days": days,
                "times": times,
                "send_whatsapp": send_whatsapp,
                "updated_at": updated_at,
                "last_run_date": current_settings["last_run_date"],
                "last_run_keys": current_settings["last_run_keys"],
            }
            per_scope[scope_id] = saved
            if scope_id == scraper.DEFAULT_SCOPE_ID:
                automation.update(saved)
        automation["per_scope"] = per_scope
        settings["automation"] = automation
        write_persisted_dashboard_settings(settings)


def save_phone_directory(entries: list[dict[str, str]]) -> None:
    lines = ["Nama Staff\tJabatan\tNomor WA"]
    lines.extend(f"{entry['name']}\t{entry['role']}\t{entry['phone']}" for entry in entries)
    PHONE_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")


def parse_scrape_options(payload: dict[str, object]) -> tuple[list[str], dict[str, int]]:
    raw_statuses = payload.get("selected_statuses", payload.get("statuses", SCRAPE_STATUSES))
    if not isinstance(raw_statuses, list):
        raise ValueError("Choose one or more statuses to scrape.")
    statuses = list(dict.fromkeys(
        str(status).upper() for status in raw_statuses
        if isinstance(status, str) and status.upper() in scraper.STATUS_IDS
    ))
    if len(statuses) != len(raw_statuses):
        raise ValueError("One or more selected statuses are invalid.")
    if not statuses:
        raise ValueError("Choose at least one status to scrape.")

    legacy_limit = payload.get("max_pages")
    page_limits: dict[str, int] = {}
    for status, key in (
        ("IN_PROGRESS", "in_progress_max_pages"),
        ("DONE", "done_max_pages"),
    ):
        raw_limit = payload.get(key, legacy_limit)
        if raw_limit is None:
            raw_limit = SCRAPE_PAGE_LIMITS[status]
        if isinstance(raw_limit, bool):
            raise ValueError("Page limits must be whole numbers between 1 and 1000.")
        if isinstance(raw_limit, float) and not raw_limit.is_integer():
            raise ValueError("Page limits must be whole numbers between 1 and 1000.")
        try:
            limit = int(raw_limit)
        except (TypeError, ValueError):
            raise ValueError("Page limits must be whole numbers between 1 and 1000.") from None
        if not 1 <= limit <= 1000:
            raise ValueError("Page limits must be between 1 and 1000.")
        page_limits[status] = limit
    return statuses, page_limits


load_dashboard_settings()


def log_sink(message: str) -> None:
    line = f"[{datetime.now().strftime('%H:%M:%S')}] {message}"
    with STATE_LOCK:
        LOG_LINES.append(line)
    job_id = ACTIVE_QUEUE_JOB_ID.get()
    if job_id is not None:
        try:
            scrape_queue.append_log(job_id, line, db_path=SCRAPE_QUEUE_DB_PATH)
        except (OSError, sqlite3.Error):
            app.logger.exception("Could not save log for scrape job %s.", job_id)
    with STATE_LOCK:
        print(line, flush=True)


scraper.LOG_SINK = log_sink


def refresh_data_from_outputs() -> None:
    """Reload records from the last scrape (records are kept in memory by the runner)."""
    with STATE_LOCK:
        for record in runner_records:
            record.setdefault(scraper.SCOPE_FIELD, scraper.DEFAULT_SCOPE_ID)
        RECORDS.clear()
        RECORDS.extend(runner_records)
        UNAPPROVED.clear()
        UNAPPROVED.extend(unapproved_records(runner_records))


def unapproved_records(records: list[dict[str, str]]) -> list[dict[str, str]]:
    return [record for record in records if scraper.is_unapproved(record)]


def refresh_phone_enrichment() -> None:
    """Apply the current phone directory to the cached permit rows."""
    scraper.enrich_with_phones(runner_records, scraper.load_phone_directory())
    refresh_data_from_outputs()


runner_records: list[dict[str, str]] = []


def run_scraper_thread(
    selected_statuses: list[str] | None = None,
    page_limits: dict[str, int] | None = None,
    scope_id: str | None = None,
) -> bool:
    global RUNNING, LAST_RUN, LAST_SCRAPED, runner_records
    if not RUN_LOCK.acquire(blocking=False):
        log_sink("Refresh requested but a scrape is already running; skipped.")
        return False
    selected_statuses = list(SCRAPE_STATUSES) if selected_statuses is None else selected_statuses
    page_limits = dict(SCRAPE_PAGE_LIMITS) if page_limits is None else page_limits
    scope_id = SCRAPE_SCOPE_ID if scope_id is None else scope_id
    scope_label = next(
        scope["label"] for scope in scraper.UP3_SCOPES if scope["id"] == scope_id
    )
    succeeded = False
    try:
        with STATE_LOCK:
            RUNNING = True
            LOG_LINES.clear()
        log_sink("Scrape started...")
        log_sink(f"Unit Pelaksana scope: {scope_label}")
        log_sink(f"Selected statuses: {', '.join(selected_statuses)}")
        log_sink(
            "Page limits: "
            f"In Progress={page_limits['IN_PROGRESS']}, Done={page_limits['DONE']}; "
            "Pending and Approved=all pages"
        )
        started = time.time()
        try:
            with HSSE_CREDENTIAL_LOCK:
                runner_records = scraper.run_scraper(
                    selected_statuses,
                    page_limits,
                    scope_id,
                )
            refresh_data_from_outputs()
            LAST_SCRAPED = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            succeeded = True
            log_sink(f"Scrape finished in {time.time() - started:.0f}s "
                     f"({len(runner_records)} records, "
                     f"{len(UNAPPROVED)} unapproved).")
        except Exception as exc:  # noqa: BLE001 - surface any failure in logs
            log_sink(f"Scrape failed: {exc}")
        with STATE_LOCK:
            RUNNING = False
            LAST_RUN = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        return succeeded
    finally:
        RUN_LOCK.release()


def run_queued_scrape_job(job: dict[str, Any]) -> None:
    job_id = str(job["id"])
    scope_id = str(job["scope_id"])
    succeeded = False
    notification_result: str | None = None
    context_token = ACTIVE_QUEUE_JOB_ID.set(job_id)
    try:
        log_sink(
            f"Running {job['source']} scrape job {job_id} for "
            f"{next(scope['label'] for scope in scraper.UP3_SCOPES if scope['id'] == scope_id)}."
        )
        succeeded = run_scraper_thread(
            list(job["selected_statuses"]),
            dict(job["page_limits"]),
            scope_id,
        )
        if succeeded and job["send_whatsapp"]:
            started, message = start_pending_whatsapp_batch(scope_id)
            if not started:
                notification_result = f"Not started: {message}"
                log_sink(f"Queued job {job_id} WhatsApp step skipped: {message}")
            else:
                log_sink(f"Queued job {job_id} waiting for its WhatsApp batch to finish.")
                while True:
                    with BATCH_LOCK:
                        if not BATCH_STATUS["running"]:
                            sent = int(BATCH_STATUS["sent"])
                            failed = int(BATCH_STATUS["failed"])
                            break
                    time.sleep(0.5)
                notification_result = f"Sent {sent}; failed {failed}."
        scrape_queue.finish(
            job_id,
            succeeded=succeeded,
            error=None if succeeded else "Scrape failed; review the scraper log.",
            notification_result=notification_result,
            db_path=SCRAPE_QUEUE_DB_PATH,
        )
        log_sink(
            f"Queue job {job_id} "
            f"{'completed' if succeeded else 'failed'}."
        )
    except Exception as exc:  # noqa: BLE001 - persist unexpected worker failures
        app.logger.exception("Scrape queue job %s failed unexpectedly.", job_id)
        try:
            scrape_queue.finish(
                job_id,
                succeeded=False,
                error=str(exc),
                notification_result=notification_result,
                db_path=SCRAPE_QUEUE_DB_PATH,
            )
        except Exception:
            app.logger.exception("Could not persist failure for scrape queue job %s.", job_id)
    finally:
        ACTIVE_QUEUE_JOB_ID.reset(context_token)


def scrape_queue_worker_loop() -> None:
    while True:
        try:
            with STATE_LOCK:
                scrape_running = RUNNING
            with BATCH_LOCK:
                whatsapp_running = bool(BATCH_STATUS["running"])
            if scrape_running or whatsapp_running:
                time.sleep(0.5)
                continue
            job = scrape_queue.claim_next(SCRAPE_QUEUE_DB_PATH)
            if job is None:
                time.sleep(0.5)
                continue
            run_queued_scrape_job(job)
        except Exception:
            app.logger.exception("Scrape queue worker cycle failed.")
            time.sleep(1)


def start_scrape_queue_worker() -> None:
    global QUEUE_WORKER_THREAD
    with QUEUE_WORKER_LOCK:
        if QUEUE_WORKER_THREAD is not None and QUEUE_WORKER_THREAD.is_alive():
            return
        scrape_queue.initialize(SCRAPE_QUEUE_DB_PATH)
        recovered = scrape_queue.recover_interrupted(SCRAPE_QUEUE_DB_PATH)
        if recovered:
            log_sink(f"Requeued {recovered} interrupted scrape job(s) after restart.")
        QUEUE_WORKER_THREAD = threading.Thread(
            target=scrape_queue_worker_loop,
            name="inspekta-scrape-queue",
            daemon=True,
        )
        QUEUE_WORKER_THREAD.start()


# ---- WhatsApp (Part IV) ----------------------------------------------------
WA_API_BASE = os.environ.get("WA_API_BASE", "https://chat.api.co.id/api/v1")
WA_API_KEY = os.environ.get("WA_API_KEY", "")
WA_TEMPLATE_NAME = os.environ.get("WA_TEMPLATE_NAME", "")
WA_PHONE_NUMBER_ID = os.environ.get("WA_PHONE_NUMBER_ID", "")
WA_HEADERS = {"Authorization": f"Bearer {WA_API_KEY}"}


def whatsapp_phone_number_id() -> str:
    """Resolve the sender phone-number id once via the provider API, else use env."""
    if WA_PHONE_NUMBER_ID:
        return WA_PHONE_NUMBER_ID
    if not WA_API_KEY:
        return ""
    try:
        response = requests.get(
            f"{WA_API_BASE}/public/phone-numbers",
            headers={"Authorization": f"Bearer {WA_API_KEY}"},
            timeout=15,
        )
        response.raise_for_status()
        data = response.json().get("data", [])
        return data[0]["id"] if data else ""
    except Exception:
        return ""


def send_whatsapp_template(
    phone: str,
    target: str,
    permit_no: str,
    pekerjaan: str,
    subunit: str,
    sender_id: str,
) -> tuple[bool, str]:
    def param(value: str) -> str:
        return (value or "").strip() or "-"

    try:
        response = requests.post(
            f"{WA_API_BASE}/public/messages/send",
            headers=WA_HEADERS,
            json={
                "phone_number": phone,
                "channel": "whatsapp",
                "message_type": "template",
                "whatsapp_phone_number_id": sender_id,
                "template": {
                    "name": WA_TEMPLATE_NAME,
                    "language": {"code": "id"},
                    "components": [
                        {
                            "type": "body",
                            "parameters": [
                                {"type": "text", "text": param(target)},
                                {"type": "text", "text": param(permit_no)},
                                {"type": "text", "text": param(pekerjaan)},
                                {"type": "text", "text": param(subunit)},
                            ],
                        }
                    ],
                },
            },
            timeout=30,
        )
        if response.ok:
            return True, ""
        try:
            detail = response.json().get("error", {}).get("message", "")
        except (ValueError, AttributeError):
            detail = response.text[:200]
        return False, f"{response.status_code}: {detail or 'Provider rejected the message.'}"
    except requests.RequestException as exc:
        return False, str(exc)


def pending_approval_messages(
    records: list[dict[str, str]],
    scope_ids: set[str] | None = None,
) -> tuple[list[dict[str, str]], int, list[dict[str, str]]]:
    messages: list[dict[str, str]] = []
    pending_permits: set[str] = set()
    missing_contacts: list[dict[str, str]] = []
    for record in records:
        if scope_ids is not None and record.get(
            scraper.SCOPE_FIELD,
            scraper.DEFAULT_SCOPE_ID,
        ) not in scope_ids:
            continue
        permit_no = (record.get("No. Formulir") or "").strip()
        pending_roles = [
            role for role, status_field in scraper.ROLE_STATUS_FIELDS.items()
            if record.get(status_field) == "PENDING"
        ]
        if pending_roles:
            pending_permits.add(permit_no or f"permit-{id(record)}")
        phones_for_permit: set[str] = set()
        for role in pending_roles:
            phone = re.sub(r"\D", "", record.get(scraper.ROLE_PHONE_FIELDS.get(role, ""), ""))
            if not phone:
                missing_contacts.append({
                    "name": record.get(role, "").strip(),
                    "role": role,
                    "permit_no": permit_no,
                })
                continue
            if phone in phones_for_permit:
                continue
            phones_for_permit.add(phone)
            messages.append({
                "phone": phone,
                "target": record.get(role, ""),
                "role": role,
                "permit_no": permit_no,
                "pekerjaan": record.get("Nama Pekerjaan", ""),
                "subunit": record.get("Subunit Pelaksana", ""),
            })
    return messages, len(pending_permits), missing_contacts


def start_pending_whatsapp_batch(
    scope_id: str | None = None,
    scope_ids: set[str] | None = None,
) -> tuple[bool, str]:
    global BATCH_STATUS
    if not WA_API_KEY or not WA_TEMPLATE_NAME:
        return False, "WhatsApp API and template are not configured."
    sender_id = whatsapp_phone_number_id()
    if not sender_id:
        return False, "Could not resolve the WhatsApp sender number."
    with STATE_LOCK:
        if RUNNING:
            return False, "Wait for the scraper to finish before starting a bulk send."
        records = [
            dict(record)
            for record in RECORDS
            if (
                scope_ids is not None
                and record.get(scraper.SCOPE_FIELD, scraper.DEFAULT_SCOPE_ID) in scope_ids
            ) or (
                scope_ids is None
                and (
                    scope_id is None
                    or record.get(scraper.SCOPE_FIELD, scraper.DEFAULT_SCOPE_ID) == scope_id
                )
            )
        ]
    messages, permits, missing_contacts = pending_approval_messages(records)
    if not messages:
        return False, "No pending approval contacts with phone numbers were found."
    with BATCH_LOCK:
        if BATCH_STATUS["running"]:
            return False, "A bulk send is already running."
        BATCH_CANCEL.clear()
        BATCH_STATUS = {
            "running": True,
            "total": len(messages),
            "permits": permits,
            "sent": 0,
            "failed": 0,
            "missing_phones": len(missing_contacts),
            "current": "",
            "cancel_requested": False,
            "started_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "finished_at": None,
            "errors": [],
        }
    threading.Thread(target=run_pending_batch, args=(messages, sender_id), daemon=True).start()
    log_sink(f"Bulk WhatsApp started: {len(messages)} messages across {permits} permits")
    return True, f"Bulk WhatsApp started: {len(messages)} messages across {permits} permits."


def run_pending_batch(messages: list[dict[str, str]], sender_id: str) -> None:
    global BATCH_STATUS
    try:
        for index, message in enumerate(messages):
            if BATCH_CANCEL.is_set():
                break
            with BATCH_LOCK:
                BATCH_STATUS["current"] = (
                    f"{message['target']} · {message['permit_no']}"
                )
            ok, error = send_whatsapp_template(
                message["phone"], message["target"], message["permit_no"],
                message["pekerjaan"], message["subunit"], sender_id,
            )
            with BATCH_LOCK:
                key = "sent" if ok else "failed"
                BATCH_STATUS[key] = int(BATCH_STATUS[key]) + 1
                if not ok and len(BATCH_STATUS["errors"]) < 20:
                    BATCH_STATUS["errors"].append({
                        "target": message["target"],
                        "permit_no": message["permit_no"],
                        "error": error,
                    })
            if ok:
                log_sink(f"Bulk WhatsApp sent to {message['phone']} for {message['permit_no']}")
            else:
                log_sink(f"Bulk WhatsApp failed for {message['permit_no']}: {error}")
            log_wa_send(
                message["permit_no"], message.get("role", ""),
                message["target"], message["phone"], ok, error or "",
            )
            if index < len(messages) - 1 and BATCH_CANCEL.wait(BATCH_DELAY_SECONDS):
                break
    finally:
        with BATCH_LOCK:
            BATCH_STATUS["running"] = False
            BATCH_STATUS["current"] = ""
            BATCH_STATUS["cancel_requested"] = BATCH_CANCEL.is_set()
            BATCH_STATUS["finished_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")


@app.post("/api/whatsapp/send")
def whatsapp_send():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify(ok=False, error="Permintaan WhatsApp tidak valid."), 400
    role = str(payload.get("role", "")).strip()
    permit_no = str(payload.get("permit_no", "")).strip()
    if role == "Management Representatif":
        with STATE_LOCK:
            permit = next(
                (
                    record for record in RECORDS
                    if record.get("No. Formulir", "").strip() == permit_no
                ),
                None,
            )
            permit_snapshot = dict(permit) if permit else None
        if permit_snapshot is None:
            return jsonify(ok=False, error="Izin kerja tidak ditemukan."), 404
        if not management_representative_unlocked(permit_snapshot):
            return jsonify(
                ok=False,
                error="WhatsApp Management Representatif terkunci sampai Pengawas Pekerjaan, Supervisor K3L, dan Direksi Pekerjaan menyetujui.",
            ), 409
    phone = (payload.get("phone") or "").strip()
    if not phone:
        return jsonify(ok=False, error="Missing phone number"), 400
    if not WA_API_KEY or not WA_TEMPLATE_NAME:
        return jsonify(
            ok=False,
            error="WhatsApp API not configured. Set WA_API_KEY and WA_TEMPLATE_NAME in .env.",
        ), 503
    sender_id = whatsapp_phone_number_id()
    if not sender_id:
        return jsonify(ok=False, error="Could not resolve whatsapp_phone_number_id."), 503
    ok, error = send_whatsapp_template(
        phone,
        payload.get("target", ""),
        payload.get("permit_no", ""),
        payload.get("pekerjaan", ""),
        payload.get("subunit", ""),
        sender_id,
    )
    log_wa_send(
        permit_no,
        role,
        payload.get("target", ""),
        phone,
        ok,
        error or "",
    )
    if not ok:
        log_sink(f"WhatsApp send to {phone} failed: {error}")
        return jsonify(ok=False, error=error), 502
    log_sink(f"WhatsApp template sent to {phone} for {permit_no}")
    return jsonify(ok=True)


@app.get("/api/whatsapp/log/<path:permit_no>")
def whatsapp_log(permit_no: str):
    return jsonify(entries=wa_log_for_permit(permit_no.strip()))


@app.get("/api/whatsapp/logs")
def whatsapp_logs():
    try:
        with closing(sqlite3.connect(WA_LOG_DB, timeout=10)) as connection:
            connection.row_factory = sqlite3.Row
            rows = connection.execute(
                "SELECT permit_no, role, target, phone, ok, error, sent_at "
                "FROM wa_send_log ORDER BY sent_at DESC, id DESC LIMIT 500"
            ).fetchall()
        return jsonify(entries=[dict(row) for row in rows], limit=500)
    except sqlite3.Error:
        app.logger.exception("Could not load WhatsApp send history")
        return jsonify(ok=False, error="WhatsApp history is temporarily unavailable."), 503


@app.get("/api/whatsapp/pending-preview")
def whatsapp_pending_preview():
    raw_scope_ids = request.args.get("unit_scope_ids")
    scope_ids: set[str] | None = None
    if raw_scope_ids is not None:
        requested_scope_ids = [value for value in raw_scope_ids.split(",") if value]
        valid_scope_ids = {scope["id"] for scope in scraper.UP3_SCOPES}
        if (
            not requested_scope_ids
            or len(set(requested_scope_ids)) != len(requested_scope_ids)
            or set(requested_scope_ids) - valid_scope_ids
        ):
            return jsonify(ok=False, error="Choose valid Unit Pelaksana scopes."), 400
        scope_ids = set(requested_scope_ids)
    with STATE_LOCK:
        records = [dict(record) for record in RECORDS]
    messages, permits, missing_contacts = pending_approval_messages(records, scope_ids)
    return jsonify(
        permits=permits,
        messages=len(messages),
        missing_phones=len(missing_contacts),
        missing_contacts=missing_contacts,
        delay_seconds=BATCH_DELAY_SECONDS,
        unit_scope_ids=sorted(scope_ids) if scope_ids is not None else [
            scope["id"] for scope in scraper.UP3_SCOPES
        ],
    )


@app.post("/api/whatsapp/send-pending")
def whatsapp_send_pending():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify(ok=False, error="Permintaan WhatsApp tidak valid."), 400
    raw_scope_ids = payload.get("unit_scope_ids")
    scope_ids: set[str] | None = None
    scope_id = payload.get("unit_scope_id")
    valid_scope_ids = {scope["id"] for scope in scraper.UP3_SCOPES}
    if raw_scope_ids is not None:
        if (
            not isinstance(raw_scope_ids, list)
            or not raw_scope_ids
            or any(not isinstance(value, str) for value in raw_scope_ids)
            or len(set(raw_scope_ids)) != len(raw_scope_ids)
            or set(raw_scope_ids) - valid_scope_ids
        ):
            return jsonify(ok=False, error="Choose valid Unit Pelaksana scopes."), 400
        scope_ids = set(raw_scope_ids)
    elif scope_id is not None and (
        not isinstance(scope_id, str) or scope_id not in valid_scope_ids
    ):
        return jsonify(ok=False, error="Choose a valid Unit Pelaksana scope."), 400
    started, message = start_pending_whatsapp_batch(scope_id, scope_ids)
    if not started:
        status = 503 if "not configured" in message or "sender number" in message else 409
        if "No pending approval" in message:
            status = 400
        return jsonify(ok=False, error=message), status
    with BATCH_LOCK:
        return jsonify(
            ok=True,
            messages=BATCH_STATUS["total"],
            permits=BATCH_STATUS["permits"],
            missing_phones=BATCH_STATUS["missing_phones"],
        )


@app.get("/api/whatsapp/batch-status")
def whatsapp_batch_status():
    with BATCH_LOCK:
        return jsonify(dict(BATCH_STATUS))


@app.post("/api/whatsapp/cancel-batch")
def whatsapp_cancel_batch():
    with BATCH_LOCK:
        if not BATCH_STATUS["running"]:
            return jsonify(ok=False, error="No bulk send is running."), 409
        BATCH_CANCEL.set()
        BATCH_STATUS["cancel_requested"] = True
    return jsonify(ok=True)


SWA_TEXT_LIMITS = {
    "reporter": 160,
    "reporter_role": 80,
    "company": 300,
    "location": 1000,
    "jenis_pekerjaan": 500,
    "tipe_pekerjaan": 1500,
    "subunit": 300,
    "unit": 300,
    "potential_risk": 4000,
    "phone_pimpinan": 32,
}
SWA_FINDING_TYPES = {"UNSAFE_CONDITION", "UNSAFE_ACTION"}
SWA_INITIAL_ACTIONS = {"STOP_WORK", "SECURE_WORK"}
SWA_EVIDENCE_PHASES = {"opening", "closing"}
SWA_RECIPIENTS = {
    "pimpinan_perusahaan": {
        "label": "Pimpinan Perusahaan",
        "phone_key": "phone_pimpinan",
        "name_key": "pimpinan_perusahaan",
    },
    "direksi_pekerjaan": {
        "label": "Direksi Pekerjaan (WP)",
        "phone_key": "phone_direksi_pekerjaan",
        "name_key": "direksi_pekerjaan",
    },
    "pengawas_pekerjaan": {
        "label": "Pengawas Pekerjaan (WP)",
        "phone_key": "phone_pengawas_pekerjaan",
        "name_key": "pengawas_pekerjaan",
    },
}


def _swa_now() -> tuple[datetime, str]:
    now = datetime.now().astimezone()
    return now, now.isoformat(timespec="seconds")


def _normalize_phone(value: str) -> str:
    return re.sub(r"\D", "", value)


def _normalize_vendor_name(value: str) -> str:
    tokens = re.findall(r"[A-Z0-9]+", value.upper())
    normalized: list[str] = []
    index = 0
    while index < len(tokens):
        token = tokens[index]
        if token == "SUL":
            token = "SULAWESI"
        if token == "UP" and index + 1 < len(tokens) and tokens[index + 1].isdigit():
            normalized.append(f"UP{tokens[index + 1]}")
            index += 2
            continue
        normalized.append(token)
        index += 1
    if normalized[:3] == ["PT", "PLN", "PERSERO"]:
        normalized = normalized[3:]
        if not normalized:
            return "PLN PERSERO"
    if normalized[0:1] == ["PLN"] and len(normalized) > 1 and re.fullmatch(r"UP\d+", normalized[1]):
        normalized.pop(0)
    if normalized[:3] == ["PLN", "NUSA", "DAYA"]:
        try:
            up_index = normalized.index("UP", 3)
        except ValueError:
            pass
        else:
            number_index = up_index + 1
            if number_index < len(normalized) and normalized[number_index] == "SULAWESI":
                number_index += 1
            if number_index < len(normalized) and normalized[number_index].isdigit():
                normalized[up_index:number_index + 1] = [f"UP{normalized[number_index]}"]
    return " ".join(normalized)


def _permit_for_swa(
    permit_no: str,
    scope_id: str | None = None,
) -> dict[str, str] | None:
    with STATE_LOCK:
        record = next(
            (
                item for item in RECORDS
                if item.get("No. Formulir", "").strip() == permit_no
                and (
                    scope_id is None
                    or item.get(scraper.SCOPE_FIELD, scraper.DEFAULT_SCOPE_ID) == scope_id
                )
            ),
            None,
        )
        return dict(record) if record else None


def _read_swa_form_data() -> dict[str, object]:
    try:
        data: object = json.loads(request.form.get("data", ""))
    except ValueError as exc:
        raise ValueError("Data formulir SWA tidak valid.") from exc
    if not isinstance(data, dict):
        raise ValueError("Data formulir SWA harus berupa objek.")
    return data


def _normalize_swa_data(
    payload: dict[str, object],
    permit: dict[str, str],
    occurred_at: str,
    existing: dict[str, object] | None = None,
    require_initial_fields: bool = True,
) -> dict[str, object]:
    existing_data = existing.get("data", {}) if existing else {}
    if not isinstance(existing_data, dict):
        existing_data = {}

    defaults: dict[str, object] = {
        "reporter": "",
        "reporter_role": "",
        "company": permit.get("Nama Perusahaan", ""),
        "location": permit.get("Lokasi Kerja", ""),
        "jenis_pekerjaan": permit.get("Jenis Pekerjaan", ""),
        "tipe_pekerjaan": permit.get("Tipe Pekerjaan", ""),
        "subunit": permit.get("Subunit Pelaksana", ""),
        "unit": permit.get("Unit Pelaksana", "") or permit.get("Unit Induk", ""),
        "potential_risk": "",
        "phone_pimpinan": "",
        "direksi_pekerjaan": permit.get("Direksi Pekerjaan", ""),
        "phone_direksi_pekerjaan": _normalize_phone(
            permit.get("Direksi Pekerjaan No. WA", "")
        ),
        "pengawas_pekerjaan": permit.get("Pengawas Pekerjaan", ""),
        "phone_pengawas_pekerjaan": _normalize_phone(
            permit.get("Pengawas Pekerjaan No. WA", "")
        ),
        "finding_type": "",
        "hazard_category": "",
        "initial_action": "",
        "report_datetime": occurred_at,
    }
    if existing_data:
        defaults.update(existing_data)

    normalized: dict[str, object] = {}
    for field, limit in SWA_TEXT_LIMITS.items():
        value = payload.get(field, defaults.get(field, ""))
        if not isinstance(value, str):
            raise ValueError(f"Kolom {field} harus berupa teks.")
        value = value.strip()
        if len(value) > limit:
            raise ValueError(f"Kolom {field} melebihi batas {limit} karakter.")
        normalized[field] = value

    for field in ("reporter_role", "finding_type", "hazard_category", "initial_action"):
        value = payload.get(field, defaults.get(field, ""))
        if not isinstance(value, str):
            raise ValueError(f"Kolom {field} tidak valid.")
        normalized[field] = value.strip()

    if not existing:
        for field in (
            "company", "location", "jenis_pekerjaan",
            "tipe_pekerjaan", "subunit",
        ):
            normalized[field] = str(defaults[field] or "").strip()
        normalized["phone_pengawas_pekerjaan"] = defaults["phone_pengawas_pekerjaan"]
        normalized["phone_direksi_pekerjaan"] = defaults["phone_direksi_pekerjaan"]
        normalized["direksi_pekerjaan"] = str(defaults["direksi_pekerjaan"] or "").strip()
        normalized["pengawas_pekerjaan"] = str(defaults["pengawas_pekerjaan"] or "").strip()
        normalized["report_datetime"] = occurred_at
    else:
        normalized["phone_pengawas_pekerjaan"] = str(
            defaults.get("phone_pengawas_pekerjaan", "")
        )
        normalized["phone_direksi_pekerjaan"] = str(
            defaults.get("phone_direksi_pekerjaan", "")
        )
        normalized["direksi_pekerjaan"] = str(defaults.get("direksi_pekerjaan", ""))
        normalized["pengawas_pekerjaan"] = str(defaults.get("pengawas_pekerjaan", ""))
        normalized["report_datetime"] = str(defaults.get("report_datetime", occurred_at))

    for field in ("phone_pimpinan",):
        phone = _normalize_phone(str(normalized[field]))
        if phone and not 8 <= len(phone) <= 15:
            raise ValueError(f"Nomor {field} harus terdiri dari 8 sampai 15 digit.")
        normalized[field] = phone

    if not normalized["reporter"]:
        raise ValueError("Nama pelapor wajib diisi.")
    if normalized["reporter_role"] not in {
        "Pengawas Pekerjaan",
        "Direksi Pekerjaan",
        "Supervisor K3L",
    }:
        raise ValueError("Pilih jabatan pelapor yang tersedia.")
    if require_initial_fields:
        if not normalized["potential_risk"]:
            raise ValueError("Temuan wajib diisi.")
        if normalized["finding_type"] not in SWA_FINDING_TYPES:
            raise ValueError("Pilih Unsafe Condition atau Unsafe Action.")
        if normalized["hazard_category"] not in SWA_HAZARD_CATEGORIES:
            raise ValueError("Pilih kategori bahaya yang tersedia.")
        if normalized["initial_action"] not in SWA_INITIAL_ACTIONS:
            raise ValueError("Pilih tindakan awal.")

    return normalized


def _valid_media_signature(extension: str, header: bytes) -> bool:
    if extension in {".jpg", ".jpeg"}:
        return header.startswith(b"\xff\xd8\xff")
    if extension == ".png":
        return header.startswith(b"\x89PNG\r\n\x1a\n")
    if extension == ".gif":
        return header.startswith((b"GIF87a", b"GIF89a"))
    if extension == ".webp":
        return header.startswith(b"RIFF") and header[8:12] == b"WEBP"
    if extension == ".bmp":
        return header.startswith(b"BM")
    if extension in {".heic", ".heif"}:
        return len(header) >= 12 and header[4:8] == b"ftyp"
    return False


def _save_swa_evidence(
    files,
    swa_id: str,
) -> tuple[list[dict[str, object]], list[Path]]:
    selected_files = [(item, phase) for item, phase in files if item.filename]
    if len(selected_files) > 2:
        raise ValueError("Maksimal satu foto Opening dan satu foto Closing.")
    phases = [phase for _, phase in selected_files]
    if any(phase not in SWA_EVIDENCE_PHASES for phase in phases) or len(set(phases)) != len(phases):
        raise ValueError("Bukti harus memiliki satu foto Opening dan satu foto Closing.")
    evidence: list[dict[str, object]] = []
    saved_paths: list[Path] = []
    record_dir = swa_store.SWA_EVIDENCE_DIR / swa_id
    try:
        for item, phase in selected_files:
            original_name = secure_filename(Path(item.filename.replace("\\", "/")).name)
            extension = Path(original_name).suffix.lower()
            if not original_name or extension not in SWA_ALLOWED_EXTENSIONS:
                raise ValueError("Bukti hanya boleh berupa foto dengan format umum.")
            try:
                item.stream.seek(0, os.SEEK_END)
                size = item.stream.tell()
                item.stream.seek(0)
                header = item.stream.read(32)
                item.stream.seek(0)
            except (AttributeError, OSError) as exc:
                raise ValueError("File bukti tidak dapat dibaca.") from exc
            if size <= 0:
                raise ValueError("File bukti tidak boleh kosong.")
            if size > SWA_MAX_FILE_BYTES:
                raise ValueError("Ukuran setiap file bukti maksimal 100 MB.")
            if not _valid_media_signature(extension, header):
                raise ValueError("Isi file tidak sesuai dengan format foto yang diizinkan.")

            record_dir.mkdir(parents=True, exist_ok=True)
            stored_name = f"{uuid.uuid4().hex}{extension}"
            target = record_dir / stored_name
            item.save(target)
            saved_paths.append(target)
            mime_type = mimetypes.guess_type(original_name)[0] or "application/octet-stream"
            if extension in {".heic", ".heif"}:
                mime_type = "image/heic"
            evidence.append({
                "id": uuid.uuid4().hex,
                "name": original_name,
                "stored_name": stored_name,
                "mime_type": mime_type,
                "size_bytes": size,
                "phase": phase,
            })
    except Exception:
        _remove_uploaded_files(saved_paths)
        raise
    return evidence, saved_paths


def _swa_evidence_uploads():
    named_uploads = [
        (item, phase)
        for phase in ("opening", "closing")
        for item in request.files.getlist(f"evidence_{phase}")
    ]
    legacy_uploads = request.files.getlist("evidence")
    if not named_uploads:
        legacy_uploads = [
            (item, ("opening", "closing")[index] if index < 2 else "")
            for index, item in enumerate(legacy_uploads)
        ]
        return legacy_uploads
    return named_uploads + [
        (item, ("opening", "closing")[index] if index < 2 else "")
        for index, item in enumerate(legacy_uploads)
    ]


def _remove_uploaded_files(paths: list[Path]) -> None:
    for path in paths:
        try:
            path.unlink()
        except FileNotFoundError:
            continue
        except OSError:
            app.logger.exception("Could not remove incomplete SWA upload %s", path)


def _swa_upload_error_response(error: Exception):
    if isinstance(error, ValueError):
        return jsonify(ok=False, error=str(error)), 400
    if isinstance(error, sqlite3.IntegrityError):
        return jsonify(ok=False, error="Nomor SWA duplikat; silakan kirim ulang."), 409
    app.logger.exception("Could not save SWA data", exc_info=error)
    return jsonify(ok=False, error="Laporan SWA tidak dapat disimpan."), 500





@app.get("/api/hsse-credentials")
def api_hsse_credentials():
    return jsonify(
        username=scraper.USERNAME,
        password_configured=bool(scraper.PASSWORD),
    )


def _persist_hsse_credentials(username: str, password: str) -> None:
    env_path = scraper.ROOT / ".env"
    temporary_path = env_path.with_name(f".env.{uuid.uuid4().hex}.tmp")
    try:
        existing = env_path.read_text(encoding="utf-8") if env_path.exists() else ""
        temporary_path.write_text(existing, encoding="utf-8")
        set_key(str(temporary_path), "HSSE_USERNAME", username, quote_mode="always")
        set_key(str(temporary_path), "HSSE_PASSWORD", password, quote_mode="always")
        os.replace(temporary_path, env_path)
    except Exception:
        try:
            temporary_path.unlink()
        except FileNotFoundError:
            pass
        raise
    os.environ["HSSE_USERNAME"] = username
    os.environ["HSSE_PASSWORD"] = password
    scraper.USERNAME = username
    scraper.PASSWORD = password


@app.post("/api/hsse-credentials")
def update_hsse_credentials():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(ok=False, error="Data akun HSSE tidak valid."), 400
    username = payload.get("username")
    password = payload.get("password", "")
    if not isinstance(username, str) or not username.strip() or len(username.strip()) > 256:
        return jsonify(ok=False, error="Username HSSE wajib diisi (maksimal 256 karakter)."), 400
    if not isinstance(password, str) or len(password) > 1024:
        return jsonify(ok=False, error="Password HSSE tidak valid."), 400
    username = username.strip()
    password = password if password else scraper.PASSWORD
    if not password:
        return jsonify(ok=False, error="Masukkan password HSSE untuk akun yang akan digunakan."), 400

    with HSSE_CREDENTIAL_LOCK:
        with STATE_LOCK:
            if RUNNING:
                return jsonify(ok=False, error="Akun HSSE tidak dapat diubah saat scraper berjalan."), 409
        try:
            _persist_hsse_credentials(username, password)
        except OSError:
            app.logger.exception("Could not persist HSSE account settings")
            return jsonify(ok=False, error="Akun HSSE tidak dapat disimpan ke konfigurasi lokal."), 500
    return jsonify(ok=True, username=scraper.USERNAME, password_configured=True)


@app.get("/api/swa")
def api_swa_list():
    try:
        now, _ = _swa_now()
        next_numbers = {
            scope["id"]: swa_store.preview_next_number(now, scope_id=scope["id"])
            for scope in scraper.UP3_SCOPES
        }
        return jsonify(
            records=swa_store.list_records(),
            next_number=next_numbers[scraper.DEFAULT_SCOPE_ID],
            next_numbers=next_numbers,
        )
    except sqlite3.Error:
        app.logger.exception("Could not load SWA records")
        return jsonify(ok=False, error="Daftar SWA tidak dapat dimuat."), 503


@app.get(SWA_COMPANY_PHONE_PATH)
def api_swa_company_phones():
    try:
        return jsonify(phones=swa_store.list_company_phones())
    except sqlite3.Error:
        app.logger.exception("Could not load SWA company leader phone directory")
        return jsonify(ok=False, error="Direktori Pimpinan Perusahaan tidak dapat dimuat."), 503


@app.get(f"{SWA_COMPANY_PHONE_PATH}/lookup")
def api_swa_company_phone_lookup():
    permit_no = request.args.get("permit_no", "").strip()
    scope_id = request.args.get("unit_scope_id", scraper.DEFAULT_SCOPE_ID)
    if not permit_no:
        return jsonify(ok=False, error="Nomor izin kerja diperlukan."), 400
    if scope_id not in {scope["id"] for scope in scraper.UP3_SCOPES}:
        return jsonify(ok=False, error="Unit Pelaksana tidak valid."), 400
    permit = _permit_for_swa(permit_no, scope_id)
    if permit is None:
        return jsonify(ok=False, error="Izin kerja tidak ditemukan."), 404
    company = _normalize_vendor_name(
        permit.get("Nama Perusahaan", "") or permit.get("Dibuat Oleh", "")
    )
    try:
        phone = next(
            (
                entry["phone"]
                for entry in swa_store.list_company_phones()
                if _normalize_vendor_name(entry["company"]) == company
            ),
            "",
        )
        return jsonify(company=company, phone=phone)
    except sqlite3.Error:
        app.logger.exception("Could not look up SWA company leader phone")
        return jsonify(ok=False, error="Kontak Pimpinan Perusahaan tidak dapat dimuat."), 503


def _company_phone_payload():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise ValueError("Data kontak Pimpinan Perusahaan tidak valid.")
    company = payload.get("company")
    phone = payload.get("phone")
    if not isinstance(company, str) or not company.strip() or len(company.strip()) > 300:
        raise ValueError("Nama perusahaan wajib diisi (maksimal 300 karakter).")
    if not isinstance(phone, str):
        raise ValueError("Nomor telepon tidak valid.")
    phone = _normalize_phone(phone)
    if not 8 <= len(phone) <= 15:
        raise ValueError("Nomor telepon harus terdiri dari 8 sampai 15 digit.")
    normalized_company = _normalize_vendor_name(company.strip())
    if not normalized_company:
        raise ValueError("Pilih nama perusahaan yang valid.")
    return normalized_company, phone


@app.post(SWA_COMPANY_PHONE_PATH)
def api_swa_company_phone_create():
    try:
        company, phone = _company_phone_payload()
        if any(
            _normalize_vendor_name(entry["company"]) == company
            for entry in swa_store.list_company_phones()
        ):
            return jsonify(ok=False, error="Perusahaan tersebut sudah memiliki kontak Pimpinan Perusahaan."), 409
        entry = swa_store.create_company_phone(company, phone)
        return jsonify(ok=True, phone=entry), 201
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400
    except sqlite3.IntegrityError:
        return jsonify(ok=False, error="Perusahaan tersebut sudah memiliki kontak Pimpinan Perusahaan."), 409
    except sqlite3.Error:
        app.logger.exception("Could not save SWA company leader phone")
        return jsonify(ok=False, error="Kontak Pimpinan Perusahaan tidak dapat disimpan."), 503


@app.put("/api/swa/company-phones/<entry_id>")
def api_swa_company_phone_update(entry_id: str):
    try:
        company, phone = _company_phone_payload()
        if any(
            entry["id"] != entry_id
            and _normalize_vendor_name(entry["company"]) == company
            for entry in swa_store.list_company_phones()
        ):
            return jsonify(ok=False, error="Perusahaan tersebut sudah memiliki kontak Pimpinan Perusahaan."), 409
        entry = swa_store.update_company_phone(entry_id, company, phone)
        if entry is None:
            return jsonify(ok=False, error="Kontak Pimpinan Perusahaan tidak ditemukan."), 404
        return jsonify(ok=True, phone=entry)
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400
    except sqlite3.IntegrityError:
        return jsonify(ok=False, error="Perusahaan tersebut sudah memiliki kontak Pimpinan Perusahaan."), 409
    except sqlite3.Error:
        app.logger.exception("Could not update SWA company leader phone")
        return jsonify(ok=False, error="Kontak Pimpinan Perusahaan tidak dapat diperbarui."), 503


@app.delete("/api/swa/company-phones/<entry_id>")
def api_swa_company_phone_delete(entry_id: str):
    try:
        if not swa_store.delete_company_phone(entry_id):
            return jsonify(ok=False, error="Kontak Pimpinan Perusahaan tidak ditemukan."), 404
        return jsonify(ok=True)
    except sqlite3.Error:
        app.logger.exception("Could not delete SWA company leader phone")
        return jsonify(ok=False, error="Kontak Pimpinan Perusahaan tidak dapat dihapus."), 503


@app.get("/api/swa/<swa_id>")
def api_swa_detail(swa_id: str):
    record = swa_store.get_record(swa_id)
    if record is None:
        return jsonify(ok=False, error="Laporan SWA tidak ditemukan."), 404
    data = record.get("data")
    if isinstance(data, dict) and not str(data.get("unit", "")).strip():
        permit = _permit_for_swa(
            str(record["permit_no"]),
            str(record.get("scope_id", scraper.DEFAULT_SCOPE_ID)),
        )
        if permit:
            data["unit"] = (
                permit.get("Unit Pelaksana", "")
                or permit.get("Unit Induk", "")
            )
    return jsonify(record=record)


@app.post("/api/swa")
def api_swa_create():
    try:
        payload = _read_swa_form_data()
        intent = request.form.get("intent", "activate")
        if intent not in {"draft", "activate"}:
            raise ValueError("Tindakan penyimpanan SWA tidak valid.")
        permit_no = payload.get("permit_no")
        if not isinstance(permit_no, str) or not permit_no.strip():
            raise ValueError("Pilih izin kerja untuk laporan SWA.")
        permit_no = permit_no.strip()
        scope_id = payload.get("unit_scope_id", scraper.DEFAULT_SCOPE_ID)
        if not isinstance(scope_id, str) or scope_id not in {
            scope["id"] for scope in scraper.UP3_SCOPES
        }:
            raise ValueError("Pilih Unit Pelaksana yang valid.")
        permit = _permit_for_swa(permit_no, scope_id)
        if permit is None:
            return jsonify(ok=False, error="Izin kerja tidak ditemukan. Muat ulang data izin."), 404
        scope_id = permit.get(scraper.SCOPE_FIELD, scraper.DEFAULT_SCOPE_ID)
        now, occurred_at = _swa_now()
        data = _normalize_swa_data(
            payload,
            permit,
            occurred_at,
            require_initial_fields=intent == "activate",
        )
        actor = str(data["reporter"])
        swa_id = swa_store.new_record_id()
        evidence, saved_paths = _save_swa_evidence(
            _swa_evidence_uploads(),
            swa_id,
        )
        try:
            record = swa_store.create_record(
                swa_id,
                permit_no,
                actor,
                data,
                evidence,
                occurred_at,
                now,
                is_draft=intent == "draft",
                scope_id=scope_id,
            )
        except Exception:
            _remove_uploaded_files(saved_paths)
            raise
        return jsonify(ok=True, record=record), 201
    except (ValueError, sqlite3.Error) as exc:
        return _swa_upload_error_response(exc)
    except OSError as exc:
        app.logger.exception("Could not store SWA evidence")
        return jsonify(ok=False, error="File bukti tidak dapat disimpan."), 500


@app.put("/api/swa/<swa_id>")
def api_swa_update(swa_id: str):
    existing = swa_store.get_record(swa_id)
    if existing is None:
        return jsonify(ok=False, error="Laporan SWA tidak ditemukan."), 404
    try:
        payload = _read_swa_form_data()
        intent = request.form.get(
            "intent",
            "draft" if existing["status"] == "DRAFT" else "save",
        )
        if existing["status"] == "DRAFT":
            if intent not in {"draft", "activate"}:
                raise ValueError("Tindakan penyimpanan draft SWA tidak valid.")
            is_draft = intent == "draft"
        else:
            if intent != "save":
                raise ValueError("Laporan SWA yang sudah aktif tidak dapat dijadikan draft.")
            is_draft = False
        actor = request.form.get("editor")
        if not actor or not actor.strip() or len(actor.strip()) > 160:
            raise ValueError("Nama pengubah wajib diisi (maksimal 160 karakter).")
        permit = _permit_for_swa(
            str(existing["permit_no"]),
            str(existing.get("scope_id", scraper.DEFAULT_SCOPE_ID)),
        )
        if permit is None:
            permit = {
                "Nama Perusahaan": str(existing["data"].get("company", "")),
                "Lokasi Kerja": str(existing["data"].get("location", "")),
                "Jenis Pekerjaan": str(existing["data"].get("jenis_pekerjaan", "")),
                "Tipe Pekerjaan": str(existing["data"].get("tipe_pekerjaan", "")),
                "Subunit Pelaksana": str(existing["data"].get("subunit", "")),
                "Unit Pelaksana": str(existing["data"].get("unit", "")),
                "Direksi Pekerjaan": str(
                    existing["data"].get("direksi_pekerjaan", "")
                ),
                "Direksi Pekerjaan No. WA": str(
                    existing["data"].get("phone_direksi_pekerjaan", "")
                ),
                "Pengawas Pekerjaan": str(
                    existing["data"].get("pengawas_pekerjaan", "")
                ),
                "Pengawas K3": "",
                "Pengawas Pekerjaan No. WA": str(
                    existing["data"].get("phone_pengawas_pekerjaan", "")
                ),
                "Pengawas K3 No. WA": "",
            }
        _, occurred_at = _swa_now()
        data = _normalize_swa_data(
            payload,
            permit,
            occurred_at,
            existing,
            require_initial_fields=not is_draft,
        )
        raw_keep = request.form.get("keep_evidence")
        if raw_keep is None:
            keep_evidence_ids = [
                item["id"] for item in existing["evidence"] if item["active"]
            ]
        else:
            try:
                keep_value: object = json.loads(raw_keep)
            except ValueError as exc:
                raise ValueError("Daftar bukti yang dipertahankan tidak valid.") from exc
            if not isinstance(keep_value, list) or any(
                not isinstance(item, str) for item in keep_value
            ):
                raise ValueError("Daftar bukti yang dipertahankan tidak valid.")
            keep_evidence_ids = keep_value
        evidence, saved_paths = _save_swa_evidence(
            _swa_evidence_uploads(),
            swa_id,
        )
        try:
            record = swa_store.update_record(
                swa_id,
                actor.strip(),
                data,
                keep_evidence_ids,
                evidence,
                occurred_at,
                is_draft=is_draft,
            )
        except Exception:
            _remove_uploaded_files(saved_paths)
            raise
        if record is None:
            _remove_uploaded_files(saved_paths)
            return jsonify(ok=False, error="Laporan SWA tidak ditemukan."), 404
        return jsonify(ok=True, record=record)
    except (ValueError, sqlite3.Error) as exc:
        return _swa_upload_error_response(exc)
    except OSError:
        app.logger.exception("Could not update SWA evidence")
        return jsonify(ok=False, error="File bukti tidak dapat disimpan."), 500


@app.get("/api/swa/<swa_id>/evidence/<evidence_id>")
def api_swa_evidence(swa_id: str, evidence_id: str):
    evidence = swa_store.get_evidence(evidence_id)
    if evidence is None or evidence["swa_id"] != swa_id:
        return jsonify(ok=False, error="File bukti tidak ditemukan."), 404
    path = swa_store.SWA_EVIDENCE_DIR / swa_id / evidence["stored_name"]
    if not path.is_file():
        app.logger.error("SWA evidence file is missing: %s", path)
        return jsonify(ok=False, error="File bukti tidak tersedia di penyimpanan."), 404
    response = send_file(
        path,
        mimetype=evidence["mime_type"],
        as_attachment=False,
        download_name=evidence["name"],
        conditional=True,
        max_age=0,
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Cache-Control"] = "no-store"
    return response


@app.post("/api/swa/<swa_id>/notify/<recipient>")
def api_swa_notify(swa_id: str, recipient: str):
    if not is_admin():
        return jsonify(ok=False, error="Admin login required."), 403
    recipient_config = SWA_RECIPIENTS.get(recipient)
    if recipient_config is None:
        return jsonify(ok=False, error="Penerima WhatsApp tidak valid."), 404
    record = swa_store.get_record(swa_id)
    if record is None:
        return jsonify(ok=False, error="Laporan SWA tidak ditemukan."), 404
    if record["status"] == "DRAFT":
        return jsonify(ok=False, error="Aktifkan draft SWA sebelum mengirim notifikasi."), 409
    data = record["data"]
    phone = str(data.get(recipient_config["phone_key"], "")).strip()
    if not phone:
        return jsonify(ok=False, error=f"Nomor {recipient_config['label']} belum tersedia."), 400
    if not WA_API_KEY or not WA_TEMPLATE_NAME:
        return jsonify(ok=False, error="WhatsApp API atau template belum dikonfigurasi."), 503
    sender_id = whatsapp_phone_number_id()
    if not sender_id:
        return jsonify(ok=False, error="Nomor pengirim WhatsApp tidak dapat ditentukan."), 503
    target = str(data.get(recipient_config["name_key"], "")).strip()
    if not target:
        target = recipient_config["label"]
    ok, error = send_whatsapp_template(
        phone,
        target,
        str(record["swa_no"]),
        str(data.get("jenis_pekerjaan", "")),
        str(data.get("subunit", "")),
        sender_id,
    )
    log_wa_send(
        str(record["swa_no"]),
        f"SWA - {recipient_config['label']}",
        target,
        phone,
        ok,
        error or "",
    )
    if not ok:
        log_sink(f"WhatsApp SWA {record['swa_no']} to {phone} failed: {error}")
        return jsonify(ok=False, error=error), 502
    log_sink(f"WhatsApp SWA {record['swa_no']} sent to {phone}")
    return jsonify(ok=True, target=target, phone=phone, swa_no=record["swa_no"])


# ---- Dashboard routes ------------------------------------------------------
@app.get("/api/data")
def api_data():
    with STATE_LOCK:
        fields = list(scraper.FIELDS)
        for record in RECORDS:
            for field in record:
                if field != scraper.SCOPE_FIELD and field not in fields:
                    fields.append(field)

        def serialize_record(record: dict[str, str]) -> dict[str, str]:
            serialized = {
                field: "" if record.get(field) is None else str(record.get(field, ""))
                for field in fields
            }
            serialized[scraper.SCOPE_FIELD] = record.get(
                scraper.SCOPE_FIELD,
                scraper.DEFAULT_SCOPE_ID,
            )
            return serialized

        current_records = [serialize_record(record) for record in RECORDS]
        current_unapproved = unapproved_records(current_records)
        return jsonify(
            fields=fields,
            records=current_records,
            unapproved=current_unapproved,
            running=RUNNING,
            last_run=LAST_RUN,
            last_scraped=LAST_SCRAPED,
            up3_scopes=scraper.UP3_SCOPES,
        )


@app.get("/api/archive")
def api_archive():
    try:
        fields, records = scraper.read_archived_google_sheet_records()
    except Exception as exc:  # noqa: BLE001 - archive read failures must reach the dashboard
        app.logger.exception("Could not load archived permits from Google Sheets")
        return jsonify(error=f"Could not load WP Arsip from Google Sheets: {exc}"), 503
    return jsonify(fields=fields, records=records)


@app.post("/api/refresh")
def api_refresh():
    payload = request.get_json(silent=True) or {}
    try:
        selected_statuses, page_limits = parse_scrape_options(payload)
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400
    scope_id = payload.get("unit_scope_id", SCRAPE_SCOPE_ID)
    if not isinstance(scope_id, str) or scope_id not in {
        scope["id"] for scope in scraper.UP3_SCOPES
    }:
        return jsonify(ok=False, error="Choose a valid Unit Pelaksana scope."), 400
    try:
        start_scrape_queue_worker()
        job, created = scrape_queue.enqueue(
            scope_id,
            selected_statuses,
            page_limits,
            db_path=SCRAPE_QUEUE_DB_PATH,
        )
    except scrape_queue.QueueFullError as exc:
        return jsonify(ok=False, error=str(exc)), 429
    except (OSError, sqlite3.Error) as exc:
        app.logger.exception("Could not enqueue manual scrape")
        return jsonify(ok=False, error=f"Could not enqueue scrape: {exc}"), 503
    return jsonify(
        ok=True,
        queued=True,
        created=created,
        job=job,
    ), 202 if created else 200


@app.post("/api/refresh-all")
def api_refresh_all():
    payload = request.get_json(silent=True) or {}
    try:
        selected_statuses, page_limits = parse_scrape_options(payload)
        jobs, created_count = scrape_queue.enqueue_many(
            [scope["id"] for scope in scraper.UP3_SCOPES],
            selected_statuses,
            page_limits,
            db_path=SCRAPE_QUEUE_DB_PATH,
        )
        start_scrape_queue_worker()
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400
    except scrape_queue.QueueFullError as exc:
        return jsonify(ok=False, error=str(exc)), 429
    except (OSError, sqlite3.Error):
        app.logger.exception("Could not enqueue all Unit Pelaksana scrapes")
        return jsonify(ok=False, error="Could not enqueue all scrapes."), 503
    existing_count = len(jobs) - created_count
    return jsonify(
        ok=True,
        queued=True,
        created_count=created_count,
        existing_count=existing_count,
        jobs=jobs,
    ), 202 if created_count else 200


@app.post("/api/refresh-custom")
def api_refresh_custom():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify(ok=False, error="Scrape options must be a JSON object."), 400
    raw_scope_ids = payload.get("scope_ids")
    valid_scope_ids = {scope["id"] for scope in scraper.UP3_SCOPES}
    if (
        not isinstance(raw_scope_ids, list)
        or not raw_scope_ids
        or any(not isinstance(scope_id, str) for scope_id in raw_scope_ids)
        or len(set(raw_scope_ids)) != len(raw_scope_ids)
        or set(raw_scope_ids) - valid_scope_ids
    ):
        return jsonify(ok=False, error="Choose one or more valid Unit Pelaksana scopes."), 400
    try:
        selected_statuses, page_limits = parse_scrape_options(payload)
        jobs, created_count = scrape_queue.enqueue_many(
            raw_scope_ids,
            selected_statuses,
            page_limits,
            reorder_queued=True,
            db_path=SCRAPE_QUEUE_DB_PATH,
        )
        start_scrape_queue_worker()
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400
    except scrape_queue.QueueFullError as exc:
        return jsonify(ok=False, error=str(exc)), 429
    except (OSError, sqlite3.Error):
        app.logger.exception("Could not enqueue custom Unit Pelaksana scrape order")
        return jsonify(ok=False, error="Could not enqueue custom scrape order."), 503
    return jsonify(
        ok=True,
        queued=True,
        created_count=created_count,
        existing_count=len(jobs) - created_count,
        jobs=jobs,
    ), 202 if created_count else 200


@app.get("/api/scrape-jobs")
def api_scrape_jobs():
    try:
        return jsonify(scrape_queue.queue_status(SCRAPE_QUEUE_DB_PATH))
    except (OSError, sqlite3.Error):
        app.logger.exception("Could not load scrape queue status")
        return jsonify(ok=False, error="Scrape queue status is temporarily unavailable."), 503


@app.get("/api/scrape-jobs/<job_id>/logs")
def api_scrape_job_logs(job_id: str):
    try:
        lines = scrape_queue.job_logs(job_id, db_path=SCRAPE_QUEUE_DB_PATH)
    except (OSError, sqlite3.Error):
        app.logger.exception("Could not load logs for scrape job %s.", job_id)
        return jsonify(ok=False, error="Scrape job logs are temporarily unavailable."), 503
    if lines is None:
        return jsonify(ok=False, error="Scrape job not found."), 404
    return jsonify(lines=lines)


@app.post("/api/scrape-jobs/notifications/clear")
def api_clear_scrape_notifications():
    try:
        cleared = scrape_queue.clear_finished_notifications(SCRAPE_QUEUE_DB_PATH)
    except (OSError, sqlite3.Error):
        app.logger.exception("Could not clear finished scrape notifications")
        return jsonify(ok=False, error="Could not clear scrape notifications."), 503
    return jsonify(ok=True, cleared=cleared)


@app.post("/api/permits/mark-done")
def api_mark_done():
    """Mark a permit's Status as DONE and persist to Excel + Google Sheets."""
    payload = request.get_json(silent=True) or {}
    form_no = str(payload.get("no_formulir", "")).strip()
    scope_id = payload.get("unit_scope_id", scraper.DEFAULT_SCOPE_ID)
    if not form_no:
        return jsonify(ok=False, error="no_formulir is required."), 400
    if not isinstance(scope_id, str) or scope_id not in {
        scope["id"] for scope in scraper.UP3_SCOPES
    }:
        return jsonify(ok=False, error="Choose a valid Unit Pelaksana scope."), 400
    with STATE_LOCK:
        if RUNNING:
            return jsonify(ok=False, error="A scrape is running; try again shortly."), 409
        record = next(
            (
                r for r in runner_records
                if str(r.get("No. Formulir", "")).strip() == form_no
                and r.get(scraper.SCOPE_FIELD, scraper.DEFAULT_SCOPE_ID) == scope_id
            ),
            None,
        )
        if record is None:
            return jsonify(ok=False, error=f"Permit {form_no} not found."), 404
        record["Status"] = "DONE"
        records_snapshot = [dict(r) for r in runner_records]
    try:
        unapproved = scraper.write_excel(records_snapshot)
        scraper.write_dashboard(records_snapshot, unapproved)
        scraper.write_google_sheet(records_snapshot, unapproved)
    except Exception as exc:  # noqa: BLE001
        with STATE_LOCK:
            scraper.apply_expiry_status(record)
        return jsonify(ok=False, error=f"Failed to persist: {exc}"), 500
    refresh_data_from_outputs()
    log_sink(f"Permit {form_no} marked DONE.")
    return jsonify(ok=True)


@app.post("/api/permits/mark-undone")
def api_mark_undone():
    """Revert a DONE permit back to its computed expiry status and persist."""
    payload = request.get_json(silent=True) or {}
    form_no = str(payload.get("no_formulir", "")).strip()
    scope_id = payload.get("unit_scope_id", scraper.DEFAULT_SCOPE_ID)
    if not form_no:
        return jsonify(ok=False, error="no_formulir is required."), 400
    if not isinstance(scope_id, str) or scope_id not in {
        scope["id"] for scope in scraper.UP3_SCOPES
    }:
        return jsonify(ok=False, error="Choose a valid Unit Pelaksana scope."), 400
    with STATE_LOCK:
        if RUNNING:
            return jsonify(ok=False, error="A scrape is running; try again shortly."), 409
        record = next(
            (
                r for r in runner_records
                if str(r.get("No. Formulir", "")).strip() == form_no
                and r.get(scraper.SCOPE_FIELD, scraper.DEFAULT_SCOPE_ID) == scope_id
            ),
            None,
        )
        if record is None:
            return jsonify(ok=False, error=f"Permit {form_no} not found."), 404
        scraper.apply_expiry_status(record)
        records_snapshot = [dict(r) for r in runner_records]
    try:
        unapproved = scraper.write_excel(records_snapshot)
        scraper.write_dashboard(records_snapshot, unapproved)
        scraper.write_google_sheet(records_snapshot, unapproved)
    except Exception as exc:  # noqa: BLE001
        with STATE_LOCK:
            record["Status"] = "DONE"
        return jsonify(ok=False, error=f"Failed to persist: {exc}"), 500
    refresh_data_from_outputs()
    log_sink(f"Permit {form_no} reverted from DONE.")
    return jsonify(ok=True)


@app.get("/api/logs")
def api_logs():
    with STATE_LOCK:
        return jsonify(
            running=RUNNING,
            last_run=LAST_RUN,
            last_scraped=LAST_SCRAPED,
            lines=LOG_LINES[-500:],
        )


@app.post("/api/webhooks/chatapi/<token>")
def chat_api_webhook(token: str):
    if not compare_digest(token, webhook_token()):
        return jsonify(ok=False, error="Invalid webhook token."), 404
    event = request.get_json(silent=True)
    if not isinstance(event, dict):
        return jsonify(ok=False, error="Expected a JSON event."), 400
    event_id = str(event.get("event_id", "")).strip()
    event_type = str(event.get("event_type", "")).strip()
    data = event.get("data") or {}
    if not event_id or not event_type or not isinstance(data, dict):
        return jsonify(ok=False, error="event_id, event_type, and object data are required."), 400
    if event_type not in {
        "test", "message.received", "message.sent", "message.delivered",
        "message.read", "message.failed",
    }:
        return jsonify(ok=False, error="Unsupported webhook event."), 400

    payload_json = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
    try:
        initialize_webhook_db()
        with closing(sqlite3.connect(WEBHOOK_DB, timeout=10)) as connection:
            cursor = connection.execute(
                """INSERT OR IGNORE INTO webhook_events (
                    event_id, event_type, occurred_at, message_id, customer_id,
                    customer_phone, channel, direction, message_type, content, payload_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    event_id,
                    event_type,
                    event.get("timestamp"),
                    data.get("message_id"),
                    data.get("customer_id"),
                    data.get("customer_phone"),
                    data.get("channel"),
                    data.get("direction"),
                    data.get("message_type"),
                    data.get("content") or data.get("message"),
                    payload_json,
                ),
            )
            duplicate = cursor.rowcount == 0
            connection.commit()
    except sqlite3.Error:
        app.logger.exception("Could not persist incoming Chat API webhook")
        return jsonify(ok=False, error="Webhook storage temporarily unavailable."), 503

    log_sink(f"Webhook {event_type} received: {event_id}" + (" (duplicate)" if duplicate else ""))
    return jsonify(ok=True, duplicate=duplicate)


@app.get("/api/settings")
def api_settings():
    return jsonify(load_dashboard_settings())


@app.post("/api/settings")
def update_settings():
    payload = request.get_json(silent=True) or {}
    try:
        selected_statuses, page_limits = parse_scrape_options(payload)
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400
    scope_id = payload.get("unit_scope_id", SCRAPE_SCOPE_ID)
    if not isinstance(scope_id, str) or scope_id not in {
        scope["id"] for scope in scraper.UP3_SCOPES
    }:
        return jsonify(ok=False, error="Choose a valid Unit Pelaksana scope."), 400
    save_dashboard_settings(selected_statuses, page_limits, scope_id)
    return jsonify(
        ok=True,
        selected_statuses=selected_statuses,
        in_progress_max_pages=page_limits["IN_PROGRESS"],
        done_max_pages=page_limits["DONE"],
        unit_scope_id=scope_id,
        up3_scopes=scraper.UP3_SCOPES,
    )


@app.get("/api/automation")
def api_automation_settings():
    scope_id = request.args.get("unit_scope_id", scraper.DEFAULT_SCOPE_ID)
    if scope_id == ALL_UNITS_SCOPE_ID:
        automation_settings = load_all_automation_settings()
    elif scope_id not in {scope["id"] for scope in scraper.UP3_SCOPES}:
        return jsonify(ok=False, error="Choose a valid Unit Pelaksana scope."), 400
    else:
        automation_settings = load_automation_settings(scope_id)
    return jsonify(
        **automation_settings,
        up3_scopes=scraper.UP3_SCOPES,
    )


@app.post("/api/automation")
def update_automation_settings():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify(ok=False, error="Automation settings must be a JSON object."), 400
    days = payload.get("days")
    times = payload.get("times")
    send_whatsapp = payload.get("send_whatsapp")
    scope_id = payload.get("unit_scope_id", scraper.DEFAULT_SCOPE_ID)
    if not isinstance(scope_id, str) or (
        scope_id != ALL_UNITS_SCOPE_ID
        and scope_id not in {scope["id"] for scope in scraper.UP3_SCOPES}
    ):
        return jsonify(ok=False, error="Choose a valid Unit Pelaksana scope."), 400
    if not isinstance(days, list) or any(
        not isinstance(day, str) or day not in AUTOMATION_WEEKDAYS
        for day in days
    ):
        return jsonify(ok=False, error="Choose valid automation weekdays."), 400
    if len(set(days)) != len(days):
        return jsonify(ok=False, error="Automation weekdays must not be duplicated."), 400
    if not isinstance(times, list) or len(times) > 24 or any(
        not isinstance(run_time, str)
        or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", run_time)
        for run_time in times
    ):
        return jsonify(ok=False, error="Choose up to 24 valid 24-hour automation times."), 400
    if days and not times:
        return jsonify(ok=False, error="Add at least one time when automation days are selected."), 400
    if len(set(times)) != len(times):
        return jsonify(ok=False, error="Automation times must not be duplicated."), 400
    times.sort()
    if not isinstance(send_whatsapp, bool):
        return jsonify(ok=False, error="The WhatsApp automation option must be enabled or disabled."), 400
    try:
        if scope_id == ALL_UNITS_SCOPE_ID:
            save_automation_settings_for_all(days, times, send_whatsapp)
            saved_settings = load_all_automation_settings()
        else:
            save_automation_settings(days, times, send_whatsapp, scope_id)
            saved_settings = load_automation_settings(scope_id)
    except (OSError, ValueError):
        app.logger.exception("Could not save dashboard automation settings")
        return jsonify(ok=False, error="Could not save automation settings."), 500
    return jsonify(
        ok=True,
        **saved_settings,
        up3_scopes=scraper.UP3_SCOPES,
    )


@app.get("/api/phones")
def api_phones():
    with DIRECTORY_LOCK:
        return jsonify(phones=scraper.load_phone_directory())


@app.post("/api/phones")
def add_phone():
    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name", "")).strip()
    role = str(payload.get("role", "")).strip()
    phone = re.sub(r"[\s()+-]", "", str(payload.get("phone", "")))
    if not name or not role or not phone:
        return jsonify(ok=False, error="Name, role, and phone number are required."), 400
    if not phone.isdigit() or not 8 <= len(phone) <= 15:
        return jsonify(ok=False, error="Enter a valid phone number using 8 to 15 digits."), 400
    with DIRECTORY_LOCK:
        entries = scraper.load_phone_directory()
        if any(entry["phone"] == phone and entry["name"].casefold() == name.casefold() for entry in entries):
            return jsonify(ok=False, error="That name and phone number already exist."), 409
        entries.append({"name": name, "role": role, "phone": phone})
        save_phone_directory(entries)
    refresh_phone_enrichment()
    return jsonify(ok=True, phone={"name": name, "role": role, "phone": phone})


@app.put("/api/phones/<int:index>")
def update_phone(index: int):
    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name", "")).strip()
    role = str(payload.get("role", "")).strip()
    phone = re.sub(r"[\s()+-]", "", str(payload.get("phone", "")))
    if not name or not role or not phone:
        return jsonify(ok=False, error="Name, role, and phone number are required."), 400
    if not phone.isdigit() or not 8 <= len(phone) <= 15:
        return jsonify(ok=False, error="Enter a valid phone number using 8 to 15 digits."), 400
    with DIRECTORY_LOCK:
        entries = scraper.load_phone_directory()
        if not 0 <= index < len(entries):
            return jsonify(ok=False, error="Phone entry not found."), 404
        if any(
            other_index != index
            and entry["phone"] == phone
            and entry["name"].casefold() == name.casefold()
            for other_index, entry in enumerate(entries)
        ):
            return jsonify(ok=False, error="That name and phone number already exist."), 409
        entries[index] = {"name": name, "role": role, "phone": phone}
        save_phone_directory(entries)
    refresh_phone_enrichment()
    return jsonify(ok=True, phone=entries[index])


@app.delete("/api/phones/<int:index>")
def delete_phone(index: int):
    with DIRECTORY_LOCK:
        entries = scraper.load_phone_directory()
        if not 0 <= index < len(entries):
            return jsonify(ok=False, error="Phone entry not found."), 404
        removed = entries.pop(index)
        save_phone_directory(entries)
    refresh_phone_enrichment()
    return jsonify(ok=True, removed=removed)


@app.post("/api/reports/export-xlsx")
def api_export_permits_xlsx():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(ok=False, error="Permintaan ekspor tidak valid."), 400
    raw_permit_numbers = payload.get("permit_numbers")
    if (
        not isinstance(raw_permit_numbers, list)
        or not raw_permit_numbers
        or any(not isinstance(value, str) or not value.strip() for value in raw_permit_numbers)
    ):
        return jsonify(ok=False, error="Pilih minimal satu izin kerja untuk diekspor."), 400
    permit_numbers = list(dict.fromkeys(value.strip() for value in raw_permit_numbers))
    if len(permit_numbers) > 5000:
        return jsonify(ok=False, error="Maksimal 5.000 izin kerja dapat diekspor sekaligus."), 400

    with STATE_LOCK:
        records_by_number = {
            record.get("No. Formulir", "").strip(): dict(record)
            for record in RECORDS
            if record.get("No. Formulir", "").strip()
        }
        missing = [number for number in permit_numbers if number not in records_by_number]
        if missing:
            return jsonify(
                ok=False,
                error="Sebagian izin kerja tidak lagi tersedia. Muat ulang data sebelum mengekspor.",
            ), 409
        fields = list(scraper.FIELDS)
        for record in records_by_number.values():
            for field in record:
                if field not in fields:
                    fields.append(field)
        approver_fields = (
            set(scraper.ROLE_FIELDS)
            | set(scraper.ROLE_STATUS_FIELDS.values())
            | set(scraper.ROLE_PHONE_FIELDS.values())
            | {"Persetujuan Eksternal"}
        )
        fields = [
            field
            for field in fields
            if not field.endswith(" Approve Status")
            and (field not in approver_fields or field == "Pengawas Pekerjaan")
        ]
        selected_records = [records_by_number[number] for number in permit_numbers]

    try:
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "Working Permits"
        sheet.append(fields)
        for record in selected_records:
            values = ["" if record.get(field) is None else str(record.get(field, "")) for field in fields]
            sheet.append(values)
            for cell in sheet[sheet.max_row]:
                cell.data_type = "s"
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions

        output = BytesIO()
        workbook.save(output)
        output.seek(0)
    except Exception:
        app.logger.exception("Could not generate permit report workbook")
        return jsonify(ok=False, error="File XLSX tidak dapat dibuat."), 500

    filename = f"Laporan_WP_{datetime.now().astimezone().strftime('%Y%m%d_%H%M%S')}.xlsx"
    return send_file(
        output,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name=filename,
    )


@app.get("/")
def dashboard():
    return redirect("http://127.0.0.1:3000", code=302)


def load_existing_data():
    """Load any existing Excel output so the dashboard isn't empty on first load."""
    try:
        from openpyxl import load_workbook

        workbook = load_workbook(scraper.OUTPUT_FILE, read_only=True)
        sheet = workbook["Working Permits"]
        rows = list(sheet.iter_rows(values_only=True))
        header = [str(c) for c in rows[0]]
        loaded = [
            {field: ("" if value is None else str(value)) for field, value in zip(header, row)}
            for row in rows[1:]
        ]
        # Older Excel files predate the 'Status' column; derive it so the
        # dashboard views work before the next scrape.
        for record in loaded:
            if not record.get("Status"):
                scraper.apply_expiry_status(record)
        global runner_records, LAST_SCRAPED
        with STATE_LOCK:
            runner_records = loaded
            if scraper.OUTPUT_FILE.exists():
                LAST_SCRAPED = datetime.fromtimestamp(
                    scraper.OUTPUT_FILE.stat().st_mtime
                ).strftime("%Y-%m-%d %H:%M:%S")
        refresh_phone_enrichment()
        print(f"Loaded {len(loaded)} records from {scraper.OUTPUT_FILE}")
    except Exception as exc:  # noqa: BLE001
        print(f"No existing data loaded ({exc}); press Refresh to scrape.")


def record_automation_run(run_key: str, scope_id: str) -> None:
    with SETTINGS_LOCK:
        settings = read_persisted_dashboard_settings()
        automation = settings.get("automation", {})
        automation = dict(automation) if isinstance(automation, dict) else {}
        per_scope = automation.get("per_scope", {})
        per_scope = dict(per_scope) if isinstance(per_scope, dict) else {}
        current = load_automation_settings(scope_id)
        run_keys = list(current["last_run_keys"])
        if run_key not in run_keys:
            run_keys.append(run_key)
        saved = {
            "days": current["days"],
            "times": current["times"],
            "send_whatsapp": current["send_whatsapp"],
            "updated_at": current["updated_at"],
            "last_run_date": run_key.split("@", 1)[0],
            "last_run_keys": run_keys[-100:],
        }
        per_scope[scope_id] = saved
        automation["per_scope"] = per_scope
        if scope_id == scraper.DEFAULT_SCOPE_ID:
            automation.update(saved)
        settings["automation"] = automation
        write_persisted_dashboard_settings(settings)


def enqueue_due_automation_jobs(
    now: datetime,
    queue_full_logged: set[str] | None = None,
) -> int:
    queue_full_logged = queue_full_logged if queue_full_logged is not None else set()
    enqueued = 0
    notifications_cleared = False
    for scope in scraper.UP3_SCOPES:
        scope_id = scope["id"]
        automation = load_automation_settings(scope_id)
        updated_at = str(automation["updated_at"])
        configured_at = None
        if updated_at:
            parsed_configured_at = datetime.fromisoformat(updated_at)
            configured_at = (
                parsed_configured_at.astimezone().replace(tzinfo=None)
                if parsed_configured_at.tzinfo
                else parsed_configured_at
            )
        for day_offset in range(2):
            scheduled_date = now.date() - timedelta(days=day_offset)
            for run_time in automation["times"]:
                scheduled_at = datetime.combine(
                    scheduled_date,
                    datetime.strptime(run_time, "%H:%M").time(),
                )
                if scheduled_at > now or (now - scheduled_at).total_seconds() > 86400:
                    continue
                if AUTOMATION_WEEKDAYS[scheduled_at.weekday()] not in automation["days"]:
                    continue
                if configured_at and configured_at >= scheduled_at:
                    continue
                if not configured_at and (
                    scheduled_date != now.date()
                    or now.strftime("%H:%M") != run_time
                ):
                    continue
                run_key = f"{scheduled_date.isoformat()}@{run_time}"
                if run_key in automation["last_run_keys"]:
                    continue
                unique_key = f"automation:{scope_id}:{run_key}"
                try:
                    job, created = scrape_queue.enqueue(
                        scope_id,
                        list(SCRAPE_STATUSES),
                        dict(SCRAPE_PAGE_LIMITS),
                        source="automation",
                        send_whatsapp=bool(automation["send_whatsapp"]),
                        unique_key=unique_key,
                        clear_notifications=not notifications_cleared,
                        db_path=SCRAPE_QUEUE_DB_PATH,
                    )
                except scrape_queue.QueueFullError:
                    if unique_key not in queue_full_logged:
                        log_sink(
                            f"Scheduled job for {scope['label']} is waiting "
                            "because the scrape queue is full."
                        )
                        queue_full_logged.add(unique_key)
                    continue
                record_automation_run(run_key, scope_id)
                queue_full_logged.discard(unique_key)
                if created:
                    enqueued += 1
                    notifications_cleared = True
                    log_sink(
                        f"Scheduled scrape queued for {scope['label']} "
                        f"at {run_key} (job {job['id']})."
                    )
    return enqueued


def automation_scheduler_loop() -> None:
    queue_full_logged: set[str] = set()
    while True:
        try:
            enqueue_due_automation_jobs(datetime.now(), queue_full_logged)
        except Exception:
            app.logger.exception("Automation scheduler cycle failed.")
        time.sleep(10)


def start_automation_scheduler() -> None:
    global AUTOMATION_THREAD
    start_scrape_queue_worker()
    with AUTOMATION_THREAD_LOCK:
        if AUTOMATION_THREAD is not None and AUTOMATION_THREAD.is_alive():
            return
        AUTOMATION_THREAD = threading.Thread(
            target=automation_scheduler_loop,
            name="inspekta-automation-scheduler",
            daemon=True,
        )
        AUTOMATION_THREAD.start()


if __name__ == "__main__":
    load_existing_data()
    start_automation_scheduler()
    host = os.environ.get("HOST", "0.0.0.0")
    app.run(host=host, port=int(os.environ.get("INSPEKTA_API_PORT", "5001")), debug=False)
