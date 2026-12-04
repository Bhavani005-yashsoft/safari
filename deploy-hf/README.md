---
title: Safari API
emoji: 🐯
colorFrom: green
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
---

# Safari API

FastAPI service for math-captcha OCR solving and Gmail OTP fetching.

## Endpoints

- `GET /` — service index
- `GET /health` — liveness (always 200)
- `GET /ready` — readiness (503 if the solver / OCR backend is unavailable)
- `GET /diagnostics` — capabilities + live OCR self-test
- `POST /solve-captcha` — solve a math captcha (`image_base64` preferred, or `image_url`)
- `POST|GET /fetch-otp`, `POST|GET /latest-otp` — fetch an OTP from Gmail via IMAP

## Run locally

```bash
pip install -r requirements-docker.txt
uvicorn server:app --host 0.0.0.0 --port 7860
```

Requires the system `tesseract` binary (`apt-get install -y tesseract-ocr`).

## Docker

```bash
docker build -t safari-api .
docker run -p 7860:7860 --env-file .env safari-api
```

## Environment variables

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `7860` | Render injects this automatically |
| `LOG_LEVEL` | `INFO` | `DEBUG` / `INFO` / `WARNING` / `ERROR` |
| `DEBUG` | `0` | `1` exposes tracebacks/paths over HTTP (keep OFF in production) |
| `CORS_ORIGINS` | `chrome-extension://*,http://localhost:*,https://forest.mponline.gov.in` | comma-separated; `*` and globs supported |
| `EXECUTOR_WORKERS` | `2-4` | concurrent OCR workers |
| `TESSERACT_PARALLEL_WORKERS` | `4` | fallback Tesseract passes per solve |
| `OCR_WARMUP` | `0` | `1` warms OCR engines at startup |
| `MAX_IMAGE_BYTES` | `8388608` | max accepted captcha image size |
| `IMAP_HOST` | `imap.gmail.com` | |
| `IMAP_PORT` | `993` | |
| `IMAP_TIMEOUT_SECONDS` | `20` | IMAP connect/read timeout |
| `OTP_SENDER` | `noreply@bulkmail.mponline.gov.in` | |
| `OTP_SUBJECT` | `Forest Permit Booking OTP` | |
| `OTP_MAX_AGE_SECONDS` | `180` | |
| `OTP_POLL_TIMEOUT_SECONDS` | `35` | |
| `OTP_POLL_INTERVAL_SECONDS` | `1.5` | |
| `GMAIL_USER` / `GMAIL_APP_PASSWORD` | empty | optional fallback; normally sent per-request |

## Production notes

- Keep `fastapi==0.115.6` / `starlette==0.41.3` pinned. Newer FastAPI releases ship
  native OpenTelemetry telemetry that crashes on hosts with an older
  `opentelemetry-api` (`get_logger() takes 1 positional argument`).
- Render health check path: `/health`.
- The container runs as a non-root user and does not bundle `.env`; provide secrets
  through the platform environment variables.
- On small instances set `EXECUTOR_WORKERS=1` and `TESSERACT_PARALLEL_WORKERS=1`.
