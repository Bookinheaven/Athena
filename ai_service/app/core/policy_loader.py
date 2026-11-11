import hashlib
import logging
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

from ai_service.app.config import ACTIONS, N_ACTIONS, N_STATES

logger = logging.getLogger("abpf.policy")


class PolicyNotLoadedError(RuntimeError):
    """Raised when an inference operation is requested but no valid policy is loaded."""
    pass


class PolicyManager:
    """Manages tabular Q-learning policy lifecycle, validation, and deterministic inference."""

    def __init__(self, policy_path: Optional[Path] = None):
        self._policy_path: Optional[Path] = policy_path
        self._q_table: Optional[np.ndarray] = None
        self._is_loaded: bool = False
        self._metadata: Dict[str, object] = {}

    @property
    def is_loaded(self) -> bool:
        return self._is_loaded

    @property
    def policy_path(self) -> Optional[Path]:
        return self._policy_path

    @property
    def metadata(self) -> Dict[str, object]:
        return dict(self._metadata)

    def load_policy(self, path: Optional[Path] = None) -> bool:
        """Load and validate a pre-trained Q-table artifact from disk."""
        target_path = Path(path) if path is not None else self._policy_path
        if target_path is None or not target_path.exists():
            logger.warning("Policy file not found at %s. Service operating without policy.", target_path)
            self._is_loaded = False
            self._q_table = None
            self._metadata = {"error": f"Policy file not found: {target_path}"}
            return False

        try:
            q_table = np.load(str(target_path))
            if q_table.shape != (N_STATES, N_ACTIONS):
                raise ValueError(
                    f"Invalid Q-table shape {q_table.shape}. Expected ({N_STATES}, {N_ACTIONS})."
                )

            if not np.all(np.isfinite(q_table)):
                raise ValueError("Q-table contains non-finite values (NaN or Inf).")

            self._q_table = q_table.astype(float)
            self._policy_path = target_path
            self._is_loaded = True

            sha256 = hashlib.sha256(self._q_table.tobytes()).hexdigest()
            non_zeros = int(np.count_nonzero(self._q_table))
            visited_states = int(np.sum(np.any(self._q_table != 0, axis=1)))

            self._metadata = {
                "path": str(target_path),
                "sha256": sha256,
                "shape": list(self._q_table.shape),
                "non_zeros": non_zeros,
                "visited_states": visited_states,
                "status": "ready",
            }
            logger.info("Successfully loaded policy from %s (sha256=%s)", target_path, sha256[:8])
            return True

        except Exception as exc:
            logger.error("Failed to load policy from %s: %s", target_path, exc)
            self._is_loaded = False
            self._q_table = None
            self._metadata = {"error": f"Failed to load: {str(exc)}"}
            return False

    def unload(self) -> None:
        """Unload policy from memory."""
        self._q_table = None
        self._is_loaded = False
        self._metadata = {"status": "unloaded"}

    def set_q_table_for_testing(self, q_table: np.ndarray, metadata: Optional[Dict[str, object]] = None) -> None:
        """Inject a test Q-table directly without disk IO for deterministic tests."""
        if q_table.shape != (N_STATES, N_ACTIONS):
            raise ValueError(f"Invalid shape {q_table.shape}")
        self._q_table = q_table.astype(float)
        self._is_loaded = True
        self._metadata = metadata or {"source": "in_memory_fixture", "status": "ready"}

    def predict(self, state_index: int) -> Tuple[int, Tuple[float, float], List[float]]:
        """Perform greedy action selection pi(S_t) = argmax_a Q(S_t, a).

        Returns:
            Tuple of:
                - best_action_index (int: 0..8)
                - (delta_focus, delta_target) (Tuple[float, float])
                - q_values_for_state (List[float] of length 9)
        """
        if not self._is_loaded or self._q_table is None:
            raise PolicyNotLoadedError(
                "No trained Q-learning policy is currently loaded. Cannot generate adaptation recommendation."
            )

        if not (0 <= state_index < N_STATES):
            raise ValueError(f"State index {state_index} out of range [0, {N_STATES - 1}].")

        q_row = self._q_table[state_index]
        best_action = int(np.argmax(q_row))
        action_deltas = ACTIONS[best_action]
        return best_action, action_deltas, q_row.tolist()
