from copy import deepcopy
from omashu.lab_motion import claimed_cells,route_cells,footprint
import math
from omashu.traffic_resources import leg_path
from omashu.lab_simulation import create_session,command,tick,plan_route,snapshot

def test_return_leg_does_not_claim_a_cleared_outbound_section():
    nodes=[dict(id=x,x=i*300,y=0) for i,x in enumerate('ABC')]
    actor=dict(id='F2',routeClaimed=True,route=['A','B','C','B','A'],routeIndex=2)
    belief=dict(checkpoint='C',path=actor['route'],index=2,pendingNodes=['C'],heading=90)
    state=dict(layout=dict(nodes=nodes),vehicles=[actor],trafficBeliefs={'F2':belief})
    section=route_cells(((0,0),(300,0)))
    assert not section.intersection(claimed_cells(state,'F1'))
    assert leg_path(actor['route'],0,['C'])==['A','B','C']

def test_hidden_pose_does_not_change_checkpoint_reservation():
    nodes=[dict(id=x,x=i*300,y=0) for i,x in enumerate('ABC')]
    actor=dict(id='F2',routeClaimed=True,route=['A','B','C','B','A'],routeIndex=0,x=0,y=0)
    state=dict(layout=dict(nodes=nodes),vehicles=[actor],trafficBeliefs={'F2':dict(checkpoint='A',path=actor['route'],index=0,pendingNodes=['C'],heading=90)})
    original=claimed_cells(state,'F1')
    state['vehicles'][0].update(x=600,routeIndex=2)
    assert claimed_cells(state,'F1')==original
    state['trafficBeliefs']['F2'].update(checkpoint='C',index=2)
    assert not route_cells(((0,0),(300,0))).intersection(claimed_cells(state,'F1'))

def test_same_checkpoint_reports_produce_same_route_despite_hidden_pose():
    state=create_session(dict(layout='compact',load='mixed',scenario='normal',seed=42,
        manifest=[dict(skuId='LAB-01',quantity=1)]))
    vehicle=state['vehicles'][0]
    vehicle['items']=[dict(skuId='LAB-01',quantity=1,binId=state['layout']['bins'][0]['id'])]
    alternative=deepcopy(state)
    # Neither a hidden position nor an unreported edge index is a location proof.
    alternative['vehicles'][1].update(x=800,y=80,node='N800_80',edgeProgress=.5,routeIndex=10)
    plan_route(state,vehicle)
    plan_route(alternative,alternative['vehicles'][0])
    assert vehicle['route']==alternative['vehicles'][0]['route']

def test_checkpoint_claim_retains_current_body_and_turn_envelope():
    nodes=[dict(id='C',x=300,y=0),dict(id='D',x=300,y=300)]
    actor=dict(id='F2',routeClaimed=True)
    state=dict(layout=dict(nodes=nodes),vehicles=[actor],trafficBeliefs={'F2':dict(
        checkpoint='C',path=['C','D'],index=0,pendingNodes=['D'],heading=90)})
    cells=claimed_cells(state,'F1')
    for angle in (90,112.5,135,157.5,180):
        x,y,w,h=footprint(dict(id='F2',heading=angle),(300,0))
        body={(i,j) for i in range(math.floor((x-w)/10),math.ceil((x+w)/10))
                       for j in range(math.floor((y-h)/10),math.ceil((y+h)/10))}
        assert body<=cells
    assert (34,-5) in cells  # room for the nose while turning at the checkpoint

def test_rack_arrival_releases_prefix_before_service_and_trip_finish():
    state=create_session(dict(layout='compact',load='mixed',scenario='normal',seed=42,
        manifest=[dict(skuId=f'LAB-{i:02d}',quantity=1) for i in range(1,13)]))
    command(state,dict(action='dock'))
    for _ in range(900):
        tick(state,auto_dispatch=True)
        for vehicle in state['vehicles']:
            belief=state['trafficBeliefs'][vehicle['id']]
            if belief['stage']=='at_rack' and vehicle['service']:
                exported=next(v for v in snapshot(state)['vehicles'] if v['id']==vehicle['id'])
                assert exported['reservedPathNodeIds']==[vehicle['node']]
                assert vehicle['status']=='traveling'
                assert vehicle['routeIndex']<len(vehicle['route'])-1
                before=claimed_cells(state,'observer')
                state['tick']+=1000
                assert claimed_cells(state,'observer')==before
                return
    assert False,'No rack service checkpoint was reached'
