"""Runtime wrapper around the trained complaint classifier artifact."""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache
from pathlib import Path

import joblib
import numpy as np

MODEL_PATH = Path(__file__).resolve().parent.parent / "ml" / "model.joblib"


def normalize_text(text: str) -> str:
    """Apply Unicode NFC normalization and collapse whitespace."""
    nfc = unicodedata.normalize("NFC", str(text))
    return re.sub(r"\s+", " ", nfc).strip()


def _softmax(logits: np.ndarray, temperature: float) -> np.ndarray:
    scaled = logits / temperature
    shifted = scaled - np.max(scaled, axis=1, keepdims=True)
    exp_vals = np.exp(shifted)
    return exp_vals / np.sum(exp_vals, axis=1, keepdims=True)


@lru_cache(maxsize=1)
def _load_artifact() -> dict:
    if not MODEL_PATH.exists():
        raise FileNotFoundError(f"Classifier model not found at {MODEL_PATH}")
    return joblib.load(MODEL_PATH)


def get_model_version() -> str:
    """Return the version string of the loaded model artifact."""
    return str(_load_artifact()["model_version"])


def predict(text: str) -> dict[str, float]:
    """Return temperature-calibrated class probabilities for all 5 complaint categories."""
    artifact = _load_artifact()
    pipeline = artifact["model"]
    temperature = float(artifact["temperature"])
    labels: list[str] = list(artifact["labels"])

    cleaned = normalize_text(text)
    logits = pipeline.decision_function([cleaned])
    if logits.ndim == 1:
        logits = logits.reshape(1, -1)
    probs = _softmax(logits, temperature)[0]
    return {label: float(prob) for label, prob in zip(labels, probs)}
