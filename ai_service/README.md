# Athena ABPF AI Service

FastAPI microservice implementing the Adaptive Behavioral Productivity Framework (ABPF) tabular Q-learning inference engine.

## Overview

The ABPF AI service provides bounded, research-grounded adaptation recommendations for focus durations and daily productivity targets. It encapsulates the Q-learning policy defined in Athena's behavioral research paper ("An Adaptive AI-Driven Productivity Framework Using Behavioral Analytics and Reinforcement Learning").

### Key Architectural Invariants

- **Separation of Concerns:** Training is strictly decoupled from inference. Inference is an $O(1)$ table lookup against a validated, pre-trained policy matrix.
- **Safety Bounds:**
  - Focus duration ($F$): $[15.0, 90.0]$ minutes. Daily step: $\Delta F \in \{-3, 0, +3\}$ minutes.
  - Productivity target ($G$): $[0.10, 1.00]$. Daily step: $\Delta G \in \{-0.04, 0, +0.04\}$.
- **Advisory Only:** Responses carry `recommendation_only: true`. Recommendations never directly mutate user schedules, goals, or database state.
- **No Direct DB Access:** The Python service does not connect to PostgreSQL. Behavioral data is validated and passed in by the Express backend.

## API Endpoints

### 1. `GET /health`
Returns service readiness and whether a trained policy artifact is currently loaded in memory.
- `status`: `"healthy"` (policy loaded) | `"degraded"` (no policy loaded)
- `model_loaded`: boolean
- `policy_ready`: boolean

### 2. `GET /model/info`
Returns algorithmic metadata, state space dimensions (81), action catalog (9 actions), and parameter bounds.

### 3. `POST /adaptation/recommend`
Evaluates normalized behavioral observations against a 5-day baseline and returns a bounded adjustment recommendation.

**Request Payload:**
```json
{
  "current_focus_minutes": 25.0,
  "current_productivity_target": 0.60,
  "baseline": {
    "consistency": 0.75,
    "productivity": 0.70,
    "interruption_rate": 0.12,
    "burnout": 0.08
  },
  "current_observation": {
    "consistency": 0.55,
    "productivity": 0.52,
    "interruption_rate": 0.35,
    "burnout": 0.30
  }
}
```

**Response Payload (HTTP 200):**
```json
{
  "status": "success",
  "model_version": "1.0.0-abpf-qlearning",
  "recommendation_only": true,
  "disclaimer": "Advisory recommendation only. Node.js backend must independently validate and require user consent before applying changes to schedules or targets.",
  "discretized_state": {
    "state_index": 72,
    "bin_threshold": 0.08,
    "deviations": {
      "delta_consistency": -0.20,
      "delta_productivity": -0.18,
      "delta_interruption_rate": 0.23,
      "delta_burnout": 0.22
    },
    "bins": {
      "consistency_bin": 0,
      "productivity_bin": 0,
      "interruption_bin": 2,
      "burnout_bin": 2
    }
  },
  "recommendation": {
    "action_index": 0,
    "delta_focus_minutes": -3.0,
    "delta_productivity_target": -0.04,
    "proposed_focus_minutes": 22.0,
    "proposed_productivity_target": 0.56,
    "description": "Adjust focus duration by -3m, productivity target by -0.04"
  },
  "candidate_q_values": [...]
}
```

If no policy is loaded, returns HTTP 503 Service Unavailable with explicit error details without fabricating predictions.

## Running Tests

From the repository root:
```powershell
$env:PYTHONPATH="."
.venv\Scripts\pytest ai_service/tests -v
```

## Running the Service Locally

```powershell
.venv\Scripts\uvicorn ai_service.app.main:app --host 127.0.0.1 --port 8000 --reload
```
