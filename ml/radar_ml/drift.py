"""Decides whether retraining is worth it. One more order is never a reason."""
import numpy as np

from .data import TASKS


def _psi(quantiles, x):
    edges = np.unique(quantiles)
    counts = np.bincount(np.searchsorted(edges, x, side="right"), minlength=len(edges) + 1) + 0.5
    # Expected shares follow from how many of the stored quintile cuts coincide.
    cuts = np.concatenate([[0], np.searchsorted(np.sort(quantiles), edges, side="right") * 0.2, [1.0]])
    expected = np.clip(np.diff(cuts), 0.02, None)
    p, q = counts / counts.sum(), expected / expected.sum()
    return float(((p - q) * np.log(p / q)).sum())


def check(ds, model, config, shadow_nll=None):
    """Compares today's dataset with the one the latest model was trained on."""
    if model is None:
        return ["No model has been trained yet"]
    r, reasons = config["retrain"], []
    have, had = int(ds.tasks["arrival"].y.sum()), model["shortfall"]["arrival_events"]["have"]
    fresh = have - had
    if fresh >= r["new_events"] and fresh >= r["growth"] * had:
        reasons.append(f"{fresh} new offers since the last training")
    cells = set(ds.tasks["arrival"].cell) - {""} - set(model["cells"])
    if len(cells) >= r["new_cells"]:
        reasons.append(f"{len(cells)} cells the model has never seen")
    for kind in TASKS:
        t, seen = ds.tasks[kind], model["stats"][kind]
        recent = t.x[seen["n"] :]
        if len(recent) < 30:
            continue
        for j, name in enumerate(t.names):
            v = _psi(np.array(seen["quantiles"][j]), recent[:, j])
            if v > r["psi"] and name not in ("daySin", "dayCos"):
                reasons.append(f"{kind}: {name} has shifted (PSI {v:.2f})")
    if shadow_nll is not None:
        expected = model["report"]["arrival"]["models"]["Neural network"]["nll"]
        if shadow_nll > expected * (1 + r["nll_degradation"]):
            reasons.append(f"Live error {shadow_nll:.3f} is worse than the {expected:.3f} measured at training")
    return reasons
