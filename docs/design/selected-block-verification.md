# Selectable blockage and cart setup verification

Source simulator: `20dbd49800bf4a26`. Shared engine: `943817c30456b1a7`.

The raw JSON records actual Python decision-engine runs, not illustrative benchmark values. The full-size seeded UI mixed load (36 parcels, seed 42) ran two delivery/retrieval waves on every layout with 1, 2 and 3 carts, A1/A4/A7/A10 blocked, machine crossing and Christmas enabled. All 15 completed with no unfinished goods. This is completion evidence for those workloads, not an exhaustive proof of every dynamic traffic combination or zero physics-guard interventions. Raw guard counts remain in the JSON.

| Layout | Carts | Simulated seconds | Unfinished |
| --- | --- | --- | --- |
| compact | 1 | 2372 | 0 |
| compact | 2 | 1991 | 0 |
| compact | 3 | 1812 | 0 |
| reference | 1 | 2423 | 0 |
| reference | 2 | 1744 | 0 |
| reference | 3 | 1709 | 0 |
| wide-aisles | 1 | 2697 | 0 |
| wide-aisles | 2 | 2351 | 0 |
| wide-aisles | 3 | 1563 | 0 |
| cross-aisle | 1 | 2176 | 0 |
| cross-aisle | 2 | 2030 | 0 |
| cross-aisle | 3 | 1654 | 0 |
| shared-crossing | 1 | 2246 | 0 |
| shared-crossing | 2 | 2085 | 0 |
| shared-crossing | 3 | 1865 | 0 |

Geometry regressions enumerate all 210 four-site combinations per layout (1,050 total) and verify that shelf access, docks and dispatch remain graph-reachable. Closing a visible corridor also closes its nearby parallel routing lanes. Actual smaller two-wave tests cover two distinct four-site selections, all layouts, optional machine/seasonal conditions, and reduced cart counts.

A regression covers a cross-aisle combination whose tiny machine circuit previously occupied a bottleneck indefinitely. The machine now starts held outside every road segment and sampled cart-turn footprint when a usable circuit is unavailable. It stays there until a fresh setup. Other tested four-block layout profiles retain a moving machine track.

Browser review verified two-cart rendering, selecting four blocks, disabling the fifth, 30x playback, active-run setup locking, Stop unlocking setup, and removal of the scene SVG title tooltip while preserving an accessible name. Cart handling tests verify Package Picked and continued standing between transfers. API tests verify all 30 intermediate frames, rejection above 30, cart-count bounds, and consistent fleet size across benchmark/calibration seeds.

Reproduce the full-size cases with `npx vite-node scripts/selected-block-workloads.ts tmp/selected-block-workloads.json`, then run `python scripts/checkpoint_traffic_matrix.py tmp/selected-block-workloads.json docs/design/selected-block-verification.json` with `PYTHONPATH=backend/python`.

High-speed playback sends only scene fields in its intermediate frames. Claims, audit history and learned weights remain once on the final response. The scheduler starts the next request as soon as the previous interval/response permits, avoiding an extra lost interval after slow responses.

Hosted preview: https://omashu-lfr8xaf8e-kaveeshaginodh1-6321s-projects.vercel.app . API image: deployment-01M9KXJ17FWKM02SWFE0Y84KTD. Source parity, four selected corridors, two/one-cart setup, 30 ordered scene-only frames, active configuration rejection, persisted reopen and fifth-block rejection passed via the Vercel API proxy. Raw hosted checks are in selected-block-hosted-smoke.json. The timing samples include network round trips and are not a guarantee of playback throughput.

Final verification on the optimized source: npm test passed all 138 frontend tests; npm run build passed; python -m pytest backend/tests -q --disable-warnings passed 170 tests with 2 optional Postgres skips in 181.86 seconds. No new dependencies or database migrations. The prior baseline work is merged via PR25; these follow-ups are verified on task/T23-selectable-aisle-blocks and the linked preview, and approved for a PR into develop.
