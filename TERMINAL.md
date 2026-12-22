# Operations terminal

`/terminal` is a read-only view of what Radar has observed, what its models infer from that, and how good those inferences are. It never writes, so watching it does not change the model.

## Data flow

| Part | File | Job |
|---|---|---|
| Acquisition | `nexus/data.js` | One request per source at a time, own cadence, back-off, age. Stops when the tab is hidden. |
| Server read | `lib-terminal.js`, through `api/network.js?resource=` | `pulse` (five one-row reads, 15 s), `live` (decision model, 60 s on shift, 5 min off), `history` (30-day aggregates, 5 min). |
| Mathematics | `lib-matrix.js`, `lib-forecast.js`, `lib-posterior.js`, `nexus/model.js` | Pure functions, covered by `tests/terminal.test.js`. |
| Rendering | `nexus/map.js`, `matrix-view.js`, `charts.js`, `panels.js` | MapLibre and canvas. A metric change updates feature-state; geometry is rebuilt only when the set of cells changes. |
| Interaction | `nexus/main.js` | Selection, filters, layout. |

The terminal uses `api/network.js` because the Vercel Hobby plan allows 12 functions and all 12 are taken. `/api/stats` is read once every 10 minutes for the dispatch model, review multipliers and skip comparison.

## Rules

- Blue is observed, orange is inferred, teal is external. Red/blue around grey is signed error.
- A cell with no GPS time has no value. It is unknown, not zero. A cell with 10 or more verified minutes and no offers is a real zero.
- A white outline means the cell passes the decision model's own gate: 30 verified minutes and 3 offers.
- The map evaluates `estimator()` from `lib-matrix.js`, the same function the decision uses. Do not add a second formula.
- A cell pulses only when the database returns a new row.
- "Training" is not used: no model here is trained. Ensemble weights follow a closed formula.

## Geography

The cells are hexagons on Web Mercator (`lib-network.js`), not H3. "360 m" is a projected radius; at latitude 34 it is about 300 m on the ground. Radar has three other geographies: named zones (`lib-dispatch.js`), a 0.5-mile radius (`lib-matrix.js`) and a 0.005° grid for destinations (`api/stats.js`). The decision model uses the radius, not the cells.

## What the audit found

- `radar_order` does not store `market_cell`, `zone` or `time_block` on offers. The terminal derives cells from GPS.
- An accepted order that is never finished counts as busy until now, so it hides all later verified time. The terminal warns about these; the model is unchanged.
- Opportunity-score weights, the repositioning gain and dispatch model v4 have no prospective validation.
- An add-on is judged on its own added payout and minutes. There is no joint stacked-route model.
- Not recorded: GPS accuracy, compute time of scheduled model runs, pickup arrival, and any run of the iPhone planner.

## Local check

`npm run terminal:fixture` serves the terminal on synthetic rows with a visible label. Scenarios: `full`, `sparse`, `empty`, `down`. The fixture is excluded from deployment.
