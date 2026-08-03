"""
Pydantic schemas shared by the API endpoints.
"""
from typing import List, Literal, Optional

from pydantic import BaseModel, Field, model_validator


class GridParams(BaseModel):
    span_x: float = Field(20.0, gt=1, le=200, description="Plan dimension in X (m)")
    span_y: float = Field(20.0, gt=1, le=200, description="Plan dimension in Y (m)")
    rise: float = Field(5.0, ge=0, le=100, description="Height of the shell crown above the springline (m)")
    nx: int = Field(10, ge=3, le=20, description="Number of grid divisions along X")
    ny: int = Field(10, ge=3, le=20, description="Number of grid divisions along Y")
    shape: Literal["dome", "barrel", "hypar"] = "dome"

    @model_validator(mode="after")
    def _check_rise(self):
        if self.rise > 0.9 * min(self.span_x, self.span_y):
            raise ValueError(
                "Rise is too large relative to span - keep rise below ~90% of the smaller span."
            )
        return self


class GenerateRequest(BaseModel):
    grid: GridParams


class GenerateResponse(BaseModel):
    nodes: List[List[float]]
    edges: List[List[int]]
    fixed: List[int]
    grid: GridParams
    total_length: float


class OptimizeRequest(BaseModel):
    grid: GridParams
    objective: Literal["total_length", "max_displacement"] = "total_length"
    algorithm: Literal["hill_climbing", "pso"] = "hill_climbing"
    iterations: int = Field(80, ge=5, le=120)
    seed: Optional[int] = None

    # hill climbing
    step_size: float = Field(0.4, gt=0, le=10, description="Initial perturbation std-dev (m)")

    # particle swarm
    n_particles: int = Field(15, ge=4, le=20)
    inertia: float = Field(0.6, ge=0, le=2)
    cognitive: float = Field(1.4, ge=0, le=4)
    social: float = Field(1.4, ge=0, le=4)

    # simplified load model (used when objective == max_displacement)
    load: float = Field(2.0, gt=0, le=50, description="Downward point load per free node (kN, proxy units)")
    youngs_modulus: float = Field(210000.0, gt=0, description="Proxy member modulus (MPa-equivalent)")
    member_area: float = Field(0.002, gt=0, description="Proxy member cross-section area (m^2)")


class OptimizeFrame(BaseModel):
    iteration: int
    objective_value: float
    z: List[float]


class OptimizeResponse(BaseModel):
    nodes0: List[List[float]]
    edges: List[List[int]]
    fixed: List[int]
    free: List[int]
    history: List[OptimizeFrame]
    initial_objective: float
    final_objective: float
    best_iteration: int
    objective: str
    algorithm: str
