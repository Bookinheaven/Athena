from fastapi.testclient import TestClient
import numpy as np
import pytest

from ai_service.app.config import N_ACTIONS, N_STATES
from ai_service.app.main import app, policy_manager

client = TestClient(app)


@pytest.fixture
def fixed_q_table():
    """Synthetic deterministic Q-table where action is predictable.

    For state 40 (neutral center state): highest action is index 4 (0m, 0.00).
    For state 0 (all signals low): highest action is index 6 (+3m, -0.04).
    For state 80 (all signals high): highest action is index 0 (-3m, -0.04).
    """
    q = np.zeros((N_STATES, N_ACTIONS))
    q[40, 4] = 10.0  # neutral hold
    q[0, 6] = 8.5    # focus +3, target -0.04
    q[80, 0] = 7.2   # focus -3, target -0.04
    return q


def test_adaptation_recommend_success_deterministic(fixed_q_table):
    policy_manager.set_q_table_for_testing(fixed_q_table)

    payload = {
        "current_focus_minutes": 25.0,
        "current_productivity_target": 0.50,
        "baseline": {
            "consistency": 0.70,
            "productivity": 0.65,
            "interruption_rate": 0.15,
            "burnout": 0.10,
        },
        "current_observation": {
            "consistency": 0.70,
            "productivity": 0.65,
            "interruption_rate": 0.15,
            "burnout": 0.10,
        },
    }

    res = client.post("/adaptation/recommend", json=payload)
    assert res.status_code == 200
    data = res.json()

    assert data["status"] == "success"
    assert data["recommendation_only"] is True
    assert "disclaimer" in data

    # Baseline == Observation -> all deviations 0 -> center state 40
    state_info = data["discretized_state"]
    assert state_info["state_index"] == 40
    assert state_info["deviations"]["delta_consistency"] == 0.0
    assert state_info["deviations"]["delta_productivity"] == 0.0
    assert state_info["deviations"]["delta_interruption_rate"] == 0.0
    assert state_info["deviations"]["delta_burnout"] == 0.0

    # For state 40, highest Q action is action 4 (0m, 0.0)
    rec = data["recommendation"]
    assert rec["action_index"] == 4
    assert rec["delta_focus_minutes"] == 0.0
    assert rec["delta_productivity_target"] == 0.0
    assert rec["proposed_focus_minutes"] == 25.0
    assert rec["proposed_productivity_target"] == 0.50


def test_adaptation_recommend_state_extremes(fixed_q_table):
    policy_manager.set_q_table_for_testing(fixed_q_table)

    # State 0: All observations significantly below baseline (> 0.08 deviation)
    payload_low = {
        "current_focus_minutes": 30.0,
        "current_productivity_target": 0.50,
        "baseline": {
            "consistency": 0.80,
            "productivity": 0.80,
            "interruption_rate": 0.80,
            "burnout": 0.80,
        },
        "current_observation": {
            "consistency": 0.20,
            "productivity": 0.20,
            "interruption_rate": 0.20,
            "burnout": 0.20,
        },
    }
    res = client.post("/adaptation/recommend", json=payload_low)
    assert res.status_code == 200
    data = res.json()
    assert data["discretized_state"]["state_index"] == 0
    # For state 0, highest action in fixture is action 6 (+3m, -0.04)
    assert data["recommendation"]["action_index"] == 6
    assert data["recommendation"]["proposed_focus_minutes"] == 33.0
    assert data["recommendation"]["proposed_productivity_target"] == 0.46


def test_adaptation_recommend_bounds_clipping(fixed_q_table):
    policy_manager.set_q_table_for_testing(fixed_q_table)

    # State 80: High burnout/interruption -> action 0 (-3m, -0.04)
    # Test clipping when already at minimum boundaries (15.0m, 0.10)
    payload_min = {
        "current_focus_minutes": 15.0,
        "current_productivity_target": 0.10,
        "baseline": {
            "consistency": 0.20,
            "productivity": 0.20,
            "interruption_rate": 0.20,
            "burnout": 0.20,
        },
        "current_observation": {
            "consistency": 0.80,
            "productivity": 0.80,
            "interruption_rate": 0.80,
            "burnout": 0.80,
        },
    }
    res = client.post("/adaptation/recommend", json=payload_min)
    assert res.status_code == 200
    data = res.json()
    assert data["discretized_state"]["state_index"] == 80
    assert data["recommendation"]["action_index"] == 0
    # 15m - 3m clips at 15.0; 0.10 - 0.04 clips at 0.10
    assert data["recommendation"]["proposed_focus_minutes"] == 15.0
    assert data["recommendation"]["proposed_productivity_target"] == 0.10


def test_adaptation_rejects_missing_fields():
    # Missing baseline.consistency
    payload = {
        "current_focus_minutes": 25.0,
        "current_productivity_target": 0.50,
        "baseline": {
            "productivity": 0.65,
            "interruption_rate": 0.15,
            "burnout": 0.10,
        },
        "current_observation": {
            "consistency": 0.70,
            "productivity": 0.65,
            "interruption_rate": 0.15,
            "burnout": 0.10,
        },
    }
    res = client.post("/adaptation/recommend", json=payload)
    assert res.status_code == 422


def test_adaptation_rejects_non_finite_values():
    from pydantic import ValidationError
    from ai_service.app.models.schemas import AdaptationRequest

    # Direct model validation on NaN
    with pytest.raises(ValidationError) as exc_info:
        AdaptationRequest(
            current_focus_minutes=float("nan"),
            current_productivity_target=0.50,
            baseline={"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
            current_observation={"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
        )
    assert "must be a finite number" in str(exc_info.value)

    # Direct model validation on Inf
    with pytest.raises(ValidationError) as exc_info:
        AdaptationRequest(
            current_focus_minutes=25.0,
            current_productivity_target=0.50,
            baseline={"consistency": float("inf"), "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
            current_observation={"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
        )
    assert "must be a finite number" in str(exc_info.value)

    # Raw HTTP request with string representation of NaN
    raw_payload_nan = '{"current_focus_minutes": NaN, "current_productivity_target": 0.50, "baseline": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1}, "current_observation": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1}}'
    res = client.post("/adaptation/recommend", content=raw_payload_nan, headers={"Content-Type": "application/json"})
    assert res.status_code in (400, 422)


def test_adaptation_rejects_out_of_bounds_inputs():
    # Focus duration < 15.0m
    payload_low_focus = {
        "current_focus_minutes": 10.0,
        "current_productivity_target": 0.50,
        "baseline": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
        "current_observation": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
    }
    res = client.post("/adaptation/recommend", json=payload_low_focus)
    assert res.status_code == 422

    # Focus duration > 90.0m
    payload_high_focus = {
        "current_focus_minutes": 120.0,
        "current_productivity_target": 0.50,
        "baseline": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
        "current_observation": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
    }
    res = client.post("/adaptation/recommend", json=payload_high_focus)
    assert res.status_code == 422

    # Target > 1.00
    payload_high_target = {
        "current_focus_minutes": 30.0,
        "current_productivity_target": 1.50,
        "baseline": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
        "current_observation": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
    }
    res = client.post("/adaptation/recommend", json=payload_high_target)
    assert res.status_code == 422

    # Negative observation score
    payload_negative = {
        "current_focus_minutes": 30.0,
        "current_productivity_target": 0.50,
        "baseline": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
        "current_observation": {"consistency": -0.1, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
    }
    res = client.post("/adaptation/recommend", json=payload_negative)
    assert res.status_code == 422


def test_adaptation_policy_not_loaded_returns_503():
    policy_manager.unload()

    payload = {
        "current_focus_minutes": 25.0,
        "current_productivity_target": 0.50,
        "baseline": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
        "current_observation": {"consistency": 0.7, "productivity": 0.6, "interruption_rate": 0.1, "burnout": 0.1},
    }
    res = client.post("/adaptation/recommend", json=payload)
    assert res.status_code == 503
    data = res.json()
    assert data["detail"]["error"] == "PolicyNotLoaded"
    assert "Inference cannot be performed" in data["detail"]["message"]


def test_adaptation_with_default_trained_policy_artifact():
    from ai_service.app.config import DEFAULT_POLICY_PATH
    loaded = policy_manager.load_policy(DEFAULT_POLICY_PATH)
    assert loaded is True
    assert policy_manager.is_loaded is True

    payload = {
        "current_focus_minutes": 45.0,
        "current_productivity_target": 0.70,
        "baseline": {
            "consistency": 0.75,
            "productivity": 0.70,
            "interruption_rate": 0.10,
            "burnout": 0.05,
        },
        "current_observation": {
            "consistency": 0.50,  # below baseline (drop of 0.25)
            "productivity": 0.50,  # below baseline (drop of 0.20)
            "interruption_rate": 0.40,  # above baseline (spike of 0.30)
            "burnout": 0.35,  # above baseline (spike of 0.30)
        },
    }
    res = client.post("/adaptation/recommend", json=payload)
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "success"
    assert data["recommendation_only"] is True
    assert 0 <= data["recommendation"]["action_index"] < 9
    assert 15.0 <= data["recommendation"]["proposed_focus_minutes"] <= 90.0
    assert 0.10 <= data["recommendation"]["proposed_productivity_target"] <= 1.00
    assert len(data["candidate_q_values"]) == 9

