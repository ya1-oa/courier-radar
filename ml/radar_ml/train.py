"""Training run: evaluate honestly first, then fit the artefact on all days with the same procedure."""
import base64
import math

import numpy as np
import torch

from . import net
from .data import SCHEMA, TASKS
from .evaluate import NETWORK, learning_curve, importance, members, rolling_predictions, sharing, shortfall, summarise, verdict
from .registry import now
from .splits import inner


STEP = 1 / 4096  # Weights are stored as 16-bit integers in these steps.


def layers(n):
    """Every linear layer in the fixed order that lib-neural.js reads."""
    for module in [*n.encoders.values(), *n.heads.values()]:
        yield from (layer for layer in module if hasattr(layer, "weight"))


def quantise(member):
    """Rounds the network in place, so the probe and every later answer describe the stored weights."""
    with torch.no_grad():
        for layer in layers(member["net"]):
            for p in (layer.weight, layer.bias):
                p.copy_((p / STEP).round().clamp(-32768, 32767) * STEP)


def export(member):
    n = member["net"]
    return {"seed": member["seed"], "best_epoch": member["best_epoch"], "history": member["history"],
            "weights": base64.b64encode(np.concatenate([np.round(p.detach().numpy().ravel() / STEP) for layer in layers(n) for p in (layer.weight, layer.bias)]).astype("<i2").tobytes()).decode(),
            "sigma": {k: math.exp(min(math.log(2.0), max(math.log(0.1), v.item()))) for k, v in n.log_sigma.items()},
            "mean": {k: v.tolist() for k, v in member["scaler"].mean.items()}, "std": {k: v.tolist() for k, v in member["scaler"].std.items()}}


def run(ds, config, log=print):
    log(f"Dataset {ds.version}: {len(ds.days)} workdays, {int(ds.tasks['arrival'].y.sum())} offers in {ds.tasks['arrival'].exposure.sum() / 60:.1f} idle hours")
    store, weight = rolling_predictions(ds, config, log)
    report = summarise(store, config)
    short = shortfall(ds, config)
    reasons = verdict(report, short, config)
    log("Comparing shared and separate encoders")
    shared = sharing(ds, config, store)
    log("Learning curves")
    curves = learning_curve(ds, config)
    log("Fitting the artefact")
    ensemble = members(ds, config)
    if ensemble is None:
        raise ValueError("Not enough rows to train")
    for m in ensemble:
        quantise(m)
        # Six significant digits are stored, so six are used.
        for part in (m["scaler"].mean, m["scaler"].std):
            for k, v in part.items():
                part[k] = np.array([float(f"{x:.6g}") for x in v])
    train_days, val_days = inner(ds.days, config["validation_share"])
    stats = {k: {"n": len(t), "lo": t.x.min(0).tolist(), "hi": t.x.max(0).tolist(), "quantiles": np.quantile(t.x, [0.2, 0.4, 0.6, 0.8], axis=0).T.tolist()} for k, t in ds.tasks.items()}
    created = now()
    cells = sorted(set(ds.tasks["arrival"].cell) - {""})
    # Fixed inputs with this network's own answers: production must reproduce them before it uses the artefact.
    probe = {k: {"x": t.x[:: max(1, len(t) // 4)][:4].tolist(), "out": np.mean([net.raw(m, k, t.x[:: max(1, len(t) // 4)][:4]) for m in ensemble], axis=0).tolist()} for k, t in ds.tasks.items()}
    return {"version": f"{created[:10].replace('-', '')}-{ds.version[:6]}", "schema": SCHEMA, "created": created, "dataset": ds.version, "device": str(net.device()), "config": config,
            "features": ds.features, "parameters": net.parameter_count(ensemble[0]["net"]), "members": [export(m) for m in ensemble], "train_days": train_days, "validation_days": val_days,
            "blend_weight": weight, "report": report, "sharing": shared, "curves": curves, "importance": importance(ensemble, ds), "stats": stats, "cells": cells,
            "quality": ds.quality, "shortfall": short, "reasons": reasons, "probe": probe, "summary": {k: report[k].get("best") for k in TASKS}, "network": NETWORK}


def compact(a):
    """What production needs. The full artefact, with per-cell results and work days, stays on the training machine."""
    short = lambda v, n=4: float(f"{v:.{n}g}")
    models = {}
    for kind, r in a["report"].items():
        if not r["n"]:
            models[kind] = {"n": 0}
            continue
        table = {}
        for name, m in r["models"].items():
            row = {k: short(v) for k, v in m.items() if isinstance(v, float)}
            d = m["vs_existing"]
            row["diff"] = [short(d["mean"], 3), short(d["lo"], 3), short(d["hi"], 3)]
            if name == a["network"] and "calibration" in m:
                row["calibration"] = [[short(b["predicted"], 3), short(b["observed"], 3), b["n"]] for b in m["calibration"]]
            table[name] = row
        models[kind] = {"n": r["n"], "events": r["events"], "workdays": r["workdays"], "existing": r["existing"], "best": r["best"], "models": table,
                        "blocks": {k: [v["n"], short(v[a["network"]], 3), short(v[r["existing"]], 3)] for k, v in r["blocks"].items()}}
    curves = {k: {"points": [[p["size"], p["workdays"], short(p["nll"]), short(p["existing"])] for p in c["points"]], "conclusion": c["conclusion"], "per_doubling": c.get("per_doubling") and [short(v, 3) for v in c["per_doubling"].values()],
                  "test": [c.get("test_rows"), c.get("test_workdays")]} for k, c in a["curves"].items()}
    c = a["config"]
    return {"version": a["version"], "schema": a["schema"], "created": a["created"], "dataset": a["dataset"], "device": a["device"], "parameters": a["parameters"], "workdays": len(a["train_days"]) + len(a["validation_days"]),
            "arch": {"encoder": c["encoder"], "head": c["head"], "shared": c["shared"], "inputs": {k: len(v) for k, v in a["features"].items()}}, "optimiser": {"lr": c["learning_rate"], "min_lr": c["min_learning_rate"], "epochs": c["max_epochs"]},
            "members": [{"seed": m["seed"], "best": m["best_epoch"], "weights": m["weights"], "sigma": {k: short(v) for k, v in m["sigma"].items()}, "loss": [[short(h[1]), short(h[2])] for h in m["history"]]} for m in a["members"]],
            "mean": {k: [short(x, 6) for x in v] for k, v in a["members"][0]["mean"].items()}, "std": {k: [short(x, 6) for x in v] for k, v in a["members"][0]["std"].items()},
            "range": {k: [[short(x, 5) for x in v["lo"]], [short(x, 5) for x in v["hi"]]] for k, v in a["stats"].items()}, "blend": a["blend_weight"], "report": models, "curves": curves,
            "sharing": {k: [short(v["mean"], 3), short(v["lo"], 3), short(v["hi"], 3)] for k, v in a["sharing"].items()}, "importance": {k: {n: short(v, 3) for n, v in d.items()} for k, d in a["importance"].items()},
            "shortfall": a["shortfall"], "reasons": a["reasons"], "probe": a["probe"]}
