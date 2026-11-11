import os
from pathlib import Path
from typing import Final, List, Tuple

# Research model parameters directly from main_corrected.py / ABPF paper
F_MIN: Final[float] = 15.0
F_MAX: Final[float] = 90.0

G_MIN: Final[float] = 0.10
G_MAX: Final[float] = 1.00

MAX_DF: Final[float] = 3.0
MAX_DG: Final[float] = 0.04

N_STATES: Final[int] = 81
N_ACTIONS: Final[int] = 9

BIN_THRESH: Final[float] = 0.08

# Actions defined exactly as in research model:
# (-3, 0, +3) minutes x (-0.04, 0, +0.04) target
ACTIONS: Final[List[Tuple[float, float]]] = [
    (dF, dG)
    for dF in (-MAX_DF, 0.0, MAX_DF)
    for dG in (-MAX_DG, 0.0, MAX_DG)
]

# Service settings
SERVICE_NAME: Final[str] = "athena-abpf-ai-service"
MODEL_VERSION: Final[str] = "1.0.0-abpf-qlearning"
BASE_DIR: Final[Path] = Path(__file__).resolve().parent.parent
DEFAULT_POLICY_PATH: Final[Path] = (
    Path(os.environ.get("ABPF_POLICY_PATH", BASE_DIR / "artifacts" / "q_table_seed42.npy"))
)
