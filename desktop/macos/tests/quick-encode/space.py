# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check the app encoder separately from the disk-intensive experiment runner."""
from pathlib import Path
import runpy
import sys
import tempfile
from types import SimpleNamespace
from unittest.mock import patch

worker = runpy.run_path(sys.argv[1])
mib = 1024 ** 2
with tempfile.TemporaryDirectory() as tmp:
    output = Path(tmp) / "variants"
    def budget(free, reason=None):
        with patch("shutil.disk_usage", return_value=SimpleNamespace(free=free)):
            try:
                value = worker["room"](output)
            except SystemExit as error:
                assert reason and str(error) == "framealign: " + reason
            else:
                assert reason is None
                return value
    budget(336 * mib - 1, "quick-space")
    assert budget(336 * mib) == 48 * mib + 1
    output.mkdir()
    with (output / "one.mp4").open("xb") as movie:
        movie.truncate(16 * mib)
        assert budget(320 * mib) == 32 * mib + 1
        budget(320 * mib - 1, "quick-space")
        movie.truncate(48 * mib)
        budget(1024 * mib, "quick-limit")
print("PASS small-disk quick encode, remaining budget and low-space refusal")
