from copy import deepcopy
from unittest.mock import Mock
import pytest
from fastapi.testclient import TestClient
from omashu.lab_api import LabStore,create_lab_app
from omashu.lab_simulation import create_session,command,tick,apply_opening_state,VERSION
from omashu.lab_seasonal_comparison import compare
from omashu.db import Error


def cargo_config(carts=3):
    counts={t:{s:1 for s in ('small','standard','bulky')} for t in ('everyday','christmas','new_year')}
    ids=[f'LAB-{61+t*9+s*3}' for t in range(3) for s in range(3)]
    return dict(layout='compact',load='mixed',scenario='normal',seed=42,cartCount=carts,cargo=counts,
                calendar={'christmas':{'enabled':True,'days':7},'new_year':{'enabled':False,'days':14}},
                conditions={'blockedAisle':True,'blockedAisles':['A1','A4','A7','A10'],'machineCrossing':False,'christmasNextWeek':False},
                manifest=[{'skuId':sku,'quantity':1,'draw':.2} for sku in ids],rushManifest=ids)


@pytest.mark.parametrize('carts',[1,2,3])
def test_cargo_rush_completes_with_cart_count_and_four_blocked_sites(carts):
    s=create_session(cargo_config(carts));command(s,{'action':'dock'})
    while s['phase'] not in ('complete','timeout'):tick(s,automatic=True)
    assert s['phase']=='complete' and s['stats']['putaway']==9
    assert len(s['vehicles'])==carts and len(s['config']['conditions']['blockedAisles'])==4
    command(s,{'action':'rush'})
    bins={b['id']:b for b in s['layout']['bins']}
    while s['phase'] not in ('complete','timeout'):
        for v in s['vehicles']:
            if v['kind']=='pick':assert sum(r['quantity'] for r in v['items'])+sum(r['quantity'] for r in v.get('cargo',[]))<=6
        tick(s,automatic=True)
    assert s['phase']=='complete' and s['stats']['picked']==9 and s['loaded']==9
    assert all(e['status']=='CLOSED' for e in s['layout']['segments'] if e['id'] in s['closures'])


def test_next_cargo_delivery_rejects_fleet_or_closure_geometry_changes():
    c=cargo_config();s=create_session(c);s.update(phase='complete',lorry='empty')
    for changed in ({**c,'cartCount':1},{**c,'conditions':{**c['conditions'],'blockedAisles':['A2']}}):
        with pytest.raises(Error):command(s,{'action':'delivery','config':changed})
    stock=deepcopy(s['stock']);weights=deepcopy(s['weights']);layout=s['layout'];clock=s['tick']
    changed=deepcopy(c);changed['cargo']['christmas']['small']+=1;changed['manifest'].append({'skuId':'LAB-70','quantity':1})
    command(s,{'action':'delivery','config':changed})
    assert s['layout'] is layout and s['tick']==clock and s['stock']==stock and s['weights']==weights


def test_custom_opening_state_obeys_eight_unit_capacity_and_comparison_copies_it():
    c=cargo_config(1);c['conditions'].update(blockedAisle=False,blockedAisles=[])
    initial={'stock':[{'skuId':'LAB-03','binId':'R01-S1','quantity':4}],'weights':{'LAB-70':{'Z1':.7}}}
    saved=deepcopy(initial);result=compare(c,initial=initial)
    assert result['engineVersion']==VERSION
    assert all(r['unfinished']==0 and r['picked']==9 for r in result['seasonal']['runs'])
    assert result['initialState']==initial==saved
    bad={'stock':[{'skuId':'LAB-03','binId':'R01-S1','quantity':9}],'weights':{}}
    with pytest.raises(Error):apply_opening_state(create_session(c),bad)


def test_seasonal_jobs_share_worker_guard_and_replay_protection(tmp_path,monkeypatch):
    store=LabStore(tmp_path/'combined.sqlite3');store.executor.submit=Mock()
    with TestClient(create_lab_app(store)) as client:
        created=client.post('/api/lab/sessions',json=cargo_config()).json()
        headers={'Authorization':'Bearer '+created['token']};url=f"/api/lab/sessions/{created['id']}/seasonal-comparison"
        payload={'key':'comparison-key-1','initialState':{'stock':created['state']['stock'],'weights':{}}}
        monkeypatch.setenv('OMASHU_LAB_BENCHMARKS_DISABLED','1')
        assert client.post(url,headers=headers,json=payload).status_code==409
        assert store.executor.submit.call_count==0
        monkeypatch.delenv('OMASHU_LAB_BENCHMARKS_DISABLED')
        a=client.post(url,headers=headers,json=payload).json();b=client.post(url,headers=headers,json=payload).json()
        assert a['id']==b['id'] and store.executor.submit.call_count==1
        assert client.post(url,headers=headers,json={**payload,'initialState':{'stock':[],'weights':{}}}).status_code==409
        assert client.get('/api/lab/capabilities').json()['engineVersion']==VERSION
    store.executor.shutdown(wait=True,cancel_futures=True)
