"""
TATKAL SAFARI — Unified Local Server  (default: 0.0.0.0:8765)

OTP Routes (Gmail auto-fetch):
  POST /fetch-otp       — fetch OTP from Gmail via IMAP (accepts since_timestamp filter)
  GET  /fetch-otp       — fetch OTP from Gmail via IMAP (no timestamp filter)
  POST /latest-otp      — alias for /fetch-otp (accepts since_timestamp filter)
  GET  /latest-otp      — alias for /fetch-otp (no timestamp filter)
  GET  /health          — health check

Math-captcha solver routes:
  POST /solve-captcha   — solve a math captcha image (base64 or URL)
  GET  /health          — shared health check (also reports solver readiness)

Configuration via environment variables:
  HOST                    bind address  (default: 0.0.0.0)
  PORT                    listen port   (default: 8765)
  CORS_ORIGINS            comma-sep list of allowed origins  (default: *)
  GMAIL_USER              Optional fallback Gmail address for IMAP login
  GMAIL_APP_PASSWORD      Optional fallback Gmail app password for IMAP login
                          (normally supplied per-request from Dashboard -> Gmail Setup)
  IMAP_HOST               IMAP server host (default: imap.gmail.com)
  IMAP_PORT               IMAP server port (default: 993)
  OTP_SENDER              Email sender to filter (default: noreply@bulkmail.mponline.gov.in)
  OTP_SUBJECT             Email subject to filter (default: Forest Permit Booking OTP)
  OTP_MAX_AGE_SECONDS     Max age of email to consider (default: 180)
  OTP_POLL_TIMEOUT_SECONDS  Polling timeout (default: 35)
  OTP_POLL_INTERVAL_SECONDS Polling interval (default: 1.5)
"""

from __future__ import annotations

import base64
import imaplib
import json
import os
import re
import time
import threading
import traceback
import uuid
from contextlib import asynccontextmanager
from typing import Optional

import requests
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

# ── Load .env file ──────────────────────────────────────────────────────────────
try:
    from dotenv import load_dotenv
    load_dotenv()  # loads .env from project root
except ImportError:
    # Fallback: minimal .env reader (no external dependency)
    def load_dotenv_fallback():
        env_path = os.path.join(os.path.dirname(__file__), ".env")
        if os.path.exists(env_path):
            with open(env_path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        key, value = line.split("=", 1)
                        os.environ.setdefault(key.strip(), value.strip())
    load_dotenv_fallback()

# ── Solver (100 % of solver.py logic, in-memory API) ──────────────────────────
# Import defensively so a broken/old solver.py never takes the whole API down
# with an opaque "Internal Error". The reason is exposed via /health.
SOLVER_IMPORT_ERROR: Optional[str] = None
try:
    import solver  # noqa: E402  (must come after sys.path is set)
except Exception:
    solver = None  # type: ignore[assignment]
    SOLVER_IMPORT_ERROR = traceback.format_exc()
    print("[server] FATAL: could not import solver.py\n" + SOLVER_IMPORT_ERROR)

# ── Configuration ──────────────────────────────────────────────────────────────
HOST = os.getenv("HOST", os.getenv("SERVER_HOST", "0.0.0.0"))
PORT = int(os.getenv("PORT", os.getenv("SERVER_PORT", "8765")))
API_BASE_URL = os.getenv("API_BASE_URL", f"http://localhost:{PORT}").rstrip("/")
_cors_raw = os.getenv("CORS_ORIGINS", "chrome-extension://*,http://localhost:*,https://forest.mponline.gov.in")
CORS_ORIGINS = [o.strip() for o in _cors_raw.split(",") if o.strip()]

# ── Gmail OTP Configuration ────────────────────────────────────────────────────
GMAIL_USER = os.getenv("GMAIL_USER", "")
GMAIL_APP_PASSWORD = os.getenv("GMAIL_APP_PASSWORD", "").replace(" ", "")  # strip spaces from app password
IMAP_HOST = os.getenv("IMAP_HOST", "imap.gmail.com")
IMAP_PORT = int(os.getenv("IMAP_PORT", "993"))
OTP_SENDER = os.getenv("OTP_SENDER", "noreply@bulkmail.mponline.gov.in")
OTP_SUBJECT = os.getenv("OTP_SUBJECT", "Forest Permit Booking OTP")
OTP_MAX_AGE_SECONDS = int(os.getenv("OTP_MAX_AGE_SECONDS", "180"))
OTP_POLL_TIMEOUT_SECONDS = int(os.getenv("OTP_POLL_TIMEOUT_SECONDS", "35"))
OTP_POLL_INTERVAL_SECONDS = float(os.getenv("OTP_POLL_INTERVAL_SECONDS", "1.5"))

def _log_otp_config():
    """Log OTP configuration status (never logs password)."""
    print(f"[server] OTP Config: GMAIL_USER={'set' if GMAIL_USER else 'MISSING'}, GMAIL_APP_PASSWORD={'set' if GMAIL_APP_PASSWORD else 'MISSING'}, IMAP_HOST={IMAP_HOST}, IMAP_PORT={IMAP_PORT}")
    print(f"[server] OTP Config: OTP_SENDER={OTP_SENDER}, OTP_SUBJECT={OTP_SUBJECT}, OTP_MAX_AGE_SECONDS={OTP_MAX_AGE_SECONDS}")
    print(f"[server] OTP Config: OTP_POLL_TIMEOUT_SECONDS={OTP_POLL_TIMEOUT_SECONDS}, OTP_POLL_INTERVAL_SECONDS={OTP_POLL_INTERVAL_SECONDS}")

# ── Shared OTP state (legacy) ──────────────────────────────────────────────────
_state_lock = threading.Lock()
_latest_otp: dict = {"otp": None, "id": None, "timestamp": None}

# Thread pool for CPU-bound OCR work
from concurrent.futures import ThreadPoolExecutor
import asyncio
import logging

logger = logging.getLogger("safari.server")
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("[server] %(levelname)s %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False

APP_BUILD = "2026-12-04-ocr-diag-2"
_EXECUTOR_WORKERS = int(os.getenv("EXECUTOR_WORKERS", str(min(max(os.cpu_count() or 2, 2), 4))))
_executor: Optional[ThreadPoolExecutor] = None
_executor_lock = threading.Lock()


def _get_executor() -> ThreadPoolExecutor:
    """
    Returns the shared OCR executor, creating it lazily if needed.

    Some deployment setups (e.g. LiteSpeed/Passenger-style hosting) import the
    ASGI app without running the lifespan startup hook. Lazy init keeps the
    /solve-captcha route working even when the lifespan did not run.
    """
    global _executor
    if _executor is None:
        with _executor_lock:
            if _executor is None:
                _executor = ThreadPoolExecutor(
                    max_workers=_EXECUTOR_WORKERS,
                    thread_name_prefix="ocr-worker",
                )
                print(f"[server] ThreadPoolExecutor created with {_EXECUTOR_WORKERS} workers")
    return _executor


# ── Lifespan: initialise heavy resources ONCE at startup ──────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Pre-warm solver resources on startup so the first real request is fast:
      - Forces lazy sympy import to complete.
      - Warm-starts Tesseract sub-process (pytesseract) if available.
      - Creates threadpool executor for CPU-bound solving.
    """
    global _executor
    _executor = _get_executor()

    print("[server] Pre-warming solver resources …")
    t0 = time.perf_counter()

    # Warm up OCR engines with a tiny test image
    async def warmup_ocr():
        if solver is None:
            print("[server] Skipping OCR warmup: solver.py failed to import")
            return
        loop = asyncio.get_event_loop()
        import numpy as np
        import cv2
        test_img = np.ones((32, 100, 3), dtype=np.uint8) * 255
        _, buf = cv2.imencode(".png", test_img)
        test_b64 = base64.b64encode(buf.tobytes()).decode()

        print("[server] Warming up OCR engines...")
        await loop.run_in_executor(_executor, solver.solve_from_base64, test_b64, False)
        print(
            "[server] OCR warmup complete. Engines: "
            f"tesseract={getattr(solver, 'HAS_TESSERACT', None)}, "
            f"tesserocr={getattr(solver, 'HAS_TESSEROCR', None)}, "
            f"rapidocr={getattr(solver, 'HAS_RAPIDOCR', None)}, "
            f"easyocr={getattr(solver, 'HAS_EASYOCR', None)}"
        )

    if os.getenv("OCR_WARMUP", "0").strip().lower() in ("1", "true", "yes"):
        try:
            await warmup_ocr()
        except Exception as e:
            print(f"[server] Warmup warning (non-fatal): {e}")
    else:
        print("[server] OCR warmup skipped (set OCR_WARMUP=1 to enable)")
        if solver is not None:
            try:
                solver.get_capabilities()
            except Exception as e:
                print(f"[server] Capability check warning (non-fatal): {e}")

    elapsed = int((time.perf_counter() - t0) * 1000)
    print(f"[server] Ready in {elapsed} ms — listening on http://{HOST}:{PORT}")
    yield  # ← server is live here

    # Shutdown
    if _executor:
        _executor.shutdown(wait=True)
        print("[server] ThreadPoolExecutor shut down")


# ── App ────────────────────────────────────────────────────────────────────────
app = FastAPI(
    title="TATKAL SAFARI — OTP + Captcha Solver API",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS if CORS_ORIGINS != ["*"] else ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def _unhandled_exception_handler(request: Request, exc: Exception):
    """Return the real traceback as JSON instead of the host's generic 500 page."""
    tb = traceback.format_exc()
    logger.error("[server] Unhandled error on %s: %s\n%s", request.url.path, exc, tb)
    return JSONResponse(
        status_code=500,
        content={
            "error": f"{type(exc).__name__}: {exc}",
            "path": request.url.path,
            "build": APP_BUILD,
            "traceback": tb.splitlines()[-25:],
        },
    )


# ── Pydantic models ────────────────────────────────────────────────────────────

class SolveCaptchaRequest(BaseModel):
    """
    Payload for POST /solve-captcha.

    Priority:
      1. image_base64  — raw bytes already captured by the extension;
         NEVER re-fetches the URL so the active session question is unchanged.
      2. image_url     — only used as a last resort when no base64 is provided.
    """
    image_base64: Optional[str] = None   # preferred: data-URL or plain base64
    image_url:    Optional[str] = None   # fallback: fetched once, single request
    page_url:     Optional[str] = None   # context hint (logged, not used in solving)
    session_hint: Optional[str] = None   # context hint (logged, not used in solving)


class PushOtpRequest(BaseModel):
    otp:     Optional[str] = None
    code:    Optional[str] = None
    message: Optional[str] = None
    text:    Optional[str] = None


# ── Helpers ────────────────────────────────────────────────────────────────────

def _extract_numeric_otp(raw: str) -> Optional[str]:
    if not raw:
        return None
    m = re.search(r"\b(\d{4,8})\b", str(raw))
    return m.group(1) if m else None


def _fetch_image_bytes_once(url: str) -> bytes:
    """Single-shot image fetch with 10-second timeout; raises on error."""
    resp = requests.get(
        url,
        timeout=10,
        headers={"User-Agent": "Mozilla/5.0"},
        stream=True,
    )
    resp.raise_for_status()
    ct = resp.headers.get("Content-Type", "")
    if not ct.startswith("image/"):
        raise ValueError(f"URL did not return an image (Content-Type: {ct})")
    return resp.content


def _log_solve_result(result: dict, started: float):
    """Logs a compact summary + the full diagnostic trace for every solve."""
    elapsed = int((time.perf_counter() - started) * 1000)
    logger.info(
        "[solve] result ok=%s answer=%s engine=%s verified=%s errors=%s wall=%dms",
        result.get("ok"),
        result.get("answer"),
        result.get("ocr_engine"),
        result.get("verified"),
        result.get("errors"),
        elapsed,
    )
    diag = result.get("diagnostics") or {}
    caps = diag.get("capabilities") or {}
    if caps.get("tesseract_error"):
        logger.error("[solve] tesseract_error=%s", caps["tesseract_error"])
    for line in diag.get("trace") or []:
        logger.info("[solve] trace: %s", line)
    if diag.get("hint"):
        logger.warning("[solve] hint: %s", diag["hint"])


def _run_solver(payload: SolveCaptchaRequest) -> dict:
    """
    CPU-bound solving — runs in a worker thread via threadpool executor.
    Priority: image_base64 > image_url.
    """
    started = time.perf_counter()
    logger.info(
        "[solve] request source=%s base64_len=%s image_url=%s page_url=%s session_hint=%s",
        "base64" if payload.image_base64 else ("url" if payload.image_url else "none"),
        len(payload.image_base64 or ""),
        payload.image_url,
        payload.page_url,
        payload.session_hint,
    )

    if solver is None:
        logger.error("[solve] solver.py is not importable: %s", SOLVER_IMPORT_ERROR)
        return {
            "ok": False,
            "fast_path": False,
            "answer": None,
            "question_raw": "",
            "question_normalized": "",
            "verified": False,
            "expression_type": "none",
            "ocr_engine": "none",
            "timings": {"preprocess_ms": 0, "ocr_primary_ms": 0, "ocr_fallback_ms": 0,
                        "solve_primary_ms": 0, "solve_final_ms": 0},
            "processing_ms": 0,
            "errors": ["solver.py import failed on server"],
            "candidates": [],
            "diagnostics": {"import_error": SOLVER_IMPORT_ERROR},
        }

    if payload.image_base64:
        result = solver.solve_from_base64(payload.image_base64)
        _log_solve_result(result, started)
        return result

    if payload.image_url:
        try:
            img_bytes = _fetch_image_bytes_once(payload.image_url)
        except Exception as exc:
            logger.error("[solve] image_url fetch failed: %s: %s", type(exc).__name__, exc)
            return {
                "ok": False,
                "answer": None,
                "question_raw": "",
                "question_normalized": "",
                "verified": False,
                "expression_type": "none",
                "ocr_engine": "none",
                "timings": {
                    "preprocess_ms": 0, "ocr_primary_ms": 0,
                    "ocr_fallback_ms": 0, "solve_primary_ms": 0, "solve_final_ms": 0,
                },
                "processing_ms": 0,
                "errors": [f"Image fetch error: {exc}"],
            }
        result = solver.solve_from_bytes(img_bytes)
        _log_solve_result(result, started)
        return result

    return {
        "ok": False,
        "answer": None,
        "question_raw": "",
        "question_normalized": "",
        "verified": False,
        "expression_type": "none",
        "ocr_engine": "none",
        "timings": {
            "preprocess_ms": 0, "ocr_primary_ms": 0,
            "ocr_fallback_ms": 0, "solve_primary_ms": 0, "solve_final_ms": 0,
        },
        "processing_ms": 0,
        "errors": ["No image source: provide image_base64 or image_url"],
    }


# ── Routes ─────────────────────────────────────────────────────────────────────

def _solver_report() -> dict:
    """Never raises — reports solver import + capability status."""
    if solver is None:
        return {
            "imported": False,
            "import_error": SOLVER_IMPORT_ERROR,
        }

    caps = {}
    caps_error = None
    try:
        fn = getattr(solver, "get_capabilities", None)
        if callable(fn):
            caps = fn()
        else:
            caps_error = "solver.get_capabilities() missing — deploy the updated solver.py too"
    except Exception as exc:
        caps_error = f"{type(exc).__name__}: {exc}"

    return {
        "imported": True,
        "file": getattr(solver, "__file__", None),
        "has_get_capabilities": hasattr(solver, "get_capabilities"),
        "has_tesseract": getattr(solver, "HAS_TESSERACT", None),
        "has_tesserocr": getattr(solver, "HAS_TESSEROCR", None),
        "has_rapidocr": getattr(solver, "HAS_RAPIDOCR", None),
        "has_easyocr": getattr(solver, "HAS_EASYOCR", None),
        "capabilities": caps,
        "capabilities_error": caps_error,
    }


@app.get("/health")
async def health():
    """Health check — never raises; reports solver import + OCR binary status."""
    report = _solver_report()
    caps = report.get("capabilities") or {}
    return {
        "status": "ok",
        "build": APP_BUILD,
        "api_base_url": API_BASE_URL,
        "solver": {
            "imported": report.get("imported"),
            "import_error": report.get("import_error"),
            "capabilities_error": report.get("capabilities_error"),
            "file": report.get("file"),
            "tesseract": report.get("has_tesseract"),
            "tesserocr": report.get("has_tesserocr"),
            "easyocr": report.get("has_easyocr"),
            "rapidocr": report.get("has_rapidocr"),
            "tesseract_version": caps.get("tesseract_version"),
            "tesseract_error": caps.get("tesseract_error"),
            "tesseract_in_path": caps.get("tesseract_in_path"),
        },
        "capabilities": caps,
        "executor_workers": _EXECUTOR_WORKERS,
    }


def _ocr_selftest() -> dict:
    """Runs the full OCR pipeline on a generated captcha-like image."""
    if solver is None:
        return {
            "ok": False,
            "answer": None,
            "errors": ["solver.py import failed"],
            "diagnostics": {"import_error": SOLVER_IMPORT_ERROR},
        }
    import numpy as np
    import cv2

    img = np.ones((120, 420, 3), dtype=np.uint8) * 255
    cv2.putText(img, "7-1", (40, 90), cv2.FONT_HERSHEY_SIMPLEX, 2.0, (0, 0, 0), 4, cv2.LINE_AA)
    return solver.solve_from_numpy(img)


@app.get("/diagnostics")
async def diagnostics():
    """
    Deep OCR diagnostics: engine capabilities + a live self-test image.
    Always returns HTTP 200 with JSON so the host does not mask the real error.
    """
    report = _solver_report()
    if solver is None:
        return JSONResponse(content={
            "build": APP_BUILD,
            "selftest_ok": False,
            "error": "solver.py failed to import",
            "import_error": SOLVER_IMPORT_ERROR,
            "solver": report,
        })

    try:
        result = await run_in_threadpool(_ocr_selftest)
    except Exception as exc:
        logger.error("[diagnostics] selftest crashed: %s\n%s", exc, traceback.format_exc())
        return JSONResponse(content={
            "build": APP_BUILD,
            "selftest_ok": False,
            "error": f"{type(exc).__name__}: {exc}",
            "traceback": traceback.format_exc().splitlines()[-25:],
            "solver": report,
        })

    return {
        "build": APP_BUILD,
        "selftest_ok": bool(result.get("ok")),
        "selftest_expected_answer": 6,
        "selftest_answer_correct": result.get("answer") == 6,
        "selftest_note": "selftest_ok=false means OCR did not run at all (see capabilities.tesseract_error + selftest.diagnostics.trace). selftest_answer_correct=false means OCR ran but misread the synthetic image.",
        "capabilities": report.get("capabilities") or {},
        "solver": report,
        "selftest": result,
    }


@app.post("/solve-captcha")
async def solve_captcha(payload: SolveCaptchaRequest):
    """
    Solve a math captcha image.

    Accepts:
      { "image_base64": "<base64 or data-URL>", "page_url": "...", "session_hint": "..." }
      { "image_url": "https://...", "page_url": "...", "session_hint": "..." }

    Returns:
      {
        "ok": true,
        "answer": 6,
        "question_raw": "7 - 1 = ?",
        "question_normalized": "7 - 1",
        "verified": true,
        "timings": {
          "preprocess_ms": 12,
          "ocr_primary_ms": 45,
          "ocr_fallback_ms": 0,
          "solve_primary_ms": 2,
          "solve_final_ms": 0
        },
        "processing_ms": 59
      }
    """
    if not payload.image_base64 and not payload.image_url:
        raise HTTPException(
            status_code=422,
            detail="Provide either image_base64 or image_url.",
        )

    # Run CPU-bound work in Starlette's threadpool. This does NOT depend on the
    # ASGI lifespan or our custom executor, so the route works even on hosting
    # setups that import the app without running startup hooks.
    result = await run_in_threadpool(_run_solver, payload)
    return JSONResponse(content=result)


# ── Gmail OTP Auto-Fetch Route ────────────────────────────────────────────────

# Clock-skew buffer (seconds) applied to since_timestamp comparison to tolerate
# sub-second clock drift between client and Gmail server. A client can override
# by passing `skew_buffer_seconds` in the request body.
OTP_SKEW_BUFFER_SECONDS = int(os.getenv("OTP_SKEW_BUFFER_SECONDS", "5"))


def _fetch_otp_from_gmail(
    since_timestamp: Optional[int] = None,
    skew_buffer_seconds: Optional[int] = None,
    gmail_user: Optional[str] = None,
    gmail_app_password: Optional[str] = None,
) -> dict:
    """
    Connect to Gmail via IMAP, search for recent emails from OTP_SENDER
    with subject OTP_SUBJECT, and extract the 6-digit OTP using regex pattern.
    If since_timestamp is provided, only return emails received at/after that Unix timestamp
    minus a small skew buffer (default 5s) to tolerate clock drift.

    Gmail credentials can be supplied per-request (from the extension's Dashboard →
    Gmail Setup); otherwise the values from .env are used.
    Returns a dict with: ok, otp, id, timestamp, error
    """
    _log_otp_config()

    resolved_user = (gmail_user or "").strip() or GMAIL_USER
    resolved_password = ((gmail_app_password or "").strip().replace(" ", "")) or GMAIL_APP_PASSWORD

    if not resolved_user or not resolved_password:
        return {
            "ok": False,
            "otp": None,
            "id": None,
            "timestamp": None,
            "error": "Missing GMAIL_USER or GMAIL_APP_PASSWORD. Set them in Dashboard -> Gmail Setup (or server .env)",
        }

    # Apply skew buffer: emails received at/after (since_timestamp - skew_buffer) are accepted
    effective_since_ts = since_timestamp
    if since_timestamp and skew_buffer_seconds:
        effective_since_ts = since_timestamp - skew_buffer_seconds
    elif since_timestamp:
        effective_since_ts = since_timestamp - OTP_SKEW_BUFFER_SECONDS

    try:
        mail = imaplib.IMAP4_SSL(IMAP_HOST, IMAP_PORT)
        mail.login(resolved_user, resolved_password)
        mail.select("INBOX")

        # Search for emails from sender with subject
        # Use SINCE date for max age filter, then filter by internal date for precise timestamp
        import datetime
        since_date = (datetime.datetime.now() - datetime.timedelta(seconds=OTP_MAX_AGE_SECONDS)).strftime("%d-%b-%Y")
        search_criteria = f'(FROM "{OTP_SENDER}" SUBJECT "{OTP_SUBJECT}" SINCE {since_date})'

        status, messages = mail.search(None, search_criteria)
        if status != "OK":
            mail.close()
            mail.logout()
            return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": f"IMAP search failed: {status}"}

        email_ids = messages[0].split()
        if not email_ids:
            mail.close()
            mail.logout()
            print(f"[server] No emails found matching: FROM={OTP_SENDER}, SUBJECT={OTP_SUBJECT}, SINCE={since_date}")
            return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": "No matching emails found"}

        print(f"[server] Found {len(email_ids)} matching email(s) in INBOX")

        import email
        from email.utils import parsedate_to_datetime

        # Iterate from newest to oldest to find the first email after since_timestamp (with skew buffer)
        for email_id in reversed(email_ids):
            # Fetch the email body
            status, msg_data = mail.fetch(email_id, "(RFC822)")
            if status != "OK":
                continue

            raw_email = msg_data[0][1]
            msg = email.message_from_bytes(raw_email)

            # Check email internal date against effective since_timestamp
            if effective_since_ts:
                date_header = msg.get("Date")
                if date_header:
                    try:
                        email_dt = parsedate_to_datetime(date_header)
                        email_ts = int(email_dt.timestamp())
                        if email_ts < effective_since_ts:
                            print(f"[server] Skipping email {email_id.decode()}: received at {email_ts}, before requested {effective_since_ts} (original since_timestamp={since_timestamp}, skew_buffer={skew_buffer_seconds or OTP_SKEW_BUFFER_SECONDS}s)")
                            continue
                    except Exception as e:
                        print(f"[server] Could not parse email date: {e}")

            # Extract body text
            body = ""
            if msg.is_multipart():
                for part in msg.walk():
                    if part.get_content_type() == "text/plain":
                        body = part.get_payload(decode=True).decode(errors="replace")
                        break
                    elif part.get_content_type() == "text/html" and not body:
                        body = part.get_payload(decode=True).decode(errors="replace")
            else:
                body = msg.get_payload(decode=True).decode(errors="replace")

            # Extract 6-digit OTP using regex
            # Pattern: "Forest Permit Booking OTP is: 123456" or "OTP is: 123456"
            otp_match = re.search(r"(?:Forest Permit Booking OTP is:|OTP is:)\s*(\d{6})", body)
            if otp_match:
                otp = otp_match.group(1)
                print(f"[server] OTP extracted successfully: {otp}")
                mail.close()
                mail.logout()
                return {
                    "ok": True,
                    "otp": otp,
                    "id": str(uuid.uuid4()),
                    "timestamp": time.time()
                }

            print(f"[server] OTP regex did not match in email body. Body preview: {body[:200]}")

        mail.close()
        mail.logout()
        return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": "OTP not found in email body (regex mismatch)"}

    except Exception as e:
        print(f"[server] Gmail OTP fetch exception: {type(e).__name__}: {e}")
        return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": f"{type(e).__name__}: {e}"}


async def _poll_for_otp(
    since_timestamp: Optional[int] = None,
    skew_buffer_seconds: Optional[int] = None,
    gmail_user: Optional[str] = None,
    gmail_app_password: Optional[str] = None,
) -> dict:
    """
    Poll for OTP every OTP_POLL_INTERVAL_SECONDS up to OTP_POLL_TIMEOUT_SECONDS.
    Returns a dict with: ok, otp, id, timestamp, error
    """
    start_time = time.time()
    while time.time() - start_time < OTP_POLL_TIMEOUT_SECONDS:
        result = _fetch_otp_from_gmail(since_timestamp, skew_buffer_seconds, gmail_user, gmail_app_password)
        if result.get("ok") and result.get("otp"):
            return result
        await asyncio.sleep(OTP_POLL_INTERVAL_SECONDS)
    return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": "OTP not found within timeout"}


@app.post("/fetch-otp")
async def fetch_otp(request: Request):
    """
    Fetch OTP from Gmail via IMAP.

    Reads IMAP/OTP configuration from environment variables (.env):
      IMAP_HOST, IMAP_PORT, OTP_SENDER, OTP_SUBJECT, OTP_MAX_AGE_SECONDS,
      OTP_POLL_TIMEOUT_SECONDS, OTP_POLL_INTERVAL_SECONDS
    Gmail credentials normally come from the request body (Dashboard -> Gmail Setup);
    GMAIL_USER / GMAIL_APP_PASSWORD in .env are only an optional fallback.

    Accepts optional JSON body:
      {
        "since_timestamp": <unix_epoch_seconds>,
        "skew_buffer_seconds": <seconds>,
        "gmail_user": "<optional override>",
        "gmail_app_password": "<optional override>"
      }
    Only returns emails received at/after since_timestamp (with skew buffer applied).
    Gmail credentials from the body (Dashboard → Gmail Setup) override .env.

    Returns:
      { "ok": true, "otp": "123456", "id": "...", "timestamp": ... }
      { "ok": false, "error": "Missing GMAIL_USER or GMAIL_APP_PASSWORD. Set them in Dashboard -> Gmail Setup." }
      { "ok": false, "error": "OTP not found within timeout" }
    """
    since_timestamp = None
    skew_buffer_seconds = None
    gmail_user = None
    gmail_app_password = None
    try:
        body = await request.json()
        since_timestamp = body.get("since_timestamp")
        skew_buffer_seconds = body.get("skew_buffer_seconds")
        gmail_user = body.get("gmail_user")
        gmail_app_password = body.get("gmail_app_password")
        if since_timestamp:
            since_timestamp = int(since_timestamp)
            print(f"[server] /fetch-otp since_timestamp={since_timestamp}, skew_buffer_seconds={skew_buffer_seconds}, gmail_user={'override' if gmail_user else 'env'}")
    except Exception:
        # No JSON body or invalid JSON, proceed without timestamp filter
        pass

    result = await _poll_for_otp(since_timestamp, skew_buffer_seconds, gmail_user, gmail_app_password)
    if result.get("ok"):
        return result
    status_code = 400 if "Missing GMAIL_USER" in result.get("error", "") else 404
    return JSONResponse(content=result, status_code=status_code)


@app.get("/fetch-otp")
async def fetch_otp_get():
    """
    GET endpoint for /fetch-otp (same as POST but without since_timestamp filter).
    """
    result = await _poll_for_otp()
    if result.get("ok"):
        return result
    status_code = 400 if "Missing GMAIL_USER" in result.get("error", "") else 404
    return JSONResponse(content=result, status_code=status_code)


@app.post("/latest-otp")
@app.get("/latest-otp")
async def latest_otp(request: Request):
    """
    Get latest OTP from Gmail via IMAP (alias for /fetch-otp).
    Accepts optional JSON body:
      { "since_timestamp": <unix_epoch_seconds>, "skew_buffer_seconds": <seconds> }
    """
    since_timestamp = None
    skew_buffer_seconds = None
    gmail_user = None
    gmail_app_password = None
    try:
        body = await request.json()
        since_timestamp = body.get("since_timestamp")
        skew_buffer_seconds = body.get("skew_buffer_seconds")
        gmail_user = body.get("gmail_user")
        gmail_app_password = body.get("gmail_app_password")
        if since_timestamp:
            since_timestamp = int(since_timestamp)
    except Exception:
        pass
    return await _poll_for_otp(since_timestamp, skew_buffer_seconds, gmail_user, gmail_app_password)


# ── Legacy OTP routes ─────────────────────────────────────────────────────────
# /push-otp removed - no longer needed for Gmail OTP flow

# ── Entry-point ────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "server:app",
        host=HOST,
        port=PORT,
        reload=False,
        log_level="info",
    )
