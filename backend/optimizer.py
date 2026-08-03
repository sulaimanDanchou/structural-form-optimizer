"""
Form-finding optimizers.

Both algorithms search over the z-height of every *free* (interior) node,
keeping the boundary fixed at the springline defined by the grid params.
This mirrors how real gridshell form-finding works: the plan and supports
are fixed, and the surface relaxes/searches for a height field that
minimizes the chosen objective.

Two objectives are supported (see models.OptimizeRequest.objective):
- total_length: sum of the Euclidean lengths of every member. Minimizing
  this tends to flatten the shell toward the boundary plane.
- max_displacement: worst-case nodal displacement under a simplified
  vertical load, from structural.max_displacement(). Minimizing this tends
  to favor shapes that use curvature/arching action to stiffen the shell.

Two algorithms are supported:
- hill_climbing: stochastic hill climbing with a decaying perturbation
  step (simulated-annealing flavored, but purely greedy accept/reject).
- pso: a small from-scratch particle swarm optimizer (no extra
  dependencies), tracking the global-best height field per iteration.
"""
from typing import List, Tuple

import numpy as np

from gridshell import build_edges, build_nodes
from models import OptimizeFrame, OptimizeRequest, OptimizeResponse
from structural import TrussModel

MAX_FRAMES = 220  # cap on animation frames returned to the client


def _prep(req: OptimizeRequest):
    nodes0, fixed = build_nodes(req.grid)
    edges = build_edges(req.grid)
    nodes0 = np.array(nodes0, dtype=float)
    n = nodes0.shape[0]
    fixed_set = set(fixed)
    free = [i for i in range(n) if i not in fixed_set]
    return nodes0, edges, fixed, free


def _fast_total_length(nodes: np.ndarray, edges_arr: np.ndarray) -> float:
    d = nodes[edges_arr[:, 1]] - nodes[edges_arr[:, 0]]
    return float(np.sum(np.linalg.norm(d, axis=1)))


def _make_objective(nodes0, edges, fixed, free, req: OptimizeRequest):
    """Returns a fast `f(z_free) -> value` closure, precomputing everything
    that stays constant across the whole optimization run (edge topology,
    and for the displacement objective, the TrussModel's assembly indices)."""
    edges_arr = np.asarray(edges, dtype=np.int64)

    if req.objective == "total_length":

        def f(z_free: np.ndarray) -> float:
            nodes = nodes0.copy()
            nodes[free, 2] = z_free
            return _fast_total_length(nodes, edges_arr)

        return f

    if req.objective == "max_displacement":
        model = TrussModel(nodes0.shape[0], edges, fixed)

        def f(z_free: np.ndarray) -> float:
            nodes = nodes0.copy()
            nodes[free, 2] = z_free
            return model.max_displacement(nodes, req.load, req.youngs_modulus, req.member_area)

        return f

    raise ValueError(f"Unknown objective {req.objective}")


def _bounds(req: OptimizeRequest) -> Tuple[float, float]:
    rise = max(req.grid.rise, 1e-6)
    z_min = 0.0
    z_max = max(2.0 * rise, 0.15 * min(req.grid.span_x, req.grid.span_y))
    return z_min, z_max


def _hill_climbing(nodes0, edges, fixed, free, req: OptimizeRequest, rng: np.random.Generator):
    objective = _make_objective(nodes0, edges, fixed, free, req)
    z = nodes0[free, 2].copy()
    z_min, z_max = _bounds(req)
    best_val = objective(z)
    history = [OptimizeFrame(iteration=0, objective_value=best_val, z=z.tolist())]

    for it in range(1, req.iterations + 1):
        sigma = req.step_size * (1.0 - 0.85 * it / req.iterations)
        candidate = z + rng.normal(0.0, max(sigma, 1e-4), size=z.shape)
        candidate = np.clip(candidate, z_min, z_max)
        val = objective(candidate)
        if val < best_val:
            z = candidate
            best_val = val
        history.append(OptimizeFrame(iteration=it, objective_value=best_val, z=z.tolist()))

    return history


def _pso(nodes0, edges, fixed, free, req: OptimizeRequest, rng: np.random.Generator):
    objective = _make_objective(nodes0, edges, fixed, free, req)
    n_free = len(free)
    z_min, z_max = _bounds(req)
    z0 = nodes0[free, 2].copy()
    span = (z_max - z_min) if z_max > z_min else 1.0

    n_p = req.n_particles
    X = np.clip(z0[None, :] + rng.uniform(-0.3, 0.3, size=(n_p, n_free)) * span, z_min, z_max)
    V = np.zeros_like(X)

    pbest = X.copy()
    pbest_val = np.array([objective(X[k]) for k in range(n_p)])
    g_idx = int(np.argmin(pbest_val))
    gbest = pbest[g_idx].copy()
    gbest_val = float(pbest_val[g_idx])

    history = [OptimizeFrame(iteration=0, objective_value=gbest_val, z=gbest.tolist())]

    for it in range(1, req.iterations + 1):
        r1 = rng.random((n_p, n_free))
        r2 = rng.random((n_p, n_free))
        V = (
            req.inertia * V
            + req.cognitive * r1 * (pbest - X)
            + req.social * r2 * (gbest[None, :] - X)
        )
        X = np.clip(X + V, z_min, z_max)

        vals = np.array([objective(X[k]) for k in range(n_p)])
        improved = vals < pbest_val
        pbest[improved] = X[improved]
        pbest_val[improved] = vals[improved]

        g_idx = int(np.argmin(pbest_val))
        if pbest_val[g_idx] < gbest_val:
            gbest_val = float(pbest_val[g_idx])
            gbest = pbest[g_idx].copy()

        history.append(OptimizeFrame(iteration=it, objective_value=gbest_val, z=gbest.tolist()))

    return history


def _thin(history: List[OptimizeFrame]) -> List[OptimizeFrame]:
    if len(history) <= MAX_FRAMES:
        return history
    step = len(history) / MAX_FRAMES
    idxs = sorted(set(int(i * step) for i in range(MAX_FRAMES)) | {len(history) - 1})
    return [history[i] for i in idxs]


def run_optimization(req: OptimizeRequest) -> OptimizeResponse:
    nodes0, edges, fixed, free = _prep(req)
    rng = np.random.default_rng(req.seed)

    if req.algorithm == "hill_climbing":
        history = _hill_climbing(nodes0, edges, fixed, free, req, rng)
    elif req.algorithm == "pso":
        history = _pso(nodes0, edges, fixed, free, req, rng)
    else:
        raise ValueError(f"Unknown algorithm {req.algorithm}")

    history = _thin(history)

    initial = history[0].objective_value
    final = history[-1].objective_value
    best_it = min(history, key=lambda f: f.objective_value).iteration

    return OptimizeResponse(
        nodes0=nodes0.tolist(),
        edges=[list(e) for e in edges],
        fixed=fixed,
        free=free,
        history=history,
        initial_objective=initial,
        final_objective=final,
        best_iteration=best_it,
        objective=req.objective,
        algorithm=req.algorithm,
    )
