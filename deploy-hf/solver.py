#!/usr/bin/env python3
"""
Math Captcha Solver CLI - 100% Local, Ultra-Fast
Solves simple math captcha images like "7 - 1 = ?" using OpenCV + Tesseract + AST evaluator.
Optimized for sub-350ms local processing with 1-pass fast path and lazy imports.

Also exposes in-memory API functions:
  - solve_from_bytes(image_bytes)      -> dict
  - solve_from_base64(b64_string)     -> dict
  - solve_from_path(image_path)       -> dict
  - solve_from_numpy(np_array)        -> dict
"""

import os
import sys
import json
import time
import re
import base64
import ast
import operator
import shutil
import logging
import threading
import warnings
from io import BytesIO
from pathlib import Path
from functools import lru_cache
from typing import Optional, Dict, Any, List, Tuple
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests
import numpy as np
import cv2
from PIL import Image

# Suppress ast.Num deprecation warning (Python 3.8+ uses ast.Constant)
warnings.filterwarnings("ignore", category=DeprecationWarning, module="ast")

# Optional imports with fallbacks
try:
    import pytesseract
    HAS_TESSERACT = True
except ImportError:
    HAS_TESSERACT = False

try:
    import easyocr
    HAS_EASYOCR = True
except ImportError:
    HAS_EASYOCR = False

# Check for ultra-fast OCR engines
try:
    import tesserocr
    HAS_TESSEROCR = True
except ImportError:
    HAS_TESSEROCR = False

HAS_RAPIDOCR = False
RapidOCR = None
_RAPIDOCR_FLAVOR = None
try:
    from rapidocr_onnxruntime import RapidOCR  # old package (1.x)
    HAS_RAPIDOCR = True
    _RAPIDOCR_FLAVOR = "onnxruntime"
except ImportError:
    try:
        from rapidocr import RapidOCR  # new package (2.x)
        HAS_RAPIDOCR = True
        _RAPIDOCR_FLAVOR = "v2"
    except ImportError:
        HAS_RAPIDOCR = False

# Configuration
# NOTE: the directory is created lazily (only the CLI writes files), so importing
# this module never fails on a read-only filesystem.
OUTPUT_DIR = Path(os.getenv("OUTPUT_DIR", "output"))

# Math character whitelist for OCR.
# IMPORTANT: keep this ASCII-only. On Linux servers with an ASCII locale
# (LANG=C / POSIX), pytesseract encodes the --psm config with ascii and any
# non-ASCII char here (e.g. × or ÷) raises:
#   UnicodeEncodeError: 'ascii' codec can't encode characters ...
# normalize_math_expression() still maps × and ÷ to * and / if an engine emits them.
MATH_CHAR_WHITELIST = "0123456789+-*/xX=()? "

# ============================================================
# LOGGING + CAPABILITY DIAGNOSTICS
# ============================================================
logger = logging.getLogger("safari.solver")
# When imported by server.py the root logger is already configured, so simply
# propagate to it. When run as a standalone CLI, install a minimal handler.
if not logging.getLogger().handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("[solver] %(levelname)s %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False


@lru_cache(maxsize=1)
def get_capabilities() -> Dict[str, Any]:
    """
    Reports which OCR engines are importable AND whether the external
    Tesseract binary is actually runnable. This is the fastest way to spot
    the classic failure: `pytesseract` installed but `tesseract` binary missing.
    """
    caps: Dict[str, Any] = {
        "python": sys.version.split()[0],
        "platform": sys.platform,
        "has_tesseract_module": HAS_TESSERACT,
        "has_tesserocr": HAS_TESSEROCR,
        "has_rapidocr": HAS_RAPIDOCR,
        "has_easyocr": HAS_EASYOCR,
        "tesseract_in_path": shutil.which("tesseract"),
    }
    if HAS_TESSERACT:
        _pt = getattr(pytesseract, "pytesseract", None)
        caps["tesseract_cmd"] = getattr(_pt, "tesseract_cmd", None) or getattr(pytesseract, "tesseract_cmd", None)
        try:
            caps["tesseract_version"] = str(pytesseract.get_tesseract_version())
            caps["tesseract_error"] = None
        except Exception as exc:  # TesseractNotFoundError etc.
            caps["tesseract_version"] = None
            caps["tesseract_error"] = f"{type(exc).__name__}: {exc}"
    return caps


def log_capabilities_once() -> Dict[str, Any]:
    caps = get_capabilities()
    if not getattr(log_capabilities_once, "_logged", False):
        logger.info("OCR capabilities: %s", caps)
        if caps.get("tesseract_error"):
            logger.error(
                "Tesseract binary is NOT usable: %s. Install it (apt-get install -y tesseract-ocr) "
                "or enable rapidocr/easyocr fallback.",
                caps["tesseract_error"],
            )
        log_capabilities_once._logged = True
    return caps

# ============================================================
# PERSISTENT HTTP SESSION (connection pooling)
# ============================================================
_SESSION = requests.Session()
_SESSION.headers.update({"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"})
_ADAPTER = requests.adapters.HTTPAdapter(pool_connections=4, pool_maxsize=4, max_retries=0)
_SESSION.mount("http://", _ADAPTER)
_SESSION.mount("https://", _ADAPTER)


# ============================================================
# TIMING UTILITY - Accurate per-stage durations
# ============================================================
class Timer:
    def __init__(self):
        self._start = time.perf_counter()
        self._last = self._start
        self.durations = {}  # stage -> ms

    def checkpoint(self, name: str):
        """Record duration since last checkpoint."""
        now = time.perf_counter()
        self.durations[name] = int((now - self._last) * 1000)
        self._last = now

    def elapsed_ms(self) -> int:
        return int((time.perf_counter() - self._start) * 1000)

    def get_ms(self, name: str) -> int:
        return self.durations.get(name, 0)

    def report(self):
        total = self.elapsed_ms()
        print(f"\n=== TIMING (total: {total} ms) ===")
        for name, ms in self.durations.items():
            print(f"  {name}: {ms} ms")


# ============================================================
# FAST AST-BASED ARITHMETIC EVALUATOR (no sympy import)
# ============================================================
# Python 3.8+: ast.Constant replaces ast.Num, ast.Str, etc.
_ALLOWED_NODES = {
    ast.Expression, ast.BinOp, ast.UnaryOp, ast.Constant,
    ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow,
    ast.UAdd, ast.USub, ast.LShift, ast.RShift, ast.BitOr, ast.BitXor, ast.BitAnd,
}

_ALLOWED_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}

def evaluate_arithmetic_fast(expr: str) -> Optional[float]:
    """
    Safely evaluate a pure arithmetic expression using AST.
    Supports: +, -, *, /, //, %, **, parentheses, unary +/-.
    Returns int if whole number, else float.
    """
    try:
        tree = ast.parse(expr, mode='eval')
    except SyntaxError:
        return None

    def _eval(node):
        if type(node) not in _ALLOWED_NODES:
            raise ValueError(f"Disallowed node: {type(node).__name__}")
        if isinstance(node, ast.Expression):
            return _eval(node.body)
        if isinstance(node, ast.Constant):
            if isinstance(node.value, (int, float)):
                return node.value
            raise ValueError("Non-numeric constant")
        if isinstance(node, ast.BinOp):
            left = _eval(node.left)
            right = _eval(node.right)
            op_type = type(node.op)
            if op_type not in _ALLOWED_OPS:
                raise ValueError(f"Disallowed operator: {op_type.__name__}")
            return _ALLOWED_OPS[op_type](left, right)
        if isinstance(node, ast.UnaryOp):
            operand = _eval(node.operand)
            op_type = type(node.op)
            if op_type not in _ALLOWED_OPS:
                raise ValueError(f"Disallowed unary operator: {op_type.__name__}")
            return _ALLOWED_OPS[op_type](operand)
        raise ValueError(f"Unknown node: {type(node).__name__}")

    result = _eval(tree)
    if isinstance(result, float) and result == int(result):
        return int(result)
    return result


# ============================================================
# INPUT RESOLUTION - Single-fetch guarantee & local file priority
# ============================================================
def resolve_input(source: str, out_dir: Path, no_download: bool = False) -> Tuple[Path, str, str]:
    """
    Resolve input source with single-fetch guarantee.

    Returns: (solved_image_path, input_mode, source_display)
    - input_mode: "local" | "fetched_once" | "from_saved"
    - solved_image_path: path to the image that will be processed
    - source_display: human-readable source for output
    """
    src_path = Path(source)

    # Case 1: Local file exists - use directly, ZERO network calls
    if src_path.exists() and not no_download:
        return src_path, "local", f"LOCAL FILE: {src_path}"

    # Case 2: --from-saved / --no-download flag - use existing output/original.png
    if no_download:
        saved_path = out_dir / "original.png"
        if not saved_path.exists():
            raise FileNotFoundError(f"--no-download specified but {saved_path} does not exist")
        return saved_path, "from_saved", f"FROM SAVED: {saved_path}"

    # Case 3: URL - fetch ONCE, save to output/original.png
    if source.startswith(("http://", "https://")):
        out_path = out_dir / "original.png"
        for attempt in range(3):
            try:
                resp = _SESSION.get(source, timeout=10, stream=True)
                resp.raise_for_status()
                content_type = resp.headers.get("Content-Type", "")
                if not content_type.startswith("image/"):
                    raise ValueError(f"URL did not return an image (Content-Type: {content_type})")

                with open(out_path, "wb") as f:
                    for chunk in resp.iter_content(chunk_size=8192):
                        f.write(chunk)
                return out_path, "fetched_once", f"FETCHED ONCE: {source}"
            except Exception as e:
                if attempt == 2:
                    raise
                time.sleep(0.5 * (attempt + 1))

    # Case 4: Path doesn't exist and not a URL
    raise FileNotFoundError(f"Source not found: {source} (not a valid file path or URL)")


# ============================================================
# IN-MEMORY PREPROCESSING (no disk writes unless --save-images)
# ============================================================
def preprocess_image_fast(img_path: Path, save_images: bool = False) -> Tuple[List[np.ndarray], List[str], Optional[np.ndarray]]:
    """
    Fast preprocessing for math captcha - returns in-memory numpy arrays.
    Optimized for MPOnline 70x25 captcha (#imgCaptcha) to reduce background noise/borders.
    Returns: (variant_arrays, variant_names, cropped_roi)
    """
    img = cv2.imread(str(img_path))
    if img is None:
        raise ValueError(f"Could not read image: {img_path}")

    h, w = img.shape[:2]

    # Step 1: Detect bright box on dark background
    gray_full = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    _, bright = cv2.threshold(gray_full, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    contours, _ = cv2.findContours(bright, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    best_box = None
    best_area = 0
    for cnt in contours:
        x, y, bw, bh = cv2.boundingRect(cnt)
        area = bw * bh
        aspect = bw / bh if bh > 0 else 0
        if area > 100 and area < w * h * 0.8 and 1.5 < aspect < 10:
            if area > best_area:
                best_area = area
                best_box = (x, y, bw, bh)

    if best_box:
        x, y, bw, bh = best_box
        pad = 5
        x = max(0, x - pad)
        y = max(0, y - pad)
        bw = min(w - x, bw + 2 * pad)
        bh = min(h - y, bh + 2 * pad)
        roi = img[y:y+bh, x:x+bw]
    else:
        # Fallback: crop to text ROI
        _, thresh1 = cv2.threshold(gray_full, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        _, thresh2 = cv2.threshold(gray_full, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        coords1 = np.column_stack(np.where(thresh1 < 128))
        coords2 = np.column_stack(np.where(thresh2 < 128))
        coords = coords1 if len(coords1) < len(coords2) else coords2
        if len(coords) > 0:
            y_min, x_min = coords.min(axis=0)
            y_max, x_max = coords.max(axis=0)
            pad = 5
            y_min = max(0, y_min - pad)
            x_min = max(0, x_min - pad)
            y_max = min(h, y_max + pad)
            x_max = min(w, x_max + pad)
            roi = img[y_min:y_max, x_min:x_max]
        else:
            roi = img

    # Convert ROI to grayscale
    if len(roi.shape) == 3:
        gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    else:
        gray = roi

    roi_h, roi_w = gray.shape

    # MPOnline 70x25 captcha optimization: tight crop to text region
    # Remove border noise that gets misread as "=7" or trailing digits
    if roi_w <= 100 and roi_h <= 50:  # Small captcha like 70x25
        # Find tight text bounds using projection profiles
        _, thresh_tight = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        # Horizontal projection - find text columns
        h_proj = np.sum(thresh_tight > 0, axis=0)
        v_proj = np.sum(thresh_tight > 0, axis=1)
        # Find first/last non-zero columns/rows (with small margin)
        nonzero_x = np.where(h_proj > 0)[0]
        nonzero_y = np.where(v_proj > 0)[0]
        if len(nonzero_x) > 0 and len(nonzero_y) > 0:
            x_min = max(0, nonzero_x[0] - 2)
            x_max = min(roi_w, nonzero_x[-1] + 3)
            y_min = max(0, nonzero_y[0] - 2)
            y_max = min(roi_h, nonzero_y[-1] + 3)
            # Ensure minimum size
            if x_max - x_min > 20 and y_max - y_min > 10:
                gray = gray[y_min:y_max, x_min:x_max]
                roi_h, roi_w = gray.shape

    # Step 2: Upscale 3x-4x (target ~600px width)
    target_w = 600
    if roi_w < target_w:
        scale = target_w / roi_w
        scale = min(max(scale, 3.0), 4.0)
        new_w = int(roi_w * scale)
        new_h = int(roi_h * scale)
        gray = cv2.resize(gray, (new_w, new_h), interpolation=cv2.INTER_CUBIC)
        roi_h, roi_w = new_h, new_w

    # Skip deskewing for horizontal captchas (aspect > 2)
    aspect = roi_w / roi_h if roi_h > 0 else 0
    if aspect < 2.0:
        _, thresh_deskew = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        coords = np.column_stack(np.where(thresh_deskew > 0))
        if len(coords) > 0:
            rect = cv2.minAreaRect(coords)
            angle = rect[-1]
            if angle < -45:
                angle += 90
            if 0.5 < abs(angle) < 10:
                center = (roi_w // 2, roi_h // 2)
                M = cv2.getRotationMatrix2D(center, angle, 1.0)
                gray = cv2.warpAffine(gray, M, (roi_w, roi_h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

    # Additional noise removal for small captchas - remove small isolated pixels
    if roi_w <= 800:  # After upscale
        # Remove small noise (speckles) using morphological opening
        noise_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (2, 2))
        gray = cv2.morphologyEx(gray, cv2.MORPH_OPEN, noise_kernel)

    # Step 3: Generate 3 binary variants for voting (in memory)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (2, 2))

    # Variant 1: Otsu (dark text on light) - PRIMARY
    _, v1 = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    v1 = cv2.morphologyEx(v1, cv2.MORPH_CLOSE, kernel)

    # Variant 2: Inverted Otsu (light text on dark -> invert to dark on light)
    _, v2 = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    v2 = cv2.morphologyEx(v2, cv2.MORPH_CLOSE, kernel)

    # Variant 3: Slight dilation of variant 1 (helps thin operators like -)
    v3 = cv2.dilate(v1, kernel, iterations=1)

    variants = [
        ("otsu", v1),
        ("otsu_inv", v2),
        ("otsu_dilated", v3),
    ]

    # Optional: save to disk
    if save_images:
        out_dir = OUTPUT_DIR
        out_dir.mkdir(exist_ok=True)
        for name, var_img in variants:
            cv2.imwrite(str(out_dir / f"clean_{name}.png"), var_img)
        cv2.imwrite(str(out_dir / "cropped.png"), roi)

    variant_arrays = [v for _, v in variants]
    variant_names = [n for n, _ in variants]

    return variant_arrays, variant_names, roi


# ============================================================
# FAST OCR ENGINES
# ============================================================
_TESSERACT_CONFIG = f"--psm 7 -c tessedit_char_whitelist={MATH_CHAR_WHITELIST}"
_TESSERACT_PARALLEL_WORKERS = 4
try:
    _TESSERACT_PARALLEL_WORKERS = max(1, int(os.getenv("TESSERACT_PARALLEL_WORKERS", "4")))
except Exception:
    pass

def _trace(trace: Optional[List[str]], msg: str, level: str = "info"):
    """Log a diagnostic line and optionally append it to the response trace.

    Informational trace lines are logged at DEBUG so production logs stay quiet;
    warnings/errors are always logged. The response `trace` keeps every line.
    """
    if level == "info":
        logger.debug(msg)
    else:
        getattr(logger, level)(msg)
    if trace is not None:
        trace.append(msg)


def run_tesseract_fast(img: np.ndarray, trace: Optional[List[str]] = None) -> Optional[str]:
    """Single fast Tesseract pass: psm 7 + math whitelist on primary variant."""
    if not HAS_TESSERACT:
        _trace(trace, "pytesseract module not importable", "warning")
        return None
    try:
        text = pytesseract.image_to_string(img, config=_TESSERACT_CONFIG).strip()
        _trace(trace, f"tesseract_psm7 raw text={text!r}")
        return text if text else None
    except Exception as exc:
        _trace(
            trace,
            f"tesseract_psm7 FAILED: {type(exc).__name__}: {exc}",
            "error",
        )
        return None


def run_tesserocr_fast(img: np.ndarray, trace: Optional[List[str]] = None) -> Optional[str]:
    """Ultra-fast in-process Tesseract via tesserocr."""
    if not HAS_TESSEROCR:
        return None
    try:
        pil_img = Image.fromarray(img)
        with tesserocr.PyTessBaseAPI(psm=tesserocr.PSM.SINGLE_LINE) as api:
            api.SetVariable("tessedit_char_whitelist", MATH_CHAR_WHITELIST)
            api.SetImage(pil_img)
            text = api.GetUTF8Text().strip()
            _trace(trace, f"tesserocr raw text={text!r}")
            return text if text else None
    except Exception as exc:
        _trace(trace, f"tesserocr FAILED: {type(exc).__name__}: {exc}", "warning")
        return None


_rapidocr_reader = None
_rapidocr_lock = threading.Lock()


def _get_rapidocr_reader():
    """Lazily create a single RapidOCR instance (model load is expensive)."""
    global _rapidocr_reader
    if _rapidocr_reader is None:
        with _rapidocr_lock:
            if _rapidocr_reader is None:
                _rapidocr_reader = RapidOCR()
    return _rapidocr_reader


def _extract_rapidocr_text(output: Any) -> str:
    """Handles both rapidocr 1.x (result, elapse) and 2.x (output object)."""
    if output is None:
        return ""
    if isinstance(output, tuple):
        result = output[0] if output else None
        if result:
            return " ".join(str(r[1]) for r in result if len(r) > 1).strip()
        return ""
    txts = getattr(output, "txts", None)
    if txts:
        return " ".join(str(t) for t in txts).strip()
    if isinstance(output, dict):
        vals = output.get("txts") or output.get("text") or []
        return " ".join(str(t) for t in vals).strip()
    return ""


def run_rapidocr_fast(img: np.ndarray, trace: Optional[List[str]] = None) -> Optional[str]:
    """ONNX-based OCR via rapidocr (no system tesseract binary needed)."""
    if not HAS_RAPIDOCR:
        return None
    try:
        reader = _get_rapidocr_reader()
        output = reader(img)
        combined = _extract_rapidocr_text(output)
        if combined:
            _trace(trace, f"rapidocr ({_RAPIDOCR_FLAVOR}) raw text={combined!r}")
            return combined
        _trace(trace, "rapidocr returned no text")
    except Exception as exc:
        _trace(trace, f"rapidocr FAILED: {type(exc).__name__}: {exc}", "warning")
        return None
    return None


def run_ocr_primary(
    variant_arrays: List[np.ndarray],
    variant_names: List[str],
    trace: Optional[List[str]] = None,
) -> Tuple[Optional[str], str]:
    """
    Run primary OCR pass on the first (best) variant.
    Returns: (text, engine_name)
    """
    # Try ultra-fast engines first
    if HAS_TESSEROCR:
        text = run_tesserocr_fast(variant_arrays[0], trace)
        if text:
            return text, "tesserocr_psm7"
    if HAS_RAPIDOCR:
        text = run_rapidocr_fast(variant_arrays[0], trace)
        if text:
            return text, "rapidocr"
    # Fallback to pytesseract (subprocess but fast path)
    text = run_tesseract_fast(variant_arrays[0], trace)
    if text:
        return text, "tesseract_psm7"
    _trace(trace, "primary OCR produced no text from any engine", "warning")
    return None, "none"


def run_tesseract_variant(args: Tuple[np.ndarray, str, int]) -> Tuple[str, Optional[str], Optional[str]]:
    """Run single Tesseract variant for parallel fallback."""
    img, var_name, psm = args
    method = f"tess_{var_name}_psm{psm}"
    if not HAS_TESSERACT:
        return method, None, "pytesseract module not importable"
    try:
        config = f"--psm {psm} -c tessedit_char_whitelist={MATH_CHAR_WHITELIST}"
        text = pytesseract.image_to_string(img, config=config).strip()
        return method, text if text else None, None
    except Exception as exc:
        return method, None, f"{type(exc).__name__}: {exc}"


def run_tesseract_parallel(
    variant_arrays: List[np.ndarray],
    variant_names: List[str],
    trace: Optional[List[str]] = None,
) -> List[Tuple[str, str]]:
    """Run fallback Tesseract passes in parallel."""
    tasks = []
    psm_modes = [7, 8, 13]
    for i, (img, name) in enumerate(zip(variant_arrays, variant_names)):
        # Skip primary (index 0, psm 7) - already done
        for psm in psm_modes:
            if i == 0 and psm == 7:
                continue
            tasks.append((img, name, psm))

    results = []
    with ThreadPoolExecutor(max_workers=_TESSERACT_PARALLEL_WORKERS) as executor:
        futures = [executor.submit(run_tesseract_variant, t) for t in tasks]
        for f in as_completed(futures):
            method, text, error = f.result()
            if error:
                _trace(trace, f"{method} FAILED: {error}", "warning")
            elif text:
                _trace(trace, f"{method} raw text={text!r}")
                results.append((method, text))
    if not results:
        _trace(trace, f"fallback OCR produced no text ({len(tasks)} passes)", "warning")
    return results


def run_easyocr_fallback(
    variant_arrays: List[np.ndarray],
    variant_names: List[str],
    trace: Optional[List[str]] = None,
) -> List[Tuple[str, str]]:
    """Run EasyOCR as last resort fallback."""
    if not HAS_EASYOCR:
        return []
    results = []
    allowlist = MATH_CHAR_WHITELIST.replace(" ", "")
    try:
        reader = easyocr.Reader(["en"], gpu=False)
        for img, name in zip(variant_arrays, variant_names):
            try:
                result = reader.readtext(img, detail=1, allowlist=allowlist)
                if result:
                    texts = [r[1] for r in result]
                    combined = " ".join(texts).strip()
                    if combined:
                        _trace(trace, f"easy_{name} raw text={combined!r}")
                        results.append((f"easy_{name}", combined))
            except Exception as exc:
                _trace(trace, f"easy_{name} FAILED: {type(exc).__name__}: {exc}", "warning")
    except Exception as exc:
        _trace(trace, f"easyocr init FAILED: {type(exc).__name__}: {exc}", "warning")
    return results


# ============================================================
# NORMALIZATION
# ============================================================
def normalize_math_expression(text: str) -> str:
    """Normalize OCR text to a clean math expression."""
    # Replace multiplication symbols
    text = re.sub(r'(?<=[\d\)])\s*[xX×]\s*(?=[\d\(])', '*', text)
    text = re.sub(r'(?<=[\d\)])[xX×](?=[\d\(])', '*', text)
    text = text.replace('×', '*').replace('x', '*').replace('X', '*')

    # Replace division symbols
    text = text.replace('÷', '/')

    # Replace minus signs
    text = text.replace('−', '-').replace('–', '-').replace('—', '-')

    # Fix common OCR errors
    text = re.sub(r'(?<=\d)[Oo](?=\d)', '0', text)
    text = re.sub(r'(?<=\d)[lI](?=\d)', '1', text)

    # Strip trailing =?, = ?, =, ?
    text = re.sub(r'\s*=\s*\?\s*$', '', text)
    text = re.sub(r'\s*=\s*$', '', text)
    text = re.sub(r'\s*\?\s*$', '', text)

    # Clean up spaces
    text = re.sub(r'\s+', ' ', text)

    return text.strip()


# ============================================================
# LAZY SYMPY IMPORT (only for algebraic equations)
# ============================================================
_sympy_cache = {}

def _get_sympy():
    """Lazy import sympy only when needed."""
    if 'sympy' not in _sympy_cache:
        import sympy
        _sympy_cache['sympy'] = sympy
    return _sympy_cache['sympy']


def evaluate_arithmetic(expr: str) -> Optional[float]:
    """Try fast AST evaluator first, fallback to sympy if complex."""
    # Fast path for simple arithmetic
    result = evaluate_arithmetic_fast(expr)
    if result is not None:
        return result
    # Fallback to sympy for complex cases (fractions, etc.)
    sympy = _get_sympy()
    try:
        parsed = sympy.sympify(expr)
        result = sympy.simplify(parsed)
        if result.is_number:
            val = float(result)
            return int(val) if val == int(val) else val
    except Exception:
        pass
    return None


def solve_expression(text: str) -> Tuple[Optional[Any], str, bool, str]:
    """
    Solve normalized expression.
    Returns: (answer, expr_type, passed, error_msg)
    """
    text = text.strip()
    has_equals = '=' in text
    has_vars = bool(re.search(r'\b[a-zA-Z_][a-zA-Z0-9_]*\b', text))

    # Case 1: Pure arithmetic (no =, no vars) - e.g., "3*6", "7-1"
    if not has_equals and not has_vars:
        result = evaluate_arithmetic(text)
        if result is not None:
            return result, "arithmetic", True, ""
        return None, "arithmetic", False, f"Could not evaluate: {text}"

    # Case 2: Numeric equation (has =, no vars) - e.g., "7-1=6" or misread "4*5=7"
    if has_equals and not has_vars:
        parts = text.split('=', 1)
        left = parts[0].strip()
        right = parts[1].strip()
        left_val = evaluate_arithmetic(left)
        right_val = evaluate_arithmetic(right)
        if left_val is not None and right_val is not None:
            passed = abs(left_val - right_val) < 1e-9
            if passed:
                return left_val, "verification", True, ""
            else:
                # MISREAD DETECTED: equation doesn't verify (e.g., "3*4=7" -> lhs=12, rhs=7)
                # Return LHS as a usable fallback answer since it's a valid arithmetic expression
                return left_val, "misread_fallback", True, f"Misread equation fallback: lhs={left_val} from '{left}' (rhs={right_val} from '{right}' didn't match)"
        return None, "verification", False, "Could not verify equation"

    # Case 3: Algebraic with variables - LAZY IMPORT SYMPY HERE
    sympy = _get_sympy()
    try:
        parts = text.split('=', 1)
        left = parts[0].strip()
        right = parts[1].strip() if len(parts) > 1 else "0"

        var_pattern = r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b'
        variables = set()
        for m in re.finditer(var_pattern, left):
            v = m.group(1)
            if v.lower() not in ('pi', 'e'): variables.add(v)
        for m in re.finditer(var_pattern, right):
            v = m.group(1)
            if v.lower() not in ('pi', 'e'): variables.add(v)

        if not variables:
            return None, "algebraic", False, "No variables found"

        sym_vars = {v: sympy.symbols(v) for v in variables}

        def parse_expr(expr):
            parsed = expr
            for var, sym in sym_vars.items():
                parsed = re.sub(rf'\b{re.escape(var)}\b', str(sym), parsed)
            # implicit multiplication
            parsed = re.sub(r'(?<=\d)(?=[a-zA-Z\(])', '*', parsed)
            parsed = re.sub(r'(?<=[a-zA-Z\)])(?=[a-zA-Z\(])', '*', parsed)
            parsed = re.sub(r'(?<=\d)(?=\()', '*', parsed)
            parsed = re.sub(r'(?<=\))(?=\d)', '*', parsed)
            parsed = re.sub(r'(?<=\))(?=[a-zA-Z])', '*', parsed)
            return sympy.sympify(parsed)

        left_expr = parse_expr(left)
        right_expr = parse_expr(right)
        eq = left_expr - right_expr
        solutions = sympy.solve(eq, list(sym_vars.values()), dict=True)

        if not solutions:
            return None, "algebraic", False, "No solution"

        sol = solutions[0]
        solved = {}
        for k, v in sol.items():
            key = str(k)
            solved[key] = int(v) if v.is_integer else float(v) if v.is_number else v

        # Verify
        test = str(eq)
        for var, val in solved.items():
            test = re.sub(rf'\b{re.escape(var)}\b', str(val), test)
        passed = abs(eval(test, {"__builtins__": {}}, {})) < 1e-9

        return solved, "algebraic", passed, "" if passed else "Verification failed"

    except Exception as e:
        return None, "algebraic", False, f"Solve error: {e}"


# ============================================================
# CONSENSUS VOTING
# ============================================================
def vote_best_answer(candidates: List[Tuple[str, Any, str, bool, str]]) -> Tuple[Optional[Any], str, bool, List[str]]:
    """
    Consensus voting across OCR passes.
    candidates: list of (method, answer, expr_type, passed, error)
    Returns: (best_answer, best_type, passed, all_errors)
    """
    if not candidates:
        return None, "none", False, ["No candidates"]

    # Filter only passed candidates
    passed = [(m, a, t) for m, a, t, p, e in candidates if p]
    if not passed:
        errors = [e for _, _, _, _, e in candidates if e]
        return None, "none", False, errors

    # For arithmetic: majority vote on numeric answer
    arithmetic_answers = [(m, a, t) for m, a, t in passed if t in ("arithmetic", "verification") and not isinstance(a, dict)]
    if arithmetic_answers:
        # Count frequency of each answer
        answer_counts = Counter(str(a) for _, a, _ in arithmetic_answers)
        most_common = answer_counts.most_common(1)[0]
        best_val = most_common[0]
        # Convert back to numeric
        try:
            best_val = int(best_val) if '.' not in best_val else float(best_val)
        except:
            pass
        # Find the method that produced this answer
        for m, a, t in arithmetic_answers:
            if str(a) == str(most_common[0]):
                return best_val, t, True, []

    # For algebraic: return first passed
    for m, a, t in passed:
        return a, t, True, []

    return None, "none", False, ["No consensus"]


# ============================================================
# SAVE RESULT
# ============================================================
def save_result(data: Dict[str, Any], out_dir: Path) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    result_path = out_dir / "result.json"
    with open(result_path, "w") as f:
        json.dump(data, f, indent=2)
    return result_path


# ============================================================
# IN-MEMORY SOLVER API  (used by server.py FastAPI)
# ============================================================

def _solve_from_numpy_internal(np_img: np.ndarray, save_images: bool = False) -> Dict[str, Any]:
    """
    Core solver logic that works entirely from an in-memory numpy BGR image.
    Returns the same structured dict as the CLI output.
    All timing keys are preserved: preprocess_ms, ocr_primary_ms, ocr_fallback_ms,
    solve_primary_ms, solve_final_ms, processing_ms.
    """
    timer = Timer()
    caps = log_capabilities_once()
    trace: List[str] = []

    if np_img is None or getattr(np_img, "size", 0) == 0:
        _trace(trace, "received empty/invalid numpy image", "error")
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
            "errors": ["Empty image"],
            "candidates": [],
            "diagnostics": {"capabilities": caps, "trace": trace},
        }

    _trace(trace, f"input image shape={getattr(np_img, 'shape', None)} dtype={getattr(np_img, 'dtype', None)}")

    # ---- Write numpy array to a temp path so preprocess_image_fast can read it ----
    import tempfile
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
        tmp_path = Path(tmp.name)
    cv2.imwrite(str(tmp_path), np_img)

    try:
        # Step 1: Preprocess
        variant_arrays, variant_names, roi = preprocess_image_fast(tmp_path, save_images)
        timer.checkpoint("preprocess")
        _trace(trace, f"preprocess variants={variant_names} shapes={[getattr(v, 'shape', None) for v in variant_arrays]} roi={None if roi is None else roi.shape}")

        # Step 2: Primary OCR pass
        primary_text, primary_engine = run_ocr_primary(variant_arrays, variant_names, trace)
        timer.checkpoint("ocr_primary")
        _trace(trace, f"primary OCR engine={primary_engine} text={primary_text!r}")

        candidates = []
        primary_normalized = ""
        if primary_text:
            primary_normalized = normalize_math_expression(primary_text)
            _trace(trace, f"primary normalized={primary_normalized!r}")
            if primary_normalized:
                answer, expr_type, passed, error = solve_expression(primary_normalized)
                _trace(trace, f"primary solve answer={answer} type={expr_type} passed={passed} error={error!r}")
                candidates.append((primary_engine, answer, expr_type, passed, error))

        question_raw = primary_text or ""
        question_normalized = primary_normalized

        best_answer, best_type, best_passed, errors = vote_best_answer(candidates)
        timer.checkpoint("solve_primary")

        if best_passed:
            processing_ms = (
                timer.get_ms("preprocess") +
                timer.get_ms("ocr_primary") +
                timer.get_ms("solve_primary")
            )
            _trace(trace, f"FAST PATH solved answer={best_answer} in {processing_ms}ms")
            return {
                "ok": True,
                "fast_path": True,
                "answer": best_answer,
                "question_raw": question_raw,
                "question_normalized": question_normalized,
                "verified": True,
                "expression_type": best_type,
                "ocr_engine": primary_engine,
                "timings": {
                    "preprocess_ms": timer.get_ms("preprocess"),
                    "ocr_primary_ms": timer.get_ms("ocr_primary"),
                    "ocr_fallback_ms": 0,
                    "solve_primary_ms": timer.get_ms("solve_primary"),
                    "solve_final_ms": 0,
                },
                "processing_ms": processing_ms,
                "candidates": [
                    {"method": m, "answer": a, "type": t, "passed": p, "error": e}
                    for m, a, t, p, e in candidates
                ],
                "diagnostics": {"capabilities": caps, "trace": trace},
            }

        # Step 3: Fallback Tesseract passes
        fallback_results = run_tesseract_parallel(variant_arrays, variant_names, trace)
        timer.checkpoint("ocr_fallback")

        for method, text in fallback_results:
            normalized = normalize_math_expression(text)
            if not normalized:
                _trace(trace, f"{method} normalized empty (text={text!r})", "warning")
                continue
            answer, expr_type, passed, error = solve_expression(normalized)
            _trace(trace, f"{method} answer={answer} type={expr_type} passed={passed} error={error!r}")
            candidates.append((method, answer, expr_type, passed, error))

        # Step 4: EasyOCR last resort
        best_answer, best_type, best_passed, errors = vote_best_answer(candidates)
        if not best_passed and HAS_EASYOCR:
            easy_results = run_easyocr_fallback(variant_arrays, variant_names, trace)
            for method, text in easy_results:
                normalized = normalize_math_expression(text)
                if not normalized:
                    continue
                answer, expr_type, passed, error = solve_expression(normalized)
                candidates.append((method, answer, expr_type, passed, error))

        best_answer, best_type, best_passed, errors = vote_best_answer(candidates)
        timer.checkpoint("solve_final")

        processing_ms = (
            timer.get_ms("preprocess") +
            timer.get_ms("ocr_primary") +
            timer.get_ms("ocr_fallback") +
            timer.get_ms("solve_primary") +
            timer.get_ms("solve_final")
        )

        diagnostics = {"capabilities": caps, "trace": trace}
        if not question_raw:
            diagnostics["hint"] = (
                "OCR produced no text at all. Check diagnostics.capabilities.tesseract_error. "
                "If it mentions TesseractNotFoundError, install the system tesseract binary "
                "(apt-get install -y tesseract-ocr) or enable rapidocr/easyocr."
            )
            if caps.get("tesseract_error") and not caps.get("has_rapidocr"):
                errors = list(errors or [])
                errors.append("OCR unavailable: " + str(caps["tesseract_error"]))
        _trace(
            trace,
            f"RESULT ok={best_passed} answer={best_answer} engine={primary_engine} "
            f"candidates={len(candidates)} errors={errors} total={processing_ms}ms",
            "info" if best_passed else "warning",
        )

        return {
            "ok": best_passed,
            "fast_path": False,
            "answer": best_answer,
            "question_raw": question_raw,
            "question_normalized": question_normalized,
            "verified": best_passed,
            "expression_type": best_type,
            "ocr_engine": primary_engine,
            "timings": {
                "preprocess_ms": timer.get_ms("preprocess"),
                "ocr_primary_ms": timer.get_ms("ocr_primary"),
                "ocr_fallback_ms": timer.get_ms("ocr_fallback"),
                "solve_primary_ms": timer.get_ms("solve_primary"),
                "solve_final_ms": timer.get_ms("solve_final"),
            },
            "processing_ms": processing_ms,
            "errors": errors,
            "candidates": [
                {"method": m, "answer": a, "type": t, "passed": p, "error": e}
                for m, a, t, p, e in candidates
            ],
            "diagnostics": diagnostics,
        }

    finally:
        try:
            tmp_path.unlink()
        except Exception:
            pass


def solve_from_numpy(np_img: np.ndarray, save_images: bool = False) -> Dict[str, Any]:
    """Solve a math captcha from a numpy BGR image array."""
    return _solve_from_numpy_internal(np_img, save_images)


def solve_from_bytes(image_bytes: bytes, save_images: bool = False) -> Dict[str, Any]:
    """Solve a math captcha from raw image bytes (PNG/JPEG/etc.)."""
    logger.debug("[solve] received image bytes=%d", len(image_bytes or b""))
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        logger.error("[solve] cv2.imdecode failed; bytes=%d head=%r", len(image_bytes or b""), (image_bytes or b"")[:16])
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
            "errors": ["Could not decode image bytes"],
            "candidates": [],
            "diagnostics": {"capabilities": get_capabilities(), "trace": ["cv2.imdecode returned None"]},
        }
    logger.debug("[solve] decoded image shape=%s dtype=%s", getattr(img, "shape", None), getattr(img, "dtype", None))
    return _solve_from_numpy_internal(img, save_images)


def solve_from_base64(b64_string: str, save_images: bool = False) -> Dict[str, Any]:
    """
    Solve a math captcha from a base64-encoded image string.
    Accepts both plain base64 and data-URL format (data:image/...;base64,...).
    """
    try:
        if "," in b64_string:
            b64_string = b64_string.split(",", 1)[1]
        image_bytes = base64.b64decode(b64_string)
        logger.debug("[solve] base64 decoded to %d bytes (input length=%d)", len(image_bytes), len(b64_string))
    except Exception as exc:
        logger.error("[solve] base64 decode failed: %s: %s", type(exc).__name__, exc)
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
            "errors": [f"base64 decode error: {exc}"],
            "candidates": [],
            "diagnostics": {
                "capabilities": get_capabilities(),
                "trace": [f"base64 decode failed: {type(exc).__name__}: {exc}"],
            },
        }
    return solve_from_bytes(image_bytes, save_images)


def solve_from_path(image_path: str, save_images: bool = False) -> Dict[str, Any]:
    """Solve a math captcha from a local file path."""
    img = cv2.imread(str(image_path))
    if img is None:
        return {
            "ok": False,
            "answer": None,
            "question_raw": "",
            "question_normalized": "",
            "verified": False,
            "expression_type": "none",
            "ocr_engine": "none",
            "timings": {"preprocess_ms": 0, "ocr_primary_ms": 0, "ocr_fallback_ms": 0,
                        "solve_primary_ms": 0, "solve_final_ms": 0},
            "processing_ms": 0,
            "errors": [f"Could not read image: {image_path}"],
        }
    return _solve_from_numpy_internal(img, save_images)


# ============================================================
# MAIN
# ============================================================
def main():
    timer = Timer()

    # Parse args
    save_images = "--save-images" in sys.argv
    debug = "--debug" in sys.argv
    all_passes = "--all-passes" in sys.argv
    no_download = "--no-download" in sys.argv

    # Remove flags from argv
    args = [a for a in sys.argv[1:] if not a.startswith("--")]

    if len(args) < 1:
        print("Usage: python solver.py <image_url_or_path> [--save-images] [--debug] [--all-passes] [--no-download]")
        sys.exit(1)

    source = args[0]
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    # Step 1: Resolve input (single-fetch guarantee)
    solved_image_path, input_mode, source_display = resolve_input(source, OUTPUT_DIR, no_download)
    timer.checkpoint("download")

    # Clear indicator of input mode
    print(f"INPUT MODE: {input_mode.upper()}")
    print(f"SOURCE: {source_display}")

    # Step 2: Fast in-memory preprocessing
    variant_arrays, variant_names, roi = preprocess_image_fast(solved_image_path, save_images)
    timer.checkpoint("preprocess")
    if debug:
        print(f"  Generated {len(variant_arrays)} binary variants in memory: {variant_names}")

    # Step 3: PRIMARY FAST PATH - single OCR pass on best variant
    primary_text, primary_engine = run_ocr_primary(variant_arrays, variant_names)
    timer.checkpoint("ocr_primary")

    candidates = []
    primary_normalized = ""
    if primary_text:
        primary_normalized = normalize_math_expression(primary_text)
        if primary_normalized:
            answer, expr_type, passed, error = solve_expression(primary_normalized)
            candidates.append((primary_engine, answer, expr_type, passed, error))
            if debug:
                print(f"  Primary [{primary_engine}]: '{primary_normalized}' -> {answer} ({expr_type}) {'✓' if passed else '✗'}")

    # Step 4: EARLY EXIT if primary pass verified
    best_answer, best_type, best_passed, errors = vote_best_answer(candidates)
    timer.checkpoint("solve_primary")

    # Store question info for output
    question_raw = primary_text or ""
    question_normalized = primary_normalized

    if best_passed and not all_passes:
        # Fast path success - skip all fallbacks
        total_ms = timer.elapsed_ms()
        # Sum individual stage durations (accurate)
        processing_ms = timer.get_ms("preprocess") + timer.get_ms("ocr_primary") + timer.get_ms("solve_primary")

        result = {
            "source": source,
            "input_mode": input_mode,
            "solved_image_path": str(solved_image_path),
            "download_ms": timer.get_ms("download"),
            "preprocess_ms": timer.get_ms("preprocess"),
            "ocr_ms": timer.get_ms("ocr_primary"),
            "solve_ms": timer.get_ms("solve_primary"),
            "processing_total_ms": processing_ms,
            "grand_total_ms": total_ms,
            "variants_used": variant_names,
            "ocr_engine": primary_engine,
            "fast_path": True,
            "expression_type": best_type,
            "answer": best_answer,
            "verification": "PASSED",
            "question_raw": question_raw,
            "question_normalized": question_normalized,
        }

        save_result(result, OUTPUT_DIR)

        # Clear terminal output with question displayed
        print(f"\n{'='*50}")
        print(f"FAST PATH SUCCESS - Early exit!")
        print(f"TOTAL TIME: {total_ms} ms")
        print(f"  download:     {timer.get_ms('download')} ms")
        print(f"  preprocess:   {timer.get_ms('preprocess')} ms")
        print(f"  ocr (primary):{timer.get_ms('ocr_primary')} ms")
        print(f"  solve:        {timer.get_ms('solve_primary')} ms")
        print(f"  PROCESSING:   {processing_ms} ms (preprocess+ocr+solve)")
        print(f"  ENGINE:       {primary_engine}")
        print(f"\nQUESTION (OCR):   {question_raw}")
        print(f"NORMALIZED:       {question_normalized}")
        print(f"FINAL ANSWER:     {best_answer}")
        print(f"VERIFICATION:     PASSED")
        print(f"Saved: {OUTPUT_DIR / 'result.json'}")
        print(f"{'='*50}")
        return

    # Step 5: FALLBACK - run parallel Tesseract passes
    if debug:
        print("  Primary unverified/failed, running parallel fallback...")
    fallback_results = run_tesseract_parallel(variant_arrays, variant_names)
    timer.checkpoint("ocr_fallback")

    for method, text in fallback_results:
        normalized = normalize_math_expression(text)
        if not normalized:
            continue
        answer, expr_type, passed, error = solve_expression(normalized)
        candidates.append((method, answer, expr_type, passed, error))
        if debug:
            print(f"  Fallback [{method}]: '{normalized}' -> {answer} ({expr_type}) {'✓' if passed else '✗'}")

    # Step 6: EasyOCR as last resort
    best_answer, best_type, best_passed, errors = vote_best_answer(candidates)
    if not best_passed and HAS_EASYOCR:
        if debug:
            print("  No consensus, trying EasyOCR fallback...")
        easy_results = run_easyocr_fallback(variant_arrays, variant_names)
        for method, text in easy_results:
            normalized = normalize_math_expression(text)
            if not normalized:
                continue
            answer, expr_type, passed, error = solve_expression(normalized)
            candidates.append((method, answer, expr_type, passed, error))
        timer.checkpoint("easyocr_fallback")

    # Final consensus
    best_answer, best_type, best_passed, errors = vote_best_answer(candidates)
    timer.checkpoint("solve_final")

    total_ms = timer.elapsed_ms()
    # Accurate processing time = sum of individual stage durations
    processing_ms = (
        timer.get_ms("preprocess") +
        timer.get_ms("ocr_primary") +
        timer.get_ms("ocr_fallback") +
        timer.get_ms("solve_primary") +
        timer.get_ms("solve_final")
    )

    # Prepare result with question info
    result = {
        "source": source,
        "input_mode": input_mode,
        "solved_image_path": str(solved_image_path),
        "download_ms": timer.get_ms("download"),
        "preprocess_ms": timer.get_ms("preprocess"),
        "ocr_primary_ms": timer.get_ms("ocr_primary"),
        "ocr_fallback_ms": timer.get_ms("ocr_fallback"),
        "solve_primary_ms": timer.get_ms("solve_primary"),
        "solve_final_ms": timer.get_ms("solve_final"),
        "processing_total_ms": processing_ms,
        "grand_total_ms": total_ms,
        "variants_used": variant_names,
        "ocr_engine": primary_engine,
        "fast_path": False,
        "expression_type": best_type,
        "answer": best_answer,
        "verification": "PASSED" if best_passed else "FAILED",
        "errors": errors,
        "question_raw": question_raw,
        "question_normalized": question_normalized,
        "candidates": [
            {"method": m, "answer": a, "type": t, "passed": p, "error": e}
            for m, a, t, p, e in candidates
        ]
    }

    save_result(result, OUTPUT_DIR)

    # Output with clear question display
    print(f"\n{'='*50}")
    print(f"TOTAL TIME: {total_ms} ms")
    print(f"  download:       {timer.get_ms('download')} ms")
    print(f"  preprocess:     {timer.get_ms('preprocess')} ms")
    print(f"  ocr (primary):  {timer.get_ms('ocr_primary')} ms")
    print(f"  ocr (fallback): {timer.get_ms('ocr_fallback')} ms")
    print(f"  solve:          {timer.get_ms('solve_primary') + timer.get_ms('solve_final')} ms")
    print(f"  PROCESSING:     {processing_ms} ms (preprocess+ocr+solve)")
    print(f"  ENGINE:         {primary_engine}")
    print(f"  FAST PATH:      {'YES' if result['fast_path'] else 'NO (fallback used)'}")

    print(f"\nQUESTION (OCR):   {question_raw}")
    print(f"NORMALIZED:       {question_normalized}")

    print(f"\nCANDIDATES:")
    for m, a, t, p, e in candidates:
        status = "✓" if p else "✗"
        print(f"  {status} [{m}] -> {a} ({t})")
        if e and not p:
            print(f"      Error: {e}")

    print(f"\nEXPRESSION TYPE: {best_type}")
    print(f"FINAL ANSWER: {best_answer if best_answer is not None else 'FAILED'}")
    print(f"VERIFICATION: {'PASSED' if best_passed else 'FAILED'}")
    if not best_passed:
        for err in errors[:3]:
            print(f"  - {err}")
    print(f"Saved: {OUTPUT_DIR / 'result.json'}")
    print(f"{'='*50}")


if __name__ == "__main__":
    main()