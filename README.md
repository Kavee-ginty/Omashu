# Omashu — Adaptive Storage & Intelligent Retrieval

**Team:** Knurdz Tenzr | **Competition:** NEXUS 2026 Ideathon (Round 2)

Omashu is a browser-based warehouse decision agent and simulation prototype combining a **mycelium-inspired Storage Adapter** and a **fish-schooling Retrieval Coordinator** with deterministic DMN-style feasibility/safety rules and human-in-the-loop confirmations.

## Quick Start

```bash
npm install
npm run dev      # Start local dev server
npm test         # Run Vitest unit & simulation tests
npm run build    # Type-check and build for production
```

## Developer Documentation

- [Product Requirements (PRD)](docs/PRD.md)
- [Technical Requirements & Decision Agent Architecture (TRD)](docs/TRD.md)
- [UI Guide & Component Contracts](docs/UI_GUIDE.md)
- [4-Developer Task Table & Branch Plan](docs/TASKS.md)

## Workstream Branches

- `feat/w1-layout-ui` — 2D layout editor & map visualization
- `feat/w2-inventory-confirmations` — Stock ledger, confirmations & 50% sample audit
- `feat/w3-routing-simulation` — Graph Dijkstra, segment reservations, local yielding & simulator
- `feat/w4-storage-evaluation` — Mycelium storage adapter, baselines & 10-seed benchmark runner
