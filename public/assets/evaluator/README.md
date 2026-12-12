# Warehouse vector artwork, approval draft

The artwork was approved by the user before integration. All 47 SVG files are original editable vector drawings based on the supplied warehouse reference. No raster content, external asset packs, scripts or remote resources are embedded. The new Lab composes these assets, including a static environment shell derived from the approved scene, with authoritative session state.

Review `asset-board.svg` for the 39 reusable assets and `reference-scene.svg` for the composition. Five `layout-*.svg` files are visual studies, pending graph validation after visual approval. `manifest.json` records dimensions, anchors and approval status. Vehicle body, forks, wheels, cargo, driver, conveyor rollers and other movable parts have named groups. Standalone assets contain their own definitions; composite boards use namespaced SVG symbols.

Source: `docs/design/evaluator-warehouse-lab/generate_assets.py`. This deterministic authoring script uses Python's standard library for vector generation and XML/reference validation. It uses the already available CairoSVG package only to render PNG review previews. CairoSVG is not an application/runtime dependency; no package was installed. Run the script from any directory to regenerate the SVGs and review previews. The PNG previews are review aids, not simulation assets.

The asset board and composition previews are static drawings. Runtime rack positions, vehicle routes, stock quantities and decisions come from the graph-aligned hosted session. The five preview layouts match their corresponding server rack footprints.
