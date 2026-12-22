"""python -m radar_ml {train,evaluate,check,retrain,promote,rollback,status}"""
import argparse
import json
import sys
from pathlib import Path

from . import drift
from .data import load
from .evaluate import rolling_predictions, shortfall, summarise, verdict
from .registry import ROOT, Registry
from .train import compact, run

HERE = Path(__file__).resolve().parents[1]


def show(report):
    for kind, r in report.items():
        print(f"\n{kind}: {r['n']} rows, {r.get('workdays', 0)} workdays out of sample")
        for name, m in sorted(r.get("models", {}).items(), key=lambda kv: kv[1]["nll"]):
            d = m["vs_existing"]
            extra = f"Brier {m['brier']:.4f}" if "brier" in m else f"MAE {m['mae']:.2f}  RMSE {m['rmse']:.2f}  80% covers {m['coverage80']:.0%}"
            print(f"  {name:30} NLL {m['nll']:.4f}  vs today {d['mean']:+.4f} [{d['lo']:+.4f}, {d['hi']:+.4f}]  {extra}")


def main(argv=None):
    p = argparse.ArgumentParser(prog="radar_ml", description=__doc__)
    p.add_argument("command", choices=["train", "evaluate", "check", "retrain", "promote", "rollback", "status"])
    p.add_argument("version", nargs="?")
    p.add_argument("--data", default=HERE / "data" / "dataset.json")
    p.add_argument("--config", default=HERE / "config.json")
    p.add_argument("--registry", default=ROOT)
    a = p.parse_args(argv)
    config, reg = json.loads(Path(a.config).read_text()), Registry(a.registry)
    if a.command == "status":
        print(json.dumps(reg.state, indent=1))
    elif a.command == "promote":
        try:
            reg.promote(a.version)
        except (PermissionError, ValueError) as e:
            sys.exit(str(e))
        print("Champion:", a.version)
    elif a.command == "rollback":
        print("Champion:", reg.rollback() or "statistical models")
    elif a.command == "evaluate":
        ds = load(a.data)
        report = summarise(rolling_predictions(ds, config)[0], config)
        show(report)
        print("\nBlocked by:", *(verdict(report, shortfall(ds, config), config) or ["nothing"]), sep="\n  ")
    else:
        ds, latest = load(a.data), reg.state["challenger"] or reg.state["champion"]
        if a.command in ("check", "retrain"):
            why = drift.check(ds, reg.load(latest) if latest else None, config)
            print("Retrain:" if why else "No retraining needed.", *why, sep="\n  ")
            if a.command == "check" or not why:
                return
        artefact = run(ds, config)
        published = reg.add(artefact, compact(artefact))
        show(artefact["report"])
        print(f"\nChallenger {artefact['version']} ({artefact['parameters']} parameters × {len(artefact['members'])}) recorded{' and published to Supabase' if published else ' locally only'}.", "Not eligible:" if artefact["reasons"] else "Passed the gate.", *artefact["reasons"], sep="\n  ")


if __name__ == "__main__":
    main()
