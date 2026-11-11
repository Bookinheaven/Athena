from typing import Dict, List, Tuple
from ai_service.app.config import (
    ACTIONS,
    BIN_THRESH,
    F_MAX,
    F_MIN,
    G_MAX,
    G_MIN,
    MAX_DF,
    MAX_DG,
    N_ACTIONS,
    N_STATES,
)


def bin3(deviation: float) -> int:
    """Discretize a baseline-relative deviation into three bins.

    Returns:
        0: below baseline (deviation < -0.08)
        1: approximately baseline (-0.08 <= deviation <= 0.08)
        2: above baseline (deviation > 0.08)
    """
    if deviation < -BIN_THRESH:
        return 0
    if deviation > BIN_THRESH:
        return 2
    return 1


def calculate_state_index(
    delta_c: float,
    delta_p: float,
    delta_i: float,
    delta_b: float,
) -> int:
    """Compute state index from 4 baseline-relative deviations.

    State encoding matches main_corrected.py:
        S = bin3(dC) + 3*bin3(dP) + 9*bin3(dI) + 27*bin3(dB)
    Yields 3^4 = 81 discrete states in range [0, 80].
    """
    return (
        bin3(delta_c)
        + 3 * bin3(delta_p)
        + 9 * bin3(delta_i)
        + 27 * bin3(delta_b)
    )


def apply_action_bounds(
    current_focus: float,
    current_target: float,
    delta_focus: float,
    delta_target: float,
) -> Tuple[float, float]:
    """Apply action adjustment subject to research safety bounds.

    Bounds:
        Focus duration: [15.0, 90.0] minutes
        Productivity target: [0.10, 1.00]
    """
    proposed_f = min(max(current_focus + delta_focus, F_MIN), F_MAX)
    proposed_g = min(max(current_target + delta_target, G_MIN), G_MAX)
    return round(proposed_f, 2), round(proposed_g, 4)


def get_action_details(action_index: int) -> Dict[str, object]:
    """Retrieve action description and deltas for a given discrete action index."""
    if not (0 <= action_index < N_ACTIONS):
        raise ValueError(f"Invalid action index {action_index}. Must be in [0, {N_ACTIONS - 1}].")

    df, dg = ACTIONS[action_index]
    return {
        "action_index": action_index,
        "delta_focus_minutes": df,
        "delta_productivity_target": dg,
        "description": (
            f"Adjust focus duration by {df:+.0f}m, "
            f"productivity target by {dg:+.2f}"
        ),
    }


def get_all_actions_metadata() -> List[Dict[str, object]]:
    """Return static catalog of all 9 discrete actions."""
    return [get_action_details(idx) for idx in range(N_ACTIONS)]
