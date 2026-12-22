import math

import numpy as np

Z80 = 1.2815515655446004


def poisson_nll(y, expected):
    e = np.clip(expected, 1e-9, None)
    return e - y * np.log(e) + np.array([math.lgamma(v + 1) for v in y])


def lognormal_nll(y, median, sigma):
    z = (np.log(y) - np.log(median)) / sigma
    return 0.5 * z**2 + np.log(sigma) + 0.5 * math.log(2 * math.pi) + np.log(y)


def arrival(y, rate, minutes):
    expected = rate * minutes / 60
    p, hit = 1 - np.exp(-expected), (y > 0).astype(float)
    order = np.argsort(p)
    bins = [{"predicted": float(p[b].mean()), "observed": float(hit[b].mean()), "n": len(b)} for b in np.array_split(order, 5) if len(b)]
    return {"nll": float(poisson_nll(y, expected).mean()), "brier": float(((p - hit) ** 2).mean()), "expected_offers": float(expected.sum()), "observed_offers": float(y.sum()), "calibration": bins}


def positive(y, median, sigma):
    mean = median * np.exp(sigma**2 / 2)
    lo, hi = median * np.exp(-Z80 * sigma), median * np.exp(Z80 * sigma)
    return {"nll": float(lognormal_nll(y, median, sigma).mean()), "mae": float(np.abs(y - median).mean()), "rmse": float(np.sqrt(((y - mean) ** 2).mean())),
            "coverage80": float(((y >= lo) & (y <= hi)).mean())}


def paired(loss, reference, day, draws, level, seed=0):
    """Mean loss difference with an interval from resampling whole workdays."""
    d, rng = loss - reference, np.random.default_rng(seed)
    days = np.unique(day.astype(str))
    sums = np.array([d[day == k].sum() for k in days])
    counts = np.array([(day == k).sum() for k in days])
    pick = rng.integers(0, len(days), (draws, len(days)))
    means = sums[pick].sum(1) / counts[pick].sum(1)
    tail = (1 - level) / 2 * 100
    return {"mean": float(d.mean()), "lo": float(np.percentile(means, tail)), "hi": float(np.percentile(means, 100 - tail)), "workdays": len(days)}


def psi(a, b, bins=5):
    """Population stability index of b against a. Above 0.25 is usually read as a real shift."""
    edges = np.unique(np.quantile(a, np.linspace(0, 1, bins + 1)[1:-1]))
    pa, pb = (np.bincount(np.searchsorted(edges, v, side="right"), minlength=len(edges) + 1) + 0.5 for v in (a, b))
    pa, pb = pa / pa.sum(), pb / pb.sum()
    return float(((pb - pa) * np.log(pb / pa)).sum())
