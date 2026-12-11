import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import { FloorWorkerView, type WorkerFeedTask } from '../src/components/FloorWorkerView';

const task = (step: WorkerFeedTask['step']): WorkerFeedTask => ({
  id: 'TSK-TEST', step, kind: 'Pick', skuName: 'Fabric', quantityLabel: '2 rolls',
  zoneLabel: 'Zone A', aisleLabel: 'Aisle 1', binId: 'A1-B01',
  routeSummary: 'Open aisle', distanceMeters: 12, etaSeconds: 10,
});
const render = (tasks: WorkerFeedTask[], page: 'job' | 'queue' | 'history' = 'queue') =>
  renderToStaticMarkup(createElement(FloorWorkerView, {
    tasks, page, onAdvanceStep: () => {}, onWait: () => {}, onReportBlocked: () => {},
    onOpenTask: () => {}, onRefresh: () => {},
  }));

describe('Worker task discovery', () => {
  it('uses storing wording in task filters, trips, history and confirmations', () => {
    const storing={...task('Started'),kind:'Putaway' as const,isBatch:true,stops:[
      {id:'STORE-1',stopIndex:0,skuId:'SKU-1',binId:'A1-B01',quantity:1,status:'PENDING' as const},
    ]};
    for(const page of ['job','queue','history'] as const){
      const html=render([{...storing,step:page==='history'?'Completed':'Started'}],page);
      expect(html).not.toMatch(/put[ -]?away/i);
      expect(html).toContain('Storing');
      if(page==='job')expect(html).toContain('Mark stored');
    }
  });
  it.each(['Assigned', 'Started', 'Waiting', 'Arrived', 'Blocked'] as const)(
    'keeps a sole %s task discoverable in Up next', step => {
      const html = render([task(step)]);
      expect(html).toContain('TSK-TEST');
      expect(html).toContain(step==='Started' ? 'Continue task' : 'View task');
      expect(html).toContain('Pick (1)');
    },
  );
  it('keeps completed work in History with no action to start it again', () => {
    expect(render([task('Completed')])).not.toContain('TSK-TEST');
    const history = render([task('Completed')], 'history');
    expect(history).toContain('TSK-TEST');
    expect(history).not.toContain('View task');
  });
  it('names the final pick confirmation after every batch stop is resolved', () => {
    const batch = { ...task('Started'), isBatch: true, stops: [{
      id: 'STOP-1', stopIndex: 0, skuId: 'SKU-1', binId: 'A1-B01', quantity: 2, status: 'CONFIRMED' as const,
    }] };
    expect(render([batch], 'job')).toContain('Complete pick at Goods out');
  });
});

it('shows every stop and load totals without a separate arrival action', () => {
  const trip={...task('Started'),kind:'Putaway' as const,isBatch:true,stops:[
    {id:'S1',stopIndex:0,skuId:'SKU-1',binId:'A1-B01',quantity:2,status:'PENDING' as const},
    {id:'S2',stopIndex:1,skuId:'SKU-2',binId:'A3-B01',quantity:3,status:'PENDING' as const},
  ]};
  const html=render([trip],'job');
  expect(html).toContain('5 units');
  expect(html).toContain('0 of 2 shelves completed');
  expect(html).toContain('Mark stored');
  expect(html).not.toContain("I'm at");
  expect(render([trip])).toContain('2 shelves');
  expect(render([trip])).toContain('5 units');
  expect(render([{...trip,step:'Assigned'}],'job')).toContain('Load these goods before starting');
  const pickHtml=render([{...trip,kind:'Pick',step:'Assigned'}],'job');
  expect(pickHtml).toContain('Pick stops and goods');
  expect(pickHtml).not.toContain('Load these goods');
});

it('holds unresolved putaway goods for supervisor recovery instead of completing the trip', () => {
  const html=render([{...task('Started'),kind:'Putaway',isBatch:true,stops:[
    {id:'S1',stopIndex:0,skuId:'SKU-1',binId:'A1-B01',quantity:2,status:'CONFIRMED'},
    {id:'S2',stopIndex:1,skuId:'SKU-2',binId:'A3-B01',quantity:3,status:'BLOCKED'},
  ]}],'job');
  expect(html).toContain('3 units remaining');
  expect(html).toContain('Report remaining goods');
  expect(html).not.toContain('Complete storing');
});


it('keeps a single-stop task focused on one destination and item instruction', () => {
  const single={...task('Assigned'),kind:'Putaway' as const,isBatch:true,stops:[
    {id:'S1',stopIndex:0,skuId:'SKU-1',binId:'A1-B01',quantity:2,status:'PENDING' as const},
  ]};
  const html=renderToStaticMarkup(createElement(FloorWorkerView, {
    tasks:[{...single,pathNodeIds:['RECEIVING','BOT_A1','MID_A1']}],page:'job',layout:createDefaultLayout(),
    onAdvanceStep:()=>{},onWait:()=>{},onReportBlocked:()=>{},
  }));
  expect(html.match(/<h2>.*?<\/h2>/)?.[0]).toContain('Aisle 1');
  expect(html).not.toContain('Shelf diagram');
  expect(html).not.toContain('Shelf 1 is at the bottom');
  expect(html.match(/<h2>.*?<\/h2>/)?.[0]).toContain('Shelf');
  expect(html).not.toContain('stops completed');
  expect(html).not.toContain('Load these goods before starting');
  expect(html).not.toContain('Stop 1 of 1');
  expect(html).toContain('2 × Fabric');
  expect(html).toContain('Start loaded trip');
});


it('shows a readable task reference while retaining the original task ID internally',()=>{
 const id='TSK-1a4c150f-2697-4bfa-b210-7709d4eab6a5';
 const html=render([{...task('Assigned'),id}]);
 expect(html).toContain('Task 1A4C150F');
 expect(html).not.toContain(id);
});


it('lists all items at the current shelf without including the next shelf',()=>{
 const stops=[
  {id:'S1',stopIndex:0,skuId:'A',skuName:'White cotton T-shirt',binId:'A1-B01',quantity:2,status:'PENDING' as const},
  {id:'S2',stopIndex:1,skuId:'B',skuName:'Blue polo shirt',binId:'A1-B01',quantity:3,status:'PENDING' as const},
  {id:'S3',stopIndex:2,skuId:'C',skuName:'Fleece blanket',binId:'A3-B01',quantity:1,status:'PENDING' as const},
 ];
 const html=render([{...task('Started'),kind:'Putaway',isBatch:true,stops}],'job');
 const current=html.match(/<section[^>]*aria-label="Items for this shelf".*?<\/section>/)?.[0];
 expect(current).toContain('2 × White cotton T-shirt');
 expect(current).toContain('3 × Blue polo shirt');
 expect(current).not.toContain('Fleece blanket');
 expect(html).toContain('Confirm all items stored');
 expect(html).toContain('0 of 2 shelves completed');
});


it('keeps trip information and secondary actions outside the main task card',()=>{
 const stops=[
  {id:'S1',stopIndex:0,skuId:'A',skuName:'White cotton T-shirt',binId:'A1-B01',quantity:2,status:'PENDING' as const},
  {id:'S2',stopIndex:1,skuId:'B',skuName:'Blue polo shirt',binId:'A3-B01',quantity:3,status:'PENDING' as const},
 ];
 const html=render([{...task('Started'),kind:'Putaway',isBatch:true,stops}],'job');
 const main=html.match(/<article class="ops-card ops-task">[\s\S]*?<\/article>/)?.[0];
 const support=html.match(/<aside[\s\S]*?<\/aside>/)?.[0];
 expect(main).toContain('Place these items');
 expect(main).not.toContain('Warehouse route');
 expect(html.indexOf('ops-worker-destination')).toBeLessThan(html.indexOf('ops-card ops-task'));
 expect(html).toContain('aria-label="Route to current shelf"');
 expect(main).toContain('Mark stored');
 for(const label of ['shelves completed','Trip stops and goods','Task details','Wait','Report blocked aisle']){
  expect(main).not.toContain(label);
  expect(support).toContain(label);
 }
});


it('shows full product IDs and available barcodes for matching package labels',()=>{
 const html=render([{...task('Started'),kind:'Putaway',isBatch:true,stops:[
  {id:'S1',stopIndex:0,skuId:'LIVE-20261209-A-SKU-10',skuName:'Fleece blanket',barcode:'LIVE-20261209-A-BAR-10',binId:'A1-B01',quantity:1,status:'PENDING'},
  {id:'S2',stopIndex:1,skuId:'BAG-01',skuName:'Canvas shopping bag',binId:'A1-B01',quantity:1,status:'PENDING'},
 ]}],'job');
 const current=html.match(/<section[^>]*aria-label="Items for this shelf".*?<\/section>/)?.[0];
 expect(current).toContain('Fleece blanket');
 expect(current).toContain('Product ID:');
 expect(current).toContain('LIVE-20261209-A-SKU-10');
 expect(current).toContain('Barcode:');
 expect(current).toContain('LIVE-20261209-A-BAR-10');
 expect(current).toContain('BAG-01');
 expect(current).not.toContain('undefined');
});


it('keeps the queue compact and groups optional contents by shelf',()=>{
 const stops=[
  {id:'S1',stopIndex:0,skuId:'A',skuName:'Shirt',binId:'A1-B01',quantity:2,status:'CONFIRMED' as const},
  {id:'S2',stopIndex:1,skuId:'B',skuName:'Bag',binId:'A3-B01',quantity:3,status:'PENDING' as const},
  {id:'S3',stopIndex:2,skuId:'C',skuName:'Blanket',binId:'A3-B01',quantity:1,status:'PENDING' as const},
 ];
 const html=render([{...task('Started'),kind:'Putaway',isBatch:true,stops}]);
 expect(html).toContain('1 of 2 shelves completed');
 expect(html).toContain('4 remaining');
 expect(html).toContain('Continue task');
 expect(html).toContain('<details class="ops-queue-contents">');
 expect(html).not.toContain('<details class="ops-queue-contents" open');
 expect(html.match(/Location A3-B01/g)).toHaveLength(1);
});


it.each(['job','queue','history'] as const)('omits manual refresh and sound controls on %s',page=>{
 const html=render([task('Assigned')],page);
 expect(html).not.toContain('Refresh tasks');
 expect(html).not.toContain('Sound off');
 expect(html).not.toContain('Sound on');
});

it('requires explicit arrival before exposing stock confirmation for checkpoint-aware trips',()=>{
 const trip={...task('Started'),isBatch:true,arrivalConfirmed:false,stops:[
  {id:'S1',stopIndex:0,skuId:'A',binId:'A1-B01',quantity:1,status:'PENDING' as const},
 ]};
 const travelling=render([trip],'job');
 expect(travelling).toContain('at Location A1-B01');
 expect(travelling).not.toContain('Mark picked');
 expect(render([{...trip,arrivalConfirmed:true}],'job')).toContain('Mark picked');
});
