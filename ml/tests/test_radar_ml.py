"""SYNTHETIC data only. Run from ml/: python -m pytest -q"""
import json
import subprocess
from pathlib import Path

import numpy as np
import pytest
import torch

from radar_ml import drift, evaluate, metrics, net, splits, train
from radar_ml.data import from_dict
from radar_ml.registry import Registry

ROOT = Path(__file__).resolve().parents[2]
CONFIG = {**json.loads((ROOT / "ml/config.json").read_text()), "max_epochs": 25, "patience": 8, "seeds": [1, 2], "bootstrap": 200}
WIDTH = {"arrival": 14, "offer": 10, "duration": 15}


def raw(days=14, seed=0):
    names = json.loads(subprocess.run(["node", "--input-type=module", "-e", "import {FEATURES,SCHEMA} from './lib-dataset.js';console.log(JSON.stringify([FEATURES,SCHEMA]))"], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
    r, rows = np.random.default_rng(seed), {k: [] for k in WIDTH}
    for d in range(days):
        day = f"2026-03-{d + 1:02d}"
        for i in range(40):
            for k, n in WIDTH.items():
                if k != "arrival" and i % 6:
                    continue
                x = r.normal(size=n)
                f = names[0][k]
                for name in ("pooledRate", "localRate", "blockRate", "payoutHistory", "localPayout", "blockPayout", "quotedMinutes"):
                    if name in f:
                        x[f.index(name)] = 2 + r.random() * 8
                if k == "duration":
                    x[f.index("paceHistory")] = x[f.index("merchantPace")] = 1
                y = int(r.random() < 0.2) if k == "arrival" else float(np.exp(2 + 0.3 * r.normal()))
                row = {"t": f"{day}T{8 + i // 6:02d}:{i % 6 * 10:02d}:00.000Z", "group": day, "cell": "c1", "block": "LUNCH", "x": x.tolist(), "y": y}
                rows[k].append({**row, "minutes": 5} if k == "arrival" else {**row, "quoted": 10, "end": row["t"]})
    return {"schema": names[1], "features": names[0], "rows": rows, "quality": {}}


@pytest.fixture(scope="module")
def ds():
    return from_dict(raw())


@pytest.fixture(scope="module")
def artefact(ds):
    return train.run(ds, CONFIG, log=lambda *a: None)


def test_splits_never_look_forward():
    days = [f"d{i:02d}" for i in range(12)]
    for past, test in splits.rolling(days, 5):
        assert max(past) < min(test) and len(past) >= 5
    fit, val = splits.inner(days, 0.25)
    assert max(fit) < min(val)


def test_untrained_network_equals_the_baseline():
    n = net.RadarNet(WIDTH, CONFIG)
    for k, w in WIDTH.items():
        assert torch.allclose(n(k, torch.randn(4, w)), torch.zeros(4), atol=1e-7)


def test_poisson_loss_uses_exposure():
    # The same rate over twice the time expects twice the offers. A longer quiet wait is stronger evidence.
    assert metrics.poisson_nll(np.array([0.0]), np.array([0.4]))[0] == pytest.approx(2 * metrics.poisson_nll(np.array([0.0]), np.array([0.2]))[0])


def test_noise_fails_the_gate_and_cannot_be_promoted(artefact, tmp_path):
    assert artefact["reasons"]
    calls = []
    reg = Registry(tmp_path, remote=lambda name, body: calls.append(name) or True)
    assert reg.add(artefact, train.compact(artefact))
    with pytest.raises(PermissionError):
        reg.promote(artefact["version"])
    assert calls == ["ml_register"] and Registry(tmp_path).state["champion"] is None


def test_rollback_returns_to_the_previous_champion(artefact, tmp_path):
    reg = Registry(tmp_path, remote=lambda *a: None)
    for v in ("a", "b"):
        reg.add({**artefact, "version": v, "reasons": []}, {})
        reg.promote(v)
    assert reg.rollback() == "a" and reg.rollback() is None
    with pytest.raises(ValueError):
        reg.rollback()


def test_same_data_same_model(ds, artefact):
    again = train.run(ds, CONFIG, log=lambda *a: None)
    assert [m["weights"] for m in again["members"]] == [m["weights"] for m in artefact["members"]] and again["dataset"] == artefact["dataset"]


def test_javascript_reproduces_pytorch(artefact, tmp_path):
    reg = Registry(tmp_path, remote=lambda *a: None)
    reg.add(artefact, train.compact(artefact))
    path = tmp_path / "models" / f"{artefact['version']}.compact.json"
    code = "import fs from 'fs';import {prepare,correction} from './lib-neural.js';const m=prepare(JSON.parse(fs.readFileSync(process.argv[1])));console.log(JSON.stringify(Object.fromEntries(Object.entries(m.probe).map(([k,p])=>[k,p.x.map(x=>correction(m,k,x).mean)]))))"
    out = json.loads(subprocess.run(["node", "--input-type=module", "-e", code, str(path)], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
    for k, values in out.items():
        assert np.allclose(values, artefact["probe"][k]["out"], atol=1e-5), k


def test_retraining_waits_for_evidence(ds, artefact):
    assert drift.check(ds, None, CONFIG)
    assert not drift.check(ds, artefact, CONFIG)
    more = from_dict(raw(days=28))
    assert drift.check(more, artefact, CONFIG)
