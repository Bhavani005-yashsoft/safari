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
  LOG_LEVEL               logging verbosity: DEBUG/INFO/WARNING/ERROR (default: INFO)
  DEBUG                   expose tracebacks/paths over HTTP (default: 0, keep OFF)
  APP_BUILD               build identifier reported by /health (default: baked in)
  CORS_ORIGINS            comma-sep list of allowed origins; '*' and globs supported
  MAX_IMAGE_BYTES         max captcha image size accepted (default: 8 MiB)
  EXECUTOR_WORKERS        concurrent OCR worker threads (default: 2-4)
  OCR_WARMUP              1 = run an OCR warmup at startup (default: 0)
  TESSERACT_PARALLEL_WORKERS  fallback Tesseract passes per solve (solver.py)
  GMAIL_USER              Optional fallback Gmail address for IMAP login
  GMAIL_APP_PASSWORD      Optional fallback Gmail app password for IMAP login
                          (normally supplied per-request from Dashboard -> Gmail Setup)
  IMAP_HOST               IMAP server host (default: imap.gmail.com)
  IMAP_PORT               IMAP server port (default: 993)
  IMAP_TIMEOUT_SECONDS    IMAP connect/read timeout (default: 20)
  OTP_SENDER              Email sender to filter (default: noreply@bulkmail.mponline.gov.in)
  OTP_SUBJECT             Email subject to filter (default: Forest Permit Booking OTP)
  OTP_MAX_AGE_SECONDS     Max age of email to consider (default: 180)
  OTP_POLL_TIMEOUT_SECONDS  Polling timeout (default: 35)
  OTP_POLL_INTERVAL_SECONDS Polling interval (default: 1.5)
"""

from __future__ import annotations

import asyncio
import base64
import imaplib
import ipaddress
import json
import logging
import os
import re
import time
import threading
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import Optional
from urllib.parse import urlparse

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

# ── Logging (single, production-friendly configuration) ───────────────────────
# Configure the root logger ONCE, before importing solver, so both modules share
# the same format/level and we never emit duplicate handlers.
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO").upper()
logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("safari.server")
# DEBUG controls whether internal details (tracebacks, file paths) are exposed
# over HTTP. Keep it OFF in production; logs still contain the full traceback.
DEBUG = os.getenv("DEBUG", "0").strip().lower() in ("1", "true", "yes", "on")
# DEBUG=1 implies verbose logs unless the operator set LOG_LEVEL explicitly.
if DEBUG and "LOG_LEVEL" not in os.environ:
    logging.getLogger().setLevel(logging.DEBUG)

# ── Solver (100 % of solver.py logic, in-memory API) ──────────────────────────
# Import defensively so a broken/old solver.py never takes the whole API down
# with an opaque "Internal Error". The reason is exposed via /health.
SOLVER_IMPORT_ERROR: Optional[str] = None
try:
    import solver  # noqa: E402  (must come after sys.path is set)
except Exception:
    solver = None  # type: ignore[assignment]
    SOLVER_IMPORT_ERROR = traceback.format_exc()
    logger.error("FATAL: could not import solver.py\n%s", SOLVER_IMPORT_ERROR)

# ── Configuration ──────────────────────────────────────────────────────────────
HOST = os.getenv("HOST", os.getenv("SERVER_HOST", "0.0.0.0"))
PORT = int(os.getenv("PORT", os.getenv("SERVER_PORT", "8765")))
API_BASE_URL = os.getenv("API_BASE_URL", f"http://localhost:{PORT}").rstrip("/")
_cors_raw = os.getenv("CORS_ORIGINS", "chrome-extension://*,http://localhost:*,https://forest.mponline.gov.in")
CORS_ORIGINS = [o.strip() for o in _cors_raw.split(",") if o.strip()]
MAX_IMAGE_BYTES = int(os.getenv("MAX_IMAGE_BYTES", str(8 * 1024 * 1024)))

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
IMAP_TIMEOUT_SECONDS = int(os.getenv("IMAP_TIMEOUT_SECONDS", "20"))

_otp_config_logged = False


def _log_otp_config():
    """Log OTP configuration status once (never logs the password)."""
    global _otp_config_logged
    if _otp_config_logged:
        return
    logger.info(
        "OTP config: GMAIL_USER=%s, GMAIL_APP_PASSWORD=%s, IMAP_HOST=%s, IMAP_PORT=%s, "
        "OTP_SENDER=%s, OTP_SUBJECT=%s, OTP_MAX_AGE_SECONDS=%s, "
        "OTP_POLL_TIMEOUT_SECONDS=%s, OTP_POLL_INTERVAL_SECONDS=%s",
        "set" if GMAIL_USER else "MISSING",
        "set" if GMAIL_APP_PASSWORD else "MISSING",
        IMAP_HOST, IMAP_PORT, OTP_SENDER, OTP_SUBJECT, OTP_MAX_AGE_SECONDS,
        OTP_POLL_TIMEOUT_SECONDS, OTP_POLL_INTERVAL_SECONDS,
    )
    _otp_config_logged = True

# ── Shared OTP state (legacy) ──────────────────────────────────────────────────
_state_lock = threading.Lock()
_latest_otp: dict = {"otp": None, "id": None, "timestamp": None}

# ── Thread pool for CPU-bound OCR work ────────────────────────────────────────
APP_BUILD = os.getenv("APP_BUILD", "2026-12-04-prod-1")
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
                logger.info("ThreadPoolExecutor created with %d workers", _EXECUTOR_WORKERS)
    return _executor


async def _run_cpu(func, *args):
    """Run CPU-bound work on the bounded executor (caps concurrency)."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_get_executor(), func, *args)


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

    logger.info("Pre-warming solver resources …")
    t0 = time.perf_counter()

    # Warm up OCR engines with a tiny test image
    async def warmup_ocr():
        if solver is None:
            logger.warning("Skipping OCR warmup: solver.py failed to import")
            return
        loop = asyncio.get_running_loop()
        import numpy as np
        import cv2
        test_img = np.ones((32, 100, 3), dtype=np.uint8) * 255
        _, buf = cv2.imencode(".png", test_img)
        test_b64 = base64.b64encode(buf.tobytes()).decode()

        logger.info("Warming up OCR engines...")
        await loop.run_in_executor(_executor, solver.solve_from_base64, test_b64, False)
        logger.info(
            "OCR warmup complete. Engines: tesseract=%s tesserocr=%s rapidocr=%s easyocr=%s",
            getattr(solver, "HAS_TESSERACT", None),
            getattr(solver, "HAS_TESSEROCR", None),
            getattr(solver, "HAS_RAPIDOCR", None),
            getattr(solver, "HAS_EASYOCR", None),
        )

    if os.getenv("OCR_WARMUP", "0").strip().lower() in ("1", "true", "yes"):
        try:
            await warmup_ocr()
        except Exception as e:
            logger.warning("Warmup warning (non-fatal): %s", e)
    else:
        logger.info("OCR warmup skipped (set OCR_WARMUP=1 to enable)")
        if solver is not None:
            try:
                solver.get_capabilities()
            except Exception as e:
                logger.warning("Capability check warning (non-fatal): %s", e)

    elapsed = int((time.perf_counter() - t0) * 1000)
    logger.info("Ready in %d ms — listening on http://%s:%s", elapsed, HOST, PORT)
    yield  # ← server is live here

    # Shutdown
    if _executor:
        _executor.shutdown(wait=True)
        logger.info("ThreadPoolExecutor shut down")


# ── App ────────────────────────────────────────────────────────────────────────
app = FastAPI(
    title="TATKAL SAFARI — OTP + Captcha Solver API",
    version="2.0.0",
    lifespan=lifespan,
)

def _build_cors_config(raw_origins):
    """
    Split configured origins into exact matches, glob patterns, or allow-all.

    Starlette's CORSMiddleware does NOT understand '*' inside allow_origins, so
    entries like 'chrome-extension://*' must be translated into a regex instead.
    """
    exact, patterns = [], []
    allow_all = False
    for origin in raw_origins:
        if origin == "*":
            allow_all = True
        elif "*" in origin:
            patterns.append(re.escape(origin).replace(r"\*", ".*"))
        else:
            exact.append(origin)
    regex = "^(" + "|".join(patterns) + ")$" if patterns else None
    return allow_all, exact, regex


_CORS_ALLOW_ALL, _CORS_EXACT, _CORS_REGEX = _build_cors_config(CORS_ORIGINS)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if _CORS_ALLOW_ALL else _CORS_EXACT,
    allow_origin_regex=None if _CORS_ALLOW_ALL else _CORS_REGEX,
    # Wildcard origins and credentialed requests are mutually exclusive per the
    # CORS spec (browsers reject '*' + credentials), so disable credentials then.
    allow_credentials=not _CORS_ALLOW_ALL,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def _unhandled_exception_handler(request: Request, exc: Exception):
    """Log the real traceback; only expose internals when DEBUG is enabled."""
    tb = traceback.format_exc()
    request_id = uuid.uuid4().hex[:12]
    logger.error("Unhandled error [%s] on %s: %s\n%s", request_id, request.url.path, exc, tb)
    content = {"error": "Internal Server Error", "build": APP_BUILD, "request_id": request_id}
    if DEBUG:
        content.update({
            "detail": f"{type(exc).__name__}: {exc}",
            "path": request.url.path,
            "traceback": tb.splitlines()[-25:],
        })
    return JSONResponse(status_code=500, content=content)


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


def _assert_safe_image_url(url: str) -> None:
    """Reject non-http(s) and private/loopback hosts to mitigate SSRF."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("image_url must use http or https")
    host = (parsed.hostname or "").strip()
    if not host:
        raise ValueError("image_url is missing a host")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        lowered = host.lower()
        if lowered == "localhost" or lowered.endswith(".local"):
            raise ValueError("image_url host is not allowed")
        return
    if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
        raise ValueError("image_url host is not allowed")


def _fetch_image_bytes_once(url: str) -> bytes:
    """Single-shot image fetch with a timeout and a hard size cap; raises on error."""
    _assert_safe_image_url(url)
    with requests.get(
        url,
        timeout=10,
        headers={"User-Agent": "Mozilla/5.0"},
        stream=True,
    ) as resp:
        resp.raise_for_status()
        ct = resp.headers.get("Content-Type", "")
        if not ct.startswith("image/"):
            raise ValueError(f"URL did not return an image (Content-Type: {ct})")
        declared = resp.headers.get("Content-Length")
        if declared and declared.isdigit() and int(declared) > MAX_IMAGE_BYTES:
            raise ValueError(f"Image too large (Content-Length {declared} > {MAX_IMAGE_BYTES})")
        chunks: list[bytes] = []
        total = 0
        for chunk in resp.iter_content(chunk_size=65536):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_IMAGE_BYTES:
                raise ValueError(f"Image too large (> {MAX_IMAGE_BYTES} bytes)")
            chunks.append(chunk)
        return b"".join(chunks)


def _error_result(message: str) -> dict:
    """Standard failure payload so every error path has the same shape."""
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
        "errors": [message],
        "candidates": [],
        "diagnostics": {},
    }


def _log_solve_result(result: dict, started: float):
    """Log a compact summary at INFO; the full trace only at DEBUG (less noise)."""
    elapsed = int((time.perf_counter() - started) * 1000)
    logger.info(
        "solve result ok=%s answer=%s engine=%s verified=%s errors=%s wall=%dms",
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
        logger.error("tesseract_error=%s", caps["tesseract_error"])
    for line in diag.get("trace") or []:
        logger.debug("solve trace: %s", line)
    if diag.get("hint"):
        logger.warning("solve hint: %s", diag["hint"])


def _run_solver(payload: SolveCaptchaRequest) -> dict:
    """
    CPU-bound solving — runs in a worker thread via threadpool executor.
    Priority: image_base64 > image_url.
    """
    started = time.perf_counter()
    logger.info(
        "solve request source=%s base64_len=%s has_image_url=%s page_url=%s session_hint=%s",
        "base64" if payload.image_base64 else ("url" if payload.image_url else "none"),
        len(payload.image_base64 or ""),
        bool(payload.image_url),
        payload.page_url,
        payload.session_hint,
    )

    if solver is None:
        logger.error("solver.py is not importable: %s", SOLVER_IMPORT_ERROR)
        result = _error_result("solver.py import failed on server")
        result["diagnostics"] = {"import_error": SOLVER_IMPORT_ERROR}
        return result

    if payload.image_base64:
        if len(payload.image_base64) > MAX_IMAGE_BYTES * 4 // 3 + 64:
            logger.warning("rejecting oversized base64 image (len=%d)", len(payload.image_base64))
            return _error_result(f"Image too large (max {MAX_IMAGE_BYTES} bytes)")
        result = solver.solve_from_base64(payload.image_base64)
        _log_solve_result(result, started)
        return result

    if payload.image_url:
        try:
            img_bytes = _fetch_image_bytes_once(payload.image_url)
        except Exception as exc:
            logger.error("image_url fetch failed: %s: %s", type(exc).__name__, exc)
            return _error_result(f"Image fetch error: {exc}")
        result = solver.solve_from_bytes(img_bytes)
        _log_solve_result(result, started)
        return result

    return _error_result("No image source: provide image_base64 or image_url")


# ── Routes ─────────────────────────────────────────────────────────────────────

def _solver_report() -> dict:
    """Never raises — reports solver import + capability status."""
    if solver is None:
        report = {"imported": False}
        if DEBUG:
            report["import_error"] = SOLVER_IMPORT_ERROR
        return report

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

    report = {
        "imported": True,
        "has_get_capabilities": hasattr(solver, "get_capabilities"),
        "has_tesseract": getattr(solver, "HAS_TESSERACT", None),
        "has_tesserocr": getattr(solver, "HAS_TESSEROCR", None),
        "has_rapidocr": getattr(solver, "HAS_RAPIDOCR", None),
        "has_easyocr": getattr(solver, "HAS_EASYOCR", None),
        "capabilities": caps,
        "capabilities_error": caps_error,
    }
    if DEBUG:
        report["file"] = getattr(solver, "__file__", None)
    return report


def _has_usable_ocr(caps: dict) -> bool:
    """True when at least one OCR backend can actually run."""
    if caps.get("has_tesseract_module") and not caps.get("tesseract_error"):
        return True
    return bool(caps.get("has_tesserocr") or caps.get("has_rapidocr") or caps.get("has_easyocr"))


@app.get("/")
async def root():
    """Small service index (useful for uptime checks and humans)."""
    return {
        "service": "TATKAL SAFARI API",
        "status": "ok",
        "build": APP_BUILD,
        "endpoints": ["/health", "/ready", "/diagnostics", "/solve-captcha", "/fetch-otp"],
    }


@app.get("/ready")
async def ready():
    """Readiness probe: 200 only when the solver and an OCR backend are usable."""
    report = _solver_report()
    caps = report.get("capabilities") or {}
    if not report.get("imported"):
        return JSONResponse(
            status_code=503,
            content={"status": "not_ready", "reason": "solver import failed", "build": APP_BUILD},
        )
    if not _has_usable_ocr(caps):
        content = {"status": "not_ready", "reason": "no usable OCR engine", "build": APP_BUILD}
        if DEBUG:
            content["capabilities"] = caps
        return JSONResponse(status_code=503, content=content)
    return {"status": "ready", "build": APP_BUILD}


@app.get("/health")
async def health():
    """Liveness check — always 200; reports solver import + OCR binary status."""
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
        diagnostics = {"import_error": SOLVER_IMPORT_ERROR} if DEBUG else {}
        return {
            "ok": False,
            "answer": None,
            "errors": ["solver.py import failed"],
            "diagnostics": diagnostics,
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
        result = await _run_cpu(_ocr_selftest)
    except Exception as exc:
        logger.error("diagnostics selftest crashed: %s\n%s", exc, traceback.format_exc())
        content = {
            "build": APP_BUILD,
            "selftest_ok": False,
            "error": f"{type(exc).__name__}: {exc}",
            "solver": report,
        }
        if DEBUG:
            content["traceback"] = traceback.format_exc().splitlines()[-25:]
        return JSONResponse(content=content)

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

    # Run CPU-bound work on our bounded executor so concurrent OCR requests can
    # never exhaust CPU/RAM. The executor is created lazily, so the route still
    # works on hosts that import the app without running the lifespan hook.
    result = await _run_cpu(_run_solver, payload)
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

    mail = None
    try:
        # A timeout is essential: without it a stalled IMAP server hangs the call.
        mail = imaplib.IMAP4_SSL(IMAP_HOST, IMAP_PORT, timeout=IMAP_TIMEOUT_SECONDS)
        mail.login(resolved_user, resolved_password)
        mail.select("INBOX")

        # Search for emails from sender with subject.
        # Use SINCE date for max-age filter, then filter by Date header precisely.
        import datetime
        since_date = (datetime.datetime.now() - datetime.timedelta(seconds=OTP_MAX_AGE_SECONDS)).strftime("%d-%b-%Y")
        search_criteria = f'(FROM "{OTP_SENDER}" SUBJECT "{OTP_SUBJECT}" SINCE {since_date})'

        status, messages = mail.search(None, search_criteria)
        if status != "OK":
            return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": f"IMAP search failed: {status}"}

        email_ids = messages[0].split()
        if not email_ids:
            logger.info("No emails found matching: FROM=%s SUBJECT=%s SINCE=%s", OTP_SENDER, OTP_SUBJECT, since_date)
            return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": "No matching emails found"}

        logger.debug("Found %d matching email(s) in INBOX", len(email_ids))

        import email
        from email.utils import parsedate_to_datetime

        # Iterate newest -> oldest, return the first email after since_timestamp.
        for email_id in reversed(email_ids):
            status, msg_data = mail.fetch(email_id, "(RFC822)")
            if status != "OK":
                continue

            raw_email = msg_data[0][1]
            msg = email.message_from_bytes(raw_email)

            if effective_since_ts:
                date_header = msg.get("Date")
                if date_header:
                    try:
                        email_ts = int(parsedate_to_datetime(date_header).timestamp())
                        if email_ts < effective_since_ts:
                            logger.debug(
                                "Skipping email %s: received at %s, before requested %s",
                                email_id.decode(errors="replace"), email_ts, effective_since_ts,
                            )
                            continue
                    except Exception as exc:
                        logger.debug("Could not parse email date: %s", exc)

            # Extract body text (never assume the payload is non-None)
            body = ""
            if msg.is_multipart():
                for part in msg.walk():
                    if part.get_content_type() == "text/plain":
                        body = (part.get_payload(decode=True) or b"").decode(errors="replace")
                        break
                    elif part.get_content_type() == "text/html" and not body:
                        body = (part.get_payload(decode=True) or b"").decode(errors="replace")
            else:
                body = (msg.get_payload(decode=True) or b"").decode(errors="replace")

            # Extract 6-digit OTP; e.g. "Forest Permit Booking OTP is: 123456"
            otp_match = re.search(r"(?:Forest Permit Booking OTP is:|OTP is:)\s*(\d{6})", body)
            if otp_match:
                logger.info("OTP extracted successfully (email_id=%s)", email_id.decode(errors="replace"))
                return {
                    "ok": True,
                    "otp": otp_match.group(1),
                    "id": str(uuid.uuid4()),
                    "timestamp": time.time(),
                }

            logger.debug("OTP regex did not match; body preview: %s", body[:200].replace("\n", " "))

        return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": "OTP not found in email body (regex mismatch)"}

    except Exception as exc:
        logger.warning("Gmail OTP fetch failed: %s: %s", type(exc).__name__, exc)
        return {"ok": False, "otp": None, "id": None, "timestamp": None, "error": f"{type(exc).__name__}: {exc}"}
    finally:
        if mail is not None:
            try:
                mail.close()
            except Exception:
                pass
            try:
                mail.logout()
            except Exception:
                pass


async def _poll_for_otp(
    since_timestamp: Optional[int] = None,
    skew_buffer_seconds: Optional[int] = None,
    gmail_user: Optional[str] = None,
    gmail_app_password: Optional[str] = None,
) -> dict:
    """
    Poll for OTP every OTP_POLL_INTERVAL_SECONDS up to OTP_POLL_TIMEOUT_SECONDS.
    The blocking IMAP call runs in a worker thread so it never stalls the event loop.
    Returns a dict with: ok, otp, id, timestamp, error
    """
    start_time = time.time()
    while time.time() - start_time < OTP_POLL_TIMEOUT_SECONDS:
        result = await run_in_threadpool(
            _fetch_otp_from_gmail,
            since_timestamp,
            skew_buffer_seconds,
            gmail_user,
            gmail_app_password,
        )
        if result.get("ok") and result.get("otp"):
            return result
        # Missing credentials will never resolve by waiting — fail fast.
        if "Missing GMAIL_USER" in (result.get("error") or ""):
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
            logger.debug(
                "/fetch-otp since_timestamp=%s skew_buffer_seconds=%s gmail_user=%s",
                since_timestamp, skew_buffer_seconds, "override" if gmail_user else "env",
            )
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
    result = await _poll_for_otp(since_timestamp, skew_buffer_seconds, gmail_user, gmail_app_password)
    if result.get("ok"):
        return result
    status_code = 400 if "Missing GMAIL_USER" in result.get("error", "") else 404
    return JSONResponse(content=result, status_code=status_code)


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
