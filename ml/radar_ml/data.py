"""Loads the dataset that lib-dataset.js builds. Features are computed there, once, for training and production alike."""
import hashlib
import json
from dataclasses import dataclass

import numpy as np

SCHEMA = "radar-features-1"
TASKS = ("arrival", "offer", "duration")
CONTEXT = 7  # The first seven features are the same for every task and feed the shared encoder.


@dataclass
class Task:
    x: np.ndarray
    y: np.ndarray
    day: np.ndarray
    block: np.ndarray
    cell: np.ndarray
    base: np.ndarray  # Existing statistical estimate, which the network corrects.
    exposure: np.ndarray  # Idle minutes for arrivals, 1 elsewhere.
    names: list

    def take(self, mask):
        return Task(self.x[mask], self.y[mask], self.day[mask], self.block[mask], self.cell[mask], self.base[mask], self.exposure[mask], self.names)

    def __len__(self):
        return len(self.y)


@dataclass
class Dataset:
    tasks: dict
    version: str
    quality: dict
    features: dict

    @property
    def days(self):
        return sorted(set().union(*(set(t.day.tolist()) for t in self.tasks.values())))

    def on(self, days):
        days = list(days)
        return Dataset({k: t.take(np.isin(t.day, days)) for k, t in self.tasks.items()}, self.version, self.quality, self.features)


def from_dict(raw):
    if raw["schema"] != SCHEMA:
        raise ValueError(f"Dataset schema {raw['schema']} does not match {SCHEMA}")
    base_name = {"arrival": "localRate", "offer": "localPayout"}
    tasks = {}
    for kind in TASKS:
        rows, names = raw["rows"][kind], raw["features"][kind]
        times = [r["t"] for r in rows]
        if times != sorted(times):
            raise ValueError(f"{kind} rows are not in time order")
        x = np.array([r["x"] for r in rows], dtype=np.float64).reshape(len(rows), len(names))
        if not np.isfinite(x).all():
            raise ValueError(f"{kind} has non-finite features")
        if kind == "duration":
            base = x[:, names.index("quotedMinutes")] * x[:, names.index("paceHistory")]
        else:
            base = x[:, names.index(base_name[kind])]
        tasks[kind] = Task(x, np.array([r["y"] for r in rows], dtype=np.float64), np.array([r["group"] for r in rows], dtype=object),
                           np.array([r["block"] for r in rows], dtype=object), np.array([r["cell"] or "" for r in rows], dtype=object), base,
                           np.array([r.get("minutes", 1.0) for r in rows], dtype=np.float64), names)
    version = hashlib.sha256(json.dumps([raw["features"], raw["rows"]], sort_keys=True).encode()).hexdigest()[:12]
    return Dataset(tasks, version, raw["quality"], raw["features"])


def load(path):
    with open(path) as f:
        return from_dict(json.load(f))
