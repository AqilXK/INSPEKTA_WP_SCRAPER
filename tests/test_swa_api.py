import json
import tempfile
import unittest
from datetime import datetime
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from dotenv import dotenv_values
from openpyxl import load_workbook

import swa_store


_initialize = swa_store.initialize
def _skip_initialization(*args, **kwargs):
    return not args and not kwargs


swa_store.initialize = _skip_initialization
import app as backend
swa_store.initialize = _initialize

_create_record = swa_store.create_record
_get_record = swa_store.get_record
_list_records = swa_store.list_records
_update_record = swa_store.update_record
_get_evidence = swa_store.get_evidence
_preview_next_number = swa_store.preview_next_number
_list_company_phones = swa_store.list_company_phones
_create_company_phone = swa_store.create_company_phone
_update_company_phone = swa_store.update_company_phone
_delete_company_phone = swa_store.delete_company_phone


class SwaApiTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary_directory.name)
        self.database = self.root / "swa.sqlite3"
        self.evidence_directory = self.root / "evidence"
        swa_store.initialize(self.database)
        self.addCleanup(self.temporary_directory.cleanup)

        def get_record_for_test(*args):
            if len(args) > 1:
                return _get_record(*args)
            return _get_record(*args, db_path=self.database)

        self.patches = [
            patch.object(swa_store, "SWA_EVIDENCE_DIR", self.evidence_directory),
            patch.object(
                swa_store,
                "create_record",
                lambda *args, **kwargs: _create_record(
                    *args, db_path=self.database, **kwargs
                ),
            ),
            patch.object(
                swa_store,
                "get_record",
                get_record_for_test,
            ),
            patch.object(
                swa_store,
                "list_records",
                lambda: _list_records(db_path=self.database),
            ),
            patch.object(
                swa_store,
                "update_record",
                lambda *args, **kwargs: _update_record(
                    *args, db_path=self.database, **kwargs
                ),
            ),
            patch.object(
                swa_store,
                "get_evidence",
                lambda *args: _get_evidence(*args, db_path=self.database),
            ),
            patch.object(
                swa_store,
                "preview_next_number",
                lambda now, **kwargs: _preview_next_number(
                    now,
                    db_path=self.database,
                    **kwargs,
                ),
            ),
            patch.object(
                swa_store,
                "list_company_phones",
                lambda: _list_company_phones(db_path=self.database),
            ),
            patch.object(
                swa_store,
                "create_company_phone",
                lambda company, phone: _create_company_phone(
                    company, phone, db_path=self.database
                ),
            ),
            patch.object(
                swa_store,
                "update_company_phone",
                lambda entry_id, company, phone: _update_company_phone(
                    entry_id, company, phone, db_path=self.database
                ),
            ),
            patch.object(
                swa_store,
                "delete_company_phone",
                lambda entry_id: _delete_company_phone(entry_id, db_path=self.database),
            ),
        ]
        for item in self.patches:
            item.start()
            self.addCleanup(item.stop)

        self.original_records = list(backend.RECORDS)
        backend.RECORDS[:] = [{
            "No. Formulir": "WP-001",
            "Nama Perusahaan": "PT Contoh",
            "Lokasi Kerja": "Area Unit",
            "Jenis Pekerjaan": "Perbaikan",
            "Tipe Pekerjaan": "Electrical Work",
            "Subunit Pelaksana": "",
            "Unit Pelaksana": "UP3 Makassar",
            "Pengawas Pekerjaan": "Pengawas A",
            "Pengawas Pekerjaan No. WA": "628111111111",
            "Direksi Pekerjaan": "Direksi A",
            "Direksi Pekerjaan No. WA": "628133333333",
            "Pengawas K3": "Petugas K3 A",
            "Pengawas K3 No. WA": "628122222222",
            "Pengawas Pekerjaan Approve Status": "PENDING",
            "Supervisor K3L Approve Status": "PENDING",
            "Direksi Pekerjaan Approve Status": "PENDING",
            "Management Representatif Approve Status": "PENDING",
        }]
        self.addCleanup(self._restore_records)
        backend.app.config["TESTING"] = True
        backend.app.secret_key = "test-only-key"
        self.client = backend.app.test_client()

    def _restore_records(self):
        backend.RECORDS[:] = self.original_records

    def _create_swa(self, evidence=None, scope_id=None):
        data = {
            "permit_no": "WP-001",
            "reporter": "Pelapor",
            "reporter_role": "Pengawas Pekerjaan",
            "finding_type": "UNSAFE_CONDITION",
            "hazard_category": backend.SWA_HAZARD_CATEGORIES[0],
            "potential_risk": "Sengatan listrik",
            "initial_action": "STOP_WORK",
        }
        if scope_id:
            data["unit_scope_id"] = scope_id
        form_data = {"data": json.dumps(data)}
        if evidence is not None:
            form_data["evidence"] = (BytesIO(evidence), "bukti.jpg")
        response = self.client.post("/api/swa", data=form_data, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 201)
        return response.get_json()["record"]

    def _login_admin(self):
        with self.client.session_transaction() as session:
            session["admin"] = True

    def test_create_edit_audit_and_closing_is_removed(self):
        created = self._create_swa()
        current = datetime.now().astimezone()
        expected_no = (
            f"001/SWA/{swa_store.ROMAN_MONTHS[current.month - 1]}/"
            f"{current.year}/UP3MS"
        )
        self.assertEqual(created["swa_no"], expected_no)
        self.assertEqual(created["data"]["company"], "PT Contoh")
        self.assertEqual(created["data"]["reporter_role"], "Pengawas Pekerjaan")
        self.assertEqual(created["data"]["tipe_pekerjaan"], "Electrical Work")
        self.assertEqual(created["data"]["subunit"], "")
        self.assertEqual(created["data"]["unit"], "UP3 Makassar")
        self.assertEqual(created["data"]["direksi_pekerjaan"], "Direksi A")
        self.assertEqual(created["data"]["phone_direksi_pekerjaan"], "628133333333")
        self.assertEqual(
            self.client.post(f"/api/swa/{created['id']}/close").status_code,
            404,
        )

        updated_data = dict(created["data"])
        updated_data["potential_risk"] = "Cedera serius akibat sengatan listrik"
        response = self.client.put(
            f"/api/swa/{created['id']}",
            data={
                "data": json.dumps(updated_data),
                "editor": "Editor",
                "keep_evidence": "[]",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["record"]["history"][0]["actor"], "Editor")
        self.assertNotIn("verification_notes", response.get_json()["record"]["data"])

    def test_create_uses_selected_unit_for_duplicate_permit_and_number(self):
        north_id = backend.scraper.UP3_SCOPES[1]["id"]
        north_permit = dict(backend.RECORDS[0])
        north_permit[backend.scraper.SCOPE_FIELD] = north_id
        north_permit["Nama Perusahaan"] = "PT Contoh Utara"
        backend.RECORDS.append(north_permit)

        created = self._create_swa(scope_id=north_id)

        self.assertEqual(created["scope_id"], north_id)
        self.assertTrue(created["swa_no"].endswith("/UP3MU"))
        self.assertEqual(created["data"]["company"], "PT Contoh Utara")
        list_response = self.client.get("/api/swa").get_json()
        self.assertTrue(list_response["next_numbers"][north_id].endswith("/UP3MU"))

    def test_swa_can_be_saved_as_draft_then_activated(self):
        incomplete = {
            "permit_no": "WP-001",
            "reporter": "Pelapor",
            "reporter_role": "Direksi Pekerjaan",
            "finding_type": "",
            "hazard_category": "",
            "potential_risk": "",
            "initial_action": "",
        }
        response = self.client.post(
            "/api/swa",
            data={"data": json.dumps(incomplete), "intent": "draft"},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 201, response.get_json())
        draft = response.get_json()["record"]
        self.assertEqual(draft["status"], "DRAFT")

        self.assertEqual(
            self.client.post(f"/api/swa/{draft['id']}/close").status_code,
            404,
        )

        complete = dict(draft["data"])
        complete.update({
            "finding_type": "UNSAFE_CONDITION",
            "hazard_category": backend.SWA_HAZARD_CATEGORIES[0],
            "potential_risk": "Sengatan listrik",
            "initial_action": "STOP_WORK",
        })
        response = self.client.put(
            f"/api/swa/{draft['id']}",
            data={
                "data": json.dumps(complete),
                "editor": "Editor",
                "keep_evidence": "[]",
                "intent": "activate",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200, response.get_json())
        activated = response.get_json()["record"]
        self.assertEqual(activated["status"], "OPEN")
        self.assertEqual(activated["history"][0]["action"], "activated")

    def test_legacy_corrective_fields_are_ignored_when_updating(self):
        created = self._create_swa()
        data = dict(created["data"])
        data.update({
            "corrective_completed": True,
            "verification_notes": "Legacy verification",
        })
        response = self.client.put(
            f"/api/swa/{created['id']}",
            data={
                "data": json.dumps(data),
                "editor": "Editor",
                "keep_evidence": "[]",
                "intent": "save",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertNotIn("corrective_completed", response.get_json()["record"]["data"])
        self.assertNotIn("verification_notes", response.get_json()["record"]["data"])

    def test_swa_notifications_use_only_the_requested_recipients(self):
        created = self._create_swa()
        self.assertEqual(
            set(backend.SWA_RECIPIENTS),
            {"pimpinan_perusahaan", "direksi_pekerjaan", "pengawas_pekerjaan"},
        )
        self.assertEqual(
            self.client.post(
                f"/api/swa/{created['id']}/notify/direksi_pekerjaan"
            ).status_code,
            403,
        )

        self._login_admin()
        for removed_recipient in ("penanggung_jawab_k3", "pengawas_mitra"):
            self.assertEqual(
                self.client.post(
                    f"/api/swa/{created['id']}/notify/{removed_recipient}"
                ).status_code,
                404,
            )

        with (
            patch.object(backend, "WA_API_KEY", "configured"),
            patch.object(backend, "WA_TEMPLATE_NAME", "template"),
            patch.object(backend, "whatsapp_phone_number_id", return_value="sender"),
            patch.object(
                backend,
                "send_whatsapp_template",
                return_value=(True, None),
            ) as send_template,
            patch.object(backend, "log_wa_send"),
        ):
            response = self.client.post(
                f"/api/swa/{created['id']}/notify/direksi_pekerjaan"
            )

        self.assertEqual(response.status_code, 200, response.get_json())
        send_template.assert_called_once_with(
            "628133333333",
            "Direksi A",
            created["swa_no"],
            "Perbaikan",
            "",
            "sender",
        )

    def test_swa_list_previews_next_monthly_number(self):
        response = self.client.get("/api/swa")
        current = datetime.now().astimezone()
        prefix = (
            f"SWA/{swa_store.ROMAN_MONTHS[current.month - 1]}/"
            f"{current.year}/UP3MS"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["next_number"], f"001/{prefix}")

        self._create_swa()
        response = self.client.get("/api/swa")
        self.assertEqual(response.get_json()["next_number"], f"002/{prefix}")

    def test_management_representative_whatsapp_is_blocked_until_three_approvals(self):
        self._login_admin()
        response = self.client.post(
            "/api/whatsapp/send",
            json={
                "phone": "628133333333",
                "target": "Management Representative",
                "permit_no": "WP-001",
                "role": "Management Representatif",
            },
        )
        self.assertEqual(response.status_code, 409)

    def test_permit_report_excludes_approvals_except_work_supervisor_name(self):
        backend.RECORDS.append({
            "No. Formulir": "WP-002",
            "Nama Perusahaan": "PT Contoh Dua",
            "Tipe Pekerjaan": "Civil Work",
            "Kolom Tambahan": "=1+1",
        })

        response = self.client.post(
            "/api/reports/export-xlsx",
            json={"permit_numbers": ["WP-002"]},
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            response.mimetype,
        )
        workbook = load_workbook(BytesIO(response.data), read_only=False, data_only=False)
        sheet = workbook["Working Permits"]
        rows = list(sheet.iter_rows(values_only=True))
        self.assertIn("Kolom Tambahan", rows[0])
        self.assertIn("Pengawas Pekerjaan", rows[0])
        self.assertNotIn("Pengawas Pekerjaan Approve Status", rows[0])
        self.assertNotIn("Pengawas Pekerjaan No. WA", rows[0])
        self.assertNotIn("Persetujuan Eksternal", rows[0])
        self.assertFalse(any(field.endswith("Approve Status") for field in rows[0]))
        for role in (
            "Supervisor K3L",
            "Direksi Pekerjaan",
            "Management Representatif",
            "Pengawas K3",
        ):
            self.assertNotIn(role, rows[0])
        self.assertEqual(len(rows), 2)
        no_form_index = rows[0].index("No. Formulir")
        self.assertEqual(rows[1][no_form_index], "WP-002")
        formula_index = rows[0].index("Kolom Tambahan")
        self.assertEqual(sheet.cell(row=2, column=formula_index + 1).value, "=1+1")
        self.assertEqual(sheet.cell(row=2, column=formula_index + 1).data_type, "s")
        workbook.close()

    def test_permit_report_rejects_missing_or_stale_permits(self):
        self.assertEqual(
            self.client.post("/api/reports/export-xlsx", json={"permit_numbers": []}).status_code,
            400,
        )
        response = self.client.post(
            "/api/reports/export-xlsx",
            json={"permit_numbers": ["WP-NOT-FOUND"]},
        )
        self.assertEqual(response.status_code, 409)

    def test_swa_photo_is_saved_and_served_by_evidence_id(self):
        created = self._create_swa(b"\xff\xd8\xff" + b"test-image-bytes")
        evidence = created["evidence"][0]
        self.assertEqual(evidence["phase"], "opening")
        response = self.client.get(evidence["url"])

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "image/jpeg")
        self.assertTrue(response.data.startswith(b"\xff\xd8\xff"))
        response.close()

    def test_swa_opening_and_closing_photos_are_separate(self):
        data = {
            "permit_no": "WP-001",
            "reporter": "Pelapor",
            "reporter_role": "Supervisor K3L",
            "finding_type": "UNSAFE_CONDITION",
            "hazard_category": backend.SWA_HAZARD_CATEGORIES[0],
            "potential_risk": "Sengatan listrik",
            "initial_action": "STOP_WORK",
        }
        response = self.client.post(
            "/api/swa",
            data={
                "data": json.dumps(data),
                "evidence_opening": (BytesIO(b"\xff\xd8\xffopening"), "opening.jpg"),
                "evidence_closing": (BytesIO(b"\xff\xd8\xffclosing"), "closing.jpg"),
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 201, response.get_json())
        evidence = response.get_json()["record"]["evidence"]
        self.assertEqual(
            [(item["name"], item["phase"]) for item in evidence],
            [("opening.jpg", "opening"), ("closing.jpg", "closing")],
        )

    def test_company_leader_directory_is_admin_managed_with_permit_scoped_lookup(self):
        self.assertEqual(self.client.get("/api/swa/company-phones").status_code, 403)
        self.assertEqual(
            self.client.get(
                "/api/swa/company-phones/lookup?permit_no=WP-001"
            ).get_json()["phone"],
            "",
        )
        self.assertEqual(
            self.client.post(
                "/api/swa/company-phones",
                json={"company": "PT Contoh", "phone": "6281234567890"},
            ).status_code,
            403,
        )
        self._login_admin()
        created = self.client.post(
            "/api/swa/company-phones",
            json={"company": "PT Contoh", "phone": "+62 812-3456-7890"},
        )
        self.assertEqual(created.status_code, 201, created.get_json())
        contact = created.get_json()["phone"]
        self.assertEqual(contact["phone"], "6281234567890")
        self.assertEqual(
            self.client.get("/api/swa/company-phones").get_json()["phones"],
            [contact],
        )
        self.assertEqual(
            self.client.get(
                "/api/swa/company-phones/lookup?permit_no=WP-001"
            ).get_json()["phone"],
            "6281234567890",
        )
        self.assertEqual(
            self.client.post(
                "/api/swa/company-phones",
                json={"company": "pt contoh", "phone": "6281234567891"},
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.put(
                f"/api/swa/company-phones/{contact['id']}",
                json={"company": "PT Contoh", "phone": "628111111111"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.delete(f"/api/swa/company-phones/{contact['id']}").status_code,
            200,
        )

    def test_company_phone_lookup_matches_normalized_vendor_names(self):
        self._login_admin()
        created = self.client.post(
            "/api/swa/company-phones",
            json={"company": "PT PLN PERSERO UP 3 Makassar", "phone": "6281234567890"},
        )
        self.assertEqual(created.status_code, 201, created.get_json())
        backend.RECORDS[0]["Nama Perusahaan"] = "PLN UP3 MAKASSAR"
        response = self.client.get("/api/swa/company-phones/lookup?permit_no=WP-001")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["company"], "UP3 MAKASSAR")
        self.assertEqual(response.get_json()["phone"], "6281234567890")

    def test_swa_video_evidence_is_rejected(self):
        response = self.client.post(
            "/api/swa",
            data={
                "data": json.dumps({
                    "permit_no": "WP-001",
                    "reporter": "Pelapor",
                    "reporter_role": "Pengawas Pekerjaan",
                    "finding_type": "UNSAFE_CONDITION",
                    "hazard_category": backend.SWA_HAZARD_CATEGORIES[0],
                    "potential_risk": "Sengatan listrik",
                    "initial_action": "STOP_WORK",
                }),
                "evidence": (BytesIO(b"\x00\x00\x00\x18ftypisom"), "video.mp4"),
            },
            content_type="multipart/form-data",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("foto", response.get_json()["error"].lower())

    def test_hsse_credentials_are_admin_only_and_password_is_never_returned(self):
        self.assertEqual(self.client.get("/api/hsse-credentials").status_code, 403)
        self._login_admin()
        response = self.client.get("/api/hsse-credentials")
        self.assertEqual(response.status_code, 200)
        self.assertIn("username", response.get_json())
        self.assertIn("password_configured", response.get_json())
        self.assertNotIn("password", response.get_json())

    def test_hsse_credentials_update_preserves_other_environment_settings(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            (root / ".env").write_text("LISTING_URL=https://example.invalid\n", encoding="utf-8")
            with (
                patch.object(backend.scraper, "ROOT", root),
                patch.object(backend.scraper, "USERNAME", "old-user"),
                patch.object(backend.scraper, "PASSWORD", "old-password"),
                patch.dict("os.environ", {"HSSE_USERNAME": "old-user", "HSSE_PASSWORD": "old-password"}),
            ):
                backend._persist_hsse_credentials("new-user", "new-password")
                values = dotenv_values(root / ".env")

                self.assertEqual(values["LISTING_URL"], "https://example.invalid")
                self.assertEqual(values["HSSE_USERNAME"], "new-user")
                self.assertEqual(values["HSSE_PASSWORD"], "new-password")
                self.assertEqual(backend.scraper.USERNAME, "new-user")
                self.assertEqual(backend.scraper.PASSWORD, "new-password")


if __name__ == "__main__":
    unittest.main()
