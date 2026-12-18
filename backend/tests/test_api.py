import json
import os
import tempfile
from pathlib import Path

os.environ["EVOS_DB"] = str(Path(tempfile.mkdtemp()) / "test.db")

import pandas as pd  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
RAW = ["current", "voltage", "temperature", "vibration", "rpm", "operating_time"]


def window_for(label: str, n_windows: int = 12):
    """Yield 90 s windows ending on samples with the given label, from TEST runs."""
    df = pd.read_csv(ROOT / "data" / "motor_dataset.csv")
    out = []
    for rid, run in df.groupby("run_id"):
        run = run.sort_values("t").reset_index(drop=True)
        idx = run.index[run["label"] == label]
        if len(idx) < 30:
            continue
        end = idx[len(idx) // 2]
        w = run.iloc[max(0, end - 89) : end + 1]
        out.append([{"t": r.t, **{k: getattr(r, k) for k in RAW}} for r in w.itertuples()])
        if len(out) >= n_windows:
            break
    return out


with TestClient(app) as c:
    client = c

    def test_health_and_info():
        assert client.get("/api/health").json()["status"] == "ok"
        info = client.get("/api/model/info").json()
        assert "RandomForest" in info["algorithm"]
        assert set(info["classes"]) == {"normal", "overheating", "excessive_vibration", "electrical_overload", "bearing_deterioration"}

    def test_metrics_are_from_training_file():
        m = client.get("/api/model/metrics").json()
        on_disk = json.loads((ROOT / "models" / "metrics.json").read_text())
        assert m == on_disk
        assert 0 < m["models"]["random_forest"]["accuracy"] <= 1
        assert m["dataset"]["label"].startswith("SYNTHETIC")

    def test_predict_returns_probabilities_that_sum_to_one():
        w = window_for("normal", 1)[0]
        r = client.post("/api/predict", json={"samples": w}).json()
        assert r["source"] == "model"
        assert abs(sum(r["probabilities"].values()) - 1) < 1e-6
        assert r["condition"] == max(r["probabilities"], key=r["probabilities"].get)

    def test_model_recognises_each_class_on_majority_of_windows():
        for label in ["normal", "electrical_overload", "excessive_vibration", "bearing_deterioration"]:
            wins = window_for(label)
            hits = sum(client.post("/api/predict", json={"samples": w}).json()["condition"] == label for w in wins)
            assert hits / len(wins) >= 0.6, (label, hits, len(wins))

    def test_decision_tree_selectable():
        w = window_for("normal", 1)[0]
        r = client.post("/api/predict", json={"samples": w, "model": "decision_tree"}).json()
        assert r["model"] == "decision_tree"

    def test_missing_sensor_is_sensor_fault_not_motor_fault():
        w = window_for("normal", 1)[0]
        w[-1]["temperature"] = None
        r = client.post("/api/predict", json={"samples": w}).json()
        assert r["condition"] == "sensor_fault" and r["source"] == "validation"
        assert r["probabilities"] == {}

    def test_spike_is_sensor_fault():
        w = window_for("normal", 1)[0]
        w[-1]["temperature"] = w[-2]["temperature"] + 60
        assert client.post("/api/predict", json={"samples": w}).json()["condition"] == "sensor_fault"

    def test_history_persists_run():
        client.post("/api/simulation/reset", json={"run_id": "T1", "config": {"terrain": "city"}})
        w = window_for("normal", 1)[0]
        client.post("/api/predict", json={"samples": w, "run_id": "T1"})
        client.post("/api/simulation/fault", json={"run_id": "T1", "t": 5, "fault_type": "bearing", "action": "start", "severity": 0.5})
        h = client.get("/api/telemetry/history", params={"run_id": "T1"}).json()
        assert len(h["samples"]) == 1 and len(h["predictions"]) == 1 and len(h["events"]) == 2
