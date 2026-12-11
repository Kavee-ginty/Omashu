# Checkpoint Traffic Coordination Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Implement natively in the existing worktree; do not spawn agents unless the user explicitly chooses delegation.

**Goal:** Replace timeless whole-trip road claims with checkpoint-informed, time-aware coordination that reuses cleared roads safely and compares short waits with detours.

**Architecture:** A shared pure Python coordinator receives validated progress events and uncertain travel estimates. Lab and production adapters supply the same inputs; the Lab's exact physical state remains private to animation and safety verification. Milestone A ships the Lab correction; milestone B adds real worker arrival/clearance events, persistence and staged operational integration using that same coordinator.

**Tech Stack:** Existing Python/FastAPI, SQLite Lab store, Postgres operational adapter, React/TypeScript/SVG, pytest and Vitest. No new runtime packages.

**Spec:** `docs/superpowers/specs/2026-12-12-checkpoint-traffic-design.md` (read first), plus PRD/TRD/UI_GUIDE and the T21/T22 ownership entries in TASKS.

## Global Constraints

- Planning only until implementation is separately requested. This document does not authorise deployment or a live database migration.
- Never commit or push to main/develop. Preserve the dirty T21 worktree; do not discard or mix unrelated changes. T22 branches from develop after its T21 dependency is available.
- src/types is locked; use coordinator-local Python models and API-local TypeScript DTOs. Any unavoidable shared-type change requires its own coordinated PR.
- Hard feasibility, closures, body/turn clearance and machine clearance precede movement; attach DecisionTrace to grant/wait/reroute decisions.
- Do not infer confirmed clearance from elapsed time. Preserve human approval for exception reroutes and explicit stock confirmations.
- No GPS or individual worker tracking/ranking. Synthetic inputs/assumptions and actual benchmark outcomes remain declared in results/report documentation.
- Keep Compact/14 racks, the supplied visual direction, current minimal controls, icon accessibility and smooth interpolation. No new technical sidebar.
- Use createRng(seed) for new random benchmark inputs. No Math.random, Python random or fabricated results.

## Review Focus

1. Late/missing progress must make occupancy uncertain, not silently clear a corridor (Task 1).
2. Same-section reuse at different times, opposing traffic and three-cart deadlocks need explicit tests, not a single parallel-motion assertion (Task 2).
3. Hidden simulator positions must not affect planner decisions or hide unsafe grants (Task 3).
4. Rack arrival must persist without moving inventory, including reload/retry and grouped shelf stops (Task 4).
5. Concurrent commands, stale route versions and restarts must preserve reservations and confirmations (Task 5).

## Files and delivery boundaries

| Owner | Files | Responsibility |
| --- | --- | --- |
| T21, milestone A | New `backend/python/omashu/traffic_models.py`, `traffic_progress.py`, `traffic_resources.py`, `traffic_routing.py`, `traffic_coordinator.py` | Shared event/belief contracts, static resource geometry, estimates, temporal routing and atomic proposal logic; no simulator or DB imports |
| T21, milestone A | New `backend/python/omashu/lab_observations.py`; existing `lab_simulation.py`, `lab_motion.py`, `lab_api.py` | Observation adapter, physical/coordinator separation, isolated state and benchmark integration |
| T21, milestone A | Existing `src/api/evaluatorLab.ts`, `src/data/evaluatorWorkloads.ts`, `src/components/evaluator/WarehouseScene.tsx`, `LabBenchmarks.tsx`, `useMotion.ts` | API-local DTOs, seeded delay inputs, correct visual state and real exported results |
| T21, milestone A | New `backend/tests/test_traffic_progress.py`, `test_traffic_routing.py`, `test_lab_observations.py`; existing `test_lab.py`, `tests/evaluatorMotion.test.ts` | Focused regressions and complete integration verification |
| T22, milestone B | New `backend/python/omashu/traffic_repository.py`, `backend/migrations/004_task_checkpoint_progress.sql`, `005_traffic_reservations.sql`; existing `models.py`, `main.py`, `warehouse.py` | Durable operational events/reservations and transaction adapters |
| T22, milestone B | New `src/api/trafficProgress.ts`; existing `src/api/liveWarehouse.ts`, `src/components/FloorWorkerView.tsx`; new `tests/workerProgress.test.ts`, `backend/tests/test_traffic_repository.py`; existing `test_worker_trips.py`, `test_batch_execution.py` | Real checkpoint UI/API and regression fixtures |

The new modules are one traffic feature split by responsibility, not separate implementations. Do not refactor unrelated daily operations or replace engine.rank/slot_checks/learning. Reuse static geometry/stop ordering from the existing engine where appropriate; do not build a second placement engine.

### Task 1: Define checkpoint knowledge and uncertain progress

**Files:** `traffic_models.py`, `traffic_progress.py`, `test_traffic_progress.py`.

**Interfaces:** Define serialisable `ProgressEvent(event_id, task_id, cart_id, route_version, sequence, kind, checkpoint_id, occurred_at_s, received_at_s)`; `TrafficBelief`, `DurationEstimate`, `ResourceWindow`, `TrafficSnapshot`, `PlanRequest`, `TimedPlan`, `Grant` and `TrafficDecision` in traffic_models. `apply_progress(belief, event, layout, now_s) -> TrafficBelief`; `estimate_leg(path, aggregate_samples, config) -> DurationEstimate`. All clocks are injected; the pure core reads no wall clock.

- [ ] Write `test_elapsed_time_is_not_confirmation`, `test_rack_arrival_releases_prefix_but_retains_service_footprint`, `test_departure_does_not_instantly_clear_bay`, and `test_late_duplicate_or_old_route_event_cannot_advance_progress`. Assert authoritative and predicted state separately; arrival changes no inventory.
- [ ] Run `python -m pytest backend/tests/test_traffic_progress.py -q`; confirm the new contracts/behaviour fail before implementation.
- [ ] Implement ordered/idempotent progress transitions and checkpoint-resource proofs. Store critical unresolved occupancy separately from forecast intervals; reject skipped unknown checkpoints/deviations for reconciliation.
- [ ] Implement the spec's labelled nominal fallback, explicit wait/service separation and aggregate estimator. Test 19 versus 20 valid samples, the 200-sample bound and outlier/late-event handling without worker IDs in model keys.
- [ ] Run the focused tests to PASS; review event serialisation and replay. Commit only the owned task files after required npm test/build gates pass; do not sweep the existing dirty tree into the commit.

### Task 2: Plan road use in time, including waiting

**Files:** `traffic_resources.py`, `traffic_routing.py`, `traffic_coordinator.py`, `test_traffic_routing.py`.

**Interfaces:** `build_resources(layout, vehicle_class) -> ResourceGraph`; `plan_timed_trip(request: PlanRequest, snapshot: TrafficSnapshot) -> TimedPlan`; `propose_entry(snapshot, task_id, resource_id, now_s) -> TrafficDecision`; `commit_plan(snapshot, plan, expected_revision) -> TrafficSnapshot`. Model fields/enums are defined in the spec's Core contract decisions. A TimedPlan carries forecast intervals and required proofs; Grant means an imminent authorised resource interval, not ownership of all future route cells.

- [ ] Write `test_departed_section_reused_before_first_cart_returns`, `test_future_return_does_not_block_present_use`, `test_wait_four_seconds_beats_thirty_second_detour`, `test_twenty_five_second_wait_loses_to_detour` and `test_forecast_does_not_authorise_entry_without_required_clearance`. For route-choice fixtures inject exact duration estimates: direct travel 12 seconds, ready-after-clearance at 4/25 seconds, detour 30 seconds, zero extra turns/service. Expected forecast totals are 16 versus 30 and 37 versus 30; entry still requires the clearance event when its time arrives.
- [ ] Run `python -m pytest backend/tests/test_traffic_routing.py -q`; confirm FAIL before implementation.
- [ ] Derive corridor/crossing/service/bay resources from the marked graph and body envelopes. Keep permanent closures out of the graph; preserve temporary traffic as time/evidence constraints. Retain existing batch stop order for this change.
- [ ] Implement earliest-arrival search with explicit wait transitions at valid refuges, uncertainty-aware resource windows and just-in-time next-leg grants. Release completed observed sections; do not hard-reserve the future return at departure.
- [ ] Add passing tests for safe following, opposing one-lane exclusion, no waiting in an intersection, no valid refuge returning clearance_required, occupied versus empty bays, machine hold/release, a three-cart wait cycle, fairness and closure changes. Check stale proposal revisions are rejected without side effects.
- [ ] Run Task 1 and Task 2 tests to PASS. Commit the task's files after required gates; do not change stock/placement scoring or shrink body bounds to obtain concurrency.

### Task 3: Integrate checkpoint-only knowledge into Lab motion

**Files:** `lab_observations.py`, `lab_simulation.py`, `lab_motion.py`, `lab_api.py`, `src/data/evaluatorWorkloads.ts`, `test_lab_observations.py`, `test_lab.py`.

**Interfaces:** `observe_worker_events(world, previous_world, observation_config, now_s) -> list[ProgressEvent]` lives in the adapter, not the coordinator. `coordinator_input(events, layout, beliefs, timetable, now_s) -> TrafficSnapshot` exposes no x/y, edgeProgress or hidden routeIndex. Physics consumes `Grant` and returns separately reported interventions.

- [ ] Write `test_same_observations_different_hidden_positions_same_decisions`, `test_ground_truth_guard_intervention_is_reported`, `test_return_section_reused_while_first_cart_services_rack`, and `test_delayed_checkpoint_does_not_silently_release_critical_section`. Include the screenshot's waiting and long-detour arrangements as fixed fixtures.
- [ ] Run `python -m pytest backend/tests/test_lab_observations.py -q`; confirm FAIL before changing the adapter.
- [ ] Split world state from belief/schedule state. Generate automatic simulated checkpoint events at defined markers and service stages; apply explicit seeded observation latency/loss fixtures. Feed fixed machine schedule and declared machine events through the adapter.
- [ ] Replace `claimed_cells()` whole-trip exclusion, phantom home bodies and all-trip departure checks with the shared timed plan/entry grants. Invalidate old session versions. Keep per-frame interpolation, finite queues, synthetic stock confirmations and actual swept-body/turn guards.
- [ ] Export guard interventions as safety failures and render only actual motion. Never use a guard stop to secretly improve the coordinator's state; emit a declared wait/update event instead. Resume after confirmation/replanning, with no teleport or worker bypass.
- [ ] Run Task 1-3 tests and existing Lab isolation/idempotency/replay tests to PASS. Verify pause/Stop, cancellation and session restoration preserve belief state and pending reservations. Commit owned task files after required gates.

### Task 4: Persist real rack arrival separately from inventory

**Files:** T22 `models.py`, `main.py`, `warehouse.py`, `004_task_checkpoint_progress.sql`, `src/api/trafficProgress.ts`, `liveWarehouse.ts`, `FloorWorkerView.tsx`, `workerProgress.test.ts`, `test_worker_trips.py`, test DB fixtures in `test_batch_execution.py`.

**Interfaces:** Add authenticated idempotent `POST /api/tasks/{task_id}/progress` with checkpoint kind/node or stop ID, route version, event ID and monotonic sequence. Server validates ownership, route/checkpoint and permitted transition. Response carries API-local `TrafficProgressDto` with confirmed checkpoint, service stage, evidence time and pending clearance action. Do not reinterpret the existing task-level arrive action for batch rack arrival.

- [ ] Write tests showing Start trip -> I'm at Rack N updates confirmed progress/current node but leaves shelf status and stock unchanged; Mark picked/put away retains its existing exact-once inventory behaviour.
- [ ] Test reload after arrival, grouped shelf stops at the same rack, repeated arrival/confirmation requests, wrong task ownership, old route versions and delayed/offline events. Existing clients that only confirm stock must still work; their stock confirmation can also provide a late location proof.
- [ ] Run the focused worker/backend tests; verify the new progress endpoint/state tests fail before implementation.
- [ ] Add durable progress-event fields/storage and the adapter; add API-local DTOs without editing src/types. Update the progressive button flow and persist I'm at Rack N immediately. Offer Clear of Aisle N only at an identified critical exit when needed.
- [ ] Run `python -m pytest backend/tests/test_worker_trips.py backend/tests/test_batch_execution.py -q` and `npx vitest run tests/workerProgress.test.ts`. All must PASS without changing legacy inventory expectations. Commit on scoped T22 only after its dependency is available and required gates pass.

### Task 5: Connect durable operational coordination safely

**Files:** `traffic_repository.py`, `005_traffic_reservations.sql`, `warehouse.py`, `main.py`, `test_traffic_repository.py`. Extend progress persistence from Task 4 without changing its applied migration.

**Interfaces:** `load_snapshot(db, layout_revision) -> TrafficSnapshot`; `apply_event_and_replan(db, event, expected_revision) -> TrafficDecision`. Persist evidence, unresolved occupancy and revisioned grants atomically, using transaction/locking conventions already used for task actions. Configure `OMASHU_TRAFFIC_MODE=off|shadow|checkpoint`, default off for existing deployments.

- [ ] Write transaction tests for two simultaneous entry requests, retry after a lost response, database restart with an unconfirmed corridor, cancellation mid-corridor, late old-route events and a layout revision invalidating a pending proposal. Add `test_lab_and_operational_adapter_decisions_match`: identical normalised events/layout/model inputs must yield identical TimedPlans, grants and traces in both adapters.
- [ ] Run repository tests against an isolated TEST_DATABASE_URL and confirm the new behaviour initially fails. Optional/skipped Postgres tests are not a completed production-integration gate.
- [ ] Persist event ingestion and coordination as one transaction, preserving inventory confirmation transactions. Cancellation/expiry revokes future forecasts but cannot erase unresolved physical occupancy.
- [ ] In shadow mode compute/log proposals without changing current operational instructions. In checkpoint mode use the same coordinator as the Lab. Preserve supervisor approval for closure/exception reroutes and worker confirmation of actual actions.
- [ ] Pass the real Postgres transaction/restart tests and existing worker/receiving regression suite. Keep deployment off until shadow evidence and operating/checkpoint definitions have been reviewed. Commit owned files after required gates; this plan does not execute a live migration.

### Task 6: Show correct traffic meaning and prove the fix

**Files:** `src/api/evaluatorLab.ts`, `WarehouseScene.tsx`, `LabBenchmarks.tsx`, `useMotion.ts`, `tests/evaluatorMotion.test.ts`, `backend/tests/test_lab.py`, README, PRD, TRD, UI_GUIDE, TASKS and versioned design evidence.

**Interfaces:** API-local traffic overlay fields distinguish planned paths, imminent grant intervals, confirmed occupied resources and uncertain resources. Benchmark exports include event/model/schedule provenance and safety interventions from Task 3. No removed technical controls return to the simulation sidebar.

- [ ] Add failing visual/data tests: a future return is drawn as a plan rather than an occupied road; a confirmed-cleared section loses its occupied overlay before trip completion; unknown clearance stays distinct from a permanent closure. Preserve continuous world interpolation without advancing evidence/stock early.
- [ ] Render faint planned routes, amber imminent reservations, existing red closure/barrier treatment and brief concrete bubbles such as Waiting for Aisle A or Clearance update needed. Use no em/en dashes and preserve accessible icon controls.
- [ ] Run paired actual-engine benchmark policies with the same workload, physical rules, observation mechanism and exported seeded delay inputs. Record duration/wait/detour distributions, overdue evidence, unfinished units, conflicts/deadlocks and guard interventions. Make no claimed speedup until the measured comparison supports it.
- [ ] Run all 5 layouts x 4 loads x 8 combined conditions, plus delayed/missing-event fixtures. Require all supported normal-delivery cases to complete, with zero collisions and zero hidden interventions in success-labelled safety fixtures. Deliberately missing confirmations/impossible geometry must remain explicit unresolved/unfinished outcomes. Verify deterministic replay across fresh processes and identical initial priors with no estimator state leaking between policy/seed runs.
- [ ] Run `npm test` and `npm run build`, then `python -m pytest backend/tests -q`. Re-run timing-sensitive frontend tests sequentially only if necessary and record both outcomes; do not silently relax performance bounds. Re-measure the hosted benchmark budget for the changed algorithm and record actual limits.
- [ ] Browser-review the screenshot reproduction, same-road reuse before unloading/return finishes, wait-versus-detour, machine crossing, unknown clearance, manual reroute approval, collapsed settings, wheel zoom/pan, 390px/834px/desktop and real CSV/JSON export.
- [ ] Update report assumptions and task status, retaining historical evidence under its old source hashes. Final review must confirm no oracle location dependency, no old whole-trip lock, no stock mutation on arrival and no live deployment bundled with this fix. Commit only intended files after required gates.

## Completion and handoff

Milestone A is reviewable when the new Lab coordinator passes the screenshot, temporal reuse, wait/detour and observation-boundary tests with actual benchmark evidence. Milestone B is reviewable when real manual checkpoints persist and both adapters produce equivalent decisions for identical normalised inputs, including concurrency/restart tests on isolated Postgres.

Planning deliverables are this plan and its linked design. No application code, migrations, tests, commits, deployments or operational records were changed to produce them. Implementation remains a separate request.

## Implementation ledger (work in progress)

- Added pure checkpoint progress/estimate functions, temporal graph search and revisioned entry/proposal helpers. Six initial core tests passed after first verifying missing-module failures.
- Added authenticated idempotent rack-arrival endpoint and progressive worker arrival UI independently of stock confirmation. Existing route JSON persists proof under existing locked task transactions; a route fingerprint rejects old-route proofs. Ruling: reuse existing transactional JSON storage for this input foundation rather than applying new schema migrations while operational coordination is incomplete.
- Existing worker/batch regression suite passed (21 tests); the new actual API arrival/replay/no-inventory-change test also passed with 17 worker tests.
- Earlier short-leg experiments failed concurrency/completion and were rolled back. The follow-up now connects lab_observations.py: confirmed checkpoint legs replace remaining-trip claims, service retains only the rack apron, returns reacquire admission, and future returns are excluded from current outbound claims.
- Operational temporal adapter defaults off, permits shadow evaluation only, and explicitly rejects checkpoint activation until integration verification. No deployment or live migration performed.
- Ruling: deliver a conservative checkpoint-leg correction in the Lab before activating operational coordination. A complete durable fleet coordinator, marked production exits/refuges, same-direction following inside a leg, offline/loss policies and transaction/restart equivalence remain separate incomplete acceptance items. These are not implied by the Lab correction.

Follow-up rulings and evidence:

- A later occupied rack must not make the entire trip impossible. Defer inaccessible stops and visit a reachable checkpoint or retreat to the dock; replan after confirmation. This resolved the shared-crossing retrieval swap deadlock. Baselines retain their declared stop order over the currently reachable subplan and use its valid return point.
- Planning reads stopped cart poses from reported checkpoints and machine poses from explicit synthetic controller reports. Added a full planner hidden-pose invariance regression. Exact scene positions remain in collision/entry backstops; this is not a claim of complete production coordinator equivalence.
- Retain current-body and turn space when releasing the traversed prefix. Both own admission and peer claims use checkpoint_cells. Review identified that 58 pixels omitted rotated fork corners; the derived conservative bound is now 64 pixels, tested at intermediate rotations as well as cardinal headings.
- The machine track excludes static dock turning aprons. A full-size small-carton second-wave case exposed a machine trapping a cart in its bay; that regression now completes. This static operating-space restriction replaces phantom parked home vehicles.
- Earliest-arrival routing now supports restricted waiting with event-time labels and backward-propagated boundaries. Added a later-arrival/no-wait-node regression. Estimates remain provisional and cannot release claims by elapsed time.
- Export amber current-leg paths separately from faint future route plans. Source provenance includes observation/resource/routing/progress modules. Count physical guard interventions explicitly as physicsGuardStops; do not claim zero unsafe proposals merely from no rendered overlap.
- Latest completed full backend gate before the final turn-envelope change:120 passed,2 optional Postgres skips. Frontend125 passed and production build passed. Final geometry/matrix and full-suite verification are recorded below once completed. No live Postgres rollout, migration, commit or deployment has occurred.

Final follow-up verification: npm test125 passed; npm run build passed; final backend suite120 passed,2 optional Postgres skips. All160 actual UI preset combinations completed two delivery/retrieval waves with zero unfinished units. Focused geometry/observation/layout tests26 passed and progress/routing/worker/batch tests36 passed. Source-hashed evidence and limitations are in docs/design/checkpoint-traffic-verification.md and checkpoint-traffic-matrix.json. The sweep reported2033 physical guard stops; do not claim zero-intervention fleet coordination. Conservative Lab correction verified; the broader operational rollout and same-direction following acceptance items remain incomplete and disabled.
