"""Anonymous, capability-scoped Lab API with a separate SQLite datastore.

Only synthetic state is stored here. The live Postgres pool is never used.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import statistics
import tempfile
import threading
import time
from typing import Annotated, Literal

from fastapi import APIRouter, FastAPI, Header, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .db import Error
from .lab_motion import MIN_MACHINE_LOOP_AREA
from .pickup_dispatch import POLICY_DESCRIPTION
from .lab_simulation import (VERSION, SIMULATION_VERSION, create_session, command, snapshot, run_experiment, apply_opening_state)


class Parcel(BaseModel):
    model_config = ConfigDict(extra='forbid')
    skuId: str = Field(pattern=r'^LAB-\d{2}$')
    quantity: Literal[1] = 1
    draw: float = Field(default=0,ge=0,lt=1)


class Conditions(BaseModel):
    model_config = ConfigDict(extra='forbid')
    blockedAisle: bool = False
    machineCrossing: bool = False
    christmasNextWeek: bool = False
    blockedAisles: list[Annotated[str,Field(pattern=r'^A(?:[1-9]|10)$')]] = Field(default_factory=list,max_length=4)

    @model_validator(mode='after')
    def resolve_blocks(self):
        if self.blockedAisles:self.blockedAisle=True
        elif self.blockedAisle:self.blockedAisles=['A1']
        return self


class SessionConfig(BaseModel):
    model_config = ConfigDict(extra='forbid')
    mode: Literal['storing','pickup'] = 'storing'
    layout: Literal['reference','wide-aisles','compact','cross-aisle','shared-crossing'] = 'reference'
    load: Literal['mixed','small','bulky','seasonal'] = 'mixed'
    scenario: Literal['normal','seasonal_surge','aisle_closure_crossing'] = 'normal'
    conditions: Conditions | None = None
    cartCount: int = Field(default=3,ge=1,le=3)
    seed: int = Field(default=42,ge=0,le=4294967295)
    manifest: list[Parcel] = Field(min_length=1,max_length=120)
    cargo: dict[Literal['everyday','christmas','new_year'], 'CargoSizes'] | None = None
    calendar: dict[Literal['christmas','new_year'], 'RushEvent'] | None = None
    rushManifest: list[str] | None = Field(default=None,max_length=120)


class CargoSizes(BaseModel):
    model_config = ConfigDict(extra='forbid')
    small: int = Field(ge=0,le=120,strict=True)
    standard: int = Field(ge=0,le=120,strict=True)
    bulky: int = Field(ge=0,le=120,strict=True)


class RushEvent(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: bool
    days: Literal[1,7,14]


SessionConfig.model_rebuild()


class Command(BaseModel):
    model_config = ConfigDict(extra='forbid')
    action: Literal['dock','advance','dispatch','approve','reopen','pick','rush','delivery','stop','configure']
    config: SessionConfig | None = None
    revision: int = Field(ge=0)
    key: str = Field(min_length=8,max_length=80,pattern=r'^[a-zA-Z0-9_.-]+$')
    vehicle: Literal['F1','F2','F3'] | None = None
    ticks: int = Field(default=1,ge=1,le=30)


class OpeningStock(BaseModel):
    model_config = ConfigDict(extra='forbid')
    skuId: str = Field(pattern=r'^LAB-\d{2}$')
    binId: str = Field(pattern=r'^R\d{2}-S[123]$')
    quantity: int = Field(ge=0,le=24)


class OpeningState(BaseModel):
    model_config = ConfigDict(extra='forbid')
    stock: list[OpeningStock] = Field(max_length=2000)
    weights: dict[str,dict[str,float]] = Field(default_factory=dict,max_length=87)


class BenchmarkRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    workloads: list[SessionConfig] = Field(min_length=10,max_length=30)
    calibration: list[SessionConfig] = Field(min_length=2,max_length=2)
    scope: Literal['comparison','full'] = 'comparison'
    key: str | None = Field(default=None,min_length=8,max_length=80,pattern=r'^[a-zA-Z0-9_.-]+$')
    initialState: OpeningState | None = None
    kind: Literal['delivery','pick'] = 'delivery'


class SeasonalRequest(BaseModel):
    comparison: Literal['seasonal','placement'] = 'seasonal'
    model_config = ConfigDict(extra='forbid')
    key: str | None = Field(default=None,min_length=8,max_length=80,pattern=r'^[a-zA-Z0-9_.-]+$')
    initialState: OpeningState | None = None


class LabStore:
    def __init__(self,path):
        self.path=str(path)
        Path(path).parent.mkdir(parents=True,exist_ok=True)
        with self.db() as db:
            db.executescript('''CREATE TABLE IF NOT EXISTS sessions (
              id TEXT PRIMARY KEY, token TEXT NOT NULL, expires REAL NOT NULL, state TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS commands (
              session TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL,
              PRIMARY KEY(session,key));
              CREATE TABLE IF NOT EXISTS jobs (
              id TEXT PRIMARY KEY, session TEXT NOT NULL, status TEXT NOT NULL,
              progress INTEGER NOT NULL DEFAULT 0, result TEXT, error TEXT);
              CREATE TABLE IF NOT EXISTS create_limits (
              client TEXT NOT NULL, window INTEGER NOT NULL, count INTEGER NOT NULL,
              PRIMARY KEY(client,window));''')
            columns={r['name'] for r in db.execute('PRAGMA table_info(jobs)')}
            for column in ('request_key','request_digest'):
                if column not in columns:db.execute(f'ALTER TABLE jobs ADD COLUMN {column} TEXT')
            db.execute('CREATE UNIQUE INDEX IF NOT EXISTS jobs_request_key ON jobs(session,request_key) WHERE request_key IS NOT NULL')
            db.execute("UPDATE jobs SET status='interrupted',error='The worker restarted. Run benchmarks again.' WHERE status IN ('running','queued')")
        self.executor=ThreadPoolExecutor(max_workers=1,thread_name_prefix='lab-benchmarks')

    @contextmanager
    def db(self):
        db=sqlite3.connect(self.path,timeout=10)
        db.row_factory=sqlite3.Row
        try:
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('BEGIN IMMEDIATE')
            yield db
            db.commit()
        except BaseException:
            db.rollback();raise
        finally:db.close()

    def authorize(self,db,id_,token,check_version=True):
        row=db.execute('SELECT * FROM sessions WHERE id=?',(id_,)).fetchone()
        digest=hashlib.sha256((token or '').removeprefix('Bearer ').encode()).hexdigest()
        if not row or row['expires']<time.time() or not secrets.compare_digest(row['token'],digest):
            raise Error(404,'LAB_SESSION_NOT_FOUND','Lab session expired or unavailable. Start a new warehouse.')
        if check_version and json.loads(row['state']).get('simulationVersion')!=SIMULATION_VERSION:
            raise Error(404,'LAB_SESSION_NOT_FOUND','The Lab was updated. Start a new synthetic warehouse.')
        return row

    def create(self,config,client):
        # A fixed global active-session cap bounds anonymous storage and compute.
        s=create_session(config);id_=secrets.token_urlsafe(24);token=secrets.token_urlsafe(32)
        with self.db() as db:
            window=int(time.time())//900
            digest=hashlib.sha256(client.encode()).hexdigest()
            db.execute('DELETE FROM create_limits WHERE window<?',(window,))
            hits=db.execute('SELECT count FROM create_limits WHERE client=? AND window=?',(digest,window)).fetchone()
            if hits and hits[0]>=20:raise Error(429,'LAB_RATE_LIMIT','Too many new warehouses. Resume your existing session or try again later.')
            db.execute('INSERT INTO create_limits VALUES (?,?,1) ON CONFLICT(client,window) DO UPDATE SET count=count+1',(digest,window))
            expired=[r['id'] for r in db.execute('SELECT id FROM sessions WHERE expires<?',(time.time(),))]
            for expired_id in expired:
                db.execute('DELETE FROM commands WHERE session=?',(expired_id,))
                db.execute('DELETE FROM jobs WHERE session=?',(expired_id,))
                db.execute('DELETE FROM sessions WHERE id=?',(expired_id,))
            if db.execute('SELECT count(*) FROM sessions').fetchone()[0]>=100:
                raise Error(429,'LAB_CAPACITY','The Lab is busy. Try again shortly.')
            db.execute('INSERT INTO sessions VALUES (?,?,?,?)',(id_,hashlib.sha256(token.encode()).hexdigest(),time.time()+int(os.environ.get('OMASHU_LAB_SESSION_TTL','3600')),json.dumps(s)))
        return {'id':id_,'token':token,'state':snapshot(s)}

    def mutate(self,id_,token,body):
        payload=body.model_dump();key=payload.pop('key')
        digest=hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()
        with self.db() as db:
            row=self.authorize(db,id_,token)
            replay=db.execute('SELECT * FROM commands WHERE session=? AND key=?',(id_,key)).fetchone()
            if replay:
                if replay['digest']!=digest:raise Error(409,'KEY_REUSED','This command key has a different payload.')
                return json.loads(replay['result'])
            s=json.loads(row['state'])
            if payload['revision']!=s['revision']:raise Error(409,'STALE_SESSION','Refresh the warehouse before retrying.')
            command(s,payload)
            result=snapshot(s)
            frames=s.pop('_frames',None)
            if frames is not None:result['frames']=frames
            db.execute('UPDATE sessions SET state=? WHERE id=?',(json.dumps(s),id_))
            db.execute('INSERT INTO commands VALUES (?,?,?,?)',(id_,key,digest,json.dumps(result)))
            db.execute('DELETE FROM commands WHERE session=? AND key NOT IN (SELECT key FROM commands WHERE session=? ORDER BY rowid DESC LIMIT 32)',(id_,id_))
            return result

    def benchmark(self,id_,token,request):
        if os.environ.get('OMASHU_LAB_BENCHMARKS_DISABLED')=='1':
            raise Error(409,'BENCHMARK_WORKER_REQUIRED','Benchmarks use the dedicated Lab worker. Refresh the Lab.')
        workloads=[w.model_dump() for w in request.workloads]
        groups={w['scenario'] for w in workloads}
        expected={'normal','seasonal_surge','aisle_closure_crossing'} if request.scope=='full' else {workloads[0]['scenario']}
        if groups!=expected or len(workloads)!=10*len(expected):raise Error(400,'SEEDS_REQUIRED','Use ten paired seeds for each requested scenario.')
        for group in groups:
            if len({w['seed'] for w in workloads if w['scenario']==group})!=10:raise Error(400,'SEEDS_REQUIRED','Use distinct seeds within each scenario.')
        first=workloads[0]
        if any(w.get('mode')=='pickup' for w in workloads) and request.kind!='pick':
            raise Error(400,'PICKUP_BENCHMARK_KIND','Pickup setups require retrieval benchmarks.')
        if any((w['layout'],w['load'],w['cartCount'])!=(first['layout'],first['load'],first['cartCount']) for w in workloads):
            raise Error(400,'PAIRED_CONFIG','Use the same preset configuration for every seed.')
        calibration=[w.model_dump() for w in request.calibration]
        if first.get('mode')=='pickup' and any(w.get('mode')!='pickup' or w['manifest']!=first['manifest'] or w['rushManifest']!=first['rushManifest'] or w['conditions']!=first['conditions'] or w['calendar']!=first['calendar'] for w in [*workloads,*calibration]):
            raise Error(400,'PAIRED_PICKUP_ORDER','Use the same pickup order and conditions with the captured opening stock for every seed.')
        if len({w['seed'] for w in calibration})!=2 or {w['seed'] for w in calibration}.intersection(w['seed'] for w in workloads):
            raise Error(400,'CALIBRATION_SEEDS','Calibration seeds must be distinct from evaluation seeds.')
        if any((w['layout'],w['load'],w['cartCount'])!=(first['layout'],first['load'],first['cartCount']) for w in calibration):raise Error(400,'CALIBRATION_CONFIG','Calibrate on the same layout and load.')
        initial=request.initialState.model_dump() if request.initialState is not None else None
        for w in [*workloads,*calibration]:apply_opening_state(create_session(w),initial)
        digest=hashlib.sha256(json.dumps(request.model_dump(exclude={'key'}),sort_keys=True).encode()).hexdigest()
        with self.db() as db:
            self.authorize(db,id_,token)
            if request.key:
                prior=db.execute('SELECT * FROM jobs WHERE session=? AND request_key=?',(id_,request.key)).fetchone()
                if prior:
                    if prior['request_digest']!=digest:raise Error(409,'KEY_REUSED','This benchmark key has a different workload.')
                    return {'id':prior['id'],'status':prior['status'],'progress':prior['progress']}
            if db.execute("SELECT count(*) FROM jobs WHERE status IN ('queued','running')").fetchone()[0]>=2:
                raise Error(429,'BENCHMARK_BUSY','A benchmark is already running. Try again when it finishes.')
            job=secrets.token_urlsafe(24)
            db.execute('INSERT INTO jobs(id,session,status,request_key,request_digest) VALUES (?,?,?,?,?)',(job,id_,'queued',request.key,digest))
        self.executor.submit(self.run_job,job,workloads,request.scope,calibration,initial,request.kind)
        return {'id':job,'status':'queued','progress':0}

    def run_job(self,id_,workloads,scope,calibration,initial=None,kind='delivery'):
        started=time.perf_counter();started_cpu=time.thread_time()
        policies=['baseline','coupled_omashu'] if scope=='comparison' else ['baseline','adaptive_storage_only','adaptive_retrieval_only','coupled_omashu','frozen_weights','unbatched']
        scenarios=[workloads[0]['scenario']] if scope=='comparison' else ['normal','seasonal_surge','aisle_closure_crossing']
        fixed_pickup=kind=='pick' and scope=='comparison'
        runs=[];total=len(policies)*len(workloads)+(0 if fixed_pickup else 6*len(calibration))
        def check_budget():
            if time.thread_time()-started_cpu>180 or time.perf_counter()-started>900:
                raise TimeoutError('Benchmark processing budget exceeded.')
        def trial(config,policy,baseline):
            check_budget()
            return run_experiment(config,policy,baseline,initial,kind)
        try:
            with self.db() as db:db.execute("UPDATE jobs SET status='running' WHERE id=?",(id_,))
            calibrated=[]
            for storage in (() if fixed_pickup else ('nearest','abc','random')):
                for routing in ('fixed','return'):
                    choice={'storage':storage,'routing':routing}
                    trials=[]
                    for w in calibration:
                        with self.db() as db:
                            row=db.execute('SELECT status FROM jobs WHERE id=?',(id_,)).fetchone()
                            if not row or row['status']=='cancelled':return
                        trials.append(trial(w,'baseline',choice))
                        completed=len(calibrated)*len(calibration)+len(trials)
                        with self.db() as db:db.execute('UPDATE jobs SET progress=? WHERE id=?',(round(completed/total*100),id_))
                    score=(sum(r['unfinished'] for r in trials),sum(r['duration'] for r in trials))
                    calibrated.append({'choice':choice,'score':score})
            champion={'storage':'nearest','routing':'fixed'} if fixed_pickup else min(calibrated,key=lambda row:row['score'])['choice']
            for scenario in scenarios:
                for config in [w for w in workloads if w['scenario']==scenario]:
                    for policy in policies:
                        check_budget()
                        with self.db() as db:
                            row=db.execute('SELECT status FROM jobs WHERE id=?',(id_,)).fetchone()
                            if not row or row['status']=='cancelled':return
                        actual={**config,'scenario':scenario}
                        runs.append({**trial(actual,policy,champion),'scenario':scenario})
                        with self.db() as db:db.execute('UPDATE jobs SET progress=? WHERE id=?',(round((len(calibrated)*len(calibration)+len(runs))/total*100),id_))
            summaries=[]
            for scenario in scenarios:
                baseline=[r for r in runs if r['scenario']==scenario and r['policy']=='baseline']
                for policy in policies:
                    rows=[r for r in runs if r['scenario']==scenario and r['policy']==policy]
                    diffs=[a['duration']-b['duration'] for a,b in zip(baseline,rows)]
                    mean=statistics.mean(diffs);half=2.262*statistics.stdev(diffs)/math_sqrt(len(diffs))
                    summaries.append({'scenario':scenario,'policy':policy,'seeds':len(rows),
                      'duration':statistics.mean(r['duration'] for r in rows),'meters':statistics.mean(r['stats']['meters'] for r in rows),
                      'waitSeconds':statistics.mean(r['stats']['waitSeconds'] for r in rows),
                      'effortMinutes':statistics.mean((r['stats']['travelSeconds']+r['stats']['waitSeconds']+r['stats']['serviceSeconds'])/60 for r in rows),
                      'conflictsPer100':statistics.mean(100*r['stats']['conflictingEntryAttempts']/max(1,r['stats']['crossingEntries']) for r in rows),
                      'unfinished':sum(r['unfinished'] for r in rows),'timeouts':sum(r['outcome']=='timeout' for r in rows),
                      'difference':mean,'ci95':[mean-half,mean+half]})
            result={'engineVersion':VERSION,'simulationVersion':SIMULATION_VERSION,'presetVersion':1,'scope':scope,
                    'calibration':{'candidates':calibrated,'seeds':[] if fixed_pickup else [w['seed'] for w in calibration],'champion':champion,'workloads':[] if fixed_pickup else calibration},
                    'configuration':workloads[0],'initialState':initial,'kind':kind,'workloads':workloads,'runs':runs,'summaries':summaries,
                    'computeSeconds':round(time.perf_counter()-started,3),'cpuSeconds':round(time.thread_time()-started_cpu,3),
                    'assumptions':{'actors':workloads[0].get('cartCount',3),'cartCapacity':6,'metersPer40Pixels':2,'movementMetersPerSecond':1,
                                   'virtualDate':'2026-12-18','baseline':champion['storage']+' placement + '+champion['routing']+' rack-order open route',
                                   'reservationPolicy':'checkpoint-confirmed current-leg footprint claims; future return is unreserved',
                                   'clearanceEvidence':'reported junction/rack/dock checkpoints; elapsed forecasts never release claims',
                                   'machineObservation':'fixed-track controller reports; rack service and dock turning aprons excluded from the track',
                                   'machineMinimumLoopAreaPixels2':MIN_MACHINE_LOOP_AREA,
                                   'safetyVerification':'physicsGuardStops counts turn/swept-body interventions; completion alone is not zero-intervention proof',
                                   'maxSimulationSeconds':4800,'maxBenchmarkCpuSeconds':180,'maxBenchmarkWallSeconds':900,'dispatch':'automatic release subject to the same local road safety checks for all policies','waves':1 if kind=='pick' else 2,
                                   'repeatInterpretation':'Ten paired seeds with fixed pickup stock/orders; deterministic repeats can be identical and are not ten independent operational observations.',
                                   'pickupDispatch':POLICY_DESCRIPTION,
                                   'pickupStock':'Identical captured synthetic rack stock and exact pickup order for all seeds; 24-unit shelves.' if workloads[0].get('mode')=='pickup' else 'Captured opening stock; declared delivery/rush workload.'}}
            with self.db() as db:db.execute("UPDATE jobs SET status='complete',progress=100,result=? WHERE id=? AND status='running'",(json.dumps(result),id_))
        except Exception as exc:
            with self.db() as db:db.execute("UPDATE jobs SET status='failed',error=? WHERE id=?",(f'Benchmark failed: {type(exc).__name__}. Try again.',id_))

    def seasonal(self,id_,token,request=None):
        if os.environ.get('OMASHU_LAB_BENCHMARKS_DISABLED')=='1':
            raise Error(409,'BENCHMARK_WORKER_REQUIRED','Comparisons use the dedicated Lab worker. Refresh the Lab.')
        request=request or SeasonalRequest()
        initial=request.initialState.model_dump() if request.initialState is not None else None
        with self.db() as db:
            state=json.loads(self.authorize(db,id_,token)['state']);config=state['config']
            if not config.get('cargo'):raise Error(400,'CARGO_REQUIRED','Build a lorry load first.')
            apply_opening_state(create_session(config),initial)
            digest=hashlib.sha256(json.dumps({'kind':request.comparison,'config':config,'initial':initial},sort_keys=True).encode()).hexdigest()
            if request.key:
                previous=db.execute('SELECT * FROM jobs WHERE session=? AND request_key=?',(id_,request.key)).fetchone()
                if previous:
                    if previous['request_digest']!=digest:raise Error(409,'KEY_REUSED','This comparison key has a different workload.')
                    return {'id':previous['id'],'status':previous['status'],'progress':previous['progress']}
            else:
                previous=db.execute("SELECT * FROM jobs WHERE session=? AND id LIKE ? AND status IN ('queued','running')",(id_,request.comparison+'_%')).fetchone()
                if previous:return {'id':previous['id'],'status':previous['status'],'progress':previous['progress']}
            if db.execute("SELECT count(*) FROM jobs WHERE status IN ('queued','running')").fetchone()[0]>=2:
                raise Error(429,'BENCHMARK_BUSY','The comparison queue is full. Try again shortly.')
            job=request.comparison+'_'+secrets.token_urlsafe(24)
            db.execute('INSERT INTO jobs(id,session,status,request_key,request_digest) VALUES (?,?,?,?,?)',(job,id_,'queued',request.key,digest))
        self.executor.submit(self.run_seasonal,job,config,initial,request.comparison)
        return {'id':job,'status':'queued','progress':0}

    def run_seasonal(self,id_,config,initial=None,comparison='seasonal'):
        from .lab_seasonal_comparison import compare
        started=time.perf_counter();cpu=time.thread_time();checks=31
        def cancelled():
            nonlocal checks
            if time.thread_time()-cpu>180 or time.perf_counter()-started>900:raise TimeoutError('Comparison processing budget exceeded.')
            checks+=1
            if checks%32:return False
            with self.db() as db:
                row=db.execute('SELECT status FROM jobs WHERE id=?',(id_,)).fetchone()
                return not row or row['status']=='cancelled'
        def progress(value):
            with self.db() as db:db.execute("UPDATE jobs SET progress=? WHERE id=? AND status='running'",(value,id_))
        try:
            with self.db() as db:
                db.execute("UPDATE jobs SET status='running',progress=5 WHERE id=? AND status='queued'",(id_,))
            if cancelled():return
            result=compare(config,cancelled,initial,progress,comparison)
            if result:
                result['cpuSeconds']=round(time.thread_time()-cpu,3)
                result['assumptions'].update(maxBenchmarkCpuSeconds=180,maxBenchmarkWallSeconds=900)
                with self.db() as db:db.execute("UPDATE jobs SET status='complete',progress=100,result=? WHERE id=? AND status='running'",(json.dumps(result),id_))
        except Exception as exc:
            with self.db() as db:db.execute("UPDATE jobs SET status='failed',error=? WHERE id=? AND status!='cancelled'",(f'Comparison failed: {type(exc).__name__}. Try again.',id_))


def math_sqrt(n):return n**.5


def register_lab(app,store=None):
    router=APIRouter(prefix='/api/lab')
    initialization=threading.Lock()
    # Lazy construction avoids creating a file or worker merely by importing main.
    def storage():
        nonlocal store
        if store is None:
            with initialization:
                if store is None:store=LabStore(os.environ.get('OMASHU_LAB_DB',str(Path(tempfile.gettempdir())/'omashu-lab.sqlite3')))
        return store

    @router.get('/capabilities')
    def capabilities():
        return {'engineVersion':VERSION,'simulationVersion':SIMULATION_VERSION,'dedicatedBenchmarkWorker':os.environ.get('OMASHU_LAB_BENCHMARK_WORKER')=='1',
                'benchmarkJobsEnabled':os.environ.get('OMASHU_LAB_BENCHMARKS_DISABLED')!='1'}

    @router.post('/sessions')
    def create(body:SessionConfig,request:Request):
        return storage().create(body.model_dump(),request.client.host if request.client else 'anonymous')

    @router.get('/sessions/{session}')
    def get(session:str,authorization:str|None=Header(default=None)):
        st=storage()
        with st.db() as db:return snapshot(json.loads(st.authorize(db,session,authorization)['state']))

    @router.post('/sessions/{session}/commands')
    def mutate(session:str,body:Command,authorization:str|None=Header(default=None)):
        return storage().mutate(session,authorization,body)

    @router.post('/sessions/{session}/benchmarks')
    def benchmark(session:str,body:BenchmarkRequest,authorization:str|None=Header(default=None)):
        return storage().benchmark(session,authorization,body)

    @router.post('/sessions/{session}/seasonal-comparison')
    def seasonal(session:str,body:SeasonalRequest|None=None,authorization:str|None=Header(default=None)):
        return storage().seasonal(session,authorization,body)

    @router.get('/sessions/{session}/benchmarks/{job}')
    def results(session:str,job:str,authorization:str|None=Header(default=None)):
        st=storage()
        with st.db() as db:
            st.authorize(db,session,authorization,check_version=False)
            row=db.execute('SELECT * FROM jobs WHERE id=? AND session=?',(job,session)).fetchone()
            if not row:raise Error(404,'JOB_NOT_FOUND','Benchmark was not found.')
            return {'id':job,'status':row['status'],'progress':row['progress'],'error':row['error'],
                    'result':json.loads(row['result']) if row['result'] else None}

    @router.post('/sessions/{session}/benchmarks/{job}/cancel')
    def cancel(session:str,job:str,authorization:str|None=Header(default=None)):
        st=storage()
        with st.db() as db:
            st.authorize(db,session,authorization)
            db.execute("UPDATE jobs SET status='cancelled' WHERE id=? AND session=? AND status IN ('queued','running')",(job,session))
        return {'status':'cancelled'}

    app.include_router(router)


def create_lab_app(store=None):
    """Local integration harness: same routes and Python engine, no live DB startup."""
    app=FastAPI(title='Omashu isolated Lab')
    app.add_middleware(CORSMiddleware,allow_origins=['http://localhost:5173','http://127.0.0.1:5173'],
                       allow_methods=['GET','POST'],allow_headers=['Authorization','Content-Type'])
    @app.exception_handler(Error)
    async def failure(_,exc):
        return JSONResponse(status_code=exc.status,content={'error':{'code':exc.code,'message':str(exc)}})
    @app.get('/health')
    def health():return {'ok':True,'status':'ok','engineVersion':VERSION,'simulationVersion':SIMULATION_VERSION,'mode':'isolated-lab'}
    register_lab(app,store)
    return app
