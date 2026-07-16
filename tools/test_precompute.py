# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "scipy", "pytest"]
# ///
"""Tests for the precompute tool and the shipped pulse tables.

Run with:
    uv run tools/test_precompute.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest

import build_tables
import precompute


# --- exact pulse function ---------------------------------------------------


def test_envelope_zeros_and_center():
    # E(+-1/2) = 0 with zero slope, E(0) = 1: z vanishes at the pulse edges.
    assert precompute.exact_z(-0.5, 0.3, 2.5) == pytest.approx(0.0, abs=1e-15)
    assert precompute.exact_z(0.5, 0.3, 2.5) == pytest.approx(0.0, abs=1e-15)
    # At sigma = 0 the envelope is 1, so z = sin(-2 pi tau).
    tau = 0.17
    assert precompute.exact_z(0.0, tau, 3.0) == pytest.approx(
        np.sin(-2 * np.pi * tau), abs=1e-15
    )


def test_symmetry():
    # z(sigma, 1 - tau) = -z(-sigma, tau) for any N (spec's stated symmetry).
    rng = np.random.default_rng(42)
    sigma = rng.uniform(-0.5, 0.5, 200)
    tau = rng.uniform(0.0, 1.0, 200)
    for N in [1, 1.5, 2.5, 4]:
        lhs = precompute.exact_z(sigma, 1.0 - tau, N)
        rhs = -precompute.exact_z(-sigma, tau, N)
        np.testing.assert_allclose(lhs, rhs, atol=1e-12)


# --- Hermite fit and Bezier conversion ---------------------------------------


def test_hermite_to_bezier_roundtrip():
    # A Bezier built from Hermite data of a known cubic must reproduce it
    # to machine precision (both are cubics; the conversion is exact).
    rng = np.random.default_rng(7)
    coeffs = rng.uniform(-1, 1, 4)
    p = np.polynomial.Polynomial(coeffs)
    dp = p.deriv()
    knots = np.linspace(-0.5, 0.5, 6)
    splines = precompute.hermite_to_bezier(knots, p(knots), dp(knots))
    u = np.linspace(0.0, 1.0, 17)
    bern = np.stack(
        [(1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u**2, u**3], axis=-1
    )
    for k in range(len(knots) - 1):
        x = bern @ splines[k, :, 0]
        z = bern @ splines[k, :, 1]
        np.testing.assert_allclose(x, np.linspace(knots[k], knots[k + 1], 17), atol=1e-14)
        np.testing.assert_allclose(z, p(x), atol=1e-12)


def test_fit_keyframe_accuracy():
    # A single-keyframe fit at production density should be well within budget.
    N, M = 2.5, 18
    knots, z, d = precompute.fit_keyframe(N, 0.2, M)
    assert len(knots) == len(z) == len(d) == M + 1
    # Pinned endpoints.
    assert z[0] == z[-1] == d[0] == d[-1] == 0.0
    splines = precompute.hermite_to_bezier(knots, z, d)
    sig = np.linspace(-0.5, 0.5, 2000)
    x = (sig + 0.5) * M
    seg = np.minimum(x.astype(int), M - 1)
    u = x - seg
    bern = np.stack(
        [(1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u**2, u**3], axis=-1
    )
    approx = np.einsum("si,si->s", bern, splines[seg, :, 1])
    err = approx - precompute.exact_z(sig, 0.2, N)
    assert np.max(np.abs(err)) < 1e-3


# --- schema and shipped tables ------------------------------------------------


def shipped_files():
    files = sorted(build_tables.DATA_DIR.glob("pulse-N*.json"))
    assert len(files) == len(build_tables.SHIPPED_N), (
        "run `uv run tools/build_tables.py` to regenerate data/"
    )
    return files


def check_schema(table):
    assert set(table) == {"N", "numKeyframes", "numSplines", "keyframes"}
    assert table["N"] > 0
    K, M = table["numKeyframes"], table["numSplines"]
    assert len(table["keyframes"]) == K
    taus = [kf["tau"] for kf in table["keyframes"]]
    np.testing.assert_allclose(taus, np.linspace(0.0, 0.5, K), atol=1e-12)
    for kf in table["keyframes"]:
        assert len(kf["splines"]) == M
        splines = np.array(kf["splines"])
        assert splines.shape == (M, 4, 2)
        # Pulse edges pinned at (+-1/2, 0).
        assert splines[0, 0, 0] == -0.5 and splines[0, 0, 1] == 0.0
        assert splines[-1, 3, 0] == 0.5 and splines[-1, 3, 1] == 0.0
        # C0 continuity: each spline starts where the previous one ends.
        np.testing.assert_array_equal(splines[1:, 0], splines[:-1, 3])
        # Control sigmas at thirds of each segment: x(u) is linear in u.
        h = 1.0 / M
        for i in range(4):
            expected = -0.5 + h * (np.arange(M) + i / 3.0)
            np.testing.assert_allclose(splines[:, i, 0], expected, atol=2e-6)


def test_build_table_schema():
    check_schema(precompute.build_table(1.5, 5, 8))


@pytest.mark.parametrize("path", shipped_files(), ids=lambda p: p.name)
def test_shipped_table(path):
    table = json.loads(path.read_text())
    check_schema(table)
    assert table["N"] in build_tables.SHIPPED_N
    assert table["numKeyframes"] == build_tables.NUM_KEYFRAMES
    mse, max_err = precompute.table_error(table, *build_tables.GRID)
    assert mse <= build_tables.MSE_TARGET
    assert max_err <= build_tables.MAX_ERROR_TARGET


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-v"]))
