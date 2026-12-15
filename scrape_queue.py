from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import scraper


QUEUE_DB_PATH = scraper.ROOT / "scrape_jobs.sqlite3"
MAX_ACTIVE_JOBS = 100
_INITIALIZED_PATHS: set[Path] = set()
_INITIALIZE_LOCK = threading.Lock()


class QueueFullError(RuntimeError):
    pass


def _now() -> str:
    return datetime.now().astimezone().isoformat(timespec="microseconds")


def _connect(db_path: Path) -> sqlite3.Connection:
    connection = sqlite3.connect(db_path, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 30000")
    return connection


def initialize(db_path: Path = QUEUE_DB_PATH) -> None:
    resolved_path = db_path.resolve()
    with _INITIALIZE_LOCK:
        if resolved_path in _INITIALIZED_PATHS:
            return
        db_path.parent.mkdir(parents=True, exist_ok=True)
        with closing(_connect(db_path)) as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS scrape_jobs (
                    id TEXT PRIMARY KEY,
                    scope_id TEXT NOT NULL,
                    selected_statuses TEXT NOT NULL,
                    page_limits TEXT NOT NULL,
                    source TEXT NOT NULL CHECK (source IN ('manual', 'automation')),
                    send_whatsapp INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL CHECK (
                        status IN ('queued', 'running', 'succeeded', 'failed')
                    ),
                    created_at TEXT NOT NULL,
                    started_at TEXT,
                    finished_at TEXT,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    last_error TEXT,
                    notification_result TEXT,
                    notification_dismissed INTEGER NOT NULL DEFAULT 0,
                    unique_key TEXT UNIQUE
                );
                CREATE INDEX IF NOT EXISTS idx_scrape_jobs_status_created
                    ON scrape_jobs(status, created_at);
                CREATE TABLE IF NOT EXISTS scrape_job_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    job_id TEXT NOT NULL,
                    line TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_scrape_job_logs_job_id
                    ON scrape_job_logs(job_id, id);
                """
            )
            columns = {
                str(row["name"])
                for row in connection.execute("PRAGMA table_info(scrape_jobs)")
            }
            if "notification_dismissed" not in columns:
                connection.execute(
                    "ALTER TABLE scrape_jobs ADD COLUMN "
                    "notification_dismissed INTEGER NOT NULL DEFAULT 0"
                )
            connection.commit()
        _INITIALIZED_PATHS.add(resolved_path)


def _job_from_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "scope_id": str(row["scope_id"]),
        "selected_statuses": json.loads(str(row["selected_statuses"])),
        "page_limits": json.loads(str(row["page_limits"])),
        "source": str(row["source"]),
        "send_whatsapp": bool(row["send_whatsapp"]),
        "status": str(row["status"]),
        "created_at": str(row["created_at"]),
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
        "attempts": int(row["attempts"]),
        "last_error": row["last_error"],
        "notification_result": row["notification_result"],
        "notification_dismissed": bool(row["notification_dismissed"]),
    }


def _validate_enqueue_options(
    scope_ids: list[str],
    selected_statuses: list[str],
    page_limits: dict[str, int],
    source: str,
) -> None:
    valid_scopes = {scope["id"] for scope in scraper.UP3_SCOPES}
    if not scope_ids or set(scope_ids) - valid_scopes:
        raise ValueError("Choose one or more valid Unit Pelaksana scopes.")
    if source not in {"manual", "automation"}:
        raise ValueError("Unsupported scrape job source.")
    if not selected_statuses or set(selected_statuses) - scraper.STATUS_IDS.keys():
        raise ValueError("Select one or more valid working-permit statuses to scrape.")
    if set(page_limits) != {"IN_PROGRESS", "DONE"} or any(
        isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 1000
        for value in page_limits.values()
    ):
        raise ValueError("Page limits must be whole numbers between 1 and 1000.")


def enqueue(
    scope_id: str,
    selected_statuses: list[str],
    page_limits: dict[str, int],
    *,
    source: str = "manual",
    send_whatsapp: bool = False,
    unique_key: str | None = None,
    clear_notifications: bool = True,
    db_path: Path = QUEUE_DB_PATH,
) -> tuple[dict[str, Any], bool]:
    _validate_enqueue_options([scope_id], selected_statuses, page_limits, source)

    statuses_json = json.dumps(list(dict.fromkeys(selected_statuses)))
    limits_json = json.dumps(page_limits, sort_keys=True)
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        existing = None
        if unique_key:
            existing = connection.execute(
                "SELECT * FROM scrape_jobs WHERE unique_key = ?",
                (unique_key,),
            ).fetchone()
        elif source == "manual":
            existing = connection.execute(
                """SELECT * FROM scrape_jobs
                   WHERE source = 'manual' AND scope_id = ?
                     AND selected_statuses = ? AND page_limits = ?
                     AND status IN ('queued', 'running')
                   ORDER BY created_at LIMIT 1""",
                (scope_id, statuses_json, limits_json),
            ).fetchone()
        if existing:
            connection.commit()
            return _job_from_row(existing), False

        active_count = int(connection.execute(
            "SELECT COUNT(*) FROM scrape_jobs WHERE status IN ('queued', 'running')"
        ).fetchone()[0])
        if active_count >= MAX_ACTIVE_JOBS:
            connection.rollback()
            raise QueueFullError("The scrape queue is full; wait for queued jobs to finish.")

        if clear_notifications:
            _dismiss_finished_notifications(connection)
        job_id = uuid.uuid4().hex
        connection.execute(
            """INSERT INTO scrape_jobs (
                   id, scope_id, selected_statuses, page_limits, source,
                   send_whatsapp, status, created_at, unique_key
               ) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?)""",
            (
                job_id,
                scope_id,
                statuses_json,
                limits_json,
                source,
                int(send_whatsapp),
                _now(),
                unique_key,
            ),
        )
        row = connection.execute(
            "SELECT * FROM scrape_jobs WHERE id = ?",
            (job_id,),
        ).fetchone()
        connection.commit()
    if row is None:
        raise RuntimeError("The queued scrape job could not be loaded.")
    return _job_from_row(row), True


def enqueue_many(
    scope_ids: list[str],
    selected_statuses: list[str],
    page_limits: dict[str, int],
    *,
    source: str = "manual",
    reorder_queued: bool = False,
    db_path: Path = QUEUE_DB_PATH,
) -> tuple[list[dict[str, Any]], int]:
    scope_ids = list(dict.fromkeys(scope_ids))
    _validate_enqueue_options(scope_ids, selected_statuses, page_limits, source)
    if source != "manual":
        raise ValueError("Bulk enqueue is only supported for manual scrape jobs.")

    statuses_json = json.dumps(list(dict.fromkeys(selected_statuses)))
    limits_json = json.dumps(page_limits, sort_keys=True)
    initialize(db_path)
    jobs_by_scope: dict[str, dict[str, Any]] = {}
    created_scopes: list[str] = []
    queued_scopes: set[str] = set()
    with closing(_connect(db_path)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        for scope_id in scope_ids:
            existing = connection.execute(
                """SELECT * FROM scrape_jobs
                   WHERE source = 'manual' AND scope_id = ?
                     AND selected_statuses = ? AND page_limits = ?
                     AND status IN ('queued', 'running')
                   ORDER BY created_at LIMIT 1""",
                (scope_id, statuses_json, limits_json),
            ).fetchone()
            if existing:
                jobs_by_scope[scope_id] = _job_from_row(existing)
                if reorder_queued and existing["status"] == "queued":
                    queued_scopes.add(scope_id)
            else:
                created_scopes.append(scope_id)

        active_count = int(connection.execute(
            "SELECT COUNT(*) FROM scrape_jobs WHERE status IN ('queued', 'running')"
        ).fetchone()[0])
        if active_count + len(created_scopes) > MAX_ACTIVE_JOBS:
            connection.rollback()
            raise QueueFullError(
                "The scrape queue does not have enough room for every selected unit."
            )

        if created_scopes:
            _dismiss_finished_notifications(connection)

        batch_time = datetime.now().astimezone()
        ordered_scopes = [
            scope_id for scope_id in scope_ids
            if scope_id in queued_scopes or scope_id in created_scopes
        ]
        if reorder_queued:
            for index, scope_id in enumerate(ordered_scopes):
                if scope_id in queued_scopes:
                    created_at = (
                        batch_time + timedelta(microseconds=index)
                    ).isoformat(timespec="microseconds")
                    connection.execute(
                        """UPDATE scrape_jobs SET created_at = ?
                           WHERE scope_id = ? AND source = 'manual'
                             AND selected_statuses = ? AND page_limits = ?
                             AND status = 'queued'""",
                        (created_at, scope_id, statuses_json, limits_json),
                    )

        for index, scope_id in enumerate(created_scopes):
            position = scope_ids.index(scope_id) if reorder_queued else index
            job_id = uuid.uuid4().hex
            created_at = (
                batch_time + timedelta(microseconds=position)
            ).isoformat(timespec="microseconds")
            connection.execute(
                """INSERT INTO scrape_jobs (
                       id, scope_id, selected_statuses, page_limits, source,
                       send_whatsapp, status, created_at, unique_key
                   ) VALUES (?, ?, ?, ?, 'manual', 0, 'queued', ?, NULL)""",
                (job_id, scope_id, statuses_json, limits_json, created_at),
            )
            row = connection.execute(
                "SELECT * FROM scrape_jobs WHERE id = ?",
                (job_id,),
            ).fetchone()
            if row is None:
                connection.rollback()
                raise RuntimeError("A queued scrape job could not be loaded.")
            jobs_by_scope[scope_id] = _job_from_row(row)

        if reorder_queued:
            for scope_id in queued_scopes:
                row = connection.execute(
                    """SELECT * FROM scrape_jobs
                       WHERE source = 'manual' AND scope_id = ?
                         AND selected_statuses = ? AND page_limits = ?
                         AND status = 'queued'
                       ORDER BY created_at LIMIT 1""",
                    (scope_id, statuses_json, limits_json),
                ).fetchone()
                if row is None:
                    connection.rollback()
                    raise RuntimeError("A reordered queued scrape job could not be loaded.")
                jobs_by_scope[scope_id] = _job_from_row(row)
        connection.commit()

    return [jobs_by_scope[scope_id] for scope_id in scope_ids], len(created_scopes)


def claim_next(db_path: Path = QUEUE_DB_PATH) -> dict[str, Any] | None:
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        if connection.execute(
            "SELECT 1 FROM scrape_jobs WHERE status = 'running' LIMIT 1"
        ).fetchone():
            connection.commit()
            return None
        row = connection.execute(
            """SELECT * FROM scrape_jobs
               WHERE status = 'queued'
               ORDER BY created_at, id
               LIMIT 1"""
        ).fetchone()
        if row is None:
            connection.commit()
            return None
        job_id = str(row["id"])
        connection.execute(
            """UPDATE scrape_jobs
               SET status = 'running', started_at = ?, finished_at = NULL,
                   attempts = attempts + 1, last_error = NULL,
                   notification_result = NULL
               WHERE id = ? AND status = 'queued'""",
            (_now(), job_id),
        )
        claimed = connection.execute(
            "SELECT * FROM scrape_jobs WHERE id = ?",
            (job_id,),
        ).fetchone()
        connection.commit()
    return _job_from_row(claimed) if claimed else None


def finish(
    job_id: str,
    *,
    succeeded: bool,
    error: str | None = None,
    notification_result: str | None = None,
    db_path: Path = QUEUE_DB_PATH,
) -> None:
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        cursor = connection.execute(
            """UPDATE scrape_jobs
               SET status = ?, finished_at = ?, last_error = ?,
                   notification_result = ?
               WHERE id = ? AND status = 'running'""",
            (
                "succeeded" if succeeded else "failed",
                _now(),
                error,
                notification_result,
                job_id,
            ),
        )
        if cursor.rowcount != 1:
            raise ValueError(f"Scrape job {job_id} is not running.")
        connection.commit()


def append_log(
    job_id: str,
    line: str,
    db_path: Path = QUEUE_DB_PATH,
) -> None:
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        connection.execute(
            "INSERT INTO scrape_job_logs (job_id, line) VALUES (?, ?)",
            (job_id, line),
        )
        connection.commit()


def _dismiss_finished_notifications(connection: sqlite3.Connection) -> int:
    cursor = connection.execute(
        """UPDATE scrape_jobs SET notification_dismissed = 1
           WHERE status IN ('succeeded', 'failed')
             AND notification_dismissed = 0"""
    )
    return cursor.rowcount


def clear_finished_notifications(db_path: Path = QUEUE_DB_PATH) -> int:
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        dismissed = _dismiss_finished_notifications(connection)
        connection.commit()
    return dismissed


def job_logs(
    job_id: str,
    db_path: Path = QUEUE_DB_PATH,
) -> list[str] | None:
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        job = connection.execute(
            "SELECT 1 FROM scrape_jobs WHERE id = ?",
            (job_id,),
        ).fetchone()
        if job is None:
            return None
        rows = connection.execute(
            "SELECT line FROM scrape_job_logs WHERE job_id = ? ORDER BY id",
            (job_id,),
        ).fetchall()
    return [str(row["line"]) for row in rows]


def recover_interrupted(db_path: Path = QUEUE_DB_PATH) -> int:
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        cursor = connection.execute(
            """UPDATE scrape_jobs
               SET status = 'queued', started_at = NULL, finished_at = NULL,
                   last_error = 'Requeued after the application restarted.'
               WHERE status = 'running'"""
        )
        connection.commit()
        return cursor.rowcount


def list_jobs(
    limit: int = 50,
    db_path: Path = QUEUE_DB_PATH,
) -> list[dict[str, Any]]:
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        rows = connection.execute(
            """SELECT * FROM scrape_jobs
               WHERE status IN ('queued', 'running')
                  OR notification_dismissed = 0
               ORDER BY CASE status
                   WHEN 'running' THEN 0
                   WHEN 'queued' THEN 1
                   ELSE 2
               END,
               CASE WHEN status IN ('queued', 'running') THEN created_at END ASC,
               created_at DESC
               LIMIT ?""",
            (max(1, min(limit, 200)),),
        ).fetchall()
    return [_job_from_row(row) for row in rows]


def queue_status(db_path: Path = QUEUE_DB_PATH) -> dict[str, Any]:
    initialize(db_path)
    with closing(_connect(db_path)) as connection:
        counts = {
            str(row["status"]): int(row["count"])
            for row in connection.execute(
                "SELECT status, COUNT(*) AS count FROM scrape_jobs GROUP BY status"
            )
        }
    return {
        "queued": counts.get("queued", 0),
        "running": counts.get("running", 0),
        "jobs": list_jobs(db_path=db_path),
    }
