---
title: Safari API
emoji: 🐯
colorFrom: green
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
---

# Safari API (test deployment)

FastAPI OTP + math-captcha solver API.

- OCR: Tesseract (`tesseract-ocr` + `tesseract-ocr-eng`) installed in the image.
- Health: `/health`
- Diagnostics: `/diagnostics`
- Solve: `POST /solve-captcha`
