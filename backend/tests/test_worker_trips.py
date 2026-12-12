from datetime import datetime, timezone, timedelta
from uuid import uuid4
import pytest
from test_batch_execution import _make_exec_client, _seed_sku
from omashu.warehouse import try_dispatch_queued_work
from omashu.engine import route_batch_stops


def staged(capacity=10, quantities=(2,3), units=('item','item')):
    client,db,_,(worker,_),sup,(wrk,_) = _make_exec_client()
    for i,unit in enumerate(units):
        _seed_sku(client,sup,f'TRIP-{i}',f'Trip item {i}',f'TRIP-BAR-{i}',size_envelope='S')
        db.skus[-1]['item']['handlingUnit']=unit
    manifest=client.post('/api/intake/manifests',json={'label':'Trip test','cartCapacity':capacity},headers=sup).json()['manifest']
    for i,qty in enumerate(quantities):
        cart=next(c for c in db.sort_carts if c['zone_id']==f'Z{i+1}')
        cart['status']='READY'
        db.sort_cart_items.append({'id':100+i,'cart_id':cart['id'],'sku_id':f'TRIP-{i}','target_bin_id':f'A{1+i*2}-B01','quantity':qty,'trace':{},'scanned_at':datetime.now(timezone.utc)})
    return client,db,sup,wrk,manifest


def test_compatible_multizone_carts_share_a_bounded_trip_and_complete_together():
    client,db,sup,wrk,_=staged()
    tasks=try_dispatch_queued_work(db,db.warehouse_state)
    assert len(tasks)==1
    task=tasks[0]
    assert len(task['stops'])==2, 'Both zones should be carried on one trip'
    assert task['route']['loadUnits']==5
    assert task['route']['loadCapacity']==10
    assert len(task['route']['cartIds'])==2
    assert not db.inventory, 'Dispatch must not confirm any stock'
    r=client.post(f"/api/tasks/{task['id']}/actions",json={'action':'start'},headers={**wrk,'Idempotency-Key':'trip-start'})
    assert r.status_code==200,r.text
    for i,stop in enumerate(task['stops']):
        r=client.post(f"/api/tasks/{task['id']}/stops/{stop['id']}/confirm",headers={**wrk,'Idempotency-Key':f'trip-stop-{i}'})
        assert r.status_code==200,r.text
    r=client.post(f"/api/tasks/{task['id']}/complete",headers=wrk)
    assert r.status_code==200,r.text
    assert all(c['status']=='COMPLETED' for c in db.sort_carts if c['id'] in task['route']['cartIds'])
    assert sum(row['quantity'] for row in db.inventory)==5


@pytest.mark.parametrize('capacity,units',[(4,('item','item')),(10,('item','pallet'))])
def test_capacity_or_incompatible_handling_keeps_carts_separate(capacity,units):
    _,db,_,_,_=staged(capacity=capacity,quantities=(3,3),units=units)
    tasks=try_dispatch_queued_work(db,db.warehouse_state)
    assert len(tasks)==1
    assert len(tasks[0]['stops'])==1
    assert sum(c['status']=='READY' for c in db.sort_carts)==1


def test_cancel_unstarted_combined_trip_releases_every_linked_cart_without_stock_change():
    client,db,sup,_,_=staged()
    task=try_dispatch_queued_work(db,db.warehouse_state)[0]
    assert len(task['stops'])==2
    db.app_users[1]['available']=False
    r=client.post(f"/api/tasks/{task['id']}/cancel",headers=sup)
    assert r.status_code==200,r.text
    assert all(c['status']=='READY' and c['task_id'] is None for c in db.sort_carts if c['id'] in task['route']['cartIds'])
    assert not db.inventory


def test_route_contains_continuous_stop_legs_and_one_final_return():
    _,db,_,_,_=staged()
    route=route_batch_stops(db.warehouse_state,'RECEIVING',['A1-B01','A3-B01'])
    assert len(route.get('legs',[]))==2
    assert route['legs'][1]['pathNodeIds'][0]==route['legs'][0]['pathNodeIds'][-1]
    assert route['returnPathNodeIds'][0]==route['legs'][-1]['pathNodeIds'][-1]
    assert route['returnPathNodeIds'][-1]=='RECEIVING'
    assert all('RECEIVING' not in leg['pathNodeIds'][1:] for leg in route['legs'])


def test_scan_over_cart_capacity_is_rejected_before_reserving_stock():
    client,db,_,_,sup,_ = _make_exec_client()
    _seed_sku(client,sup,'BIG-SCAN','Large scan','BIG-SCAN',size_envelope='S')
    manifest=client.post('/api/intake/manifests',json={'label':'Bounded','cartCapacity':4},headers=sup).json()['manifest']
    r=client.post(f"/api/intake/manifests/{manifest['id']}/scan",json={'barcode':'BIG-SCAN','quantity':5},headers=sup)
    assert r.status_code==409
    assert r.json()['error']['code']=='LOAD_CAPACITY_EXCEEDED'
    assert not db.sort_cart_items

@pytest.mark.parametrize('worker_available', [True, False])
def test_releasing_one_cart_leaves_other_lanes_staged(worker_available):
    client,db,sup,_,_=staged(quantities=(2,3,4), units=('item','item','item'))
    for cart in db.sort_carts: cart['status']='FILLING'
    db.app_users[1]['available'] = worker_available
    lead = next(c for c in db.sort_carts if c['zone_id'] == 'Z2')
    others = [dict(c) for c in db.sort_carts if c['id'] != lead['id']]
    items = [dict(item) for item in db.sort_cart_items]
    headers = {**sup, 'Idempotency-Key': 'release-one-lane'}
    url = f"/api/intake/carts/{lead['id']}/dispatch"
    r=client.post(url,headers=headers)
    assert r.status_code==200,r.text
    result = r.json()
    assert result['cart']['status'] == ('DISPATCHED' if worker_available else 'READY')
    assert result['nextCart']['zoneId'] == 'Z2'
    assert result['nextCart']['cartNumber'] == 2
    for before in others:
        assert next(c for c in db.sort_carts if c['id'] == before['id']) == before
    assert db.sort_cart_items == items
    assert not db.inventory
    assert len(result['dispatchedTasks']) == int(worker_available)
    if worker_available:
        task = result['dispatchedTasks'][0]
        assert task['route']['cartIds'] == [lead['id']]
        assert task['route']['loadUnits'] == 3
        assert len(task['stops']) == 1
    queue = client.get('/api/work-queue', headers=sup).json()
    assert sum(trip['units'] for trip in queue) == (0 if worker_available else 3)
    count = len(db.sort_carts)
    retry = client.post(url, headers=headers)
    assert retry.status_code == 200, retry.text
    assert retry.json() == result
    assert len(db.sort_carts) == count
    assert len(db.tasks) == int(worker_available)


def test_separately_released_carts_can_share_a_trip_without_collecting_an_unreleased_lane():
    client,db,sup,_,_=staged(quantities=(2,3,4), units=('item','item','item'))
    for cart in db.sort_carts: cart['status']='FILLING'
    db.app_users[1]['available'] = False
    for zone in ['Z1', 'Z2']:
        cart = next(c for c in db.sort_carts if c['zone_id'] == zone and c['cart_number'] == 1)
        client.post(f"/api/intake/carts/{cart['id']}/dispatch", headers=sup).raise_for_status()
    db.app_users[1]['available'] = True
    task = try_dispatch_queued_work(db,db.warehouse_state)[0]
    assert task['route']['loadUnits'] == 5
    assert len(task['route']['cartIds']) == 2
    remaining = next(c for c in db.sort_carts if c['zone_id'] == 'Z3')
    assert remaining['status'] == 'FILLING' and remaining['task_id'] is None
    assert not db.inventory


@pytest.mark.parametrize('restriction', ['capacity', 'closed_shelf', 'handling'])
def test_releasing_ineligible_cart_cannot_release_another_lane_instead(restriction):
    client,db,sup,_,_=staged()
    for cart in db.sort_carts: cart['status']='FILLING'
    cart = next(c for c in db.sort_carts if c['zone_id'] == 'Z1')
    item = next(i for i in db.sort_cart_items if i['cart_id'] == cart['id'])
    bin_ = next(b for b in db.warehouse_state['layout']['bins'] if b['id'] == item['target_bin_id'])
    if restriction == 'capacity': item['quantity'] = 11
    elif restriction == 'closed_shelf': bin_['status'] = 'RESTRICTED'
    else: bin_['allowedHandlingUnits'] = ['pallet']
    before = [dict(c) for c in db.sort_carts]
    response = client.post(f"/api/intake/carts/{cart['id']}/dispatch", headers=sup)
    assert response.status_code == 409, response.text
    assert response.json()['error']['code'] == 'INELIGIBLE_LOAD'
    assert db.sort_carts == before
    assert not db.tasks and not db.inventory


@pytest.fixture
def scan_in_first_lane(monkeypatch):
    from omashu import warehouse
    recommend = warehouse.recommend_storage
    def rank_first_lane(*args, **kwargs):
        result = recommend(*args, **kwargs)
        return {**result, 'ranked': [r for r in result['ranked'] if r['zoneId'] == 'Z1']}
    monkeypatch.setattr(warehouse, 'recommend_storage', rank_first_lane)


def test_scan_does_not_release_partial_carts_when_cross_lane_total_reaches_capacity(scan_in_first_lane):
    client,db,sup,_,manifest=staged(capacity=10, quantities=(2,3,4), units=('item','item','item'))
    for cart in db.sort_carts: cart['status']='FILLING'
    for worker in db.app_users[1:]: worker['available'] = False
    # Keep the scan in Z1; this makes all lanes total exactly ten units.
    response = client.post(f"/api/intake/manifests/{manifest['id']}/scan", json={'barcode':'TRIP-BAR-0','quantity':1}, headers=sup)
    assert response.status_code == 200, response.text
    assert response.json().get('rolledOverCart') is None
    assert all(c['status'] == 'FILLING' for c in db.sort_carts)
    assert not db.tasks and not db.inventory


def test_full_cart_rollover_leaves_other_partial_lanes_staged(scan_in_first_lane):
    client,db,sup,_,manifest=staged(capacity=10, quantities=(2,3,4), units=('item','item','item'))
    for cart in db.sort_carts: cart['status']='FILLING'
    response = client.post(f"/api/intake/manifests/{manifest['id']}/scan", json={'barcode':'TRIP-BAR-0','quantity':8}, headers=sup)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result['rolledOverCart']['totalUnits'] == 10
    assert result['cart']['totalUnits'] == 0
    for zone in ['Z2','Z3']:
        cart = next(c for c in db.sort_carts if c['zone_id'] == zone)
        assert cart['status'] == 'FILLING' and cart['task_id'] is None
    assert len(db.tasks) == 1
    assert db.tasks[0]['route']['loadUnits'] == 10
    assert not db.inventory


def test_scan_rotates_cart_before_a_valid_quantity_would_overflow_it():
    client,db,_,_,sup,_=_make_exec_client()
    _seed_sku(client,sup,'BOUNDED','Bounded item','BOUNDED',size_envelope='S')
    manifest=client.post('/api/intake/manifests',json={'label':'Bounded','cartCapacity':4},headers=sup).json()['manifest']
    # Pin ranking to a single eligible target so both scans use the same staging lane.
    db.warehouse_state['layout']['bins']=db.warehouse_state['layout']['bins'][:1]
    for qty in [3,2]:
        r=client.post(f"/api/intake/manifests/{manifest['id']}/scan",json={'barcode':'BOUNDED','quantity':qty},headers=sup)
        assert r.status_code==200,r.text
    totals={}
    for item in db.sort_cart_items: totals[item['cart_id']]=totals.get(item['cart_id'],0)+item['quantity']
    assert max(totals.values())<=4


def test_worker_queue_preview_includes_unassigned_multizone_trip_without_mutating_it():
    client,db,_,wrk,_=staged()
    r=client.get('/api/work-queue',headers=wrk)
    assert r.status_code==200,r.text
    trips=r.json()
    assert len(trips)==1
    assert trips[0]['units']==5 and trips[0]['stopCount']==2 and trips[0]['zones']==['Z1','Z2']
    assert not db.tasks

def test_returning_trip_replan_preserves_original_dock_when_no_stops_remain():
    _,db,_,_,_=staged()
    route=route_batch_stops(db.warehouse_state,'MID_A3',[],return_node='RECEIVING')
    assert route['pathNodeIds'][-1]=='RECEIVING'
    assert route['returnPathNodeIds'][0]=='MID_A3'
    assert route['returnNodeId']=='RECEIVING'

def test_scans_with_different_handling_units_do_not_share_a_cart():
    client,db,_,_,sup,_=_make_exec_client()
    for code in ['UNIT-A','UNIT-B']:
        _seed_sku(client,sup,code,code,code,size_envelope='S')
    db.skus[-1]['item']['handlingUnit']='pallet'
    db.warehouse_state['layout']['bins']=db.warehouse_state['layout']['bins'][:1]
    manifest=client.post('/api/intake/manifests',json={'label':'Handling','cartCapacity':10},headers=sup).json()['manifest']
    ids=[]
    for code in ['UNIT-A','UNIT-B']:
        r=client.post(f"/api/intake/manifests/{manifest['id']}/scan",json={'barcode':code,'quantity':1},headers=sup)
        assert r.status_code==200,r.text
        ids.append(r.json()['item']['id'])
    assert len({i['cart_id'] for i in db.sort_cart_items if str(i['id']) in ids})==2


def test_partial_putaway_cannot_cancel_and_drop_the_remaining_cart():
    client,db,sup,wrk,_=staged()
    task=try_dispatch_queued_work(db,db.warehouse_state)[0]
    client.post(f"/api/tasks/{task['id']}/actions",json={'action':'start'},headers={**wrk,'Idempotency-Key':'partial-start'}).raise_for_status()
    client.post(f"/api/tasks/{task['id']}/stops/{task['stops'][0]['id']}/confirm",headers={**wrk,'Idempotency-Key':'partial-stop'}).raise_for_status()
    before=sum(r['quantity'] for r in db.inventory)
    response=client.post(f"/api/tasks/{task['id']}/cancel",headers=sup)
    assert response.status_code==409
    assert response.json()['error']['code']=='UNRESOLVED_PUTAWAY'
    assert all(c['status']=='DISPATCHED' for c in db.sort_carts if c['id'] in task['route']['cartIds'])
    assert sum(r['quantity'] for r in db.inventory)==before
    assert next(t for t in db.tasks if t['id']==task['id'])['status']=='started'


def test_blocked_putaway_stops_cannot_be_silently_completed():
    client,db,_,wrk,_=staged()
    task=try_dispatch_queued_work(db,db.warehouse_state)[0]
    client.post(f"/api/tasks/{task['id']}/actions",json={'action':'start'},headers={**wrk,'Idempotency-Key':'blocked-start'}).raise_for_status()
    for stop in db.task_stops: stop['status']='BLOCKED'
    response=client.post(f"/api/tasks/{task['id']}/complete",headers=wrk)
    assert response.status_code==409
    assert all(c['status']=='DISPATCHED' for c in db.sort_carts if c['id'] in task['route']['cartIds'])
    assert not db.inventory

def test_supervisor_can_retry_a_previously_blocked_putaway_stop():
    from omashu.warehouse import _reroute_batch_task
    client,db,sup,wrk,_=staged()
    task=try_dispatch_queued_work(db,db.warehouse_state)[0]
    row=next(t for t in db.tasks if t['id']==task['id'])
    db.task_stops[0]['status']='BLOCKED'
    _reroute_batch_task(db,db.warehouse_state,row,{},db.app_users[0],calendar=lambda _day: [])
    assert db.task_stops[0]['status']=='PENDING'
    assert next(t for t in db.tasks if t['id']==task['id'])['route']['cartIds']==task['route']['cartIds']


def test_shelf_confirmation_applies_all_listed_products_once():
    client, db, sup, wrk, _ = staged()
    for item in db.sort_cart_items: item['target_bin_id'] = 'A1-B01'
    task = try_dispatch_queued_work(db, db.warehouse_state)[0]
    client.post(f"/api/tasks/{task['id']}/actions", json={'action':'start'}, headers={**wrk,'Idempotency-Key':'shelf-start'}).raise_for_status()
    ids = [s['id'] for s in task['stops']]
    url = f"/api/tasks/{task['id']}/stops/{ids[0]}/confirm-shelf"
    mismatch = client.post(url,json=ids[:1],headers=wrk)
    assert mismatch.status_code == 409
    assert not db.inventory
    for _ in range(2):
        response=client.post(url,json=ids,headers={**wrk,'Idempotency-Key':'shelf-confirm'})
        assert response.status_code==200,response.text
    assert all(s['status']=='CONFIRMED' for s in db.task_stops)
    assert sum(r['quantity'] for r in db.inventory)==5
    client.post(f"/api/tasks/{task['id']}/complete",headers=wrk).raise_for_status()
    order=client.post('/api/orders',json={'orderRef':'SHELF-PICK','lines':[{'skuId':'TRIP-0','quantity':1},{'skuId':'TRIP-1','quantity':1}]},headers={**sup,'Idempotency-Key':'shelf-pick-order'})
    assert order.status_code==201,order.text
    pick=next(t for t in db.tasks if t['kind']=='pick')
    client.post(f"/api/tasks/{pick['id']}/actions",json={'action':'start'},headers={**wrk,'Idempotency-Key':'shelf-pick-start'}).raise_for_status()
    pick_ids=[s['id'] for s in db.task_stops if s['task_id']==pick['id']]
    response=client.post(f"/api/tasks/{pick['id']}/stops/{pick_ids[0]}/confirm-shelf",json=pick_ids,headers=wrk)
    assert response.status_code==200,response.text
    assert sum(r['quantity'] for r in db.inventory)==3


def test_shelf_confirmation_leaves_other_shelves_pending():
    client,db,_,wrk,_=staged()
    task=try_dispatch_queued_work(db,db.warehouse_state)[0]
    client.post(f"/api/tasks/{task['id']}/actions",json={'action':'start'},headers={**wrk,'Idempotency-Key':'different-shelf-start'}).raise_for_status()
    first=task['stops'][0]['id']
    response=client.post(f"/api/tasks/{task['id']}/stops/{first}/confirm-shelf",json=[first],headers=wrk)
    assert response.status_code==200,response.text
    assert [s['status'] for s in db.task_stops]==['CONFIRMED','PENDING']


def test_rack_arrival_is_persisted_without_confirming_inventory():
    client,db,sup,wrk,_=staged()
    task=try_dispatch_queued_work(db,db.warehouse_state)[0]
    task=client.post(f"/api/tasks/{task['id']}/actions",json={'action':'start'},headers={**wrk,'Idempotency-Key':'progress-start'}).json()['task']
    stop=task['stops'][0]
    body=dict(kind='arrive_rack',stopId=stop['id'],routeVersion=task['route']['progressVersion'],sequence=1)
    result=client.post(f"/api/tasks/{task['id']}/progress",json=body,headers={**wrk,'Idempotency-Key':'arrival-proof'})
    assert result.status_code==200,result.text
    assert not db.inventory
    assert all(s['status']=='PENDING' for s in db.task_stops)
    assert result.json()['currentNodeId']==result.json()['route']['progress']['checkpointId']
    replay=client.post(f"/api/tasks/{task['id']}/progress",json=body,headers={**wrk,'Idempotency-Key':'arrival-proof'})
    assert replay.json()==result.json()
    assert not db.inventory


def test_unmapped_section_clear_cannot_move_progress_or_stock():
    client,db,sup,wrk,_=staged()
    task=try_dispatch_queued_work(db,db.warehouse_state)[0]
    task=client.post(f"/api/tasks/{task['id']}/actions",json={'action':'start'},headers={**wrk,'Idempotency-Key':'exit-start'}).json()['task']
    before=next(t for t in db.tasks if t['id']==task['id'])['current_node_id']
    result=client.post(f"/api/tasks/{task['id']}/progress",json=dict(kind='section_clear',checkpointId=task['route']['pathNodeIds'][-1],routeVersion=task['route']['progressVersion'],sequence=1),headers={**wrk,'Idempotency-Key':'unmapped-exit'})
    assert result.status_code==409,result.text
    assert next(t for t in db.tasks if t['id']==task['id'])['current_node_id']==before
    assert not db.inventory
