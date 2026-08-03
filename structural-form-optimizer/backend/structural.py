"""
Simplified pin-jointed space-truss analysis (direct stiffness method).

This is a deliberately lightweight, proxy structural model built for the
optimizer's objective function - it is fast enough to be evaluated
thousands of times during a hill-climbing or PSO run, but it is NOT a
certified engineering analysis. Do not use it to design a real structure.

Assumptions:
- Every edge is an axial-only (truss) member: k_local = (E*A/L) * c c^T
- Boundary nodes are fully pinned (0 DOF)
- A uniform downward point load is applied at every free node
- A small Tikhonov regularization term is added to the stiffness matrix so
  that near-mechanism configurations (e.g. a momentarily flat patch of the
  shell during optimization) don't throw a singular-matrix error

`TrussModel` precomputes everything that only depends on topology (which
nodes are fixed, the sparse-assembly scatter indices) once per optimization
run, so each objective-function evaluation during hill climbing / PSO only
has to redo the geometry-dependent part (edge vectors, lengths, local
stiffness, sparse assembly, one sparse linear solve). A sparse solver is
used instead of a dense one because a gridshell's stiffness matrix is very
sparse (each node only connects to its ~8 grid neighbours), and sparse
solves scale far better as the grid gets denser.
"""
from typing import List, Sequence, Tuple

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve


class TrussModel:
    def __init__(self, n_nodes: int, edges: Sequence[Tuple[int, int]], fixed: List[int]):
        self.n_nodes = n_nodes
        self.edges = np.asarray(edges, dtype=np.int64)
        self.n_edges = len(self.edges)
        self.A_idx = self.edges[:, 0]
        self.B_idx = self.edges[:, 1]

        fixed_set = set(fixed)
        free_mask_nodes = np.array([i not in fixed_set for i in range(n_nodes)])
        dof_free_mask = np.repeat(free_mask_nodes, 3)
        self.free_dofs = np.nonzero(dof_free_mask)[0]
        self.n_free = len(self.free_dofs)

        # global dof id -> row/col within the reduced free-free system (-1 if fixed)
        reduced_index = -np.ones(3 * n_nodes, dtype=np.int64)
        reduced_index[self.free_dofs] = np.arange(self.n_free)
        self._reduced_index = reduced_index

        dof_a = np.stack([3 * self.A_idx, 3 * self.A_idx + 1, 3 * self.A_idx + 2], axis=1)
        dof_b = np.stack([3 * self.B_idx, 3 * self.B_idx + 1, 3 * self.B_idx + 2], axis=1)
        edge_dofs = np.concatenate([dof_a, dof_b], axis=1)  # (n_edges, 6)

        red = reduced_index[edge_dofs]  # (n_edges, 6), -1 where the dof is fixed
        valid = red >= 0
        row = np.repeat(red[:, :, None], 6, axis=2)
        col = np.repeat(red[:, None, :], 6, axis=1)
        valid_pair = valid[:, :, None] & valid[:, None, :]

        li, lj = np.meshgrid(np.arange(6), np.arange(6), indexing="ij")
        li = np.broadcast_to(li, (self.n_edges, 6, 6))
        lj = np.broadcast_to(lj, (self.n_edges, 6, 6))
        edge_idx_grid = np.broadcast_to(np.arange(self.n_edges)[:, None, None], (self.n_edges, 6, 6))

        self._row = row[valid_pair]
        self._col = col[valid_pair]
        self._li = li[valid_pair]
        self._lj = lj[valid_pair]
        self._edge_of_entry = edge_idx_grid[valid_pair]

        # diagonal entries added for Tikhonov regularization (index into the
        # same coo arrays so we can build K in a single coo_matrix() call)
        diag_idx = np.arange(self.n_free)
        self._diag_row = diag_idx
        self._diag_col = diag_idx

        free_node_ids = np.nonzero(free_mask_nodes)[0]
        self.free_node_ids = free_node_ids
        self._free_node_reduced_xyz = reduced_index[3 * free_node_ids[:, None] + np.arange(3)[None, :]]
        self.free_z_dof_reduced = self._free_node_reduced_xyz[:, 2]

    def max_displacement(self, nodes: np.ndarray, load_per_node: float, E: float, A: float) -> float:
        if self.n_free == 0:
            return 0.0

        d = nodes[self.B_idx] - nodes[self.A_idx]
        L = np.linalg.norm(d, axis=1)
        L_safe = np.where(L < 1e-9, 1.0, L)
        c = d / L_safe[:, None]
        k_scale = (E * A) / L_safe
        k3 = k_scale[:, None, None] * (c[:, :, None] * c[:, None, :])  # (n_edges,3,3)

        Ke = np.zeros((self.n_edges, 6, 6))
        Ke[:, 0:3, 0:3] = k3
        Ke[:, 3:6, 3:6] = k3
        Ke[:, 0:3, 3:6] = -k3
        Ke[:, 3:6, 0:3] = -k3

        values = Ke[self._edge_of_entry, self._li, self._lj]

        # crude estimate of the matrix scale, for a small regularization term
        approx_diag_scale = float(np.mean(k_scale)) if len(k_scale) else 1.0
        eps = 1e-6 * approx_diag_scale
        reg_values = np.full(self.n_free, eps)

        rows = np.concatenate([self._row, self._diag_row])
        cols = np.concatenate([self._col, self._diag_col])
        vals = np.concatenate([values, reg_values])

        K = coo_matrix((vals, (rows, cols)), shape=(self.n_free, self.n_free)).tocsc()

        F = np.zeros(self.n_free)
        F[self.free_z_dof_reduced] = -abs(load_per_node)

        try:
            disp = spsolve(K, F)
        except Exception:
            disp, *_ = np.linalg.lstsq(K.toarray(), F, rcond=None)

        node_disp = disp[self._free_node_reduced_xyz]  # (n_free_nodes, 3)
        mags = np.linalg.norm(node_disp, axis=1)
        return float(np.max(mags)) if len(mags) else 0.0


def max_displacement(
    nodes: np.ndarray,
    edges: Sequence[Tuple[int, int]],
    fixed: List[int],
    load_per_node: float,
    E: float,
    A: float,
) -> float:
    """Convenience one-shot wrapper (builds a TrussModel every call)."""
    model = TrussModel(nodes.shape[0], edges, fixed)
    return model.max_displacement(nodes, load_per_node, E, A)
