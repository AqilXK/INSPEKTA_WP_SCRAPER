from __future__ import annotations

import json
import re
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime
from pathlib import Path
from typing import Any

import scraper


ROOT = Path(__file__).resolve().parent
SWA_DB_PATH = ROOT / "swa_records.sqlite3"
SWA_EVIDENCE_DIR = ROOT / "swa_evidence"
DEFAULT_SCOPE_ID = scraper.DEFAULT_SCOPE_ID
ROMAN_MONTHS = (
    "I", "II", "III", "IV", "V", "VI",
    "VII", "VIII", "IX", "X", "XI", "XII",
)


def connect(db_path: Path = SWA_DB_PATH) -> sqlite3.Connection:
    connection = sqlite3.connect(db_path, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize(db_path: Path = SWA_DB_PATH) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect(db_path)) as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS swa_records (
                id TEXT PRIMARY KEY,
                swa_no TEXT NOT NULL UNIQUE,
                permit_no TEXT NOT NULL,
                scope_id TEXT NOT NULL DEFAULT 'D5tAvbmiXpOxQ_pDhDzcP',
                created_at TEXT NOT NULL,
                created_by TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                updated_by TEXT NOT NULL,
                status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
                closed_at TEXT,
                closed_by TEXT,
                data_json TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_swa_created_at
                ON swa_records(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_swa_permit_no
                ON swa_records(permit_no);
            CREATE TABLE IF NOT EXISTS swa_evidence (
                id TEXT PRIMARY KEY,
                swa_id TEXT NOT NULL REFERENCES swa_records(id),
                original_name TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                uploaded_at TEXT NOT NULL,
                uploaded_by TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1
            );
            CREATE INDEX IF NOT EXISTS idx_swa_evidence_record
                ON swa_evidence(swa_id, active);
            CREATE TABLE IF NOT EXISTS swa_company_phones (
                id TEXT PRIMARY KEY,
                company TEXT NOT NULL COLLATE NOCASE UNIQUE,
                phone TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS swa_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                swa_id TEXT NOT NULL REFERENCES swa_records(id),
                actor TEXT NOT NULL,
                action TEXT NOT NULL,
                occurred_at TEXT NOT NULL,
                changes_json TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_swa_history_record
                ON swa_history(swa_id, id DESC);
            """
        )
        columns = {
            str(row["name"])
            for row in connection.execute("PRAGMA table_info(swa_records)")
        }
        if "is_draft" not in columns:
            connection.execute(
                "ALTER TABLE swa_records ADD COLUMN is_draft INTEGER NOT NULL DEFAULT 0"
            )
        if "scope_id" not in columns:
            connection.execute(
                "ALTER TABLE swa_records ADD COLUMN scope_id TEXT NOT NULL "
                "DEFAULT 'D5tAvbmiXpOxQ_pDhDzcP'"
            )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_swa_scope_created_at "
            "ON swa_records(scope_id, created_at DESC)"
        )
        evidence_columns = {
            str(row["name"])
            for row in connection.execute("PRAGMA table_info(swa_evidence)")
        }
        if "phase" not in evidence_columns:
            connection.execute(
                "ALTER TABLE swa_evidence ADD COLUMN phase TEXT NOT NULL DEFAULT 'opening'"
            )
            second_evidence = connection.execute(
                """SELECT id FROM (
                       SELECT id, ROW_NUMBER() OVER (
                           PARTITION BY swa_id ORDER BY rowid
                       ) AS position
                       FROM swa_evidence WHERE active = 1
                   ) WHERE position = 2"""
            ).fetchall()
            connection.executemany(
                "UPDATE swa_evidence SET phase = 'closing' WHERE id = ?",
                [(row["id"],) for row in second_evidence],
            )
        connection.commit()


def new_record_id() -> str:
    return uuid.uuid4().hex


def swa_scope_suffix(scope_id: str) -> str:
    scope = next((item for item in scraper.UP3_SCOPES if item["id"] == scope_id), None)
    if scope is None:
        raise ValueError(f"Unsupported Unit Pelaksana scope: {scope_id}")
    prefix = str(scope.get("swa_prefix", "UP3")).strip().upper()
    code = str(scope.get("swa_code", "")).strip().upper()
    if not re.fullmatch(r"UP\d+[A-Z]?", prefix) or not re.fullmatch(r"[A-Z0-9]+", code):
        raise ValueError(f"Invalid SWA number code for {scope['label']}.")
    suffix = f"{prefix}{code}"
    collisions = [
        item["label"]
        for item in scraper.UP3_SCOPES
        if item["id"] != scope_id
        and (
            f"{str(item.get('swa_prefix', 'UP3')).strip().upper()}"
            f"{str(item.get('swa_code', '')).strip().upper()}"
        ) == suffix
    ]
    if collisions:
        raise ValueError(
            f"SWA number suffix {suffix} is ambiguous between "
            f"{scope['label']} and {', '.join(collisions)}."
        )
    return suffix


def _next_swa_number(
    connection: sqlite3.Connection,
    now: datetime,
    scope_id: str = DEFAULT_SCOPE_ID,
) -> str:
    month = ROMAN_MONTHS[now.month - 1]
    year = now.year
    unit_suffix = swa_scope_suffix(scope_id)
    suffix = f"/SWA/{month}/{year}/{unit_suffix}"
    rows = connection.execute(
        "SELECT swa_no FROM swa_records WHERE swa_no LIKE ?",
        (f"%{suffix}",),
    ).fetchall()
    pattern = re.compile(rf"^(\d+)/SWA/{month}/{year}/{re.escape(unit_suffix)}$")
    highest = 0
    for row in rows:
        match = pattern.fullmatch(str(row["swa_no"]))
        if match:
            highest = max(highest, int(match.group(1)))
    return f"{highest + 1:03d}{suffix}"


def preview_next_number(
    now: datetime,
    db_path: Path = SWA_DB_PATH,
    scope_id: str = DEFAULT_SCOPE_ID,
) -> str:
    with closing(connect(db_path)) as connection:
        return _next_swa_number(connection, now, scope_id)


def _evidence_rows(connection: sqlite3.Connection, swa_id: str) -> list[dict[str, Any]]:
    rows = connection.execute(
        """SELECT id, original_name, mime_type, size_bytes, uploaded_at,
                  uploaded_by, active, phase
           FROM swa_evidence WHERE swa_id = ?
           ORDER BY CASE phase WHEN 'opening' THEN 0 ELSE 1 END, uploaded_at, id""",
        (swa_id,),
    ).fetchall()
    return [
        {
            "id": str(row["id"]),
            "name": str(row["original_name"]),
            "mime_type": str(row["mime_type"]),
            "size_bytes": int(row["size_bytes"]),
            "uploaded_at": str(row["uploaded_at"]),
            "uploaded_by": str(row["uploaded_by"]),
            "active": bool(row["active"]),
            "phase": str(row["phase"]),
            "url": f"/api/swa/{swa_id}/evidence/{row['id']}",
        }
        for row in rows
    ]


def _record_from_row(
    connection: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    include_history: bool,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "id": str(row["id"]),
        "swa_no": str(row["swa_no"]),
        "permit_no": str(row["permit_no"]),
        "scope_id": str(row["scope_id"]),
        "created_at": str(row["created_at"]),
        "created_by": str(row["created_by"]),
        "updated_at": str(row["updated_at"]),
        "updated_by": str(row["updated_by"]),
        "status": "DRAFT" if row["is_draft"] else str(row["status"]),
        "closed_at": row["closed_at"],
        "closed_by": row["closed_by"],
        "data": json.loads(str(row["data_json"])),
        "evidence": _evidence_rows(connection, str(row["id"])),
    }
    if include_history:
        history = connection.execute(
            """SELECT actor, action, occurred_at, changes_json
               FROM swa_history WHERE swa_id = ? ORDER BY id DESC""",
            (row["id"],),
        ).fetchall()
        result["history"] = [
            {
                "actor": str(item["actor"]),
                "action": str(item["action"]),
                "occurred_at": str(item["occurred_at"]),
                "changes": json.loads(str(item["changes_json"])),
            }
            for item in history
        ]
    return result


def list_records(db_path: Path = SWA_DB_PATH) -> list[dict[str, Any]]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(
            "SELECT * FROM swa_records ORDER BY created_at DESC, swa_no DESC"
        ).fetchall()
        return [
            _record_from_row(connection, row, include_history=False)
            for row in rows
        ]


def get_record(swa_id: str, db_path: Path = SWA_DB_PATH) -> dict[str, Any] | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(
            "SELECT * FROM swa_records WHERE id = ?", (swa_id,)
        ).fetchone()
        return _record_from_row(connection, row, include_history=True) if row else None


def get_evidence(evidence_id: str, db_path: Path = SWA_DB_PATH) -> dict[str, Any] | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(
            """SELECT id, swa_id, original_name, stored_name, mime_type,
                      size_bytes, active, phase
               FROM swa_evidence WHERE id = ?""",
            (evidence_id,),
        ).fetchone()
        if row is None:
            return None
        return {
            "id": str(row["id"]),
            "swa_id": str(row["swa_id"]),
            "name": str(row["original_name"]),
            "stored_name": str(row["stored_name"]),
            "mime_type": str(row["mime_type"]),
            "size_bytes": int(row["size_bytes"]),
            "active": bool(row["active"]),
            "phase": str(row["phase"]),
        }


def _insert_evidence(
    connection: sqlite3.Connection,
    swa_id: str,
    evidence: list[dict[str, Any]],
    actor: str,
    occurred_at: str,
) -> None:
    phases = [str(item.get("phase", "opening")) for item in evidence]
    if (
        any(phase not in {"opening", "closing"} for phase in phases)
        or len(set(phases)) != len(phases)
    ):
        raise ValueError("Hanya satu foto untuk setiap bukti Opening dan Closing.")
    for item in evidence:
        connection.execute(
            """INSERT INTO swa_evidence
               (id, swa_id, original_name, stored_name, mime_type, size_bytes,
                uploaded_at, uploaded_by, active, phase)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)""",
            (
                item["id"],
                swa_id,
                item["name"],
                item["stored_name"],
                item["mime_type"],
                item["size_bytes"],
                occurred_at,
                actor,
                item.get("phase", "opening"),
            ),
        )


def _append_history(
    connection: sqlite3.Connection,
    swa_id: str,
    actor: str,
    action: str,
    occurred_at: str,
    changes: dict[str, Any],
) -> None:
    connection.execute(
        """INSERT INTO swa_history
           (swa_id, actor, action, occurred_at, changes_json)
           VALUES (?, ?, ?, ?, ?)""",
        (
            swa_id,
            actor,
            action,
            occurred_at,
            json.dumps(changes, ensure_ascii=False, sort_keys=True),
        ),
    )


def create_record(
    swa_id: str,
    permit_no: str,
    actor: str,
    data: dict[str, Any],
    evidence: list[dict[str, Any]],
    occurred_at: str,
    now: datetime,
    db_path: Path = SWA_DB_PATH,
    is_draft: bool = False,
    scope_id: str = DEFAULT_SCOPE_ID,
) -> dict[str, Any]:
    with closing(connect(db_path)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        swa_no = _next_swa_number(connection, now, scope_id)
        connection.execute(
            """INSERT INTO swa_records
               (id, swa_no, permit_no, scope_id, created_at, created_by, updated_at,
                updated_by, status, data_json, is_draft)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)""",
            (
                swa_id,
                swa_no,
                permit_no,
                scope_id,
                occurred_at,
                actor,
                occurred_at,
                actor,
                json.dumps(data, ensure_ascii=False, sort_keys=True),
                int(is_draft),
            ),
        )
        _insert_evidence(connection, swa_id, evidence, actor, occurred_at)
        _append_history(
            connection,
            swa_id,
            actor,
            "created",
            occurred_at,
            {
                "swa_no": {"old": None, "new": swa_no},
                "status": {"old": None, "new": "DRAFT" if is_draft else "OPEN"},
                "data": {"old": None, "new": data},
                "evidence": {
                    "old": [],
                    "new": [
                        {
                            "id": item["id"],
                            "name": item["name"],
                            "size_bytes": item["size_bytes"],
                            "phase": item.get("phase", "opening"),
                        }
                        for item in evidence
                    ],
                },
            },
        )
        connection.commit()
    record = get_record(swa_id, db_path)
    if record is None:
        raise RuntimeError("The newly created SWA could not be loaded.")
    return record


def update_record(
    swa_id: str,
    actor: str,
    data: dict[str, Any],
    keep_evidence_ids: list[str],
    new_evidence: list[dict[str, Any]],
    occurred_at: str,
    db_path: Path = SWA_DB_PATH,
    is_draft: bool | None = None,
) -> dict[str, Any] | None:
    with closing(connect(db_path)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute(
            "SELECT * FROM swa_records WHERE id = ?", (swa_id,)
        ).fetchone()
        if row is None:
            connection.rollback()
            return None

        old_data = json.loads(str(row["data_json"]))
        old_is_draft = bool(row["is_draft"])
        active_rows = connection.execute(
            """SELECT id, original_name, size_bytes, phase FROM swa_evidence
               WHERE swa_id = ? AND active = 1 ORDER BY uploaded_at, id""",
            (swa_id,),
        ).fetchall()
        active_ids = {str(item["id"]) for item in active_rows}
        keep_ids = set(keep_evidence_ids)
        if not keep_ids.issubset(active_ids):
            connection.rollback()
            raise ValueError("Satu atau lebih bukti tidak valid.")
        kept_phases = [
            str(item["phase"])
            for item in active_rows
            if str(item["id"]) in keep_ids
        ]
        new_phases = [str(item.get("phase", "opening")) for item in new_evidence]
        if (
            len(keep_ids) + len(new_evidence) > 2
            or len(set(kept_phases + new_phases)) != len(kept_phases + new_phases)
        ):
            connection.rollback()
            raise ValueError("Hanya satu foto untuk setiap bukti Opening dan Closing.")

        changed_data = {
            key: {"old": old_data.get(key), "new": value}
            for key, value in data.items()
            if old_data.get(key) != value
        }
        removed = [
            {
                "id": str(item["id"]),
                "name": str(item["original_name"]),
                "size_bytes": int(item["size_bytes"]),
                "phase": str(item["phase"]),
            }
            for item in active_rows
            if str(item["id"]) not in keep_ids
        ]
        added = [
            {
                "id": item["id"],
                "name": item["name"],
                "size_bytes": item["size_bytes"],
                "phase": item.get("phase", "opening"),
            }
            for item in new_evidence
        ]
        changes: dict[str, Any] = {"data": changed_data}
        if is_draft is not None and old_is_draft != is_draft:
            changes["status"] = {
                "old": "DRAFT" if old_is_draft else str(row["status"]),
                "new": "DRAFT" if is_draft else "OPEN",
            }
        if removed or added:
            changes["evidence"] = {"removed": removed, "added": added}

        if removed:
            connection.executemany(
                "UPDATE swa_evidence SET active = 0 WHERE id = ? AND swa_id = ?",
                [(item["id"], swa_id) for item in removed],
            )
        _insert_evidence(connection, swa_id, new_evidence, actor, occurred_at)
        connection.execute(
            """UPDATE swa_records
               SET data_json = ?, updated_at = ?, updated_by = ?,
                   is_draft = COALESCE(?, is_draft)
               WHERE id = ?""",
            (
                json.dumps(data, ensure_ascii=False, sort_keys=True),
                occurred_at,
                actor,
                int(is_draft) if is_draft is not None else None,
                swa_id,
            ),
        )
        action = "activated" if old_is_draft and is_draft is False else "updated"
        _append_history(connection, swa_id, actor, action, occurred_at, changes)
        connection.commit()
    return get_record(swa_id, db_path)


def list_company_phones(db_path: Path = SWA_DB_PATH) -> list[dict[str, str]]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(
            "SELECT id, company, phone FROM swa_company_phones ORDER BY company COLLATE NOCASE"
        ).fetchall()
    return [
        {
            "id": str(row["id"]),
            "company": str(row["company"]),
            "phone": str(row["phone"]),
        }
        for row in rows
    ]


def create_company_phone(
    company: str,
    phone: str,
    db_path: Path = SWA_DB_PATH,
) -> dict[str, str]:
    entry = {"id": uuid.uuid4().hex, "company": company, "phone": phone}
    with closing(connect(db_path)) as connection:
        connection.execute(
            "INSERT INTO swa_company_phones (id, company, phone) VALUES (?, ?, ?)",
            (entry["id"], company, phone),
        )
        connection.commit()
    return entry


def update_company_phone(
    entry_id: str,
    company: str,
    phone: str,
    db_path: Path = SWA_DB_PATH,
) -> dict[str, str] | None:
    with closing(connect(db_path)) as connection:
        cursor = connection.execute(
            "UPDATE swa_company_phones SET company = ?, phone = ? WHERE id = ?",
            (company, phone, entry_id),
        )
        if cursor.rowcount == 0:
            return None
        connection.commit()
    return {"id": entry_id, "company": company, "phone": phone}


def delete_company_phone(entry_id: str, db_path: Path = SWA_DB_PATH) -> bool:
    with closing(connect(db_path)) as connection:
        cursor = connection.execute(
            "DELETE FROM swa_company_phones WHERE id = ?", (entry_id,)
        )
        connection.commit()
    return cursor.rowcount > 0


