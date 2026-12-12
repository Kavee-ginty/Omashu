# Run history and isolated benchmark verification

The synthetic simulation and benchmark worker use engine `943817c30456b1a7` and simulator `1481f41a4a1da569`. Simulation Fly machine: `2870305b9e61d8`; benchmark Fly machine: `82d614a77963e8`, in a separate synthetic-only app. The main API sets benchmark execution disabled. No live warehouse stock, worker records or operational schema changed.

## Automated checks

- 147 frontend tests and production build passed. Native IndexedDB behavior is exercised with development-only fake-indexeddb, including independent records, duplicate IDs, atomic report persistence, small metadata separate from full reports, cross-tab leases, concurrent writes and export token removal.
- Backend suite:179 passed,2 optional Postgres skips in182.75 seconds. Opening stock and learning weights are validated against shelf fit/capacity; experiments copy the opening state. Pick-only trials use that stock. Job submission is idempotent. Historical result retrieval still checks capabilities while allowing older simulator versions. Disabling benchmarks on the simulation host leaves playback available. Calibration has CPU and wall budget checks.
- Completion requires a started run with a later tick, final outbound completion and drained animation frames. A regression verifies a completed previous warehouse cannot finish a newly created pick run.

## Hosted browser checks

The stable preview alias is https://omashu-lab-history-kaveesha.vercel.app . Repointing this alias to the final deployment preserved the browser's earlier completed reports. A stable origin is required; separate preview domains have separate IndexedDB stores.

A wide-aisles, one-cart, bulky24-parcel run (seed42, no added situations) completed with observed duration807 simulated seconds,468 metres travel,24 stored and4 picked/loaded. Its real ten-seed, two-wave comparison returned baseline mean1762 seconds and coupled mean1809 seconds, with no unfinished goods/timeouts. The result does not claim improvement: this profile favours the baseline. The completed report remained visible after refresh and the frontend update.

A subsequent pick-only run completed after346 simulated seconds with232 metres travel and4 picked/loaded. Its real ten-seed, one-wave benchmark means were343 seconds for both policies, with no unfinished goods/timeouts. Experimental trials reset actors to dock-start poses while retaining captured opening stock/learning; observed timing is displayed separately. The completion dialog waited for actual new-run progress and linked to this report. Comparing the two completed runs displayed the different experiment scopes, settings, observed measurements and benchmark means; a third comparison selection was disabled.

A separate local-origin browser flow verified that double-Start created one record, Stop recorded a stopped outcome without a success dialog, a second run retained the earlier job, and different layouts/cart counts compared correctly. Developer console checks showed no errors.

## Concurrent-load smoke

Raw network observations are in lab-run-history-hosted-smoke.json. The simulation API rejected benchmark execution with409, while the dedicated worker accepted and deduplicated the same request key. Four30-tick playback requests succeeded with30 intermediate frames each while benchmark progress advanced19%,34%,50%,72%. Round trips were1.273,1.459,1.634,1.294 seconds. These include network time and demonstrate concurrent availability, not a universal frame-rate or latency guarantee. No benchmark computation runs in the browser rendering loop or simulation API worker.

## Retention and recovery

Completed reports are local to this browser/origin. Clearing site data removes them. Temporary worker results can be fetched for seven days; worker replacement can interrupt unfinished or not-yet-downloaded reports. Pending jobs show real progress, interruption/failure and retry. New simulation runs never cancel earlier jobs. Quota/storage failures are explicit. Exports omit worker credentials and leases. The worker has a180-second thread-CPU budget and900-second wall ceiling, including calibration; shared CPU throttling does not consume the CPU budget as if useful computation had occurred.
