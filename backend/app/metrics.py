"""Append-only log of every number that goes into the paper."""
import csv
import subprocess
from datetime import datetime, timezone
from pathlib import Path

METRICS_FILE = Path(__file__).resolve().parent.parent / "metrics" / "paper_metrics.csv"
FIELDS = ["timestamp", "phase", "metric", "value", "unit", "n", "notes", "git_commit"]


def _git_commit() -> str:
    try:
        return subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"], stderr=subprocess.DEVNULL, text=True
        ).strip()
    except Exception:
        return "unknown"


def log_metric(phase: str, metric: str, value: float, unit: str = "", n: int | None = None, notes: str = "") -> None:
    METRICS_FILE.parent.mkdir(parents=True, exist_ok=True)
    new_file = not METRICS_FILE.exists()
    with METRICS_FILE.open("a", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS)
        if new_file:
            writer.writeheader()
        writer.writerow(
            {
                "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "phase": phase,
                "metric": metric,
                "value": round(value, 4),
                "unit": unit,
                "n": n if n is not None else "",
                "notes": notes,
                "git_commit": _git_commit(),
            }
        )
