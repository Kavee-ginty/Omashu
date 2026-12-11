# Multi-zone worker trips

The user approved implementing the proposed trip workflow on 2026-12-11, including multiple zones when capacity and handling rules permit. This records that approved scope.

Use the latest deployed branch (T18, containing develop a8a3332, T16 redesign and T17 shelves). Preserve shared types. Keep existing React/FastAPI/Postgres architecture; no new dependencies or schema migration.

A trip groups compatible released staging carts within the manifest cart capacity. Capacity is the existing positive handling-unit count, not invented weight data. Only carts whose SKUs share one handling unit may consolidate; incompatible or unknown loads remain separate. Existing shelf envelope, open/reachable location, allowed handling, stock and reservation checks remain mandatory. Each original cart keeps its history and links to the same trip. Release staged goods explicitly or when a compatible staged load reaches capacity; final delivery releases partial loads. Reject a single scan over capacity and roll an existing partial cart before a scan would overflow it.

Show current trip totals, completed/remaining stops, destinations across zones and the full loaded-item checklist. Up next lists assigned trips separately from staged work waiting for assignment. Start once, explicitly confirm each shelf operation once, then explicitly confirm final dock handoff/return. Remove separate arrival clicks. Never change stock without the corresponding confirmation. Preserve actual location between stops and render explicit route legs rather than first occurrences of repeated graph nodes. One trip returns once after all stops.

Alternatives: cosmetic relabeling alone leaves one-item trips; replacing the planner with an LLM adds no useful guarantee. Extend the existing deterministic nearest-neighbour/shortest-path planner and staging dispatcher.

Acceptance: multi-zone compatible partial carts become one bounded trip; incompatible/over-capacity carts stay separate; no double reservation/stock mutation; completion/cancellation closes or requeues every linked cart; stop confirmations advance to the next shelf without visiting the dock; queue counts match stops; browser putaway and pick flows pass; deploy API before frontend and verify public site.
