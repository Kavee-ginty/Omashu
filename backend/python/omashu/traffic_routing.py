"""Earliest-arrival graph search with explicit waiting and temporal traffic windows."""
from heapq import heappop,heappush
from math import inf

def earliest_route(layout,origin,target,now,windows=(),safe_wait_nodes=None):
    if safe_wait_nodes is not None:return _restricted_route(layout,origin,target,now,windows,set(safe_wait_nodes))
    edges={n['id']:[] for n in layout['nodes']}
    for e in layout['segments']:
        if e['status']=='OPEN':
            edges[e['from']].append((e['to'],e));edges[e['to']].append((e['from'],e))
    if origin not in edges or target not in edges:raise ValueError('Unknown route node')
    best={origin:now};parents={};queue=[(now,origin)];waits={origin:0}
    while queue:
        time,node=heappop(queue)
        if time!=best[node]:continue
        if node==target:break
        for other,e in edges[node]:
            duration=e['lengthMeters'];departure=time
            for w in sorted((w for w in windows if w['resource'] in (e['id'],'node:'+other)),key=lambda w:w['start']):
                end=inf if w.get('evidence') in ('unknown','confirmed_occupied') else w['end']
                if w['resource'].startswith('node:'):
                    if w['start']<=departure+duration<end:departure=end-duration
                elif departure+duration>w['start'] and departure<end:departure=end
            if departure>time and safe_wait_nodes is not None and node not in safe_wait_nodes:continue
            arrival=departure+duration
            if arrival<best.get(other,inf):
                best[other]=arrival;parents[other]=(node,e['id'],departure,arrival);waits[other]=waits[node]+departure-time;heappush(queue,(arrival,other))
    if target not in best:raise ValueError('No feasible timed route')
    path=[target];legs=[]
    while path[-1]!=origin:
        previous,resource,start,end=parents[path[-1]];legs.append(dict(resource=resource,start=start,end=end));path.append(previous)
    return dict(path=list(reversed(path)),windows=list(reversed(legs)),arrival=best[target],wait=waits[target])


def _restricted_route(layout,origin,target,now,windows,safe):
    """Event-time search retaining later arrivals at nodes where waiting is forbidden."""
    edges={n['id']:[] for n in layout['nodes']};by_resource={}
    for e in layout['segments']:
        if e['status']!='OPEN':continue
        if e['lengthMeters']<=0:raise ValueError('Travel durations must be positive')
        edges[e['from']].append((e['to'],e));edges[e['to']].append((e['from'],e));by_resource[e['id']]=e
    if origin not in edges or target not in edges:raise ValueError('Unknown route node')
    # Propagate clearance boundaries backwards through non-waiting chains to refuges.
    jumps={n:set() for n in safe};back=[]
    for w in windows:
        end=inf if w.get('evidence') in ('unknown','confirmed_occupied') else w['end']
        if w['resource'].startswith('node:'):
            anchors=[(w['resource'][5:],t) for t in (w['start'],end)]
        else:
            e=by_resource.get(w['resource'])
            anchors=[] if not e else [(n,t) for n in (e['from'],e['to']) for t in (w['start']-e['lengthMeters'],end)]
        back.extend((n,t) for n,t in anchors if t!=inf and t>=now)
    seen=set()
    while back:
        n,t=back.pop();key=(n,round(t,9))
        if key in seen or n not in edges:continue
        seen.add(key)
        if len(seen)>100000:raise ValueError('Temporal search budget exceeded')
        if n in safe:jumps[n].add(t);continue
        for previous,e in edges[n]:
            if t-e['lengthMeters']>=now:back.append((previous,t-e['lengthMeters']))
    last=max([now]+[w['end'] for w in windows if w.get('evidence') not in ('unknown','confirmed_occupied')])+max([1]+[e['lengthMeters'] for e in by_resource.values()])
    def key(n,t):return (n,round(min(t,last),9))
    first=key(origin,now);best={first:now};parents={};queue=[(now,origin,first)];finish=None
    while queue:
        time,node,current=heappop(queue)
        if best.get(current)!=time:continue
        if node==target:finish=current;break
        if len(best)>100000:raise ValueError('Temporal search budget exceeded')
        candidates=[]
        if node in safe:
            for when in jumps[node]:
                if when>time and not any(w['resource']=='node:'+node and max(time,w['start'])<min(when,inf if w.get('evidence') in ('unknown','confirmed_occupied') else w['end']) for w in windows):candidates.append((node,when,None))
        for other,e in edges[node]:
            arrival=time+e['lengthMeters'];blocked=False
            for w in windows:
                end=inf if w.get('evidence') in ('unknown','confirmed_occupied') else w['end']
                if (w['resource']==e['id'] and max(time,w['start'])<min(arrival,end)) or (w['resource']=='node:'+other and w['start']<=arrival<end):blocked=True;break
            if not blocked:candidates.append((other,arrival,e['id']))
        for other,arrival,resource in candidates:
            nxt=key(other,arrival)
            if arrival<best.get(nxt,inf):best[nxt]=arrival;parents[nxt]=(current,node,other,time,arrival,resource);heappush(queue,(arrival,other,nxt))
    if finish is None:raise ValueError('No feasible timed route')
    path=[target];legs=[];waiting=0;cursor=finish
    while cursor!=first:
        previous,a,b,start,end,resource=parents[cursor]
        if resource is None:waiting+=end-start
        else:legs.append(dict(resource=resource,start=start,end=end));path.append(a)
        cursor=previous
    return dict(path=list(reversed(path)),windows=list(reversed(legs)),arrival=best[finish],wait=waiting)
