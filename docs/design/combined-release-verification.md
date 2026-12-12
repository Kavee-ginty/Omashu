# Combined evaluator release verification

Engine9fe29cea5b67286a, simulator65b6c7ec798bb047. The operational/simulation app and dedicated benchmark app run the identical container image registry.fly.io/omashu-kaveesha-benchmarks:deployment-01M9MBDCS40D0SBNF96ZRWXCTM. Main machine2870305b9e61d8 retains operational configuration; synthetic worker82d614a77963e8 has no operational credentials. No operational migration, live capacity change or src/types edit.

## Automated verification

Frontend155 tests passed and production build passed. Full backend206 passed,2 optional PostgreSQL tests skipped in384.93s. Combined regressions cover all three fleet sizes, four simultaneous aisle closures, zone-matched retrieval, stock-preserving next deliveries, eight-unit synthetic opening-state validation, paired state copying, worker isolation, idempotency and capability hashes. History tests cover atomic IndexedDB report persistence, duplicate starts, leases, retries and completion boundaries. Git diff whitespace check passed.

## Actual comparisons

Raw results: combined-seasonal-comparison.json (balanced36 cartons), combined-seasonal-72-comparison.json and combined-release-hosted-smoke.json (72 cartons). No result constants are used by the application.

The72-carton fixture changed54 placements. Christmas goods' mean scored dock round trip was42.625m with seasonal preparation and45.917m with normal demand. Actual rush duration was227s versus270s, both12 collected and zero unfinished. Preparation cost was1140s/1086m versus1062s/1029m. This is an actual tradeoff, not a universal improvement: the balanced36-carton fixture took328s versus323s for the rush. Both policies use identical disclosed8-unit shelves, opening stock, traffic, orders and safety rules.

## Browser and hosted verification

Native Edge review confirmed the approved flat table, local Clear/draft changes without a warehouse reset, and a one-carton Christmas storing/rush flow. No success popup appeared after storing alone. Final outbound loading produced Your run completed successfully. with a ready report link. See benchmarks opened the correct saved record and actual paired report. The completed record and report remained available after refresh and reopening the Lab.

Stable preview: https://omashu-lab-history-kaveesha.vercel.app . Deployment dpl_HnK3WjTfAfZd51goF71oKAciEvqp replaces the prior deployment on the same origin, preserving its IndexedDB namespace. Native hosted-page inspection later timed out; hosted API/proxy checks completed independently.

Through the deployed frontend proxies, both services reported the expected engine/simulator hashes. Simulation-host seasonal execution returned409; the worker accepted and deduplicated the request. Four30-tick simulation advances each returned30 frames while the separate job ran/completed. Measured request round trips were1.547,4.514,10.106,6.256s; these include shared-CPU and network variability and are not a frame-rate guarantee. Worker progress was5%,20%,100%,100%. The hosted paired report reproduced54 placement changes,227s/270s rush times and zero unfinished parcels. Benchmark computation runs neither in the browser animation loop nor on the simulation VM.

Reports remain local to the same browser/site origin; clearing site data removes them. Pending jobs can be interrupted by worker replacement and expose retry. Previously downloaded reports remain usable. The worker queue,180-second thread-CPU budget,900-second wall ceiling and seven-day temporary result lifetime remain in force.
