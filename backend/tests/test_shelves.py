from copy import deepcopy
import pytest
from test_batch_execution import _make_exec_client, _seed_sku


def inventory(db):
    return {(r["sku_id"],r["bin_id"]):r["quantity"] for r in db.inventory}


def setup_shelves():
    client, db, _, (worker, _), sup, (worker_headers, _) = _make_exec_client()
    old=client.get('/api/layout',headers=sup).json()
    original=deepcopy(old['layout']['bins'][0]); original.update(rackId='RACK-1',rackNumber=1,shelfNumber=1,handlingSeconds=8,maxCapacityUnits=10,maxEnvelope='XXL')
    upper={**original,'id':'SHELF-2','shelfNumber':2,'handlingSeconds':1,'allowedHandlingUnits':['item','carton'],'maxCapacityUnits':10}
    old['layout']['bins']=[original,upper]
    response=client.put('/api/layout',json=old,headers={**sup,'Idempotency-Key':'shelves-setup'})
    response.raise_for_status()
    return client,db,sup,worker_headers,original,upper


def test_full_putaway_and_pick_isolate_shelf_stock_and_confirmations():
    client,db,sup,worker,lower,upper=setup_shelves()
    _seed_sku(client,sup,'SHELF-SKU','Shelf product','SHELF-BARCODE',size_envelope='S')
    manifest=client.post('/api/intake/manifests',json={'label':'Shelf delivery','cartCapacity':25},headers=sup).json()['manifest']
    for _ in range(12):
        result=client.post(f"/api/intake/manifests/{manifest['id']}/scan",json={'barcode':'SHELF-BARCODE'},headers=sup)
        result.raise_for_status()
    assert not db.inventory
    response=client.post(f"/api/intake/manifests/{manifest['id']}/close",headers=sup);response.raise_for_status()
    tasks=client.get('/api/tasks',headers=worker).json();task=next(t for t in tasks if t['status']=='assigned')
    assert len(task['stops'])==2
    assert task['route']['orderedBinIds']==[lower['id'],upper['id']]
    client.post(f"/api/tasks/{task['id']}/actions",json={'action':'start'},headers={**worker,'Idempotency-Key':'put-start'}).raise_for_status()
    assert not db.inventory
    for index,stop in enumerate(task['stops']):
        path=f"/api/tasks/{task['id']}/stops/{stop['id']}/confirm"
        headers={**worker,'Idempotency-Key':f'put-confirm-{index}'}
        client.post(path,headers=headers).raise_for_status();before=deepcopy(inventory(db))
        client.post(path,headers=headers).raise_for_status();assert inventory(db)==before
    assert inventory(db)[('SHELF-SKU',upper['id'])]==10
    assert inventory(db)[('SHELF-SKU',lower['id'])]==2
    client.post(f"/api/tasks/{task['id']}/complete",headers=worker).raise_for_status()
    order=client.post('/api/orders',json={'orderRef':'SHELF-PICK','lines':[{'skuId':'SHELF-SKU','quantity':12}]},headers=sup)
    order.raise_for_status();assert sum(inventory(db).values())==12
    pick=next(t for t in client.get('/api/tasks',headers=worker).json() if t['kind']=='pick')
    assert len(pick['stops'])==2
    client.post(f"/api/tasks/{pick['id']}/actions",json={'action':'start'},headers={**worker,'Idempotency-Key':'pick-start'}).raise_for_status()
    for index,stop in enumerate(pick['stops']):
        before=deepcopy(inventory(db))
        client.post(f"/api/tasks/{pick['id']}/stops/{stop['id']}/confirm",headers={**worker,'Idempotency-Key':f'pick-{index}'}).raise_for_status()
        assert inventory(db)[('SHELF-SKU',stop['binId'])]==before[('SHELF-SKU',stop['binId'])]-stop['quantity']
    client.post(f"/api/tasks/{pick['id']}/complete",headers=worker).raise_for_status()
    assert sum(inventory(db).values())==0


def test_rejects_duplicate_or_changed_shelf_identity_and_inconsistent_geometry():
    client,db,sup,worker,lower,upper=setup_shelves()
    for index,patch in enumerate([{'shelfNumber':1},{'x':upper['x']+24},{'rackNumber':2}]):
        current=client.get('/api/layout',headers=sup).json();current['layout']['bins'][1].update(patch)
        r=client.put('/api/layout',json=current,headers={**sup,'Idempotency-Key':f'bad-layout-{index}'})
        assert r.status_code in (400,409),r.text


def test_rejects_capacity_reduction_below_reserved_inbound():
    client,db,sup,worker,lower,upper=setup_shelves()
    _seed_sku(client,sup,'RESERVED-SHELF','Reserved item','RESERVED-SHELF',size_envelope='S')
    manifest=client.post('/api/intake/manifests',json={'label':'Reserved shelf'},headers=sup).json()['manifest']
    client.post(f"/api/intake/manifests/{manifest['id']}/scan",json={'barcode':'RESERVED-SHELF','quantity':4},headers=sup).raise_for_status()
    current=client.get('/api/layout',headers=sup).json();current['layout']['bins'][1]['maxCapacityUnits']=3
    r=client.put('/api/layout',json=current,headers={**sup,'Idempotency-Key':'reduce-capacity'})
    assert r.status_code==409,r.text
