"""Revisioned entry decisions shared by observation adapters."""
from copy import deepcopy

def propose_entry(snapshot,task_id,resource_id,now_s,duration_s=1):
    if duration_s<=0:raise ValueError('Traversal duration must be positive')
    conflicts=[w for w in snapshot.get('windows',[]) if w['resource']==resource_id and w['task_id']!=task_id and (w.get('evidence') in ('unknown','confirmed_occupied') or max(w['start'],now_s)<min(w['end'],now_s+duration_s))]
    return dict(action='clearance_required' if any(w.get('evidence') in ('unknown','confirmed_occupied') for w in conflicts) else 'wait' if conflicts else 'grant',resource=resource_id,revision=snapshot['revision'],trace=dict(ruleChecksPassed=[] if conflicts else ['RESOURCE_CLEAR'],ruleChecksFailed=['RESOURCE_OCCUPIED'] if conflicts else [],reason='Wait for confirmed clearance' if conflicts else 'Resource clear at entry time'))

def commit_plan(snapshot,windows,expected_revision):
    if snapshot['revision']!=expected_revision:raise ValueError('Stale coordinator revision')
    result=deepcopy(snapshot)
    for w in windows:
        if any(o['resource']==w['resource'] and o['task_id']!=w['task_id'] and (o.get('evidence') in ('unknown','confirmed_occupied') or max(o['start'],w['start'])<min(o['end'],float('inf') if w.get('evidence') in ('unknown','confirmed_occupied') else w['end'])) for o in result.get('windows',[])):raise ValueError('Resource conflict')
        result.setdefault('windows',[]).append(deepcopy(w))
    result['revision']+=1;return result
