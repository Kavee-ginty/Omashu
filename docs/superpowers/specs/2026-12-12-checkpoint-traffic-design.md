# Checkpoint-based traffic coordination

Status: proposed design, planning only. No application implementation is authorised by this document. It implements the user's agreement to use worker checkpoints and travel estimates instead of requiring GPS.

## Problem and evidence

`lab_motion.claimed_cells()` currently unions every footprint along another cart's remaining trip. That includes its return leg. `lab_simulation.plan_route()` removes intersecting edges before calling the shared static pathfinder, and departure requires a conflict-free whole trip. There is no reservation time interval and no comparison of waiting against detouring.

A read-only reproduction used A -> B -> C -> B -> A. With the cart already at C, its actual body did not intersect A-B, but A-B was still claimed by the future return. Removing that return removed the claim. Permanent phantom bodies at other carts' home bays add another restriction. The amber route currently visualises a future plan, rather than physical occupancy.

Production has an additional input gap. `FloorWorkerView.tsx` treats Started as arrived for batch tasks. `liveWarehouse.ts` confirms the shelf directly, and `warehouse.confirm_task_stop()` updates current_node_id while confirming stock. There is no separate persisted batch rack-arrival event. The existing task-level `arrive` action has different completion semantics and cannot simply be reused for this purpose.

## Required outcome

1. Cart 1 can reuse a shared section after Cart 2 has confirmed clearing it, while Cart 2 is still unloading or travelling elsewhere. Cart 2's later return is a separate future use.
2. A cart can plan to wait briefly for a direct road instead of immediately taking a longer detour. Choose the earliest feasible completion for the next leg, including waiting, turning and travel; preserve current batch stop ordering initially so the fix does not also change placement or order optimisation.
3. The coordinator consumes checkpoint events, explicit delays/blocks and estimates. It does not require GPS or receive hidden simulator coordinates.
4. Retain size/capacity checks, closures, machine clearance, body/turn clearance, stock confirmation rules and human reroute approval. No collision fix may be achieved by restoring a warehouse-wide single-cart gate.

## Knowledge and clearance rules

Maintain three distinct facts: last confirmed checkpoint, predicted progress, and unresolved occupancy. Never convert elapsed time into a new confirmed location. The coordinator operates on task/cart IDs, not worker performance profiles.

| Event | Authoritative effect | Traffic effect |
| --- | --- | --- |
| Start trip / start next leg | Confirms departure intent at the last known checkpoint | Forecast the next leg; do not assume the departure bay is already empty |
| Clear marked section | Worker confirms the entire cart is beyond a defined exit marker | Release that critical section and departure resources actually cleared |
| Arrived at rack | Confirms the rack access checkpoint, without changing stock | Release the confirmed completed approach, except resources intersecting the cart/service footprint; occupy the rack service area |
| Mark put away / Mark picked | Existing explicit stock confirmation | Finish service, then forecast the next leg or return; do not instantly teleport out of the service area |
| Wait / blocked / resume | Updates movement intent and uncertainty | Revoke superseded future forecasts, retain unresolved current occupancy and replan affected tasks |
| Returned to dock | Confirms the full cart is at its destination bay | Release the completed return; occupy the actual bay |

Checkpoint definitions include a known node, the physical resources it proves clear, and the footprint/resources still occupied. Confirmed arrival at a rack is not permission to release an access aisle that the cart still protrudes into. An unexpected location or route deviation requires reconciliation, not fabricated passage along the planned route.

A start timestamp plus travel time can predict that a section is probably free. A critical single-lane section with uncertain occupancy remains unresolved until a valid exit/arrival confirmation or explicit clearance confirmation. Waiting until the next rack confirmation is unavoidable on a long unobserved leg unless a useful exit checkpoint is added. This limitation must be demonstrated honestly.

An expected future slot is not an entry grant. A plan may schedule entry after another cart's predicted exit, but the immediate grant must still check required evidence at execution time. After stock confirmation, forecast the next leg from departure intent without adding a mandatory Start button at every shelf; retain unresolved service/approach occupancy until the next relevant clearance proof.

## Coordination design

- Keep immutable layout closures and physical eligibility separate from transient traffic. Planned future use must not delete a road from the spatial graph for the whole trip.
- Represent reservations as resource intervals: resource ID, task/cart ID, route version, direction, entry/exit estimates, uncertainty bounds and evidence state. Separate confirmed occupancy from provisional scheduling; expiration of a forecast does not clear unknown physical occupancy.
- Resources include physical single-lane corridors, crossings, turn envelopes, rack service areas and docking bays. Map fine graph segments to physical resources; every 40-pixel graph node is not a manual checkpoint.
- Use earliest-arrival search over node/time-window states, permitting waiting only at validated refuges. Reserve the next checkpoint leg and necessary exit/turn resources. Keep later service/return timings as revisable forecasts, not hard exclusive possession of the entire remaining trip.
- Enforce opposing-direction exclusion, same-direction following clearance and intersection/turn exclusion. Do not enter a narrow section without a safe exit/holding location. Break equal-priority ties by waiting age then task ID, and replan/yield at refuges if a wait-for cycle would form.
- If the mapped geometry provides no valid holding/refuge point, return clearance_required or no feasible route. Do not invent a safe waiting position in the middle of an occupied junction.
- Commit reservations atomically against a coordinator revision. Invalid or stale proposals must not double-book a resource. Invalidate dependent route caches on events, closures, schedule revisions and the next relevant time-window boundary.
- Empty bays are not imaginary carts. Reserve a bay when occupied or for a near-term docking interval. Explicitly designate non-transit bays where appropriate; preserve their actual clearance restrictions.
- Attach a DecisionTrace to each grant, wait, reroute and unknown-clearance decision, including the resource, evidence timestamp and reason. Predicted waiting and permanently closed roads must have different reasons.

## Estimates and uncertainty

Use mapped distance and existing nominal motion/service assumptions as labelled synthetic cold-start inputs. Estimate earliest/expected/latest travel and service times; these bounds are model assumptions, not a guarantee that a delayed worker moved. Initial fallback is the current 1 m/s nominal travel plus explicit turn/service time, with a provisional late allowance of max(2 seconds, 50% of predicted leg duration). Keep those values versioned in configuration, not exposed as extra evaluator controls.

Use accepted departure/arrival timestamps to learn aggregate leg durations by route/zone, task/load class and direction. Keep service and explicit waiting separate. Until enough observations exist, retain the fallback; initial minimum is 20 valid comparable legs, then use the last 200 aggregate samples and an empirical late quantile. Record sample counts and use no individual worker ranking. Leg-level observations must not be presented as measured per-segment travel times.

At the predicted latest arrival without a new checkpoint, mark the leg overdue/uncertain, request an update when needed and reschedule others. Do not erase its unresolved occupied section. Client occurrence time may help estimate history; server receipt time and event sequence govern availability. Delayed events cannot retrospectively authorise entry already taken.

## Simulation and benchmark honesty

Separate physical simulation state from the coordinator's belief state. An Observation adapter emits only Start, marked-section clearance, rack arrival, service completion, wait/resume and dock arrival. Default events are automatic in the Lab, as the existing worker bubbles are; evaluators are not asked to click every simulated worker.

Only the animation/physics verifier sees exact x/y, edgeProgress and routeIndex. Exact positions must not release planner reservations, choose routes, update learned travel times or be passed to a helper that quietly does so. A fixed machine timetable is an explicitly declared input; unexpected simulated machine holds become delayed machine events, not invisible perfect telemetry.

The physics guard can stop an unsafe move to prevent sprites overlapping, but must record that as an intervention/unsafe-entry attempt. Do not count an oracle-protected run as a planner safety success. Human line-of-sight clearance, if simulated, must be an explicit declared observation with a defined marker, not an unlimited hidden sensor.

All benchmark policies receive the same workload and observation rules, with reproducible checkpoint delays/loss cases. Precompute any random delay inputs through createRng(seed) in the workload builder and export them; use no Math.random/Python random. Policies with different routes naturally visit different checkpoints; pair delay draws by task/checkpoint occurrence rather than requiring physically identical event streams. Baselines obey the same safety coordinator; coupled routing may compare timed alternatives while the baseline keeps its declared spatial route and waits safely.

Initial duration-model priors/calibration inputs are identical across paired policies; subsequent observations are isolated by run. Do not carry estimates or storage weights between evaluation seeds/policies or learn from future held-out results. Keep traffic-duration learning separate from Mycelium storage weights; a frozen-storage-weight comparison does not silently freeze or alter the shared safety model.

Export observed event logs, coordinator/model versions, timing assumptions, predicted/actual waits, confirmed releases, overdue intervals, detour distance, unfinished work, collisions, deadlocks and physics-guard interventions. Preserve real paired comparisons and source hashes. Historical benchmark evidence is not evidence for the new coordinator.

## Worker workflow and scope

Preserve one progressive primary button: Start trip -> I'm at Rack N -> Mark picked/put away -> next destination -> Complete at Goods in/out. Persist rack arrival immediately and independently of inventory confirmation. Add Clear of Aisle N only for an explicitly marked critical exit when its confirmation is required, not at every graph junction.

Both production and Lab adapters use one shared pure Python coordinator. Delivery milestone A replaces the Lab's reservations and verifies checkpoint-only knowledge. Milestone B connects real worker events/persistence and uses shadow evaluation before enabling operational coordination. This prevents shipping a Lab-only routing algorithm that the real system cannot use, without silently changing live operations during a simulation fix.

Retain the full-screen Lab, Compact default with 14 racks, roads, minimal controls, automated dispatch and manual exception reroute approval. Show planned routes subtly, imminent reserved sections in amber, closures in red with barriers and delayed/unknown clearance through short existing worker bubbles. Do not restore the removed technical settings panel.

## Core contract decisions

- `ProgressEvent.kind`: start_leg, section_clear, arrive_rack, service_complete, wait, resume, blocked, arrive_dock, machine_hold or machine_resume. Events carry event_id, task_id, cart_id, route_version, sequence, kind, optional checkpoint_id/resource_id/stop_id, optional client occurred_at_s, server received_at_s and optional reason. Simulated IDs/sequences are deterministic; production event IDs are idempotency identifiers. Missing timestamps are not fabricated.
- `DurationEstimate`: earliest_s, expected_s, latest_s, sample_count, source (synthetic_fallback or aggregate_observations), model_version. These are durations, not absolute timestamps.
- `ResourceWindow`: resource_id, task_id, cart_id, route_version, direction, planned_entry_s, planned_exit_s, latest_exit_s, evidence (confirmed_occupied, provisional or unknown), and last_event_id. Passed intervals are audit history, not active blocks. A `Grant` additionally carries coordinator_revision, valid_from_s, valid_until_s and satisfied clearance evidence.
- `TrafficBelief`: per-task last confirmed checkpoint, event sequence, route version, last receipt time, movement intent, service state, unresolved resources and predicted leg timing. No dynamic physical x/y field. Static map node coordinates remain legitimate layout input.
- `TrafficSnapshot`: resource graph, beliefs, current/provisional resource windows, declared machine timetable/events, duration models, active closures, coordinator_revision and observation policy version.
- `PlanRequest`: task/cart ID, route version, confirmed origin checkpoint, pending stop IDs/bin IDs, return checkpoint, intended departure time and selected policy. `TimedPlan`: ordered next-checkpoint legs, per-leg paths/windows, safe wait locations, expected arrival/wait/travel totals, provisional return forecasts, required future clearance proofs, base revision and DecisionTrace. No future forecast is an unconditional Grant.
- `TrafficDecision`: grant, wait, reroute_proposal or clearance_required, with resource ID, optional Grant/proposed TimedPlan, optional next recheck time and DecisionTrace. Event application increments the belief/schedule revision; stale versions cannot authorise physical entry.
- route_version is a per-task monotonic path/stop-order version, distinct from the warehouse layout revision and coordinator schedule revision. Re-estimating times alone does not pretend the worker accepted a different route. Actual reroutes update route_version only through the required approval flow.
- Add pure `traffic_resources.build_resources(layout, vehicle_class) -> ResourceGraph` for corridor, intersection, turn, dock and service resources, static geometry and valid refuge definitions. Shared coordinator modules must not import lab_motion or lab_simulation to obtain those primitives.

Operational progress persistence uses a new versioned migration for event/progress data; grants use a subsequent migration. Do not edit an already applied migration when adding the second piece. Ordinary task status stays started during batch rack arrival; the new progress/service stage drives the button. Inventory changes remain exclusively in existing explicit shelf confirmation transactions.

No GPS, background location, new tracking hardware, external dataset, worker ranking, physical collision-control certification, live data migration/deployment or src/types changes are part of planning. Real deployment remains advisory human-in-the-loop routing unless reliable clearance evidence and an operating procedure support stronger guarantees.

## Acceptance examples

- A -> B -> rack -> B -> A: after rack arrival confirms A-B clear, another cart uses A-B before the first completes service/returns. The return receives a later interval.
- Direct road: 12 seconds travel plus 4 seconds wait beats an available 30-second detour; 12 plus 25 does not. A later return uses the same section at a non-conflicting time.
- Starting and advancing the clock alone changes predicted availability, not confirmed location or critical clearance. A valid exit confirmation releases the section while the first trip is still active.
- Two carts follow safely in the same direction; opposite-direction carts in a narrow corridor cannot overlap. A three-cart wait cycle resolves at valid refuges without a global gate or starvation.
- Rack service blocks only its actual working envelope. Another cart's empty home bay is not a permanent phantom vehicle.
- Duplicate, reordered, late, offline and stale-route events cannot move stock twice, move confirmed progress backwards or double-book a section. Uncertain occupancy survives restart.
- Two different hidden physical positions with identical observations/clock/layout produce identical coordinator decisions. A guard intervention is recorded and fails the planner-safety fixture.
- All five layouts, four loads and eight combined situations complete under normal supported observation delivery. Deliberately missing/stale confirmations or impossible geometry may produce explicit bounded unfinished outcomes; those are not completion successes. The screenshot's two waiting/detouring patterns have explicit regression fixtures, not just a test that two carts moved once.
