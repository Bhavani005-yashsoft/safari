FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    DEBIAN_FRONTEND=noninteractive

# System OCR engine + OpenCV runtime libs + CA certificates for outbound HTTPS.
RUN apt-get update && apt-get install -y --no-install-recommends \
        tesseract-ocr \
        tesseract-ocr-eng \
        libgl1 \
        libglib2.0-0 \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Run as a non-root user (Hugging Face Spaces uses UID 1000).
RUN useradd -m -u 1000 user
ENV HOME=/home/user
RUN mkdir -p /home/user/app && chown -R user:user /home/user
WORKDIR /home/user/app

COPY --chown=user:user requirements-docker.txt ./requirements.txt
RUN pip install -r requirements.txt

COPY --chown=user:user server.py solver.py ./

USER user
EXPOSE 7860

# HF Spaces uses 7860; Render injects $PORT. The same image works on both.
CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-7860}"]
