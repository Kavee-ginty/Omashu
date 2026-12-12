from collections import Counter

from test_intake_and_orders import _make_client


def test_sample_delivery_spreads_feasible_lanes_and_resumes_queued_putaway():
    client, db, _, (worker, other), supervisor, worker_headers = _make_client()
    worker_id = str(worker["id"])
    own_path = f"/api/workers/{worker_id}/availability"
    assert client.patch(own_path, json={"available": False}, headers=worker_headers).status_code == 200
    assert client.get(own_path, headers=worker_headers).json()["available"] is False
    other_path = f"/api/workers/{other['id']}/availability"
    assert client.get(other_path, headers=worker_headers).status_code == 403
    assert client.patch(other_path, json={"available": True}, headers=worker_headers).status_code == 403
    client.post("/api/layout/preset/daraz-500", headers=supervisor).raise_for_status()
    sku = client.post("/api/skus", json={"id": "SAMPLE-TEST", "name": "Sample carton",
        "barcode": "SAMPLE-TEST", "handlingUnit": "carton", "sizeEnvelope": "S"},
        headers={**supervisor, "Idempotency-Key": "sample-sku"})
    sku.raise_for_status()
    manifest = client.post("/api/intake/manifests", json={"label": "Sample delivery", "cartCapacity": 25},
                           headers=supervisor).json()["manifest"]
    counts = Counter()
    for _ in range(25):
        response = client.post(f"/api/intake/manifests/{manifest['id']}/scan",
            json={"barcode": "SAMPLE-TEST", "quantity": 1, "sample": True}, headers=supervisor)
        response.raise_for_status()
        directive = response.json()
        counts[directive["zoneId"]] += 1
        assert not directive["rankedTop3"][0]["trace"]["ruleChecksFailed"]
        assert "Sample package spread" in directive["rankedTop3"][0]["trace"]["reason"]
    assert sorted(counts.values()) == [8, 8, 9]
    closed = client.post(f"/api/intake/manifests/{manifest['id']}/close", headers=supervisor)
    closed.raise_for_status()
    assert closed.json()["dispatchedTasks"] == []
    assert len(closed.json()["carts"]) == 3
    assert client.get("/api/tasks", headers=worker_headers).json() == []
    resumed = client.patch(own_path, json={"available": True}, headers=worker_headers)
    resumed.raise_for_status()
    tasks = client.get("/api/tasks", headers=worker_headers).json()
    assert len(tasks) == 1
    assert tasks[0]["kind"] == "putaway"
    assert tasks[0]["status"] == "assigned"
    assert tasks[0]["stops"]
    assert tasks[0]["route"]["pathNodeIds"]
    assert sum(stop["quantity"] for stop in tasks[0]["stops"]) == 25
    assert len(tasks[0]['route']['cartIds']) == 3


def test_sample_scan_only_uses_eligible_lanes():
    client, db, _, _, supervisor, _ = _make_client()
    client.post("/api/layout/preset/daraz-500", headers=supervisor).raise_for_status()
    # Only Z3 has eligible bins. Sample spreading must keep all hard fit rules.
    for bin_ in db.warehouse_state["layout"]["bins"]:
        if bin_["zoneId"] != "Z3":
            bin_["status"] = "RESTRICTED"
    client.post("/api/skus", json={"id": "ONLY-Z3", "name": "Large sample",
        "barcode": "ONLY-Z3", "handlingUnit": "carton", "sizeEnvelope": "S"}, headers={**supervisor, "Idempotency-Key": "restricted-sku"}).raise_for_status()
    manifest = client.post("/api/intake/manifests", json={"label": "Restricted lanes"}, headers=supervisor).json()["manifest"]
    r = client.post(f"/api/intake/manifests/{manifest['id']}/scan",
        json={"barcode": "ONLY-Z3", "sample": True}, headers=supervisor)
    r.raise_for_status()
    assert r.json()["zoneId"] == "Z3"
