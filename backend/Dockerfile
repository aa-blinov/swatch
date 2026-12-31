FROM python:3.13-slim

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PATH="/app/.venv/bin:$PATH" PYTHONPATH=/app

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app

RUN mkdir -p /data/media /run/api
# Сокет в общем с nginx томе; у второго контейнера на выкатке свой путь
ENV API_SOCKET=/run/api/main.sock
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
    CMD ["python", "-c", "import os,socket; s=socket.socket(socket.AF_UNIX); s.settimeout(4); s.connect(os.environ['API_SOCKET']); s.sendall(b'GET /api/v1/health HTTP/1.0\\r\\n\\r\\n'); assert b' 200 ' in s.recv(64)"]
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --uds $API_SOCKET"]
