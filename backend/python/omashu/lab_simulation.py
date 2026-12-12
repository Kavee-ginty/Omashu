"""Synthetic warehouse clock. Decisions call the same functions as live receiving.

No operational repository or database connection is imported by this module.
"""
from collections import Counter
from copy import deepcopy
from datetime import date
import hashlib
import json
import math
from pathlib import Path

from . import engine
from . import lab_seasonal
from .db import Error
from .shelves import allows_handling, handling_seconds
from . import lab_motion as motion
from . import lab_observations as observations
from . import lab_blockages as blockages
from . import traffic_resources, traffic_routing, traffic_progress
from .traffic_resources import leg_path
from .traffic_routing import earliest_route
from . import pickup_dispatch

LAYOUTS = ('reference', 'wide-aisles', 'compact', 'cross-aisle', 'shared-crossing')
LOADS = ('mixed', 'small', 'bulky', 'seasonal')
SCENARIOS = ('normal', 'seasonal_surge', 'aisle_closure_crossing')
POLICIES = ('coupled_omashu', 'baseline', 'adaptive_storage_only',
            'adaptive_retrieval_only', 'frozen_weights', 'unbatched')
VERSION = hashlib.sha256(Path(engine.__file__).read_bytes()).hexdigest()[:16]
SIMULATION_VERSION = hashlib.sha256(b''.join(Path(module.__file__).read_bytes() for module in
    (motion,observations,blockages,traffic_resources,traffic_routing,traffic_progress,lab_seasonal,pickup_dispatch))+Path(__file__).read_bytes()+Path(__file__).with_name('lab_seasonal_comparison.py').read_bytes()).hexdigest()[:16]
DAY = date(2026, 12, 18)
MAX_TICKS = 4800


def conditions(s):
    value=s['config'].get('conditions')
    if value is not None:return value
    scenario=s['config'].get('scenario','normal')
    return {'blockedAisle':scenario=='aisle_closure_crossing',
            'machineCrossing':scenario=='aisle_closure_crossing',
            'christmasNextWeek':scenario=='seasonal_surge'}


def catalog():
    names = ('Cotton shirts', 'Fabric rolls', 'Workwear', 'Bed linen', 'Towels', 'Packing supplies')
    return {**lab_seasonal.catalogue(), **{f'LAB-{i:02d}': {'id': f'LAB-{i:02d}', 'name': f'{names[i % 6]} {i:02d}',
             'barcode': f'990000{i:06d}', 'sizeEnvelope': ('S', 'M', 'L')[i % 3],
             'handlingUnit': 'carton', 'expectedDemand': round(.15 + (i % 9) / 12, 3),
             'seasonTags': ['festive'] if i % 3 == 0 else []} for i in range(1, 61)}}


def build_layout(preset):
    positions = [(800,175),(980,175),(1160,175),(1410,175),(800,830),(980,830),(1160,830)]
    if preset == 'wide-aisles':
        positions = [(860,140),(1140,140),(1420,140),(860,850),(1140,850)]
    elif preset == 'compact':
        positions = [(x,y) for y in (130,850) for x in (640,800,960,1120,1280,1440)] + [(1300,440),(1440,440)]
    elif preset == 'cross-aisle':
        positions = [(x,y) for x in (760,1020,1370) for y in (110,850)]
    elif preset == 'shared-crossing':
        positions = [(x,y) for x in (800,1080,1410) for y in (120,860)]
    racks = [{'id': f'R{i+1:02d}', 'x': x, 'y': y, 'width': 90 if preset=='compact' else 110, 'height': 220 if preset=='compact' else 255,
              'zoneId': f'Z{i % 3+1}'} for i,(x,y) in enumerate(positions)]
    # Fixed walls, conveyor and decoration share these same footprints in the renderer.
    obstacles = [(r['x'],r['y'],r['width'],r['height']) for r in racks]
    obstacles += [(360,435,410,80),(765,435,80,180),(805,610,390,80),
                  (470,80,145,90),(470,210,145,140), (470,830,85,180)]
    def free(x,y):
        return not any(a-28 < x < a+w+28 and b-28 < y < b+h+28 for a,b,w,h in obstacles)
    nodes = [{'id': f'N{x}_{y}', 'x': x, 'y': y, 'kind': 'intersection'}
             for x in sorted(set(range(480,1561,40)) | {int(r['x']-30) for r in racks} | {int(r['x']+r['width']+30) for r in racks}) for y in range(80,1121,40) if free(x,y)]
    by_xy = {(n['x'],n['y']):n for n in nodes}
    segments = []
    for (x,y),n in by_xy.items():
        for xy in ((next((xx for xx in sorted({p[0] for p in by_xy}) if xx>x), 9999),y),(x,y+40)):
            if xy in by_xy:
                segments.append({'id': f'E{len(segments)}', 'from': n['id'], 'to':by_xy[xy]['id'],
                                 'lengthMeters': (abs(x-xy[0])+abs(y-xy[1]))/20, 'status':'OPEN', 'capacity':1,
                                 'isSharedCrossing': y == 760 or xy[1] == 760})
    def nearest(x,y):
        return min(nodes,key=lambda n:(math.hypot(n['x']-x,n['y']-y),n['id']))
    receiving = nearest(940,760); receiving['kind'] = 'receiving'
    dispatch = nearest(1480,760); dispatch['kind'] = 'dispatch'
    # Remove disconnected decoration pockets from the walkable graph.
    provisional = {'nodes':nodes,'segments':segments}
    reachable,_ = engine.shortest(provisional, receiving['id'])
    nodes = [n for n in nodes if n['id'] in reachable]
    segments = [e for e in segments if e['from'] in reachable and e['to'] in reachable]
    bins = []
    for i,r in enumerate(racks):
        access = nearest(r['x']-55,r['y']+125)
        for shelf in (1,2,3):
            bins.append({'id':f'{r["id"]}-S{shelf}', 'rackId':r['id'], 'rackNumber':i+1,
                         'shelfNumber':shelf,'aisleId':f'A{i+1}', 'accessNodeId':access['id'],
                         'x':r['x'],'y':r['y'],'zoneId':r['zoneId'],'status':'OPEN',
                         'maxEnvelope': ('S','M','L')[(i+shelf)%3], 'maxCapacityUnits':24,
                         'handlingSeconds':(2,3,5)[shelf-1]})
    slots = [nearest(x,720)['id'] for x in (940,1040,1160)]
    # The visible road centre lines are the graph used by every route planner.
    lanes={nodes_by_id['x'] for nodes_by_id in nodes if nodes_by_id['id'] in {b['accessNodeId'] for b in bins}|set(slots)}
    lanes.update((640,1240,1560))
    road_nodes={n['id'] for n in nodes if n['x'] in lanes or n['y'] in (80,480,760,800,1120)}
    segments=[e for e in segments if e['from'] in road_nodes and e['to'] in road_nodes]
    road_layout={'nodes':nodes,'segments':segments}
    road_reachable,_=engine.shortest(road_layout,receiving['id'])
    # Retain exact shelf access links where an obstacle interrupts a main road.
    for target in {b['accessNodeId'] for b in bins}|set(slots)|{dispatch['id']}:
        if target not in road_reachable:
            _,parents=engine.shortest(provisional,receiving['id']);path=[receiving['id']];engine._append_leg(path,target,parents)
            pairs={frozenset((a,b)) for a,b in zip(path,path[1:])}
            ids={e['id'] for e in segments}
            segments.extend(e for e in provisional['segments'] if e['id'] not in ids and frozenset((e['from'],e['to'])) in pairs)
    used={e[key] for e in segments for key in ('from','to')}
    nodes=[n for n in nodes if n['id'] in used]
    degrees=Counter(e[key] for e in segments for key in ('from','to'))
    layout={'id':preset,'zones':['Z1','Z2','Z3'],'nodes':nodes,'segments':segments,'obstacles':obstacles,
            'bins':bins,'machines':[], 'racks':racks,'slots':slots,'junctions':[id_ for id_,degree in degrees.items() if degree!=2]}
    layout['blockSites']=blockages.block_sites(layout)
    return layout


def emit(s, category, reason, yes=(), no=(), actor=None, trace=None):
    t = deepcopy(trace) if trace else {'ruleChecksPassed':list(yes),'ruleChecksFailed':list(no),'reason':reason}
    t['timestampSec'] = s['tick']
    event = {'id':s['nextEvent'],'tick':s['tick'],'category':category,'actor':actor,'trace':t}
    s['nextEvent'] += 1
    s['events'] = (s['events']+[event])[-100:]
    return t


def bubble(s,v,message):
    v['bubble'] = message
    v['bubbleUntil'] = s['tick']+5


def create_session(config, seasonal_aware=True):
    layout = build_layout(config['layout'])
    cart_count=config.get('cartCount',3)
    if type(cart_count) is not int or not 1<=cart_count<=3:
        raise Error(400,'INVALID_CART_COUNT','Choose one, two or three carts.')
    layout['zones']=[f'Z{i+1}' for i in range(cart_count)]
    for i,rack in enumerate(layout['racks']):rack['zoneId']=f'Z{i%cart_count+1}'
    for bin_ in layout['bins']:
        bin_['zoneId']=next(r['zoneId'] for r in layout['racks'] if r['id']==bin_['rackId'])
    selected_blocks=blockages.selected_sites(config,layout)
    # The cargo showcase uses explicitly limited shelf space so incoming goods
    # genuinely compete for fast access. Both paired runs get identical capacity.
    if config.get('cargo') and config.get('mode')!='pickup':
        for b in layout['bins']:b['maxCapacityUnits']=8
    nodes = {n['id']:n for n in layout['nodes']}
    skus = catalog()
    lab_seasonal.validate(config, skus)
    manifest = config['manifest']
    if any(p['skuId'] not in skus or p['quantity'] != 1 for p in manifest):
        raise Error(400,'INVALID_WORKLOAD','Use the bundled catalogue and one handling unit per parcel.')
    s = {'revision':0,'tick':0,'config':deepcopy(config),'layout':layout,'engineVersion':VERSION,'simulationVersion':SIMULATION_VERSION,
         'workloadHash':hashlib.sha256(json.dumps(manifest,sort_keys=True).encode()).hexdigest(),
         'skus':skus,'seasonalAware':seasonal_aware,'placements':[], 'manifest':deepcopy(manifest),'scanned':0,'parcels':[], 'stock':[],
         'weights':{},'events':[],'nextEvent':1,'lorry':'parked','dockedAt':None,'phase':'delivery',
         'wave':1,'waiting':'','closure':None,'closures':[],'closureInjected':False,'reservations':[],
         'outbound':[],'outboundStarted':False,'loaded':0,
         'loader':{'x':460,'y':550,'heading':0,'carrying':False,'status':'idle'},
         'vehicles':[], 'stats':{'putaway':0,'picked':0,'meters':0,'waitSeconds':0,'trips':0,
                                'yields':0,'reroutes':0,'learningUpdates':0,'serviceSeconds':0,
                                'crossingEntries':0,'conflictingEntryAttempts':0,'travelSeconds':0,
                                'physicsGuardStops':0},'policy':'coupled_omashu'}
    for i,node in enumerate(layout['slots'][:cart_count]):
        n=nodes[node]
        s['vehicles'].append({'id':f'F{i+1}','zoneId':f'Z{i+1}','node':node,'home':node,
            'x':n['x'],'y':n['y'],'heading':0,'status':'loading','items':[], 'route':[],
            'routeIndex':0,'edgeProgress':0,'service':0,'confirmed':[], 'kind':'putaway',
            'taskId':None,'bubble':'','bubbleUntil':0,'approval':False,'travel':0,'travelSeconds':0,'wait':0})
    # Fixed synthetic opening stock makes the rack artwork reflect real session stock.
    # Small cartons fit every shelf envelope. Identical state is used by all policies.
    for v in s['vehicles']:observations.record_checkpoint(s,v,'arrive_dock')
    for i,r in enumerate(layout['racks']):
        s['stock'].append({'skuId':f'LAB-{3*(i+1):02d}','binId':f'{r["id"]}-S1','quantity':4})
    if selected_blocks:
        s['closures']=sorted({id_ for site in selected_blocks for id_ in site['segmentIds']})
        s['closure']=s['closures'][0];s['closureInjected']=True
        for edge in layout['segments']:
            if edge['id'] in s['closures']:edge['status']='CLOSED'
        for site in selected_blocks:
            emit(s,'closure',f"{site['label']} blocked: {site['location']}.",no=['SEGMENT_CLOSED'])
    if config.get('mode')=='pickup':
        if not config.get('cargo'):raise Error(400,'CARGO_REQUIRED','Choose the pickup order quantities.')
        # Synthetic fixture only, not a live placement decision. Pack large items
        # first so smaller cartons cannot consume their only feasible shelves.
        stock=Counter();used=Counter()
        for parcel in sorted(manifest,key=lambda p:-engine.SIZES.index(skus[p['skuId']]['sizeEnvelope'])):
            sku=skus[parcel['skuId']]
            eligible=[b for b in layout['bins'] if engine.fit(sku,b) and used[b['id']]<b['maxCapacityUnits']]
            if not eligible:raise Error(400,'PICKUP_CAPACITY','This pickup order exceeds the prepared racks. Reduce the quantities.')
            bin_=min(eligible,key=lambda b:(used[b['id']],engine.SIZES.index(b['maxEnvelope']),b['id']))
            stock[(sku['id'],bin_['id'])]+=1;used[bin_['id']]+=1
        s['stock']=[{'skuId':sku,'binId':bin_,'quantity':quantity} for (sku,bin_),quantity in stock.items()]
        s.update(phase='complete',lorry='empty',scanned=len(manifest))
        emit(s,'ready','Synthetic racks stocked for the pickup order.', ['ISOLATED_SYNTHETIC_SESSION','OPENING_STOCK_FIT','OPENING_STOCK_CAPACITY'])
    else:
        emit(s,'ready','Synthetic warehouse ready. Dock the lorry to begin.', ['ISOLATED_SYNTHETIC_SESSION'])
    s['machine']=motion.machine_for(layout) if conditions(s)['machineCrossing'] else None
    if s['machine']:
        layout['machines']=[{'id':'M1','pathNodeIds':s['machine']['route'],'speedPixelsPerSecond':20}]
        if s['machine'].get('held'):
            emit(s,'machine','Machine waiting in a clear holding spot while the selected aisles are blocked.', ['MACHINE_HELD_CLEAR'])
    return s


def inventory(s):
    return Counter({b['id']:sum(r['quantity'] for r in s['stock'] if r['binId']==b['id']) for b in s['layout']['bins']})


def pending(s):
    reserved=Counter()
    for p in s['parcels']:
        if p.get('binId'): reserved[p['binId']] += p['quantity']
    for v in s['vehicles']:
        if v['kind']=='putaway':
            for item in v['items']: reserved[item['binId']] += item['quantity']
    return reserved


def update_stock(s,item,delta):
    row=next((r for r in s['stock'] if r['skuId']==item['skuId'] and r['binId']==item['binId']),None)
    if row is None:
        row={'skuId':item['skuId'],'binId':item['binId'],'quantity':0};s['stock'].append(row)
    if row['quantity']+delta<0: raise Error(409,'STOCK_RESERVED','Stock no longer available.')
    row['quantity'] += delta


def plan_route(s,v):
    belief=s.get('trafficBeliefs',{}).get(v['id'])
    if belief and belief['checkpoint']!=v['node']:
        raise Error(409,'CHECKPOINT_REQUIRED','Wait for the next confirmed checkpoint before replanning.')
    parked=observations.stationary_actors(s,v['id'])
    occupied={o['node'] for o in parked}
    occupied.discard(v['node'])
    # Filter traversals using the rendered body, rather than treating vehicles as points.
    nodes={n['id']:n for n in s['layout']['nodes']}
    if s.get('machineObservation'):parked.append(s['machineObservation'])
    parked_poses={(o['id'] if o['id']=='M1' else 'F',o['x'],o['y'],o['heading']) for o in parked}
    claimed=motion.claimed_cells(s,v['id'])
    route_key=hash((v['node'],tuple(sorted(p['binId'] for p in v['items'])),
                    tuple(sorted(occupied)),tuple(sorted(parked_poses)),frozenset(claimed),
                    tuple(v.get('avoidEdges',[])),tuple(s.get('closures',[]))))
    if v.get('_failedRoute')==route_key:raise Error(409,'NO_OPEN_ROUTE','Wait for the reserved road to clear.')
    def clear(edge):
        if edge['id'] in v.get('avoidEdges',[]):return False
        if edge['from'] in occupied or edge['to'] in occupied:return False
        a,b=motion.xy(nodes[edge['from']]),motion.xy(nodes[edge['to']])

        return all(motion.stationary_edge_clear(a,b,pose) for pose in parked_poses)
    safe_layout={**s['layout'],'segments':[e for e in s['layout']['segments'] if clear(e)]}
    state={'layout':safe_layout,'revision':s['revision']}
    try:route=engine.route_batch_stops(state,v['node'],[p['binId'] for p in v['items']],return_node=v['home'])
    except Error:
        # A later occupied rack must not prevent leaving the current checkpoint.
        # Defer inaccessible stops, then replan after the next confirmed arrival.
        distances,_=engine.shortest(safe_layout,v['node'])
        reachable=[p['binId'] for p in v['items'] if engine.bin_for(s['layout'],p['binId'])['accessNodeId'] in distances]
        if reachable:
            next_bin=min(reachable,key=lambda bid:(distances[engine.bin_for(s['layout'],bid)['accessNodeId']],bid))
            route=engine.route_batch_stops(state,v['node'],[next_bin],return_node=v['node'])
        elif v['node']!=v['home'] and v['home'] in distances:
            route=engine.route_batch_stops(state,v['node'],[],return_node=v['home'])
        else:
            v['_failedRoute']=route_key;raise
    first_leg=leg_path(route['pathNodeIds'],0,{engine.bin_for(s['layout'],p['binId'])['accessNodeId'] for p in v['items']})

    v.pop('_failedRoute',None)
    if s['policy'] not in ('baseline','adaptive_storage_only') and len(first_leg)>1:
        unreserved={**s['layout'],'segments':[e for e in s['layout']['segments'] if e['status']=='OPEN' and e['id'] not in v.get('avoidEdges',[]) and e['from'] not in occupied and e['to'] not in occupied and all(motion.stationary_edge_clear(motion.xy(nodes[e['from']]),motion.xy(nodes[e['to']]),pose) for pose in parked_poses)]}
        try:
            timed=earliest_route(unreserved,v['node'],first_leg[-1],s['tick'],observations.forecasts(s,v['id']))
            if timed['path']:
                endpoint=route['pathNodeIds'].index(first_leg[-1])
                route['pathNodeIds']=timed['path']+route['pathNodeIds'][endpoint+1:]
                route['trace']['reason']='Earliest forecast arrival at the next checkpoint, including waiting; entry still requires confirmed clearance.'
        except ValueError:pass
    # Baseline visits rack IDs in a fixed order using the same open-edge Dijkstra.
    if s['policy'] in ('baseline','adaptive_storage_only'):
        path=[v['node']]
        style=s.get('baselineChoice',{}).get('routing','fixed')
        return_node=route['returnNodeId']
        for bid in sorted(route['orderedBinIds']):
            target=engine.bin_for(s['layout'],bid)['accessNodeId']
            _,parents=engine.shortest(safe_layout,path[-1]);engine._append_leg(path,target,parents)
            if style=='return':
                _,parents=engine.shortest(safe_layout,path[-1]);engine._append_leg(path,return_node,parents)
        _,parents=engine.shortest(safe_layout,path[-1]);engine._append_leg(path,return_node,parents)
        route['pathNodeIds']=path
        route['trace']['reason']=f'{style.title()} rack-order baseline using open shortest paths and the same safety checks.'
    v['route']=route['pathNodeIds'];v['routeIndex']=0;v['edgeProgress']=0;v['routeClaimed']=v.get('routeClaimed',False)
    observations.record_checkpoint(s,v,'start_leg')
    emit(s,'routing',route['trace']['reason'],actor=v['id'],trace=route['trace'])


def dispatch(s,vehicle):
    v=next((v for v in s['vehicles'] if v['id']==vehicle),None)
    if not v or v['status']!='ready' or not v['items'] or v.get('cartHandling') or s['tick']<=v.get('boardedAt',-1):
        raise Error(409,'NOT_READY','This forklift is not ready to dispatch.')
    v['taskId']=f'TSK-{s["wave"]:02d}{s["nextEvent"]:04d}'
    v['avoidEdges']=[]
    v['confirmed']=[];v['travel']=0;v['travelSeconds']=0;v['wait']=0
    plan_route(s,v)
    v['status']='traveling'
    bubble(s,v,'Start storing' if v['kind']=='putaway' else 'Start pick')
    emit(s,'dispatch',f'{v["taskId"]}: dispatch confirmed.', ['EXPLICIT_DISPATCH','LOAD_CAPACITY'],actor=v['id'])


def check_entry(s,v,edge):
    """Hard segment and target-node checks precede movement for every policy."""
    if edge['status']!='OPEN': return 'CLOSED_SEGMENT'
    arrival=v['route'][v['routeIndex']+1]
    for other in s['vehicles']:
        if other['id']==v['id']:continue
        if other['node']==arrival: return 'SEGMENT_OCCUPIED'
    for r in s['reservations']:
        if r['actor']!=v['id'] and (r['edge']==edge['id'] or r['target']==arrival):return 'SEGMENT_OCCUPIED'
    target=next(n for n in s['layout']['nodes'] if n['id']==arrival)
    if not motion.machine_window_clear(s,v,motion.xy(target),edge['lengthMeters']):return 'MACHINE_CLEARANCE'
    return None


def service_node(s,v):
    items=[p for p in v['items'] if engine.bin_for(s['layout'],p['binId'])['accessNodeId']==v['node']]
    if not items:return False
    if not v['service']:
        v['service']=max(1,max(handling_seconds(engine.bin_for(s['layout'],p['binId'])) for p in items))+1
        v['cartHandling']={'kind':v['kind'],'startedAt':s['tick'],'duration':v['service']-1,'binId':items[0]['binId'],'dismount':not v.get('workerStanding',False)}
        v['workerStanding']=True
        observations.record_checkpoint(s,v,'arrive_rack')
        bubble(s,v,f"I'm at Rack {engine.bin_for(s['layout'],items[0]['binId'])['rackNumber']}")
        emit(s,'arrival',f'{v["taskId"]}: arrived at the rack.', ['RACK_REACHED'],actor=v['id'])
    v['service']-=1
    s['stats']['serviceSeconds']+=1
    if v['service']:return True
    for item in items:
        b=engine.bin_for(s['layout'],item['binId'])
        if v['kind']=='putaway':
            yes,no,reason=engine.slot_checks(s['skus'][item['skuId']],b,item['quantity'],inventory(s),engine.shortest(s['layout'],engine.station(s['layout'],'dispatch'))[0])
            if no:
                v['status']='blocked';emit(s,'blocked',reason,yes,no,v['id']);return True
        update_stock(s,item,item['quantity'] if v['kind']=='putaway' else -item['quantity'])
        if v['kind']=='pick':v.setdefault('cargo',[]).append(deepcopy(item))
        s['stats']['putaway' if v['kind']=='putaway' else 'picked']+=item['quantity']
        v['confirmed'].append({'sku_id':item['skuId'],'zone_id':b['zoneId']})
        v['items'].remove(item)
    v['routeClaimed']=False
    v.pop('cartHandling',None)
    observations.record_checkpoint(s,v,'service_complete')
    bubble(s,v,'Mark stored' if v['kind']=='putaway' else 'Package Picked')
    emit(s,'confirmation',f'{v["taskId"]}: {len(items)} parcel(s) confirmed at the shelf.', ['SERVICE_COMPLETE','STOCK_CONFIRMED_ONCE'],actor=v['id'])
    return True


def advance_vehicle(s,v):
    if v['status']!='traveling':return
    if not v.get('routeClaimed'):
        try:plan_route(s,v)
        except Error:
            v['wait']+=1;s['stats']['waitSeconds']+=1
            bubble(s,v,'Waiting for a clear road');return
        nodes={n['id']:n for n in s['layout']['nodes']}
        path=leg_path(v['route'],v['routeIndex'],{engine.bin_for(s['layout'],p['binId'])['accessNodeId'] for p in v['items']})
        cells=motion.checkpoint_cells(nodes,path,s['trafficBeliefs'][v['id']]['heading'])
        if cells.intersection(motion.claimed_cells(s,v['id'])):
            bubble(s,v,'Waiting for a clear road');v['wait']+=1;s['stats']['waitSeconds']+=1;return
        v['routeClaimed']=True
    handling=v.get('cartHandling')
    if handling and handling['kind']=='board':
        if s['tick']<handling['startedAt']+handling['duration']:
            s['stats']['serviceSeconds']+=1
            return
        v.pop('cartHandling',None);v['workerStanding']=False;v['boardedAt']=s['tick']
        return
    if v.get('workerStanding') and not handling:
        v['cartHandling']={'kind':'board','startedAt':s['tick'],'duration':2}
        s['stats']['serviceSeconds']+=1
        return
    if not v['edgeProgress'] and service_node(s,v):return
    if v['routeIndex']>=len(v['route'])-1:
        # Align at the dock while the driver is seated, before unloading begins.
        if not v['items'] and not v.get('cartHandling') and abs(v['heading'])>.01:
            if motion.turn_clear(s,v,0):
                v['heading']=0;s['stats']['travelSeconds']+=1;v['travelSeconds']+=1
            else:
                s['stats']['physicsGuardStops']+=1;v['wait']+=1;s['stats']['waitSeconds']+=1
                bubble(s,v,'Waiting for turning space')
            return
        if v['items']:
            observations.record_checkpoint(s,v,'arrive_dock' if v['node']==v['home'] else 'section_clear')
            v['routeClaimed']=False
            return
        if v.get('cargo'):
            handling=v.get('cartHandling')
            if not handling:
                v['cartHandling']={'kind':'unload','startedAt':s['tick'],'duration':4,'dismount':not v.get('workerStanding',False)}
                v['workerStanding']=True
                s['stats']['serviceSeconds']+=1
                return
            if s['tick']<handling['startedAt']+handling['duration']:
                s['stats']['serviceSeconds']+=1
                return
            v.pop('cartHandling',None)
        if v['kind']=='pick' and s['policy']!='frozen_weights':
            s['weights']=engine.learned_weights_for_skus(s['weights'],v['confirmed'],v['travelSeconds']*1000,v['wait']*1000)
            s['stats']['learningUpdates']+=len(v['confirmed'])
            emit(s,'learning','Shared Python learning updated zone weights from confirmed pick costs.', ['MYCELIUM_W_NEXT'],actor=v['id'])
        if v['kind']=='pick':
            for i,item in enumerate(v.pop('cargo',[])):
                s['outbound'].append({**item,'id':f'OUT-{s["nextEvent"]}-{i}', 'enteredAt':s['tick']+i*2,
                                      'startDistance':637+v['x']-870})
        s['stats']['trips']+=1;v['status']='loading';v['kind']='putaway';v['routeClaimed']=False
        observations.record_checkpoint(s,v,'arrive_dock')
        bubble(s,v,'Completed');emit(s,'complete',f'{v["taskId"]}: returned to loading position.', ['RETURN_CONFIRMED'],actor=v['id'])
        return
    a=v['route'][v['routeIndex']];b=v['route'][v['routeIndex']+1]
    edge=next(e for e in s['layout']['segments'] if {e['from'],e['to']}=={a,b})
    if not v['edgeProgress']:
        fail=check_entry(s,v,edge)
        if fail:
            s['stats']['waitSeconds']+=1;v['wait']+=1
            s['stats']['conflictingEntryAttempts']+=1
            if fail=='SEGMENT_OCCUPIED' and v['wait']%3==0:
                try:
                    plan_route(s,v)
                    s['stats']['reroutes']+=1
                    bubble(s,v,'Yielding onto a clear route')
                    return
                except Error:
                    pass
            if fail=='CLOSED_SEGMENT':
                observations.record_checkpoint(s,v,'blocked')
                v['approval']=True;v['status']='blocked';v['routeClaimed']=False;bubble(s,v,'Blocked aisle. Approve reroute')
            elif fail=='MACHINE_CLEARANCE' and v['wait']%3==0:
                try:
                    plan_route(s,v);s['stats']['reroutes']+=1
                    bubble(s,v,'Taking a clear route');return
                except Error:pass
            else:bubble(s,v,'Waiting for crossing' if fail=='MACHINE_CLEARANCE' else 'Waiting for clear aisle')
            if not s['events'] or s['events'][-1]['actor']!=v['id'] or s['events'][-1]['trace']['ruleChecksFailed']!=[fail]:
                s['stats']['yields']+=1
                emit(s,'wait','Wait before entering the segment. '+fail.replace('_',' ').lower()+'.', ['SAFE_HOLD'],[fail],v['id'])
            return
        s['reservations'].append({'edge':edge['id'],'target':b,'actor':v['id']})
        if edge['isSharedCrossing']:s['stats']['crossingEntries']+=1
    nodes={n['id']:n for n in s['layout']['nodes']};start,end=nodes[a],nodes[b]
    heading=math.degrees(math.atan2(end['x']-start['x'],start['y']-end['y']))
    if abs(((heading-v['heading']+540)%360)-180)>.01:
        if motion.turn_clear(s,v,heading):
            v['heading']=heading;s['stats']['travelSeconds']+=1;v['travelSeconds']+=1
        else:
            s['stats']['physicsGuardStops']+=1
            bubble(s,v,'Waiting for turning space');v['wait']+=1;s['stats']['waitSeconds']+=1
            v.setdefault('avoidEdges',[]).append(edge['id'])
            try:plan_route(s,v)
            except Error:v['avoidEdges']=[]
        return
    delta=min(1-v['edgeProgress'],1/edge['lengthMeters'])
    progress=min(1,v['edgeProgress']+delta)
    target=(start['x']+(end['x']-start['x'])*progress,start['y']+(end['y']-start['y'])*progress)
    blocker=motion.movement_blocker(s,v,target,heading)
    if blocker:
        s['stats']['physicsGuardStops']+=1
        s['stats']['waitSeconds']+=1;v['wait']+=1
        bubble(s,v,'Waiting for machine' if blocker=='MACHINE_CLEARANCE' else 'Waiting for clear aisle')
        if v['wait']%5==1:emit(s,'wait','Hold until the vehicle footprint is clear.', ['SAFE_HOLD'],[blocker],v['id'])
        if not v['edgeProgress'] and v['wait']%5==1:
            try:plan_route(s,v)
            except Error:pass
        return
    v['edgeProgress']+=delta
    v['x']=start['x']+(end['x']-start['x'])*progress
    v['y']=start['y']+(end['y']-start['y'])*progress
    v['heading']=math.degrees(math.atan2(end['x']-start['x'],start['y']-end['y']))
    s['stats']['meters']+=edge['lengthMeters']*delta;v['travel']+=edge['lengthMeters']*delta
    s['stats']['travelSeconds']+=1;v['travelSeconds']+=1
    if progress>=1:
        v['node']=b;v['routeIndex']+=1;v['edgeProgress']=0
        s['reservations']=[r for r in s['reservations'] if r['actor']!=v['id']]
        if b in s['layout']['junctions']:observations.record_checkpoint(s,v)


def scan(s,p):
    pressure={v['zoneId']:(sum(i['quantity'] for i in v['items'])/6+.5*(v['status']=='traveling')) for v in s['vehicles']}
    sku=s['skus'][p['skuId']]
    events=[{'date':'2026-12-25','seasonTag':'festive','multiplier':engine.DEFAULT_SEASONAL_MULTIPLIER}] if conditions(s)['christmasNextWeek'] else []
    if s['config'].get('cargo'):
        events=lab_seasonal.calendar_events(s['config'],DAY) if s['seasonalAware'] else []
    trips={v['zoneId']:{'origin':v['home'],'return':v['home']} for v in s['vehicles']}
    arrivals=Counter(p['skuId'] for p in s['manifest'][s['scanned']:])
    arrivals.update(p['skuId'] for p in s['parcels'] if not p.get('binId'))
    result=engine.recommend_storage({'layout':s['layout'],'revision':s['revision']},sku,inventory(s),pressure,
                       s['weights'].get(sku['id'],{}),{'quantity':p['quantity']},events,DAY,
                       catalogue=s['skus'].values(),arrivals=arrivals,reserved=pending(s),outbound_trips=trips)
    chosen=result['recommendation']
    if not chosen:
        s['waiting']='No eligible shelf. Review decision details.'
        emit(s,'blocked',s['waiting'],no=['NO_ELIGIBLE_SHELF']);return False
    if s['policy'] in ('baseline','adaptive_retrieval_only','placement_baseline'):
        distances,_=engine.shortest(s['layout'],engine.station(s['layout'],'dispatch'))
        style=s.get('baselineChoice',{}).get('storage','nearest')
        candidates=sorted(result['ranked'],key=lambda r:r['binId'])
        if s['policy']=='placement_baseline':chosen=candidates[0]
        elif style=='random':chosen=candidates[min(len(candidates)-1,int(p.get('draw',0)*len(candidates)))]
        else:
            target=0 if style=='nearest' else int((1-sku['expectedDemand'])*max(distances.values()))
            chosen=min(candidates,key=lambda r:(abs(distances[engine.bin_for(s['layout'],r['binId'])['accessNodeId']]-target),r['binId']))
        chosen['trace']['reason']=('First available eligible shelf by stable shelf ID, after shared hard feasibility checks.' if s['policy']=='placement_baseline' else f'{style.title()} eligible shelf baseline, after shared hard feasibility checks.')
    if s['config'].get('cargo'):
        normal=engine.recommend_storage({'layout':s['layout'],'revision':s['revision']},sku,inventory(s),pressure,
                          s['weights'].get(sku['id'],{}),{'quantity':p['quantity']},[],DAY,
                          catalogue=s['skus'].values(),arrivals=arrivals,reserved=pending(s),outbound_trips=trips)['recommendation']
        event=next((e for e in events if e['theme']==sku.get('theme')),None)
        reason=(f"{sku['name']}: {event['theme'].replace('_',' ').title()} rush in {event['days']} days. " if event else f"{sku['name']}: normal demand. ")
        reason+=f"Store at {chosen['binId']}. Actual pick round trip: {chosen['storage']['pickRoundTripMeters']:g} m. "
        reason+=('Demand priorities change the best eligible shelf.' if normal and normal['binId']!=chosen['binId'] else 'This remains the best eligible shelf.')
        if s['policy']=='placement_baseline':reason=chosen['trace']['reason']
        chosen['trace']['timestampSec']=s['tick']
        placement={'tick':s['tick'],'id':p['id'],'skuId':sku['id'],'theme':sku['theme'],'binId':chosen['binId'],
                   'alternatives':[r['binId'] for r in result['ranked'] if r['binId']!=chosen['binId']][:3],
                   'normalBinId':normal['binId'] if normal else None,'reason':reason,
                   'pickRoundTripMeters':chosen['storage']['pickRoundTripMeters'],'priority':chosen['storage']['priority'],
                   'demand':engine.demand_for(sku,events,DAY),'baseDemand':sku['expectedDemand'],'trace':chosen['trace']}
        s['latestPlacement']=placement;s['placements']=(s['placements']+[placement])[-120:]
    p.update(binId=chosen['binId'],zoneId=chosen['zoneId'],scannedAt=s['tick'])
    emit(s,'placement',chosen['trace']['reason'],trace=chosen['trace'])
    return True


def tick(s,automatic=False,auto_dispatch=False):
    s['tick']+=1;s['waiting']=''
    if s['tick']>=MAX_TICKS:
        s['phase']='timeout';s['waiting']='Time limit reached with unfinished work.';return
    if s['lorry']=='docking' and s['tick']>=s['dockedAt']:
        s['lorry']='unloading';emit(s,'intake','Lorry docked. Conveyor unloading started.', ['DOCK_ALIGNED'])
    if conditions(s)['blockedAisle'] and not s['closureInjected'] and s['tick']>=35:
        candidate=next((v for v in s['vehicles'] if v['status']=='traveling' and v['routeIndex']+3<len(v['route'])),None)
        if candidate:
            a,b=candidate['route'][candidate['routeIndex']+2:candidate['routeIndex']+4]
            edge=next(e for e in s['layout']['segments'] if {e['from'],e['to']}=={a,b})
            edge['status']='CLOSED';s['closure']=edge['id'];s['closures']=[edge['id']];s['closureInjected']=True
            emit(s,'closure','An aisle segment is blocked. Routes must avoid it.',no=['SEGMENT_CLOSED'])
    # Downstream first, then scan, then bounded upstream arrivals.
    if s['phase']=='picking':
        load_pickup_carts(s)
    handling_actors=set()
    for p in list(s['parcels']):
        if p.get('binId'):
            v=next(v for v in s['vehicles'] if v['zoneId']==p['zoneId'])
            if s['tick']-p['scannedAt']>=5:
                if v['status']=='loading' and len(v['items'])<6:
                    if v['id'] in handling_actors:continue
                    handling_actors.add(v['id'])
                    handling=v.get('cartHandling')
                    if not handling:
                        v['cartHandling']={'kind':'load','startedAt':s['tick'],'duration':4,'parcelId':p['id'],'dismount':not v.get('workerStanding',False)}
                        v['workerStanding']=True
                        s['stats']['serviceSeconds']+=1
                        continue
                    if s['tick']<handling['startedAt']+handling['duration']:
                        s['stats']['serviceSeconds']+=1
                        continue
                    v.pop('cartHandling',None)
                    v['items'].append({k:p[k] for k in ('skuId','quantity','binId')});s['parcels'].remove(p)
                    if len(v['items'])>=(1 if s['policy']=='unbatched' else 6):v['status']='ready';bubble(s,v,'Ready to dispatch')
                else:s['waiting']=f'Waiting for Lane {v["zoneId"]}'
        elif s['tick']-p['enteredAt']>=5:
            scan(s,p)
    if s['lorry']=='unloading' and s['scanned']<len(s['manifest']) and s['tick']%2==0:
        if len(s['parcels'])<8:
            p=deepcopy(s['manifest'][s['scanned']]);p.update(id=f'PKG-{s["scanned"]+1}',enteredAt=s['tick'])
            s['parcels'].append(p);s['scanned']+=1
        else:s['waiting']='Conveyor buffer full. Unloading paused.'
    if s['scanned']==len(s['manifest']) and not s['parcels']:
        s['lorry']='empty'
        for v in s['vehicles']:
            if v['status']=='loading' and v['items']:v['status']='ready';bubble(s,v,'Delivery end. Dispatch partial load')
    s['_motion_start']={v['id']:motion.xy(v) for v in s['vehicles']}
    s['_heading_start']={v['id']:v['heading'] for v in s['vehicles']}
    if s.get('machine'):
        s['_heading_start']['M1']=s['machine']['heading']
        s['_machine_start']=motion.xy(s['machine']);motion.advance_machine(s)
        observations.record_machine(s)
    for v in s['vehicles']:
        if automatic and v['approval']:
            try:
                plan_route(s,v);v['approval']=False;v['status']='traveling'
            except Error:bubble(s,v,'Waiting for a clear reroute')
        if (automatic or auto_dispatch) and v['status']=='ready':
            try:dispatch(s,v['id'])
            except Error:
                bubble(s,v,'Waiting for an open route')
        advance_vehicle(s,v)
    s.pop('_motion_start',None);s.pop('_machine_start',None);s.pop('_heading_start',None)
    # Resolve one stable explanation after all lane and intake work.
    held=sorted({p['zoneId'] for p in s['parcels'] if p.get('zoneId') and
                 next(v for v in s['vehicles'] if v['zoneId']==p['zoneId'])['status']!='loading'})
    approvals=[v['zoneId'] for v in s['vehicles'] if v['approval']]
    if approvals:s['waiting']='Reroute approval needed: '+', '.join(approvals)
    elif held:s['waiting']='Unloading held for '+', '.join(held)+f" · {len(s['parcels'])} parcels queued"
    elif len(s['parcels'])>=8:s['waiting']='Conveyor buffer full. Waiting for downstream space.'
    elif not any(e['category']=='blocked' and e['tick']==s['tick'] for e in s['events']):s['waiting']=''
    loader=s['loader']
    if s['phase']=='picking':
        target=(300,480) if loader['carrying'] else (350,520)
        dx,dy=target[0]-loader['x'],target[1]-loader['y'];distance=math.hypot(dx,dy)
        if distance:
            step=min(16,distance);loader['x']+=dx/distance*step;loader['y']+=dy/distance*step
            loader['heading']=math.degrees(math.atan2(dx,-dy));loader['status']='loading'
        if distance<=16:
            if loader['carrying']:
                loader['carrying']=False;s['loaded']+=1
            else:
                ready=next((p for p in s['outbound'] if s['tick']-p['enteredAt']>=16),None)
                if ready:s['outbound'].remove(ready);loader['carrying']=True
    if s['lorry']=='empty' and not s['parcels'] and not s.get('rushQueue') and all(v['status']=='loading' and not v['items'] for v in s['vehicles']):
        if not s['outbound'] and not loader['carrying']:
            s['phase']='complete';loader['status']='idle'
            if auto_dispatch and not automatic and not s['outboundStarted'] and not s['config'].get('cargo'):
                pick_wave(s)


def pickup_trip_estimator(s):
    """Bounded route-work estimate using open roads and reported stopped bodies.

    Common to every benchmark policy. Actual route planning, checkpoint claims,
    machine windows and physical guards still run before any cart movement.
    """
    bins={b['id']:b for b in s['layout']['bins']}
    nodes={n['id']:n for n in s['layout']['nodes']}
    layouts={};distances={};forecasts={}

    def cost(v,items):
        if any(i['binId'] not in bins or bins[i['binId']]['status']!='OPEN'
               or not engine.fit(s['skus'][i['skuId']],bins[i['binId']])
               or not allows_handling(s['skus'][i['skuId']],bins[i['binId']]) for i in items):return math.inf
        if v['id'] not in layouts:
            parked=observations.stationary_actors(s,v['id'])
            if s.get('machineObservation'):parked.append(s['machineObservation'])
            occupied={o['node'] for o in parked if o.get('node')};occupied.discard(v['node'])
            poses=[(o['id'] if o['id']=='M1' else 'F',o['x'],o['y'],o['heading']) for o in parked]
            layouts[v['id']]={**s['layout'],'segments':[e for e in s['layout']['segments']
                if e['status']=='OPEN' and e['from'] not in occupied and e['to'] not in occupied
                and all(motion.stationary_edge_clear(motion.xy(nodes[e['from']]),motion.xy(nodes[e['to']]),p) for p in poses)]}
            forecasts[v['id']]=observations.forecasts(s,v['id'])
        layout=layouts[v['id']]
        stops={bins[i['binId']]['accessNodeId'] for i in items}
        clock=s['tick'];current=v['node'];work=0
        while stops or current!=v['home']:
            key=(v['id'],current)
            if key not in distances:distances[key]=engine.shortest(layout,current)
            lengths,_=distances[key]
            if any(n not in lengths for n in stops) or (not stops and v['home'] not in lengths):return math.inf
            target=min(stops,key=lambda n:(lengths[n],n)) if stops else v['home']
            travel=lengths[target]
            if forecasts[v['id']]:
                try:travel=earliest_route(layout,current,target,clock,forecasts[v['id']])['arrival']-clock
                except ValueError:return math.inf
            clock+=travel;work+=travel;current=target
            if target in stops:
                service=max(1,max(handling_seconds(bins[i['binId']]) for i in items
                                  if bins[i['binId']]['accessNodeId']==target))+1
                work+=service+2;clock+=service+2;stops.remove(target)
        # The existing return unload takes four seconds. Prefer fewer trips on ties.
        return work+4
    return cost


def load_pickup_carts(s):
    orders=s.get('rushQueue',[])
    idle=[v for v in s['vehicles'] if v['status']=='loading' and not v['items']
          and not v.get('cargo') and not v.get('cartHandling')]
    if not orders or not idle:return
    # Retry a temporarily inaccessible batch after a checkpoint/configuration
    # change or five ticks, rather than solving the same blocked queue each tick.
    signature=(len(orders),tuple((v['id'],v['node'],v['status'],v.get('routeClaimed',False)) for v in s['vehicles']),tuple(s.get('closures',[])))
    previous=s.get('_pickupDispatchAttempt',{})
    if previous.get('signature')==repr(signature) and s['tick']-previous['tick']<5:return
    s['_pickupDispatchAttempt']={'signature':repr(signature),'tick':s['tick']}
    plans=pickup_dispatch.pickup_batches(orders,idle,pickup_trip_estimator(s))
    selected=set()
    for plan in plans:
        v=next(v for v in idle if v['id']==plan['vehicleId'])
        v['items']=[orders[i] for i in plan['indices']]
        selected.update(plan['indices']);v['kind']='pick';v['status']='ready'
        zones=sorted({engine.bin_for(s['layout'],i['binId'])['zoneId'] for i in v['items']})
        emit(s,'dispatch',f"Pickup batch: {sum(i['quantity'] for i in v['items'])}/6 units across {', '.join(zones)}; "
             f"estimated trip effort {plan['estimatedSeconds']:.1f}s. Shared-queue batching compares combined and split trips; road clearance is checked before movement.",
             ['LOAD_CAPACITY','OPEN_PICK_JOURNEY','CROSS_ZONE_PICKUP'],actor=v['id'])
    s['rushQueue']=[r for i,r in enumerate(orders) if i not in selected]
    if not plans:emit(s,'blocked','Pickup queue is waiting for an open journey and confirmed road clearance.',no=['OPEN_PICK_JOURNEY'])


def pick_wave(s, rush=False):
    rush=rush or s['config'].get('mode')=='pickup'
    if s['phase']!='complete':raise Error(409,'DELIVERY_ACTIVE','Finish the current trips first.')
    rows=[r for r in s['stock'] if r['quantity']>0]
    orders=[]
    if rush:
        available=Counter({(r['skuId'],r['binId']):r['quantity'] for r in rows})
        for sku in s['config'].get('rushManifest') or []:
            row=next((r for r in rows if r['skuId']==sku and available[(sku,r['binId'])]>0),None)
            if row:
                orders.append({**row,'quantity':1});available[(sku,row['binId'])]-=1
        if s['config'].get('mode')=='pickup' and len(orders)!=len(s['config']['rushManifest']):
            raise Error(409,'PICKUP_STOCK_MISSING','The racks cannot fulfill the complete pickup order. Prepare a new pickup run.')
        if not orders:raise Error(409,'NO_RUSH_STOCK','No matching rush stock remains. Bring another lorry.')
    if not rows:raise Error(409,'NO_STOCK','No stock remains for a pick wave.')
    s['phase']='picking';s['outboundStarted']=True
    if not rush:
        # Preserve the declared ordinary-wave workload; only fleet assignment changes.
        orders=[{**r,'quantity':1} for v in s['vehicles'] for r in
                [r for r in rows if engine.bin_for(s['layout'],r['binId'])['zoneId']==v['zoneId']][:4]]
    s['rushQueue']=orders
    load_pickup_carts(s)
    for v in s['vehicles']:
        if v['status']!='ready' or v['kind']!='pick':continue
        try:dispatch(s,v['id'])
        except Error:bubble(s,v,'Waiting for an open route')


def command(s,body):
    action=body['action']
    if action=='stop':
        s['phase']='stopped';s['reservations']=[];s['waiting']='Run stopped. Setup is unlocked.'
        emit(s,'stop','Evaluator stopped the synthetic run.', ['EXPLICIT_STOP'])
    elif action=='configure':
        if s['lorry']!='parked' and s['phase'] not in ('stopped','complete','timeout'):
            raise Error(409,'RUN_ACTIVE','Stop the run before changing setup.')
        if not body.get('config'):raise Error(400,'CONFIG_REQUIRED','Choose warehouse settings.')
        revision=s['revision'];fresh=create_session(body['config']);s.clear();s.update(fresh);s['revision']=revision
    elif action=='dock':
        if s['config'].get('mode')=='pickup':raise Error(409,'PICKUP_MODE','Start pickup to collect the prepared rack stock.')
        if s['phase']=='stopped':raise Error(409,'RUN_STOPPED','Choose setup to prepare a new run.')
        if s['lorry']!='parked':raise Error(409,'ALREADY_DOCKED','The lorry has already docked.')
        s['lorry']='docking';s['dockedAt']=s['tick']+4
    elif action=='advance':
        if s['phase']=='stopped':raise Error(409,'RUN_STOPPED','This run has stopped.')
        frames=[]
        for _ in range(body.get('ticks',1)):
            if s['phase'] not in ('complete','timeout'):tick(s,auto_dispatch=True)
            # Only fields used by the animated scene. Internal claims, audit history
            # and learned weights remain on the final state, once per response.
            frame=snapshot(s)
            frames.append(deepcopy({k:frame.get(k) for k in ('latestPlacement','tick','lorry','dockedAt','phase','vehicles',
                'machine','loader','parcels','outbound','stock','stats','scanned','loaded')}))
        s['_frames']=frames
    elif action=='dispatch':dispatch(s,body.get('vehicle'))
    elif action=='approve':
        v=next((v for v in s['vehicles'] if v['id']==body.get('vehicle')),None)
        if not v or not v['approval']:raise Error(409,'NO_APPROVAL','No reroute is waiting for approval.')
        plan_route(s,v);v['approval']=False;v['status']='traveling'
        emit(s,'approval','Evaluator approved the updated open route.', ['EXPLICIT_APPROVAL'],actor=v['id'])
    elif action=='reopen':
        for edge in s['layout']['segments']:edge['status']='OPEN'
        s['closure']=None;s['closures']=[]
        if s['config'].get('conditions') is not None:
            s['config']['conditions'].update(blockedAisle=False,blockedAisles=[])
        emit(s,'closure','Blocked aisles reopened.', ['EXPLICIT_REOPEN'])
    elif action=='pick':pick_wave(s)
    elif action=='rush':pick_wave(s,rush=True)
    elif action=='delivery':
        if s['config'].get('mode')=='pickup':raise Error(409,'PICKUP_MODE','Switch to Storing to bring a delivery.')
        if s['phase']!='complete':raise Error(409,'TRIPS_ACTIVE','Complete the current trips first.')
        if body.get('config'):
            config=body['config']
            if config.get('mode','storing')!=s['config'].get('mode','storing') or config['layout']!=s['config']['layout'] or config.get('cartCount',3)!=s['config'].get('cartCount',3) or bool(config.get('cargo'))!=bool(s['config'].get('cargo')) or config.get('conditions')!=s['config'].get('conditions'):
                raise Error(409,'WAREHOUSE_CHANGED','Prepare the new warehouse layout before requesting a delivery.')
            fresh=create_session(config)
            for key in ('config','manifest','workloadHash'):s[key]=fresh[key]
        s['scanned']=0;s['lorry']='parked';s['phase']='delivery';s['wave']+=1;s['outboundStarted']=False
        s['placements']=[];s['latestPlacement']=None
    else:raise Error(400,'UNKNOWN_COMMAND','Unknown Lab command.')
    s['revision']+=1
    return s


def snapshot(s):
    result={k:v for k,v in s.items() if k not in ('manifest','skus','_frames','_pickupDispatchAttempt')}
    result['catalogue']={k:{field:v.get(field) for field in ('name','sizeEnvelope','theme')} for k,v in s['skus'].items()}
    result['vehicles']=[]
    for v in s['vehicles']:
        belief=s.get('trafficBeliefs',{}).get(v['id'])
        reserved=leg_path(belief['path'],belief['index'],belief['pendingNodes']) if belief and v.get('routeClaimed') else []
        result['vehicles'].append({**v,'reservedPathNodeIds':reserved})
    return result


def apply_opening_state(s,initial):
    """Validate synthetic opening stock/learning without touching operational data."""
    if initial is None:return
    rows=initial.get('stock',[]);seen=set();totals=Counter()
    bins={b['id']:b for b in s['layout']['bins']}
    if len(rows)>2000:raise Error(400,'INVALID_OPENING_STATE','Too many opening stock rows.')
    for row in rows:
        key=(row['skuId'],row['binId']);bin_=bins.get(row['binId']);sku=s['skus'].get(row['skuId'])
        if key in seen or not bin_ or not sku or not engine.fit(sku,bin_) or type(row['quantity']) is not int or not 0<=row['quantity']<=24:
            raise Error(400,'INVALID_OPENING_STATE','Opening stock must fit valid synthetic shelves without duplicate rows.')
        seen.add(key);totals[row['binId']]+=row['quantity']
        if totals[row['binId']]>bin_['maxCapacityUnits']:raise Error(400,'INVALID_OPENING_STATE','Opening stock exceeds shelf capacity.')
    weights=initial.get('weights',{})
    if len(weights)>len(s['skus']) or any(sku not in s['skus'] or any(zone not in ('Z1','Z2','Z3') or not math.isfinite(value) or not 0<=value<=1 for zone,value in zones.items()) for sku,zones in weights.items()):
        raise Error(400,'INVALID_OPENING_STATE','Use bounded synthetic learning weights.')
    s['stock']=deepcopy(rows);s['weights']=deepcopy(weights)


def run_experiment(config,policy,baseline=None,initial=None,kind='delivery'):
    s=create_session(config);s['policy']=policy
    apply_opening_state(s,initial)
    s['baselineChoice']=baseline or {'storage':'nearest','routing':'fixed'}
    if kind=='pick':
        s['phase']='complete';s['lorry']='empty';s['scanned']=len(s['manifest'])
        pick_wave(s,rush=bool(config.get('cargo')))
        while s['phase'] not in ('complete','timeout'):tick(s,automatic=True)
        return {'seed':config['seed'],'policy':policy,'duration':s['tick'],'unfinished':sum(len(v['items'])+len(v.get('cargo',[])) for v in s['vehicles'])+len(s.get('rushQueue',[]))+len(s['outbound'])+int(s['loader']['carrying']),
                'outcome':'timeout' if s['phase']=='timeout' else 'complete','stats':s['stats'],
                'waves':[{'wave':1,'duration':s['tick'],'waitSeconds':s['stats']['waitSeconds'],'meters':s['stats']['meters']}],'workloadHash':s['workloadHash']}
    command(s,{'action':'dock'})
    waves=[]
    for wave in (1,2):
        start=s['tick'];start_wait=s['stats']['waitSeconds'];start_meters=s['stats']['meters']
        while s['phase'] not in ('complete','timeout'):tick(s,automatic=True)
        if s['phase']=='timeout':break
        pick_wave(s,rush=bool(config.get('cargo')))
        while s['phase'] not in ('complete','timeout'):tick(s,automatic=True)
        waves.append({'wave':wave,'duration':s['tick']-start,'waitSeconds':s['stats']['waitSeconds']-start_wait,'meters':s['stats']['meters']-start_meters})
        if wave==1 and s['phase']!='timeout':
            command(s,{'action':'delivery'});command(s,{'action':'dock'})
    unfinished=sum(p['quantity'] for p in s['parcels'])+sum(len(v['items'])+len(v.get('cargo',[])) for v in s['vehicles'])+len(s['manifest'])-s['scanned']+len(s['outbound'])+int(s['loader']['carrying'])
    return {'seed':config['seed'],'policy':policy,'duration':s['tick'],'unfinished':unfinished,
            'outcome':'timeout' if s['phase']=='timeout' else 'complete','stats':s['stats'],'waves':waves,
            'workloadHash':s['workloadHash']}
