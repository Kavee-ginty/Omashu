"""Run real UI workloads through two delivery/retrieval waves, recording failures."""
import json
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from omashu.lab_simulation import run_experiment, SIMULATION_VERSION, VERSION

def evaluate(config):
    return dict(config=config,**run_experiment(config,'coupled_omashu'))

def main():
    inputs=json.loads(Path(sys.argv[1]).read_text())
    started=time.perf_counter();results=[]
    with ProcessPoolExecutor(max_workers=4) as pool:
        for index,result in enumerate(pool.map(evaluate,inputs)):
            results.append(result)
            if (index+1)%8==0:
                print(f"{index+1}/{len(inputs)} completed; timeouts={sum(r['outcome']!='complete' for r in results)}",flush=True)
            Path(sys.argv[2]).write_text(json.dumps(dict(simulationVersion=SIMULATION_VERSION,
                engineVersion=VERSION,computeSeconds=round(time.perf_counter()-started,3),runs=results),indent=2))
    assert all(r['outcome']=='complete' and r['unfinished']==0 for r in results),'See recorded unfinished workloads'

if __name__=='__main__':main()
