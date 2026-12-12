"""Deterministic, reachable road sections offered by the synthetic Lab editor."""
from functools import lru_cache
import math
from . import engine
from .db import Error

MAX_BLOCKED_AISLES = 4
TARGETS = ((760,80,'North-west'),(1120,80,'North-centre'),(1480,80,'North-east'),
           (640,480,'West cross-aisle'),(1240,480,'Centre cross-aisle'),(1560,480,'East cross-aisle'),
           (640,800,'Lower west'),(1440,800,'Lower east'),(840,1120,'South-west'),(1320,1120,'South-east'))


def block_sites(layout):
    nodes=tuple((n['id'],n['x'],n['y']) for n in layout['nodes'])
    edges=tuple((e['id'],e['from'],e['to'],e['lengthMeters']) for e in layout['segments'])
    critical=tuple(sorted({b['accessNodeId'] for b in layout['bins']}|set(layout['slots'])|{engine.station(layout,'dispatch')}))
    return [{**site,'segmentIds':list(site['segmentIds'])} for site in _sites(nodes,edges,critical,engine.station(layout,'receiving'))]


@lru_cache(maxsize=10)
def _sites(node_rows,edges,critical,origin):
    nodes={id_:(x,y) for id_,x,y in node_rows};adj={id_:[] for id_ in nodes}
    for id_,a,b,_ in edges:adj[a].append((b,id_));adj[b].append((a,id_))
    def reachable_without(closed):
        seen={origin};queue=[origin]
        while queue:
            for other,edge_id in adj[queue.pop()]:
                if edge_id not in closed and other not in seen:seen.add(other);queue.append(other)
        return set(critical)<=seen
    def corridor(edge_id,point):
        edge=next(e for e in edges if e[0]==edge_id)
        horizontal=nodes[edge[1]][1]==nodes[edge[2]][1]
        axis,fixed=(0,1) if horizontal else (1,0)
        parallel=[]
        for id_,a,b,_ in edges:
            if nodes[a][fixed]==nodes[b][fixed] and min(nodes[a][axis],nodes[b][axis])<point[axis]<max(nodes[a][axis],nodes[b][axis]):
                parallel.append((nodes[a][fixed],id_))
        clusters=[]
        for coordinate,id_ in sorted(parallel):
            if clusters and coordinate-clusters[-1][-1][0]<44:clusters[-1].append((coordinate,id_))
            else:clusters.append([(coordinate,id_)])
        cluster=next(group for group in clusters if any(id_==edge_id for _,id_ in group))
        centre=list(point);centre[fixed]=(cluster[0][0]+cluster[-1][0])/2
        return tuple(id_ for _,id_ in cluster),centre,70+cluster[-1][0]-cluster[0][0]
    sites=[];closed=set()
    for x,y,location in TARGETS:
        candidates=[]
        for id_,a,b,distance in edges:
            if id_ in closed or distance<2:continue
            point=tuple((nodes[a][i]+nodes[b][i])/2 for i in (0,1))
            if any(math.dist(point,(s['x'],s['y']))<140 for s in sites):continue
            candidates.append((math.dist(point,(x,y)),id_,point))
        for _,edge_id,point in sorted(candidates):
            segment_ids,centre,width=corridor(edge_id,point)
            # Even closing every offered site together preserves required access.
            # Therefore any permitted subset of four also preserves graph access.
            if reachable_without(closed|set(segment_ids)):
                index=len(sites)+1
                sites.append(dict(id=f'A{index}',label=f'Aisle {index}',location=location,
                                  segmentId=edge_id,segmentIds=segment_ids,x=centre[0],y=centre[1],barrierWidth=width))
                closed.update(segment_ids);break
    return tuple(sites)


def selected_sites(config,layout):
    values=config.get('conditions') or {}
    selected=values.get('blockedAisles',[])
    if not isinstance(selected,list) or len(selected)>MAX_BLOCKED_AISLES:
        raise Error(400,'BLOCK_LIMIT','Choose at most four aisles to block.')
    if any(not isinstance(id_,str) for id_ in selected):
        raise Error(400,'UNKNOWN_BLOCK_SITE','Choose a marked blockage site in this warehouse.')
    if len(set(selected))!=len(selected):raise Error(400,'DUPLICATE_BLOCK','Select each aisle once.')
    if not selected and values.get('blockedAisle'):selected=['A1']
    known={s['id']:s for s in layout['blockSites']}
    if any(id_ not in known for id_ in selected):
        raise Error(400,'UNKNOWN_BLOCK_SITE','Choose a marked blockage site in this warehouse.')
    return [known[id_] for id_ in selected]
