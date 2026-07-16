# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "scipy"]
# ///
"""Regenerate the pulse tables shipped with the package (data/pulse-N*.json).

For each shipped N this starts from ~7 Bezier segments per carrier cycle and
increases the segment count until the measured end-to-end error (keyframe
interpolation + Bezier evaluation vs the exact pulse) meets both targets.
The keyframe count is fixed at 33 for every N: the tau-direction interpolation
error bound is (2 pi)^2 h^2 / 8, independent of N (see PLAN.md).

Usage:
    uv run tools/build_tables.py
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import precompute

SHIPPED_N = [1, 1.5, 2, 2.5, 3, 4, 5]
NUM_KEYFRAMES = 33
GRID = (512, 128)
MSE_TARGET = 1e-6
MAX_ERROR_TARGET = 1e-2

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


def tuned_table(N):
    """Build a table for N, increasing splines until both error targets pass."""
    num_splines = max(8, math.ceil(7 * N))
    while True:
        table = precompute.build_table(N, NUM_KEYFRAMES, num_splines)
        mse, max_err = precompute.table_error(table, *GRID)
        if mse <= MSE_TARGET and max_err <= MAX_ERROR_TARGET:
            return table, mse, max_err
        if num_splines > 40 * N + 40:
            raise RuntimeError(
                f"N={N:g}: targets not met even with {num_splines} splines "
                f"(MSE={mse:.3g}, max={max_err:.3g})"
            )
        num_splines += max(1, num_splines // 8)


def main():
    print(f"targets: MSE <= {MSE_TARGET:g}, max|error| <= {MAX_ERROR_TARGET:g}, "
          f"keyframes = {NUM_KEYFRAMES}, grid = {GRID[0]}x{GRID[1]}")
    for N in SHIPPED_N:
        table, mse, max_err = tuned_table(N)
        out = DATA_DIR / f"pulse-N{N:g}.json"
        precompute.write_table(table, out)
        size_kb = out.stat().st_size / 1024
        print(f"N={N:<4g} splines={table['numSplines']:<3d} "
              f"MSE={mse:.2e} max={max_err:.2e} -> {out.name} ({size_kb:.0f} kB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
