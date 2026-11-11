from pathlib import Path
import numpy as np
import pytest

from ai_service.app.config import N_ACTIONS, N_STATES
from ai_service.app.core.policy_loader import PolicyManager, PolicyNotLoadedError


def test_policy_manager_initial_state():
    pm = PolicyManager(policy_path=Path("non_existent_policy.npy"))
    assert not pm.is_loaded
    assert pm.policy_path == Path("non_existent_policy.npy")

    with pytest.raises(PolicyNotLoadedError, match="No trained Q-learning policy"):
        pm.predict(0)


def test_policy_manager_load_nonexistent(tmp_path):
    fake_path = tmp_path / "missing.npy"
    pm = PolicyManager(policy_path=fake_path)
    success = pm.load_policy()
    assert not success
    assert not pm.is_loaded


def test_policy_manager_invalid_shape(tmp_path):
    bad_table = np.zeros((80, 9))
    bad_path = tmp_path / "bad_shape.npy"
    np.save(str(bad_path), bad_table)

    pm = PolicyManager(policy_path=bad_path)
    success = pm.load_policy()
    assert not success
    assert not pm.is_loaded
    assert "Invalid Q-table shape" in pm.metadata.get("error", "")


def test_policy_manager_nan_values(tmp_path):
    nan_table = np.zeros((N_STATES, N_ACTIONS))
    nan_table[0, 0] = np.nan
    nan_path = tmp_path / "nan.npy"
    np.save(str(nan_path), nan_table)

    pm = PolicyManager(policy_path=nan_path)
    success = pm.load_policy()
    assert not success
    assert not pm.is_loaded
    assert "non-finite" in pm.metadata.get("error", "")


def test_policy_manager_deterministic_fixture():
    pm = PolicyManager()
    # Create deterministic Q-table: action 5 has highest Q-value for state 10
    q = np.zeros((N_STATES, N_ACTIONS))
    q[10, 5] = 4.25
    pm.set_q_table_for_testing(q)

    assert pm.is_loaded
    action_idx, deltas, q_vals = pm.predict(10)
    assert action_idx == 5
    assert deltas == (0.0, 0.04)
    assert q_vals[5] == 4.25


def test_policy_manager_unload():
    pm = PolicyManager()
    q = np.zeros((N_STATES, N_ACTIONS))
    pm.set_q_table_for_testing(q)
    assert pm.is_loaded

    pm.unload()
    assert not pm.is_loaded
    with pytest.raises(PolicyNotLoadedError):
        pm.predict(0)
