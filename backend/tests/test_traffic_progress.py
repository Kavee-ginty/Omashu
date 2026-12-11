import pytest
from omashu.traffic_progress import apply_progress

def event(kind,seq,checkpoint=None):
    return dict(event_id=str(seq),task_id='T1',cart_id='C1',route_version=1,sequence=seq,kind=kind,checkpoint_id=checkpoint,received_at_s=seq)

def test_time_does_not_confirm_clearance():
    b=apply_progress({},event('start_leg',1,'A'),{'A':[],'B':['AB']})
    assert b['checkpoint']=='A' and b['cleared']==[]
    b=apply_progress(b,event('arrive_rack',2,'B'),{'A':[],'B':['AB']})
    assert b['cleared']==['AB'] and b['stage']=='at_rack'

def test_duplicate_and_old_events_do_not_regress():
    b=apply_progress({},event('arrive_rack',2,'B'),{'B':['AB']})
    assert apply_progress(b,event('start_leg',1,'A'),{'A':[]})==b
    assert apply_progress(b,event('arrive_rack',2,'B'),{'B':['AB']})==b
    with pytest.raises(ValueError):apply_progress(b,{**event('arrive_rack',3,'X'),'route_version':0},{'X':[]})

def test_grant_requires_clearance_and_stale_revision_cannot_commit():
    from omashu.traffic_coordinator import propose_entry,commit_plan
    state=dict(revision=2,windows=[dict(resource='AB',task_id='T2',start=0,end=3,evidence='unknown')])
    assert propose_entry(state,'T1','AB',100)['action']=='clearance_required'
    with pytest.raises(ValueError):commit_plan(state,[],1)
    assert state['revision']==2

def test_atomic_reservation_conflict_has_no_partial_side_effect():
    from omashu.traffic_coordinator import commit_plan
    state=dict(revision=0,windows=[])
    windows=[dict(resource='AB',task_id='T1',start=0,end=10),dict(resource='AB',task_id='T2',start=5,end=8)]
    with pytest.raises(ValueError):commit_plan(state,windows,0)
    assert state==dict(revision=0,windows=[])

def test_entry_checks_entire_traversal_not_just_start():
    from omashu.traffic_coordinator import propose_entry
    state=dict(revision=0,windows=[dict(resource='AB',task_id='T2',start=1,end=10)])
    assert propose_entry(state,'T1','AB',0,duration_s=5)['action']=='wait'

def test_incoming_unknown_occupancy_is_unbounded():
    from omashu.traffic_coordinator import commit_plan
    state=dict(revision=0,windows=[dict(resource='AB',task_id='T2',start=20,end=30)])
    with pytest.raises(ValueError):commit_plan(state,[dict(resource='AB',task_id='T1',start=0,end=4,evidence='unknown')],0)
    assert state['revision']==0
