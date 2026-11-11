import math
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field, field_validator

from ai_service.app.config import (
    BIN_THRESH,
    F_MAX,
    F_MIN,
    G_MAX,
    G_MIN,
    MAX_DF,
    MAX_DG,
    MODEL_VERSION,
    N_ACTIONS,
    N_STATES,
)


def _validate_finite(v: Any, field_name: str) -> float:
    if not isinstance(v, (int, float)):
        raise ValueError(f"{field_name} must be a number.")
    f_val = float(v)
    if not math.isfinite(f_val):
        raise ValueError(f"{field_name} must be a finite number (got {v}).")
    return f_val


class BehavioralMetrics(BaseModel):
    """Normalized behavioral signals defined by ABPF formulation.

    All scores are normalized in range [0.0, 1.0].
    """
    consistency: float = Field(..., description="Focus consistency score in [0.0, 1.0]")
    productivity: float = Field(..., description="Productivity score in [0.0, 1.0]")
    interruption_rate: float = Field(..., description="Normalized interruption rate in [0.0, 1.0]")
    burnout: float = Field(..., description="Normalized burnout score in [0.0, 1.0]")

    @field_validator("consistency", "productivity", "interruption_rate", "burnout", mode="before")
    @classmethod
    def check_finite_and_bounded(cls, v: Any, info) -> float:
        val = _validate_finite(v, info.field_name)
        if val < 0.0 or val > 1.0:
            raise ValueError(f"{info.field_name} must be within [0.0, 1.0]. Got {val}.")
        return round(val, 4)


class AdaptationRequest(BaseModel):
    """Validated input payload for an adaptation recommendation.

    Note: User authentication and identity remain in the Express backend.
    Raw user records and DB IDs must not be passed to this service.
    """
    current_focus_minutes: float = Field(
        ...,
        description=f"Current user focus duration in minutes [{F_MIN}, {F_MAX}]",
    )
    current_productivity_target: float = Field(
        ...,
        description=f"Current daily target completion ratio [{G_MIN}, {G_MAX}]",
    )
    baseline: BehavioralMetrics = Field(
        ...,
        description="Calibrated 5-day baseline behavioral signals (C0, P0, I0, B0)",
    )
    current_observation: BehavioralMetrics = Field(
        ...,
        description="Observed behavioral signals for the current evaluation period (Ct, Pt, It, Bt)",
    )

    @field_validator("current_focus_minutes", mode="before")
    @classmethod
    def check_focus_bounds(cls, v: Any) -> float:
        val = _validate_finite(v, "current_focus_minutes")
        if val < F_MIN or val > F_MAX:
            raise ValueError(
                f"current_focus_minutes must be between {F_MIN} and {F_MAX} minutes. Got {val}."
            )
        return round(val, 2)

    @field_validator("current_productivity_target", mode="before")
    @classmethod
    def check_target_bounds(cls, v: Any) -> float:
        val = _validate_finite(v, "current_productivity_target")
        if val < G_MIN or val > G_MAX:
            raise ValueError(
                f"current_productivity_target must be between {G_MIN} and {G_MAX}. Got {val}."
            )
        return round(val, 4)


class StateDeviations(BaseModel):
    delta_consistency: float = Field(..., description="Ct - C0")
    delta_productivity: float = Field(..., description="Pt - P0")
    delta_interruption_rate: float = Field(..., description="It - I0")
    delta_burnout: float = Field(..., description="Bt - B0")


class DiscretizedState(BaseModel):
    state_index: int = Field(..., ge=0, lt=N_STATES, description="Discrete state index in [0, 80]")
    bin_threshold: float = Field(default=BIN_THRESH, description="Discretization bin threshold (0.08)")
    deviations: StateDeviations
    bins: Dict[str, int] = Field(
        ...,
        description="Bin values (0=below baseline, 1=approx baseline, 2=above baseline) for each signal",
    )


class ActionRecommendation(BaseModel):
    action_index: int = Field(..., ge=0, lt=N_ACTIONS, description="Discrete action index in [0, 8]")
    delta_focus_minutes: float = Field(..., description=f"Change in focus duration in minutes ({-MAX_DF}, 0, {+MAX_DF})")
    delta_productivity_target: float = Field(..., description=f"Change in productivity target ({-MAX_DG}, 0, {+MAX_DG})")
    proposed_focus_minutes: float = Field(..., ge=F_MIN, le=F_MAX, description="Bounded new focus duration")
    proposed_productivity_target: float = Field(..., ge=G_MIN, le=G_MAX, description="Bounded new productivity target")
    description: str = Field(..., description="Human-readable description of the recommendation")


class AdaptationResponse(BaseModel):
    status: str = Field(default="success")
    model_version: str = Field(default=MODEL_VERSION)
    recommendation_only: bool = Field(
        default=True,
        description="Advisory flag confirming this recommendation must not automatically mutate user schedule or targets",
    )
    disclaimer: str = Field(
        default="Advisory recommendation only. Node.js backend must independently validate and require user consent before applying changes."
    )
    discretized_state: DiscretizedState
    recommendation: ActionRecommendation
    candidate_q_values: List[float] = Field(
        ...,
        description="Q-values for all 9 discrete actions for the current state",
    )


class HealthResponse(BaseModel):
    status: str = Field(..., description="'healthy' or 'degraded'")
    service: str = Field(..., description="Service identifier")
    model_loaded: bool = Field(..., description="Whether a valid trained policy is loaded")
    policy_ready: bool = Field(..., description="Whether the service can perform inference")
    policy_path: Optional[str] = Field(None, description="Path or source of active policy")


class ModelInfoResponse(BaseModel):
    model_name: str
    version: str
    algorithm: str
    state_space_size: int
    action_space_size: int
    bin_threshold: float
    bounds: Dict[str, Any]
    actions: List[Dict[str, Any]]
    policy_loaded: bool
    policy_metadata: Optional[Dict[str, Any]] = None
