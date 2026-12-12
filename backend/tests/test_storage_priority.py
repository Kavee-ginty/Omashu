from collections import Counter
from copy import deepcopy
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
from unittest.mock import patch
import pytest
from omashu import engine
from omashu.lab_simulation import create_session, command, tick, DAY
from test_batch_execution import _make_exec_client, _seed_sku


def fixture():
    layout={'zones':['Z1'],'nodes':[{'id':'D','kind':'dispatch'}, {'id':'R','kind':'receiving'}, *({'id':f'N{i}','kind':'intersection'} for i in (1,2,3))],
            'segments':[{'id':f'E{i}','from':a,'to':b,'lengthMeters':d,'status':'OPEN'} for i,(a,b,d) in enumerate([('R','D',1),('D','N1',1),('N1','N2',4),('N2','N3',5)])],
            'bins':[{'id':f'B{i}','zoneId':'Z1','accessNodeId':f'N{i}','maxEnvelope':'L','maxCapacityUnits':2,'status':'OPEN','handlingSeconds':1} for i in (1,2,3)]}
    ordinary={'id':'O','name':'Everyday goods','sizeEnvelope':'S','handlingUnit':'carton','expectedDemand':.3,'seasonTags':[]}
    holiday={**ordinary,'id':'H','name':'Christmas gifts','seasonTags':['festive']}
    events=[{'seasonTag':'festive','date':(DAY+timedelta(days=7)).isoformat(),'multiplier':3}]
    return {'layout':layout,'revision':1},ordinary,holiday,events


def recommend(state,sku,items,events,used=None,**kw):
    return engine.recommend_storage(state,sku,used or Counter(),{}, {},{'quantity':1},events,DAY,catalogue=items,**kw)


def test_ordinary_scan_preserves_capacity_needed_by_holiday_arrivals():
    state,ordinary,holiday,events=fixture();arrivals={'O':1,'H':2}
    normal=recommend(state,ordinary,[ordinary,holiday],[],arrivals=arrivals)['recommendation']
    aware=recommend(state,ordinary,[ordinary,holiday],events,arrivals=arrivals)['recommendation']
    assert normal['binId']=='B1' and aware['binId']=='B2'
    assert aware['trace']['ruleChecksFailed']==[]
    used=Counter({aware['binId']:1})
    for n in range(2):
        chosen=recommend(state,holiday,[ordinary,holiday],events,used,arrivals={'H':2-n})['recommendation']
        assert chosen['binId']=='B1';used['B1']+=1
    assert used['B1']==2


def test_roomy_shelves_do_not_force_ordinary_goods_further_away():
    state,ordinary,holiday,events=fixture();state['layout']['bins'][0]['maxCapacityUnits']=20
    assert recommend(state,ordinary,[ordinary,holiday],events,arrivals={'O':1,'H':2})['recommendation']['binId']=='B1'


def test_forecast_respects_size_and_physical_pending_capacity():
    state,ordinary,holiday,events=fixture();holiday['sizeEnvelope']='L';state['layout']['bins'][0]['maxEnvelope']='S'
    # Bulky holiday stock cannot reserve the small-only front shelf.
    assert recommend(state,ordinary,[ordinary,holiday],events,arrivals={'O':1,'H':2})['recommendation']['binId']=='B1'
    state['layout']['bins'][0]['status']='RESTRICTED'
    r=recommend(state,holiday,[ordinary,holiday],events,reserved=Counter({'B2':2}))
    assert r['recommendation']['binId']=='B3'
    assert {p['binId'] for p in r['rejected']}=={'B1','B2'}


def test_actual_pick_origin_and_return_change_storage_cost():
    state,ordinary,holiday,_=fixture()
    normal=recommend(state,holiday,[holiday],[])['recommendation']
    other=recommend(state,holiday,[holiday],[],outbound_trips={'Z1':{'origin':'N3','return':'N3'}})['recommendation']
    assert normal['binId']=='B1' and normal['storage']['pickRoundTripMeters']==2
    assert other['binId']=='B3' and other['storage']['pickRoundTripMeters']==0


def test_nearer_events_have_more_influence_and_expired_unrelated_events_do_not():
    _,ordinary,holiday,events=fixture()
    values=[]
    for days in (1,7,14,30):
        event={**events[0],'date':(DAY+timedelta(days=days)).isoformat()}
        values.append(engine.demand_for(holiday,[event],DAY))
    assert values==sorted(values,reverse=True) and values[0]>values[1]>values[2]>values[3]
    assert engine.demand_for(holiday,[{**events[0],'date':(DAY-timedelta(days=1)).isoformat()}],DAY)==.3
    assert engine.demand_for(ordinary,events,DAY)==.3


def test_real_calendar_new_year_and_existing_sku_names_match_the_right_occasion():
    day=date(2026,12,18)
    rows=[{'date':'2026-12-25','name':'Christmas Day'}, {'date':'2027-01-01','name':"New Year's Day"}]
    with patch.object(engine,'public_holidays',return_value=rows):events=engine.seasonal_events(day)
    new_year={'id':'NY','name':'New Year celebration supplies','expectedDemand':.3,'seasonTags':['general']}
    christmas={**new_year,'name':'Christmas decorations','seasonTags':['festive','year_end']}
    christmas_events=[e for e in events if e['occasion']=='christmas']
    new_year_events=[e for e in events if e['occasion']=='new_year']
    assert engine.demand_for(new_year,new_year_events,day)>.3
    assert engine.demand_for(christmas,new_year_events,day)==.3
    assert engine.demand_for(christmas,christmas_events,day)>.3
    assert engine.demand_for(new_year,christmas_events,day)==.3
    manual={'name':'New Year rush','date':'2027-01-01','seasonTag':'year_end','multiplier':3}
    assert engine.demand_for(christmas,[manual],day)==.3
    assert engine.demand_for(new_year,[manual],day)>.3


def test_unreachable_actual_return_dock_is_rejected_before_scoring():
    state,ordinary,holiday,_=fixture();state['layout']['nodes'].append({'id':'ISOLATED','kind':'intersection'})
    r=recommend(state,holiday,[ordinary,holiday],[],outbound_trips={'Z1':{'origin':'D','return':'ISOLATED'}})
    assert r['recommendation'] is None
    assert all('PICK_JOURNEY_REACHABLE' in item['trace']['ruleChecksFailed'] for item in r['rejected'])


def test_operational_recommendation_and_conveyor_use_shared_policy_without_stock_writes():
    client,db,_,_,headers,_=_make_exec_client()
    _seed_sku(client,headers,'HOLIDAY','Christmas gifts','HOLIDAY-01','S',.3)
    _seed_sku(client,headers,'ORDINARY','Everyday supplies','ORDINARY-01','S',.3)
    day=datetime.now(ZoneInfo('Asia/Colombo')).date()
    event={'name':'Christmas rush','seasonTag':'festive','date':(day+timedelta(days=7)).isoformat(),'multiplier':3}
    db.demand_events.append({'id':'TEST-RUSH','event':event})
    with patch('omashu.main.recommend_storage',wraps=engine.recommend_storage) as receiving:
        r=client.post('/api/placements/recommend',headers=headers,json={'skuId':'HOLIDAY','quantity':1,'planningDate':day.isoformat()})
        r.raise_for_status();assert receiving.call_count==1
        args=receiving.call_args
        assert args.args[7]==day and any(e['seasonTag']=='festive' for e in args.args[6])
        assert r.json()['recommendation']['storage']['demand']>.3
    manifest=client.post('/api/intake/manifests',headers=headers,json={'label':'Holiday delivery'}).json()['manifest']
    with patch('omashu.warehouse.recommend_storage',wraps=engine.recommend_storage) as conveyor:
        response=client.post(f"/api/intake/manifests/{manifest['id']}/scan",headers=headers,json={'barcode':'HOLIDAY-01'})
        response.raise_for_status();assert conveyor.call_count==1
        direct=engine.recommend_storage(*conveyor.call_args.args,**conveyor.call_args.kwargs)
        assert direct['recommendation']['binId']==r.json()['recommendation']['binId']
        assert direct['recommendation']['storage']['demand']>.3
    assert db.inventory==[] and db.stock_movements==[]


def test_real_api_keeps_the_front_shelf_for_the_later_holiday_scan():
    client,db,_,_,headers,_=_make_exec_client()
    _seed_sku(client,headers,'HOLIDAY','Christmas gifts','HOLIDAY-02','S',.3)
    _seed_sku(client,headers,'ORDINARY','Everyday supplies','ORDINARY-02','S',.3)
    state,_,_,_=fixture();state['layout']['bins'][0]['maxCapacityUnits']=1
    db.warehouse_state.update(layout=state['layout'])
    day=datetime.now(ZoneInfo('Asia/Colombo')).date()
    body={'skuId':'ORDINARY','quantity':1,'planningDate':day.isoformat()}
    normal=client.post('/api/placements/recommend',headers=headers,json=body);normal.raise_for_status()
    assert normal.json()['recommendation']['binId']=='B1'
    db.demand_events.append({'id':'RUSH','event':{'seasonTag':'festive','date':(day+timedelta(days=7)).isoformat(),'multiplier':3}})
    aware=client.post('/api/placements/recommend',headers=headers,json=body);aware.raise_for_status()
    assert aware.json()['recommendation']['binId']=='B2'
    holiday=client.post('/api/placements/recommend',headers=headers,json={**body,'skuId':'HOLIDAY'});holiday.raise_for_status()
    assert holiday.json()['recommendation']['binId']=='B1'
    assert db.inventory==[]
