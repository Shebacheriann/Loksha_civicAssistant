"""Baseline API latency. Run while the server is running:
    python scripts/bench_latency.py
"""
import statistics
import sys
import time
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.metrics import log_metric  # noqa: E402

URL = "http://127.0.0.1:8000/health"
WARMUP, N = 20, 300

with httpx.Client(timeout=5) as client:
    for _ in range(WARMUP):
        client.get(URL)
    times = []
    for _ in range(N):
        t0 = time.perf_counter()
        r = client.get(URL)
        times.append((time.perf_counter() - t0) * 1000)
        r.raise_for_status()

q = statistics.quantiles(times, n=100)
p50, p95 = statistics.median(times), q[94]
print(f"/health  n={N}  p50={p50:.2f} ms  p95={p95:.2f} ms")
log_metric("P0", "health_latency_p50", p50, "ms", N, "local uvicorn, no reload")
log_metric("P0", "health_latency_p95", p95, "ms", N, "local uvicorn, no reload")
