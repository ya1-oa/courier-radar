# Operations terminal

`/terminal` is a read-only view of what Radar has observed, what its models infer from that, and how good those inferences are. It never writes, so watching it does not change the model.

## Data flow

| Part | File | Job |
|---|---|---|
| Acquisition | `nexus/data.js` | One request per source at a time, own cadence, back-off, age. Stops when the tab is hidden. |
| Server read | `lib-terminal.js`, through `api/network.js?resource=` | `pulse` (five one-row reads, 15 s), `live` (decision model, 60 s on shift, 5 min off), `history` (90-day aggregates, 5 min), `neural` (dataset quality, the stored network and its cell forecasts, 30 min). |
| Mathematics | `lib-matrix.js`, `lib-forecast.js`, `lib-posterior.js`, `nexus/model.js` | Pure functions, covered by `tests/terminal.test.js`. |
| Rendering | `nexus/map.js`, `matrix-view.js`, `charts.js`, `panels.js` | MapLibre and canvas. A metric change updates feature-state; geometry is rebuilt only when the set of cells changes. |
| Interaction | `nexus/main.js` | Selection, filters, layout. |

The terminal uses `api/network.js` because the Vercel Hobby plan allows 12 functions and all 12 are taken. `/api/stats` is read once every 10 minutes for the dispatch model, review multipliers and skip comparison.

## Uber history

The rider asks Uber for their data and loads the zip in Stats. `lib-uber.js` reads it on the phone and sends only deliveries, online time and extra pay. The same zip can be loaded again; rows are updated, not doubled.

- `uber_profile.summary` holds the offers per open hour for each hour of the day and what the Prop 22 guarantee came to per active hour. The minute model reads only this.
- The model starts from the usual count for the hour, scaled to how Radar's own days have gone, and local evidence moves it. Without a history it uses the overall rate as before.
- Uber's trip and pay files share no id, so pay is matched by time and distance. Single orders can be swapped with a neighbour; totals are exact.
- The top-up shown for today is an estimate. Uber settles it over two weeks.

## Rules

- Blue is observed, orange is inferred, teal is external. Red/blue around grey is signed error.
- Idle time is shift time minus accepted-to-finished time (`lib-exposure.js`). GPS only says where. Over 90 minutes with nothing recorded is unknown.
- A cell with no idle time has no value. It is unknown, not zero. A cell with 10 or more idle minutes and no offers is a real zero.
- A white outline means the cell passes the decision model's own gate: 30 idle minutes and 3 offers.
- The map evaluates `estimator()` from `lib-matrix.js`, the same function the decision uses. Do not add a second formula.
- A cell pulses only when the database returns a new row.
- Only the neural network is trained, offline (`ml/README.md`). It runs in shadow: logged after the decision and never read by it. The loss curves shown are records of a finished run.

## Geography

The cells are hexagons on Web Mercator (`lib-network.js`), not H3. "360 m" is a projected radius; at latitude 34 it is about 300 m on the ground. Radar has three other geographies: named zones (`lib-dispatch.js`), a 0.5-mile radius (`lib-matrix.js`) and a 0.005° grid for destinations (`api/stats.js`). The decision model uses the radius, not the cells.

## What the audit found

- `radar_order` does not store `market_cell`, `zone` or `time_block` on offers. The terminal derives cells from GPS.
- An accepted order that is never finished used to hide all later time. It now counts as busy for at most twice its quote (30 to 180 minutes). The terminal still warns about these.
- Opportunity-score weights, the repositioning gain and dispatch model v4 have no prospective validation.
- An add-on is judged on its own added payout and minutes. There is no joint stacked-route model.
- Not recorded: GPS accuracy, compute time of scheduled model runs, pickup arrival, and any run of the iPhone planner.

## Local check

`npm run terminal:fixture` serves the terminal on synthetic rows with a visible label. Scenarios: `full`, `sparse`, `empty`, `down`. The fixture is excluded from deployment.

## Console

The first tab is a command line. `nexus/console.js` sends one line to `GET /api/network?resource=lab&q=` and draws what comes back. All the arithmetic is on the server:

- `lib-labdata.js` joins Uber's own export with what Radar recorded after it, and values each order at the guarantee per active hour, plus mileage, plus the tip.
- `lib-stats.js` holds the statistics. Ranges resample whole days. `scan` corrects for asking many questions at once.
- `lib-lab.js` holds the commands. Type `help` for the list. Nothing in it writes.

`plan` uses only recorded hours. `check` replays past days, each with only the days before it, and reports how far off the plan would have been.
