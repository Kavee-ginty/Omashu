# Omashu — Adaptive Storage & Intelligent Retrieval

**Team:** Knurdz Tenzr | **Competition:** NEXUS 2026 Ideathon (Round 2)

For the final Round 2 submission files, see [Round 2 Submission](<Round 2 Submission/>). The [Prototype README](<Round 2 Submission/README.txt>) contains the hosted prototype link, public demo logins and evaluator walkthrough.

Omashu is a browser-based warehouse decision agent and simulation prototype combining a **mycelium-inspired Storage Adapter** and a **fish-schooling Retrieval Coordinator** with deterministic DMN-style feasibility/safety rules and human-in-the-loop confirmations.

## New SVG Evaluator Lab (T21)

The replacement Lab uses original approved SVG artwork and the same Python decision functions as supervisor receiving. It needs the new `/api/lab` routes on the hosted FastAPI backend; it has no browser decision-engine fallback. Five layouts, four loads, combinable disruption checkboxes, automatic forklift dispatch, synthetic confirmations, pick waves and paired benchmark jobs operate in isolated sessions. The warehouse fills the viewport with collapsible right settings and left playback controls. Mouse wheel zooms toward the pointer; hold the left mouse button to pan. Stop a run before changing its setup; paused runs remain locked. Setup changes prepare the map immediately.

For a local Lab-only preview without connecting to operational Postgres, run these in separate terminals from the repository root:

```powershell
python -m uvicorn omashu.lab_api:create_lab_app --factory --app-dir backend/python --host 127.0.0.1 --port 3012
```

```powershell
$env:OMASHU_PROXY_TARGET='http://127.0.0.1:3012'
npm run dev -- --host 127.0.0.1 --port 5191
```

Open the local URL and choose Evaluator Lab. This isolated preview serves Lab endpoints only; worker/supervisor API workflows require the normal backend. A production build uses `VITE_LAB_API_URL` if supplied, otherwise `VITE_API_URL`. Deploy the backend routes before pointing a hosted frontend at them. The existing production deployment is not changed by these source changes.

Synthetic state is stored in a separate SQLite file (default: system temporary directory). `OMASHU_LAB_DB` can select a durable dedicated file; it must never identify operational data. This adapter supports a single API process/machine. Before scaling across machines, use shared Lab persistence/session routing. Sessions expire after an hour. Updated simulation source invalidates old sessions; restart interrupted benchmarks from the UI. Creation, workload sizes and worker concurrency are bounded. No real stock, workers, orders or learned weights are read or written by the Lab.

Opening stock, service times and machine windows are synthetic. Choose one, two or three forklifts, each holding six handling units. Starting a synthetic run authorises automatic full-cart and final partial-cart trips and their simulated confirmations. Reroute approval remains explicit. Travel is modelled at one metre/second; rendered-body clearance and a conservative shared traffic reservation precede movement. Forklifts reserve their current checkpoint legs and move concurrently when those legs do not conflict; machine telemetry is synthetic, not physical sensing. Benchmarks automatically dispatch every policy to avoid evaluator click-time bias. A six-candidate baseline is calibrated on separate seeds, then evaluated on ten paired seeds. Full evaluation includes three scenarios, ablations, frozen weights and single-item trips. Raw outcomes, timeout counts, workload inputs, engine/simulator hashes, baseline calibration and assumptions accompany JSON exports. The result may favour either policy; no benefit is prefilled.

All new warehouse imagery is genuine local SVG. Original vector generation source and the supplied design reference are in `docs/design/evaluator-warehouse-lab/`; there are no external datasets or new npm/runtime packages. The already available CairoSVG library renders PNG review previews only and is not required by the application. See `public/assets/evaluator/README.md` for asset provenance. Old Lab view components are removed. TypeScript simulation modules used by independent shelf/storage regression tests remain outside the new Lab's runtime path.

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
4. Enter a quantity, select **Find storage bins**, and open **Why these bins?** to inspect the recommendation. Select **Mark stored** after placing the stock. Check the ledger, then reload to verify persistence.
5. Review the Sri Lanka holiday demand banner or add a **high-demand event**. Request a fresh recommendation after changing demand.
6. Select **Run Spot Audit** to sample half of the occupied bins, rounded up. Enter each sampled SKU count and select **Review counts**. Use **Apply count** for individual discrepancies you have confirmed. Reload and repeat the audit if stock changed since sampling.

## Demo sign-in

Supervisors can open Workers > Register worker to create a floor-worker login.
Daily supervisor/worker sidebars use the supplied white symbol and white PNG
wordmark for contrast on their dark background. The light welcome header keeps
the colored symbol. Empty pick-up-order lists use the compact left-aligned
status row recovered from task/T20-order-empty-state.
Use a 3-64 character username (letters, numbers, periods, underscores or hyphens,
starting with a letter or number) and a password of 12-128 characters. The form
normalizes usernames to lowercase. New accounts have assignments paused by
default; Accept new assignments now opts into immediate queue eligibility.
Workers shows account usernames for administration alongside the existing
pseudonymous labels and pause/resume controls. Pausing new assignments leaves
current tasks intact.

Only supervisors can create worker accounts; the API fixes the role to worker.
Existing accounts are never overwritten. Registration is idempotent, passwords
use the existing scrypt hashing, and retry fingerprints use a slow password
proof rather than a fast hash of plaintext credentials. Passwords and hashes
are not returned in responses, event notifications or worker lists. No new
schema, dependencies or production accounts are introduced by this feature.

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

`Scan Sample Barcode` opens visible catalogue labels for explicit selection and balances sample quantities across eligible staging zones. Sample placement still checks fit, bin capacity, and open routes, and its decision trace identifies the sample distribution. Manual and camera scans keep the normal scoring policy.

`Finish delivery` queues remaining carts. Workers marked unavailable see `Assignments paused`; selecting `Ready for tasks` makes that worker available and dispatches eligible queued work. Supervisors can also manage this in `Team availability`.

Compatible released carts from the same delivery can share a storing trip across zones. The manifest cart capacity is a hard count of handling units; different handling units remain in separate loads. This is a synthetic count limit, not a weight, volume or ergonomic certification. Oversized scans must be split. A full cart releases automatically. `Send goods from Lane Z1` immediately releases only the selected cart without a confirmation dialog; unreleased carts in other lanes remain staged with their items intact. Partial carts do not auto-release just because their combined cross-lane count reaches trip capacity. `Finish delivery` explicitly releases all remaining carts.

Workers start once, confirm each shelf with `Mark stored` or `Mark picked`, then confirm the final dock return. `Up next` shows every assigned trip and its stops, plus shared released work waiting for an available worker. Partly confirmed storing trips cannot be cancelled or completed while goods remain unresolved; supervisors restore an eligible destination and approve an updated route. No new dependencies or datasets were added.

Floor-worker task actions briefly tint pale lime after mouse or keyboard
activation, including when the button label advances to the next action. This
acknowledges the press; existing task updates and errors still report the result.
Disabled actions remain inactive and reduced-motion preferences remove the tint
transition.

## Shelf-level storage

Supervisor Floor map and Floor layout reuse the approved Evaluator Lab concrete,
walls, rack, dock and barrier SVG artwork, with roads drawn from the actual
operational navigation graph. Aisle inspection and editor selection keep their
existing handlers and coordinates. Multiple shelves share one physical rack
drawing; stocked artwork uses confirmed positive inventory only. Worker route
maps retain their existing schematic. This changes presentation without changing
layout, stock, tasks or routing rules, and adds no assets or dependencies.

The layout editor records machine-track segment selection in Undo/Redo history.
Before adding a track, Undo removes the latest segment selection. After Add
machine track, Undo removes that complete new track and Redo restores it.
Rack, aisle and track changes share chronological history. Ctrl+Z undoes;
Ctrl+Shift+Z or Ctrl+Y redoes while the editor is focused. Text fields keep their
normal text-editing shortcuts. Failed track validation retains the drawing,
and changes reach the backend only through Save layout.

Select & move exposes junction and dock handles alongside racks. Dragging shows
a snapped preview, keeps connected aisles attached and records one Undo step on
release. Moving an access point carries its racks without changing shelf IDs or
capacities; incident route distances retain their configured map scale. A rack
moved into another aisle takes a free rack number. Connect aisle supports both
dragging between two junctions and choosing the ends separately. Focus a junction
and use arrow keys to move by one grid step. Escape cancels an unfinished drag
or aisle connection. Out-of-bounds and overlapping junction moves are rejected;
Cancel discards the draft and Save layout retains existing backend checks.

Aisle selection is lime; unfinished machine-track drawing is dashed amber and
labelled Not added. Only Add machine track creates a route, then returns to
Select & move. Cancel drawing clears its preview while preserving layout Undo.
An aisle used by an existing route names that dependency and offers Remove aisle
and tracks with an in-app confirmation. This removes the affected whole routes
and aisle as one Undo step; unrelated routes remain. Ordinary aisle removal
still rejects machine dependencies unless that explicit combined action is used.

Shelves are numbered bottom-up from Shelf 1. In Edit floor layout, Set up shelves (up to 3) is an explicit reconciliation: the original location ID and its stock become Shelf 1; new shelf IDs end in .S2 and .S3. It preserves stock totals and total rack capacity, allocating enough capacity to existing occupied shelves. Full legacy racks keep one shelf until capacity can be reassigned without moving stock. Review the draft before Save layout. Pending reservations can cause saving to be rejected until that work is resolved. Back up the layout and stock first.

New racks have three shelves; the editor can add shelves up to 12 and edit shelf fit, capacity, status, handling units and synthetic service effort. Existing shelf identities cannot be renamed or removed, to preserve transaction history. Restrict a shelf to retire it. Additional shelves share a rack footprint and floor access node. No sub-shelf position is tracked.

Live Python and browser simulation scoring include the same shelf service penalty. Default service values are synthetic configuration, not verified physical load or ergonomic limits. Equipment-dependent storage must be configured as restricted until an appropriate operational policy is supplied. No new packages or external datasets were added.

Evaluator follow-up: the machine follows a fixed graph tour displayed on the floor, with server-side movement, clearance forecasts and safe backing along the track. Forklifts turn with clearance before translating. After inbound delivery, the interactive run collects rack goods for an outbound load: cartons return on the conveyor and an SVG worker loads the lorry. Collect goods from racks repeats retrieval; Bring another lorry preserves current stock and learned weights. Icon-only controls retain accessible names. Start queues real paired benchmarks, which launch after Stop or completion, with results in the Benchmarks tab. Reproducibility and synthetic-data context remain in exports and technical documentation.

Compact storage is the default and contains 14 racks. Roads follow the navigation graph. Amber shows the current checkpoint leg, rather than the entire future trip; red sections are closed. Confirmed junction/rack arrivals release the traversed prefix, retaining the current body and turning space. Rack service protects the rack apron; the next leg or return must acquire clearance separately. Elapsed forecasts help compare waiting with a detour but never prove a road clear. Claims remain conservative between checkpoint reports.

The Lab route planner uses reported cart checkpoints and synthetic machine-controller observations. Swept-body and turn guards still use exact scene positions to prevent overlap; their stops are counted as `physicsGuardStops` in exported run statistics. Completion does not establish zero guard interventions or physical safety certification. The fixed machine track excludes dock turning aprons. Inaccessible later rack stops can be deferred while a cart visits a reachable stop or returns to the dock to clear space.

Worker trips now persist `I'm at Rack N` separately from `Mark picked` / `Mark stored`, with assignment, route-version and event-sequence validation. Arrival never changes stock. No GPS or background worker tracking is used. Operational traffic coordination remains `OMASHU_TRAFFIC_MODE=off` by default; `shadow` only computes proposals. `checkpoint` activation is explicitly unavailable pending durable admission/resource mapping and isolated Postgres integration verification. The Lab fix does not activate fleet control in a deployed warehouse.

To reproduce the full preset traffic sweep, run `npx vite-node scripts/checkpoint-traffic-workloads.ts <inputs.json>` and then, with `PYTHONPATH=backend/python`, `python scripts/checkpoint_traffic_matrix.py <inputs.json> <results.json>`. Inputs come from the actual seeded UI workload builder: five layouts, four full-size loads and eight combined conditions, each with two delivery/retrieval waves. Results include exact inputs, source hashes, unfinished work and guard counts. No packages or external datasets were added.

Cart handling animation correction: the cart's own driver steps down beside the conveyor to lift floor parcels onto the cart, and steps down at its assigned rack to unload or collect goods. The driver returns to the seat before travel. Dock loading/unloading uses an explicit four-second synthetic handling interval; rack handling follows its configured service interval. Those intervals count as service effort. The lorry-side worker sprite is removed. Approved forklift/worker SVGs are reused; the embedded driver is hidden only while that driver is walking beside the cart. This is scene animation, not additional worker tracking or a change to routing decisions.

Playback options are labelled 1x,2x and5x. At the user's request, their actual rates are two,four and ten virtual ticks per second respectively. Server advancement and interpolation use the same underlying rate. Commands remain bounded to ten ticks; playback speed does not change virtual service/travel assumptions or benchmark inputs.

The driver remains standing between parcel transfers and while waiting for departure clearance. Loading/unloading loops end beside the cart rather than in the seat. Boarding is a separate two-second synthetic service interval after the next leg has clearance; the cart stays still until boarding completes. First dismount, subsequent floor transfers and idle standing share the same driver, with no repeated seating between parcels.

Road markings consolidate overlapping parallel centre lines and continuous collinear edges across all five layouts. Pavement, actual routing segments, access links and closure/claim overlays remain unchanged. Run `npx vite-node scripts/verify-evaluator-roads.ts` to check the five real layouts and create a static before/after review under tmp. This check reads the existing Python layout builder; no new dependencies are required.

### Evaluator blockage and playback controls

While setup is unlocked, select up to four of ten labelled aisle sites from the settings or directly on the map. A barrier closes the whole visible corridor, including its parallel graph lanes. Every four-site combination preserves graph access to the racks and docks in all five layouts. Stop an active or paused run before changing the layout, cart count or situation selections. Reopen blocked aisles clears all barriers.

Playback labels 1x, 2x and 5x run at 2, 4 and 10 simulated seconds per wall-clock second; the 30x option runs at 30. Each API batch is bounded at 30 ticks and includes intermediate motion frames. The scene retains an accessible name without a native hover tooltip. Cart collection speech says Package Picked.

The synthetic crossing machine uses a fixed graph circuit outside rack service and dock turning aprons. If the selected closures leave no sufficiently large circuit, it starts in a static holding spot clear of every cart road and turn; settings explain the hold. It remains there for that prepared run. This prevents a tiny patrol from permanently occupying a bottleneck. Benchmarks export the actual cart count, closures and machine assumptions.

### Combined seasonal cargo evaluation

The flat cargo table sets nine quantities: Everyday, Christmas and New Year goods in Small, Standard and Bulky sizes, up to120 cartons. Upcoming rush dates are independent. Cargo/calendar drafts stay local until Start, Compare seasonal preparation or Bring another lorry; typing does not rebuild the map. Another lorry retains actual stock, learning, clock and the prepared layout. Geometry changes still require Stop. Custom cargo scenarios disclose8-carton shelves; live operational shelf capacities are unchanged.

Operational barcode storage and the Lab call the same `recommend_storage` policy. Hard eligibility precedes scoring; actual outbound cart-home round trips, date proximity and forecast capacity opportunity costs inform placement. This is a soft forecast penalty, not a stock reservation. The Lab uses its remaining manifest; operational scans without a declared manifest use one prospective unit per registered SKU. Workers still confirm operational stock changes.

Custom delivery Start automatically queues a real paired seasonal-awareness comparison on the dedicated worker and records it in browser history. Storing pauses for Preview the rush; the same run completes after retrieval and outbound loading. Both experimental runs use identical cargo, opening stock, orders, closures and fleet. Reports include storing costs and rush costs, describing this as one paired scenario rather than a ten-seed mean. Standard legacy experiments retain their ten-seed comparison. Comparison-only records never show a completed simulation popup. No new runtime dependency was added for seasonal cargo. Combined verification and measured results are in `docs/design/combined-release-verification.md`.

### Saved evaluator runs and benchmark isolation

Start saves a run snapshot in IndexedDB on this browser origin, acknowledges the simulation start, and automatically queues paired benchmarks on `omashu-kaveesha-benchmarks.fly.dev`. This synthetic-only Fly app has a separate 512 MB, one-vCPU VM from the simulation API, one benchmark worker, a bounded two-job queue and seven-day temporary worker session capabilities. It holds no operational database credentials. The simulation app sets `OMASHU_LAB_BENCHMARKS_DISABLED=1` and rejects CPU benchmark execution; there is no fallback to running benchmarks on the simulation server or browser animation thread. The additional VM remains available so jobs can finish after the browser closes.

Finished reports are retained in the browser, independently of simulation sessions. The Benchmarks tab lists runs, shows the selected report and compares two records, separating observed run measurements from ten-seed benchmark means. Delivery benchmarks repeat two delivery/retrieval waves; collect-from-racks benchmarks run one retrieval wave from the captured stock and learning weights. Manual reroute/reopen interventions are recorded for the observed run; benchmark trials use the starting situations and automatic approvals. No results are invented if work fails or exceeds its limit.

A small success dialog appears only after outbound loading finishes and the final animation frame settles. See benchmarks opens that run's saved report or its current progress. Stop and timeout save their actual outcome without a success dialog. New runs do not cancel earlier jobs. Atomic IndexedDB leases and idempotent job keys prevent duplicate benchmark creation across tabs and retries. Interrupted jobs can be retried from their stored configuration/opening state.

History belongs to the same browser **and site origin**. Clearing site data removes it; changing preview domains does not transfer it. Export run downloads the settings, opening warehouse, observed measurements and available benchmark report, without capability tokens. Completed reports do not need the server to remain available. Pending reports must be fetched before the temporary worker session expires; a worker replacement can interrupt unfinished or not-yet-downloaded reports. Storage failures are shown explicitly, never silently evicting reports.

New development-only dependency: `fake-indexeddb` (npm), used to verify native IndexedDB transactions, atomic reports and cross-tab lease behavior in Vitest. It is not included in the shipped application. Deploy the worker with `flyctl deploy --config fly.lab-benchmarks.toml --remote-only --ha=false --yes` from backend; the worker service runs only the isolated Lab factory. Frontend requests use `/api/lab-benchmarks`, proxied by Vercel/Vite to this dedicated worker.

The isolated worker reports calibration progress as well as evaluation progress. Its budget is 180 seconds of worker-thread CPU time, with a 900-second wall-clock ceiling, to avoid treating shared-CPU throttling as completed work or blocking the simulation. Seeded experiments can finish after the observed run; the success dialog links to their actual progress or failure state.

### Pickup and storing modes

The Lab settings switch between Storing and Pickup. Both reuse layout,1-3 carts, up to4 aisle blocks, machine crossing, package quantities and upcoming rush dates. Each mode keeps its own quantity/calendar draft; warehouse geometry and situations are shared. Pickup prepares deterministic synthetic rack stock for the full configured order, with feasible24-unit shelves, without requiring a delivery first. Enabled rush categories enter the pickup queue first; carts retrieve in repeated six-carton trips using the same safety/checkpoint/reroute-approval rules. Start pickup saves a retrieval-only run and queues actual ten-seed baseline/Omashu comparisons on the separate worker. Every seed uses the exact order and captured stock. Storing retains its8-unit seasonal showcase and paired seasonal comparison. Setup/mode changes require Stop while a run is active or paused. No operational stock changes, new packages or src/types edits.
### Storing completion

Storing runs finish when every configured parcel has been stored and the carts have returned. The completion dialog links to that run's benchmarks; optional Preview the rush starts a separate pickup history record. Pickup still completes after final outbound loading. Completed animation evidence is reconciled with asynchronously loaded history, so late browser storage cannot silently skip the popup. Benchmark readiness is independent of simulation completion.

## Visible sample barcode picker

In Receiving, open Demo > Scan sample barcode. The picker renders up to twenty
unique products from the current catalogue as real Code 128 labels, including the
product name and readable barcode value. Select a product, then use Scan sample
barcode to scan that exact value through the normal intake API and AI tagging
flow. The label stays visible while the request runs, with the result inline.
Show all barcodes displays the complete label sheet for an evaluator to scan
with another device. Opening or selecting a label does not add inventory.

New runtime dependency: [JsBarcode](https://github.com/lindell/JsBarcode)
3.12.3 (MIT) generates Code 128 patterns and checksums locally. The existing ZXing
library is now also declared directly as a development dependency, version
0.23.0, to decode the actual rendered SVG scanlines in regression tests. No
external dataset, remote barcode image service or backend change is required.
Sample values come from registered catalogue products; a smaller catalogue shows
only the available valid unique codes, and an empty catalogue invents none.

Seasonal samples provides ten curated synthetic product identities: four
Christmas products, three New Year products, Valentine gift boxes, Vesak lanterns
and an 11.11 sale bundle. This view is selected by default when those catalogue
records are available; All samples retains a mixed twenty-label set. These
products have short OMASHU-SEASON-001 through OMASHU-SEASON-010 barcodes.

If needed, Add 10 seasonal samples registers just the missing catalogue records
through the ordinary SKU API. It adds no stock quantities, preserves existing
products and is safe to repeat or use across tabs. Product names, IDs, sizes and
barcodes are the only seeded fields: AI tags are not supplied by the sample
definitions. Scanning sends each product name to the existing LLM/placement flow.
The ten examples were also checked through the live classification endpoint and
all returned relevant event tags; these are inference checks, not fixed outputs.

## Product event tags after barcode scans

Before a conveyor scan chooses a storage bin, the backend retrieves the product
name and classifies it through the
[OpenRouter Chat Completions API](https://openrouter.ai/docs/api-reference/chat-completion)
to infer Christmas, New Year, holiday, 11.11 sale, and other event tags. The tags
are saved in the SKU's JSON metadata and included in its season tags before the
shared placement policy calculates demand. Unknown barcodes are classified after
staff registers a name and retries the scan. Generic products can have no tags.
The standalone authenticated `POST /api/products/event-tags` endpoint remains a
read-only classification endpoint; operational scans perform the integration.

The scan response carries the exact tags used in that decision, along with base
and adjusted demand. The UI displays those tags as Used in placement · AI and
does not make another classification request after placement. Every ranked
candidate and the persisted scan trace explain the tags and demand adjustment.
Previously created placements are not silently moved or re-ranked.

Classification happens before the warehouse transaction lock. Saved results are
reused while product name and model match. Reclassification replaces the previous
AI contribution while preserving original catalogue tags; renamed products do
not inherit stale AI tags. No stock quantities, confirmed locations, task order
or worker records are changed by tagging.

The shared demand policy matches inferred tags to automatic public holidays and
named manual events. It also supplies 11.11 (November 11), Black Friday (fourth
Friday in November), and Valentine's Day (February 14) windows. The existing
30-day linear proximity weighting, maximum-demand cap and non-stacking multiplier
rule remain in force. Calendar defaults use a synthetic 1.8 multiplier (80%
maximum uplift), and new manual event forms default to 1.8. Existing custom
manual multipliers remain explicit supervisor inputs. These are policy assumptions
rather than measured demand forecasts. At 13 days before an event, the default
uplift is about 45.3%; a base demand of 0.250 becomes 0.363. Christmas-only tags
do not uplift unrelated New Year events. All fit,
capacity, reservation and route checks still run before ranking eligible bins.
Manual event creation supports every recognized AI event tag.

Evaluator Lab calendar events and the legacy Christmas-next-week scenario share
this same 1.8 peak multiplier. Its Tomorrow, In 7 days and In 14 days settings
apply the same date weighting, producing approximately 77.3%, 61.3% and 42.7%
uplifts. With Lab base demand 0.300, those become 0.532, 0.484 and 0.428.
Scenario-specific seeded rush order weights remain workload assumptions;
both policies receive identical orders. New report assumptions state the
actual shared peak. Historical reports retain their recorded results and
source versions; start a fresh simulation to use the revised settings.

Set `OPENROUTER_API_KEY` in the **backend** environment. `OPENROUTER_TAGGING_MODEL`
optionally overrides the default `liquid/lfm-3-1.7b:free`; use a `:free`
variant supporting JSON output and enabled reasoning. The app validates the final
JSON against the allowed event tags. The integration requests JSON mode and
validates its final result on the backend. Liquid's compact reasoning model supports JSON
output and completed a live semantic classification check with zero reported
cost. It was selected after the Gemma free endpoints returned upstream 429
errors despite unused OpenRouter daily quota. A single check does not establish
the fastest model for every request or guarantee free-provider availability.

The request enables thinking so the LLM considers product meaning, use, and
seasonal associations before choosing event tags, rather than matching exact
words. Structured JSON constrains only the final answer's format. Reasoning is
processed separately from final tags. The request allows up to 2,048 output
tokens, prefers the lowest-latency eligible provider, and
caps prompt, completion, and per-request prices at zero. Paid model IDs are
rejected before making a request; there is no paid-model fallback. Never put the
key in a `VITE_` variable. Only the product name is sent. The app does not save or
display model reasoning. Liquid's free endpoint may retain prompts and outputs
for model training, as disclosed on its model page. No new package or
external dataset is required; the integration uses Python's standard HTTP library.

OpenRouter currently limits accounts with less than 10 credits purchased to 20
free-model requests per minute and 50 per day. Free availability can change; rate
limits show the same inline retry as other tagging failures. See the
[model page](https://openrouter.ai/liquid/lfm-3-1.7b:free),
[free usage limits](https://openrouter.ai/docs/api-reference/limits), and
[provider price controls](https://openrouter.ai/docs/guides/routing/provider-selection#max-price).

Tagging times out after 20 seconds. If unavailable, scanning uses saved catalogue
information and the UI reports that no new AI tags were used for that scan.
The next scan can retry classification. The backend containing this endpoint must
be running at `VITE_API_URL` (or port 3000 through Vite's default proxy) to test it.
