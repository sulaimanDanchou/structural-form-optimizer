# Structural Form Optimizer — single-container image.
# Serves the FastAPI backend on $PORT; FastAPI itself mounts the sibling
# ../frontend directory as static files, so one container = the whole app.

FROM python:3.11-slim

WORKDIR /app

# System deps needed to build scipy/numpy wheels on some platforms are not
# required here since we install from prebuilt manylinux wheels on PyPI.

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend ./backend
COPY frontend ./frontend

WORKDIR /app/backend

ENV PORT=8000
EXPOSE 8000

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT}"]
