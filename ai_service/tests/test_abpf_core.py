import pytest
from ai_service.app.config import (
    ACTIONS,
    BIN_THRESH,
    F_MAX,
    F_MIN,
    G_MAX,
    G_MIN,
    N_ACTIONS,
    N_STATES,
)
from ai_service.app.core.abpf import (
    apply_action_bounds,
    bin3,
    calculate_state_index,
    get_action_details,
    get_all_actions_metadata,
)


def test_bin3_discretization():
    # Below baseline
    assert bin3(-0.081) == 0
    assert bin3(-0.5) == 0
    assert bin3(-1.0) == 0

    # Approximately baseline (inclusive interval [-0.08, +0.08])
    assert bin3(-0.08) == 1
    assert bin3(-0.04) == 1
    assert bin3(0.0) == 1
    assert bin3(0.04) == 1
    assert bin3(0.08) == 1

    # Above baseline
    assert bin3(0.081) == 2
    assert bin3(0.5) == 2
    assert bin3(1.0) == 2


def test_calculate_state_index_extremes():
    # All signals below baseline: 0 + 3*0 + 9*0 + 27*0 = 0
    assert calculate_state_index(-0.2, -0.2, -0.2, -0.2) == 0

    # All signals at baseline: 1 + 3*1 + 9*1 + 27*1 = 40 (center state)
    assert calculate_state_index(0.0, 0.0, 0.0, 0.0) == 40

    # All signals above baseline: 2 + 3*2 + 9*2 + 27*2 = 80 (maximum state)
    assert calculate_state_index(0.2, 0.2, 0.2, 0.2) == 80


def test_calculate_state_index_bijectivity():
    # Verify that all 3^4 = 81 discrete states are uniquely generated
    visited_indices = set()
    test_deviations = [-0.15, 0.0, 0.15]  # maps to bin 0, 1, 2

    for d_c in test_deviations:
        for d_p in test_deviations:
            for d_i in test_deviations:
                for d_b in test_deviations:
                    s_idx = calculate_state_index(d_c, d_p, d_i, d_b)
                    assert 0 <= s_idx < N_STATES
                    visited_indices.add(s_idx)

    assert len(visited_indices) == N_STATES
    assert visited_indices == set(range(N_STATES))


def test_action_space_dimensions_and_values():
    assert len(ACTIONS) == N_ACTIONS
    expected_dfs = {-3.0, 0.0, 3.0}
    expected_dgs = {-0.04, 0.0, 0.04}

    actual_dfs = {df for df, dg in ACTIONS}
    actual_dgs = {round(dg, 4) for df, dg in ACTIONS}

    assert actual_dfs == expected_dfs
    assert actual_dgs == expected_dgs


def test_apply_action_bounds_interior():
    f, g = apply_action_bounds(45.0, 0.60, 3.0, 0.04)
    assert f == 48.0
    assert g == 0.64

    f, g = apply_action_bounds(50.0, 0.50, -3.0, -0.04)
    assert f == 47.0
    assert g == 0.46


def test_apply_action_bounds_clipping():
    # Lower bound clipping (F_MIN=15.0, G_MIN=0.10)
    f, g = apply_action_bounds(16.0, 0.12, -3.0, -0.04)
    assert f == F_MIN
    assert g == G_MIN

    f, g = apply_action_bounds(F_MIN, G_MIN, -3.0, -0.04)
    assert f == F_MIN
    assert g == G_MIN

    # Upper bound clipping (F_MAX=90.0, G_MAX=1.00)
    f, g = apply_action_bounds(89.0, 0.98, 3.0, 0.04)
    assert f == F_MAX
    assert g == G_MAX

    f, g = apply_action_bounds(F_MAX, G_MAX, 3.0, 0.04)
    assert f == F_MAX
    assert g == G_MAX


def test_action_catalog():
    actions = get_all_actions_metadata()
    assert len(actions) == 9
    for i, a in enumerate(actions):
        assert a["action_index"] == i
        assert "delta_focus_minutes" in a
        assert "delta_productivity_target" in a
        assert "description" in a
