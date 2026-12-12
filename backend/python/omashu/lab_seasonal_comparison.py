"""Two actual runs, with identical stock, orders and safety constraints."""
from copy import deepcopy
import time
from .lab_simulation import create_session, command, tick, pick_wave, VERSION, SIMULATION_VERSION, DAY, apply_opening_state
from .lab_seasonal import calendar_events
from .engine import DEFAULT_SEASONAL_MULTIPLIER
from .pickup_dispatch import POLICY_DESCRIPTION


def compare(config, cancelled=lambda: False, initial=None, progress=lambda value: None, comparison='seasonal'):
    started=time.perf_counter();runs=[]
    for aware in (True,False):
        s=create_session(deepcopy(config),seasonal_aware=aware)
        apply_opening_state(s,initial)
        if comparison=='placement' and not aware:s['policy']='placement_baseline'
        command(s,{'action':'dock'})
        while s['phase'] not in ('complete','timeout'):
            if cancelled():return None
            tick(s,automatic=True)
        progress(20 if aware else 65)
        storing={'duration':s['tick'],'stored':s['stats']['putaway'],'meters':s['stats']['meters'],'waitSeconds':s['stats']['waitSeconds'],
                 'unfinished':len(config['manifest'])-s['stats']['putaway'],'outcome':s['phase']}
        before=deepcopy(s['stats']);start=s['tick']
        rush_started=s['phase']=='complete'
        if s['phase']=='complete':
            # Isolate placement: both retrievals use the same routing/demand rules.
            if comparison=='placement':s['policy']='coupled_omashu';s['seasonalAware']=True
            pick_wave(s,rush=True)
            while s['phase'] not in ('complete','timeout'):
                if cancelled():return None
                tick(s,automatic=True)
        progress(45 if aware else 90)
        picked=s['stats']['picked']-before['picked']
        runs.append({'policy':('Omashu' if aware else 'Simple placement') if comparison=='placement' else ('Seasonal preparation' if aware else 'Normal demand'),
                     'storing':storing,'rushStarted':rush_started,'duration':s['tick']-start,'meters':s['stats']['meters']-before['meters'],
                     'waitSeconds':s['stats']['waitSeconds']-before['waitSeconds'],'picked':picked,
                     'loaded':s['loaded'],'unfinished':len(config['rushManifest'])-s['loaded'],'outcome':s['phase'],
                     'placements':s['placements'],'workloadHash':s['workloadHash']})
    aware,normal=runs
    normal_by_id={p['id']:p for p in normal['placements']}
    paired=[(p,normal_by_id[p['id']]) for p in aware['placements'] if p['id'] in normal_by_id]
    access=[]
    for theme in ('everyday','christmas','new_year'):
        rows=[(a,b) for a,b in paired if a['theme']==theme]
        if rows:access.append({'theme':theme,'units':len(rows),
                              'awareMeters':sum(a['pickRoundTripMeters'] for a,b in rows)/len(rows),
                              'normalMeters':sum(b['pickRoundTripMeters'] for a,b in rows)/len(rows)})
    return {'engineVersion':VERSION,'simulationVersion':SIMULATION_VERSION,'presetVersion':4 if comparison=='placement' else 3,
            'scope':comparison,'configuration':config,'initialState':initial,'summaries':[],'runs':[],
            'computeSeconds':round(time.perf_counter()-started,3),'seasonal':{'comparisonKind':comparison,'runs':runs,'orders':config['rushManifest'],
            'events':calendar_events(config,DAY),'pairedPlacements':len(paired),
            'changedPlacements':sum(a['binId']!=b['binId'] for a,b in paired),'accessByTheme':access},'assumptions':{'virtualDate':DAY.isoformat(),
            'demand':f'Shared seasonal peak multiplier {DEFAULT_SEASONAL_MULTIPLIER:g} ({(DEFAULT_SEASONAL_MULTIPLIER-1)*100:.0f}% maximum uplift). Date attenuation: 1 + (peak - 1) * (1 - days / 30); demand capped at 1.',
            'shelfCapacity':8,'openingStock':'Captured opening stock and learning; both runs identical.' if initial is not None else 'Four small cartons per rack on shelf 1; both runs identical.',
            'storagePolicy':'Shared operational recommend_storage: hard eligibility first, actual outbound journey cost, soft opportunity cost for higher-demand forecast arrivals.',
            'forecastVolume':'Known remaining manifest quantities; operational scans without a declared manifest use one prospective unit per registered SKU.',
            'orders':'Seeded sampling without replacement, event weights 6/4/2 versus 1 for ordinary goods. Identical orders in both runs.',
            'baseline':'First available eligible shelf by stable shelf ID; no seasonal or adaptive placement scoring.' if comparison=='placement' else 'Shared storage scoring with seasonal awareness disabled.',
            'pickupDispatch':POLICY_DESCRIPTION,
            'retrievalPolicy':'Identical Omashu pickup policy, cart capacity, orders and safety rules after each placement run.' if comparison=='placement' else 'Seasonal awareness on versus off.',
            'comparison':'One paired seeded scenario, not a statistical performance guarantee. Incomplete runs remain visible. No shelf-depth or packages-moved-aside model.',
            'safety':'Identical hard eligibility, checkpoint reservations, machine and closure settings. No operational stock writes.'}}
