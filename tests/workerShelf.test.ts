import { expect,it } from 'vitest';
import { currentShelfStops } from '../src/components/workerShelf';
it('groups only consecutive pending lines for the exact shelf ID',()=>{
 const row=(id:string,binId:string,status:'PENDING'|'CONFIRMED'='PENDING')=>({id,binId,status,skuId:id,quantity:1,stopIndex:0});
 expect(currentShelfStops([row('old','A','CONFIRMED'),row('one','A'),row('two','A'),row('next','B'),row('later','A')]).map(s=>s.id)).toEqual(['one','two']);
 expect(currentShelfStops([])).toEqual([]);
});
