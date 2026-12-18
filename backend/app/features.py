"""
Feature engineering — the ONLY place model inputs are defined.

Inputs are the six original sensor parameters. In addition to their latest
values, the model uses rolling-window statistics computed from those same six
streams (standard condition-monitoring preprocessing). A single snapshot cannot
tell "hot because of heavy load" from "hot because cooling failed"; the recent
RMS current can. Likewise, imbalance vibration scales with speed² while bearing
vibration barely depends on speed — the vibration-vs-rpm slope separates them.

The TypeScript port in frontend/src/lib/features.ts must produce identical
values; frontend/src/lib/features.test.ts checks this against vectors exported
by training/train.py.
"""
from __future__ import annotations

import math
from typing import Iterable, Sequence

RAW = ["current", "voltage", "temperature", "vibration", "rpm", "operating_time"]
DERIVED = ["current_rms_90s", "temp_rate_30s", "vib_mean_30s", "vib_std_30s", "rpm_mean_30s", "vib_rpm_slope_60s"]
FEATURES = RAW + DERIVED

Sample = dict  # keys: t + RAW


def _vals(window: Iterable[Sample], key: str) -> list[float]:
    return [float(s[key]) for s in window if s.get(key) is not None]


def _mean(v: Sequence[float]) -> float:
    return sum(v) / len(v) if v else 0.0


def _std(v: Sequence[float]) -> float:
    if len(v) < 2:
        return 0.0
    m = _mean(v)
    return math.sqrt(sum((x - m) ** 2 for x in v) / len(v))


def _slope(xs: Sequence[float], ys: Sequence[float], min_var: float) -> float:
    """Ordinary least-squares slope dy/dx; 0 when x barely varies."""
    n = len(xs)
    if n < 3:
        return 0.0
    mx, my = _mean(xs), _mean(ys)
    vx = sum((x - mx) ** 2 for x in xs) / n
    if vx < min_var:
        return 0.0
    cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / n
    return cov / vx


def compute_features(history: Sequence[Sample]) -> dict[str, float]:
    """history: chronologically ordered samples; the last one is 'now'."""
    now = history[-1]
    t = float(now["t"])

    def win(seconds: float) -> list[Sample]:
        return [s for s in history if t - seconds < float(s["t"]) <= t]

    w30, w60, w90 = win(30), win(60), win(90)
    feats = {k: float(now[k]) for k in RAW}

    cur = _vals(w90, "current")
    feats["current_rms_90s"] = math.sqrt(_mean([c * c for c in cur])) if cur else abs(feats["current"])

    pts = [(float(s["t"]), float(s["temperature"])) for s in w30 if s.get("temperature") is not None]
    feats["temp_rate_30s"] = _slope([p[0] for p in pts], [p[1] for p in pts], 1.0) * 60.0  # °C/min

    vib = _vals(w30, "vibration")
    feats["vib_mean_30s"] = _mean(vib) if vib else feats["vibration"]
    feats["vib_std_30s"] = _std(vib)
    rpm = _vals(w30, "rpm")
    feats["rpm_mean_30s"] = _mean(rpm) if rpm else feats["rpm"]

    pairs = [(float(s["rpm"]) / 1000.0, float(s["vibration"])) for s in w60 if s.get("rpm") is not None and s.get("vibration") is not None]
    # Require ≥ 0.3 krpm standard deviation so the slope is meaningful.
    feats["vib_rpm_slope_60s"] = _slope([p[0] for p in pairs], [p[1] for p in pairs], 0.09)
    return feats


def features_for_run(rows: Sequence[Sample]) -> list[dict[str, float]]:
    """Rolling features for every sample of one run (rows sorted by t).
    Efficient enough for training: each window is a slice ending at i."""
    out = []
    start = 0
    for i in range(len(rows)):
        t = float(rows[i]["t"])
        while float(rows[start]["t"]) <= t - 90:
            start += 1
        out.append(compute_features(rows[start : i + 1]))
    return out
