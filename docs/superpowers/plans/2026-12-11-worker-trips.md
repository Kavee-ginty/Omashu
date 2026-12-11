# Worker trips implementation plan

> For agentic workers: execute inline with superpowers:executing-plans. Steps use checkbox syntax.

Goal: multi-zone bounded loaded trips with one explicit confirmation per stop.
Architecture: reuse staging carts and task stops; link all contributing carts through their existing task_id and persist route leg metadata in existing route JSON. Use local API/component interfaces rather than locked shared types.
Tech stack: existing React, TypeScript, FastAPI, Postgres, pytest, Vitest.
Spec: docs/superpowers/specs/2026-12-11-worker-trips-design.md

Global constraints: deterministic planning; explicit stock confirmations; no worker scoring; no new dependencies/schema/shared-type edits; latest deployed base; preserve shelf rules and audit history.
Review focus: oversize scans; incompatible units; cancel after partial confirmation; repeated graph nodes/same-rack shelves; stale pending-work previews.

- [x] Backend tests first: backend/tests/test_worker_trips.py covers compatible multi-zone cart packing, capacity separation, incompatible units, route legs, linked cart lifecycle and oversized scan refusal. Run failing tests before implementing.
- [x] Backend implementation: backend/python/omashu/trips.py packs released carts; warehouse.py dispatches/finishes/cancels all linked carts and bounds staged scan loads; engine.py emits explicit legs and return path. main.py exposes a read-only pending-work summary for workers. Keep warehouse transaction lock as the mutation boundary.
- [x] Frontend tests first: tests/workerRoute.test.ts verifies repeated-node legs; tests/workerFeed.test.ts verifies trip progress/checklist and one stop action. Run failing tests.
- [x] Frontend implementation: api/liveWarehouse.ts maps optional trip/route metadata and pending-work summaries, combines legacy arrival/completion on explicit confirmation; FloorWorkerView.tsx shows trip and waiting-work totals and removes separate arrival; InventoryView.tsx explains multi-zone release, load capacity and early partial releases. Shared types unchanged.
- [ ] Verify: npm test, npm run build, python -m pytest backend/tests -q. Browser receives multiple items, starts a multi-zone trip, confirms consecutive shelves and final return; pick flow ends at Goods out. Refresh/idempotency covered by regression and real API checks. Native desktop browser walkthrough passed; new mobile and console checks were unavailable through native access.
- [ ] Whole-branch review, fix substantive findings with tests, deploy API and production frontend, verify public bundle and live flows. Record evidence in docs/TASKS.md.

Ruling: user explicitly requested implementation/testing/deployment after accepting the design in conversation; proceed without repeating approval questions. Existing isolated worktree is reused on task/T19-multizone-trips.

