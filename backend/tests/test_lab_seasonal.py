from collections import Counter
from copy import deepcopy
from datetime import timedelta
from unittest.mock import patch
import time
import pytest
from fastapi.testclient import TestClient
from omashu.lab_api import LabStore, create_lab_app
from omashu.lab_seasonal import catalogue, calendar_events
from omashu.lab_simulation import create_session, command, tick, DAY, LAYOUTS
from omashu.lab_seasonal_comparison import compare
from omashu.db import Error


def config(layout='compact'):
    cargo={t:{s:1 for s in ('small','standard','bulky')} for t in ('everyday','christmas','new_year')}
    ids=[f'LAB-{61+t*9+s*3}' for t in range(3) for s in range(3)]
    return {'layout':layout,'load':'mixed','scenario':'normal','seed':42,'cargo':cargo,
            'calendar':{'christmas':{'enabled':True,'days':7},'new_year':{'enabled':True,'days':1}},
            'conditions':{'blockedAisle':False,'machineCrossing':False,'christmasNextWeek':False},
            'manifest':[{'skuId':s,'quantity':1,'draw':.2} for s in ids],'rushManifest':ids}


def finish(s, automatic=True):
    while s['phase'] not in ('complete','timeout'):tick(s,automatic=automatic,auto_dispatch=not automatic)


def test_calendar_theme_and_timing_are_inputs_to_shared_demand():
    from omashu.engine import demand_for
    c=config();events=calendar_events(c,DAY);skus=catalogue()
    assert demand_for(skus['LAB-70'],events,DAY)==pytest.approx(.484)
    assert demand_for(skus['LAB-79'],events,DAY)==pytest.approx(.532)
    assert demand_for(skus['LAB-61'],events,DAY)==.3
    c['calendar']['christmas']['days']=14
    assert demand_for(skus['LAB-70'],calendar_events(c,DAY),DAY)==pytest.approx(.428)


@pytest.mark.parametrize('days', [1,7,14])
@pytest.mark.parametrize('theme,sku_id,name', [('christmas','LAB-70','Christmas Day'),('new_year','LAB-79',"New Year's Day")])
def test_lab_and_operational_calendar_apply_the_same_eighty_percent_maximum(days, theme, sku_id, name):
    from omashu import engine
    c=config()
    c['calendar']={t:{'enabled':t==theme,'days':days} for t in ['christmas','new_year']}
    sku=catalogue()[sku_id]
    events=calendar_events(c,DAY)
    assert len(events)==1 and events[0]['multiplier']==1.8
    rows=[{'date':(DAY+timedelta(days=days)).isoformat(),'name':name}]
    with patch.object(engine,'public_holidays',return_value=rows):
        operational=engine.seasonal_events(DAY)
    lab_demand=engine.demand_for(sku,events,DAY)
    operational_demand=engine.demand_for({**sku,'seasonTags':[theme]},operational,DAY)
    assert lab_demand==pytest.approx(.3*(1+.8*(1-days/30)))
    assert lab_demand==pytest.approx(operational_demand)


def test_actual_lab_scan_uses_shared_uplift_in_cargo_and_legacy_scenarios():
    from omashu import engine
    from omashu.lab_simulation import scan
    cargo_state=create_session(config())
    legacy_state=create_session({'layout':'compact','load':'mixed','scenario':'seasonal_surge','seed':42,
        'manifest':[{'skuId':'LAB-03','quantity':1,'draw':.2}]})
    for state,sku_id in [(cargo_state,'LAB-70'),(legacy_state,'LAB-03')]:
        base=state['skus'][sku_id]['expectedDemand']
        decisions=[]
        recommend=engine.recommend_storage
        def record(*args,**kwargs):
            result=recommend(*args,**kwargs)
            decisions.append(result)
            return result
        with patch.object(engine,'recommend_storage',side_effect=record):
            assert scan(state,{'id':'UPLIFT-CHECK','skuId':sku_id,'quantity':1,'draw':.2})
        assert decisions[0]['recommendation']['storage']['demand']==pytest.approx(base*(1+.8*23/30))
        if state['config'].get('cargo'):
            assert state['placements'][-1]['demand']==pytest.approx(base*(1+.8*23/30))


@pytest.mark.parametrize('layout',LAYOUTS)
def test_custom_storing_waits_for_rush_and_retrieves_exact_units(layout):
    s=create_session(config(layout));command(s,{'action':'dock'});finish(s,automatic=False)
    assert s['phase']=='complete' and s['stats']['putaway']==9 and s['stats']['picked']==0
    assert not s['outboundStarted'] and len(s['placements'])==9
    for p in s['placements']:
        assert p['trace']['ruleChecksFailed']==[] and p['trace']['ruleChecksPassed']
        assert p['binId'] not in p['alternatives'] and p['reason']
    before=Counter({(r['skuId'],r['binId']):r['quantity'] for r in s['stock']})
    command(s,{'action':'rush'});finish(s)
    assert s['phase']=='complete' and s['stats']['picked']==9
    removed=Counter()
    for r in s['stock']:removed[r['skuId']]+=before[(r['skuId'],r['binId'])]-r['quantity']
    assert +removed==Counter(s['config']['rushManifest'])


def test_comparison_is_real_reproducible_and_same_orders_with_awareness_only():
    c=config();a=compare(c);b=compare(c)
    assert a['seasonal']==b['seasonal'] and a['configuration']==c
    assert '80% maximum uplift' in a['assumptions']['demand']
    assert all(e['multiplier']==1.8 for e in a['seasonal']['events'])
    aware,normal=a['seasonal']['runs']
    assert aware['workloadHash']==normal['workloadHash']
    assert all(r['picked']==9 and r['unfinished']==0 and r['outcome']=='complete' and r['meters']>0 for r in (aware,normal))
    assert next(p for p in aware['placements'] if p['theme']=='christmas')['demand'] > .3
    assert all(p['demand']==.3 for p in normal['placements'])
    assert compare(c,lambda:True) is None


def test_bad_manifest_and_over_ordering_rejected():
    c=config();c['cargo']['christmas']['small']=2
    with pytest.raises(Error):create_session(c)
    c=config();c['rushManifest']=['LAB-70']*2
    with pytest.raises(Error):create_session(c)


def test_api_validation_setup_lock_and_scoped_background_comparison(tmp_path):
    store=LabStore(tmp_path/'seasonal.sqlite');client=TestClient(create_lab_app(store))
    c=config();bad=deepcopy(c);bad['cargo']['christmas']['small']=-1
    assert client.post('/api/lab/sessions',json=bad).status_code==422
    bad=deepcopy(c);bad['manifest']=[]
    assert client.post('/api/lab/sessions',json=bad).status_code==422
    identity=client.post('/api/lab/sessions',json=c).json();base=f"/api/lab/sessions/{identity['id']}"
    headers={'Authorization':f"Bearer {identity['token']}"}
    assert client.post(base+'/seasonal-comparison').status_code==404
    dock=client.post(base+'/commands',headers=headers,json={'action':'dock','revision':0,'key':'dock-test-1'}).json()
    assert client.post(base+'/commands',headers=headers,json={'action':'configure','revision':dock['revision'],'key':'config-test-1','config':c}).status_code==409
    job=client.post(base+'/seasonal-comparison',headers=headers).json()
    deadline=time.monotonic()+30
    while time.monotonic()<deadline:
        status=client.get(base+'/benchmarks/'+job['id'],headers=headers).json()
        if status['status'] not in ('queued','running'):break
        time.sleep(.05)
    assert status['status']=='complete',status
    assert status['result']['configuration']['cargo']==c['cargo']
    assert status['result']['seasonal']['runs'][0]['picked']==9
    assert client.get('/health').json()['mode']=='isolated-lab'
    store.executor.shutdown(wait=True)


def test_unstorable_parcel_does_not_report_delivery_complete():
    c=config();c['cargo']={t:{s:0 for s in ('small','standard','bulky')} for t in ('everyday','christmas','new_year')}
    c['cargo']['christmas']['bulky']=1;c['manifest']=[{'skuId':'LAB-76','quantity':1}];c['rushManifest']=['LAB-76']
    state=create_session(c)
    for b in state['layout']['bins']:
        if b['maxEnvelope']=='L':
            used=sum(r['quantity'] for r in state['stock'] if r['binId']==b['id'])
            state['stock'].append({'skuId':'LAB-76','binId':b['id'],'quantity':b['maxCapacityUnits']-used})
    command(state,{'action':'dock'})
    for _ in range(60):tick(state,automatic=True)
    assert state['scanned']==len(c['manifest']) and state['parcels']
    assert state['phase']!='complete' and state['stats']['putaway']==0


def test_next_delivery_applies_new_cargo_without_rebuilding_warehouse_or_losing_stock():
    c=config();state=create_session(c);command(state,{'action':'dock'});finish(state)
    assert state['phase']=='complete'
    before_stock=deepcopy(state['stock']);before_weights=deepcopy(state['weights']);layout=state['layout'];tick_before=state['tick']
    next_config=deepcopy(c);next_config['cargo']['christmas']['small']+=1
    next_config['manifest'].append({'skuId':'LAB-70','quantity':1,'draw':.1})
    command(state,{'action':'delivery','config':next_config})
    assert state['layout'] is layout and state['tick']==tick_before
    assert state['stock']==before_stock and state['weights']==before_weights
    assert len(state['manifest'])==10 and state['config']['cargo']['christmas']['small']==2
    assert state['lorry']=='parked' and state['scanned']==0


def test_rush_lane_with_twelve_units_makes_repeat_trips_from_the_scored_dock():
    c=config();c['cargo']={t:{s:0 for s in ('small','standard','bulky')} for t in ('everyday','christmas','new_year')}
    c['cargo']['christmas']['small']=12;c['manifest']=[{'skuId':'LAB-70','quantity':1} for _ in range(12)];c['rushManifest']=['LAB-70']*12
    state=create_session(c)
    bins=[b for b in state['layout']['bins'] if b['zoneId']=='Z1'][-3:]
    for b in bins:state['stock'].append({'skuId':'LAB-70','binId':b['id'],'quantity':4})
    state.update(phase='complete',lorry='empty',scanned=12)
    command(state,{'action':'rush'})
    assert len(state['rushQueue'])+sum(len(v['items']) for v in state['vehicles'])==12
    by_id={b['id']:b for b in state['layout']['bins']}
    while state['phase'] not in ('complete','timeout'):
        for v in state['vehicles']:
            if v['kind']=='pick':assert sum(r['quantity'] for r in v['items'])+sum(r['quantity'] for r in v.get('cargo',[]))<=6
        tick(state,automatic=True)
    assert state['phase']=='complete' and state['stats']['picked']==12
    assert state['stats']['trips']==2 and not state['rushQueue']
