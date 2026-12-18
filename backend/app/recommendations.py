"""Maintenance recommendations per predicted class (engineering guidance text)."""
from __future__ import annotations

RECOMMENDATIONS: dict[str, str] = {
    "normal": "No action required. Continue routine monitoring.",
    "overheating": "Reduce load and allow the motor to cool. Inspect coolant flow, pump and heat exchanger; verify the winding temperature sensor.",
    "excessive_vibration": "Reduce speed. Check rotor balance, coupling alignment and motor mounts; schedule a vibration spectrum analysis.",
    "electrical_overload": "Reduce torque demand. Inspect inverter, phase connections and insulation resistance for imbalance or leakage.",
    "bearing_deterioration": "Plan a bearing inspection: check lubrication, play and noise. Replace bearings if wear is confirmed.",
    "sensor_fault": "Sensor reading invalid. Check sensor wiring, connector and supply before trusting this channel. Not a motor fault.",
}

SEVERITY = {
    "normal": "none",
    "overheating": "high",
    "excessive_vibration": "medium",
    "electrical_overload": "high",
    "bearing_deterioration": "medium",
    "sensor_fault": "medium",
}


def recommend(condition: str, confidence: float | None) -> str:
    text = RECOMMENDATIONS.get(condition, "Inspect the motor.")
    if condition != "normal" and confidence is not None and confidence < 0.5:
        text += " (Low-confidence prediction — confirm with further readings.)"
    return text
