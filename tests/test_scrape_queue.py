import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import scrape_queue
import scraper


class ScrapeQueueTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.database = Path(self.temporary_directory.name) / "jobs.sqlite3"
        scrape_queue.initialize(self.database)
        self.statuses = ["IN_PROGRESS"]
        self.page_limits = {"IN_PROGRESS": 2, "DONE": 1}

    def tearDown(self):
        self.temporary_directory.cleanup()

    def test_initialize_migrates_existing_queue_databases(self):
        legacy_database = Path(self.temporary_directory.name) / "legacy.sqlite3"
        with closing(sqlite3.connect(legacy_database)) as connection:
            connection.execute(
                """CREATE TABLE scrape_jobs (
                    id TEXT PRIMARY KEY,
                    scope_id TEXT NOT NULL,
                    selected_statuses TEXT NOT NULL,
                    page_limits TEXT NOT NULL,
                    source TEXT NOT NULL,
                    send_whatsapp INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    started_at TEXT,
                    finished_at TEXT,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    last_error TEXT,
                    notification_result TEXT,
                    unique_key TEXT UNIQUE
                )"""
            )
            connection.commit()

        scrape_queue.initialize(legacy_database)

        with closing(sqlite3.connect(legacy_database)) as connection:
            columns = {
                row[1] for row in connection.execute("PRAGMA table_info(scrape_jobs)")
            }
        self.assertIn("notification_dismissed", columns)

    def enqueue(self, scope_id=None, **options):
        return scrape_queue.enqueue(
            scope_id or scraper.DEFAULT_SCOPE_ID,
            self.statuses,
            self.page_limits,
            db_path=self.database,
            **options,
        )

    def test_jobs_persist_and_run_one_at_a_time_in_fifo_order(self):
        south, created_south = self.enqueue()
        north, created_north = self.enqueue(scraper.UP3_SCOPES[1]["id"])
        self.assertTrue(created_south)
        self.assertTrue(created_north)

        scrape_queue.initialize(self.database)
        first = scrape_queue.claim_next(self.database)
        self.assertEqual(first["id"], south["id"])
        self.assertIsNone(scrape_queue.claim_next(self.database))

        scrape_queue.finish(first["id"], succeeded=True, db_path=self.database)
        second = scrape_queue.claim_next(self.database)
        self.assertEqual(second["id"], north["id"])
        scrape_queue.finish(second["id"], succeeded=True, db_path=self.database)
        self.assertEqual(scrape_queue.queue_status(self.database)["queued"], 0)

    def test_interrupted_running_job_is_requeued_after_restart(self):
        job, _ = self.enqueue()
        claimed = scrape_queue.claim_next(self.database)
        self.assertEqual(claimed["id"], job["id"])

        self.assertEqual(scrape_queue.recover_interrupted(self.database), 1)
        recovered = scrape_queue.claim_next(self.database)
        self.assertEqual(recovered["id"], job["id"])
        self.assertEqual(recovered["attempts"], 2)

    def test_job_logs_are_persisted_and_returned_in_order(self):
        job, _ = self.enqueue()
        scrape_queue.append_log(job["id"], "[11:00:00] Scrape started", self.database)
        scrape_queue.append_log(job["id"], "[11:00:01] Scrape failed", self.database)

        self.assertEqual(
            scrape_queue.job_logs(job["id"], self.database),
            ["[11:00:00] Scrape started", "[11:00:01] Scrape failed"],
        )
        self.assertIsNone(scrape_queue.job_logs("missing-job", self.database))

    def test_new_scrape_batch_hides_previous_finished_notifications(self):
        previous_success, _ = self.enqueue()
        scrape_queue.claim_next(self.database)
        scrape_queue.finish(previous_success["id"], succeeded=True, db_path=self.database)
        previous_failure, _ = self.enqueue(scraper.UP3_SCOPES[1]["id"])
        scrape_queue.claim_next(self.database)
        scrape_queue.append_log(previous_failure["id"], "Listing failed.", self.database)
        scrape_queue.finish(
            previous_failure["id"],
            succeeded=False,
            error="Listing failed.",
            db_path=self.database,
        )

        scope_ids = [scope["id"] for scope in scraper.UP3_SCOPES[:3]]
        jobs, created = scrape_queue.enqueue_many(
            scope_ids,
            self.statuses,
            self.page_limits,
            db_path=self.database,
        )

        self.assertEqual(created, 3)
        visible_jobs = scrape_queue.list_jobs(db_path=self.database)
        self.assertEqual({job["id"] for job in visible_jobs}, {job["id"] for job in jobs})
        self.assertEqual(
            scrape_queue.job_logs(previous_failure["id"], self.database),
            ["Listing failed."],
        )

    def test_clearing_finished_notifications_keeps_active_jobs_visible(self):
        jobs, created = scrape_queue.enqueue_many(
            [scraper.DEFAULT_SCOPE_ID, scraper.UP3_SCOPES[1]["id"]],
            self.statuses,
            self.page_limits,
            db_path=self.database,
        )
        self.assertEqual(created, 2)
        scrape_queue.claim_next(self.database)
        scrape_queue.finish(jobs[0]["id"], succeeded=True, db_path=self.database)

        visible_before_clear = scrape_queue.list_jobs(db_path=self.database)
        self.assertEqual(
            {job["id"] for job in visible_before_clear},
            {job["id"] for job in jobs},
        )

        self.assertEqual(scrape_queue.clear_finished_notifications(self.database), 1)

        visible_jobs = scrape_queue.list_jobs(db_path=self.database)
        self.assertEqual([job["id"] for job in visible_jobs], [jobs[1]["id"]])
        self.assertEqual(scrape_queue.queue_status(self.database)["queued"], 1)

    def test_scheduled_idempotency_key_prevents_duplicate_jobs(self):
        key = "automation:north:2026-12-08@10:00"
        first, created = self.enqueue(
            scraper.UP3_SCOPES[1]["id"],
            source="automation",
            unique_key=key,
        )
        duplicate, duplicate_created = self.enqueue(
            scraper.UP3_SCOPES[1]["id"],
            source="automation",
            unique_key=key,
        )

        self.assertTrue(created)
        self.assertFalse(duplicate_created)
        self.assertEqual(duplicate["id"], first["id"])
        self.assertEqual(len(scrape_queue.list_jobs(db_path=self.database)), 1)

    def test_claim_is_serialized_between_worker_threads(self):
        self.enqueue()
        self.enqueue(scraper.UP3_SCOPES[1]["id"])
        barrier = threading.Barrier(3)
        claimed_ids = []
        result_lock = threading.Lock()

        def claim():
            barrier.wait()
            job = scrape_queue.claim_next(self.database)
            if job:
                with result_lock:
                    claimed_ids.append(job["id"])

        workers = [threading.Thread(target=claim) for _ in range(2)]
        for worker in workers:
            worker.start()
        barrier.wait()
        for worker in workers:
            worker.join()

        self.assertEqual(len(claimed_ids), 1)

    def test_enqueue_many_preserves_scope_order_and_reuses_matching_jobs(self):
        scope_ids = [scope["id"] for scope in scraper.UP3_SCOPES[:3]]

        jobs, created = scrape_queue.enqueue_many(
            scope_ids,
            self.statuses,
            self.page_limits,
            db_path=self.database,
        )
        repeated_jobs, repeated_created = scrape_queue.enqueue_many(
            scope_ids,
            self.statuses,
            self.page_limits,
            db_path=self.database,
        )

        self.assertEqual(created, 3)
        self.assertEqual(repeated_created, 0)
        self.assertEqual([job["scope_id"] for job in jobs], scope_ids)
        self.assertEqual(
            [job["id"] for job in repeated_jobs],
            [job["id"] for job in jobs],
        )
        self.assertEqual(scrape_queue.queue_status(self.database)["queued"], 3)

    def test_enqueue_many_does_not_partially_fill_a_nearly_full_queue(self):
        scope_ids = [scope["id"] for scope in scraper.UP3_SCOPES[:3]]
        self.enqueue(scraper.UP3_SCOPES[3]["id"])

        with patch.object(scrape_queue, "MAX_ACTIVE_JOBS", 3):
            with self.assertRaises(scrape_queue.QueueFullError):
                scrape_queue.enqueue_many(
                    scope_ids,
                    self.statuses,
                    self.page_limits,
                    db_path=self.database,
                )

        self.assertEqual(scrape_queue.queue_status(self.database)["queued"], 1)

    def test_enqueue_many_reorders_existing_queued_jobs_to_custom_order(self):
        first_scope, second_scope = [
            scope["id"] for scope in scraper.UP3_SCOPES[:2]
        ]
        scrape_queue.enqueue_many(
            [first_scope, second_scope],
            self.statuses,
            self.page_limits,
            db_path=self.database,
        )

        jobs, created = scrape_queue.enqueue_many(
            [second_scope, first_scope],
            self.statuses,
            self.page_limits,
            reorder_queued=True,
            db_path=self.database,
        )

        self.assertEqual(created, 0)
        self.assertEqual([job["scope_id"] for job in jobs], [second_scope, first_scope])
        first_claimed = scrape_queue.claim_next(self.database)
        self.assertEqual(first_claimed["scope_id"], second_scope)


if __name__ == "__main__":
    unittest.main()
