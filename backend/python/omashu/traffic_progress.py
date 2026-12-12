"""Checkpoint knowledge. No physical simulator state or clock access."""
from copy import deepcopy

def apply_progress(belief,event,checkpoints):
    if belief and event['route_version']!=belief['route_version']:raise ValueError('Stale route version')
    if event['sequence']<=belief.get('sequence',-1):return deepcopy(belief)
    kind=event['kind'];checkpoint=event.get('checkpoint_id')
    if checkpoint is not None and checkpoint not in checkpoints:raise ValueError('Unknown checkpoint')
    b=deepcopy(belief)
    b.update(task_id=event['task_id'],cart_id=event['cart_id'],route_version=event['route_version'],sequence=event['sequence'],received_at_s=event['received_at_s'],last_event_id=event['event_id'])
    b.setdefault('cleared',[])
    if kind in ('arrive_rack','arrive_dock','section_clear'):
        if checkpoint is None:raise ValueError('Checkpoint required')
        b['checkpoint']=checkpoint
        b['cleared']=sorted(set(b['cleared'])|set(checkpoints[checkpoint]))
        b['stage']='at_rack' if kind=='arrive_rack' else 'at_checkpoint'
    elif kind=='start_leg':
        b.setdefault('checkpoint',checkpoint);b['stage']='travelling'
    elif kind in ('wait','blocked'):b['stage']='unknown'
    elif kind=='resume':b['stage']='travelling'
    elif kind=='service_complete':b['stage']='returning'
    else:raise ValueError('Unknown progress event')
    return b

def estimate_leg(distance,samples=(),turn_seconds=0):
    samples=sorted(x for x in samples[-200:] if x>0)
    expected=sum(samples)/len(samples) if len(samples)>=20 else distance+turn_seconds
    late=samples[min(len(samples)-1,int(.95*len(samples)))] if len(samples)>=20 else expected+max(2,expected*.5)
    return dict(earliest_s=expected*.75,expected_s=expected,latest_s=max(expected,late),sample_count=len(samples),source='aggregate_observations' if len(samples)>=20 else 'synthetic_fallback')
