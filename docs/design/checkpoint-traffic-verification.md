# Checkpoint traffic correction verification

Verified locally on 2026-12-12 in task/T21-evaluator-warehouse-lab. No commit, push, migration or deployment was performed.

The Lab releases traversed route prefixes on confirmed checkpoint reports. Its claim ends at the next rack checkpoint rather than including future rack stops and the return trip. Rack service protects the local body/turning apron; the next leg reacquires admission. Elapsed time only changes forecasts. Empty home bays are no longer phantom parked bodies. The planner can defer inaccessible later stops and leave via a reachable stop or dock retreat.

Own admission and peer claims use the same footprint calculation, including intermediate rotation bounds. Machine tracks exclude static dock turning aprons. Route selection uses checkpoint-reported stopped cart poses and explicit synthetic machine-controller observations. Exact positions remain in physical/entry safety backstops.

## Final verification

- `npm test`: 125 passed across 22 files.
- `npm run build`: passed.
- `python -m pytest backend/tests -q`: 120 passed, 2 skipped in 203.44 seconds while the preset sweep also ran. The skips require an optional isolated Postgres test database.
- Focused progress/routing/worker/batch suite: 36 passed.
- Focused Lab geometry, observation, concurrency and layout/scenario suite: 26 passed.
- Full actual UI preset sweep: 160/160 complete with zero unfinished units. Five layouts x four full-size loads x eight combined conditions, seed 42, two delivery/retrieval waves each. Four isolated test processes took 331.382 seconds total wall time. This is a local test sweep, not a hosted benchmark latency claim.
- `git diff --check`: passed.

Raw sweep inputs, per-run statistics and results: [checkpoint-traffic-matrix.json](checkpoint-traffic-matrix.json). Simulator source hash: `1fae2a6063fcbf5a`; placement engine hash: `943817c30456b1a7`. These identify the verified checkpoint correction before the subsequent cart-handling animation revision. The raw results remain historical evidence for that source, not a rerun of the later animation timing. Reproduction commands are in README; workload generation calls the same createRng-based builder as the UI.

The sweep harness automatically approves exception reroutes, as the existing benchmark harness does; interactive reroutes still require evaluator approval. Tests also cover confirmation-based release before rack service/trip completion, elapsed time not clearing a claim, hidden-pose invariant route selection, current/rotated body coverage, short wait versus detour, future return windows, restricted waiting nodes, route-version validation and arrival without stock mutation.

## Limits and remaining plan items

The sweep recorded 2,033 physical guard stops, at most 54 in a run. These interventions are exported as physicsGuardStops. Completion and zero unfinished units are not evidence of zero guard interventions or a complete physical fleet safety model. Claims remain conservative between checkpoint reports; same-direction following inside a claimed leg is not implemented.

Worker rack arrivals persist independently from stock confirmation using existing locked route JSON storage. Operational coordination remains off by default; shadow mode only computes proposals. Checkpoint activation explicitly fails pending production resource/refuge mapping, durable grants, transaction/restart verification, delayed/lost-event policy and adapter equivalence. Unmapped production section-clear proofs are rejected. No GPS or background worker tracking was added. This verifies the conservative Lab correction, not completion of every acceptance item in the broader operational coordinator plan.

## User-authorised test deployment

After the user requested deployment, published the working tree to the existing Fly API and a Vercel frontend preview on 2026-12-12. No Git commit, push, merge or new migration was performed. The frontend production alias was not promoted.

- Fly application: omashu-kaveesha, machine version9, image deployment-01M9KBBWY9EGFX30STABPVBEPV; health check passing.
- Vercel preview: https://omashu-irnbo0y4q-kaveeshaginodh1-6321s-projects.vercel.app, deployment dpl_7z65MqbdhcJ5HNW1mp1hWQWWHx4P, READY. The user received a temporary protected-preview share link separately.
- Frontend preview build overrides API base URLs to empty strings. Vercel rewrites proxy /api and /health to the existing Fly backend so preview requests use the same origin without changing backend CORS permissions.
- Verified frontend assets and proxied /health, then created a synthetic session and advanced it through the preview API: Compact layout,14 racks,12 parcels scanned,tick60,3 checkpoint beliefs, reservedPathNodeIds exported. Hosted simulator hash matches1fae2a6063fcbf5a.
- Operational checkpoint activation remains disabled. Test sessions use isolated synthetic storage; no operational stock was changed by smoke testing.

## Cart driver animation follow-up

The subsequent user correction moves the visible worker from the lorry to each cart. Conveyor loading, rack putaway/retrieval and returned-cargo unloading now expose cartHandling intervals. The approved embedded driver is hidden during the walk, and the same worker returns to the seat before travel. Dock handling adds four synthetic service seconds per transfer; rack handling uses its existing configured service duration. This changes service timing, not routing/scoring policy.

Verification:127 frontend tests passed; production build passed;121 backend tests passed with2 optional Postgres skips in166.85 seconds. Added actual run coverage for all four handling kinds, stationary carts during handling, boarding before departure, retained floor parcels and outbound completion. The earlier160-preset evidence belongs to the preceding hash and was preserved as historical data.

User test deployment updated: Fly image deployment-01M9KC376J16RD6HMSWQ77NM1M, health checks passing; Vercel preview deployment dpl_BohywG1C6EDXFMFrXMXsoKXXfEvk at https://omashu-dpjm486h5-kaveeshaginodh1-6321s-projects.vercel.app. Simulator version e83f585df8e50667. No new packages, generated asset library, migration, commit, push or production frontend promotion.

## Standing between transfers

The next correction keeps the driver on the floor between parcels and during departure waits. Only the first parcel causes a dismount; transfer loops finish beside the cart. After the next leg has clearance, a separate two-second boarding interval completes before movement. Dock unloading also leaves the driver standing for the next load.

Verification:128 frontend tests passed, build passed,122 backend tests passed with2 optional Postgres skips in242.84 seconds. The live preview smoke test observed continuing parcel loading without a new dismount, idle standing and departure boarding by tick60. Simulator hash f231c8a7de8296d4; Vercel deployment dpl_7GzFaaAiL1fvMpJhWdwateNo66y3 at https://omashu-qwogx1p6d-kaveeshaginodh1-6321s-projects.vercel.app; Fly image deployment-01M9KCTKDH3W5KE17GDHTQA4BY with passing health checks. No operational activation, migrations, source pushes or frontend production promotion.

## Storing and stored terminology

User-facing wording now uses storing for active tasks and stored for completed work across worker filters/trips/history, receiving notices/history, assignment alerts, confirmations and Lab bubbles/statistics. Existing saved messages are translated for display. Task enum values and database/API contracts remain compatible; stock and routing behavior are unchanged.

Verification:130 frontend tests and build passed;73 backend cases passed with2 optional Postgres skips,49 unrelated Lab cases deselected. Focused worker and actual Lab driver/message regression passed19 cases. Hosted preview assets contain Mark stored, Confirm all items stored and New storing batch assigned; the live synthetic run emitted Start storing and Mark stored by tick100 with simulator hash bc25e31497115bf6. Vercel preview dpl_4xwFi83pF2Xz1T2AkbYa3c4sGQ9p: https://omashu-1cbc3rdho-kaveeshaginodh1-6321s-projects.vercel.app. Fly image deployment-01M9KE2YPSHZK86YCNXF1MA46G has passing health checks. No migration, operational stock change, source push or production frontend promotion.
