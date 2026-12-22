"""Model registry. Artefacts describe where and when the rider works, so they never go into the public repository.

Full artefacts stay in ml/artifacts (ignored by git). With SUPABASE_URL and SUPABASE_SECRET_KEY set, the compact form goes to
the private ml_models table that production reads. The database refuses to promote a model that failed validation.
"""
import json
import math
import os
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "artifacts"
EMPTY = {"champion": None, "challenger": None, "previous": [], "models": {}}
now = lambda: datetime.now(timezone.utc).isoformat(timespec="seconds")


def _round(v):
    if isinstance(v, float):
        return None if not math.isfinite(v) else float(f"{v:.9g}")
    if isinstance(v, dict):
        return {k: _round(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_round(x) for x in v]
    return v


def rpc(name, body):
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SECRET_KEY")
    if not (url and key):
        return None
    req = urllib.request.Request(f"{url}/rest/v1/rpc/{name}", json.dumps(body).encode(), {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b"null") or True


class Registry:
    def __init__(self, root=ROOT, remote=rpc):
        self.root, self.remote = Path(root), remote
        self.path = self.root / "registry.json"
        self.state = json.loads(self.path.read_text()) if self.path.exists() else json.loads(json.dumps(EMPTY))

    def save(self):
        self.root.mkdir(parents=True, exist_ok=True)
        temp = self.path.with_suffix(".tmp")
        temp.write_text(json.dumps(self.state, indent=1) + "\n")
        temp.replace(self.path)

    def add(self, artefact, compact):
        """A challenger only records shadow predictions, so a model that failed the gate may still be watched."""
        version = artefact["version"]
        (self.root / "models").mkdir(parents=True, exist_ok=True)
        (self.root / "models" / f"{version}.json").write_text(json.dumps(_round(artefact), separators=(",", ":")))
        (self.root / "models" / f"{version}.compact.json").write_text(json.dumps(_round(compact), separators=(",", ":")))
        published = self.remote("ml_register", {"artifact": _round(compact)})
        self.state["models"][version] = {"dataset": artefact["dataset"], "created": artefact["created"], "passed": not artefact["reasons"], "reasons": artefact["reasons"]}
        self.state["challenger"] = version
        self.save()
        return bool(published)

    def load(self, version):
        return json.loads((self.root / "models" / f"{version}.json").read_text())

    def promote(self, version):
        entry = self.state["models"].get(version)
        if not entry:
            raise ValueError(f"Unknown model {version}")
        if not entry["passed"]:
            raise PermissionError("This model failed validation and cannot become champion: " + "; ".join(entry["reasons"]))
        self.remote("ml_promote", {"model": version})
        self.state["previous"].append(self.state["champion"])
        self.state["champion"] = version
        if self.state["challenger"] == version:
            self.state["challenger"] = None
        entry["promoted"] = now()
        self.save()

    def rollback(self):
        """Back to the last champion. With none, production returns to the statistical models."""
        if self.state["champion"] is None:
            raise ValueError("No champion to roll back")
        self.remote("ml_rollback", {})
        self.state["champion"] = self.state["previous"].pop() if self.state["previous"] else None
        self.save()
        return self.state["champion"]
