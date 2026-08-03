"""
Structural Form Optimizer - FastAPI backend.

Two JSON endpoints (see models.py for schemas):
  POST /api/generate  -> parametric gridshell geometry
  POST /api/optimize  -> full iteration history for animating a
                          hill-climbing or particle-swarm form-finding run

Endpoints are defined as plain `def` (not `async def`) on purpose: FastAPI
runs sync route handlers in a worker thread pool, so a numpy-heavy
optimization run doesn't block the event loop for other requests.

If a sibling `frontend/` directory exists, it is mounted at `/` so this one
process can serve both the API and the static UI - handy for a single-service
deploy (Render, Railway, Fly.io, a plain VM, or Docker).
"""
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from gridshell import build_gridshell
from models import GenerateRequest, GenerateResponse, OptimizeRequest, OptimizeResponse
from optimizer import run_optimization

app = FastAPI(title="Structural Form Optimizer", version="1.0.0")

_origins_env = os.environ.get("ALLOWED_ORIGINS", "*")
_origins = ["*"] if _origins_env.strip() == "*" else [o.strip() for o in _origins_env.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/generate", response_model=GenerateResponse)
def generate(req: GenerateRequest):
    try:
        return build_gridshell(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/optimize", response_model=OptimizeResponse)
def optimize(req: OptimizeRequest):
    try:
        return run_optimization(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


_frontend_dir = Path(__file__).resolve().parent.parent / "frontend"
if _frontend_dir.exists():
    app.mount("/", StaticFiles(directory=str(_frontend_dir), html=True), name="frontend")
