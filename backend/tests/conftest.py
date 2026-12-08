from pathlib import Path
import sys

PYTHON_ROOT = str(Path(__file__).resolve().parents[1] / "python")
if PYTHON_ROOT not in sys.path:
    sys.path.insert(0, PYTHON_ROOT)
