"""Deterministic scene motion and conservative footprint clearance in world pixels."""
import math
from functools import lru_cache
from . import engine
from .traffic_resources import leg_path

# The furthest rotated corner is sqrt((22+34)^2+23^2)+2 < 63 pixels.
TURN_RADIUS=64
MIN_MACHINE_LOOP_AREA=10000

def xy(actor):
    return actor['x'], actor['y']


@lru_cache(maxsize=4096)
def route_cells(points):
    """Footprint-sized reservations along one planned road route, not the whole map."""
    cells=set()
    def cover(x,y,w,h):
        cells.update((i,j) for i in range(math.floor((x-w)/10),math.ceil((x+w)/10))
                     for j in range(math.floor((y-h)/10),math.ceil((y+h)/10)))
    previous=None
    for a,b in zip(points,points[1:]):
        angle=math.degrees(math.atan2(b[0]-a[0],a[1]-b[1]))
        if previous is not None and angle!=previous:cover(a[0],a[1],TURN_RADIUS,TURN_RADIUS)
        cells.update(segment_cells(a,b))
        previous=angle
    return frozenset(cells)


@lru_cache(maxsize=4096)
def segment_cells(a,b):
    angle=math.degrees(math.atan2(b[0]-a[0],a[1]-b[1]))
    x,y,w,h=footprint({'id':'F','heading':angle},a)
    tx,ty,_,_=footprint({'id':'F','heading':angle},b)
    return frozenset((i,j) for i in range(math.floor((min(x,tx)-w)/10),math.ceil((max(x,tx)+w)/10))
                     for j in range(math.floor((min(y,ty)-h)/10),math.ceil((max(y,ty)+h)/10)))


def checkpoint_cells(nodes,path,heading):
    """A leg claim includes the current body and its first checkpoint turn."""
    cells=set(route_cells(tuple(xy(nodes[id_]) for id_ in path)))
    if not path:return cells
    start=xy(nodes[path[0]])
    x,y,w,h=footprint({'id':'F','heading':heading},start)
    if len(path)==1:
        x,y=start;w=h=TURN_RADIUS
    else:
        end=xy(nodes[path[1]])
        outgoing=math.degrees(math.atan2(end[0]-start[0],start[1]-end[1]))
        if abs(((outgoing-heading+540)%360)-180)>.01:
            x,y=start;w=h=TURN_RADIUS
    cells.update((i,j) for i in range(math.floor((x-w)/10),math.ceil((x+w)/10))
                 for j in range(math.floor((y-h)/10),math.ceil((y+h)/10)))
    return cells


def claimed_cells(s,actor):
    nodes={n['id']:n for n in s['layout']['nodes']}
    cells=set()
    for other in s['vehicles']:
        if other['id']==actor or not other.get('routeClaimed'):continue
        belief=s.get('trafficBeliefs',{}).get(other['id'])
        if belief:
            path=leg_path(belief['path'],belief['index'],belief['pendingNodes'])
        else:path=other['route'][other['routeIndex']:]
        cells.update(checkpoint_cells(nodes,path,belief['heading'] if belief else other.get('heading',0)))
    return cells


def footprint(actor, position=None, heading=None):
    x,y=position or xy(actor)
    dx,dy,w,h=body_geometry(actor.get('id')=='M1',actor.get('heading',0) if heading is None else heading)
    return x+dx,y+dy,w,h


@lru_cache(maxsize=256)
def body_geometry(machine,heading):
    angle=math.radians(heading)
    # SVG forklift anchor sits behind its forks; this is the same offset as the renderer.
    offset=0 if machine else 22
    width,height=(22,30) if machine else (23,34)
    return (math.sin(angle)*offset,-math.cos(angle)*offset,
            abs(math.cos(angle))*width+abs(math.sin(angle))*height+2,
            abs(math.sin(angle))*width+abs(math.cos(angle))*height+2)


@lru_cache(maxsize=32768)
def stationary_edge_clear(a,b,other_pose):
    id_,x,y,heading=other_pose
    other={'id':id_,'x':x,'y':y,'heading':heading}
    ox,oy,w,h=footprint(other)
    if max(a[0],b[0])+60<ox-w or min(a[0],b[0])-60>ox+w or max(a[1],b[1])+60<oy-h or min(a[1],b[1])-60>oy+h:return True
    angle=math.degrees(math.atan2(b[0]-a[0],a[1]-b[1]))
    return not any(footprints_conflict({'id':'F'},a,b,other,(x,y),(x,y),direction) for direction in (angle,angle+180))


def footprints_conflict(actor,a,b,other,c,d,heading=None):
    ax,ay,aw,ah=footprint(actor,a,heading);bx,by,_,_=footprint(actor,b,heading)
    cx,cy,cw,ch=footprint(other,c);dx,dy,_,_=footprint(other,d)
    low,high=0.,1.
    for start,velocity,extent in ((ax-cx,bx-ax-dx+cx,aw+cw),(ay-cy,by-ay-dy+cy,ah+ch)):
        if abs(velocity)<1e-9:
            if abs(start)>=extent:return False
        else:
            entry,exit_=sorted(((-extent-start)/velocity,(extent-start)/velocity))
            low=max(low,entry);high=min(high,exit_)
            if low>=high:return False
    return low<high


def machine_for(layout):
    nodes = {n['id']: n for n in layout['nodes']}
    adjacency={id_:[] for id_ in nodes}
    service_nodes=set(layout['slots'])|{b['accessNodeId'] for b in layout['bins']}
    clearance=TURN_RADIUS+math.ceil(math.hypot(22,30))+2
    def work_apron_clear(edge):
        a,b=nodes[edge['from']],nodes[edge['to']]
        # Rack service and dock aprons must remain clear for a stopped cart to leave.
        return all(max(min(a['x'],b['x'])-nodes[d]['x'],nodes[d]['x']-max(a['x'],b['x']),0)>=clearance or
                   max(min(a['y'],b['y'])-nodes[d]['y'],nodes[d]['y']-max(a['y'],b['y']),0)>=clearance
                   for d in service_nodes)
    for edge in layout['segments']:
        if edge['status']=='OPEN' and work_apron_clear(edge):
            adjacency[edge['from']].append(edge['to']);adjacency[edge['to']].append(edge['from'])
    # A genuine graph cycle has no dead-end turnaround that can trap a forklift.
    parents={};cycles=[]
    for root in sorted(nodes):
        if root in parents:continue
        parents[root]=None;active={root};stack=[(root,iter(sorted(adjacency[root])))]
        while stack:
            current,neighbours=stack[-1]
            target=next(neighbours,None)
            if target is None:
                active.remove(current);stack.pop();continue
            if target==parents[current]:continue
            if target not in parents:
                parents[target]=current;active.add(target);stack.append((target,iter(sorted(adjacency[target]))))
            elif target in active:
                chain=[current]
                while chain[-1]!=target:chain.append(parents[chain[-1]])
                cycle=list(reversed(chain))+[target]
                if len(cycle)>3:cycles.append(cycle)
    def score(cycle):
        points=[nodes[id_] for id_ in cycle]
        return ((max(n['x'] for n in points)-min(n['x'] for n in points))*(max(n['y'] for n in points)-min(n['y'] for n in points)),len(cycle))
    # A tiny patrol can occupy a bottleneck forever. Hold off the roads instead.
    if not cycles or max(score(c)[0] for c in cycles)<MIN_MACHINE_LOOP_AREA:
        x,y=machine_refuge(tuple((n['id'],n['x'],n['y']) for n in layout['nodes']),
                           tuple((e['from'],e['to']) for e in layout['segments']),
                           tuple(tuple(box) for box in layout.get('obstacles',[])))
        return dict(id='M1',route=[],routeIndex=0,x=x,y=y,heading=0,status='waiting',held=True,speedPixelsPerSecond=20)
    path=max(cycles,key=score)
    start=min(range(len(path)-1),key=lambda i:math.dist(xy(nodes[path[i]]),(1480,760)))
    ring=path[:-1];path=ring[start:]+ring[:start]+[ring[start]]
    n = nodes[path[0]]
    return {'id':'M1', 'route':path, 'routeIndex':0, 'x':n['x'], 'y':n['y'],
            'heading':0, 'status':'moving', 'speedPixelsPerSecond':20}


@lru_cache(maxsize=10)
def machine_refuge(node_rows,edges,obstacles):
    """Static off-road refuge, clear of every road and potential forklift turn."""
    nodes={id_:(x,y) for id_,x,y in node_rows}
    xs={float(x) for x in range(640,1541,20)};ys={float(y) for y in range(100,1121,20)}
    boundaries_x=sorted({x for x,y,w,h in obstacles}|{x+w for x,y,w,h in obstacles})
    boundaries_y=sorted({y for x,y,w,h in obstacles}|{y+h for x,y,w,h in obstacles})
    xs.update((a+b)/2 for a,b in zip(boundaries_x,boundaries_x[1:]));ys.update((a+b)/2 for a,b in zip(boundaries_y,boundaries_y[1:]))
    points=sorted(((x,y) for x in xs for y in ys),key=lambda p:(math.dist(p,(1480,700)),p))
    for point in points:
        x,y=point
        if not (480<x<1540 and 80<y<1120):continue
        if any(x+24>a and x-24<a+w and y+32>b and y-32<b+h for a,b,w,h in obstacles):continue
        if not all(stationary_edge_clear(nodes[a],nodes[b],('M1',x,y,0)) for a,b in edges):continue
        robot=dict(id='M1',x=x,y=y,heading=0)
        if any(footprints_conflict(dict(id='F',heading=angle),p,p,robot,point,point) for p in nodes.values() for angle in range(0,360,15)):continue
        return point
    # The marked loading yard is outside the forklift routing graph.
    return (200,850)


def machine_next(machine, nodes):
    """One second along the fixed path; no jumps at the end of its loop."""
    result = dict(machine)
    remaining = machine['speedPixelsPerSecond']
    while remaining > 1e-6 and len(machine['route']) > 1:
        index = result['routeIndex']
        target = nodes[machine['route'][index+1]]
        dx, dy = target['x']-result['x'], target['y']-result['y']
        distance = math.hypot(dx,dy)
        heading=math.degrees(math.atan2(dx,-dy)) if distance else result['heading']
        if distance and not machine.get('backing') and abs(((heading-machine['heading']+540)%360)-180)>.01:
            return {**machine,'heading':heading}
        step = min(remaining,distance)
        if distance:
            result['x'] += dx/distance*step; result['y'] += dy/distance*step
            if not machine.get('backing'):result['heading'] = math.degrees(math.atan2(dx,-dy))
        remaining -= step
        if step >= distance:
            result['routeIndex'] = (index+1) % (len(machine['route'])-1)
            break
        else: break
    return result


def advance_machine(s):
    machine = s.get('machine')
    if not machine: return
    if machine.get('held'):return
    nodes = {n['id']:n for n in s['layout']['nodes']}
    proposed = machine_next(machine,nodes)
    reserved=claimed_cells(s,'M1')
    def intersects_claim(pose):
        x,y,w,h=footprint(pose)
        return any((i,j) in reserved for i in range(math.floor((x-w)/10),math.ceil((x+w)/10)) for j in range(math.floor((y-h)/10),math.ceil((y+h)/10)))
    entering_reserved=not intersects_claim(machine) and intersects_claim(proposed)
    cannot_turn=proposed['heading']!=machine['heading'] and not turn_clear(s,machine,proposed['heading'])
    # Keep clear of the complete forklift footprint, including parked carts.
    if entering_reserved or cannot_turn or any(footprints_conflict(proposed,xy(machine),xy(proposed),v,xy(v),xy(v))
           for v in s['vehicles']):
        if not entering_reserved:s['stats']['physicsGuardStops']+=1
        machine['status'] = 'waiting'
        machine['waitTicks']=machine.get('waitTicks',0)+1
        if machine['waitTicks']>=3:
            # Back along the same fixed track to release a head-on encounter.
            length=len(machine['route'])-1;index=machine['routeIndex']
            at_node=math.dist(xy(machine),xy(nodes[machine['route'][index]]))<.001
            machine['route']=list(reversed(machine['route']))
            machine['routeIndex']=(length-index-(0 if at_node else 1))%length
            machine['waitTicks']=0;machine['backing']=True
    else:
        if proposed.get('backing') and all(math.dist(xy(proposed),xy(v))>140 for v in s['vehicles']):proposed['backing']=False
        proposed['status'] = 'moving';proposed['waitTicks']=0;s['machine'] = proposed


def movement_blocker(s,v,target,heading):
    for other in s['vehicles']:
        if other['id'] == v['id']: continue
        start = s.get('_motion_start',{}).get(other['id'],xy(other))
        if footprints_conflict(v,xy(v),target,other,start,xy(other),heading):
            return 'VEHICLE_CLEARANCE'
    machine = s.get('machine')
    if machine:
        start = s.get('_machine_start',xy(machine))
        if footprints_conflict(v,xy(v),target,machine,start,xy(machine),heading):
            return 'MACHINE_CLEARANCE'
    return None


def turn_clear(s,actor,heading):
    others=[v for v in s['vehicles'] if v['id']!=actor['id']]
    if s.get('machine') and actor['id']!='M1':others.append(s['machine'])
    angle=((heading-actor['heading']+540)%360)-180
    for alpha in (.125,.25,.375,.5,.625,.75,.875,1):
        pose={**actor,'heading':actor['heading']+angle*min(1,alpha*3)}
        for other in others:
            start=s.get('_motion_start',{}).get(other['id'],xy(other)) if other['id']!='M1' else s.get('_machine_start',xy(other))
            old_heading=s.get('_heading_start',{}).get(other['id'],other['heading'])
            rotation=((other['heading']-old_heading+540)%360)-180
            o={**other,'x':start[0]+(other['x']-start[0])*alpha,'y':start[1]+(other['y']-start[1])*alpha,
               'heading':old_heading+rotation*min(1,alpha*3)}
            if footprints_conflict(pose,xy(pose),xy(pose),o,xy(o),xy(o)):return False
    return True


def machine_window_clear(s,v,end,seconds):
    """Forecast the known machine route over an entire forklift segment traversal."""
    machine = s.get('machine')
    if not machine: return True
    nodes = {n['id']:n for n in s['layout']['nodes']}
    start = xy(v); count = max(1,math.ceil(seconds))
    heading=math.degrees(math.atan2(end[0]-start[0],start[1]-end[1]))
    if footprints_conflict(v,start,end,machine,xy(machine),xy(machine),heading):return False
    for i in range(count):
        next_machine = machine_next(machine,nodes)
        a = tuple(start[j]+(end[j]-start[j])*i/count for j in (0,1))
        b = tuple(start[j]+(end[j]-start[j])*(i+1)/count for j in (0,1))
        if footprints_conflict(v,a,b,next_machine,xy(machine),xy(next_machine),heading):
            return False
        machine = next_machine
    return True
