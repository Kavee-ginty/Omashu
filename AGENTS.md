# AGENTS.md - Rules for Coding Agents Working on Omashu

All AI coding agents working in this repository **must** read and follow these rules before writing or editing code.

---

## 1. Required Context (Read First)
- [docs/PRD.md](docs/PRD.md) - Product scope, user roles, and Round 2 boundaries
- [docs/TRD.md](docs/TRD.md) - 3-layer Decision Agent architecture, equations, and benchmark spec
- [docs/UI_GUIDE.md](docs/UI_GUIDE.md) - Finalized 7-page Figma node IDs, tokens, copy rules, and prop contracts
- [docs/TASKS.md](docs/TASKS.md) - Workstream branch ownership and file boundaries

---

## 2. Git, Branches & Task Workflow (CPM Model)
1. **Never commit or push directly to `main` or `develop`.**
2. **Pick any `READY` task from [docs/TASKS.md](docs/TASKS.md):**
   - Branch off `develop` using `task/TXX-short-name` (e.g., `task/T04-pathfinder-yielding`).
   - Only edit files listed for that task in `docs/TASKS.md` so parallel tasks do not collide.
   - Before opening a PR into `develop`, verify the task's **Definition of Done**, run `npm test && npm run build`, and update the task status in `docs/TASKS.md` (so downstream blocked tasks unlock for teammates).
3. **`src/types/` is locked.** Never edit `src/types/*` inside a task branch. If a shared type must change, sync with the team, merge it to `develop` in a dedicated PR, and rebase.
4. **Light Mode first:** Build `T01`-`T10` in Light Mode first; Dark Mode is deferred to optional task `T15`.

---

## 3. Decision Agent & Simulation Rules
1. **Follow the 3-Layer Architecture (`docs/TRD.md`):**
   - **Layer 1 (DMN Deterministic Rules):** Hard feasibility & safety checks (`sizeEnvelope`, `status === 'OPEN'`, segment reservations, machine clearance windows) must run **before** scoring or routing and must never be bypassed.
   - **Layer 2 (Adaptive & Graph Analytics):** Mycelium `w_next` & `S(i,l)` in `src/modules/storage/`; Nearest-Neighbour + Dijkstra + Fish-schooling local yielding in `src/modules/routing/`.
   - **Layer 3 (Explainability):** Attach a `DecisionTrace` (`ruleChecksPassed`, `ruleChecksFailed`, `reason`) to every placement and route/wait decision.
2. **Deterministic Reproducibility:** Always use `createRng(seed)` from `src/data/defaultWarehouse.ts` inside simulation, placement exploration (`epsilon=0.05`), audit seeding, and benchmark code. **Never** use `Math.random()`.
3. **Browser-Only Execution:** Everything must run 100% client-side in the browser with zero backend or local install required.

---

## 4. UI, Copy & Figma Fidelity Rules (`docs/UI_GUIDE.md`)
1. **No em-dashes (`—`) or en-dashes** anywhere in UI copy, titles, labels, or badges. Use `-`, `·`, `:`, or `,`.
2. **No redundant helper text** (do not add "Click X to open Y" subtitles where cards/buttons already make the action clear).
3. **Concrete warehouse copy:** Never use vague phrasing like `"tap to confirm"`. Use concrete actions (`Start pick`, `I'm at Bin B04`, `Mark picked`, `Mark put away`, `Approve reroute`, `Why these bins?`).
4. **Keep Daily Ops Clean:**
   - `01 Floor Worker`: Unified Pick + Putaway feed with a progressive single primary button (`Start pick` -> `I'm at Bin B04` -> `Mark picked`), zero simulation controls, zero raw math.
   - `02 Supervisor`: Daily map + unified `Needs Attention` sidebar; `Edit Layout ON` swaps to `Properties` + draggable tool dock.
   - `03 Inventory & Receiving`: Plain-English badges (`Best Fit`, `Fast Access`, `Low Traffic`); keep `S(i,l)` collapsed inside `"Why these bins?"`. Move all error-seeding/simulation controls to `04 Evaluator Lab`.
5. **Brand & Contrast:**
   - Use `public/logos/omashu-symbol-transparent.png` in the header.
   - Use the user-confirmed Figma ink/white/lime palette: ink `#0D0E10` and white for success badges, lime `#D4FF3A` with ink for primary actions. Do not use forest-green application chrome.
   - Apply the per-word lime highlight (`App/Highlight Word`) meaningfully once per screen on the primary focal phrase/target.

---

## 5. NEXUS 2026 Integrity & Privacy Guardrails
1. **Worker Privacy:** Never rank, score, or track individual workers. Use pseudonymous task IDs (`TSK-xxxx`) and aggregate waits/durations by zone or task type.
2. **Human-in-the-Loop:** Recommendations must never silently mutate stock records—apply changes only on explicit confirmation or supervisor approval.
3. **No Fabricated Data:** Never hardcode or fake benchmark results. All numbers in `Benchmarks` must come from running the actual simulation engine. Keep the `Simulated Data · Synthetic Warehouse Profile` disclosure visible on Evaluator Lab screens.
4. **Declare Dependencies:** If you install any new npm package or use an external dataset, document it in `README.md` so it can be cited in the Round 2 Technical Report.

---

## 6. Verification Gate (Before Every Commit / PR)
Run both commands and confirm they pass with zero errors:
```bash
npm test
npm run build
```
