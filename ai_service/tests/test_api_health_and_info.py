from fastapi.testclient import TestClient
import numpy as np

from ai_service.app.config import N_ACTIONS, N_STATES
from ai_service.app.main import app, policy_manager

client = TestClient(app)


def test_health_endpoint_when_loaded():
    # Inject loaded mock policy
    q = np.zeros((N_STATES, N_ACTIONS))
    policy_manager.set_q_table_for_testing(q)

    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "healthy"
    assert data["model_loaded"] is True
    assert data["policy_ready"] is True
    assert data["service"] == "athena-abpf-ai-service"


def test_health_endpoint_when_unloaded():
    policy_manager.unload()

    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "degraded"
    assert data["model_loaded"] is False
    assert data["policy_ready"] is False


def test_model_info_endpoint():
    q = np.zeros((N_STATES, N_ACTIONS))
    policy_manager.set_q_table_for_testing(q)

    res = client.get("/model/info")
    assert res.status_code == 200
    data = res.json()
    assert data["model_name"] == "ABPF Tabular Q-Learning"
    assert data["state_space_size"] == 81
    assert data["action_space_size"] == 9
    assert data["policy_loaded"] is True
    assert len(data["actions"]) == 9
    assert "focus_duration_minutes" in data["bounds"]
    assert "productivity_target" in data["bounds"]
    assert data["bounds"]["focus_duration_minutes"]["min"] == 15.0
    assert data["bounds"]["focus_duration_minutes"]["max"] == 90.0
    assert data["bounds"]["productivity_target"]["min"] == 0.10
    assert data["bounds"]["productivity_target"]["max"] == 1.00
