"""Operational adapter; existing locked task transactions persist checkpoint proofs.
Off by default. Shadow computes without changing operational instructions.
"""
import os
from datetime import datetime,timezone
from .traffic_routing import earliest_route

def coordinate_batch(db,state,route):
    mode=os.environ.get('OMASHU_TRAFFIC_MODE','off')
    if mode=='checkpoint':
        from .db import Error
        raise Error(503,'TRAFFIC_NOT_READY','Checkpoint traffic activation is pending integration verification.')
    if mode!='shadow':return route
    now=datetime.now(timezone.utc).timestamp()
    rows=db.execute("SELECT id,route,current_node_id FROM tasks WHERE status IN ('started','arrived','waiting','blocked')").fetchall()
    windows=[]
    for row in rows:
        progress=row['route'].get('progress',{})
        if progress.get('kind')=='arrive_rack':windows.append(dict(resource='node:'+progress['checkpointId'],start=now,end=now+5,evidence='confirmed_occupied',task_id=row['id']))
    path=[route['fromNodeId']];clock=now;waiting=0
    try:
        for leg in route.get('legs',[]):
            target=leg['pathNodeIds'][-1]
            planned=earliest_route(state['layout'],path[-1],target,clock,windows)
            path.extend(planned['path'][1:]);clock=planned['arrival'];waiting+=planned['wait']
        home=route.get('returnNodeId',route['fromNodeId'])
        planned=earliest_route(state['layout'],path[-1],home,clock,windows)
        path.extend(planned['path'][1:]);clock=planned['arrival'];waiting+=planned['wait']
    except ValueError:
        return {**route,'traffic':{'mode':mode,'decision':'clearance_required'}}
    traffic=dict(mode=mode,decision='planned',expectedWaitSeconds=waiting,expectedArrival=clock,knowledge='manual checkpoints')
    if mode=='shadow':return {**route,'traffic':traffic}
    return {**route,'pathNodeIds':path,'traffic':traffic}
