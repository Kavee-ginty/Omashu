from collections import Counter, defaultdict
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
        leg = []
        while target != path[-1]:
            leg.append(target)
            target = parents[target]
        path.extend(reversed(leg))
    result = {"fromNodeId": origin, "revision": state["revision"], "pathNodeIds": path, "totalMeters": total,
              "trace": trace(["GRAPH_REACHABLE", "NO_CLOSED_SEGMENTS"], [],
                             f"Open route avoids aisle {avoid}." if avoid else "Shortest open route to the task location.")}
    if avoid:
        result["blockedAisleId"] = avoid
    return result


def slot_checks(sku, bin_, quantity, inventory, dispatch_distances):
    rules = {
        "BIN_OPEN": (bin_["status"] == "OPEN", "Bin is restricted."),
        f"FIT_{sku['sizeEnvelope']}_IN_{bin_['maxEnvelope']}": (fit(sku, bin_), "Item does not fit."),
        "BIN_CAPACITY": (inventory[bin_["id"]] + quantity <= bin_["maxCapacityUnits"], "Insufficient capacity."),
        "DISPATCH_REACHABLE": (bin_["accessNodeId"] in dispatch_distances, "No open route to Dispatch."),
    }
    passed = [rule for rule, (ok, _) in rules.items() if ok]
    failed = [rule for rule, (ok, _) in rules.items() if not ok]
    return passed, failed, " ".join(rules[rule][1] for rule in failed)


def rank(state, sku, inventory, pressure, weights, plan, demand):
    layout = state["layout"]
    distances, _ = shortest(layout, station(layout, "dispatch"))
    scale = max([1] + [distances.get(b["accessNodeId"], 0) for b in layout["bins"]])
    source = bin_for(layout, plan["fromBinId"]) if plan.get("fromBinId") else None
    relocation = shortest(layout, source["accessNodeId"])[0] if source else {}
    ranked, rejected = [], []
    for bin_ in layout["bins"]:
        id_, node, zone = bin_["id"], bin_["accessNodeId"], bin_["zoneId"]
        passed, failed, reason = slot_checks(sku, bin_, plan["quantity"], inventory, distances)
        if source and (id_ == source["id"] or node not in relocation):
            failed.append("RELOCATION_REACHABLE")
            reason = f"{reason} Choose a different reachable destination.".strip()
        if failed:
            rejected.append({"binId": id_, "trace": trace(passed, failed, reason)})
            continue
        components = {"w": weights.get(zone, 0.5), "demandDistancePenalty": 0.35 * demand * distances[node] / scale,
                      "pressurePenalty": 0.2 * pressure.get(zone, 0),
                      "relocationPenalty": 0.15 * min(1, relocation.get(node, 0) / scale)}
        score = components["w"] - sum(value for key, value in components.items() if key != "w")
        ranked.append({"binId": id_, "zoneId": zone, "score": score, "components": components,
                       "exploredRandomly": False,
                       "trace": trace(passed, [], f"Zone {zone} scored {score:.3f} after demand, travel, traffic and move costs.")})
    ranked.sort(key=lambda item: (-item["score"], item["binId"]))
    return {"recommendation": ranked[0] if ranked else None, "ranked": ranked, "rejected": rejected}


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
            for tag, pattern in (
                ("year_end", r"christmas|boxing day|new year'?s eve"),
                ("festive", r"christmas|pongal|sinhala.*tamil.*new year|vesak|deepa?[vw]ali|di[wv]ali|eid|fitr|ramazan|ramadan|hadji|adha"),
            ):
                if re.search(pattern, name, re.I):
                    events.append({"seasonTag": tag, "multiplier": 1.3, "date": when.isoformat()})
    return events


def demand_for(sku, events, day):
    last = day + timedelta(days=30)
    factors = [e["multiplier"] for e in events if e["seasonTag"] in sku.get("seasonTags", [])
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

