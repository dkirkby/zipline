# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "scipy"]
# ///
"""Precompute cubic-Bezier keyframe tables for the zipline pulse animation.

The normalized pulse (see DESIGN_SPEC.md) is

    z(sigma, tau) = E(sigma) * W(sigma, tau)
    E(sigma) = (1 + cos(2 pi sigma)) / 2
    W(sigma, tau) = sin(2 pi (N sigma - tau))

on |sigma| <= 1/2. For each keyframe tau_k (uniform over [0, 1/2]) we fit a
C1 cubic Hermite spline on uniform sigma-breakpoints by linear least squares,
with values and derivatives pinned to the exact zeros at sigma = +-1/2, then
convert each segment to cubic Bezier control points. Because breakpoints are
identical across keyframes, linear interpolation of control points between
keyframes (the runtime scheme) is exact in sigma.

The reported error metric evaluates the full runtime approximation - keyframe
interpolation followed by Bezier evaluation - against the exact pulse on a
sigma x tau grid, so it measures what viewers actually see.

Usage:
    uv run tools/precompute.py --N 2.5 --keyframes 33 --splines 18 \
        --grid 512x128 --out data/pulse-N2.5.json --mse-target 1e-6
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from scipy.linalg import lstsq

ROUND_DIGITS = 6


def exact_z(sigma, tau, N):
    """Exact normalized pulse z(sigma, tau) for cycle count N."""
    envelope = 0.5 * (1.0 + np.cos(2.0 * np.pi * np.asarray(sigma)))
    wave = np.sin(2.0 * np.pi * (N * np.asarray(sigma) - tau))
    return envelope * wave


def fit_keyframe(N, tau, num_splines, samples_per_segment=32):
    """Least-squares C1 cubic Hermite fit of z(sigma, tau) on uniform breakpoints.

    Returns (knots, z, d): breakpoint sigmas and fitted node values/derivatives,
    each of length num_splines + 1. Endpoint values and derivatives are pinned
    to zero, which is exact: E has a double zero at sigma = +-1/2.
    """
    M = num_splines
    h = 1.0 / M
    knots = -0.5 + h * np.arange(M + 1)
    num_samples = M * samples_per_segment + 1
    sig = np.linspace(-0.5, 0.5, num_samples)
    target = exact_z(sig, tau, N)

    x = (sig + 0.5) * M
    seg = np.minimum(x.astype(int), M - 1)
    u = x - seg
    h00 = 2 * u**3 - 3 * u**2 + 1
    h10 = u**3 - 2 * u**2 + u
    h01 = -2 * u**3 + 3 * u**2
    h11 = u**3 - u**2

    # Unknowns: z_1..z_{M-1} then d_1..d_{M-1} (pinned entries excluded).
    A = np.zeros((num_samples, 2 * (M - 1)))
    for k in range(M):
        rows = np.nonzero(seg == k)[0]
        if k >= 1:
            A[rows, k - 1] += h00[rows]
            A[rows, (M - 1) + k - 1] += h * h10[rows]
        if k + 1 <= M - 1:
            A[rows, k] += h01[rows]
            A[rows, (M - 1) + k] += h * h11[rows]

    solution, *_ = lstsq(A, target)
    z = np.zeros(M + 1)
    d = np.zeros(M + 1)
    z[1:M] = solution[: M - 1]
    d[1:M] = solution[M - 1 :]
    return knots, z, d


def hermite_to_bezier(knots, z, d):
    """Convert a C1 Hermite spline to per-segment cubic Bezier control points.

    Returns an array of shape (M, 4, 2) of (sigma, z) control points.
    """
    M = len(knots) - 1
    h = knots[1] - knots[0]
    splines = np.empty((M, 4, 2))
    splines[:, 0, 0] = knots[:-1]
    splines[:, 0, 1] = z[:-1]
    splines[:, 1, 0] = knots[:-1] + h / 3.0
    splines[:, 1, 1] = z[:-1] + d[:-1] * h / 3.0
    splines[:, 2, 0] = knots[1:] - h / 3.0
    splines[:, 2, 1] = z[1:] - d[1:] * h / 3.0
    splines[:, 3, 0] = knots[1:]
    splines[:, 3, 1] = z[1:]
    return splines


def build_table(N, num_keyframes, num_splines):
    """Build a pulse table dict matching the JSON schema in DESIGN_SPEC.md."""
    if num_keyframes < 2:
        raise ValueError("need at least 2 keyframes (tau = 0 and tau = 1/2)")
    if num_splines < 2:
        raise ValueError("need at least 2 splines")
    taus = np.linspace(0.0, 0.5, num_keyframes)
    keyframes = []
    for tau in taus:
        knots, z, d = fit_keyframe(N, tau, num_splines)
        splines = np.round(hermite_to_bezier(knots, z, d), ROUND_DIGITS)
        keyframes.append({"tau": float(tau), "splines": splines.tolist()})
    return {
        "N": float(N),
        "numKeyframes": num_keyframes,
        "numSplines": num_splines,
        "keyframes": keyframes,
    }


def table_error(table, num_sigma, num_tau):
    """(MSE, max abs error) of the runtime approximation vs the exact pulse.

    Mirrors the JS runtime: bracket tau between uniform keyframes, linearly
    interpolate all Bezier control points, evaluate the composite Bezier.
    Evaluated on an inclusive grid over |sigma| <= 1/2, 0 <= tau <= 1/2.
    """
    N = table["N"]
    K = table["numKeyframes"]
    M = table["numSplines"]
    cps = np.array([kf["splines"] for kf in table["keyframes"]])  # (K, M, 4, 2)

    sig = np.linspace(-0.5, 0.5, num_sigma)
    x = (sig + 0.5) * M
    seg = np.minimum(x.astype(int), M - 1)
    u = x - seg
    bern = np.stack(
        [(1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u**2, u**3], axis=-1
    )  # (num_sigma, 4)

    errors = np.empty((num_tau, num_sigma))
    for it, tau in enumerate(np.linspace(0.0, 0.5, num_tau)):
        xk = tau / 0.5 * (K - 1)
        k1 = min(int(xk), K - 2)
        w = xk - k1
        cp = (1 - w) * cps[k1] + w * cps[k1 + 1]  # (M, 4, 2)
        z_ctrl = cp[:, :, 1][seg]  # (num_sigma, 4)
        approx = np.einsum("si,si->s", bern, z_ctrl)
        errors[it] = approx - exact_z(sig, tau, N)
    return float(np.mean(errors**2)), float(np.max(np.abs(errors)))


def write_table(table, out_path):
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w") as f:
        json.dump(table, f, separators=(",", ":"))
        f.write("\n")


def parse_grid(text):
    try:
        ns, nt = (int(part) for part in text.lower().split("x"))
    except ValueError:
        raise argparse.ArgumentTypeError(f"grid must look like 512x128, got {text!r}")
    if ns < 2 or nt < 2:
        raise argparse.ArgumentTypeError("grid dimensions must be >= 2")
    return ns, nt


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Precompute Bezier keyframe tables for the zipline pulse."
    )
    parser.add_argument("--N", type=float, required=True, help="wave cycles in the pulse (> 0)")
    parser.add_argument("--keyframes", type=int, default=33, help="keyframes over 0 <= tau <= 1/2")
    parser.add_argument("--splines", type=int, required=True, help="cubic Bezier segments per keyframe")
    parser.add_argument("--grid", type=parse_grid, default=(512, 128), help="error grid as SIGMAxTAU, e.g. 512x128")
    parser.add_argument("--out", type=Path, required=True, help="output JSON path")
    parser.add_argument("--mse-target", type=float, default=None, help="fail if grid MSE exceeds this")
    parser.add_argument("--max-error-target", type=float, default=None, help="fail if grid max |error| exceeds this")
    args = parser.parse_args(argv)

    if args.N <= 0:
        parser.error("--N must be > 0")

    table = build_table(args.N, args.keyframes, args.splines)
    mse, max_err = table_error(table, *args.grid)
    write_table(table, args.out)

    print(f"N={args.N:g} keyframes={args.keyframes} splines={args.splines} "
          f"grid={args.grid[0]}x{args.grid[1]}")
    print(f"  wrote {args.out}")
    print(f"  MSE = {mse:.3g}   max|error| = {max_err:.3g}")

    failed = False
    if args.mse_target is not None and mse > args.mse_target:
        print(f"  FAIL: MSE {mse:.3g} exceeds target {args.mse_target:.3g}")
        failed = True
    if args.max_error_target is not None and max_err > args.max_error_target:
        print(f"  FAIL: max|error| {max_err:.3g} exceeds target {args.max_error_target:.3g}")
        failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
