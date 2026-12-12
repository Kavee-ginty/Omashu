from .db import Error


def handling_seconds(bin_):
    return bin_.get("handlingSeconds") or 0


def allows_handling(sku, bin_):
    return bin_.get("allowedHandlingUnits") is None or sku["handlingUnit"] in bin_["allowedHandlingUnits"]


def validate_shelves(layout, previous=None):
    racks, positions = {}, set()
    old = {b["id"]: b for b in (previous or {}).get("bins", [])}
    new_ids = {b["id"] for b in layout["bins"]}
    if any(b.get("rackId") and b["id"] not in new_ids for b in old.values()):
        raise Error(409, "SHELF_HISTORY_PROTECTED", "Restrict existing shelves instead of deleting their location history.")
    for b in layout["bins"]:
        fields = ("rackId", "rackNumber", "shelfNumber")
        supplied = [b.get(key) is not None for key in fields]
        if any(supplied) and not all(supplied):
            raise Error(400, "INVALID_SHELF", "Rack ID, rack number and shelf number must be supplied together.")
        if old.get(b["id"], {}).get("rackId"):
            if any(old[b["id"]].get(key) != b.get(key) for key in fields):
                raise Error(409, "SHELF_IDENTITY_CHANGED", "Existing shelf identities cannot be relabelled.")
        if not all(supplied):
            continue
        key = (b["rackId"], b["shelfNumber"])
        if key in positions:
            raise Error(400, "DUPLICATE_SHELF", "Shelf numbers must be unique within a rack.")
        positions.add(key)
        footprint = tuple(b[key] for key in ("rackNumber", "aisleId", "zoneId", "accessNodeId", "x", "y"))
        if b["rackId"] in racks and racks[b["rackId"]] != footprint:
            raise Error(400, "INVALID_RACK", "All shelves of a rack must share its number, aisle, access and position.")
        racks[b["rackId"]] = footprint
    numbers = set()
    for rack_id, footprint in racks.items():
        key = (footprint[1], footprint[0])
        if key in numbers:
            raise Error(400, "DUPLICATE_RACK", "Rack numbers must be unique within an aisle.")
        numbers.add(key)
