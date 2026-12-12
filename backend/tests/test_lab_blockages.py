from itertools import combinations

import pytest
from fastapi.testclient import TestClient
from omashu import engine
from omashu.db import Error
from omashu.lab_api import create_lab_app,LabStore
from omashu.lab_simulation import LAYOUTS,build_layout,create_session,command,run_experiment,tick


def config(layout='compact',ids=()):
    return dict(layout=layout,load='mixed',scenario='normal',seed=42,
                conditions=dict(blockedAisle=bool(ids),blockedAisles=list(ids),machineCrossing=False,christmasNextWeek=False),
                manifest=[dict(skuId=f'LAB-{i:02d}',quantity=1) for i in range(1,13)])


@pytest.mark.parametrize('layout',LAYOUTS)
def test_each_layout_has_ten_stable_distinct_sites_and_any_four_preserve_access(layout):
    floor=build_layout(layout);sites=floor['blockSites']
    assert sites==build_layout(layout)['blockSites']
    assert [s['id'] for s in sites]==[f'A{i}' for i in range(1,11)]
    assert len({s['segmentId'] for s in sites})==10
    for chosen in combinations(sites,4):
        edges={id_ for s in chosen for id_ in s['segmentIds']}
        closed={**floor,'segments':[{**e,'status':'CLOSED' if e['id'] in edges else 'OPEN'} for e in floor['segments']]}
        distances,_=engine.shortest(closed,engine.station(floor,'receiving'))
        required={b['accessNodeId'] for b in floor['bins']}|set(floor['slots'])|{engine.station(floor,'dispatch')}
        assert required<=distances.keys()


def test_selected_sites_close_exact_segments_without_an_extra_random_block_and_reopen_together():
    s=create_session(config(ids=['A2','A5','A8','A10']))
    expected={id_ for site in s['layout']['blockSites'] if site['id'] in ['A2','A5','A8','A10'] for id_ in site['segmentIds']}
    assert set(s['closures'])==expected
    assert {e['id'] for e in s['layout']['segments'] if e['status']=='CLOSED'}==expected
    command(s,dict(action='dock'))
    for _ in range(40):tick(s,auto_dispatch=True)
    assert set(s['closures'])==expected
    command(s,dict(action='reopen'))
    assert not s['closures'] and s['closure'] is None
    assert s['config']['conditions']['blockedAisles']==[]
    assert not s['config']['conditions']['blockedAisle']
    assert all(e['status']=='OPEN' for e in s['layout']['segments'])


def test_a_visible_aisle_block_closes_its_overlapping_parallel_lanes():
    s=create_session(config(ids=['A7']))
    site=next(site for site in s['layout']['blockSites'] if site['id']=='A7')
    assert len(site['segmentIds'])>=2
    assert site['barrierWidth']>70
    assert set(s['closures'])==set(site['segmentIds'])
    assert all(edge['status']=='CLOSED' for edge in s['layout']['segments'] if edge['id'] in site['segmentIds'])


@pytest.mark.parametrize('layout',LAYOUTS)
def test_machine_track_stays_outside_rack_service_and_dock_turning_aprons(layout):
    workload=config(layout,['A1','A4','A7','A10']);workload['conditions']['machineCrossing']=True
    s=create_session(workload);nodes={n['id']:n for n in s['layout']['nodes']}
    points=set(s['layout']['slots'])|{b['accessNodeId'] for b in s['layout']['bins']}
    assert len(s['machine']['route'])>3
    for a,b in zip(s['machine']['route'],s['machine']['route'][1:]):
        a,b=nodes[a],nodes[b]
        assert all(max(min(a['x'],b['x'])-nodes[d]['x'],nodes[d]['x']-max(a['x'],b['x']),0)>=104 or
                   max(min(a['y'],b['y'])-nodes[d]['y'],nodes[d]['y']-max(a['y'],b['y']),0)>=104 for d in points)


@pytest.mark.parametrize('ids',[['A1','A2','A3','A4','A5'],['A1','A1'],['A99']])
def test_invalid_selections_are_rejected(ids):
    with pytest.raises(Error):create_session(config(ids=ids))


def test_api_enforces_four_sites_and_keeps_setup_locked(tmp_path):
    store=LabStore(tmp_path/'blocks.sqlite3')
    with TestClient(create_lab_app(store)) as client:
        response=client.post('/api/lab/sessions',json=config(ids=['A1','A3','A5','A10']))
        assert response.status_code==200
        session=response.json();headers={'Authorization':'Bearer '+session['token']}
        assert len(session['state']['config']['conditions']['blockedAisles'])==4
        assert client.post('/api/lab/sessions',json=config(ids=['A1','A2','A3','A4','A5'])).status_code==422
        assert client.post('/api/lab/sessions',json=config(ids=['A1','A1'])).status_code==400
        url=f'/api/lab/sessions/{session["id"]}/commands'
        dock=client.post(url,headers=headers,json=dict(action='dock',revision=0,key='blocks-dock')).json()
        assert client.post(url,headers=headers,json=dict(action='configure',revision=dock['revision'],key='blocks-locked',config=config(ids=['A2']))).status_code==409
        stopped=client.post(url,headers=headers,json=dict(action='stop',revision=dock['revision'],key='blocks-stop')).json()
        changed=client.post(url,headers=headers,json=dict(action='configure',revision=stopped['revision'],key='blocks-change',config=config(ids=['A2']))).json()
        assert len(changed['closures'])==1
        expected=next(site['segmentIds'] for site in changed['layout']['blockSites'] if site['id']=='A2')
        assert set(changed['closures'])==set(expected)
    store.executor.shutdown(wait=True,cancel_futures=True)


@pytest.mark.parametrize('layout',LAYOUTS)
@pytest.mark.parametrize('ids',[['A1','A4','A7','A10'],['A2','A3','A5','A8']])
@pytest.mark.parametrize('crossing',[False,True],ids=['no-machine','machine-crossing'])
def test_four_blocks_complete_actual_delivery_and_retrieval_on_every_layout(layout,ids,crossing):
    workload=config(layout,ids)
    workload['conditions'].update(machineCrossing=crossing,christmasNextWeek=crossing)
    result=run_experiment(workload,'coupled_omashu')
    assert result['outcome']=='complete' and result['unfinished']==0
    assert result['stats']['putaway']==24 and result['stats']['picked']>0


@pytest.mark.parametrize('layout',LAYOUTS)
@pytest.mark.parametrize('count',[1,2])
def test_cart_counts_complete_delivery_and_retrieval_with_four_blocks(layout,count):
    workload=config(layout,['A2','A3','A5','A8']);workload['cartCount']=count
    workload['conditions']['machineCrossing']=True
    session=create_session(workload)
    assert len(session['vehicles'])==count
    assert set(b['zoneId'] for b in session['layout']['bins'])=={v['zoneId'] for v in session['vehicles']}
    result=run_experiment(workload,'coupled_omashu')
    assert result['outcome']=='complete' and result['unfinished']==0
    assert result['stats']['putaway']==24 and result['stats']['picked']>0


def test_machine_holds_off_road_when_blocked_circuit_would_trap_carts():
    from omashu import lab_motion as motion
    workload=config('cross-aisle',['A2','A3','A5','A8']);workload['conditions']['machineCrossing']=True
    s=create_session(workload);robot=s['machine'];position=(robot['x'],robot['y'])
    assert robot['held'] and not robot['route']
    nodes={n['id']:(n['x'],n['y']) for n in s['layout']['nodes']}
    assert all(motion.stationary_edge_clear(nodes[e['from']],nodes[e['to']],('M1',*position,0)) for e in s['layout']['segments'])
    assert not any(motion.footprints_conflict(dict(id='F',heading=angle),p,p,robot,position,position) for p in nodes.values() for angle in range(0,360,15))
    motion.advance_machine(s)
    assert (robot['x'],robot['y'])==position


def test_api_thirty_tick_playback_and_cart_count_validation(tmp_path):
    store=LabStore(tmp_path/'speed.sqlite3')
    with TestClient(create_lab_app(store)) as client:
        workload={**config(),'cartCount':2}
        session=client.post('/api/lab/sessions',json=workload).json()
        assert len(session['state']['vehicles'])==2
        headers={'Authorization':'Bearer '+session['token']};url=f'/api/lab/sessions/{session["id"]}/commands'
        dock=client.post(url,headers=headers,json=dict(action='dock',revision=0,key='speed-dock')).json()
        response=client.post(url,headers=headers,json=dict(action='advance',revision=dock['revision'],key='speed-thirty',ticks=30))
        assert response.status_code==200
        result=response.json();assert len(result['frames'])==30 and result['tick']==30
        assert all('trafficBeliefs' not in frame and 'events' not in frame and 'weights' not in frame for frame in result['frames'])
        assert result['frames'][-1]['vehicles']==result['vehicles']
        assert result['frames'][-1]['stock']==result['stock']
        assert 'events' in result and 'weights' in result
        assert client.post(url,headers=headers,json=dict(action='advance',revision=result['revision'],key='speed-too-many',ticks=31)).status_code==422
        benchmark_url=f'/api/lab/sessions/{session["id"]}/benchmarks'
        workloads=[{**workload,'seed':i} for i in range(1,11)]
        calibration=[{**workload,'seed':i} for i in (101,102)]
        workloads[0]['cartCount']=3
        assert client.post(benchmark_url,headers=headers,json=dict(workloads=workloads,calibration=calibration)).status_code==400
        workloads[0]['cartCount']=2;calibration[0]['cartCount']=1
        assert client.post(benchmark_url,headers=headers,json=dict(workloads=workloads,calibration=calibration)).status_code==400
        for count in (0,4):
            assert client.post('/api/lab/sessions',json={**workload,'cartCount':count}).status_code==422
    store.executor.shutdown(wait=True,cancel_futures=True)
