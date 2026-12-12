from copy import deepcopy
from unittest.mock import patch
import json
import pytest
from fastapi.testclient import TestClient
from omashu import engine
from omashu.lab_api import LabStore, create_lab_app
from omashu.lab_simulation import create_session, command, tick
from omashu.lab_seasonal_comparison import compare
from test_lab_seasonal import config


@pytest.mark.parametrize('layout', ['compact', 'reference', 'wide-aisles', 'cross-aisle', 'shared-crossing'])
def test_placement_comparison_pairs_real_delivery_and_same_pickup(layout):
    c=config(layout); original=deepcopy(c)
    initial_state=create_session(c)
    initial={'stock':initial_state['stock'],'weights':initial_state['weights']}
    saved=deepcopy(initial)
    result=compare(c,initial=initial,comparison='placement')
    assert c==original and initial==saved
    assert result['scope']=='placement' and result['seasonal']['comparisonKind']=='placement'
    omashu,baseline=result['seasonal']['runs']
    assert [r['policy'] for r in (omashu,baseline)]==['Omashu','Simple placement']
    assert omashu['workloadHash']==baseline['workloadHash']
    assert result['seasonal']['orders']==c['rushManifest']
    for r in (omashu,baseline):
        assert r['storing']['stored']==9 and r['storing']['unfinished']==0
        assert r['storing']['outcome']==r['outcome']=='complete'
        assert r['rushStarted'] and r['picked']==r['loaded']==9 and r['unfinished']==0
        assert r['storing']['duration']>0 and r['duration']>0 and r['meters']>0
    assert 'Identical Omashu pickup policy' in result['assumptions']['retrievalPolicy']


def test_simple_placement_ignores_scores_but_preserves_all_eligibility_checks():
    c=config(); s=create_session(c);s['policy']='placement_baseline'
    recommend=engine.recommend_storage; choices=[]
    def adversarial(*args,**kwargs):
        result=recommend(*args,**kwargs)
        if result['ranked']:
            candidates=sorted(result['ranked'],key=lambda row:row['binId'])
            choices.append(candidates[0]['binId'])
            # Make the scoring recommendation deliberately disagree with first-fit.
            result['ranked']=list(reversed(candidates));result['recommendation']=candidates[-1]
        return result
    command(s,{'action':'dock'})
    with patch('omashu.lab_simulation.engine.recommend_storage',side_effect=adversarial):
        while not s['placements'] and s['tick']<100:tick(s,automatic=True)
    assert s['placements'] and s['placements'][0]['binId']==choices[0]
    assert not s['placements'][0]['trace']['ruleChecksFailed']


def test_placement_repeatability_and_cancellation():
    c=config();a=compare(c,comparison='placement');b=compare(c,comparison='placement')
    assert a['seasonal']==b['seasonal']
    assert compare(c,lambda:True,comparison='placement') is None


def test_storing_timeout_keeps_unfinished_work_and_does_not_start_pickup():
    c=config();initial=create_session(c)
    stock=deepcopy(initial['stock'])
    for shelf in initial['layout']['bins']:
        used=sum(r['quantity'] for r in stock if r['binId']==shelf['id'])
        stock.append({'skuId':'LAB-61','binId':shelf['id'],'quantity':shelf['maxCapacityUnits']-used})
    def expire(s, **kwargs):
        s['tick']=4799
        tick(s, **kwargs)
    with patch('omashu.lab_seasonal_comparison.tick',side_effect=expire):
        result=compare(c,initial={'stock':stock,'weights':{}},comparison='placement')
    for run in result['seasonal']['runs']:
        assert run['storing']['outcome']=='timeout' and run['storing']['unfinished']==9
        assert not run['rushStarted'] and run['loaded']==0 and run['unfinished']==9


def test_api_distinguishes_placement_and_legacy_jobs_and_preserves_visible_session(tmp_path):
    store=LabStore(tmp_path/'placement.sqlite')
    client=TestClient(create_lab_app(store));c=config()
    identity=client.post('/api/lab/sessions',json=c).json()
    base=f"/api/lab/sessions/{identity['id']}";headers={'Authorization':'Bearer '+identity['token']}
    before=client.get(base,headers=headers).json()
    # Run synchronously so this tests actual result persistence as well as dispatch.
    with patch.object(store.executor,'submit',side_effect=lambda fn,*args:fn(*args)):
        job=client.post(base+'/seasonal-comparison',headers=headers,json={'key':'placement-test','comparison':'placement'}).json()
    result=client.get(base+'/benchmarks/'+job['id'],headers=headers).json()
    assert result['status']=='complete' and result['result']['scope']=='placement'
    assert client.get(base,headers=headers).json()==before
    assert client.post(base+'/seasonal-comparison',headers=headers,json={'key':'placement-test','comparison':'seasonal'}).status_code==409
    assert client.post(base+'/seasonal-comparison',headers=headers,json={'comparison':'fake'}).status_code==422
    with patch.object(store.executor,'submit'):
        placement=client.post(base+'/seasonal-comparison',headers=headers,json={'comparison':'placement'}).json()
        legacy=client.post(base+'/seasonal-comparison',headers=headers,json={}).json()
        assert placement['id']!=legacy['id']
        assert placement['id'].startswith('placement_') and legacy['id'].startswith('seasonal_')
    store.executor.shutdown(wait=True)


@pytest.mark.parametrize('stress', [False, True])
def test_normal_and_blocked_machine_conditions_are_paired(stress):
    c=config()
    c['calendar']={theme:{'enabled':stress,'days':7} for theme in ('christmas','new_year')}
    c['conditions'].update(blockedAisle=stress,blockedAisles=['A1'] if stress else [],machineCrossing=stress)
    result=compare(c,comparison='placement')
    assert result['configuration']['conditions']==c['conditions']
    for run in result['seasonal']['runs']:
        assert run['outcome']=='complete' and run['unfinished']==0
        assert run['storing']['stored']==9 and run['loaded']==9
        assert all(not p['trace']['ruleChecksFailed'] for p in run['placements'])
