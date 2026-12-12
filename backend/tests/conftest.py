from pathlib import Path
import sys
import pytest

PYTHON_ROOT = str(Path(__file__).resolve().parents[1] / "python")
if PYTHON_ROOT not in sys.path:
    sys.path.insert(0, PYTHON_ROOT)


@pytest.fixture(autouse=True)
def isolate_llm_credentials(monkeypatch):
    # Local .env credentials must never turn deterministic tests into live API calls.
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
