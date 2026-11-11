import logging
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI, HTTPException, status
from fastapi.responses import JSONResponse

from ai_service.app.config import (
    BIN_THRESH,
    DEFAULT_POLICY_PATH,
    F_MAX,
    F_MIN,
    G_MAX,
    G_MIN,
    MAX_DF,
    MAX_DG,
    MODEL_VERSION,
    N_ACTIONS,
    N_STATES,
    SERVICE_NAME,
)
from ai_service.app.core.abpf import (
    apply_action_bounds,
    bin3,
    calculate_state_index,
    get_action_details,
    get_all_actions_metadata,
)
from ai_service.app.core.policy_loader import PolicyManager, PolicyNotLoadedError
from ai_service.app.models.schemas import (
    ActionRecommendation,
    AdaptationRequest,
    AdaptationResponse,
    DiscretizedState,
    HealthResponse,
    ModelInfoResponse,
    StateDeviations,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger(SERVICE_NAME)

policy_manager = PolicyManager(policy_path=DEFAULT_POLICY_PATH)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    logger.info("Starting Athena ABPF AI Service...")
    loaded = policy_manager.load_policy()
    if loaded:
        logger.info("Default ABPF policy loaded successfully on startup.")
    else:
        logger.warning("No valid ABPF policy loaded on startup. Service running in degraded mode.")
    yield
app = FastAPI(
    title="Athena ABPF AI Service",
    description="Adaptive Behavioral Productivity Framework (ABPF) Q-Learning Service",
    version=MODEL_VERSION,
    lifespan=lifespan,
)

import math
from fastapi.exceptions import RequestValidationError


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request, exc: RequestValidationError):
    sanitized_errors = []
    for err in exc.errors():
        sanitized_errors.append({
            "loc": list(err.get("loc", [])),
            "msg": str(err.get("msg", "")),
            "type": str(err.get("type", "")),
        })
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={"detail": sanitized_errors},
    )



@app.get("/health", response_model=HealthResponse, tags=["Diagnostics"])
def health_check():
    """Verify service readiness and model availability."""
    is_ready = policy_manager.is_loaded
    return HealthResponse(
        status="healthy" if is_ready else "degraded",
        service=SERVICE_NAME,
        model_loaded=is_ready,
        policy_ready=is_ready,
        policy_path=str(policy_manager.policy_path.name) if policy_manager.policy_path else None,
    )


@app.get("/model/info", response_model=ModelInfoResponse, tags=["Model"])
def model_info():
    """Retrieve model metadata, parameter bounds, action space, and policy status."""
    raw_meta = policy_manager.metadata
    sanitized_meta = {
        k: v for k, v in raw_meta.items()
        if k not in ("path",)  # do not expose host filesystem paths
    }
    if "path" in raw_meta:
        sanitized_meta["artifact_name"] = str(policy_manager.policy_path.name) if policy_manager.policy_path else None

    return ModelInfoResponse(
        model_name="ABPF Tabular Q-Learning",
        version=MODEL_VERSION,
        algorithm="Tabular Q-learning (greedy inference)",
        state_space_size=N_STATES,
        action_space_size=N_ACTIONS,
        bin_threshold=BIN_THRESH,
        bounds={
            "focus_duration_minutes": {"min": F_MIN, "max": F_MAX, "max_step": MAX_DF},
            "productivity_target": {"min": G_MIN, "max": G_MAX, "max_step": MAX_DG},
        },
        actions=get_all_actions_metadata(),
        policy_loaded=policy_manager.is_loaded,
        policy_metadata=sanitized_meta or None,
    )


@app.post("/adaptation/recommend", response_model=AdaptationResponse, tags=["Adaptation"])
def get_adaptation_recommendation(payload: AdaptationRequest):
    """Generate a bounded parameter adjustment recommendation from validated behavioral data.

    Calculates 4 baseline deviations (dC, dP, dI, dB), discretizes into 81 states,
    and queries the trained Q-learning policy.
    """
    if not policy_manager.is_loaded:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": "PolicyNotLoaded",
                "message": (
                    "No trained ABPF Q-learning policy is currently loaded. "
                    "Inference cannot be performed without a valid model policy."
                ),
                "status": "unavailable",
            },
        )

    # 1. Calculate baseline deviations
    d_c = round(payload.current_observation.consistency - payload.baseline.consistency, 4)
    d_p = round(payload.current_observation.productivity - payload.baseline.productivity, 4)
    d_i = round(payload.current_observation.interruption_rate - payload.baseline.interruption_rate, 4)
    d_b = round(payload.current_observation.burnout - payload.baseline.burnout, 4)

    # 2. Compute state index and bin details
    bin_c = bin3(d_c)
    bin_p = bin3(d_p)
    bin_i = bin3(d_i)
    bin_b = bin3(d_b)
    s_idx = calculate_state_index(d_c, d_p, d_i, d_b)

    # 3. Query policy (greedy inference)
    try:
        action_idx, (df, dg), q_values = policy_manager.predict(s_idx)
    except PolicyNotLoadedError as err:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": "PolicyNotLoaded", "message": str(err)},
        )

    # 4. Compute bounded proposed values
    proposed_f, proposed_g = apply_action_bounds(
        payload.current_focus_minutes,
        payload.current_productivity_target,
        df,
        dg,
    )

    action_meta = get_action_details(action_idx)

    return AdaptationResponse(
        status="success",
        model_version=MODEL_VERSION,
        recommendation_only=True,
        disclaimer=(
            "Advisory recommendation only. Node.js backend must independently validate "
            "and require user consent before applying changes to schedules or targets."
        ),
        discretized_state=DiscretizedState(
            state_index=s_idx,
            bin_threshold=BIN_THRESH,
            deviations=StateDeviations(
                delta_consistency=d_c,
                delta_productivity=d_p,
                delta_interruption_rate=d_i,
                delta_burnout=d_b,
            ),
            bins={
                "consistency_bin": bin_c,
                "productivity_bin": bin_p,
                "interruption_bin": bin_i,
                "burnout_bin": bin_b,
            },
        ),
        recommendation=ActionRecommendation(
            action_index=action_idx,
            delta_focus_minutes=df,
            delta_productivity_target=dg,
            proposed_focus_minutes=proposed_f,
            proposed_productivity_target=proposed_g,
            description=str(action_meta["description"]),
        ),
        candidate_q_values=q_values,
    )
