from copy import deepcopy
from unittest.mock import Mock
import json
import pytest
from fastapi.testclient import TestClient
from omashu.lab_api import LabStore,create_lab_app
from omashu.lab_simulation import create_session,apply_opening_state,run_experiment
from omashu.db import Error


def config(seed=42):
    return dict(layout='compact',load='mixed',scenario='normal',cartCount=2,seed=seed,
                conditions=dict(blockedAisle=False,blockedAisles=[],machineCrossing=False,christmasNextWeek=False),
                manifest=[dict(skuId=f'LAB-{i:02d}',quantity=1) for i in range(1,5)])


def test_benchmark_opening_state_is_copied_and_pick_only_runs_use_it():
    initial=dict(stock=[dict(skuId='LAB-03',binId='R01-S1',quantity=4)],weights={'LAB-03':{'Z1':0.75}})
    original=deepcopy(initial);session=create_session(config());apply_opening_state(session,initial)
    assert session['stock']==initial['stock'] and session['weights']==initial['weights']
    result=run_experiment(config(),'coupled_omashu',initial=initial,kind='pick')
    assert result['outcome']=='complete' and result['unfinished']==0
    assert result['stats']['putaway']==0 and result['stats']['picked']==1
    assert len(result['waves'])==1 and initial==original


@pytest.mark.parametrize('initial',[
    dict(stock=[dict(skuId='LAB-99',binId='R01-S1',quantity=1)]),
    dict(stock=[dict(skuId='LAB-03',binId='R99-S1',quantity=1)]),
    dict(stock=[dict(skuId='LAB-03',binId='R01-S1',quantity=24),dict(skuId='LAB-06',binId='R01-S1',quantity=1)]),
    dict(stock=[dict(skuId='LAB-03',binId='R01-S1',quantity=1)]*2),
    dict(stock=[],weights={'LAB-03':{'Z1':float('nan')}}),
    dict(stock=[],weights={'LAB-03':{'Z4':0.5}}),
])
def test_invalid_opening_stock_or_weights_cannot_bypass_feasibility(initial):
    with pytest.raises(Error):apply_opening_state(create_session(config()),initial)


def test_worker_isolation_idempotent_jobs_and_saved_report_authorization(tmp_path,monkeypatch):
    store=LabStore(tmp_path/'jobs.sqlite3');store.executor.submit=Mock()
    with TestClient(create_lab_app(store)) as client:
        assert client.get('/health').json()['ok']
        assert not client.get('/api/lab/capabilities').json()['dedicatedBenchmarkWorker']
        session=client.post('/api/lab/sessions',json=config()).json();headers={'Authorization':'Bearer '+session['token']}
        url=f'/api/lab/sessions/{session["id"]}/benchmarks'
        payload=dict(key='saved-run-key-1',workloads=[config(i) for i in range(1,11)],calibration=[config(i) for i in (101,102)],
                     initialState=dict(stock=session['state']['stock'],weights={}))
        monkeypatch.setenv('OMASHU_LAB_BENCHMARKS_DISABLED','1')
        assert client.post(url,headers=headers,json=payload).status_code==409
        assert store.executor.submit.call_count==0
        # Playback stays available when benchmark execution on this host is disabled.
        commands=f'/api/lab/sessions/{session["id"]}/commands'
        assert client.post(commands,headers=headers,json=dict(action='dock',revision=0,key='history-dock')).status_code==200
        assert client.post(commands,headers=headers,json=dict(action='advance',revision=1,key='history-play',ticks=30)).status_code==200
        monkeypatch.delenv('OMASHU_LAB_BENCHMARKS_DISABLED')
        monkeypatch.setenv('OMASHU_LAB_BENCHMARK_WORKER','1')
        assert client.get('/api/lab/capabilities').json()['dedicatedBenchmarkWorker']
        first=client.post(url,headers=headers,json=payload).json();second=client.post(url,headers=headers,json=payload).json()
        assert first['id']==second['id'] and store.executor.submit.call_count==1
        assert client.post(url,headers=headers,json={**payload,'kind':'pick'}).status_code==409
        with store.db() as db:
            row=db.execute('SELECT state FROM sessions WHERE id=?',(session['id'],)).fetchone();state=json.loads(row['state']);state['simulationVersion']='historical'
            db.execute('UPDATE sessions SET state=? WHERE id=?',(json.dumps(state),session['id']))
            db.execute("UPDATE jobs SET status='complete',result=? WHERE id=?",(json.dumps({'saved':True}),first['id']))
        assert client.get(url+'/'+first['id'],headers=headers).json()['result']=={'saved':True}
        assert client.get(url+'/'+first['id']).status_code==404
    store.executor.shutdown(wait=True,cancel_futures=True)



def test_cpu_budget_stops_calibration_before_an_expensive_trial(tmp_path):
    from unittest.mock import patch
    store=LabStore(tmp_path/'budget.sqlite3')
    with store.db() as db:
        db.execute("INSERT INTO jobs(id,session,status) VALUES ('budget','synthetic','queued')")
    with patch('omashu.lab_api.time.thread_time',side_effect=[0,181]),patch('omashu.lab_api.run_experiment') as trial:
        store.run_job('budget',[config(i) for i in range(1,11)],'comparison',[config(101),config(102)])
        trial.assert_not_called()
    with store.db() as db:
        assert db.execute("SELECT status FROM jobs WHERE id='budget'").fetchone()['status']=='failed'
    store.executor.shutdown(wait=True,cancel_futures=True)
