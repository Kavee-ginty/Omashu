# Minimal baseline benchmarks

New storing runs use one paired experiment with exactly the captured cargo, manifest order, pickup orders, layout, stock, learning, capacities, calendar, machine schedule and blockages. The comparison runs only on the dedicated benchmark worker. It cannot mutate the visible warehouse or operational inventory.

Omashu uses shared recommend_storage. Simple placement chooses the lowest stable shelf ID among ALL hard-eligible shelves returned by that engine, without using scores or seasonal preferences. It is not deliberately assigned distant racks. Both storing runs use the same cart loading, routing and safety mechanics. After storing, both use the identical Omashu pickup policy and exact ordered request list. Storing cost and later retrieval cost are reported separately, including unsuccessful work. The result does not isolate routing benefits or measure shelf-depth obstruction.

Pickup-only runs keep identical captured item locations and orders. The baseline visits requested racks in fixed shelf ID order via open shortest paths, sharing zone-matched cart allocation, six-unit capacity, checkpoint reservations, clearance and service rules. The baseline is fixed before evaluation, without calibration on test outcomes. Omashu uses its shared route planner. Ten paired seeds are retained for compatibility, but fixed deterministic pickup inputs can produce identical repetitions: they are not independent operational observations.

The current setup controls, animation, completion flow and saved-run sidebar remain unchanged. New reports have the placement discriminator; old seasonal-awareness reports retain their original meaning and renderer. Stored reports are never rewritten. Export JSON includes exact configuration, opening state, versions, orders, placements and assumptions. CSV includes storing/pickup measurements and incomplete outcomes. No percentage saving is inferred from incomplete work.

Each configured normal or stress case gets its own baseline on the same inputs. Evaluators can compare saved cases; changing a scenario is distinct from changing the policy. Seasonal dates and synthetic service/movement assumptions are disclosed in the report. These simulated results are not measured real-world savings.

Shelf-depth simulation is deferred. No dependency, shared-type or production deployment changes are part of this task.

Verification: full frontend suite 170 passed and production build passed; full backend suite 241 passed with 2 optional Postgres skips. Eleven placement regressions cover all layouts plus normal/stress runs, score independence, repeatability, timeout, cancellation and API isolation. Separate API regression verifies legacy and new queued jobs cannot be confused. Not deployed or merged.
