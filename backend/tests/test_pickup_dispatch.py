from copy import deepcopy
from math import inf
from unittest.mock import patch

from omashu.pickup_dispatch import pickup_batches
from omashu.lab_simulation import create_session, command, tick


def orders(positions):
    return [{'skuId':str(i),'binId':str(x),'quantity':1} for i,x in enumerate(positions)]


def line_cost(vehicle, items):
    points=[vehicle['home'],*(float(i['binId']) for i in items)]
    return 2*(max(points)-min(points))+4


def test_nearby_items_share_one_trip_even_with_spare_forklifts():
    items=orders([0,1,2]);vehicles=[{'id':'F1','home':-10},{'id':'F2','home':10},{'id':'F3','home':20}]
    saved=deepcopy((items,vehicles))
    plan=pickup_batches(items,vehicles,line_cost)
    assert len(plan)==1 and plan[0]['vehicleId']=='F2'
    assert sorted(plan[0]['indices'])==[0,1,2]
    assert (items,vehicles)==saved
    assert plan==pickup_batches(items,list(reversed(vehicles)),line_cost)


def test_extra_forklift_is_used_when_split_trips_have_lower_total_effort():
    items=orders([-100,100]);vehicles=[{'id':'F1','home':-90},{'id':'F2','home':90}]
    plan=pickup_batches(items,vehicles,line_cost)
    assert len(plan)==2
    assert sum(p['estimatedSeconds'] for p in plan)<min(line_cost(v,items) for v in vehicles)


def test_capacity_and_duplicate_units_are_preserved_in_a_large_queue():
    items=orders([0]*23);vehicles=[{'id':f'F{i}','home':i} for i in range(3)]
    plan=pickup_batches(items,vehicles,line_cost)
    assigned=[i for p in plan for i in p['indices']]
    assert len(assigned)==18 and len(set(assigned))==18
    assert all(0<len(p['indices'])<=6 for p in plan)


def test_unreachable_items_remain_unassigned_without_discarding_reachable_work():
    items=orders([0,100]);vehicles=[{'id':'F1','home':0}]
    def reachable(v,rows):return inf if any(i['binId']=='100' for i in rows) else line_cost(v,rows)
    assert pickup_batches(items,vehicles,reachable)[0]['indices']==[0]
    assert len(items)==2
    assert pickup_batches(items,[],line_cost)==[]


def test_same_shelf_never_reuses_another_skus_eligibility_result():
    items=[{'skuId':'fits','binId':'0','quantity':1},
           {'skuId':'does-not-fit','binId':'0','quantity':1}]
    def eligible(v,rows):return inf if any(r['skuId']=='does-not-fit' for r in rows) else 10
    plan=pickup_batches(items,[{'id':'F1','home':0}],eligible)
    assert plan[0]['indices']==[0]


def three_small_config():
    ids=['LAB-61','LAB-70','LAB-79']
    return dict(mode='pickup',layout='compact',cartCount=3,load='mixed',scenario='normal',seed=42,
        cargo={t:{'small':1,'standard':0,'bulky':0} for t in ['everyday','christmas','new_year']},
        calendar={'christmas':{'enabled':True,'days':7},'new_year':{'enabled':False,'days':14}},
        conditions={'blockedAisle':False,'machineCrossing':False,'christmasNextWeek':False},
        manifest=[{'skuId':i,'quantity':1,'draw':.2} for i in ids],rushManifest=ids)


def finish(state):
    while state['phase'] not in ('complete','timeout'):tick(state,automatic=True)
    assert state['phase']=='complete'


def test_three_nearby_cross_zone_packages_complete_in_one_safer_cheaper_trip():
    config=three_small_config();state=create_session(config)
    assert len({next(b['zoneId'] for b in state['layout']['bins'] if b['id']==r['binId']) for r in state['stock']})==3
    command(state,{'action':'rush'})
    assert sorted(len(v['items']) for v in state['vehicles'])==[0,0,3]
    finish(state)
    assert state['loaded']==state['stats']['picked']==3 and state['stats']['trips']==1
    assert state['stats']['conflictingEntryAttempts']==state['stats']['physicsGuardStops']==0
    assert all(r['quantity']==0 for r in state['stock'])
    assert any('CROSS_ZONE_PICKUP' in e['trace']['ruleChecksPassed'] for e in state['events'])
    # Compare measured motion with the original dispatcher on identical fleet/stock.
    legacy=create_session(config);bins={b['id']:b for b in legacy['layout']['bins']}
    def zones(items,vehicles,cost):
        return [dict(vehicleId=v['id'],indices=[i for i,r in enumerate(items) if bins[r['binId']]['zoneId']==v['zoneId']],estimatedSeconds=0) for v in vehicles]
    with patch('omashu.pickup_dispatch.pickup_batches',side_effect=zones):command(legacy,{'action':'rush'})
    finish(legacy)
    assert legacy['stats']['trips']==3
    assert state['stats']['meters']<legacy['stats']['meters'] and state['tick']<legacy['tick']


def test_restricted_shelf_cannot_be_assigned_and_queued_stock_is_not_lost():
    s=create_session(three_small_config())
    for b in s['layout']['bins']:b['status']='RESTRICTED'
    stock=deepcopy(s['stock']);command(s,{'action':'rush'})
    assert len(s['rushQueue'])==3 and not any(v['items'] for v in s['vehicles'])
    assert s['stock']==stock
    assert s['events'][-1]['trace']['ruleChecksFailed']==['OPEN_PICK_JOURNEY']
    for b in s['layout']['bins']:b['status']='OPEN'
    finish(s)
    assert s['loaded']==3


def test_separated_racks_use_two_forklifts_when_split_trips_cost_less():
    config=three_small_config();config['cargo']['new_year']['small']=0
    config['manifest']=config['manifest'][:2];config['rushManifest']=config['rushManifest'][:2]
    s=create_session(config)
    s['stock']=[{'skuId':'LAB-61','binId':'R01-S3','quantity':1},
                {'skuId':'LAB-70','binId':'R07-S3','quantity':1}]
    from omashu.lab_simulation import pickup_trip_estimator
    estimate=pickup_trip_estimator(s)
    one_trip=min(estimate(v,s['stock']) for v in s['vehicles'])
    plan=pickup_batches(s['stock'],s['vehicles'],estimate)
    assert len(plan)==2 and sum(p['estimatedSeconds'] for p in plan)<one_trip
    command(s,{'action':'rush'})
    assert sum(bool(v['items']) for v in s['vehicles'])==2
    finish(s)
    assert s['loaded']==2 and s['stats']['trips']==2


def test_stopped_footprint_blocks_assignment_before_any_route_scoring():
    from omashu.lab_simulation import pickup_trip_estimator
    s=create_session(three_small_config());before=deepcopy(s['stock'])
    with patch('omashu.lab_motion.stationary_edge_clear',return_value=False):
        assert pickup_batches(s['stock'],s['vehicles'],pickup_trip_estimator(s))==[]
    assert s['stock']==before and not s['reservations']
