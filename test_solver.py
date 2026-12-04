import sys
sys.path.insert(0, r"C:\Users\Pcc\Desktop\safari")

# Import the functions directly
from solver import (
    resolve_input,
    preprocess_image_fast,
    run_ocr_primary,
    run_tesseract_parallel,
    run_easyocr_fallback,
    normalize_math_expression,
    solve_expression,
    vote_best_answer,
    Timer
)

# Test with local file
from pathlib import Path
img_path = Path(r"C:\Users\Pcc\.claude\projects\c--Users-Pcc-Desktop-safari\dde7a7e7-a4d8-42fd-88d1-c4b154e3c4e9\tool-results\webfetch-1795711771841-ywvrbn.png")
print(f"Testing with: {img_path}")

timer = Timer()

# Step 1: Resolve input (single-fetch guarantee)
solved_image_path, input_mode, source_display = resolve_input(str(img_path), Path("output"), no_download=False)
timer.checkpoint("download")

print(f"INPUT MODE: {input_mode.upper()}")
print(f"SOURCE: {source_display}")

# Step 2: Preprocess (in-memory)
variant_arrays, variant_names, roi = preprocess_image_fast(solved_image_path, save_images=False)
timer.checkpoint("preprocess")
print(f"  Generated {len(variant_arrays)} binary variants in memory: {variant_names}")

# Step 2: Primary OCR
primary_text, primary_engine = run_ocr_primary(variant_arrays, variant_names)
timer.checkpoint("ocr_primary")
print(f"  Primary OCR [{primary_engine}]: '{primary_text}'")

candidates = []
primary_normalized = ""
if primary_text:
    primary_normalized = normalize_math_expression(primary_text)
    if primary_normalized:
        answer, expr_type, passed, error = solve_expression(primary_normalized)
        candidates.append((primary_engine, answer, expr_type, passed, error))
        print(f"  -> Normalized: '{primary_normalized}' -> {answer} ({expr_type}) {'✓' if passed else '✗'}")

# Step 3: Early exit check
best_answer, best_type, best_passed, errors = vote_best_answer(candidates)
timer.checkpoint("solve_primary")

if best_passed:
    print("  Fast path success!")
else:
    print("  Primary unverified, running parallel fallback...")
    fallback_results = run_tesseract_parallel(variant_arrays, variant_names)
    timer.checkpoint("ocr_fallback")
    print(f"  Fallback passes: {len(fallback_results)}")

    for method, text in fallback_results:
        normalized = normalize_math_expression(text)
        if not normalized:
            continue
        answer, expr_type, passed, error = solve_expression(normalized)
        candidates.append((method, answer, expr_type, passed, error))
        print(f"  Fallback [{method}]: '{normalized}' -> {answer} ({expr_type}) {'✓' if passed else '✗'}")

    # EasyOCR fallback
    best_answer, best_type, best_passed, errors = vote_best_answer(candidates)
    if not best_passed:
        print("  No consensus, trying EasyOCR...")
        easy_results = run_easyocr_fallback(variant_arrays, variant_names)
        for method, text in easy_results:
            normalized = normalize_math_expression(text)
            if not normalized:
                continue
            answer, expr_type, passed, error = solve_expression(normalized)
            candidates.append((method, answer, expr_type, passed, error))
        timer.checkpoint("easyocr_fallback")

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
print(f"  FAST PATH:      {'YES' if best_passed and timer.get_ms('ocr_fallback') == 0 else 'NO (fallback used)'}")
print(f"  INPUT MODE:     {input_mode.upper()}")
print(f"  SOURCE:         {source_display}")

print(f"\nQUESTION (OCR):   {primary_text or ''}")
print(f"NORMALIZED:       {primary_normalized}")

print(f"\nCANDIDATES:")
for m, a, t, p, e in candidates:
    status = "✓" if p else "✗"
    print(f"  {status} [{m}] -> {a} ({t})")
    if e and not p:
        print(f"      Error: {e}")

print(f"\nEXPRESSION TYPE: {best_type}")
print(f"FINAL ANSWER: {best_answer if best_answer is not None else 'FAILED'}")
print(f"VERIFICATION: {'PASSED' if best_passed else 'FAILED'}")