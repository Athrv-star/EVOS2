from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

ModelName = Literal["random_forest", "decision_tree"]


class SensorSample(BaseModel):
    """One timestamped reading of the six virtual sensors. None = sensor reported nothing."""
    t: float = Field(..., description="Simulation time, s")
    current: Optional[float] = Field(None, description="DC-link current, A")
    voltage: Optional[float] = Field(None, description="V")
    temperature: Optional[float] = Field(None, description="Winding temperature, °C")
    vibration: Optional[float] = Field(None, description="mm/s RMS")
    rpm: Optional[float] = Field(None, description="rev/min")
    operating_time: Optional[float] = Field(None, description="h")


class PredictRequest(BaseModel):
    """Either the latest sample alone, or (recommended) the recent window of samples
    — up to the last 90 s — so the rolling-window features can be computed."""
    samples: list[SensorSample] = Field(..., min_length=1, max_length=2000)
    model: ModelName = "random_forest"
    run_id: Optional[str] = None


class PredictResponse(BaseModel):
    condition: str
    probabilities: dict[str, float]
    model_id: str
    model: str
    source: Literal["model", "validation"]
    timestamp: str
    recommendation: str
    severity: str
    features: dict[str, float] = {}
    validation_issues: list[str] = []


class FaultEvent(BaseModel):
    run_id: str
    t: float
    fault_type: str
    action: Literal["start", "stop"]
    severity: float = 0.0


class ResetRequest(BaseModel):
    run_id: str
    config: dict = {}
