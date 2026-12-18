"""Model loading, input validation and inference."""
from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

import joblib
import numpy as np

from .features import FEATURES, RAW, compute_features

MODELS = Path(__file__).resolve().parents[1] / "models"

# Physical plausibility limits for the virtual sensors. Outside these, the
# READING is treated as a sensor failure — the model is not asked to explain it.
PLAUSIBLE = {
    "current": (-600.0, 900.0),
    "voltage": (250.0, 450.0),
    "temperature": (-40.0, 250.0),
    "vibration": (0.0, 50.0),
    "rpm": (-100.0, 13000.0),
    "operating_time": (0.0, 1e6),
}


@lru_cache
def load_model(name: str):
    path = MODELS / f"{name}.joblib"
    if not path.exists():
        raise FileNotFoundError(f"Model file not found: {path}. Run `python -m training.train`.")
    return joblib.load(path)


@lru_cache
def model_info() -> dict:
    return json.loads((MODELS / "model_info.json").read_text())


@lru_cache
def model_metrics() -> dict:
    return json.loads((MODELS / "metrics.json").read_text())


def validate(window: list[dict]) -> list[str]:
    """Detect sensor failures from the READINGS alone (missing, implausible, spiking)."""
    issues: list[str] = []
    now = window[-1]
    for k in RAW:
        v = now.get(k)
        if v is None or (isinstance(v, float) and math.isnan(v)):
            issues.append(f"{k}: missing reading")
            continue
        lo, hi = PLAUSIBLE[k]
        if not lo <= v <= hi:
            issues.append(f"{k}: implausible value {v:.1f}")
    # Rate-of-change limit for temperature (thermal inertia makes >8 °C/s impossible).
    if len(window) >= 2:
        a, b = window[-2], window[-1]
        dt = float(b["t"]) - float(a["t"])
        if dt > 0 and a.get("temperature") is not None and b.get("temperature") is not None:
            if abs(b["temperature"] - a["temperature"]) / dt > 8:
                issues.append("temperature: physically impossible rate of change")
    return issues


def predict(window: list[dict], model_name: str) -> tuple[str, dict[str, float], dict[str, float]]:
    model = load_model(model_name)
    clean = [s for s in window if all(s.get(k) is not None for k in RAW)]
    feats = compute_features(clean)
    x = np.array([[feats[f] for f in FEATURES]])
    proba = model.predict_proba(x)[0]
    probs = {str(c): float(p) for c, p in zip(model.classes_, proba)}
    condition = max(probs, key=probs.get)
    return condition, probs, feats
