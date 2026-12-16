"""Train and calibrate the Loksha civic complaint classifier."""

from __future__ import annotations

import hashlib
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.optimize import minimize_scalar
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import FeatureUnion, Pipeline

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BACKEND_DIR / "data" / "civicdex_adapted.xlsx"
SHEET_NAME = "civicdex_adapted"
MODEL_PATH = Path(__file__).resolve().parent / "model.joblib"

CATEGORIES = [
    "drainage",
    "roads",
    "sanitation",
    "street_lighting",
    "water_supply",
]
SEED = 42


def normalize_text(text: str) -> str:
    """Apply Unicode NFC normalization and collapse whitespace."""
    nfc = unicodedata.normalize("NFC", str(text))
    return re.sub(r"\s+", " ", nfc).strip()


def normalize_gloss(text: str) -> str:
    """Normalize English gloss for grouping equivalent complaints."""
    return normalize_text(text).lower()


def load_dataset(path: Path = DATA_PATH) -> pd.DataFrame:
    """Load, filter, normalize, deduplicate, and group the complaint dataset."""
    df = pd.read_excel(path, sheet_name=SHEET_NAME, header=1)
    df["intent_clean"] = df["intent"].astype(str).str.strip().str.lower()
    df["category_clean"] = df["category"].astype(str).str.strip().str.lower()
    df["language_clean"] = df["language_type"].astype(str).str.strip().str.lower()

    mask = (df["intent_clean"] == "complaint") & (df["category_clean"].isin(CATEGORIES))
    sub = df.loc[mask].copy()

    sub["text"] = sub["raw_text"].map(lambda x: "" if pd.isna(x) else normalize_text(x))
    sub = sub[sub["text"] != ""].drop_duplicates(subset=["text"], keep="first").reset_index(drop=True)

    gloss_to_group: dict[str, int] = {}
    group_ids: list[int] = []
    next_gid = 0
    for idx, raw_gloss in enumerate(sub["english_gloss"]):
        gloss = "" if pd.isna(raw_gloss) else normalize_gloss(raw_gloss)
        if not gloss:
            group_ids.append(next_gid)
            next_gid += 1
        else:
            if gloss not in gloss_to_group:
                gloss_to_group[gloss] = next_gid
                next_gid += 1
            group_ids.append(gloss_to_group[gloss])

    sub["group_id"] = group_ids
    return sub[["request_id", "text", "category_clean", "language_clean", "group_id"]].rename(
        columns={"category_clean": "category", "language_clean": "language"}
    )


def grouped_stratified_split(
    df: pd.DataFrame, seed: int = SEED
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Split into ~70% train, ~15% validation, ~15% test with group & class stratification."""
    sgkf_test = StratifiedGroupKFold(n_splits=7, shuffle=True, random_state=seed)
    train_val_idx, test_idx = next(sgkf_test.split(df["text"], df["category"], df["group_id"]))
    train_val_df = df.iloc[train_val_idx].reset_index(drop=True)
    test_df = df.iloc[test_idx].reset_index(drop=True)

    sgkf_val = StratifiedGroupKFold(n_splits=6, shuffle=True, random_state=seed)
    train_idx, val_idx = next(
        sgkf_val.split(train_val_df["text"], train_val_df["category"], train_val_df["group_id"])
    )
    train_df = train_val_df.iloc[train_idx].reset_index(drop=True)
    val_df = train_val_df.iloc[val_idx].reset_index(drop=True)

    assert set(train_df["group_id"]).isdisjoint(test_df["group_id"])
    assert set(val_df["group_id"]).isdisjoint(test_df["group_id"])
    assert set(train_df["group_id"]).isdisjoint(val_df["group_id"])
    return train_df, val_df, test_df


def build_pipeline(seed: int = SEED) -> Pipeline:
    """Create the TF-IDF (word 1-2 + char_wb 2-5) + balanced LogisticRegression pipeline."""
    features = FeatureUnion(
        [
            ("word", TfidfVectorizer(analyzer="word", ngram_range=(1, 2))),
            ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5))),
        ]
    )
    clf = LogisticRegression(
        class_weight="balanced",
        C=4,
        max_iter=2000,
        random_state=seed,
    )
    return Pipeline([("features", features), ("clf", clf)])


def softmax(logits: np.ndarray, temperature: float = 1.0) -> np.ndarray:
    """Compute temperature-scaled softmax probabilities."""
    scaled = logits / temperature
    shifted = scaled - np.max(scaled, axis=1, keepdims=True)
    exp_vals = np.exp(shifted)
    return exp_vals / np.sum(exp_vals, axis=1, keepdims=True)


def nll_loss(logits: np.ndarray, y_indices: np.ndarray, temperature: float) -> float:
    """Mean negative log-likelihood for logits scaled by temperature."""
    probs = softmax(logits, temperature=temperature)
    correct_probs = np.clip(probs[np.arange(len(y_indices)), y_indices], 1e-12, 1.0)
    return float(-np.mean(np.log(correct_probs)))


def fit_temperature(logits: np.ndarray, y_indices: np.ndarray) -> float:
    """Fit scalar temperature T in [0.05, 20] by minimizing validation NLL."""
    result = minimize_scalar(
        lambda t: nll_loss(logits, y_indices, float(t)),
        bounds=(0.05, 20.0),
        method="bounded",
    )
    return float(result.x)


def expected_calibration_error(
    y_indices: np.ndarray, probs: np.ndarray, n_bins: int = 10
) -> float:
    """Compute top-label Expected Calibration Error (ECE) with uniform confidence bins."""
    confidences = np.max(probs, axis=1)
    predictions = np.argmax(probs, axis=1)
    correct = (predictions == y_indices).astype(float)

    bin_edges = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_indices)
    for i in range(n_bins):
        lo, hi = bin_edges[i], bin_edges[i + 1]
        if i == 0:
            in_bin = (confidences >= lo) & (confidences <= hi)
        else:
            in_bin = (confidences > lo) & (confidences <= hi)
        count = int(np.sum(in_bin))
        if count == 0:
            continue
        bin_acc = float(np.mean(correct[in_bin]))
        bin_conf = float(np.mean(confidences[in_bin]))
        ece += (count / n) * abs(bin_acc - bin_conf)
    return float(ece)


def compute_model_version(data_path: Path = DATA_PATH) -> str:
    """Build model_version from current UTC date and dataset SHA-256 prefix."""
    digest = hashlib.sha256(data_path.read_bytes()).hexdigest()[:8]
    date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return f"{date_str}-{digest}"


def main() -> None:
    df = load_dataset(DATA_PATH)
    print(f"Dataset size after filtering & deduplication: {len(df)} (groups: {df['group_id'].nunique()})")
    print(f"Category distribution: {df['category'].value_counts().to_dict()}")

    train_df, val_df, test_df = grouped_stratified_split(df, seed=SEED)
    print(
        f"Split sizes -> train: {len(train_df)} ({len(train_df)/len(df):.1%}), "
        f"val: {len(val_df)} ({len(val_df)/len(df):.1%}), "
        f"test: {len(test_df)} ({len(test_df)/len(df):.1%})"
    )

    pipeline = build_pipeline(seed=SEED)
    pipeline.fit(train_df["text"], train_df["category"])

    labels = list(pipeline.classes_)
    label_to_idx = {label: idx for idx, label in enumerate(labels)}

    y_val_idx = np.array([label_to_idx[c] for c in val_df["category"]])
    val_logits = pipeline.decision_function(val_df["text"])
    val_nll_before = nll_loss(val_logits, y_val_idx, temperature=1.0)
    temperature = fit_temperature(val_logits, y_val_idx)
    val_nll_after = nll_loss(val_logits, y_val_idx, temperature=temperature)
    print(f"Temperature scaling: T={temperature:.4f} (val NLL: {val_nll_before:.4f} -> {val_nll_after:.4f})")

    y_test_idx = np.array([label_to_idx[c] for c in test_df["category"]])
    test_logits = pipeline.decision_function(test_df["text"])
    probs_before = softmax(test_logits, temperature=1.0)
    probs_after = softmax(test_logits, temperature=temperature)

    preds_before = np.argmax(probs_before, axis=1)
    preds_after = np.argmax(probs_after, axis=1)

    acc_before = accuracy_score(y_test_idx, preds_before)
    f1_before = f1_score(y_test_idx, preds_before, average="macro")
    ece_before = expected_calibration_error(y_test_idx, probs_before)

    acc_after = accuracy_score(y_test_idx, preds_after)
    f1_after = f1_score(y_test_idx, preds_after, average="macro")
    ece_after = expected_calibration_error(y_test_idx, probs_after)

    print("\n--- Test Set Metrics ---")
    print(f"Before scaling (T=1.0000): macro-F1={f1_before:.4f}, accuracy={acc_before:.4f}, ECE={ece_before:.4f}")
    print(f"After scaling  (T={temperature:.4f}): macro-F1={f1_after:.4f}, accuracy={acc_after:.4f}, ECE={ece_after:.4f}")

    print("\n--- Per-Language Test Accuracy ---")
    pred_labels = np.array([labels[i] for i in preds_after])
    for lang, group in test_df.groupby("language"):
        lang_mask = (test_df["language"] == lang).to_numpy()
        lang_acc = accuracy_score(test_df.loc[lang_mask, "category"], pred_labels[lang_mask])
        print(f"  {lang}: {lang_acc:.4f} (n={int(lang_mask.sum())})")

    train_val_df = pd.concat([train_df, val_df], ignore_index=True)
    final_pipeline = build_pipeline(seed=SEED)
    final_pipeline.fit(train_val_df["text"], train_val_df["category"])

    model_version = compute_model_version(DATA_PATH)
    artifact = {
        "model": final_pipeline,
        "temperature": temperature,
        "labels": list(final_pipeline.classes_),
        "model_version": model_version,
    }
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, MODEL_PATH)
    print(f"\nSaved model artifact to {MODEL_PATH} (model_version={model_version})")


if __name__ == "__main__":
    main()
