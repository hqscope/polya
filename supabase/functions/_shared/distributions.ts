// Probability distributions for the distribution explorer: parameter rules
// and the pmf/pdf/cdf the chart draws. Shared by the server validator and
// the browser, so both agree on what a valid explorer is.
//
// Pure module (no Deno globals) so Node tests and the app import it.

export const DISTRIBUTION_FAMILIES = ["binomial", "poisson", "geometric", "normal", "exponential", "uniform"] as const;
export type DistributionFamily = (typeof DISTRIBUTION_FAMILIES)[number];

export interface ParamRule {
  name: string;
  symbol: string;
  min: number;
  max: number;
  integer: boolean;
}

/** Each family's parameters, in order, with the widest ranges a slider may span. */
export const FAMILY_PARAMS: Readonly<Record<DistributionFamily, readonly ParamRule[]>> = {
  binomial: [
    { name: "n", symbol: "n", min: 1, max: 200, integer: true },
    { name: "p", symbol: "p", min: 0, max: 1, integer: false },
  ],
  poisson: [{ name: "lambda", symbol: "\\lambda", min: 0.01, max: 100, integer: false }],
  geometric: [{ name: "p", symbol: "p", min: 0.01, max: 1, integer: false }],
  normal: [
    { name: "mu", symbol: "\\mu", min: -1e6, max: 1e6, integer: false },
    { name: "sigma", symbol: "\\sigma", min: 1e-6, max: 1e6, integer: false },
  ],
  exponential: [{ name: "lambda", symbol: "\\lambda", min: 1e-6, max: 1e6, integer: false }],
  uniform: [
    { name: "a", symbol: "a", min: -1e6, max: 1e6, integer: false },
    { name: "b", symbol: "b", min: -1e6, max: 1e6, integer: false },
  ],
};

export function isDiscrete(family: DistributionFamily): boolean {
  return family === "binomial" || family === "poisson" || family === "geometric";
}

export type Params = Readonly<Record<string, number>>;

/** Why these parameter values can't be drawn, or null when they can. */
export function paramProblem(family: DistributionFamily, params: Params): string | null {
  for (const rule of FAMILY_PARAMS[family]) {
    const value = params[rule.name];
    if (typeof value !== "number" || !Number.isFinite(value)) return `${rule.name} is missing`;
    if (value < rule.min || value > rule.max) return `${rule.name} is out of range`;
    if (rule.integer && !Number.isInteger(value)) return `${rule.name} must be a whole number`;
  }
  if (family === "uniform" && !(params.b > params.a)) return "b must be greater than a";
  return null;
}

function logFactorial(n: number): number {
  let total = 0;
  for (let i = 2; i <= n; i++) total += Math.log(i);
  return total;
}

function erf(x: number): number {
  // Abramowitz and Stegun 7.1.26; |error| < 1.5e-7, plenty for a chart.
  const sign = x < 0 ? -1 : 1;
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-x * x);
  return sign * y;
}

/** P(X = k) for a discrete family, or the density at x for a continuous one. */
export function density(family: DistributionFamily, params: Params, x: number): number {
  switch (family) {
    case "binomial": {
      const n = params.n;
      const p = params.p;
      if (!Number.isInteger(x) || x < 0 || x > n) return 0;
      if (p === 0) return x === 0 ? 1 : 0;
      if (p === 1) return x === n ? 1 : 0;
      return Math.exp(logFactorial(n) - logFactorial(x) - logFactorial(n - x) + x * Math.log(p) + (n - x) * Math.log(1 - p));
    }
    case "poisson": {
      const lambda = params.lambda;
      if (!Number.isInteger(x) || x < 0) return 0;
      return Math.exp(x * Math.log(lambda) - lambda - logFactorial(x));
    }
    case "geometric": {
      const p = params.p;
      if (!Number.isInteger(x) || x < 1) return 0;
      return Math.pow(1 - p, x - 1) * p;
    }
    case "normal": {
      const z = (x - params.mu) / params.sigma;
      return Math.exp(-0.5 * z * z) / (params.sigma * Math.sqrt(2 * Math.PI));
    }
    case "exponential":
      return x < 0 ? 0 : params.lambda * Math.exp(-params.lambda * x);
    case "uniform":
      return x < params.a || x > params.b ? 0 : 1 / (params.b - params.a);
  }
}

/** P(X <= x). */
export function cdf(family: DistributionFamily, params: Params, x: number): number {
  switch (family) {
    case "binomial":
    case "poisson":
    case "geometric": {
      const [lo] = support(family, params);
      let total = 0;
      for (let k = lo; k <= Math.floor(x); k++) total += density(family, params, k);
      return Math.min(1, total);
    }
    case "normal":
      return 0.5 * (1 + erf((x - params.mu) / (params.sigma * Math.SQRT2)));
    case "exponential":
      return x < 0 ? 0 : 1 - Math.exp(-params.lambda * x);
    case "uniform":
      return x <= params.a ? 0 : x >= params.b ? 1 : (x - params.a) / (params.b - params.a);
  }
}

/** The x range worth drawing: the whole support, or where nearly all the mass sits. */
export function support(family: DistributionFamily, params: Params): [number, number] {
  switch (family) {
    case "binomial":
      return [0, params.n];
    case "poisson":
      return [0, Math.max(10, Math.ceil(params.lambda + 4 * Math.sqrt(params.lambda)))];
    case "geometric":
      return [1, Math.min(200, Math.max(10, Math.ceil(Math.log(0.001) / Math.log(Math.max(1e-9, 1 - params.p)))))];
    case "normal":
      return [params.mu - 4 * params.sigma, params.mu + 4 * params.sigma];
    case "exponential":
      return [0, 5 / params.lambda];
    case "uniform": {
      const pad = (params.b - params.a) * 0.15;
      return [params.a - pad, params.b + pad];
    }
  }
}

/** P(from <= X <= to), for a highlighted range. */
export function rangeProbability(family: DistributionFamily, params: Params, from: number, to: number): number {
  if (to < from) return 0;
  if (isDiscrete(family)) {
    const below = Math.ceil(from) - 1;
    return Math.max(0, cdf(family, params, Math.floor(to)) - (below >= support(family, params)[0] ? cdf(family, params, below) : 0));
  }
  return Math.max(0, cdf(family, params, to) - cdf(family, params, from));
}
