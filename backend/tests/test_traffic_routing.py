from omashu.traffic_routing import earliest_route

def layout():
    return dict(nodes=[{'id':x} for x in 'ABC'],segments=[dict(id='AB',**{'from':'A','to':'B'},lengthMeters=12,status='OPEN'),dict(id='AC',**{'from':'A','to':'C'},lengthMeters=15,status='OPEN'),dict(id='CB',**{'from':'C','to':'B'},lengthMeters=15,status='OPEN')])

def test_wait_beats_detour():
    r=earliest_route(layout(),'A','B',0,[dict(resource='AB',start=0,end=4)])
    assert r['path']==['A','B'] and r['arrival']==16 and r['wait']==4

def test_long_wait_loses_to_detour():
    r=earliest_route(layout(),'A','B',0,[dict(resource='AB',start=0,end=25)])
    assert r['path']==['A','C','B'] and r['arrival']==30

def test_future_return_does_not_block_present_use():
    r=earliest_route(layout(),'A','B',0,[dict(resource='AB',start=50,end=60)])
    assert r['arrival']==12

def test_unknown_clearance_is_not_elapsed_forecast():
    r=earliest_route(layout(),'A','B',0,[dict(resource='AB',start=0,end=4,evidence='unknown')])
    assert r['path']==['A','C','B']

def test_destination_clear_before_arrival_does_not_delay_departure():
    assert earliest_route(layout(),'A','B',0,[dict(resource='node:B',start=0,end=6)])['arrival']==12

def test_wait_for_destination_arrival_window_only():
    r=earliest_route(layout(),'A','B',0,[dict(resource='node:B',start=10,end=20)])
    assert r['arrival']==20 and r['wait']==8

def test_later_arrival_at_non_waiting_node_is_retained():
    l=dict(nodes=[{'id':x} for x in 'ABC'],segments=[dict(id='AB',**{'from':'A','to':'B'},lengthMeters=2,status='OPEN'),dict(id='BC',**{'from':'B','to':'C'},lengthMeters=2,status='OPEN')])
    r=earliest_route(l,'A','C',0,[dict(resource='BC',start=0,end=10)],safe_wait_nodes={'A'})
    assert r['arrival']==12 and r['wait']==8
    assert r['path']==['A','B','C']
    assert r['windows'][0]['start']==8
