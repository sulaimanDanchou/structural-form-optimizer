# Structural Form Optimizer

A parametric gridshell generator with animated hill-climbing / particle-swarm
form-finding, rendered live in 3D.

- **Backend:** Python + FastAPI (`backend/`)
- **Frontend:** vanilla JavaScript + Three.js, no build step (`frontend/`)

The FastAPI app serves its own frontend as static files, so the whole thing
is **one process / one deployable service**.

```
structural-form-optimizer/
├── backend/
│   ├── main.py         FastAPI app: /api/generate, /api/optimize, static hosting
│   ├── models.py       Pydantic request/response schemas + validation bounds
│   ├── gridshell.py    Parametric geometry (dome / barrel / hypar)
│   ├── structural.py   Simplified space-truss FE solver (sparse, vectorized)
│   ├── optimizer.py    Hill climbing + particle swarm form-finding
│   ├── requirements.txt
│   └── Dockerfile
├── frontend/
│   ├── index.html
│   ├── styles.css
│   ├── viewer.js        Three.js scene + gridshell rendering
│   ├── chartPanel.js     Chart.js objective-vs-iteration plot
│   └── app.js            Wiring: forms, API calls, playback
├── Procfile              For Heroku-style platforms
├── render.yaml            Render.com blueprint
└── .dockerignore / .gitignore
```

## How it works

1. **Generate** builds a structured grid of nodes over a rectangular plan,
   lofted to a dome / barrel-vault / hyperbolic-paraboloid shape, with
   diagonal bracing for triangulation. Boundary nodes are the fixed
   supports; interior nodes are "free."
2. **Optimize** searches over the *height* (z) of every free node to
   minimize one of two proxy objectives:
   - **Total member length** — sum of all edge lengths. Minimizing this
     tends to flatten the shell toward the boundary plane.
   - **Peak displacement under load** — worst-case nodal deflection from a
     simplified linear space-truss (pin-jointed, axial-only) analysis under
     a uniform downward point load at each free node. Minimizing this
     rewards shapes that use curvature/arching action to stiffen the shell.
3. Two algorithms are available: **stochastic hill climbing** (decaying
   random perturbation, greedy accept) and a small from-scratch **particle
   swarm optimizer**. Both return the *entire* iteration history, which the
   frontend steps through to animate the shape evolving, alongside a live
   objective-vs-iteration chart.

> **Note:** the structural model is a deliberately simplified proxy built to
> be fast enough to evaluate thousands of times during optimization. It is
> for demonstration/form-finding intuition, not for real structural design.

## Run it locally

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate   # optional but recommended
pip install -r requirements.txt
uvicorn main:app --reload
```

Open **http://localhost:8000** — that's it, frontend and API on the same port.

## Performance notes / limits

The optimize endpoint runs synchronously inside the request (no job queue),
so response time scales with grid size × iterations × particles. To keep a
live deployment responsive:

- Grid divisions are capped at 20×20, iterations at 120, particles at 20 in
  `models.py`.
- The displacement objective uses a precomputed sparse stiffness assembly
  and `scipy.sparse.linalg.spsolve`, which scales far better than a dense
  solve as the grid grows.
- Even so, the worst-case combination (max grid + max particles/iterations
  + displacement objective + PSO) can take on the order of ~20–30 seconds.
  The frontend shows a hint when a "heavy" combination is selected.

If you want to remove these limits for heavier production use, the natural
next step is to move `/api/optimize` onto a background task queue (e.g.
Celery/RQ or FastAPI `BackgroundTasks` + polling, or a websocket that
streams frames as they're computed) instead of blocking the request.

## Deploying

### Option A — Docker (any host: Fly.io, Railway, a VM, etc.)

Build from the **repo root** (the Dockerfile copies both `backend/` and
`frontend/`):

```bash
docker build -f backend/Dockerfile -t structural-form-optimizer .
docker run -p 8000:8000 structural-form-optimizer
```

### Option B — Render.com

This repo includes a `render.yaml` blueprint. Push to GitHub, then in Render:
**New → Blueprint**, point it at the repo, and it will pick up the build/start
commands automatically. Or configure a Web Service manually:

- Build command: `pip install -r backend/requirements.txt`
- Start command: `cd backend && uvicorn main:app --host 0.0.0.0 --port $PORT`

### Option C — Railway / Heroku-style platforms

The included `Procfile` (`web: cd backend && uvicorn main:app --host 0.0.0.0
--port $PORT`) works as-is on any platform that reads a Procfile.

### Splitting frontend and backend

If you'd rather host the frontend separately (Netlify, Vercel, GitHub
Pages) and point it at a backend hosted elsewhere:

1. Deploy `backend/` on its own (any option above).
2. Set the backend's `ALLOWED_ORIGINS` env var to your frontend's origin
   (comma-separated for multiple), e.g. `https://your-frontend.netlify.app`.
3. In `frontend/index.html`, change the inline `window.API_BASE = ""` line
   to your backend's full URL, e.g.
   `window.API_BASE = "https://your-backend.onrender.com";`
4. Deploy `frontend/` as a static site (it's plain HTML/CSS/JS, no build
   step required).

## Configuration

| Env var           | Default | Purpose                                                        |
|--------------------|---------|------------------------------------------------------------------|
| `ALLOWED_ORIGINS`  | `*`     | Comma-separated CORS origins. Set explicitly in production if the frontend is hosted elsewhere. |
| `PORT`             | `8000`  | Port uvicorn binds to (most PaaS providers set this for you).   |

## Extending it

- **More shapes:** add a case to `_height()` in `gridshell.py`.
- **More objectives:** add a branch in `optimizer._make_objective()`.
- **Real-time streaming instead of full-history playback:** swap
  `/api/optimize` for a WebSocket endpoint that yields a frame per
  iteration; the frontend's `renderFrame()`/`ObjectiveChart` already accept
  one frame at a time, so the animation logic mostly carries over.
