"""
EVOS training pipeline — Random Forest (primary) and Decision Tree (comparison).

Reproducible end to end:
    1. npm run dataset            (frontend)  -> backend/data/motor_dataset.csv
    2. python -m training.train   (backend)   -> backend/models/*

Methodology (mirrors the original academic project):
  * Inputs: the six original parameters — current, voltage, temperature,
    vibration, rpm, operating_time — plus rolling-window statistics of those
    same streams (app/features.py, "data preprocessing" step).
  * Warm-up and fault-onset ("transition") samples are excluded from training
    and testing; they are used only as context for the rolling windows.
  * Train/test split is done BY RUN (GroupShuffleSplit), so samples from the
    same simulated drive never appear in both sets. A random row split would
    leak near-identical neighbouring samples and inflate the scores.
  * The test set is used exactly once, for the final metrics below.
  * 5-fold grouped cross-validation on the TRAINING set only is reported as a
    stability check.
  * All data is synthetic (EVOS motor twin). No real-world validation is claimed.
"""
from __future__ import annotations

import json
import platform
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, confusion_matrix, precision_recall_fscore_support
from sklearn.model_selection import GroupKFold, GroupShuffleSplit, cross_val_score
from sklearn.tree import DecisionTreeClassifier

from app.features import FEATURES, RAW, features_for_run

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "motor_dataset.csv"
MODELS = ROOT / "models"
FRONTEND_PUBLIC = ROOT.parent / "frontend" / "public" / "model"

CLASSES = ["normal", "overheating", "excessive_vibration", "electrical_overload", "bearing_deterioration"]
RANDOM_STATE = 42


def build_models() -> dict[str, object]:
    return {
        "random_forest": RandomForestClassifier(
            n_estimators=80, max_depth=12, min_samples_leaf=8, class_weight="balanced",
            random_state=RANDOM_STATE, n_jobs=-1,
        ),
        "decision_tree": DecisionTreeClassifier(
            max_depth=10, min_samples_leaf=8, class_weight="balanced", random_state=RANDOM_STATE,
        ),
    }


def evaluate(model, X: np.ndarray, y: np.ndarray) -> dict:
    pred = model.predict(X)
    p, r, f, s = precision_recall_fscore_support(y, pred, labels=CLASSES, zero_division=0)
    pm, rm, fm, _ = precision_recall_fscore_support(y, pred, labels=CLASSES, average="macro", zero_division=0)
    return {
        "accuracy": float(accuracy_score(y, pred)),
        "precision_macro": float(pm),
        "recall_macro": float(rm),
        "f1_macro": float(fm),
        "per_class": {
            c: {"precision": float(p[i]), "recall": float(r[i]), "f1": float(f[i]), "support": int(s[i])}
            for i, c in enumerate(CLASSES)
        },
        "confusion_matrix": {"labels": CLASSES, "matrix": confusion_matrix(y, pred, labels=CLASSES).tolist()},
    }


def export_forest(rf: RandomForestClassifier, path: Path) -> None:
    """Export the trained forest as compact JSON so the static preview can run
    the SAME model in the browser when the FastAPI backend is not available.
    Leaf values are normalised class distributions, exactly as sklearn's
    predict_proba averages them."""
    trees = []
    for est in rf.estimators_:
        t = est.tree_
        values = t.value[:, 0, :]
        values = values / np.clip(values.sum(axis=1, keepdims=True), 1e-12, None)
        trees.append({
            "f": t.feature.tolist(),
            "th": [round(float(x), 6) for x in t.threshold],
            "l": t.children_left.tolist(),
            "r": t.children_right.tolist(),
            # Leaf distributions only (internal nodes -> null) to keep the file small.
            "v": [[round(float(x), 5) for x in values[i]] if t.children_left[i] == -1 else None for i in range(t.node_count)],
        })
    path.write_text(json.dumps({"classes": list(rf.classes_), "features": FEATURES, "trees": trees}, separators=(",", ":")))


def main() -> None:
    raw = pd.read_csv(DATA).sort_values(["run_id", "t"])
    parts = []
    for _, run in raw.groupby("run_id", sort=False):
        rows = run.to_dict("records")
        f = pd.DataFrame(features_for_run(rows), index=run.index)
        parts.append(pd.concat([run[["run_id", "t", "label"]], f], axis=1))
    df = pd.concat(parts)
    df = df[df["label"].isin(CLASSES)]  # drops warmup / transition samples
    X = df[FEATURES].to_numpy(dtype=float)
    y = df["label"].to_numpy()
    groups = df["run_id"].to_numpy()

    split = GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=RANDOM_STATE)
    train_idx, test_idx = next(split.split(X, y, groups))
    assert set(groups[train_idx]).isdisjoint(groups[test_idx]), "run leakage between train and test"

    MODELS.mkdir(parents=True, exist_ok=True)
    FRONTEND_PUBLIC.mkdir(parents=True, exist_ok=True)
    trained_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    metrics: dict = {
        "dataset": {
            "file": DATA.name,
            "label": "SYNTHETIC — generated by the EVOS motor digital twin",
            "samples": int(len(df)),
            "runs": int(df["run_id"].nunique()),
            "train_samples": int(len(train_idx)),
            "test_samples": int(len(test_idx)),
            "train_runs": int(len(set(groups[train_idx]))),
            "test_runs": int(len(set(groups[test_idx]))),
            "split": "GroupShuffleSplit by run_id, 75/25, random_state=42",
            "class_counts": {c: int((y == c).sum()) for c in CLASSES},
            "features": FEATURES,
            "excluded": "warm-up (first 20 s) and fault-onset transition samples",
        },
        "trained_at": trained_at,
        "models": {},
    }

    for name, model in build_models().items():
        cv = cross_val_score(model, X[train_idx], y[train_idx], groups=groups[train_idx], cv=GroupKFold(n_splits=5), scoring="accuracy")
        model.fit(X[train_idx], y[train_idx])
        m = evaluate(model, X[test_idx], y[test_idx])
        m["cv_accuracy_mean"] = float(cv.mean())
        m["cv_accuracy_std"] = float(cv.std())
        m["feature_importance"] = {f: float(v) for f, v in zip(FEATURES, model.feature_importances_)}
        metrics["models"][name] = m
        joblib.dump(model, MODELS / f"{name}.joblib")
        print(f"{name:14s} test acc={m['accuracy']:.4f}  macro-F1={m['f1_macro']:.4f}  cv={cv.mean():.4f}±{cv.std():.4f}")

    info = {
        "model_id": f"evos-rf-{trained_at[:10]}",
        "algorithm": "RandomForestClassifier (scikit-learn)",
        "comparison": "DecisionTreeClassifier (scikit-learn)",
        "classes": CLASSES,
        "features": FEATURES,
        "trained_at": trained_at,
        "training_data": "Synthetic labelled data from the EVOS motor digital twin",
        "sklearn_version": sklearn.__version__,
        "python_version": platform.python_version(),
    }
    (MODELS / "metrics.json").write_text(json.dumps(metrics, indent=2))
    (MODELS / "model_info.json").write_text(json.dumps(info, indent=2))

    # Static-preview artefacts (same model, exported) + parity vectors for the JS test.
    rf = joblib.load(MODELS / "random_forest.joblib")
    export_forest(rf, FRONTEND_PUBLIC / "rf_forest.json")
    # Parity: a raw window + its features + RF probabilities, for the TS port test.
    runs = raw["run_id"].unique()
    windows = []
    for rid in runs[:6]:
        run = raw[raw["run_id"] == rid].to_dict("records")
        for end in (40, 150, 260):
            w = [{k: r[k] for k in ["t", *RAW]} for r in run[max(0, end - 95) : end]]
            feats = features_for_run(w)[-1]
            windows.append({"window": w, "features": feats})
    Xw = np.array([[w["features"][f] for f in FEATURES] for w in windows])
    parity = {"windows": windows, "proba": rf.predict_proba(Xw).tolist(), "classes": list(rf.classes_)}
    (FRONTEND_PUBLIC / "parity.json").write_text(json.dumps(parity))
    (FRONTEND_PUBLIC / "metrics.json").write_text(json.dumps(metrics))
    (FRONTEND_PUBLIC / "model_info.json").write_text(json.dumps(info))
    print("Saved models and metrics to", MODELS)


if __name__ == "__main__":
    main()
