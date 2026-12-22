"""Rolling-origin evaluation against the statistical models, the promotion gate and learning curves."""
import numpy as np

from . import baselines, metrics, net
from .data import TASKS
from .splits import inner, rolling

NETWORK = "Neural network"
BLEND = "Neural + Gamma-Poisson blend"


def members(past, config):
    a, b = inner(past.days, config["validation_share"])
    train, val = past.on(a), past.on(b)
    if any(len(t) < 8 for t in train.tasks.values()):
        return None
    return [net.fit(train.tasks, {k: t for k, t in val.tasks.items() if len(t)}, config, s) for s in config["seeds"]]


def row_loss(kind, task, p):
    return metrics.poisson_nll(task.y, p * task.exposure / 60) if kind == "arrival" else metrics.lognormal_nll(task.y, *p)


def best_weight(y, minutes, neural, base):
    grid = np.linspace(0, 1, 21)
    return float(grid[np.argmin([metrics.poisson_nll(y, (w * neural + (1 - w) * base) * minutes / 60).sum() for w in grid])])


def rolling_predictions(ds, config, log=print):
    """Out-of-sample predictions from every model for the same rows. Each fold trains only on earlier workdays."""
    store = {k: {"rows": [], "models": {}} for k in TASKS}
    past_blend = []
    for past_days, day in rolling(ds.days, config["min_train_days"]):
        past, nxt = ds.on(past_days), ds.on(day)
        ensemble = members(past, config)
        if ensemble is None:
            continue
        for kind in TASKS:
            t = nxt.tasks[kind]
            if not len(t):
                continue
            made = {name: f(t) for name, f in baselines.FIT[kind](past.tasks[kind]).items()}
            out = net.predict(ensemble, kind, t)
            made[NETWORK] = out[0] if kind == "arrival" else (out[0], out[2])
            if kind == "arrival":
                # The weight for this day comes only from days already scored.
                w = best_weight(*(np.concatenate(c) for c in zip(*past_blend))) if past_blend else 0.0
                made[BLEND] = w * out[0] + (1 - w) * t.base
                past_blend.append((t.y, t.exposure, out[0], t.base))
            store[kind]["rows"].append(t)
            for name, p in made.items():
                store[kind]["models"].setdefault(name, []).append(p)
        log(f"  scored {day[0]} after {len(past_days)} earlier workdays")
    weight = best_weight(*(np.concatenate(c) for c in zip(*past_blend))) if past_blend else 0.0
    return store, weight


def _join(rows):
    first = rows[0]
    cat = lambda f: np.concatenate([getattr(r, f) for r in rows])
    return type(first)(cat("x"), cat("y"), cat("day"), cat("block"), cat("cell"), cat("base"), cat("exposure"), first.names)


def summarise(store, config):
    report = {}
    for kind, s in store.items():
        if not s["rows"]:
            report[kind] = {"n": 0}
            continue
        t = _join(s["rows"])
        preds = {n: np.concatenate(p) if kind == "arrival" else tuple(np.concatenate(c) for c in zip(*p)) for n, p in s["models"].items()}
        loss = {n: row_loss(kind, t, p) for n, p in preds.items()}
        existing = baselines.EXISTING[kind]
        fixed = [n for n in loss if n not in (NETWORK, BLEND)]
        best = min(fixed, key=lambda n: loss[n].mean())
        table = {}
        for n, p in preds.items():
            m = metrics.arrival(t.y, p, t.exposure) if kind == "arrival" else metrics.positive(t.y, *p)
            m["vs_existing"] = metrics.paired(loss[n], loss[existing], t.day, config["bootstrap"], config["interval"])
            m["vs_best"] = metrics.paired(loss[n], loss[best], t.day, config["bootstrap"], config["interval"])
            table[n] = m
        if kind == "duration":
            payout = t.x[:, t.names.index("payout")]
            for n, p in preds.items():
                table[n]["hourly_mae"] = float(np.abs(60 * payout / p[0] - 60 * payout / t.y).mean())
        blocks = {b: {"n": int((t.block == b).sum()), **{n: float(loss[n][t.block == b].mean()) for n in (NETWORK, existing, best)}} for b in sorted(set(t.block))}
        cells = {}
        for c in sorted(set(t.cell) - {""}):
            q = t.cell == c
            if q.sum() >= 10:
                cells[c] = {"n": int(q.sum()), NETWORK: float(loss[NETWORK][q].mean()), existing: float(loss[existing][q].mean())}
        report[kind] = {"n": len(t), "events": float(t.y.sum()) if kind == "arrival" else len(t), "workdays": len(set(t.day)), "existing": existing, "best": best, "models": table, "blocks": blocks, "cells": cells}
    return report


def shortfall(ds, config):
    g, t = config["gate"], ds.tasks
    have = {"arrival_events": int(t["arrival"].y.sum()), "offers": len(t["offer"]), "deliveries": len(t["duration"]), "workdays": len(ds.days)}
    return {k: {"have": have[k], "need": g[k], "short": max(0, g[k] - have[k])} for k in have}


def verdict(report, short, config):
    """Reasons this model may not influence decisions. An empty list means it passed."""
    reasons = [f"{v['short']} more {k.replace('_', ' ')} needed ({v['have']} of {v['need']})" for k, v in short.items() if v["short"]]
    for kind in TASKS:
        r = report[kind]
        if not r["n"]:
            reasons.append(f"{kind}: nothing scored out of sample")
            continue
        m = r["models"][NETWORK]
        if m["vs_existing"]["hi"] >= 0:
            reasons.append(f"{kind}: not reliably better than {r['existing']}")
        if m["vs_best"]["hi"] >= 0 and r["best"] != r["existing"]:
            reasons.append(f"{kind}: not reliably better than {r['best']}")
        if kind != "arrival" and abs(m["coverage80"] - 0.8) > config["gate"]["coverage_tolerance"]:
            reasons.append(f"{kind}: 80% interval covers {m['coverage80']:.0%}")
    return reasons


def sharing(ds, config, store):
    """Does the shared encoder help? The same folds with one encoder per task."""
    other, _ = rolling_predictions(ds, {**config, "shared": False}, log=lambda *_: None)
    out = {}
    for kind in TASKS:
        if not store[kind]["rows"]:
            continue
        t = _join(store[kind]["rows"])
        get = lambda s: np.concatenate(s[kind]["models"][NETWORK]) if kind == "arrival" else tuple(np.concatenate(c) for c in zip(*s[kind]["models"][NETWORK]))
        out[kind] = metrics.paired(row_loss(kind, t, get(store)), row_loss(kind, t, get(other)), t.day, config["bootstrap"], config["interval"])
    return out


def learning_curve(ds, config, steps=(0.4, 0.55, 0.7, 0.85, 1.0)):
    """Error on the same latest workdays after training on more and more of the earlier ones."""
    # Reach back until every target has five test workdays, or nothing can be concluded about it.
    per_task = [sorted(set(t.day)) for t in ds.tasks.values()]
    cut = min(d[-min(5, len(d))] for d in per_task)
    past, test = [d for d in ds.days if d < cut], ds.on([d for d in ds.days if d >= cut])
    curve = {k: [] for k in TASKS}
    for share in steps:
        # Most recent days first: this asks what a longer history adds.
        days = past[-max(3, round(len(past) * share)) :]
        ensemble = members(ds.on(days), config)
        if ensemble is None:
            continue
        for kind in TASKS:
            t, n = test.tasks[kind], ds.on(days).tasks[kind]
            if not len(t):
                continue
            per_seed = []
            for m in ensemble:
                o = net.predict([m], kind, t)
                per_seed.append(float(row_loss(kind, t, o[0] if kind == "arrival" else (o[0], o[2])).mean()))
            o = net.predict(ensemble, kind, t)
            loss = row_loss(kind, t, o[0] if kind == "arrival" else (o[0], o[2]))
            base = baselines.FIT[kind](n)[baselines.EXISTING[kind]](t)
            curve[kind].append({"size": int(n.y.sum()) if kind == "arrival" else len(n), "workdays": len(days), "nll": float(loss.mean()), "seeds": per_seed, "existing": float(row_loss(kind, t, base).mean()), "loss": loss})
    result = {}
    for kind, points in curve.items():
        if len(points) < 3:
            result[kind] = {"points": [], "conclusion": "Too few workdays for a curve."}
            continue
        day, size = test.tasks[kind].day, np.log([p["size"] for p in points])
        rng, uniq = np.random.default_rng(0), np.unique(day.astype(str))
        L = np.stack([p.pop("loss") for p in points])
        slopes = []
        for _ in range(1000):
            idx = np.concatenate([np.flatnonzero(day == d) for d in rng.choice(uniq, len(uniq))])
            slopes.append(np.polyfit(size, L[:, idx].mean(1), 1)[0] * np.log(2))
        lo, hi = np.percentile(slopes, [5, 95])
        change = float(np.polyfit(size, L.mean(1), 1)[0] * np.log(2))
        text = f"Only {len(uniq)} test workdays. At least 5 are needed to judge." if len(uniq) < 5 else "More data is likely to help." if hi < 0 else "More data made this worse on these test days." if lo > 0 else "This history cannot show whether more data helps."
        result[kind] = {"points": points, "per_doubling": {"change": change, "lo": float(lo), "hi": float(hi)}, "test_rows": int(len(day)), "test_workdays": len(uniq), "conclusion": text}
    return result


def importance(ensemble, ds, seed=0):
    """Permutation sensitivity: mean absolute change in the log-scale output when one feature is shuffled."""
    rng, out = np.random.default_rng(seed), {}
    for kind, t in ds.tasks.items():
        base = np.mean([net.raw(m, kind, t.x) for m in ensemble], axis=0)
        out[kind] = {}
        for j, name in enumerate(t.names):
            x = t.x.copy()
            x[:, j] = rng.permutation(x[:, j])
            out[kind][name] = float(np.abs(np.mean([net.raw(m, kind, x) for m in ensemble], axis=0) - base).mean())
    return out
