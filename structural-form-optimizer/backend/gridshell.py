"""
Parametric gridshell geometry.

Builds a structured (nx+1) x (ny+1) grid of nodes over a rectangular plan,
lofted to one of a few reference shapes, plus a triangulated edge set
(orthogonal grid lines + diagonal bracing for kinematic stability).
"""
import math
from typing import List, Tuple

from models import GenerateRequest, GenerateResponse, GridParams


def _height(shape: str, u: float, v: float, rise: float) -> float:
    """u, v are centered parametric coordinates in [-1, 1]."""
    if shape == "dome":
        r2 = u * u + v * v
        return rise * max(0.0, 1.0 - r2)
    if shape == "barrel":
        return rise * max(0.0, 1.0 - u * u)
    if shape == "hypar":
        return rise * (u * v)
    raise ValueError(f"Unknown shape: {shape}")


def build_nodes(grid: GridParams) -> Tuple[List[List[float]], List[int]]:
    nodes: List[List[float]] = []
    fixed: List[int] = []
    idx = 0
    for j in range(grid.ny + 1):
        v = (j / grid.ny) * 2 - 1
        y = (j / grid.ny) * grid.span_y
        for i in range(grid.nx + 1):
            u = (i / grid.nx) * 2 - 1
            x = (i / grid.nx) * grid.span_x
            z = _height(grid.shape, u, v, grid.rise)
            nodes.append([x, y, z])
            is_boundary = i == 0 or i == grid.nx or j == 0 or j == grid.ny
            if is_boundary:
                fixed.append(idx)
            idx += 1
    return nodes, fixed


def build_edges(grid: GridParams) -> List[List[int]]:
    edges: List[List[int]] = []
    ncols = grid.nx + 1

    def nid(i: int, j: int) -> int:
        return j * ncols + i

    for j in range(grid.ny + 1):
        for i in range(grid.nx + 1):
            if i < grid.nx:
                edges.append([nid(i, j), nid(i + 1, j)])
            if j < grid.ny:
                edges.append([nid(i, j), nid(i, j + 1)])
            if i < grid.nx and j < grid.ny:
                # alternate the diagonal direction per cell so the bracing
                # pattern reads as a woven grid rather than uniform stripes
                if (i + j) % 2 == 0:
                    edges.append([nid(i, j), nid(i + 1, j + 1)])
                else:
                    edges.append([nid(i + 1, j), nid(i, j + 1)])
    return edges


def total_length(nodes: List[List[float]], edges: List[List[int]]) -> float:
    total = 0.0
    for a, b in edges:
        ax, ay, az = nodes[a]
        bx, by, bz = nodes[b]
        total += math.dist((ax, ay, az), (bx, by, bz))
    return total


def build_gridshell(req: GenerateRequest) -> GenerateResponse:
    nodes, fixed = build_nodes(req.grid)
    edges = build_edges(req.grid)
    length = total_length(nodes, edges)
    return GenerateResponse(
        nodes=nodes, edges=edges, fixed=fixed, grid=req.grid, total_length=length
    )
