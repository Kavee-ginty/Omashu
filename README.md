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

## Demo sign-in

The sign-in screen fills in `demo-worker` and `demo-supervisor` for quick product review. On API startup, the backend ensures those two demo accounts exist, have the matching roles, and use the passwords shown in `src/components/RolePicker.tsx`. These are public testing accounts and must not be used for private or production data.

## Task Workflow (CPM + `develop`)

Pick any `READY` task in [docs/TASKS.md](docs/TASKS.md), branch `task/TXX-short-name` off `develop`, meet its Definition of Done (`npm test && npm run build`), and open a PR into `develop`.

## Local UI with the deployed API

To use the real demo backend from Vite without browser CORS errors, set these in `.env.local` and restart `npm run dev`:

```dotenv
VITE_API_URL=
OMASHU_PROXY_TARGET=https://omashu-kaveesha.fly.dev
```

The Vite proxy forwards `/api` and `/health` to that backend. With no override it uses local port 3000. Hosted builds still use `VITE_API_URL`.

## Sample delivery testing

`Scan Sample Barcode` cycles through catalog barcodes and balances sample quantities across eligible staging zones. Sample placement still checks fit, bin capacity, and open routes, and its decision trace identifies the sample distribution. Manual and camera scans keep the normal scoring policy.

`Finish delivery` queues remaining carts. Workers marked unavailable see `Assignments paused`; selecting `Ready for tasks` makes that worker available and dispatches eligible queued work. Supervisors can also manage this in `Team availability`.

Compatible staged goods from the same delivery can share a putaway trip across zones. The manifest cart capacity is a hard count of handling units; different handling units remain in separate loads. This is a synthetic count limit, not a weight, volume or ergonomic certification. Oversized scans must be split. Full compatible loads release automatically; `Release staged trip` releases an early partial load and includes compatible goods from other lanes within capacity.

Workers start once, confirm each shelf with `Mark put away` or `Mark picked`, then confirm the final dock return. `Up next` shows every assigned trip and its stops, plus shared released work waiting for an available worker. Partly confirmed putaway trips cannot be cancelled or completed while goods remain unresolved; supervisors restore an eligible destination and approve an updated route. No new dependencies or datasets were added.

## Shelf-level storage

Shelves are numbered bottom-up from Shelf 1. In Edit floor layout, Set up shelves (up to 3) is an explicit reconciliation: the original location ID and its stock become Shelf 1; new shelf IDs end in .S2 and .S3. It preserves stock totals and total rack capacity, allocating enough capacity to existing occupied shelves. Full legacy racks keep one shelf until capacity can be reassigned without moving stock. Review the draft before Save layout. Pending reservations can cause saving to be rejected until that work is resolved. Back up the layout and stock first.

New racks have three shelves; the editor can add shelves up to 12 and edit shelf fit, capacity, status, handling units and synthetic service effort. Existing shelf identities cannot be renamed or removed, to preserve transaction history. Restrict a shelf to retire it. Additional shelves share a rack footprint and floor access node. No sub-shelf position is tracked.

Live Python and browser simulation scoring include the same shelf service penalty. Default service values are synthetic configuration, not verified physical load or ergonomic limits. Equipment-dependent storage must be configured as restricted until an appropriate operational policy is supplied. No new packages or external datasets were added.
