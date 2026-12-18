"""
EVOS backend — FastAPI.

    uvicorn app.main:app --reload --port 8000
"""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from . import db
from .inference import load_model, model_info, model_metrics, predict, validate
from .recommendations import SEVERITY, recommend
from .schemas import FaultEvent, PredictRequest, PredictResponse, ResetRequest

@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init()
    load_model("random_forest")
    load_model("decision_tree")
    yield


app = FastAPI(lifespan=lifespan, title="EVOS Backend", version="1.0.0", description="Predictive-maintenance inference for the EVOS motor digital twin. All data is synthetic.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "models_loaded": True}


@app.get("/api/model/info")
def get_info() -> dict:
    return model_info()


@app.get("/api/model/metrics")
def get_metrics() -> dict:
    """Held-out test-set metrics computed at training time (never in the UI)."""
    return model_metrics()


@app.post("/api/predict", response_model=PredictResponse)
def post_predict(req: PredictRequest) -> PredictResponse:
    window = [s.model_dump() for s in sorted(req.samples, key=lambda s: s.t)]
    latest = window[-1]
    if req.run_id:
        db.add_sample(req.run_id, latest)
    issues = validate(window)
    info = model_info()
    if issues:
        resp = PredictResponse(
            condition="sensor_fault", probabilities={}, model_id=info["model_id"], model=req.model, source="validation",
            timestamp=db.now(), recommendation=recommend("sensor_fault", None), severity=SEVERITY["sensor_fault"], validation_issues=issues,
        )
    else:
        try:
            condition, probs, feats = predict(window, req.model)
        except FileNotFoundError as e:
            raise HTTPException(status_code=503, detail=str(e)) from e
        resp = PredictResponse(
            condition=condition, probabilities=probs, model_id=info["model_id"] if req.model == "random_forest" else info["model_id"].replace("rf", "dt"),
            model=req.model, source="model", timestamp=db.now(), recommendation=recommend(condition, probs[condition]),
            severity=SEVERITY[condition], features=feats,
        )
    if req.run_id:
        db.add_prediction(req.run_id, float(latest["t"]), req.model, resp.condition, resp.probabilities, resp.source)
    return resp


@app.get("/api/telemetry/history")
def get_history(run_id: str, limit: int = Query(900, ge=1, le=10000)) -> dict:
    return db.history(run_id, limit)


@app.post("/api/simulation/fault")
def post_fault(ev: FaultEvent) -> dict:
    db.add_event(ev.run_id, ev.t, f"fault-{ev.action}", f"SIMULATED {ev.fault_type} fault {ev.action} (severity {ev.severity:.2f})")
    return {"ok": True}


@app.post("/api/simulation/reset")
def post_reset(req: ResetRequest) -> dict:
    db.create_run(req.run_id, req.config)
    db.add_event(req.run_id, 0.0, "reset", "Simulation reset")
    return {"ok": True, "run_id": req.run_id}
