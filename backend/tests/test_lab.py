from collections import Counter
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
import time

from fastapi.testclient import TestClient
import pytest

from omashu import engine
from omashu.lab_api import LabStore, create_lab_app
from omashu.lab_simulation import (LAYOUTS, SCENARIOS, build_layout, catalog, create_session,
                                   command, tick, pending, inventory, run_experiment)


def config(layout='reference', scenario='normal', count=12, seed=42):
    return {'layout':layout,'load':'mixed','scenario':scenario,'seed':seed,
            'manifest':[{'skuId':f'LAB-{(i+seed)%60+1:02d}','quantity':1} for i in range(count)]}


@pytest.mark.parametrize('layout',LAYOUTS)
def test_layout_graph_matches_art_and_reaches_every_shelf(layout):
    floor=build_layout(layout)
    reachable,_=engine.shortest(floor,engine.station(floor,'receiving'))
    assert all(b['accessNodeId'] in reachable for b in floor['bins'])
    by_id={n['id']:n for n in floor['nodes']}
    for edge in floor['segments']:
        a,b=by_id[edge['from']],by_id[edge['to']]
        assert a['x']==b['x'] or a['y']==b['y']
        for r in floor['racks']:
            assert not (r['x']< (a['x']+b['x'])/2 < r['x']+r['width'] and
                        r['y']< (a['y']+b['y'])/2 < r['y']+r['height'])


def test_compact_has_more_racks_and_independent_road_routes_move_together():
    s=create_session(config('compact',count=36));command(s,{'action':'dock'})
    assert len(s['layout']['racks'])==14
    parallel=False
    for _ in range(1800):
        before={v['id']:(v['x'],v['y']) for v in s['vehicles']}
        tick(s,auto_dispatch=True)
        parallel |= sum(before[v['id']]!=(v['x'],v['y']) for v in s['vehicles'])>=2
        if s['phase']=='complete':break
    assert parallel
    assert s['phase']=='complete' and s['stats']['putaway']==36


@pytest.mark.parametrize('layout',LAYOUTS)
@pytest.mark.parametrize('scenario',SCENARIOS)
def test_all_layout_scenarios_complete_real_delivery_and_pick(layout,scenario):
    result=run_experiment(config(layout,scenario),'coupled_omashu')
    assert result['outcome']=='complete'
    assert result['unfinished']==0
    assert result['stats']['putaway']==24
    assert result['stats']['picked']>0
    assert result['stats']['learningUpdates']>0


def test_manual_gate_capacity_reservation_and_same_production_functions():
    s=create_session(config(count=36))
    with patch.object(engine,'rank',wraps=engine.rank) as ranking:
        command(s,{'action':'dock'})
        for _ in range(180):tick(s)
        assert ranking.call_count>0
    assert any(v['status']=='ready' for v in s['vehicles'])
    assert s['stats']['putaway']==0
    assert all(v['node']==v['home'] for v in s['vehicles'])
    assert len(s['parcels'])<=8
    assert all(len(v['items'])<=6 for v in s['vehicles'])
    used=inventory(s);held=pending(s)
    for b in s['layout']['bins']:assert used[b['id']]+held[b['id']]<=b['maxCapacityUnits']
    assert s['waiting']


def test_seeded_replay_and_frozen_weights():
    a=run_experiment(config(),'coupled_omashu');b=run_experiment(config(),'coupled_omashu')
    assert a==b
    frozen=run_experiment(config(),'frozen_weights')
    assert frozen['stats']['learningUpdates']==0
    assert frozen['stats']['picked']>0


@pytest.fixture
def client(tmp_path):
    store=LabStore(tmp_path/'synthetic.sqlite3')
    with TestClient(create_lab_app(store)) as c:yield c
    store.executor.shutdown(wait=True,cancel_futures=True)


def open_session(client):
    response=client.post('/api/lab/sessions',json=config())
    assert response.status_code==200
    body=response.json()
    return body,{'Authorization':'Bearer '+body['token']}


def test_real_api_session_isolation_idempotency_and_conflicts(client):
    one,headers=open_session(client);two,other=open_session(client)
    url=f'/api/lab/sessions/{one["id"]}'
    body={'action':'dock','revision':0,'key':'command-0001'}
    a=client.post(url+'/commands',headers=headers,json=body)
    assert a.status_code==200
    assert client.post(url+'/commands',headers=headers,json=body).json()==a.json()
    assert client.get(url,headers=other).status_code==404
    assert client.get(url).status_code==404
    assert client.get(f'/api/lab/sessions/{two["id"]}',headers=other).json()['lorry']=='parked'
    assert client.post(url+'/commands',headers=headers,json={**body,'action':'advance'}).status_code==409
    assert client.post(url+'/commands',headers=headers,json={**body,'key':'command-0002'}).status_code==409
    assert client.get('/api/inventory',headers=headers).status_code==404


def test_concurrent_tabs_cannot_both_mutate_same_revision(client):
    s,headers=open_session(client)
    def dock(key):return client.post(f'/api/lab/sessions/{s["id"]}/commands',headers=headers,
                                     json={'action':'dock','revision':0,'key':key}).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:codes=list(pool.map(dock,['tab-one-command','tab-two-command']))
    assert sorted(codes)==[200,409]


def test_reject_unknown_catalog_and_unbounded_commands(client):
    bad=config();bad['manifest'][0]['skuId']='LAB-99'
    assert client.post('/api/lab/sessions',json=bad).status_code==400
    s,headers=open_session(client)
    assert client.post(f'/api/lab/sessions/{s["id"]}/commands',headers=headers,
                       json={'action':'advance','revision':0,'key':'too-many-ticks','ticks':10000}).status_code==422


def test_ten_tick_playback_returns_every_motion_frame_and_stays_bounded(client):
    s,headers=open_session(client)
    url=f'/api/lab/sessions/{s["id"]}/commands'
    dock=client.post(url,headers=headers,json={'action':'dock','revision':0,'key':'ten-tick-dock'}).json()
    response=client.post(url,headers=headers,json={'action':'advance','revision':dock['revision'],'key':'ten-tick-play','ticks':10})
    assert response.status_code==200
    state=response.json()
    assert state['tick']==10
    assert [frame['tick'] for frame in state['frames']]==list(range(1,11))
    assert client.post(url,headers=headers,json={'action':'advance','revision':state['revision'],'key':'thirty-one-tick-reject','ticks':31}).status_code==422


def test_blocked_shelves_fail_before_any_scoring_selection():
    s=create_session(config())
    initial=deepcopy(s['stock'])
    for b in s['layout']['bins']:b['status']='RESTRICTED'
    command(s,{'action':'dock'})
    for _ in range(25):tick(s)
    assert s['stock']==initial
    assert not any(v['items'] for v in s['vehicles'])
    assert any('NO_ELIGIBLE_SHELF' in e['trace']['ruleChecksFailed'] for e in s['events'])


def test_hosted_benchmark_uses_paired_inputs_calibrates_and_exports_real_runs(client):
    session,headers=open_session(client)
    url=f'/api/lab/sessions/{session["id"]}/benchmarks'
    payload={'workloads':[config(count=4,seed=i) for i in range(1,11)],
             'calibration':[config(count=4,seed=i) for i in (101,102)]}
    response=client.post(url,headers=headers,json=payload)
    assert response.status_code==200
    job=response.json()['id']
    deadline=time.monotonic()+180
    while time.monotonic()<deadline:
        result=client.get(url+'/'+job,headers=headers).json()
        if result['status'] not in ('queued','running'):break
        time.sleep(.1)
    assert result['status']=='complete',result
    report=result['result']
    assert report['computeSeconds']<180
    assert len(report['runs'])==20
    assert len(report['calibration']['candidates'])==6
    assert report['calibration']['seeds']==[101,102]
    for seed in range(1,11):
        paired=[r for r in report['runs'] if r['seed']==seed]
        assert len({r['workloadHash'] for r in paired})==1
    for row in report['summaries']:
        actual=[r for r in report['runs'] if r['policy']==row['policy']]
        assert row['duration']==sum(r['duration'] for r in actual)/10
    assert client.get(f'/api/lab/sessions/{session["id"]}',headers=headers).json()['tick']==0
    assert client.get(url+'/'+job).status_code==404


def test_stop_unlocks_setup_and_stopped_runs_cannot_advance():
    s=create_session(config())
    command(s,{'action':'dock'})
    from omashu.db import Error
    with pytest.raises(Error):command(s,{'action':'configure','config':config('wide-aisles')})
    command(s,{'action':'stop'})
    old_tick=s['tick']
    with pytest.raises(Error):command(s,{'action':'advance'})
    assert s['tick']==old_tick
    command(s,{'action':'configure','config':config('wide-aisles')})
    assert s['layout']['id']=='wide-aisles' and s['lorry']=='parked'


@pytest.mark.parametrize('mask',range(8))
def test_combined_conditions_and_automatic_interactive_dispatch(mask):
    c=config(count=12)
    c['conditions']={'blockedAisle':bool(mask&1),'machineCrossing':bool(mask&2),'christmasNextWeek':bool(mask&4)}
    s=create_session(c)
    assert bool(s['closure'])==bool(mask&1)
    command(s,{'action':'dock'})
    for _ in range(1800):
        command(s,{'action':'advance','ticks':1})
        assert len(s.get('_frames',[]))==1
        s.pop('_frames',None)
        if s['phase']=='complete':break
    assert s['phase']=='complete'
    assert s['stats']['putaway']==12


def test_queue_status_does_not_alternate_on_unloading_ticks():
    s=create_session(config(count=36));command(s,{'action':'dock'})
    messages=[]
    for _ in range(100):
        tick(s)
        if s['tick']>90:messages.append(s['waiting'])
    assert len(set(messages))==1


def test_cart_driver_handles_goods_only_while_stopped_and_boards_before_departure():
    s=create_session(config('compact',count=12));command(s,{'action':'dock'})
    seen=set();messages=set()
    for _ in range(1800):
        before={v['id']:deepcopy(v) for v in s['vehicles']}
        tick(s,auto_dispatch=True)
        for v in s['vehicles']:
            messages.add(v['bubble'])
            previous=before[v['id']]
            handling=v.get('cartHandling') or previous.get('cartHandling')
            if handling:
                seen.add(handling['kind'])
                assert (v['x'],v['y'],v['heading'])==(previous['x'],previous['y'],previous['heading'])
            if v.get('cartHandling',{}).get('kind')=='load':
                assert any(p['id']==v['cartHandling']['parcelId'] for p in s['parcels'])
                assert v['status']=='loading'
            if v.get('boardedAt')==s['tick']:
                assert not v['workerStanding'] and not v.get('cartHandling')
                assert (v['x'],v['y'])==(previous['x'],previous['y'])
            if previous.get('cartHandling',{}).get('kind')=='load' and not v.get('cartHandling'):
                assert v['workerStanding']
            if (v['x'],v['y'])!=(previous['x'],previous['y']):
                assert not v.get('workerStanding') and not v.get('cartHandling')
        if s['phase']=='complete':break
    assert s['phase']=='complete'
    assert seen=={'load','putaway','pick','unload','board'}
    assert {'Start storing','Mark stored','Package Picked'}<=messages
    assert 'Mark picked' not in messages
    assert not any('putaway' in message.lower() or 'put away' in message.lower() for message in messages)
    assert s['stats']['putaway']==12
    assert s['loaded']==s['stats']['picked']>0


@pytest.mark.parametrize('layout',LAYOUTS)
def test_rendered_vehicle_footprints_do_not_overlap_and_outbound_is_loaded(layout):
    from omashu import lab_motion as motion
    c=config(layout,count=12)
    c['conditions']={'blockedAisle':False,'machineCrossing':True,'christmasNextWeek':False}
    s=create_session(c);command(s,{'action':'dock'})
    saw_outbound=False;saw_worker=False
    for _ in range(1800):
        before=deepcopy(s['vehicles']+[s['machine']])
        tick(s,auto_dispatch=True)
        after=s['vehicles']+[s['machine']]
        for alpha in (.25,.5,.75,1):
            poses=[]
            for a,b in zip(before,after):
                angle=((b['heading']-a['heading']+540)%360)-180
                poses.append({**a,'x':a['x']+(b['x']-a['x'])*alpha,
                              'y':a['y']+(b['y']-a['y'])*alpha,
                              'heading':a['heading']+angle*min(1,alpha*3)})
            for i,a in enumerate(poses):
                for b in poses[i+1:]:
                    assert not motion.footprints_conflict(a,motion.xy(a),motion.xy(a),b,motion.xy(b),motion.xy(b)), (s['tick'],a['id'],b['id'],a,b)
        saw_outbound |= bool(s['outbound'])
        saw_worker |= s['loader']['carrying']
        if s['phase']=='complete':break
    assert s['phase']=='complete'
    assert saw_outbound and saw_worker
    assert s['loaded']==s['stats']['picked']>0
    assert not s['outbound'] and not s['loader']['carrying']
