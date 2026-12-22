# Radar's learning system

A small multi-task network that predicts three things: how often offers arrive while waiting, what the next offer pays, and how long a delivery takes. It corrects the statistical models instead of replacing them, and starts from exactly their answer.

**State: shadow only.** The current model failed validation because there is too little data. It records forecasts and has no influence on advice.

This repository is public. Datasets and trained models describe where and when the rider works, so they stay in `ml/data` and `ml/artifacts` (ignored by git) and in the private Supabase table `ml_models`.

## Run it

```sh
pip install -r ml/requirements.txt          # for an RTX 5070, install the CUDA build of torch first
export SUPABASE_URL=... SUPABASE_SECRET_KEY=...
node ml/extract.mjs                          # read-only, writes ml/data/dataset.json
cd ml
python -m radar_ml check                     # says whether retraining is worth it, and why
python -m radar_ml retrain                   # trains only if check finds a reason
python -m radar_ml train                     # trains regardless
python -m radar_ml promote VERSION           # refused if the model failed validation
python -m radar_ml rollback                  # previous champion, or the statistical models
python -m pytest -q                          # synthetic data only
```

Uses CUDA when present, otherwise the CPU. Without the two variables everything still runs and nothing is published. Nothing trains on Vercel and nothing retrains per order.

## How it works

| Part | File |
|---|---|
| Cleaning, features, quality report | `lib-dataset.js`, used by training and by live inference |
| Idle time and GPS | `lib-exposure.js` |
| Network and losses | `radar_ml/net.py` |
| Baselines | `radar_ml/baselines.py` |
| Rolling-origin test, gate, learning curves | `radar_ml/evaluate.py` |
| Retraining triggers | `radar_ml/drift.py` |
| Registry | `radar_ml/registry.py`, `supabase/migrations/20261222110000_ml_models.sql` |
| Live inference and shadow log | `lib-net.js`, `lib-neural.js`, `lib-intelligence.js` |

- **Targets.** Offers per slot use a Poisson loss with the slot's minutes as exposure, so a wait cut short is handled correctly. Payout and duration are log-normal. There is no acceptance head: acceptance is the rider's own choice, partly made by following Radar.
- **Unknown is not zero.** Only idle shift time produces rows. A stretch of over 90 minutes with nothing recorded is dropped.
- **Testing.** Each workday is predicted from earlier days only. Intervals resample whole workdays.
- **Gate.** 200 arrivals, 300 offers, 200 deliveries and 30 workdays, then reliably better than the live method and the best simple baseline on every task, with 80% ranges that hold within 10 points.
- **Safety.** The server recomputes stored answers before using a model. An input outside the training range falls back to the statistical value.

## Why not ONNX

The network has 589 parameters. ONNX Runtime would add tens of megabytes to a serverless function to do a few hundred multiplications. Weights are stored as 16-bit integers and run in plain JavaScript; `test_javascript_reproduces_pytorch` checks both give the same answer.

## Not built yet

A promoted champion would still only be logged. Letting it affect advice needs a live shadow record first, which is the next decision to make once the gate is passed.
