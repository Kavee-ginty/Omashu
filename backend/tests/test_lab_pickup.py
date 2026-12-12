from collections import Counter
from copy import deepcopy
from unittest.mock import Mock
import json
import pytest
from fastapi.testclient import TestClient
from omashu import engine
from omashu.db import Error
from omashu.lab_api import LabStore, create_lab_app
from omashu.lab_simulation import create_session, command, tick, run_experiment


def config(layout='compact', carts=3, blocked=False):
    ids=[f'LAB-{61+t*9+s*3}' for t in (1,0,2) for s in range(3) for _ in range(3)]
    return dict(mode='pickup', layout=layout, cartCount=carts, load='mixed', scenario='normal', seed=42,
                cargo={t:{s:3 for s in ('small','standard','bulky')} for t in ('everyday','christmas','new_year')},
                calendar={'christmas':{'enabled':True,'days':7},'new_year':{'enabled':False,'days':14}},
                conditions={'blockedAisle':blocked,'blockedAisles':['A1','A4','A7','A10'] if blocked else [],
                            'machineCrossing':blocked,'christmasNextWeek':False},
                manifest=[{'skuId':id_,'quantity':1,'draw':.2} for id_ in ids],rushManifest=ids)


@pytest.mark.parametrize('layout',['compact','reference','wide-aisles','cross-aisle','shared-crossing'])
@pytest.mark.parametrize('carts',[1,2,3])
def test_direct_pickup_completes_exact_orders_under_shared_conditions(layout,carts):
    c=config(layout,carts,blocked=carts!=2);s=create_session(c)
    assert s['phase']=='complete' and s['tick']==0 and s['lorry']=='empty' and not s['outboundStarted']
    assert s['stats']['putaway']==0 and not s['parcels']
    assert Counter({sku:sum(r['quantity'] for r in s['stock'] if r['skuId']==sku) for sku in c['rushManifest']})==Counter(c['rushManifest'])
    bins={b['id']:b for b in s['layout']['bins']}
    for r in s['stock']:assert engine.fit(s['skus'][r['skuId']],bins[r['binId']])
    assert all(sum(r['quantity'] for r in s['stock'] if r['binId']==b['id'])<=b['maxCapacityUnits'] for b in bins.values())
    assert s['stock']==create_session(deepcopy(c))['stock']
    command(s,{'action':'rush'})
    with pytest.raises(Error):command(s,{'action':'configure','config':c})
    while s['phase'] not in ('complete','timeout'):
        for v in s['vehicles']:
            if v['approval']:command(s,{'action':'approve','vehicle':v['id']})
            assert sum(r['quantity'] for r in v['items'])+sum(r['quantity'] for r in v.get('cargo',[]))<=6
        tick(s,auto_dispatch=True)
    assert s['phase']=='complete' and s['stats']['picked']==s['loaded']==27
    assert not s.get('rushQueue') and not s['outbound'] and s['stats']['putaway']==0


def test_pickup_rejects_partial_orders_and_missing_stock_without_starting():
    c=config();c['rushManifest']=c['rushManifest'][:-1]
    with pytest.raises(Error):create_session(c)
    s=create_session(config());s['stock']=[]
    with pytest.raises(Error):command(s,{'action':'rush'})
    assert s['phase']=='complete' and not s['outboundStarted']
    with pytest.raises(Error):command(s,{'action':'dock'})
    with pytest.raises(Error):command(s,{'action':'delivery'})


def test_pickup_benchmark_uses_captured_stock_and_full_order():
    c=config(carts=1);s=create_session(c);initial={'stock':s['stock'],'weights':{}}
    saved=deepcopy(initial)
    for policy in ('baseline','coupled_omashu'):
        result=run_experiment(c,policy,initial=initial,kind='pick')
        assert result['outcome']=='complete' and result['unfinished']==0
        assert result['stats']['putaway']==0 and result['stats']['picked']==27
        assert len(result['waves'])==1
    assert initial==saved


def test_pickup_api_preserves_mode_orders_and_rejects_incompatible_benchmarks(tmp_path):
    store=LabStore(tmp_path/'pickup.sqlite3');store.executor.submit=Mock()
    with TestClient(create_lab_app(store)) as client:
        c=config();session=client.post('/api/lab/sessions',json=c).json()
        assert session['state']['config']['mode']=='pickup'
        assert len(session['state']['config']['rushManifest'])==27
        headers={'Authorization':'Bearer '+session['token']}
        payload={'key':'pickup-benchmark-1','kind':'pick','scope':'comparison',
                 'workloads':[{**c,'seed':seed} for seed in range(1,11)],
                 'calibration':[{**c,'seed':seed} for seed in (101,102)],
                 'initialState':{'stock':session['state']['stock'],'weights':{}}}
        url=f"/api/lab/sessions/{session['id']}/benchmarks"
        assert client.post(url,headers=headers,json=payload).status_code==200
        assert client.post(url,headers=headers,json={**payload,'kind':'delivery'}).status_code==400
        bad=deepcopy(payload);bad['workloads'][0]={**bad['workloads'][0],'rushManifest':list(reversed(c['rushManifest']))}
        assert client.post(url,headers=headers,json=bad).status_code==400
    store.executor.shutdown(wait=True,cancel_futures=True)


def test_pickup_worker_produces_complete_real_report(tmp_path):
    c=config(carts=1)
    c['cargo']={t:{size:0 for size in ('small','standard','bulky')} for t in ('everyday','christmas','new_year')}
    c['cargo']['christmas']['small']=1
    c['manifest']=[{'skuId':'LAB-70','quantity':1,'draw':.2}];c['rushManifest']=['LAB-70']
    initial={'stock':create_session(c)['stock'],'weights':{}}
    store=LabStore(tmp_path/'report.sqlite3')
    with store.db() as db:db.execute("INSERT INTO jobs(id,session,status) VALUES ('pickup-report','test','queued')")
    store.run_job('pickup-report',[{**c,'seed':seed} for seed in range(1,11)],'comparison',
                  [{**c,'seed':seed} for seed in (101,102)],initial,'pick')
    with store.db() as db:row=db.execute("SELECT * FROM jobs WHERE id='pickup-report'").fetchone()
    assert row['status']=='complete',row['error']
    result=json.loads(row['result'])
    assert result['kind']=='pick' and '24-unit' in result['assumptions']['pickupStock']
    assert result['calibration']['candidates']==[]
    assert result['calibration']['champion']=={'storage':'nearest','routing':'fixed'}
    assert len(result['runs'])==20 and all(r['unfinished']==0 and r['stats']['picked']==1 for r in result['runs'])
    store.executor.shutdown(wait=True,cancel_futures=True)


@pytest.mark.parametrize('layout',['compact','reference','wide-aisles','cross-aisle','shared-crossing'])
def test_maximum_bulky_pickup_stock_respects_all_shelf_envelopes(layout):
    c=config(layout)
    c['cargo']={t:{size:0 for size in ('small','standard','bulky')} for t in ('everyday','christmas','new_year')}
    c['cargo']['everyday']['bulky']=120
    c['manifest']=[{'skuId':'LAB-67','quantity':1} for _ in range(120)];c['rushManifest']=['LAB-67']*120
    s=create_session(c)
    assert sum(r['quantity'] for r in s['stock'])==120
    bins={b['id']:b for b in s['layout']['bins']}
    assert all(bins[r['binId']]['maxEnvelope']=='L' and r['quantity']<=24 for r in s['stock'])
