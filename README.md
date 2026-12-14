# Omashu

Adaptive storage and intelligent retrieval for warehouse operations.

Built by **Knurdz Tenzr** for **NEXUS 2026 Ideathon, Round 2**.

[Try the prototype](https://omashu-web.vercel.app/)

Omashu is a warehouse decision-agent prototype that recommends where to store goods and coordinates their retrieval. It combines mycelium-inspired adaptive storage with fish-schooling-inspired routing, using deterministic feasibility checks and explanations for each decision.

## Explore the demo

Open the hosted prototype and choose **Evaluator Lab · NEXUS Demo**. No login or local installation is required for the Lab; an internet connection is required.

Configure a synthetic warehouse, run a storing or pickup scenario, introduce disruptions, and inspect measured comparisons in **Benchmarks**.

## Features

- **Storage recommendations:** Rank eligible shelf locations using demand, distance, congestion and learned placement preferences.
- **Retrieval coordination:** Batch pickup work and plan routes around closures, shared roads and machine crossings.
- **Daily operations:** Barcode receiving, shelf-level stock, supervisor tools and guided worker tasks with explicit confirmations.
- **Evaluator Lab:** Configurable layouts, simulated forklifts, storing and pickup scenarios, and disruption testing.
- **Explainable evaluation:** Decision traces, reproducible seeded comparisons, saved runs and CSV/JSON exports.

## Prototype scope

Evaluator results use **simulated data and synthetic warehouse profiles**, not measured warehouse performance. Benchmarks are computed from actual simulation runs; improvements are not guaranteed. The prototype provides decision support and does not control physical vehicles or certify warehouse safety.

Operational stock changes require explicit confirmation or approval. The Evaluator Lab runs in isolated synthetic sessions. Public demo accounts are intended for testing with synthetic data.

## Technology

React, TypeScript, Vite and Tailwind CSS power the interface. A hosted Python/FastAPI service provides warehouse decisions, with PostgreSQL for daily operations and separate SQLite storage for synthetic Lab sessions. Vitest covers frontend and simulation regressions.

## Frontend development

```bash
npm ci
npm run dev
```

The frontend requires a configured backend for warehouse workflows. Backend source and Python requirements are in [`backend/python`](backend/python/); architecture and configuration context are in the [technical documentation](docs/TRD.md).

```bash
npm test
npm run build
```

## Documentation

- [Product scope](docs/PRD.md)
- [Technical architecture and evaluation methodology](docs/TRD.md)
- [UI guide](docs/UI_GUIDE.md)

## Credits and data sources

The opening logo animation uses the original Omashu artwork, animated with
[Remotion](https://www.remotion.dev/) and exported as a silent three-second MP4.
The site plays the bundled video with the browser's native player; no Remotion
runtime or additional npm dependency is needed. Skip intro, reduced-motion
preferences and playback failure all lead to the existing landing page.

Barcode support uses [ZXing Browser](https://github.com/zxing-js/browser) and [JsBarcode](https://github.com/lindell/JsBarcode). Test dependencies include ZXing Library and fake-indexeddb; dependency declarations are in [package.json](package.json) and the [Python requirements](backend/python/requirements.txt).

The Nature Lens popup uses [KaTeX](https://katex.org/) to render its two LaTeX equations in the browser with accessible MathML.

Holiday data uses [Nager.Date](https://date.nager.at/) with a bundled Sri Lanka 2026 fallback sourced from [Gazette Extraordinary No. 2438/22](https://documents.gov.lk/api/content-file-proxy?file=%2Fextra-gazette-content%2F2438-22_E_1784567037.pdf). Demand multipliers and workloads are synthetic assumptions. Product event tagging uses [OpenRouter](https://openrouter.ai/). Warehouse artwork provenance is documented in the [asset credits](public/assets/evaluator/README.md).
