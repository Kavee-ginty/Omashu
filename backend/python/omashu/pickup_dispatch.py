"""Deterministic fleet batching. Zones describe stock, not pickup ownership.

Small orders compare all assignments. Larger queues use cheapest incremental
trip effort followed by improving batch merges. Estimates never grant clearance.
"""
from itertools import product
from math import inf, isfinite

POLICY_DESCRIPTION = ('Shared cross-zone pickup queue, six units per cart. Minimise estimated total trip effort '
                      '(open-road travel, forecast waits, shelf service, boarding and unload); prefer fewer carts on ties. '
                      'Exhaustive assignments for up to six order units; cheapest insertion and improving merges for larger queues. '
                      'Estimates do not grant clearance or guarantee a globally optimal fleet schedule. Same dispatcher for every policy.')


def pickup_batches(orders, vehicles, trip_cost, capacity=6):
    vehicles = sorted(vehicles, key=lambda v: v['id'])
    if not orders or not vehicles:
        return []
    cache = {}

    def units(batch):
        return sum(orders[i]['quantity'] for i in batch)

    def cost(vehicle, batch):
        if not batch:
            return 0
        if units(batch) > capacity:
            return inf
        # Keep SKU identity: fit/handling eligibility can differ at the same shelf.
        key = (vehicle['id'], tuple(sorted({(orders[i]['binId'], orders[i]['skuId']) for i in batch})))
        if key not in cache:
            cache[key] = trip_cost(vehicle, [orders[i] for i in batch])
        return cache[key]

    def score(batches):
        costs = [cost(v, b) for v, b in zip(vehicles, batches)]
        return (sum(costs), sum(bool(b) for b in batches), max(costs, default=0),
                tuple(tuple(b) for b in batches))

    best = None
    # At most 3**6 assignments with the supported fleet; no unbounded search.
    if len(orders) <= 6 and len(vehicles) <= 3:
        for assignment in product(range(len(vehicles)), repeat=len(orders)):
            batches = [[] for _ in vehicles]
            for index, vehicle in enumerate(assignment):
                batches[vehicle].append(index)
            value = score(batches)
            if isfinite(value[0]) and (best is None or value < best[0]):
                best = value, batches
    if best is None:
        batches = [[] for _ in vehicles]
        for index in range(len(orders)):
            candidates = []
            for n, vehicle in enumerate(vehicles):
                extended = batches[n] + [index]
                proposed = cost(vehicle, extended)
                if isfinite(proposed):
                    candidates.append((proposed - cost(vehicle, batches[n]),
                                       not bool(batches[n]), n))
            if candidates:
                batches[min(candidates)[2]].append(index)
        # Consolidate spare capacity whenever doing so reduces total trip effort.
        while True:
            current = score(batches)
            improved = None
            for source, batch in enumerate(batches):
                if not batch:
                    continue
                for target in range(len(vehicles)):
                    if target == source:
                        continue
                    candidate = [list(b) for b in batches]
                    candidate[target].extend(candidate[source])
                    candidate[source] = []
                    value = score(candidate)
                    if value < current and (improved is None or value < improved[0]):
                        improved = value, candidate
            if improved is None:
                break
            batches = improved[1]
        best = score(batches), batches
    return [{'vehicleId': v['id'], 'indices': batch, 'estimatedSeconds': cost(v, batch)}
            for v, batch in zip(vehicles, best[1]) if batch]
