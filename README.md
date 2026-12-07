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

## Calendar data

T05 uses the [Nager.Date PublicHolidays API](https://date.nager.at/api/v3/PublicHolidays/2026/LK). The bundled Sri Lanka 2026 fallback lists national public holidays from [Gazette Extraordinary No. 2438/22](https://documents.gov.lk/api/content-file-proxy?file=%2Fextra-gazette-content%2F2438-22_E_1784567037.pdf). Season tags and demand multipliers are Omashu's simulation assumptions.

## Supervisor inventory and receiving (T08)

Run FastAPI with a test database and a supervisor account, then start the frontend with `npm run dev`. The default dev proxy targets FastAPI on port 3000. For a hosted frontend set `VITE_API_URL` to the FastAPI base URL before building, and allow the frontend origin on FastAPI.

1. Sign in as **Supervisor** and open **Inventory**.
2. Enter a barcode and select **Find SKU**, use **Scan with Camera**, or select **Scan Sample Barcode**. Camera scanning uses [ZXing Browser](https://github.com/zxing-js/browser) and requires camera permission on HTTPS or localhost. Manual entry also works with a keyboard-style barcode scanner.
3. If the barcode is unknown, enter the SKU ID, name, handling unit and size envelope and select **Create SKU**. The backend assigns demand tags.
4. Enter a quantity, select **Find putaway bins**, and open **Why these bins?** to inspect the recommendation. Select **Mark put away** after placing the stock. Check the ledger, then reload to verify persistence.
5. Review the Sri Lanka holiday demand banner or add a **high-demand event**. Request a fresh recommendation after changing demand.
6. Select **Run Spot Audit** to sample half of the occupied bins, rounded up. Enter each sampled SKU count and select **Review counts**. Use **Apply count** for individual discrepancies you have confirmed. Reload and repeat the audit if stock changed since sampling.

## Task Workflow (CPM + `develop`)

Pick any `READY` task in [docs/TASKS.md](docs/TASKS.md), branch `task/TXX-short-name` off `develop`, meet its Definition of Done (`npm test && npm run build`), and open a PR into `develop`.
