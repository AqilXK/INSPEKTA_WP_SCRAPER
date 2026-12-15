import json
import sqlite3
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

import swa_store


class SwaStoreTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.database = Path(self.temporary_directory.name) / "swa.sqlite3"
        swa_store.initialize(self.database)

    def tearDown(self):
        self.temporary_directory.cleanup()

    def create_record(self, identifier, occurred_at, now, evidence=None, scope_id=None):
        options = {"scope_id": scope_id} if scope_id else {}
        return swa_store.create_record(
            identifier,
            "WP-001",
            "Pelapor",
            {"reporter": "Pelapor", "potential_risk": "Cedera"},
            evidence or [],
            occurred_at,
            now,
            self.database,
            **options,
        )

    def test_numbering_increments_per_month_and_resets_on_new_month(self):
        november = datetime(2026, 11, 16, 10, 0)
        first = self.create_record("first", "2026-11-16T10:00:00", november)
        second = self.create_record("second", "2026-11-16T10:05:00", november)
        december = datetime(2026, 12, 1, 8, 0)
        next_month = self.create_record("third", "2026-12-01T08:00:00", december)

        self.assertEqual(first["swa_no"], "001/SWA/XI/2026/UP3MS")
        self.assertEqual(second["swa_no"], "002/SWA/XI/2026/UP3MS")
        self.assertEqual(next_month["swa_no"], "001/SWA/XII/2026/UP3MS")

    def test_south_and_north_have_independent_numbering_suffixes(self):
        now = datetime(2026, 12, 8, 10, 0)
        north_id = swa_store.scraper.UP3_SCOPES[1]["id"]

        south = self.create_record("south", "2026-12-08T10:00:00", now)
        north = self.create_record(
            "north",
            "2026-12-08T10:01:00",
            now,
            scope_id=north_id,
        )
        next_north = self.create_record(
            "north-2",
            "2026-12-08T10:02:00",
            now,
            scope_id=north_id,
        )

        self.assertEqual(south["swa_no"], "001/SWA/XII/2026/UP3MS")
        self.assertEqual(north["swa_no"], "001/SWA/XII/2026/UP3MU")
        self.assertEqual(next_north["swa_no"], "002/SWA/XII/2026/UP3MU")
        self.assertEqual(north["scope_id"], north_id)

    def test_all_unit_scopes_have_unique_swa_suffixes(self):
        scopes = swa_store.scraper.UP3_SCOPES
        suffixes = [swa_store.swa_scope_suffix(scope["id"]) for scope in scopes]

        self.assertEqual(len(scopes), 14)
        self.assertEqual(len(suffixes), len(set(suffixes)))
        self.assertEqual(
            {
                scope["label"]: swa_store.swa_scope_suffix(scope["id"])
                for scope in scopes
                if scope["label"].startswith("UP2")
            },
            {
                "UP2D Makassar": "UP2DMM",
                "UP2K Provinsi Sulawesi Barat": "UP2KSB",
                "UP2K Provinsi Sulawesi Selatan": "UP2KSS",
                "UP2K Provinsi Sulawesi Tenggara": "UP2KST",
            },
        )

    def test_updates_keep_before_after_audit_and_preserve_removed_evidence(self):
        now = datetime(2026, 11, 16, 10, 0)
        evidence = [{
            "id": "evidence-1",
            "name": "foto.jpg",
            "stored_name": "stored.jpg",
            "mime_type": "image/jpeg",
            "size_bytes": 100,
        }]
        created = self.create_record("record-1", "2026-11-16T10:00:00", now, evidence)
        updated = swa_store.update_record(
            "record-1",
            "Pengubah",
            {"reporter": "Pelapor", "potential_risk": "Cedera berat"},
            [],
            [],
            "2026-11-16T11:00:00",
            self.database,
        )

        self.assertEqual(updated["data"]["potential_risk"], "Cedera berat")
        self.assertFalse(updated["evidence"][0]["active"])
        self.assertEqual(updated["history"][0]["actor"], "Pengubah")
        self.assertEqual(
            updated["history"][0]["changes"]["data"]["potential_risk"],
            {"old": "Cedera", "new": "Cedera berat"},
        )
        self.assertEqual(swa_store.get_evidence("evidence-1", self.database)["name"], "foto.jpg")
        self.assertEqual(created["swa_no"], updated["swa_no"])

    def test_draft_status_and_activation_are_audited(self):
        now = datetime(2026, 11, 16, 10, 0)
        draft = swa_store.create_record(
            "draft-1",
            "WP-001",
            "Pelapor",
            {"reporter": "Pelapor"},
            [],
            "2026-11-16T10:00:00",
            now,
            self.database,
            is_draft=True,
        )
        self.assertEqual(draft["status"], "DRAFT")

        updated = swa_store.update_record(
            draft["id"],
            "Editor",
            {"reporter": "Pelapor", "potential_risk": "Cedera"},
            [],
            [],
            "2026-11-16T11:00:00",
            self.database,
            is_draft=False,
        )
        self.assertEqual(updated["status"], "OPEN")
        self.assertEqual(updated["history"][0]["action"], "activated")
        self.assertEqual(
            updated["history"][0]["changes"]["status"],
            {"old": "DRAFT", "new": "OPEN"},
        )

    def test_existing_two_photos_migrate_to_opening_and_closing(self):
        legacy_database = self.database.with_name("legacy.sqlite3")
        connection = sqlite3.connect(legacy_database)
        connection.executescript(
            """
            CREATE TABLE swa_records (
                id TEXT PRIMARY KEY,
                swa_no TEXT NOT NULL UNIQUE,
                permit_no TEXT NOT NULL,
                created_at TEXT NOT NULL,
                created_by TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                updated_by TEXT NOT NULL,
                status TEXT NOT NULL,
                closed_at TEXT,
                closed_by TEXT,
                data_json TEXT NOT NULL,
                is_draft INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE swa_evidence (
                id TEXT PRIMARY KEY,
                swa_id TEXT NOT NULL,
                original_name TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                uploaded_at TEXT NOT NULL,
                uploaded_by TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1
            );
            """
        )
        connection.execute(
            """INSERT INTO swa_records
               (id, swa_no, permit_no, created_at, created_by, updated_at,
                updated_by, status, data_json)
               VALUES ('legacy', '001/SWA/XII/2026/UP3MS', 'WP-001',
                       '2026-12-01T08:00:00', 'Pelapor', '2026-12-01T08:00:00',
                       'Pelapor', 'OPEN', ?)""",
            (json.dumps({"reporter": "Pelapor"}),),
        )
        connection.executemany(
            """INSERT INTO swa_evidence
               (id, swa_id, original_name, stored_name, mime_type,
                size_bytes, uploaded_at, uploaded_by)
               VALUES (?, 'legacy', ?, ?, 'image/jpeg', 100,
                       '2026-12-01T08:00:00', 'Pelapor')""",
            [
                ("opening-id", "opening.jpg", "opening.jpg"),
                ("closing-id", "closing.jpg", "closing.jpg"),
            ],
        )
        connection.commit()
        connection.close()

        swa_store.initialize(legacy_database)
        record = swa_store.get_record("legacy", legacy_database)
        self.assertEqual(record["scope_id"], swa_store.DEFAULT_SCOPE_ID)
        self.assertEqual(
            [(item["name"], item["phase"]) for item in record["evidence"]],
            [("opening.jpg", "opening"), ("closing.jpg", "closing")],
        )


if __name__ == "__main__":
    unittest.main()
