from collections import Counter, defaultdict
from collections.abc import Mapping
from datetime import date, timedelta
from functools import lru_cache
from heapq import heappop, heappush
import json
import math
from pathlib import Path
import re
import time
from urllib.request import urlopen

from .db import conflict, required
from .shelves import allows_handling, handling_seconds

SIZES = ("XXS", "XS", "S", "M", "L", "XL", "XXL")
ZONES = ("Z1", "Z2", "Z3")
FALLBACK = Path(__file__).with_name("lk-public-holidays-2026.json")


def fit(sku, bin_):
    return SIZES.index(sku["sizeEnvelope"]) <= SIZES.index(bin_["maxEnvelope"])


def station(layout, kind):
    return next(node["id"] for node in layout["nodes"] if node["kind"] == kind)


def bin_for(layout, id_):
    return required(next((b for b in layout["bins"] if b["id"] == id_), None), "Bin was not found.")


def shortest(layout, source, blocked_aisle=None):
    edges = defaultdict(list)
    for edge in layout["segments"]:
        if edge["status"] != "OPEN" or (blocked_aisle and edge.get("aisleId") == blocked_aisle):
            continue
        a, b, length = edge["from"], edge["to"], edge["lengthMeters"]
        edges[a].append((b, length))
        edges[b].append((a, length))
    if source not in {n["id"] for n in layout["nodes"]}:
        return {}, {}
    distances, parents, queue = {source: 0}, {}, [(0, source)]
    while queue:
        current, node = heappop(queue)
        if current != distances[node]:
            continue
        for target, length in edges[node]:
            candidate = current + length
            if candidate < distances.get(target, math.inf):
                distances[target], parents[target] = candidate, node
                heappush(queue, (candidate, target))
    return distances, parents


def trace(yes, no, reason):
    return {"ruleChecksPassed": yes, "ruleChecksFailed": no, "reason": reason, "timestampSec": int(time.time())}


def _append_leg(path, target, parents):
    leg = []
    cursor = target
    while cursor != path[-1]:
        leg.append(cursor)
        cursor = parents[cursor]
    path.extend(reversed(leg))


def route_plan(state, plan, origin=None, avoid=None):
    layout = state["layout"]
    origin = origin or station(layout, "receiving")
    path, total = [origin], 0
    for bin_id in (plan.get("fromBinId"), plan.get("toBinId")):
        if not bin_id:
            continue
        target = bin_for(layout, bin_id)["accessNodeId"]
        distances, parents = shortest(layout, path[-1], avoid)
        if target not in distances:
            conflict("NO_OPEN_ROUTE", "There is no open route to the task location.",
                     trace([], ["GRAPH_REACHABLE"], "The task location is inaccessible."))
        total += distances[target]
        _append_leg(path, target, parents)
    result = {"fromNodeId": origin, "revision": state["revision"], "pathNodeIds": path, "totalMeters": total,
              "trace": trace(["GRAPH_REACHABLE", "NO_CLOSED_SEGMENTS"], [],
                             f"Open route avoids aisle {avoid}." if avoid else "Shortest open route to the task location.")}
    if avoid:
        result["blockedAisleId"] = avoid
    return result


def route_batch_stops(state, origin_node, bin_ids, avoid=None, return_node=None):
    return_node = return_node or origin_node
    layout = state["layout"]
    node_ids = {node["id"] for node in layout["nodes"]}
    if origin_node not in node_ids:
        conflict(
            "NO_OPEN_ROUTE",
            "There is no open route from the starting node.",
            trace([], ["GRAPH_REACHABLE"], "The origin node was not found."),
        )

    unique_bin_ids = sorted(set(bin_ids))
    if not unique_bin_ids:
        distances, parents = shortest(layout, origin_node, avoid)
        if return_node not in distances:
            conflict("NO_OPEN_ROUTE", "There is no open route back to the dock.", trace([], ["GRAPH_REACHABLE"], "Return dock is inaccessible."))
        path = [origin_node]
        _append_leg(path, return_node, parents)
        result = {"fromNodeId": origin_node, "revision": state["revision"], "pathNodeIds": path,
                  "totalMeters": distances[return_node], "orderedBinIds": [], "legs": [],
                  "returnPathNodeIds": path, "returnNodeId": return_node,
                  "trace": trace(["GRAPH_REACHABLE", "NO_CLOSED_SEGMENTS"], [], "Return to the dock after all stops.")}
        if avoid:
            result["blockedAisleId"] = avoid
        return result

    bins_by_id = {bin_id: bin_for(layout, bin_id) for bin_id in unique_bin_ids}
    node_to_bins = defaultdict(list)
    for bin_id in unique_bin_ids:
        bin_ = bins_by_id[bin_id]
        if avoid and bin_.get("aisleId") == avoid:
            conflict(
                "NO_OPEN_ROUTE",
                "There is no open route to the task location.",
                trace([], ["GRAPH_REACHABLE"], f"Aisle {avoid} is blocked."),
            )
        node_to_bins[bin_["accessNodeId"]].append(bin_id)

    remaining_nodes = set(node_to_bins.keys())
    path, total = [origin_node], 0
    legs = []
    visit_order = {}
    step = 0

    while remaining_nodes:
        current = path[-1]
        distances, parents = shortest(layout, current, avoid)
        if any(node not in distances for node in remaining_nodes):
            conflict(
                "NO_OPEN_ROUTE",
                "There is no open route to the task location.",
                trace([], ["GRAPH_REACHABLE"], "One or more batch stops are inaccessible."),
            )
        next_node = min(remaining_nodes, key=lambda node: (distances[node], node_to_bins[node][0], node))
        total += distances[next_node]
        leg = [current]
        _append_leg(leg, next_node, parents)
        legs.append({"binIds": sorted(node_to_bins[next_node]), "pathNodeIds": leg})
        _append_leg(path, next_node, parents)
        visit_order[next_node] = step
        step += 1
        remaining_nodes.remove(next_node)

    return_path = [path[-1]]
    if path[-1] != return_node:
        distances, parents = shortest(layout, path[-1], avoid)
        if return_node not in distances:
            conflict(
                "NO_OPEN_ROUTE",
                "There is no open route back to the origin node.",
                trace([], ["GRAPH_REACHABLE"], "The return route to origin is inaccessible."),
            )
        total += distances[return_node]
        _append_leg(return_path, return_node, parents)
        _append_leg(path, return_node, parents)

    ordered_bins = sorted(unique_bin_ids, key=lambda bid: (visit_order[bins_by_id[bid]["accessNodeId"]], bins_by_id[bid].get("rackId", bid), bins_by_id[bid].get("shelfNumber", 0), bid))
    result = {
        "fromNodeId": origin_node,
        "revision": state["revision"],
        "pathNodeIds": path,
        "totalMeters": total,
        "orderedBinIds": ordered_bins,
        "legs": legs,
        "returnPathNodeIds": return_path,
        "returnNodeId": return_node,
        "trace": trace(
            ["GRAPH_REACHABLE", "NO_CLOSED_SEGMENTS"],
            [],
            f"Batch route avoids aisle {avoid}." if avoid else "Nearest-neighbour open route across batch stops.",
        ),
    }
    if avoid:
        result["blockedAisleId"] = avoid
    return result


def slot_checks(sku, bin_, quantity, inventory, dispatch_distances):
    rules = {
        "BIN_OPEN": (bin_["status"] == "OPEN", "Shelf is restricted."),
        "SHELF_HANDLING_ALLOWED": (allows_handling(sku, bin_), "Handling unit is not permitted on this shelf."),
        f"FIT_{sku['sizeEnvelope']}_IN_{bin_['maxEnvelope']}": (fit(sku, bin_), "Item does not fit."),
        "BIN_CAPACITY": (inventory[bin_["id"]] + quantity <= bin_["maxCapacityUnits"], "Insufficient capacity."),
        "DISPATCH_REACHABLE": (bin_["accessNodeId"] in dispatch_distances, "No open route to Dispatch."),
    }
    passed = [rule for rule, (ok, _) in rules.items() if ok]
    failed = [rule for rule, (ok, _) in rules.items() if not ok]
    return passed, failed, " ".join(rules[rule][1] for rule in failed)


def recommend_storage(state, sku, inventory, pressure, weights, plan, events, day, *, catalogue,
                      arrivals=None, reserved=None, avoid=None, outbound_trips=None):
    """Shared receiving policy. Known arrivals supply volume; otherwise use the SKU assortment.

    This recommends destinations only, without moving stock or reordering tasks.
    """
    profile=[{'sku':item,'demand':demand_for(item,events,day),'quantity':arrivals.get(item['id'],0) if arrivals is not None else 1}
             for item in catalogue]
    return rank(state,sku,inventory,pressure,weights,plan,demand_for(sku,events,day),
                reserved=reserved,avoid=avoid,demand_profile=profile,outbound_trips=outbound_trips)


def rank(state, sku, inventory, pressure, weights, plan, demand, reserved: Mapping[str, int] | None = None, avoid: str | None = None,
         *, demand_profile=None, outbound_trips=None):
    layout = state["layout"]
    effective_inventory = Counter(inventory)
    if reserved:
        for bin_id, qty in reserved.items():
            effective_inventory[bin_id] += qty
    distances, _ = shortest(layout, station(layout, "dispatch"), avoid)
    scale = max([1] + [distances.get(b["accessNodeId"], 0) for b in layout["bins"]])
    source = bin_for(layout, plan["fromBinId"]) if plan.get("fromBinId") else None
    relocation = shortest(layout, source["accessNodeId"], avoid)[0] if source else {}
    # Real single-stop pick journey: origin -> shelf -> return. Operational picks
    # use Dispatch for both ends; the Lab supplies each lane's conveyor home.
    origins={station(layout,'dispatch'):distances};costs={}
    for b in layout['bins']:
        trip=(outbound_trips or {}).get(b['zoneId']) or {'origin':station(layout,'dispatch'),'return':station(layout,'dispatch')}
        for node in (trip['origin'],trip['return']):
            if node not in origins:origins[node]=shortest(layout,node,avoid)[0]
        node=b['accessNodeId']
        if node in origins[trip['origin']] and node in origins[trip['return']]:
            costs[b['id']]=origins[trip['origin']][node]+origins[trip['return']][node]
    eligible=[]
    for b in layout['bins']:
        if slot_checks(sku,b,plan['quantity'],effective_inventory,distances)[1]:continue
        if avoid and b.get('aisleId')==avoid:continue
        if source and (b['id']==source['id'] or b['accessNodeId'] not in relocation):continue
        if b['id'] in costs:eligible.append(b)
    profile=[p for p in (demand_profile or []) if p['quantity']>0]
    priority=None;target=None
    speed=state.get('movementMetersPerSecond',1)
    all_effort={b['id']:costs[b['id']]/speed+handling_seconds(b) for b in layout['bins'] if b['id'] in costs}
    effort_scale=max([1,*all_effort.values()])
    protected=defaultdict(list)
    if profile and eligible:
        total=sum(p['quantity'] for p in profile)
        relative=sum(p['quantity']*(1 if p['demand']<demand else .5 if abs(p['demand']-demand)<1e-9 else 0) for p in profile)/total
        priority=(max(0,min(1,demand))+relative)/2
        # Forecast claims are soft opportunity costs, not physical reservations.
        # Only higher-demand unassigned arrivals compete for faster-access space.
        forecast_used=Counter(effective_inventory)
        for future in sorted(profile,key=lambda p:(-p['demand'],-SIZES.index(p['sku']['sizeEnvelope']),p['sku']['id'])):
            if future['demand']<=demand+1e-9:continue
            candidates=[b for b in layout['bins'] if b['id'] in costs
                        and not slot_checks(future['sku'],b,1,effective_inventory,distances)[1]
                        and not (avoid and b.get('aisleId')==avoid)
                        and not (source and (b['id']==source['id'] or b['accessNodeId'] not in relocation))]
            remaining=future['quantity']
            for b in sorted(candidates,key=lambda b:(all_effort[b['id']],b['id'])):
                amount=min(remaining,max(0,b['maxCapacityUnits']-forecast_used[b['id']]))
                protected[b['id']].extend([future['demand']]*amount)
                forecast_used[b['id']]+=amount;remaining-=amount
                if not remaining:break
        unprotected=[b for b in eligible if b['maxCapacityUnits']-forecast_used[b['id']]>=plan['quantity']]
        target=min(all_effort[b['id']] for b in unprotected or eligible)
    ranked, rejected = [], []
    for bin_ in layout["bins"]:
        id_, node, zone = bin_["id"], bin_["accessNodeId"], bin_["zoneId"]
        passed, failed, reason = slot_checks(sku, bin_, plan["quantity"], effective_inventory, distances)
        if id_ not in costs:
            failed.append('PICK_JOURNEY_REACHABLE')
            reason=f'{reason} No open pick journey from and back to its dock.'.strip()
        if avoid and bin_.get("aisleId") == avoid and "DISPATCH_REACHABLE" in passed:
            passed.remove("DISPATCH_REACHABLE")
            failed.append("DISPATCH_REACHABLE")
            reason = f"{reason} Aisle {avoid} is blocked.".strip()
        if source and (id_ == source["id"] or node not in relocation):
            failed.append("RELOCATION_REACHABLE")
            reason = f"{reason} Choose a different reachable destination.".strip()
        if failed:
            rejected.append({"binId": id_, "trace": trace(passed, failed, reason)})
            continue
        components = {"w": weights.get(zone, 0.5), "demandDistancePenalty": 0.35 * demand * distances[node] / scale,
                      "pressurePenalty": 0.2 * pressure.get(zone, 0),
                      "relocationPenalty": 0.15 * min(1, relocation.get(node, 0) / scale)}
        components["shelfHandlingPenalty"] = 0.1 * (1 + demand) * min(1, handling_seconds(bin_) / 30)
        if target is not None:
            displaced=max(0,plan['quantity']+len(protected[id_])-(bin_['maxCapacityUnits']-effective_inventory[id_]))
            displaced_demands=sorted(protected[id_])[:displaced]
            components['futureDemandPenalty']=.6*sum(q-demand for q in displaced_demands)/plan['quantity']
            components['demandDistancePenalty']=.35*demand*(costs[id_]/speed)/effort_scale
        score = components["w"] - sum(value for key, value in components.items() if key != "w")
        policy_reason=(f' Forecast demand {demand:.3f}, priority {priority:.3f}; actual pick round trip {costs[id_]:g}m, higher-demand forecast claims {len(protected[id_])} units. Faster-access capacity is prioritised only when forecast goods need it.' if target is not None else '')
        ranked.append({"binId": id_, "zoneId": zone, "score": score, "components": components,
                       'storage':{'demand':demand,'priority':priority,'pickRoundTripMeters':costs[id_],'targetAccessSeconds':target,'forecastProtectedUnits':len(protected[id_])},
                       "exploredRandomly": False,
                       "trace": trace(passed, [], f"Zone {zone}, shelf {bin_.get('shelfNumber', 'unassigned')} scored {score:.3f}; shelf service {handling_seconds(bin_):g}s included with demand, travel, traffic and move costs."+policy_reason)})
    ranked.sort(key=lambda item: (-item["score"], item["binId"]))
    return {"recommendation": ranked[0] if ranked else None, "ranked": ranked, "rejected": rejected}


OCCASION_PATTERNS = {
    'christmas': r'christmas|boxing day',
    'new_year': r'new.year',
    'vesak': r'vesak',
    'eid': r'eid|fitr|ramazan|ramadan|hadji|adha',
    'diwali': r'deepa?[vw]ali|di[wv]ali',
    'easter': r'easter|good friday',
    'valentines': r'valentine',
    'eleven_eleven': r'11[./-]11|singles.?day',
    'black_friday': r'black friday',
}


def occasion_tags(name):
    return {tag for tag, pattern in OCCASION_PATTERNS.items() if re.search(pattern, name, re.I)}


@lru_cache(maxsize=8)
def public_holidays(year, time_bucket):
    try:
        with urlopen(f"https://date.nager.at/api/v3/PublicHolidays/{year}/LK", timeout=3) as response:
            rows = json.load(response)
            rows = [r for r in rows if r.get("global", True) and "Public" in r.get("types", ["Public"])]
            if rows:
                return rows
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    return json.loads(FALLBACK.read_text(encoding="utf-8-sig")) if year == 2026 else []


DEFAULT_SEASONAL_MULTIPLIER = 1.8


def seasonal_events(day):
    end = day + timedelta(days=30)
    events = []
    for year in {day.year, end.year}:
        for row in public_holidays(year, int(time.time()) // 600):
            try:
                when, name = date.fromisoformat(row["date"]), row["name"]
                if not isinstance(name, str) or not day <= when <= end:
                    continue
            except (KeyError, TypeError, ValueError):
                continue
            occasions = occasion_tags(name)
            occasion = next(iter(sorted(occasions)), None)
            events.append({"seasonTag": "holidays", "multiplier": DEFAULT_SEASONAL_MULTIPLIER,
                           "date": when.isoformat(), "occasion": occasion})
            for tag, pattern in (
                ("year_end", r"christmas|boxing day|new year"),
                ("festive", r"christmas|pongal|sinhala.*tamil.*new year|vesak|deepa?[vw]ali|di[wv]ali|eid|fitr|ramazan|ramadan|hadji|adha"),
                *OCCASION_PATTERNS.items(),
            ):
                if re.search(pattern, name, re.I):
                    events.append({"seasonTag": tag, "multiplier": DEFAULT_SEASONAL_MULTIPLIER, "date": when.isoformat(), 'occasion':occasion})
        november_first = date(year, 11, 1)
        black_friday = november_first + timedelta(days=(4 - november_first.weekday()) % 7 + 21)
        for tag, when in (('eleven_eleven', date(year, 11, 11)),
                          ('black_friday', black_friday), ('valentines', date(year, 2, 14))):
            if day <= when <= end:
                events.append({"seasonTag": tag, "multiplier": DEFAULT_SEASONAL_MULTIPLIER,
                               "date": when.isoformat(), "occasion": tag})
    return events


def demand_for(sku, events, day):
    last = day + timedelta(days=30)
    name=sku.get('name','')
    ai_tags = set(sku.get('aiEventTags', [])) if sku.get('aiTaggingName') == name else set()
    occasions = occasion_tags(name) | (ai_tags & OCCASION_PATTERNS.keys())
    saved_tags = sku.get('seasonTags', [])
    if 'aiTaggingName' in sku and sku['aiTaggingName'] != name:
        saved_tags = sku.get('aiBaseSeasonTags', [])
    tags=set(saved_tags)|ai_tags|occasions
    if ai_tags & {'christmas', 'new_year'}:
        tags.update(('festive', 'year_end'))
    if ai_tags & {'vesak', 'eid', 'diwali', 'easter', 'valentines', 'holidays'}:
        tags.add('festive')
    if 'new_year' in occasions:tags.add('year_end')
    def matches(event):
        event_occasions = ({event['occasion']} if event.get('occasion')
                           else occasion_tags(event.get('name', '')))
        if event['seasonTag'] in OCCASION_PATTERNS:
            event_occasions.add(event['seasonTag'])
        if event['seasonTag'] not in tags and not (ai_tags & event_occasions):
            return False
        return not occasions or not event_occasions or bool(occasions & event_occasions)
    factors = [1+(e["multiplier"]-1)*(1-(date.fromisoformat(e['date'])-day).days/30)
               for e in events if matches(e)
               and day <= date.fromisoformat(e["date"]) <= last]
    return min(1, sku["expectedDemand"] * max([1] + factors))


def learned_weights(old, picks):
    counts = Counter(row["sku_id"] for row in picks)
    zones = Counter((row["sku_id"], row["completed_zone"]) for row in picks)
    seconds = Counter()
    for row in picks:
        seconds[row["sku_id"], row["completed_zone"]] += (row["travel_ms"] + row["wait_ms"]) / 1000
    result = {}
    for sku_id in sorted(old.keys() | counts.keys()):
        result[sku_id] = {}
        for zone in ZONES:
            key = sku_id, zone
            share = zones[key] / counts[sku_id] if counts[sku_id] else 0
            cost = seconds[key] / zones[key] / 60 if zones[key] else 0
            result[sku_id][zone] = round(min(1, 0.9 * old.get(sku_id, {}).get(zone, 0.5) + 0.25 * share / (1 + cost)), 4)
    return result


def learned_weights_for_skus(old, confirmed_stops, travel_ms, wait_ms):
    result = {sku_id: dict(zone_weights) for sku_id, zone_weights in old.items()}
    if not confirmed_stops:
        return result
    counts = Counter(stop["sku_id"] for stop in confirmed_stops)
    zones = Counter((stop["sku_id"], stop["zone_id"]) for stop in confirmed_stops)
    per_stop_seconds = max(0, (travel_ms or 0) + (wait_ms or 0)) / 1000 / len(confirmed_stops)
    for sku_id in sorted(counts.keys()):
        prior = old.get(sku_id, {})
        updated = {}
        for zone in ZONES:
            key = (sku_id, zone)
            share = zones[key] / counts[sku_id]
            cost = (per_stop_seconds / 60) if zones[key] else 0
            raw = 0.9 * prior.get(zone, 0.5) + 0.25 * share / (1 + cost)
            updated[zone] = round(min(1.0, max(0.0, raw)), 4)
        result[sku_id] = updated
    return result

