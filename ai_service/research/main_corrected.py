"""
Adaptive Behavioral Productivity Framework (ABPF)
==================================================

Q-learning simulation of the ABPF decision policy.

RL formulation
--------------

State:
    S_t = discretized deviations of
          C_t, P_t, I_t, B_t
          from the user's personalized calibration baseline.

    3 bins per dimension -> 3^4 = 81 states.

Action:
    A_t = (ΔF_t, ΔG_t)

    ΔF ∈ {-3, 0, +3} minutes
    ΔG ∈ {-0.04, 0, +0.04}

    3 × 3 = 9 actions.

Reward:
    R_t = APS_(t+1) - APS_t

Q-learning:
    Q(s,a) <- Q(s,a) +
              α [r + γ max_a' Q(s',a') - Q(s,a)]

Training:
    - 4,000 episodes
    - ε-greedy exploration
    - ε decays from 1.0 to 0.05
    - all four archetypes are sampled

Evaluation:
    - exploration disabled
    - greedy policy
    - 60 held-out synthetic users
    - 15 users per archetype

Important:
    Each behavioral day is simulated exactly once.
    The resulting DayResult is carried forward to the next
    timestep, preventing duplicate environment transitions.

Reproducibility:
    - No Python hash() is used for random seeds.
    - Training and evaluation seeds are explicitly separated.

Relationship to the paper's Eqs. (1)-(2):
    The paper's closed-form update rules
        F_(t+1) = F_t + a*C_t + b*P_t - g*I_t - d*B_t      (Eq. 1)
        G_(t+1) = G_t + l*P_t + m*C_t - q*B_t              (Eq. 2)
    describe the *functional form* of an adaptive controller but are
    NOT implemented literally here. This script instead learns a
    tabular Q-learning policy pi(S_t) that outputs a discrete
    (delta_F, delta_G) pair directly from the ACTIONS grid below,
    replacing the hand-set coefficients a, b, g, d, l, m, q with a
    learned action-selection policy. Any coefficient table in the
    paper that lists numeric values for a, b, g, d, l, m, q describes
    a separate, non-implemented closed-form variant and should not be
    read as configuration used by this script.
"""

import argparse
import json
from typing import NamedTuple

import numpy as np


# ================================================================
# Configuration
# ================================================================

N_DAYS = 60
CAL_DAYS = 5

ARCHETYPES = [
    "consistent",
    "erratic",
    "overloaded",
    "improving",
]

# ------------------------------------------------
# Focus-duration limits
# ------------------------------------------------

F_MIN = 15.0
F_MAX = 90.0

# ------------------------------------------------
# Productivity-target limits
# ------------------------------------------------

G_MIN = 0.10
G_MAX = 1.00

# ------------------------------------------------
# Maximum daily controller adjustment
# ------------------------------------------------

MAX_DF = 3.0
MAX_DG = 0.04

# ------------------------------------------------
# RL dimensions
# ------------------------------------------------

N_STATES = 81
N_ACTIONS = 9

# ------------------------------------------------
# Q-learning parameters
# ------------------------------------------------

ALPHA_LR = 0.15
GAMMA_RL = 0.90

# ------------------------------------------------
# Exploration parameters
# ------------------------------------------------

EPS_START = 1.00
EPS_END = 0.05

# ------------------------------------------------
# Training
# ------------------------------------------------

N_TRAIN_EPISODES = 4000

# ------------------------------------------------
# Evaluation
# ------------------------------------------------

N_TEST_PER_ARCH = 15

# ------------------------------------------------
# State discretization
# ------------------------------------------------

BIN_THRESH = 0.08

# ------------------------------------------------
# Random seeds
# ------------------------------------------------

DEFAULT_TRAIN_SEED = 42
DEFAULT_EVAL_SEED = 999

ROBUSTNESS_SEEDS = [
    1,
    7,
    42,
    99,
    123,
    2024,
    31415,
]

# Explicitly separate evaluation from training seeds.
EVAL_SEED_OFFSET = 100_000


# ================================================================
# Action space
# ================================================================

ACTIONS = [
    (dF, dG)
    for dF in (-MAX_DF, 0.0, MAX_DF)
    for dG in (-MAX_DG, 0.0, MAX_DG)
]


# ================================================================
# Daily environment result
# ================================================================

class DayResult(NamedTuple):
    """
    Complete result of one behavioral day.

    Using a NamedTuple prevents accidental positional unpacking
    errors such as swapping burnout and interruption rate.
    """

    F_score: float
    T_score: float
    C_score: float
    I_score: float
    B: float
    interruption_rate: float
    P: float
    L: float
    APS: float


# ================================================================
# Synthetic user model
# ================================================================

def ideal_trajectory(
    archetype: str,
    days: int,
    rng: np.random.Generator,
):
    """
    Generate the user's true underlying ideal focus duration
    and productivity target for every day.
    """

    t = np.arange(days)

    if archetype == "consistent":

        f_ideal = (
            50
            + rng.normal(0, 3, days)
        )

        g_ideal = (
            0.65
            + rng.normal(0, 0.03, days)
        )

    elif archetype == "erratic":

        f_ideal = (
            45
            + rng.normal(0, 18, days)
        )

        g_ideal = (
            0.55
            + rng.normal(0, 0.15, days)
        )

    elif archetype == "overloaded":

        f_ideal = (
            55
            - 0.45 * t
            + rng.normal(0, 4, days)
        )

        g_ideal = (
            0.70
            - 0.006 * t
            + rng.normal(0, 0.03, days)
        )

    elif archetype == "improving":

        f_ideal = (
            35
            + 0.35 * t
            + rng.normal(0, 4, days)
        )

        g_ideal = (
            0.45
            + 0.005 * t
            + rng.normal(0, 0.03, days)
        )

    else:

        raise ValueError(
            f"Unknown archetype: {archetype}"
        )

    f_ideal = np.clip(
        f_ideal,
        F_MIN,
        F_MAX,
    )

    g_ideal = np.clip(
        g_ideal,
        G_MIN,
        G_MAX,
    )

    return f_ideal, g_ideal


# ================================================================
# State representation
# ================================================================

def bin3(x: float) -> int:
    """
    Convert a baseline-relative deviation into one of three bins.

        0 -> below baseline
        1 -> approximately baseline
        2 -> above baseline
    """

    if x < -BIN_THRESH:
        return 0

    if x > BIN_THRESH:
        return 2

    return 1


def state_index(
    dC: float,
    dP: float,
    dI: float,
    dB: float,
) -> int:
    """
    Convert four 3-level behavioral variables into
    one state index.

    Total states:

        3^4 = 81
    """

    return (
        bin3(dC)
        + 3 * bin3(dP)
        + 9 * bin3(dI)
        + 27 * bin3(dB)
    )


# ================================================================
# One behavioral day
# ================================================================

def simulate_day(
    F_t: float,
    G_t: float,
    f_ideal_t: float,
    g_ideal_t: float,
    prev_B: float,
    day_index: int,
    archetype: str,
    rng: np.random.Generator,
    perf_hist: list,
) -> DayResult:
    """
    Simulate exactly one behavioral day.

    This is the single source of truth for the environment.
    """

    # ------------------------------------------------------------
    # Normalized focus and target gaps
    # ------------------------------------------------------------

    f_gap = (
        F_t - f_ideal_t
    ) / (F_MAX - F_MIN)

    g_gap = (
        G_t - g_ideal_t
    ) / (G_MAX - G_MIN)

    gap = (
        0.5 * f_gap
        + 0.5 * g_gap
    )

    # ------------------------------------------------------------
    # Interruption rate
    # ------------------------------------------------------------

    noise = abs(
        rng.normal(0, 1)
    )

    interruption_rate = np.clip(
        0.15
        + 1.4 * max(gap, 0)
        + (
            0.25
            if archetype == "erratic"
            else 0.05
        ) * noise,
        0,
        1,
    )

    # Positive score:
    # higher = fewer interruptions.

    I_score = (
        1.0 - interruption_rate
    )

    # ------------------------------------------------------------
    # Burnout
    # ------------------------------------------------------------

    if gap > 0:

        B_t = np.clip(
            prev_B
            + 0.08 * gap,
            0,
            1,
        )

    else:

        B_t = np.clip(
            prev_B * 0.9,
            0,
            1,
        )

    # ------------------------------------------------------------
    # Focus score
    # ------------------------------------------------------------

    F_score = np.clip(
        1
        - (
            1.3 * max(gap, 0)
            + 0.6 * max(-gap, 0)
        )
        - 0.3 * B_t,
        0,
        1,
    )

    # ------------------------------------------------------------
    # Task completion score
    # ------------------------------------------------------------

    T_score = np.clip(
        1
        - (
            1.1 * max(gap, 0)
            + 0.5 * max(-gap, 0)
        )
        - 0.4 * interruption_rate,
        0,
        1,
    )

    # ------------------------------------------------------------
    # Productivity score
    # ------------------------------------------------------------

    P = (
        F_score
        + T_score
    ) / 2

    # ------------------------------------------------------------
    # Performance history
    # ------------------------------------------------------------

    perf_hist.append(P)

    recent_perf = perf_hist[-5:]

    if len(recent_perf) > 1:

        C_score = np.clip(
            1
            - np.std(recent_perf) / 0.35,
            0,
            1,
        )

    else:

        C_score = 0.7

    # ------------------------------------------------------------
    # Learning progress
    # ------------------------------------------------------------

    L_score = np.clip(
        0.01 * (day_index + 1),
        0,
        1,
    )

    # ------------------------------------------------------------
    # Adaptive Productivity Score
    # ------------------------------------------------------------

    APS = float(
        np.mean(
            [
                F_score,
                T_score,
                L_score,
                C_score,
                I_score,
            ]
        )
    )

    return DayResult(
        F_score=float(F_score),
        T_score=float(T_score),
        C_score=float(C_score),
        I_score=float(I_score),
        B=float(B_t),
        interruption_rate=float(interruption_rate),
        P=float(P),
        L=float(L_score),
        APS=APS,
    )


# ================================================================
# Calibration
# ================================================================

def run_calibration(
    archetype: str,
    rng: np.random.Generator,
):
    """
    Run the first CAL_DAYS using personalized F0/G0.

    The calibration state is simulated exactly once and the final
    calibration DayResult becomes the starting state for learning.
    """

    f_ideal, g_ideal = ideal_trajectory(
        archetype,
        N_DAYS,
        rng,
    )

    # Personalized initial settings
    F0 = float(
        np.mean(
            f_ideal[:CAL_DAYS]
        )
    )

    G0 = float(
        np.mean(
            g_ideal[:CAL_DAYS]
        )
    )

    perf_hist = []

    B = 0.05

    baseline_C = []
    baseline_P = []
    baseline_I = []
    baseline_B = []

    APS_history = []

    last_day = None

    # ------------------------------------------------------------
    # Calibration days
    # ------------------------------------------------------------

    for t in range(CAL_DAYS):

        day = simulate_day(
            F0,
            G0,
            f_ideal[t],
            g_ideal[t],
            B,
            t,
            archetype,
            rng,
            perf_hist,
        )

        B = day.B

        APS_history.append(
            day.APS
        )

        baseline_C.append(
            day.C_score
        )

        baseline_P.append(
            day.P
        )

        baseline_I.append(
            day.interruption_rate
        )

        baseline_B.append(
            day.B
        )

        last_day = day

    baseline = (
        float(np.mean(baseline_C)),
        float(np.mean(baseline_P)),
        float(np.mean(baseline_I)),
        float(np.mean(baseline_B)),
    )

    return (
        f_ideal,
        g_ideal,
        F0,
        G0,
        perf_hist,
        baseline,
        last_day,
        APS_history,
    )


# ================================================================
# Q-learning episode
# ================================================================

def simulate_episode(
    archetype: str,
    rng: np.random.Generator,
    Q: np.ndarray,
    epsilon: float,
    learn: bool,
):
    """
    Run one 60-day trajectory.

    Transition:

        S_t
          ↓
        A_t
          ↓
        F_(t+1), G_(t+1)
          ↓
        simulate day t+1
          ↓
        S_(t+1), R_t
          ↓
        Q update

    Each day is simulated exactly once.
    """

    (
        f_ideal,
        g_ideal,
        F,
        G,
        perf_hist,
        (
            C0,
            P0,
            I0,
            B0,
        ),
        day,
        APS_history,
    ) = run_calibration(
        archetype,
        rng,
    )

    APS_history = list(
        APS_history
    )

    # ------------------------------------------------------------
    # RL interaction
    #
    # Day CAL_DAYS - 1 is the final calibration day.
    # The first learned action affects the next day.
    # ------------------------------------------------------------

    for t in range(
        CAL_DAYS - 1,
        N_DAYS - 1,
    ):

        # --------------------------------------------------------
        # Current state
        # --------------------------------------------------------

        state = state_index(
            day.C_score - C0,
            day.P - P0,
            day.interruption_rate - I0,
            day.B - B0,
        )

        # --------------------------------------------------------
        # ε-greedy action selection
        # --------------------------------------------------------

        if (
            learn
            and rng.random() < epsilon
        ):

            action = int(
                rng.integers(
                    0,
                    N_ACTIONS,
                )
            )

        else:

            action = int(
                np.argmax(
                    Q[state]
                )
            )

        dF, dG = ACTIONS[action]

        # --------------------------------------------------------
        # Apply action with safety bounds
        # --------------------------------------------------------

        F_next = float(
            np.clip(
                F + dF,
                F_MIN,
                F_MAX,
            )
        )

        G_next = float(
            np.clip(
                G + dG,
                G_MIN,
                G_MAX,
            )
        )

        # --------------------------------------------------------
        # Simulate next day EXACTLY ONCE
        # --------------------------------------------------------

        next_day = simulate_day(
            F_next,
            G_next,
            f_ideal[t + 1],
            g_ideal[t + 1],
            day.B,
            t + 1,
            archetype,
            rng,
            perf_hist,
        )

        APS_history.append(
            next_day.APS
        )

        # --------------------------------------------------------
        # Reward
        #
        # R_t = APS_(t+1) - APS_t
        # --------------------------------------------------------

        reward = (
            next_day.APS
            - day.APS
        )

        # --------------------------------------------------------
        # Next state
        # --------------------------------------------------------

        next_state = state_index(
            next_day.C_score - C0,
            next_day.P - P0,
            next_day.interruption_rate - I0,
            next_day.B - B0,
        )

        # --------------------------------------------------------
        # Q-learning update
        # --------------------------------------------------------

        if learn:

            if t + 1 == N_DAYS - 1:

                # Terminal transition:
                # no future state value.

                target = reward

            else:

                target = (
                    reward
                    + GAMMA_RL
                    * np.max(
                        Q[next_state]
                    )
                )

            Q[state, action] += (
                ALPHA_LR
                * (
                    target
                    - Q[state, action]
                )
            )

        # --------------------------------------------------------
        # Carry the SAME environment state forward
        # --------------------------------------------------------

        F = F_next
        G = G_next

        day = next_day

    return np.array(
        APS_history
    )


# ================================================================
# Fixed baseline
# ================================================================

def simulate_fixed(
    archetype: str,
    rng: np.random.Generator,
):
    """
    Fixed baseline.

    F and G remain at their personalized calibration values
    for the entire 60-day trajectory.
    """

    (
        f_ideal,
        g_ideal,
        F0,
        G0,
        perf_hist,
        _baseline,
        day,
        APS_history,
    ) = run_calibration(
        archetype,
        rng,
    )

    APS_history = list(
        APS_history
    )

    B = day.B

    # ------------------------------------------------------------
    # Post-calibration days
    # ------------------------------------------------------------

    for t in range(
        CAL_DAYS,
        N_DAYS,
    ):

        day = simulate_day(
            F0,
            G0,
            f_ideal[t],
            g_ideal[t],
            B,
            t,
            archetype,
            rng,
            perf_hist,
        )

        B = day.B

        APS_history.append(
            day.APS
        )

    return np.array(
        APS_history
    )


# ================================================================
# Training
# ================================================================

def train_policy(
    seed: int = DEFAULT_TRAIN_SEED,
    n_episodes: int = N_TRAIN_EPISODES,
):
    """
    Train one Q-table from scratch.
    """

    Q = np.zeros(
        (
            N_STATES,
            N_ACTIONS,
        )
    )

    master_rng = (
        np.random.default_rng(seed)
    )

    final_week_aps_trace = []

    for episode in range(
        n_episodes
    ):

        # --------------------------------------------------------
        # Linear epsilon decay
        # --------------------------------------------------------

        progress = (
            episode
            / max(
                1,
                n_episodes - 1,
            )
        )

        epsilon = (
            EPS_START
            + (
                EPS_END
                - EPS_START
            )
            * progress
        )

        # --------------------------------------------------------
        # Balanced archetype sampling
        # --------------------------------------------------------

        archetype = ARCHETYPES[
            episode
            % len(ARCHETYPES)
        ]

        # --------------------------------------------------------
        # Independent episode seed
        # --------------------------------------------------------

        episode_seed = int(
            master_rng.integers(
                0,
                2**31 - 1,
            )
        )

        rng = np.random.default_rng(
            episode_seed
        )

        # --------------------------------------------------------
        # Run episode
        # --------------------------------------------------------

        APS = simulate_episode(
            archetype,
            rng,
            Q,
            epsilon,
            learn=True,
        )

        final_week_aps_trace.append(
            float(
                np.mean(
                    APS[-7:]
                )
            )
        )

    return (
        Q,
        final_week_aps_trace,
    )


# ================================================================
# Evaluation
# ================================================================

def evaluate(
    Q: np.ndarray,
    seed: int = DEFAULT_EVAL_SEED,
    n_per_arch: int = N_TEST_PER_ARCH,
):
    """
    Evaluate the learned greedy policy against the fixed baseline.

    Each learned/fixed pair uses the same user seed.

    Therefore both conditions experience the same underlying
    ideal trajectory and stochastic behavioral draws.
    """

    results = {}

    all_learned = []
    all_fixed = []

    for arch_index, archetype in enumerate(
        ARCHETYPES
    ):

        learned_finals = []
        fixed_finals = []

        for user_index in range(
            n_per_arch
        ):

            # ----------------------------------------------------
            # Fully deterministic user seed.
            #
            # No Python hash() is used.
            # ----------------------------------------------------

            user_seed = (
                seed * 100_000
                + arch_index * 1_000
                + user_index
            )

            rng_learned = (
                np.random.default_rng(
                    user_seed
                )
            )

            rng_fixed = (
                np.random.default_rng(
                    user_seed
                )
            )

            # ----------------------------------------------------
            # Learned policy
            #
            # epsilon = 0
            # exploration disabled
            # ----------------------------------------------------

            APS_learned = simulate_episode(
                archetype,
                rng_learned,
                Q,
                epsilon=0.0,
                learn=False,
            )

            # ----------------------------------------------------
            # Fixed baseline
            # ----------------------------------------------------

            APS_fixed = simulate_fixed(
                archetype,
                rng_fixed,
            )

            # ----------------------------------------------------
            # Final-week APS
            # ----------------------------------------------------

            learned_finals.append(
                float(
                    np.mean(
                        APS_learned[-7:]
                    )
                )
            )

            fixed_finals.append(
                float(
                    np.mean(
                        APS_fixed[-7:]
                    )
                )
            )

        # --------------------------------------------------------
        # Archetype statistics
        # --------------------------------------------------------

        learned_mean = float(
            np.mean(
                learned_finals
            )
        )

        fixed_mean = float(
            np.mean(
                fixed_finals
            )
        )

        relative_improvement = (
            100.0
            * (
                learned_mean
                - fixed_mean
            )
            / fixed_mean
        )

        results[archetype] = {
            "learned_final_week_APS":
                round(
                    learned_mean,
                    4,
                ),

            "fixed_final_week_APS":
                round(
                    fixed_mean,
                    4,
                ),

            "relative_improvement_pct":
                round(
                    relative_improvement,
                    2,
                ),
        }

        all_learned.extend(
            learned_finals
        )

        all_fixed.extend(
            fixed_finals
        )

    # ------------------------------------------------------------
    # Overall statistics
    # ------------------------------------------------------------

    overall_learned = float(
        np.mean(
            all_learned
        )
    )

    overall_fixed = float(
        np.mean(
            all_fixed
        )
    )

    overall_improvement = (
        100.0
        * (
            overall_learned
            - overall_fixed
        )
        / overall_fixed
    )

    results["OVERALL"] = {
        "learned_final_week_APS":
            round(
                overall_learned,
                4,
            ),

        "fixed_final_week_APS":
            round(
                overall_fixed,
                4,
            ),

        "relative_improvement_pct":
            round(
                overall_improvement,
                2,
            ),
    }

    return results


# ================================================================
# Validation
# ================================================================

def validate_q_table(
    Q: np.ndarray,
):
    """
    Basic Q-table sanity checks.
    """

    assert Q.shape == (
        N_STATES,
        N_ACTIONS,
    )

    assert np.all(
        np.isfinite(Q)
    )

    assert N_STATES == 81

    assert N_ACTIONS == 9

    assert (
        0 < ALPHA_LR <= 1
    )

    assert (
        0 <= GAMMA_RL <= 1
    )

    assert (
        EPS_START >= EPS_END
    )

    print(
        "Q-table validation: PASS"
    )


# ================================================================
# Robustness experiment
# ================================================================

def run_robustness(
    seeds,
    n_episodes=N_TRAIN_EPISODES,
):
    """
    Retrain from scratch for every training seed.

    Evaluation uses a separate deterministic seed derived from
    the training seed.

    Reports:
        - per-seed overall improvement
        - per-seed overloaded improvement
        - per-seed consistent improvement
        - mean ± standard deviation
        - minimum and maximum
    """

    overall_results = []
    overloaded_results = []
    consistent_results = []
    erratic_results = []
    improving_results = []

    print(
        f"Running robustness experiment across "
        f"{len(seeds)} training seeds..."
    )

    print()

    for train_seed in seeds:

        # --------------------------------------------------------
        # Train completely from scratch
        # --------------------------------------------------------

        Q, _ = train_policy(
            seed=train_seed,
            n_episodes=n_episodes,
        )

        # --------------------------------------------------------
        # Separate evaluation seed
        # --------------------------------------------------------

        eval_seed = (
            train_seed
            + EVAL_SEED_OFFSET
        )

        out = evaluate(
            Q,
            seed=eval_seed,
        )

        overall = out[
            "OVERALL"
        ][
            "relative_improvement_pct"
        ]

        overloaded = out[
            "overloaded"
        ][
            "relative_improvement_pct"
        ]

        consistent = out[
            "consistent"
        ][
            "relative_improvement_pct"
        ]

        erratic = out[
            "erratic"
        ][
            "relative_improvement_pct"
        ]

        improving = out[
            "improving"
        ][
            "relative_improvement_pct"
        ]

        overall_results.append(
            overall
        )

        overloaded_results.append(
            overloaded
        )

        consistent_results.append(
            consistent
        )

        erratic_results.append(
            erratic
        )

        improving_results.append(
            improving
        )

        print(
            f"seed={train_seed}: "
            f"overall={overall:+.2f}%  "
            f"consistent={consistent:+.2f}%  "
            f"erratic={erratic:+.2f}%  "
            f"overloaded={overloaded:+.2f}%  "
            f"improving={improving:+.2f}%"
        )

    # ------------------------------------------------------------
    # Summary helper
    # ------------------------------------------------------------

    def summarize(values):
        values = np.asarray(
            values,
            dtype=float,
        )

        return {
            "mean": float(
                np.mean(values)
            ),

            "std": float(
                np.std(
                    values,
                    ddof=1,
                )
            ),

            "min": float(
                np.min(values)
            ),

            "max": float(
                np.max(values)
            ),
        }

    summaries = {
        "overall": summarize(
            overall_results
        ),

        "consistent": summarize(
            consistent_results
        ),

        "erratic": summarize(
            erratic_results
        ),

        "overloaded": summarize(
            overloaded_results
        ),

        "improving": summarize(
            improving_results
        ),
    }

    print()
    print(
        "Summary across "
        f"{len(seeds)} seeds:"
    )

    for name, summary in summaries.items():

        print(
            f"  {name:12s} "
            f"mean={summary['mean']:+.2f}%  "
            f"std={summary['std']:.2f}%  "
            f"min={summary['min']:+.2f}%  "
            f"max={summary['max']:+.2f}%"
        )

    return summaries


# ================================================================
# Normal run
# ================================================================

def run_single(
    seed=DEFAULT_TRAIN_SEED,
    eval_seed=DEFAULT_EVAL_SEED,
    n_episodes=N_TRAIN_EPISODES,
):
    """
    Train and evaluate one Q-learning policy.
    """

    print(
        "Training Q-learning policy..."
    )

    Q, final_week_aps_trace = train_policy(
        seed=seed,
        n_episodes=n_episodes,
    )

    validate_q_table(
        Q
    )

    # ------------------------------------------------------------
    # Training diagnostics
    # ------------------------------------------------------------

    first_window = min(
        100,
        len(final_week_aps_trace),
    )

    first_100 = float(
        np.mean(
            final_week_aps_trace[
                :first_window
            ]
        )
    )

    last_100 = float(
        np.mean(
            final_week_aps_trace[
                -first_window:
            ]
        )
    )

    visited_states = int(
        np.sum(
            np.any(
                Q != 0,
                axis=1,
            )
        )
    )

    print(
        f"Mean training final-week APS "
        f"(first {first_window} episodes): "
        f"{first_100:.4f}"
    )

    print(
        f"Mean training final-week APS "
        f"(last {first_window} episodes):  "
        f"{last_100:.4f}"
    )

    print(
        f"States visited during training: "
        f"{visited_states}/{N_STATES}"
    )

    # ------------------------------------------------------------
    # Evaluation
    # ------------------------------------------------------------

    print(
        "\nEvaluating on held-out synthetic users..."
    )

    results = evaluate(
        Q,
        seed=eval_seed,
    )

    print(
        json.dumps(
            results,
            indent=2,
        )
    )

    return (
        Q,
        final_week_aps_trace,
        results,
    )


# ================================================================
# Command-line interface
# ================================================================

def main():

    parser = argparse.ArgumentParser(
        description=(
            "ABPF Q-learning simulation"
        )
    )

    parser.add_argument(
        "mode",
        nargs="?",
        default="run",
        choices=[
            "run",
            "robustness",
        ],
        help=(
            "run = one experiment; "
            "robustness = seven training seeds"
        ),
    )

    parser.add_argument(
        "--seed",
        type=int,
        default=DEFAULT_TRAIN_SEED,
        help="Training seed.",
    )

    parser.add_argument(
        "--eval-seed",
        type=int,
        default=DEFAULT_EVAL_SEED,
        help="Independent evaluation seed.",
    )

    parser.add_argument(
        "--episodes",
        type=int,
        default=N_TRAIN_EPISODES,
        help="Number of training episodes.",
    )

    args = parser.parse_args()

    # ------------------------------------------------------------
    # Normal run
    # ------------------------------------------------------------

    if args.mode == "run":

        run_single(
            seed=args.seed,
            eval_seed=args.eval_seed,
            n_episodes=args.episodes,
        )

    # ------------------------------------------------------------
    # Robustness run
    # ------------------------------------------------------------

    elif args.mode == "robustness":

        run_robustness(
            ROBUSTNESS_SEEDS,
            n_episodes=args.episodes,
        )


# ================================================================
# Entry point
# ================================================================

if __name__ == "__main__":
    main()