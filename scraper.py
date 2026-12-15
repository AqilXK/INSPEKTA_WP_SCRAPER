from __future__ import annotations

import asyncio
import json
import os
import re
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urljoin, urlparse, urlunparse

from dotenv import load_dotenv
from openpyxl import Workbook
from openpyxl.utils import get_column_letter
from playwright.async_api import (
    BrowserContext,
    Page,
    TimeoutError as PlaywrightTimeoutError,
    async_playwright,
)


ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")

LISTING_URL = os.environ.get("LISTING_URL", "").strip()
USERNAME = os.environ.get("HSSE_USERNAME", "").strip()
PASSWORD = os.environ.get("HSSE_PASSWORD", "")
OUTPUT_FILE = ROOT / os.environ.get("OUTPUT_FILE", "working_permits.xlsx")
MAX_PAGES = int(os.environ.get("MAX_PAGES", "1"))
STATUS_IDS = {
    "PENDING": "1",
    "APPROVED": "2",
    "IN_PROGRESS": "3",
    "DONE": "4",
}
UP3_SCOPES = (
    {"id": "D5tAvbmiXpOxQ_pDhDzcP", "label": "UP3 Makassar Selatan", "swa_code": "MS"},
    {"id": "zgK0OlU-fMlyIiyrWRrGy", "label": "UP3 Makassar Utara", "swa_code": "MU"},
    {"id": "1RVEPPRJAkUbkH-H3MgGw", "label": "UP3 Baubau", "swa_code": "BB"},
    {"id": "G6hWLyD27NO_GilHnxgDS", "label": "UP3 Bulukumba", "swa_code": "BL"},
    {"id": "BK3xffmaJhqigbvPzFACM", "label": "UP3 Kendari", "swa_code": "K"},
    {"id": "XCFPgtqmyy56etRS-mKzm", "label": "UP3 Mamuju", "swa_code": "MJ"},
    {"id": "harcK9C-3ip74iLduq8D8", "label": "UP3 Palopo", "swa_code": "PL"},
    {"id": "yvpIh0dX8Ve3Ra47FGE0c", "label": "UP3 Parepare", "swa_code": "PR"},
    {"id": "srJovkxuuUYdnfTR7Gcag", "label": "UP3 Pinrang", "swa_code": "PI"},
    {"id": "OAXz_pBHgMgx4-WuddzeE", "label": "UP3 Watampone", "swa_code": "WT"},
    {
        "id": "aSIv71jMML_H6TByklC_A",
        "label": "UP2D Makassar",
        "swa_prefix": "UP2D",
        "swa_code": "MM",
    },
    {
        "id": "Z2j6nsxcuG8kFvr0MX9eZ",
        "label": "UP2K Provinsi Sulawesi Barat",
        "swa_prefix": "UP2K",
        "swa_code": "SB",
    },
    {
        "id": "5Bnn2ghyPrVilxTdOpQ2K",
        "label": "UP2K Provinsi Sulawesi Selatan",
        "swa_prefix": "UP2K",
        "swa_code": "SS",
    },
    {
        "id": "oj5zTW_kI9GmpuWRgbVja",
        "label": "UP2K Provinsi Sulawesi Tenggara",
        "swa_prefix": "UP2K",
        "swa_code": "ST",
    },
)
DEFAULT_SCOPE_ID = UP3_SCOPES[0]["id"]
SCOPE_FIELD = "_up3_scope_id"
HEADLESS = os.environ.get("HEADLESS", "true").strip().lower() not in {"0", "false", "no"}
PLAYWRIGHT_TIMEOUT_MS = int(os.environ.get("PLAYWRIGHT_TIMEOUT_MS", "45000"))
PAGE_WAIT_SECONDS = int(os.environ.get("PAGE_WAIT_SECONDS", "10"))
PAGE_CONCURRENCY_LIMIT = 3

FIELDS = [
    "No. Formulir",
    "No. SPK/SPJ",
    "Nama Perusahaan",
    "Nama Pekerjaan",
    "WP_STATUS",
    "Status",
    "Regional",
    "Unit Induk",
    "Unit Pelaksana",
    "Subunit Pelaksana",
    "Department",
    "Jenis Pekerjaan",
    "Langkah Kerja",
    "Tipe Pekerjaan",
    "Deskripsi Pekerjaan",
    "Lokasi Kerja",
    "Tanggal Mulai Kerja",
    "Tanggal Selesai Kerja",
    "Dibuat Oleh",
    "Tanggal Dibuat",
    "Pengawas Pekerjaan",
    "Pengawas Pekerjaan Approve Status",
    "Pengawas Pekerjaan No. WA",
    "Supervisor K3L",
    "Supervisor K3L Approve Status",
    "Supervisor K3L No. WA",
    "Direksi Pekerjaan",
    "Direksi Pekerjaan Approve Status",
    "Direksi Pekerjaan No. WA",
    "Management Representatif",
    "Management Representatif Approve Status",
    "Management Representatif No. WA",
    "Pengawas K3",
    "Pengawas K3 No. WA",
    "Persetujuan Eksternal",
]
ROLE_FIELDS = {
    "Pengawas Pekerjaan",
    "Supervisor K3L",
    "Direksi Pekerjaan",
    "Management Representatif",
    "Pengawas K3",
}
ROLE_STATUS_FIELDS = {
    "Pengawas Pekerjaan": "Pengawas Pekerjaan Approve Status",
    "Supervisor K3L": "Supervisor K3L Approve Status",
    "Direksi Pekerjaan": "Direksi Pekerjaan Approve Status",
    "Management Representatif": "Management Representatif Approve Status",
}
ROLE_PHONE_FIELDS = {
    "Pengawas Pekerjaan": "Pengawas Pekerjaan No. WA",
    "Supervisor K3L": "Supervisor K3L No. WA",
    "Direksi Pekerjaan": "Direksi Pekerjaan No. WA",
    "Management Representatif": "Management Representatif No. WA",
    "Pengawas K3": "Pengawas K3 No. WA",
}
PHONE_FILE = ROOT / "PhoneNumber.md"
DASHBOARD_FILE = ROOT / os.environ.get("DASHBOARD_FILE", "dashboard.html")
CREDENTIALS_FILE = ROOT / "credentials.json"
SPREADSHEET_ID = os.environ.get("SPREADSHEET_ID", "").strip()


@dataclass(frozen=True)
class PermitLink:
    title: str
    url: str
    status: str = ""


def require_configuration() -> None:
    missing = [
        name
        for name, value in {
            "LISTING_URL": LISTING_URL,
            "HSSE_USERNAME": USERNAME,
            "HSSE_PASSWORD": PASSWORD,
        }.items()
        if not value
    ]
    if missing:
        raise RuntimeError(f"Missing configuration in .env: {', '.join(missing)}")


LOG_SINK = print  # replaced by the Flask app to capture scraper logs
LOG_CONTEXT: ContextVar[str] = ContextVar("scraper_log_context", default="")


def log(message: str) -> None:
    context = LOG_CONTEXT.get()
    LOG_SINK(f"[{context}] {message}" if context else message)


def clean_text(value: str) -> str:
    return " ".join(value.split())


def first_line(value: str) -> str:
    lines = [clean_text(line) for line in value.splitlines() if clean_text(line)]
    return lines[0] if lines else ""


def normalize_status(value: str) -> str:
    status = clean_text(value).lower()
    if status == "approved":
        return "APPROVED"
    if status == "waiting approval":
        return "PENDING"
    if status == "in progress":
        return "IN_PROGRESS"
    if status == "done":
        return "DONE"
    return clean_text(value)


DATE_FORMATS = (
    "%Y-%m-%d %H:%M",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d",
    "%d/%m/%Y %H:%M",
    "%d/%m/%Y",
    "%d-%m-%Y %H:%M",
    "%d-%m-%Y",
    "%d %b %Y %H:%M",
    "%d %b %Y",
    "%d %B %Y",
)


def parse_work_date(value: str) -> datetime | None:
    """Parse the date part of a Tgl/Jam field; returns None when unparseable."""
    text = clean_text(value)
    if not text:
        return None
    # Take the first two tokens (date and optional time) to tolerate trailing text.
    tokens = text.split()
    candidate = " ".join(tokens[:2])
    for fmt in DATE_FORMATS:
        for text_value in (candidate, tokens[0]):
            try:
                return datetime.strptime(text_value, fmt)
            except ValueError:
                continue
    return None


def apply_expiry_status(record: dict[str, str]) -> None:
    """Derive the separate 'Status' column from WP_STATUS and end date.

    WP_STATUS is untouched (it only reflects what the website says).
    A permit whose WP_STATUS is DONE becomes DONE two weeks after its end date.
    Other values are EXPIRED / EXPIRING_TODAY / EXPIRING_SOON / Active.
    A manually set DONE status is preserved by the caller.
    """
    end_date = parse_work_date(record.get("Tanggal Selesai Kerja", ""))
    if end_date is None:
        record.setdefault("Status", "Active")
        return
    today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    end_date = end_date.replace(hour=0, minute=0, second=0, microsecond=0)
    if (
        normalize_status(record.get("WP_STATUS", "")) == "DONE"
        and end_date <= today - timedelta(weeks=2)
    ):
        record["Status"] = "DONE"
        return
    if end_date < today:
        record["Status"] = "EXPIRED"
    elif end_date == today:
        record["Status"] = "EXPIRING_TODAY"
    elif (end_date - today).days <= 3:
        record["Status"] = "EXPIRING_SOON"
    else:
        record["Status"] = "Active"


KNOWN_VENDOR_FILE = ROOT / "vendors.json"
_VENDOR_PREFIX = re.compile(r"^\s*pt\b", re.IGNORECASE)


def load_known_vendors() -> list[str]:
    """Optional extra vendor names (JSON list) used by vendor_from_creator."""
    try:
        data = json.loads(KNOWN_VENDOR_FILE.read_text(encoding="utf-8"))
        return [clean_text(item) for item in data if clean_text(item)]
    except (OSError, ValueError, TypeError):
        return []


def vendor_from_creator(text: str) -> str:
    """Best-effort vendor name from the 'Dibuat Oleh' field.

    Vendor entries usually start with 'Pt' or carry unit markers (digits,
    '-', '/'); plain person names are bucketed as 'Lainnya'.
    """
    value = clean_text(text)
    if not value:
        return ""
    if _VENDOR_PREFIX.match(value):
        return value
    if re.search(r"[\d\-/]", value):
        return value
    for vendor in load_known_vendors():
        if vendor.lower() in value.lower():
            return vendor
    return "Lainnya"


# Maps the site's detail-page row labels (lowercased) to record fields
# that are simple single-cell text values.
DETAIL_TEXT_FIELDS = {
    "nomor formulir": "No. Formulir",
    "no. spk/spj": "No. SPK/SPJ",
    "nama perusahaan": "Nama Perusahaan",
    "nama pekerjaan": "Nama Pekerjaan",
    "regional": "Regional",
    "unit induk": "Unit Induk",
    "unit pelaksana": "Unit Pelaksana",
    "subunit pelaksana": "Subunit Pelaksana",
    "department": "Department",
    "jenis pekerjaan": "Jenis Pekerjaan",
    "langkah kerja": "Langkah Kerja",
    "deskripsi pekerjaan": "Deskripsi Pekerjaan",
    "lokasi kerja": "Lokasi Kerja",
    "tgl/jam mulai": "Tanggal Mulai Kerja",
    "tgl/jam selesai": "Tanggal Selesai Kerja",
    "dibuat oleh": "Dibuat Oleh",
    "tanggal dibuat": "Tanggal Dibuat",
}


def status_from_cells(cell_texts: list[str]) -> str:
    for cell_text in cell_texts:
        normalized = normalize_status(cell_text)
        if normalized in {"APPROVED", "PENDING", "IN_PROGRESS", "DONE"}:
            return normalized
    return ""


def page_url(base_url: str, page_number: int) -> str:
    parsed = urlparse(base_url)
    query = parse_qs(parsed.query, keep_blank_values=True)
    query["page"] = [str(page_number)]
    return urlunparse(parsed._replace(query=urlencode(query, doseq=True)))


def unit_listing_url(base_url: str, scope_id: str) -> str:
    if scope_id not in {scope["id"] for scope in UP3_SCOPES}:
        raise ValueError(f"Unsupported Unit Pelaksana scope: {scope_id}")
    parsed = urlparse(base_url)
    query = parse_qs(parsed.query, keep_blank_values=True)
    query["up_id"] = [scope_id]
    query.pop("page", None)
    return urlunparse(parsed._replace(query=urlencode(query, doseq=True)))


def status_listing_url(
    base_url: str,
    status: str,
    scope_id: str | None = None,
) -> str:
    if status not in STATUS_IDS:
        raise ValueError(f"Unsupported working-permit status: {status}")
    if scope_id is not None:
        base_url = unit_listing_url(base_url, scope_id)
    parsed = urlparse(base_url)
    query = parse_qs(parsed.query, keep_blank_values=True)
    query["status_id"] = [STATUS_IDS[status]]
    return urlunparse(parsed._replace(query=urlencode(query, doseq=True)))


def normalized_scope_label(value: str) -> str:
    tokens = re.findall(r"[A-Z0-9]+", value.upper())
    if tokens and re.fullmatch(r"UP\d+[A-Z]?", tokens[0]):
        tokens.pop(0)
    return " ".join("MAKASSAR" if token == "MAKASAR" else token for token in tokens)


def validate_record_scope(record: dict[str, str], scope_id: str) -> None:
    scope = next((item for item in UP3_SCOPES if item["id"] == scope_id), None)
    if scope is None:
        raise ValueError(f"Unsupported Unit Pelaksana scope: {scope_id}")
    actual = record.get("Unit Pelaksana", "").strip()
    if actual and normalized_scope_label(actual) != normalized_scope_label(scope["label"]):
        raise RuntimeError(
            f"Selected scope is {scope['label']}, but the permit detail reports "
            f"{actual!r}; refusing to save it under the wrong UP3."
        )
    record[SCOPE_FIELD] = scope_id


def is_permit_detail_url(href: str) -> bool:
    path = urlparse(href).path.rstrip("/")
    return bool(re.search(r"/working_permits/[^/]+$", path))


def load_phone_directory() -> list[dict[str, str]]:
    """Load the tab-separated phone directory from PhoneNumber.md."""
    directory: list[dict[str, str]] = []
    if not PHONE_FILE.exists():
        log(f"Warning: {PHONE_FILE.name} not found; phone numbers will be blank.")
        return directory
    for line in PHONE_FILE.read_text(encoding="utf-8-sig").splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        name, role, phone = clean_text(parts[0]), clean_text(parts[1]), clean_text(parts[2])
        if not name:
            continue
        directory.append({"name": name, "role": role, "phone": phone})
    return directory


def name_key(value: str) -> str:
    """Normalize a person name for tolerant matching."""
    lowered = value.lower()
    lowered = re.sub(r"^(bpk\.?|ibu\.?|pak|bu)\s+", "", lowered)
    lowered = re.sub(r"\(.*?\)", "", lowered)  # drop parenthetical unit notes
    return re.sub(r"[^a-z0-9]+", "", lowered)


def find_phone(
    directory: list[dict[str, str]], person: str
) -> str:
    """Find a WhatsApp number using exact, prefix, or token-overlap matching."""
    if not person:
        return ""
    target = name_key(person)
    if not target:
        return ""
    # Exact normalized match first.
    for entry in directory:
        if name_key(entry["name"]) == target:
            return entry["phone"]
    # Prefix match: 'Resjan Manaya S' matches 'Resjan Manaya Sambara'.
    for entry in directory:
        candidate = name_key(entry["name"])
        if candidate.startswith(target) or target.startswith(candidate):
            if min(len(target), len(candidate)) >= 6:
                return entry["phone"]
    # Token overlap: at least two shared name tokens.
    target_tokens = set(re.findall(r"[a-z0-9]+", person.lower()))
    for entry in directory:
        entry_tokens = set(re.findall(r"[a-z0-9]+", entry["name"].lower()))
        if len(target_tokens & entry_tokens) >= 2:
            return entry["phone"]
    return ""


def enrich_with_phones(
    records: list[dict[str, str]], directory: list[dict[str, str]]
) -> None:
    for record in records:
        for role, phone_field in ROLE_PHONE_FIELDS.items():
            record[phone_field] = find_phone(directory, record.get(role, ""))


async def safe_goto(page: Page, url: str, *, wait_until: str = "domcontentloaded") -> None:
    log(f"Playwright: navigating to {url} (wait_until={wait_until}, timeout={PLAYWRIGHT_TIMEOUT_MS}ms)")
    try:
        response = await page.goto(url, wait_until=wait_until, timeout=PLAYWRIGHT_TIMEOUT_MS)
    except PlaywrightTimeoutError:
        # One retry: the HSSE site is sometimes slow to serve an immediate
        # repeat request, but answers promptly on the second attempt.
        log(f"Playwright: navigation timed out at {page.url or url}; retrying once")
        try:
            response = await page.goto(url, wait_until=wait_until, timeout=PLAYWRIGHT_TIMEOUT_MS)
        except PlaywrightTimeoutError:
            log(f"Playwright: navigation timed out again at {page.url or url}")
            raise
    log(f"Playwright: navigation complete status={response.status if response else 'unknown'} url={page.url}")


async def login_if_needed(page: Page, listing_url: str = LISTING_URL) -> None:
    page.set_default_timeout(PLAYWRIGHT_TIMEOUT_MS)
    page.set_default_navigation_timeout(PLAYWRIGHT_TIMEOUT_MS)
    log("Playwright: opening listing page to check authentication")
    await safe_goto(page, listing_url)
    password_input = page.locator('input[type="password"]').first
    password_count = await password_input.count()
    log(f"Playwright: login check found {password_count} password field(s) at {page.url}")
    if password_count == 0:
        log("Playwright: existing session is authenticated")
        return

    log("Playwright: filling login form")
    username_input = page.locator(
        'input[name="username"], input[name="email"], input[type="text"]'
    ).first
    await username_input.fill(USERNAME)
    await password_input.fill(PASSWORD)
    log("Playwright: submitting login form")
    await page.locator('button[type="submit"], input[type="submit"]').first.click()
    log("Playwright: waiting for login form to disappear")
    try:
        await page.wait_for_function(
            "() => !document.querySelector('input[type=\\\"password\\\"]')",
            timeout=PLAYWRIGHT_TIMEOUT_MS,
        )
    except PlaywrightTimeoutError as exc:
        log(f"Playwright: login form still visible after {PLAYWRIGHT_TIMEOUT_MS}ms at {page.url}")
        raise RuntimeError("Login did not succeed; the login form is still visible.") from exc
    log(f"Playwright: login accepted, waiting for permit table at {page.url}")
    await page.locator('table:has(a[href*="/working_permits/"])').first.wait_for(
        state="attached",
        timeout=PLAYWRIGHT_TIMEOUT_MS,
    )
    log(f"Playwright: permit table ready at {page.url}")


async def collect_permit_links(page: Page, fallback_status: str = "") -> list[PermitLink]:
    log(f"Playwright: locating permit table at {page.url}")
    links: list[PermitLink] = []
    seen: set[str] = set()
    permit_tables = page.locator(
        'table:has(a[href*="/working_permits/"])'
    )
    if await permit_tables.count() == 0:
        log("Playwright: permit table was not found")
        raise RuntimeError(
            "Could not find the working-permits table "
            f"for {fallback_status or 'unknown status'} at {page.url}."
        )

    table = permit_tables.first
    anchors = await table.locator('a[href*="/working_permits/"]').all()
    log(f"Playwright: found {len(anchors)} permit link(s) on {page.url}")
    for anchor in anchors:
        href = await anchor.get_attribute("href")
        if not href:
            continue
        absolute_url = urljoin(page.url, href)
        if not is_permit_detail_url(absolute_url) or absolute_url in seen:
            continue
        title = clean_text(await anchor.inner_text())
        if not title:
            continue
        row = anchor.locator("xpath=ancestor::tr[1]")
        status = status_from_cells(await row.locator("td").all_inner_texts()) or fallback_status
        seen.add(absolute_url)
        links.append(PermitLink(title=title, url=absolute_url, status=status))
    return links


async def extract_detail(page: Page, permit: PermitLink) -> dict[str, str]:
    log(f"Playwright: opening permit detail {permit.url}")
    # Detail pages can stream slowly and never fire domcontentloaded;
    # "commit" returns once the response starts, and the Nomor Formulir
    # wait below handles actual content readiness.
    await safe_goto(page, permit.url, wait_until="commit")
    log(f"Playwright: waiting for detail body at {page.url}")
    await page.locator("body").wait_for(timeout=PLAYWRIGHT_TIMEOUT_MS)
    log(f"Playwright: detail body ready at {page.url}")

    values = {field: "" for field in FIELDS}
    values["Nama Pekerjaan"] = permit.title
    values["WP_STATUS"] = permit.status
    external_approvals: list[dict[str, str]] = []

    detail_rows = page.locator("tr")
    no_form_row = detail_rows.filter(has_text="Nomor Formulir").first
    log(f"Playwright: waiting for Nomor Formulir row at {page.url}")
    try:
        await no_form_row.wait_for(state="attached", timeout=PAGE_WAIT_SECONDS * 1000)
    except PlaywrightTimeoutError:
        log(f"Warning: Nomor Formulir was not found for {permit.url}")
    else:
        log(f"Playwright: Nomor Formulir row ready at {page.url}")

    for row in await detail_rows.all():
        cells = row.locator("td")
        if await cells.count() < 2:
            continue
        label = clean_text(await cells.nth(0).inner_text())
        if "external" in label.casefold() and await cells.count() >= 3:
            approver_cell = cells.nth(1)
            status_cell = cells.nth(2)
            external_label_end = label.casefold().find("external") + len("external")
            role = label[:external_label_end].strip()
            unit_values = await cells.nth(0).locator(".text-primary.small").all_inner_texts()
            unit = clean_text(unit_values[0]) if unit_values else ""
            approver_values = await approver_cell.locator("div").all_inner_texts()
            approver_name = clean_text(approver_values[0]) if approver_values else first_line(await approver_cell.inner_text())
            approver_title = clean_text(approver_values[1]) if len(approver_values) > 1 else ""
            status_badge = status_cell.locator(".badge").first
            approval_status = (
                normalize_status(await status_badge.inner_text())
                if await status_badge.count() > 0 else ""
            )
            status_text = await status_cell.inner_text()
            approved_at = next(
                (
                    clean_text(line) for line in status_text.splitlines()
                    if re.match(r"\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}:\d{2})?$", clean_text(line))
                ),
                "",
            )
            external_approvals.append({
                "role": role,
                "unit": unit,
                "name": approver_name,
                "title": approver_title,
                "status": approval_status,
                "approved_at": approved_at,
            })
            continue

        field = DETAIL_TEXT_FIELDS.get(label.lower())
        if field:
            values[field] = clean_text(await cells.nth(1).inner_text())
        elif label.lower() == "tipe pekerjaan":
            # The site renders this cell as a <ul> of work-type <li> items.
            items = await cells.nth(1).locator("li").all_inner_texts()
            values["Tipe Pekerjaan"] = "; ".join(clean_text(i) for i in items if clean_text(i))
        if label in ROLE_FIELDS:
            values[label] = first_line(await cells.nth(1).inner_text())
        if label in ROLE_STATUS_FIELDS:
            status_cell = cells.nth(2)
            if await cells.count() >= 3:
                status_badge = status_cell.locator(".badge").first
                status_value = (
                    await status_badge.inner_text()
                    if await status_badge.count() > 0
                    else ""
                )
                values[ROLE_STATUS_FIELDS[label]] = normalize_status(status_value)

    if external_approvals:
        values["Persetujuan Eksternal"] = json.dumps(external_approvals, ensure_ascii=False)

    apply_expiry_status(values)
    return values


async def next_page_url(page: Page) -> str | None:
    next_link = page.locator('a[rel="next"], a[aria-label*="Berikutnya"]').last
    if await next_link.count() == 0:
        return None
    href = await next_link.get_attribute("href")
    return urljoin(page.url, href) if href else None


async def scrape(
    context: BrowserContext,
    selected_statuses: list[str] | None = None,
    page_limits: dict[str, int] | None = None,
    scope_id: str = DEFAULT_SCOPE_ID,
) -> list[dict[str, str]]:
    scoped_listing_url = unit_listing_url(LISTING_URL, scope_id)
    statuses = list(STATUS_IDS) if selected_statuses is None else selected_statuses
    if not statuses:
        raise ValueError("Select at least one working-permit status to scrape.")
    invalid_statuses = set(statuses) - STATUS_IDS.keys()
    if invalid_statuses:
        raise ValueError(f"Unsupported working-permit status: {', '.join(sorted(invalid_statuses))}")
    limits = dict(page_limits) if page_limits is not None else {
        "IN_PROGRESS": MAX_PAGES,
        "DONE": MAX_PAGES,
    }
    for status in ("IN_PROGRESS", "DONE"):
        limit = limits.get(status, MAX_PAGES)
        if isinstance(limit, bool) or not isinstance(limit, int) or not 0 <= limit <= 1000:
            raise ValueError(f"The {status} page limit must be between 0 and 1000.")
        limits[status] = limit

    login_page = await context.new_page()
    try:
        await login_if_needed(login_page, scoped_listing_url)
    finally:
        await login_page.close()

    page_slots = asyncio.Semaphore(PAGE_CONCURRENCY_LIMIT)
    page_queue: asyncio.Queue[tuple[int, str, int, list[PermitLink]] | None] = asyncio.Queue(
        maxsize=PAGE_CONCURRENCY_LIMIT * max(1, len(statuses))
    )
    visited_urls: set[str] = set()
    visited_urls_lock = asyncio.Lock()
    processed_pages: dict[tuple[int, int], list[dict[str, str]]] = {}
    page_errors: list[Exception] = []
    scope_label = next(scope["label"] for scope in UP3_SCOPES if scope["id"] == scope_id)

    async def enqueue_status_pages(status_index: int, status: str) -> None:
        page_limit = 0 if status in {"PENDING", "APPROVED"} else limits[status]
        log(
            f"Scraping {status}: "
            f"{'all pages' if page_limit == 0 else f'up to {page_limit} page(s)'}"
        )
        status_url = status_listing_url(scoped_listing_url, status)
        page_number = 1
        while True:
            listing_url = page_url(status_url, page_number)
            log_context_token = LOG_CONTEXT.set(
                f"unit={scope_label} status={status} "
                f"listing_page={page_number} requested_url={listing_url}"
            )
            try:
                async with page_slots:
                    page = await context.new_page()
                    try:
                        try:
                            await safe_goto(page, listing_url)
                            permits = await collect_permit_links(page, status)
                        except PlaywrightTimeoutError as exc:
                            raise RuntimeError(
                                f"Scraper timed out while loading {status} page "
                                f"{page_number}: {listing_url}"
                            ) from exc
                        if not permits:
                            break
                        has_next_page = False
                        if page_limit == 0 or page_number < page_limit:
                            try:
                                has_next_page = await next_page_url(page) is not None
                            except PlaywrightTimeoutError as exc:
                                raise RuntimeError(
                                    f"Scraper timed out while checking {status} page "
                                    f"{page_number + 1}: {listing_url}"
                                ) from exc
                    finally:
                        await page.close()
                await page_queue.put((status_index, status, page_number, permits))
            finally:
                LOG_CONTEXT.reset(log_context_token)
            if not has_next_page:
                break
            page_number += 1

    async def scrape_listing_page(
        status: str,
        page_number: int,
        permits: list[PermitLink],
    ) -> list[dict[str, str]]:
        page_records: list[dict[str, str]] = []
        async with page_slots:
            page = await context.new_page()
            try:
                for index, permit in enumerate(permits, start=1):
                    async with visited_urls_lock:
                        if permit.url in visited_urls:
                            continue
                        visited_urls.add(permit.url)
                    permit_context_token = LOG_CONTEXT.set(
                        f"unit={scope_label} status={status} "
                        f"listing_page={page_number} permit={index}/{len(permits)} "
                        f"detail_url={permit.url}"
                    )
                    try:
                        log(f"Processing permit {index}/{len(permits)} - {permit.title}")
                        try:
                            record = await extract_detail(page, permit)
                            validate_record_scope(record, scope_id)
                            page_records.append(record)
                        except PlaywrightTimeoutError as exc:
                            raise RuntimeError(
                                f"Scraper timed out while loading permit details: {permit.url}"
                            ) from exc
                    finally:
                        LOG_CONTEXT.reset(permit_context_token)
            finally:
                await page.close()
        return page_records

    async def process_pages() -> None:
        while True:
            job = await page_queue.get()
            if job is None:
                return
            status_index, status, page_number, permits = job
            page_context_token = LOG_CONTEXT.set(
                f"unit={scope_label} status={status} listing_page={page_number}"
            )
            try:
                try:
                    processed_pages[(status_index, page_number)] = await scrape_listing_page(
                        status,
                        page_number,
                        permits,
                    )
                except Exception as exc:
                    page_errors.append(exc)
            finally:
                LOG_CONTEXT.reset(page_context_token)

    log(
        f"Starting {len(statuses)} status scrape(s); "
        f"at most {PAGE_CONCURRENCY_LIMIT} browser pages will run concurrently."
    )
    workers = [
        asyncio.create_task(process_pages())
        for _ in range(PAGE_CONCURRENCY_LIMIT)
    ]
    status_results = await asyncio.gather(
        *(enqueue_status_pages(index, status) for index, status in enumerate(statuses)),
        return_exceptions=True,
    )
    for _ in workers:
        await page_queue.put(None)
    await asyncio.gather(*workers)
    for result in status_results:
        if isinstance(result, BaseException):
            raise result
    if page_errors:
        raise page_errors[0]
    log(f"Processed {len(processed_pages)} listing page(s) with the shared concurrency limit.")
    return [
        record
        for page_key in sorted(processed_pages)
        for record in processed_pages[page_key]
    ]


def is_unapproved(record: dict[str, str]) -> bool:
    """A permit is unapproved only when its overall status is PENDING."""
    return normalize_status(record.get("WP_STATUS", "")) == "PENDING"


def write_excel(records: list[dict[str, str]]) -> None:
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Working Permits"
    worksheet.append([*FIELDS, SCOPE_FIELD])
    for record in records:
        worksheet.append([
            *[record.get(field, "") for field in FIELDS],
            record.get(SCOPE_FIELD, DEFAULT_SCOPE_ID),
        ])

    worksheet.freeze_panes = "A2"
    worksheet.auto_filter.ref = worksheet.dimensions
    widths = [24, 28, 32, 48, 16, 16, 24, 28, 28, 32, 20, 20, 36, 24, 48, 36, 24, 24, 28, 20, 28, 22, 18, 28, 22, 18, 30, 22, 18, 28, 18]
    for index, width in enumerate(widths[: len(FIELDS)], start=1):
        worksheet.column_dimensions[get_column_letter(index)].width = width
    worksheet.column_dimensions[get_column_letter(len(FIELDS) + 1)].hidden = True

    unapproved = [record for record in records if is_unapproved(record)]
    unapproved_sheet = workbook.create_sheet("Unapproved")
    unapproved_sheet.append([*FIELDS, SCOPE_FIELD])
    for record in unapproved:
        unapproved_sheet.append([
            *[record.get(field, "") for field in FIELDS],
            record.get(SCOPE_FIELD, DEFAULT_SCOPE_ID),
        ])
    unapproved_sheet.freeze_panes = "A2"
    unapproved_sheet.auto_filter.ref = unapproved_sheet.dimensions
    for index, width in enumerate(widths[: len(FIELDS)], start=1):
        unapproved_sheet.column_dimensions[get_column_letter(index)].width = width
    unapproved_sheet.column_dimensions[get_column_letter(len(FIELDS) + 1)].hidden = True

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(OUTPUT_FILE)
    return unapproved


def html_escape(value: str) -> str:
    return (
        value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def write_dashboard(records: list[dict[str, str]], unapproved: list[dict[str, str]]) -> None:
    """Write a self-contained HTML dashboard summarizing all permits and unapproved ones."""
    status_counts: dict[str, int] = {}
    for record in records:
        status = record.get("WP_STATUS") or "UNKNOWN"
        status_counts[status] = status_counts.get(status, 0) + 1

    def status_badge(status: str) -> str:
        colors = {
            "APPROVED": "#34A853",
            "PENDING": "#FF6D01",
            "IN_PROGRESS": "#1A73E8",
            "DONE": "#5F6368",
            "EXPIRING_SOON": "#F9AB00",
            "EXPIRING_TODAY": "#EA8600",
            "EXPIRED": "#D93025",
        }
        color = colors.get(status, "#9AA0A6")
        return (
            f'<span style="background:{color};color:#fff;padding:2px 10px;'
            f'border-radius:12px;font-size:12px;font-weight:600">{html_escape(status)}</span>'
        )

    def record_rows(items: list[dict[str, str]]) -> str:
        if not items:
            return '<tr><td colspan="7" style="text-align:center;padding:24px;color:#5F6368">No records</td></tr>'
        rows = []
        for record in items:
            rows.append(
                "<tr>"
                f'<td>{html_escape(record.get("No. Formulir", ""))}</td>'
                f'<td>{html_escape(record.get("Nama Pekerjaan", ""))}</td>'
                f'<td>{status_badge(record.get("WP_STATUS", ""))}</td>'
                f'<td>{status_badge(record.get("Status", ""))}</td>'
                f'<td>{html_escape(record.get("Tanggal Mulai Kerja", ""))}</td>'
                f'<td>{html_escape(record.get("Tanggal Selesai Kerja", ""))}</td>'
                f'<td>{html_escape(record.get("Pengawas Pekerjaan", ""))}<br>'
                f'<span style="color:#5F6368;font-size:12px">{html_escape(record.get("Pengawas Pekerjaan No. WA", ""))}</span></td>'
                "</tr>"
            )
        return "\n".join(rows)

    summary_chips = " ".join(
        f'<div style="background:#fff;border:1px solid #dadce0;border-radius:8px;'
        f'padding:12px 20px;margin:4px;display:inline-block">'
        f'<div style="font-size:28px;font-weight:700">{count}</div>'
        f'<div style="color:#5F6368;font-size:13px">{html_escape(status)}</div></div>'
        for status, count in sorted(status_counts.items())
    )

    html = f"""<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<title>Working Permits Dashboard</title>
<style>
  body {{ font-family: 'Segoe UI', Arial, sans-serif; background: #f1f3f4; margin: 0; padding: 24px; color: #202124; }}
  h1 {{ font-size: 22px; margin: 0 0 4px; }}
  h2 {{ font-size: 17px; margin: 28px 0 10px; }}
  .sub {{ color: #5F6368; font-size: 13px; margin-bottom: 20px; }}
  table {{ border-collapse: collapse; width: 100%; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,.12); }}
  th {{ background: #1a73e8; color: #fff; text-align: left; padding: 10px 14px; font-size: 13px; }}
  td {{ padding: 10px 14px; border-top: 1px solid #e8eaed; font-size: 13px; vertical-align: top; }}
  tr:hover td {{ background: #f8f9fa; }}
</style>
</head>
<body>
<h1>Working Permits Dashboard</h1>
<div class="sub">Generated {datetime.now().strftime("%Y-%m-%d %H:%M:%S")} &middot; {len(records)} total &middot; {len(unapproved)} unapproved</div>
{summary_chips}
<h2>Unapproved Permits ({len(unapproved)})</h2>
<table>
<tr><th>No. Formulir</th><th>Nama Pekerjaan</th><th>WP Status</th><th>Status</th><th>Mulai</th><th>Selesai</th><th>Pengawas Pekerjaan / WA</th></tr>
{record_rows(unapproved)}
</table>
<h2>All Permits ({len(records)})</h2>
<table>
<tr><th>No. Formulir</th><th>Nama Pekerjaan</th><th>WP Status</th><th>Status</th><th>Mulai</th><th>Selesai</th><th>Pengawas Pekerjaan / WA</th></tr>
{record_rows(records)}
</table>
</body>
</html>
"""
    DASHBOARD_FILE.write_text(html, encoding="utf-8")
    log(f"Saved dashboard to {DASHBOARD_FILE}")


def write_google_sheet(records: list[dict[str, str]], unapproved: list[dict[str, str]]) -> None:
    """Reset the Google Spreadsheet and write the full dataset plus an Unapproved sheet."""
    if not SPREADSHEET_ID:
        log("SPREADSHEET_ID not set; skipping Google Sheets upload")
        return
    if not CREDENTIALS_FILE.exists():
        log(f"{CREDENTIALS_FILE} not found; skipping Google Sheets upload")
        return
    try:
        import gspread
    except ImportError:
        log("gspread not installed; skipping Google Sheets upload (pip install gspread)")
        return

    client = gspread.service_account(filename=str(CREDENTIALS_FILE))
    spreadsheet = client.open_by_key(SPREADSHEET_ID)

    ID_FIELDS = ("No. Formulir", "Unit Pelaksana")

    def rows_for(items: list[dict[str, str]]) -> list[list[str]]:
        return [[record.get(field, "") for field in FIELDS] for record in items]

    def add_filter(worksheet: gspread.Worksheet) -> None:
        """Attach a basic filter over the used range (header row pinned), if supported."""
        try:
            worksheet.set_basic_filter()
        except Exception as exc:  # noqa: BLE001 - filter is best-effort
            log(f"Could not add basic filter to '{worksheet.title}': {exc}")

    def merged_rows(worksheet: gspread.Worksheet, new_rows: list[list[str]]) -> tuple[list[list[str]], int]:
        """Merge new_rows into the sheet's existing rows keyed by ID_FIELD.

        Existing rows are kept (never deleted); rows whose key appears in
        new_rows are updated in place; new keys are appended at the end.
        Returns (merged_rows, updated_count).
        """
        try:
            existing = [r for r in worksheet.get_all_values() if any(str(c).strip() for c in r)]
        except Exception:
            existing = []
        # Remap existing rows by their own header so older sheets (before the
        # 'Status' column was added) keep their data in the right columns.
        old_header = [str(c).strip() for c in existing[0]] if existing else []
        remapped: list[list[str]] = []
        for row in existing[1:]:
            data = {h: (str(row[i]) if i < len(row) else "") for i, h in enumerate(old_header) if h}
            remapped.append([data.get(field, "") for field in FIELDS])
        header = old_header
        if all(field in header for field in ID_FIELDS):
            id_indices = [header.index(field) for field in ID_FIELDS]
            by_key = {
                tuple(str(row[index]).strip() if index < len(row) else "" for index in id_indices): (i, row)
                for i, row in enumerate(existing[1:], start=1)
            }
        else:
            by_key = {}
        merged = remapped
        updated = 0
        for row in new_rows:
            key = tuple(str(row[FIELDS.index(field)]).strip() for field in ID_FIELDS)
            if key in by_key:
                pos, _ = by_key[key]
                merged[pos - 1] = list(row)
                updated += 1
            else:
                merged.append(list(row))
        return merged, updated

    def get_or_create(name: str, rows: list[list[str]]) -> gspread.Worksheet:
        try:
            worksheet = spreadsheet.worksheet(name)
        except gspread.WorksheetNotFound:
            worksheet = spreadsheet.add_worksheet(title=name, rows=str(len(rows) + 1), cols=str(len(FIELDS)))
        return worksheet

    # Accumulating sheet: keep old rows, update matching permits in place.
    new_rows = rows_for(records)
    wp_sheet = get_or_create("Working Permits", new_rows)
    merged, updated_count = merged_rows(wp_sheet, new_rows)
    if wp_sheet.row_count < len(merged) + 1:
        wp_sheet.add_rows(len(merged) + 1 - wp_sheet.row_count)
    wp_sheet.update([FIELDS] + merged, "A1")
    add_filter(wp_sheet)
    log(f"Google Sheets 'Working Permits': {len(merged)} total ({updated_count} updated, {len(merged) - updated_count} kept/new)")

    # Derived sheet: fully recomputed each run.
    unapproved_rows = rows_for(unapproved)
    una_sheet = get_or_create("Unapproved", unapproved_rows)
    una_sheet.clear()
    if una_sheet.row_count < len(unapproved_rows) + 1:
        una_sheet.add_rows(len(unapproved_rows) + 1 - una_sheet.row_count)
    una_sheet.update([FIELDS] + unapproved_rows, "A1")
    add_filter(una_sheet)
    log(f"Google Sheets 'Unapproved': {len(unapproved_rows)} rows")
    log(f"Uploaded {len(records)} records to Google Spreadsheet {SPREADSHEET_ID}")


def read_archived_google_sheet_records() -> tuple[list[str], list[dict[str, str]]]:
    """Read every permit row from the accumulating Google Working Permits sheet."""
    if not SPREADSHEET_ID:
        raise RuntimeError("SPREADSHEET_ID is not configured.")
    if not CREDENTIALS_FILE.exists():
        raise RuntimeError(f"Google Sheets credentials are unavailable at {CREDENTIALS_FILE}.")
    try:
        import gspread
    except ImportError as exc:
        raise RuntimeError("Google Sheets support requires the gspread package.") from exc

    client = gspread.service_account(filename=str(CREDENTIALS_FILE))
    worksheet = client.open_by_key(SPREADSHEET_ID).worksheet("Working Permits")
    values = worksheet.get_all_values()
    if not values:
        return list(FIELDS), []

    headers = [str(value).strip() for value in values[0]]
    fields = list(dict.fromkeys([*FIELDS, *(header for header in headers if header)]))
    records = [
        {
            field: row[index].strip() if index < len(row) else ""
            for index, field in enumerate(headers)
            if field
        }
        for row in values[1:]
        if any(str(value).strip() for value in row)
    ]
    return fields, records


def load_previous_records() -> list[dict[str, str]]:
    """Load the last Excel dataset so unselected statuses remain available."""
    if not OUTPUT_FILE.exists():
        return []
    try:
        from openpyxl import load_workbook

        workbook = load_workbook(OUTPUT_FILE, read_only=True)
        try:
            sheet = workbook["Working Permits"]
            rows = sheet.iter_rows(values_only=True)
            header_row = next(rows, None)
            if not header_row:
                return []
            header = [str(value or "").strip() for value in header_row]
            return [
                {
                    field: "" if value is None else str(value)
                    for field, value in zip(header, row)
                    if field
                }
                for row in rows
            ]
        finally:
            workbook.close()
    except Exception as exc:  # noqa: BLE001
        log(f"Could not read previous permit records: {exc}")
        return []


def merge_selected_status_records(
    previous_records: list[dict[str, str]],
    scraped_records: list[dict[str, str]],
    selected_statuses: list[str],
    scope_id: str | None = None,
) -> list[dict[str, str]]:
    """Replace selected statuses, optionally limited to a single Unit Pelaksana."""
    if scope_id is not None and scope_id not in {scope["id"] for scope in UP3_SCOPES}:
        raise ValueError(f"Unsupported Unit Pelaksana scope: {scope_id}")
    legacy_scope_id = DEFAULT_SCOPE_ID
    scraped_keys = {
        (
            record.get(SCOPE_FIELD, scope_id or legacy_scope_id),
            record.get("No. Formulir", "").strip(),
        )
        for record in scraped_records
        if record.get("No. Formulir", "").strip()
    }
    selected_status_set = set(selected_statuses)
    retained_records = [
        record for record in previous_records
        if not (
            normalize_status(record.get("WP_STATUS", "")) in selected_status_set
            and (
                scope_id is None
                or record.get(SCOPE_FIELD, legacy_scope_id) == scope_id
            )
        )
        and (
            record.get(SCOPE_FIELD, legacy_scope_id),
            record.get("No. Formulir", "").strip(),
        ) not in scraped_keys
    ]
    for record in scraped_records:
        if scope_id is not None:
            record[SCOPE_FIELD] = scope_id
    return retained_records + scraped_records


async def main(
    selected_statuses: list[str] | None = None,
    page_limits: dict[str, int] | None = None,
    scope_id: str = DEFAULT_SCOPE_ID,
) -> list[dict[str, str]]:
    require_configuration()
    unit_listing_url(LISTING_URL, scope_id)
    selected_statuses = list(STATUS_IDS) if selected_statuses is None else selected_statuses
    if not selected_statuses or set(selected_statuses) - STATUS_IDS.keys():
        raise ValueError("Select one or more valid working-permit statuses to scrape.")
    started_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    scope = next(item for item in UP3_SCOPES if item["id"] == scope_id)
    log(f"Started: {started_at} · {scope['label']}")
    previous_records = load_previous_records()
    previous_statuses = {
        (
            record.get(SCOPE_FIELD, DEFAULT_SCOPE_ID),
            record.get("No. Formulir", "").strip(),
        ): record.get("Status", "").strip()
        for record in previous_records
        if record.get("No. Formulir", "").strip() and record.get("Status", "").strip()
    }
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=HEADLESS)
        try:
            context = await browser.new_context(
                user_agent=(
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
                ),
                locale="id-ID",
            )
            try:
                records = await scrape(context, selected_statuses, page_limits, scope_id)
            finally:
                await context.close()
        finally:
            await browser.close()
    records = merge_selected_status_records(
        previous_records,
        records,
        selected_statuses,
        scope_id,
    )
    # Recompute date-derived statuses for retained records as they age.
    for record in records:
        apply_expiry_status(record)
        key = record.get("No. Formulir", "").strip()
        scope_key = (record.get(SCOPE_FIELD, DEFAULT_SCOPE_ID), key)
        if key and previous_statuses.get(scope_key) == "DONE":
            record["Status"] = "DONE"
    directory = load_phone_directory()
    enrich_with_phones(records, directory)
    unapproved = write_excel(records)
    log(f"Saved {len(records)} records to {OUTPUT_FILE}")
    log(f"Unapproved records: {len(unapproved)}")
    write_dashboard(records, unapproved)
    write_google_sheet(records, unapproved)
    return records


def run_scraper(
    selected_statuses: list[str] | None = None,
    page_limits: dict[str, int] | None = None,
    scope_id: str = DEFAULT_SCOPE_ID,
) -> list[dict[str, str]]:
    """Run the full scrape pipeline synchronously; returns the complete dataset."""
    return asyncio.run(main(selected_statuses, page_limits, scope_id))


if __name__ == "__main__":
    asyncio.run(main())
