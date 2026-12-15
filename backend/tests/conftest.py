import os
import sys
from pathlib import Path

# Tests use their own throwaway database, never your real loksha.db.
os.environ["DATABASE_URL"] = "sqlite:///./test_loksha.db"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture()
def client():
    with TestClient(app) as c:
        yield c
