import { describe, expect, it } from "vitest";
import {
  amplitude,
  makeKinematics,
  sMinus,
  sPlus,
  sigmaToS,
  tauOf,
  validateParams,
  type ZiplineParams,
} from "../src/math.js";

const base: ZiplineParams = {
  x1: 10,
  y1: 20,
  x2: 110,
  y2: 20,
  f: 0.25,
  N: 2.5,
  alpha: 0.1,
  r: 1.5,
  dt: 4,
};

describe("makeKinematics", () => {
  it("computes L, theta, v_g, t_f for a horizontal line", () => {
    const k = makeKinematics(base);
    expect(k.L).toBe(100);
    expect(k.thetaDeg).toBe(0);
    expect(k.vg).toBeCloseTo((100 * 0.75) / 4, 12);
    expect(k.fL).toBe(25);
    expect(k.alphaL).toBeCloseTo(10, 12);
    // t_f = f dt / (2 (1 - f)) = 0.25 * 4 / 1.5
    expect(k.tf).toBeCloseTo(0.25 * 4 / (2 * 0.75), 12);
  });

  it("computes theta for vertical and reversed lines", () => {
    expect(makeKinematics({ ...base, x2: 10, y2: 120 }).thetaDeg).toBeCloseTo(90, 12);
    expect(makeKinematics({ ...base, x2: -90, y2: 20 }).thetaDeg).toBeCloseTo(180, 12);
    expect(makeKinematics({ ...base, x2: 10, y2: -80 }).thetaDeg).toBeCloseTo(-90, 12);
  });
});

describe("pulse endpoints s±", () => {
  const k = makeKinematics(base);

  it("initial line has zero length at t = 0", () => {
    expect(sMinus(k, 0)).toBe(0);
    expect(sPlus(k, 0)).toBeCloseTo(k.fL, 12);
  });

  it("final line has zero length at t = dt", () => {
    expect(sPlus(k, base.dt)).toBeCloseTo(k.L, 12);
    expect(sMinus(k, base.dt)).toBeCloseTo(k.L - k.fL, 12);
  });

  it("pulse center travels L(1-f) over dt", () => {
    const centerStart = (sMinus(k, 0) + sPlus(k, 0)) / 2;
    const centerEnd = (sMinus(k, base.dt) + sPlus(k, base.dt)) / 2;
    expect(centerEnd - centerStart).toBeCloseTo(k.L * (1 - base.f), 12);
  });

  it("sigmaToS maps sigma = ±1/2 to s±", () => {
    const t = 1.7;
    expect(sigmaToS(k, t, -0.5)).toBeCloseTo(sMinus(k, t), 12);
    expect(sigmaToS(k, t, 0.5)).toBeCloseTo(sPlus(k, t), 12);
  });
});

describe("tauOf (signed r - 1)", () => {
  it("matches the spec formula for r > 1", () => {
    const k = makeKinematics(base);
    const t = 1.3;
    const expected = ((base.N * (base.r - 1) * (1 - base.f)) / base.f) * (t / base.dt);
    expect(tauOf(k, t)).toBeCloseTo(expected % 1, 12);
  });

  it("runs backward (wrapped into [0,1)) for r < 1", () => {
    const k = makeKinematics({ ...base, r: 0.5 });
    const t = 0.1;
    const raw = ((base.N * (0.5 - 1) * (1 - base.f)) / base.f) * (t / base.dt);
    expect(raw).toBeLessThan(0);
    const tau = tauOf(k, t);
    expect(tau).toBeGreaterThanOrEqual(0);
    expect(tau).toBeLessThan(1);
    expect(tau).toBeCloseTo(1 + raw, 12); // small negative raw wraps to just below 1
  });

  it("freezes the carrier for r = 1", () => {
    const k = makeKinematics({ ...base, r: 1 });
    expect(tauOf(k, 0)).toBe(0);
    expect(tauOf(k, base.dt / 3)).toBe(0);
    expect(tauOf(k, base.dt)).toBe(0);
  });
});

describe("amplitude fade A(t)", () => {
  const k = makeKinematics(base);

  it("is zero at t = 0 and t = dt, alpha L on the plateau", () => {
    expect(amplitude(k, 0)).toBe(0);
    expect(amplitude(k, base.dt)).toBeCloseTo(0, 12);
    expect(amplitude(k, base.dt / 2)).toBeCloseTo(k.alphaL, 12);
  });

  it("ramps linearly over the fade windows", () => {
    expect(amplitude(k, k.tf / 2)).toBeCloseTo(k.alphaL / 2, 12);
    expect(amplitude(k, k.tf)).toBeCloseTo(k.alphaL, 12);
    expect(amplitude(k, base.dt - k.tf / 4)).toBeCloseTo(k.alphaL / 4, 12);
  });

  it("degrades gracefully when fade windows overlap (f >= 1/2)", () => {
    const k2 = makeKinematics({ ...base, f: 0.6 });
    // t_f = 0.6*4/(2*0.4) = 3 > dt/2: peak is only A(dt/2) = alphaL * 2/3.
    expect(k2.tf).toBeCloseTo(3, 12);
    expect(amplitude(k2, base.dt / 2)).toBeCloseTo((k2.alphaL * 2) / 3, 12);
    for (const t of [0.3, 1.1, 2.0, 3.7]) {
      expect(amplitude(k2, t)).toBeLessThanOrEqual(k2.alphaL);
      expect(amplitude(k2, t)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("validateParams", () => {
  it("accepts valid parameters", () => {
    expect(() => validateParams(base)).not.toThrow();
  });

  it.each([
    [{ ...base, f: 0 }, /f must satisfy/],
    [{ ...base, f: 1 }, /f must satisfy/],
    [{ ...base, alpha: 0 }, /alpha must be > 0/],
    [{ ...base, dt: -1 }, /dt must be > 0/],
    [{ ...base, N: 0 }, /N must be > 0/],
    [{ ...base, x2: base.x1, y2: base.y1 }, /zero length/],
    [{ ...base, r: Number.NaN }, /finite number/],
  ] as [ZiplineParams, RegExp][])("rejects %j", (params, message) => {
    expect(() => validateParams(params)).toThrow(message);
  });
});
