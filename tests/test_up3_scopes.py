import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

import scraper
import swa_store
import scrape_queue


_initialize_swa_store = swa_store.initialize
swa_store.initialize = lambda *args, **kwargs: not args and not kwargs
import app as backend
swa_store.initialize = _initialize_swa_store


class Up3ScopeTests(unittest.TestCase):
    def test_scraper_logs_include_the_current_async_operation_context(self):
        context = "unit=UP3 Makassar Selatan status=DONE listing_page=5"
        with patch.object(scraper, "LOG_SINK") as log_sink:
            token = scraper.LOG_CONTEXT.set(context)
            try:
                scraper.log("Playwright: locating permit table")
            finally:
                scraper.LOG_CONTEXT.reset(token)

        log_sink.assert_called_once_with(
            f"[{context}] Playwright: locating permit table"
        )

    def test_listing_url_sets_unit_scope_and_removes_page(self):
        source = (
            "https://hsse.example/working_permits?"
            "ui_id=unit&up_id=old&page=4&selected_region_only=0"
        )
        result = scraper.unit_listing_url(source, scraper.UP3_SCOPES[1]["id"])

        query = parse_qs(urlparse(result).query)
        self.assertEqual(query["up_id"], [scraper.UP3_SCOPES[1]["id"]])
        self.assertNotIn("page", query)
        self.assertEqual(query["ui_id"], ["unit"])
        self.assertEqual(query["selected_region_only"], ["0"])

    def test_listing_url_rejects_unknown_scope(self):
        with self.assertRaises(ValueError):
            scraper.unit_listing_url("https://hsse.example/working_permits", "unknown")

    def test_all_listed_unit_scopes_build_their_own_listing_url(self):
        self.assertEqual(len(scraper.UP3_SCOPES), 14)
        self.assertEqual(
            {scope["label"] for scope in scraper.UP3_SCOPES},
            {
                "UP3 Baubau",
                "UP3 Bulukumba",
                "UP3 Kendari",
                "UP3 Makassar Selatan",
                "UP3 Makassar Utara",
                "UP3 Mamuju",
                "UP3 Palopo",
                "UP3 Parepare",
                "UP3 Pinrang",
                "UP3 Watampone",
                "UP2D Makassar",
                "UP2K Provinsi Sulawesi Barat",
                "UP2K Provinsi Sulawesi Selatan",
                "UP2K Provinsi Sulawesi Tenggara",
            },
        )
        self.assertEqual(
            {
                scope["label"]: scope["id"]
                for scope in scraper.UP3_SCOPES
                if scope["label"].startswith("UP2")
            },
            {
                "UP2D Makassar": "aSIv71jMML_H6TByklC_A",
                "UP2K Provinsi Sulawesi Barat": "Z2j6nsxcuG8kFvr0MX9eZ",
                "UP2K Provinsi Sulawesi Selatan": "5Bnn2ghyPrVilxTdOpQ2K",
                "UP2K Provinsi Sulawesi Tenggara": "oj5zTW_kI9GmpuWRgbVja",
            },
        )
        for scope in scraper.UP3_SCOPES:
            with self.subTest(scope=scope["label"]):
                result = scraper.unit_listing_url(
                    "https://hsse.example/working_permits?up_id=old",
                    scope["id"],
                )
                self.assertEqual(
                    parse_qs(urlparse(result).query)["up_id"],
                    [scope["id"]],
                )

    def test_scope_validation_accepts_portal_spelling_and_rejects_mismatch(self):
        north_id = scraper.UP3_SCOPES[1]["id"]
        record = {"Unit Pelaksana": "UP3 Makasar Utara"}
        scraper.validate_record_scope(record, north_id)
        self.assertEqual(record[scraper.SCOPE_FIELD], north_id)

        with self.assertRaisesRegex(RuntimeError, "refusing to save"):
            scraper.validate_record_scope(
                {"Unit Pelaksana": "UP3 Makassar Selatan"},
                north_id,
            )

    def test_scope_validation_accepts_up2_unit_records(self):
        scope = next(
            scope for scope in scraper.UP3_SCOPES
            if scope["label"] == "UP2K Provinsi Sulawesi Barat"
        )
        record = {"Unit Pelaksana": "UP2K Provinsi Sulawesi Barat"}

        scraper.validate_record_scope(record, scope["id"])

        self.assertEqual(record[scraper.SCOPE_FIELD], scope["id"])

    def test_scoped_merge_preserves_other_unit_and_unselected_statuses(self):
        south_id = scraper.UP3_SCOPES[0]["id"]
        north_id = scraper.UP3_SCOPES[1]["id"]
        previous = [
            {
                "No. Formulir": "WP-001",
                "WP_STATUS": "IN_PROGRESS",
                scraper.SCOPE_FIELD: south_id,
            },
            {
                "No. Formulir": "WP-001",
                "WP_STATUS": "IN_PROGRESS",
                scraper.SCOPE_FIELD: north_id,
            },
            {
                "No. Formulir": "WP-002",
                "WP_STATUS": "DONE",
                scraper.SCOPE_FIELD: north_id,
            },
        ]
        scraped = [{
            "No. Formulir": "WP-003",
            "WP_STATUS": "IN_PROGRESS",
        }]

        result = scraper.merge_selected_status_records(
            previous,
            scraped,
            ["IN_PROGRESS"],
            north_id,
        )

        self.assertEqual(
            [(record["No. Formulir"], record[scraper.SCOPE_FIELD]) for record in result],
            [
                ("WP-001", south_id),
                ("WP-002", north_id),
                ("WP-003", north_id),
            ],
        )

    def test_workbook_round_trips_scope_in_hidden_metadata_column(self):
        south_id = scraper.DEFAULT_SCOPE_ID
        record = {
            "No. Formulir": "WP-001",
            "Unit Pelaksana": "UP3 Makassar Selatan",
            scraper.SCOPE_FIELD: south_id,
        }
        with tempfile.TemporaryDirectory() as temporary_directory:
            output_file = Path(temporary_directory) / "permits.xlsx"
            with patch.object(scraper, "OUTPUT_FILE", output_file):
                scraper.write_excel([record])
                loaded = scraper.load_previous_records()

            self.assertEqual(loaded[0][scraper.SCOPE_FIELD], south_id)
            workbook = load_workbook(output_file)
            try:
                sheet = workbook["Working Permits"]
                metadata_column = sheet.max_column
                self.assertEqual(sheet.cell(1, metadata_column).value, scraper.SCOPE_FIELD)
                self.assertTrue(sheet.column_dimensions[get_column_letter(metadata_column)].hidden)
            finally:
                workbook.close()

    def test_settings_api_rejects_unknown_scope_and_persists_valid_scope(self):
        north_id = scraper.UP3_SCOPES[1]["id"]
        with tempfile.TemporaryDirectory() as temporary_directory:
            settings_file = Path(temporary_directory) / "settings.json"
            original_settings = {
                "SCRAPE_SCOPE_ID": backend.SCRAPE_SCOPE_ID,
                "SCRAPE_STATUSES": list(backend.SCRAPE_STATUSES),
                "SCRAPE_PAGE_LIMITS": dict(backend.SCRAPE_PAGE_LIMITS),
                "RUNNING": False,
            }
            with (
                patch.object(backend, "SETTINGS_FILE", settings_file),
                patch.multiple(backend, **original_settings),
            ):
                client = backend.app.test_client()
                with client.session_transaction() as session:
                    session["admin"] = True
                payload = {
                    "selected_statuses": ["IN_PROGRESS"],
                    "in_progress_max_pages": 2,
                    "done_max_pages": 1,
                    "unit_scope_id": "unknown",
                }
                self.assertEqual(client.post("/api/settings", json=payload).status_code, 400)

                payload["unit_scope_id"] = north_id
                response = client.post("/api/settings", json=payload)

                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    json.loads(settings_file.read_text(encoding="utf-8"))["unit_scope_id"],
                    north_id,
                )

    def test_scrape_notification_clear_api_requires_admin_and_hides_finished_jobs(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            database = Path(temporary_directory) / "queue.sqlite3"
            with patch.object(backend, "SCRAPE_QUEUE_DB_PATH", database):
                job, _ = scrape_queue.enqueue(
                    scraper.DEFAULT_SCOPE_ID,
                    ["IN_PROGRESS"],
                    {"IN_PROGRESS": 2, "DONE": 1},
                    db_path=database,
                )
                scrape_queue.claim_next(database)
                scrape_queue.finish(job["id"], succeeded=True, db_path=database)

                client = backend.app.test_client()
                self.assertEqual(
                    client.post("/api/scrape-jobs/notifications/clear").status_code,
                    403,
                )
                with client.session_transaction() as session:
                    session["admin"] = True

                response = client.post("/api/scrape-jobs/notifications/clear")

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.get_json()["cleared"], 1)
                self.assertEqual(client.get("/api/scrape-jobs").get_json()["jobs"], [])

    def test_manual_refresh_enqueues_while_a_scrape_is_running(self):
        north_id = scraper.UP3_SCOPES[1]["id"]
        with tempfile.TemporaryDirectory() as temporary_directory:
            database = Path(temporary_directory) / "queue.sqlite3"
            with (
                patch.object(backend, "SCRAPE_QUEUE_DB_PATH", database),
                patch.object(backend, "start_scrape_queue_worker"),
                patch.object(backend, "RUNNING", True),
            ):
                client = backend.app.test_client()
                with client.session_transaction() as session:
                    session["admin"] = True
                payload = {
                    "selected_statuses": ["IN_PROGRESS"],
                    "in_progress_max_pages": 2,
                    "done_max_pages": 1,
                    "unit_scope_id": north_id,
                }

                response = client.post("/api/refresh", json=payload)

                self.assertEqual(response.status_code, 202)
                self.assertEqual(response.get_json()["job"]["scope_id"], north_id)
                self.assertEqual(scrape_queue.queue_status(database)["queued"], 1)

    def test_manual_refresh_all_enqueues_every_unit_once_and_in_order(self):
        scope_ids = [scope["id"] for scope in scraper.UP3_SCOPES]
        with tempfile.TemporaryDirectory() as temporary_directory:
            database = Path(temporary_directory) / "queue.sqlite3"
            with (
                patch.object(backend, "SCRAPE_QUEUE_DB_PATH", database),
                patch.object(backend, "start_scrape_queue_worker"),
            ):
                client = backend.app.test_client()
                with client.session_transaction() as session:
                    session["admin"] = True
                payload = {
                    "selected_statuses": ["IN_PROGRESS"],
                    "in_progress_max_pages": 2,
                    "done_max_pages": 1,
                }

                response = client.post("/api/refresh-all", json=payload)
                response_again = client.post("/api/refresh-all", json=payload)

                self.assertEqual(response.status_code, 202)
                self.assertEqual(response.get_json()["created_count"], len(scope_ids))
                self.assertEqual(
                    [job["scope_id"] for job in response.get_json()["jobs"]],
                    scope_ids,
                )
                self.assertEqual(response_again.status_code, 200)
                self.assertEqual(response_again.get_json()["created_count"], 0)
                self.assertEqual(
                    scrape_queue.queue_status(database)["queued"],
                    len(scope_ids),
                )

    def test_manual_custom_refresh_enqueues_in_requested_order(self):
        scope_ids = [scope["id"] for scope in scraper.UP3_SCOPES[:3]]
        custom_order = [scope_ids[2], scope_ids[0], scope_ids[1]]
        with tempfile.TemporaryDirectory() as temporary_directory:
            database = Path(temporary_directory) / "queue.sqlite3"
            with (
                patch.object(backend, "SCRAPE_QUEUE_DB_PATH", database),
                patch.object(backend, "start_scrape_queue_worker"),
            ):
                client = backend.app.test_client()
                with client.session_transaction() as session:
                    session["admin"] = True
                response = client.post(
                    "/api/refresh-custom",
                    json={
                        "scope_ids": custom_order,
                        "selected_statuses": ["IN_PROGRESS"],
                        "in_progress_max_pages": 2,
                        "done_max_pages": 1,
                    },
                )

                self.assertEqual(response.status_code, 202)
                self.assertEqual(
                    [job["scope_id"] for job in response.get_json()["jobs"]],
                    custom_order,
                )
                self.assertEqual(
                    scrape_queue.claim_next(database)["scope_id"],
                    custom_order[0],
                )

    def test_pending_whatsapp_preview_can_be_filtered_by_unit_scope(self):
        south_id, north_id = [
            scope["id"] for scope in scraper.UP3_SCOPES[:2]
        ]
        role = next(iter(scraper.ROLE_STATUS_FIELDS))
        status_field = scraper.ROLE_STATUS_FIELDS[role]
        phone_field = scraper.ROLE_PHONE_FIELDS[role]
        records = [
            {
                scraper.SCOPE_FIELD: south_id,
                "No. Formulir": "WP-SOUTH",
                status_field: "PENDING",
                role: "Approver South",
                phone_field: "628111111111",
            },
            {
                scraper.SCOPE_FIELD: north_id,
                "No. Formulir": "WP-NORTH",
                status_field: "PENDING",
                role: "Approver North",
                phone_field: "628122222222",
            },
        ]
        with patch.object(backend, "RECORDS", records):
            messages, permits, missing = backend.pending_approval_messages(
                records,
                {north_id},
            )
            client = backend.app.test_client()
            with client.session_transaction() as session:
                session["admin"] = True
            response = client.get(
                f"/api/whatsapp/pending-preview?unit_scope_ids={north_id}"
            )

        self.assertEqual(permits, 1)
        self.assertEqual([message["permit_no"] for message in messages], ["WP-NORTH"])
        self.assertEqual(missing, [])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["messages"], 1)

    def test_automation_api_stores_settings_per_up3(self):
        north_id = scraper.UP3_SCOPES[1]["id"]
        with tempfile.TemporaryDirectory() as temporary_directory:
            settings_file = Path(temporary_directory) / "settings.json"
            with patch.object(backend, "SETTINGS_FILE", settings_file):
                client = backend.app.test_client()
                with client.session_transaction() as session:
                    session["admin"] = True
                response = client.post(
                    "/api/automation",
                    json={
                        "unit_scope_id": north_id,
                        "days": ["WEDNESDAY"],
                        "times": ["07:30"],
                        "send_whatsapp": True,
                    },
                )

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.get_json()["unit_scope_id"], north_id)
                north_settings = client.get(
                    f"/api/automation?unit_scope_id={north_id}"
                ).get_json()
                south_settings = client.get(
                    f"/api/automation?unit_scope_id={scraper.DEFAULT_SCOPE_ID}"
                ).get_json()
                self.assertEqual(north_settings["days"], ["WEDNESDAY"])
                self.assertTrue(north_settings["send_whatsapp"])
                self.assertEqual(south_settings["days"], [])

    def test_all_units_automation_schedules_all_jobs_and_sends_per_job(self):
        scope_ids = [scope["id"] for scope in scraper.UP3_SCOPES]
        with tempfile.TemporaryDirectory() as temporary_directory:
            settings_file = Path(temporary_directory) / "settings.json"
            database = Path(temporary_directory) / "queue.sqlite3"
            with (
                patch.object(backend, "SETTINGS_FILE", settings_file),
                patch.object(backend, "SCRAPE_QUEUE_DB_PATH", database),
                patch.object(backend, "SCRAPE_STATUSES", ["IN_PROGRESS"]),
                patch.object(
                    backend,
                    "SCRAPE_PAGE_LIMITS",
                    {"IN_PROGRESS": 2, "DONE": 1},
                ),
                patch.object(backend, "log_sink"),
            ):
                client = backend.app.test_client()
                with client.session_transaction() as session:
                    session["admin"] = True

                response = client.post(
                    "/api/automation",
                    json={
                        "unit_scope_id": "all",
                        "days": ["FRIDAY"],
                        "times": ["07:30"],
                        "send_whatsapp": True,
                    },
                )
                self.assertEqual(response.status_code, 200)
                self.assertFalse(response.get_json()["mixed_settings"])
                self.assertEqual(
                    client.get("/api/automation?unit_scope_id=all").get_json()["times"],
                    ["07:30"],
                )

                saved = json.loads(settings_file.read_text(encoding="utf-8"))
                for scope_id in scope_ids:
                    saved["automation"]["per_scope"][scope_id]["updated_at"] = (
                        "2026-12-10T08:00:00+08:00"
                    )
                settings_file.write_text(json.dumps(saved), encoding="utf-8")

                queued = backend.enqueue_due_automation_jobs(
                    datetime(2026, 12, 11, 7, 31),
                )
                jobs = scrape_queue.list_jobs(db_path=database)

                self.assertEqual(queued, len(scope_ids))
                self.assertEqual({job["scope_id"] for job in jobs}, set(scope_ids))
                self.assertTrue(all(job["send_whatsapp"] for job in jobs))

    def test_automation_schedules_enqueue_independently_per_scope_once(self):
        south_id = scraper.UP3_SCOPES[0]["id"]
        north_id = scraper.UP3_SCOPES[1]["id"]
        with tempfile.TemporaryDirectory() as temporary_directory:
            settings_file = Path(temporary_directory) / "settings.json"
            database = Path(temporary_directory) / "queue.sqlite3"
            with (
                patch.object(backend, "SETTINGS_FILE", settings_file),
                patch.object(backend, "SCRAPE_QUEUE_DB_PATH", database),
                patch.object(backend, "SCRAPE_STATUSES", ["IN_PROGRESS"]),
                patch.object(
                    backend,
                    "SCRAPE_PAGE_LIMITS",
                    {"IN_PROGRESS": 2, "DONE": 1},
                ),
                patch.object(backend, "log_sink"),
            ):
                backend.save_automation_settings(
                    ["TUESDAY"],
                    ["09:00"],
                    False,
                    south_id,
                )
                backend.save_automation_settings(
                    ["TUESDAY"],
                    ["09:00"],
                    True,
                    north_id,
                )
                saved_settings = json.loads(settings_file.read_text(encoding="utf-8"))
                for scope_id in (south_id, north_id):
                    saved_settings["automation"]["per_scope"][scope_id]["updated_at"] = (
                        "2026-12-07T08:00:00+08:00"
                    )
                settings_file.write_text(
                    json.dumps(saved_settings),
                    encoding="utf-8",
                )

                queued = backend.enqueue_due_automation_jobs(
                    datetime(2026, 12, 8, 10, 5),
                )
                queued_again = backend.enqueue_due_automation_jobs(
                    datetime(2026, 12, 8, 10, 5),
                )
                jobs = scrape_queue.list_jobs(db_path=database)

                self.assertEqual(queued, 2)
                self.assertEqual(queued_again, 0)
                self.assertEqual({job["scope_id"] for job in jobs}, {south_id, north_id})
                self.assertEqual(
                    {job["scope_id"]: job["send_whatsapp"] for job in jobs},
                    {south_id: False, north_id: True},
                )

    def test_automation_recovers_a_missed_previous_day_slot_within_24_hours(self):
        south_id = scraper.DEFAULT_SCOPE_ID
        with tempfile.TemporaryDirectory() as temporary_directory:
            settings_file = Path(temporary_directory) / "settings.json"
            database = Path(temporary_directory) / "queue.sqlite3"
            with (
                patch.object(backend, "SETTINGS_FILE", settings_file),
                patch.object(backend, "SCRAPE_QUEUE_DB_PATH", database),
                patch.object(backend, "SCRAPE_STATUSES", ["IN_PROGRESS"]),
                patch.object(
                    backend,
                    "SCRAPE_PAGE_LIMITS",
                    {"IN_PROGRESS": 2, "DONE": 1},
                ),
                patch.object(backend, "log_sink"),
            ):
                backend.save_automation_settings(
                    ["MONDAY"],
                    ["23:30"],
                    False,
                    south_id,
                )
                saved_settings = json.loads(settings_file.read_text(encoding="utf-8"))
                saved_settings["automation"]["per_scope"][south_id]["updated_at"] = (
                    "2026-12-06T08:00:00+08:00"
                )
                settings_file.write_text(json.dumps(saved_settings), encoding="utf-8")

                queued = backend.enqueue_due_automation_jobs(
                    datetime(2026, 12, 8, 7, 0),
                )
                jobs = scrape_queue.list_jobs(db_path=database)

                self.assertEqual(queued, 1)
                self.assertEqual(jobs[0]["scope_id"], south_id)
                self.assertEqual(jobs[0]["source"], "automation")


if __name__ == "__main__":
    unittest.main()
