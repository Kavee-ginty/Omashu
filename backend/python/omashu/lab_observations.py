"""Only explicit checkpoint events update the coordinator's route progress."""
from .traffic_progress import apply_progress

def stationary_actors(s,except_actor):
    """Known stopped footprints, derived from reported checkpoints, never world pose."""
    nodes={n['id']:n for n in s['layout']['nodes']}
    actors=[]
    for v in s['vehicles']:
        if v['id']==except_actor or v.get('routeClaimed'):continue
        belief=s.get('trafficBeliefs',{}).get(v['id'])
        if belief:
            node=nodes[belief['checkpoint']]
            actors.append(dict(id=v['id'],node=node['id'],x=node['x'],y=node['y'],heading=belief['heading']))
    return actors

def record_machine(s):
    """The fixed-track machine publishes its own controller observation."""
    machine=s.get('machine')
    s['machineObservation']=None if not machine else {k:machine[k] for k in ('id','x','y','heading')}

def record_checkpoint(s,v,kind='section_clear'):
    beliefs=s.setdefault('trafficBeliefs',{});old=beliefs.get(v['id'],{})
    event=dict(event_id=f"{v['id']}:{old.get('sequence',0)+1}",task_id=v.get('taskId') or v['id'],cart_id=v['id'],route_version=1,sequence=old.get('sequence',0)+1,kind=kind,checkpoint_id=v['node'],received_at_s=s['tick'])
    proofs={n['id']:[] for n in s['layout']['nodes']}
    b=apply_progress(old,event,proofs)
    b.update(checkpoint=v['node'],index=v['routeIndex'],path=list(v['route']),heading=v['heading'])
    bins={x['id']:x for x in s['layout']['bins']}
    b['pendingNodes']=sorted({bins[i['binId']]['accessNodeId'] for i in v['items']})
    beliefs[v['id']]=b


def forecasts(s,except_actor):
    from .traffic_resources import leg_path
    windows=[]
    edges={frozenset((e['from'],e['to'])):e for e in s['layout']['segments']}
    for actor,b in s.get('trafficBeliefs',{}).items():
        if actor==except_actor:continue
        path=leg_path(b['path'],b['index'],b['pendingNodes']);time=b['received_at_s']
        for a,c in zip(path,path[1:]):
            e=edges.get(frozenset((a,c)))
            if not e:continue
            duration=e['lengthMeters']+1
            windows.append(dict(resource=e['id'],start=time,end=time+duration+2,task_id=actor))
            time+=duration
    return windows
