# Radar operating directive — 19 December 2026
- Preserve current mobile map-first visual identity and Accept / Skip / Finished workflow. No new manual pickup steps.
- Daily target $200; acceptance floor 30%, distinguish Uber official rate from observed rate. Count reconciled earnings, not disputed offers.
- At shift start use current meal period, open restaurant clusters from existing external providers and previous shift context. External evidence is a prior, not measured Uber demand.
- Weight personal history by comparable time, zone, exposure and sample size; sparse history must not dominate. Never claim driver saturation is measured.
- Evaluate at 30-minute intervals of observed availability; no repeated prompts, no relocation during delivery. Stay when on pace. Recommend movement only when expected benefit exceeds travel cost; use a 30-minute cooldown and record outcomes. At 60 minutes reconsider weak pockets using alternative clusters. Show one concise actionable message; no notification spam.
- Restore geographical cells, observed offers and completed destinations on the map. Label offer-origin separately from restaurant pickup; infer pickup arrival only with reliable GPS stream and geocoded merchant, label uncertainty. Never fabricate dropoffs or routes. Aggregate destination patterns by merchant and time; avoid exposing private residential addresses.
- Record recommendations and outcomes using existing CRUD endpoints, distinguish observed and inferred data. Handle stale or missing GPS explicitly; browser background limitations remain.
- Replace shift recap prose with earnings, elapsed time, completed count, hourly rate, daily progress and at most one evidence-backed next action. Fix modal layering and mobile spacing.
- Implement incrementally in existing web client and APIs, preserving stored records and Shortcut contracts. No new tests or test execution per owner instruction. Do not claim verified functionality without evidence.
