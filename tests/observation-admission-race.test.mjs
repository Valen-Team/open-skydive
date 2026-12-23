import test from 'node:test'
import assert from 'node:assert/strict'
import {createMcpServer} from '../desktop/mcp.mjs'
const png='data:image/png;base64,AAAA'
const frame={width:128,height:128,pixels:Buffer.alloc(128*128*4)}
const parse=r=>JSON.parse(r.content.at(-1).text)
const options={include_ocr:true,frame_delta:true}
function gate(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}}
function setup(){
 let captureGate, ocrGate
 const server=createMcpServer({bridge:null,capture:async()=>{
  if(captureGate){const g=captureGate;captureGate=null;g.entered.resolve();await g.release.promise}
  return png
 },ocr:{scan:async()=>{if(ocrGate){const g=ocrGate;ocrGate=null;g.entered.resolve();await g.release.promise}return[]}},deltaCodec:{decode:async()=>frame,encode:()=>png}})
 const latch=()=>({entered:gate(),release:gate()})
 return{server,blockCapture(){return(captureGate=latch())},blockOcr(){return(ocrGate=latch())}}
}
const obs=(s,a=options,signal)=>s.runTool('skydive_observe',a,signal)
function legacy(r){assert.equal(parse(r).frame_delta,undefined);assert.equal(r.content[0].type,'image')}
async function checkFresh(s,old){
 const f=parse(await obs(s,{...options,base_frame_ids:[old]})).frame_delta
 assert.equal(f.kind,'full')
 const next=parse(await obs(s,{...options,base_frame_ids:[f.frameId]})).frame_delta
 assert.equal(next.kind,'unchanged'); assert.equal(next.baseFrameId,f.frameId)
}
test('earlier blocked capture cannot publish ID after later full completes',async()=>{
 const a=setup(),s=a.server,base=parse(await obs(s)).frame_delta.frameId
 const g=a.blockCapture(),older=obs(s,{...options,base_frame_ids:[base]});await g.entered.promise
 legacy(await obs(s,{include_ocr:true}))
 g.release.resolve();legacy(await older);await checkFresh(s,base)
})
test('earlier blocked capture cannot publish ID before later full finishes OCR',async()=>{
 const a=setup(),s=a.server,base=parse(await obs(s)).frame_delta.frameId
 const g=a.blockCapture(),older=obs(s,{...options,base_frame_ids:[base]});await g.entered.promise
 const h=a.blockOcr(),later=obs(s,{include_ocr:true});await h.entered.promise
 g.release.resolve();try{legacy(await older)}finally{h.release.resolve();await later}
 await checkFresh(s,base)
})
test('later delta cannot publish ID while earlier classic capture remains pending',async()=>{
 const a=setup(),s=a.server,base=parse(await obs(s)).frame_delta.frameId
 const g=a.blockCapture(),older=obs(s,{include_ocr:true});await g.entered.promise
 try{legacy(await obs(s,{...options,base_frame_ids:[base]}))}finally{g.release.resolve();await older}
 await checkFresh(s,base)
})
test('overlapping opt-in deltas both return independent images, next ACK freshly recovers',async()=>{
 const a=setup(),s=a.server,base=parse(await obs(s)).frame_delta.frameId
 const g=a.blockCapture(),older=obs(s,{...options,base_frame_ids:[base]});await g.entered.promise
 try{legacy(await obs(s,{...options,base_frame_ids:[base]}))}finally{g.release.resolve();await older}
 legacy(await older);await checkFresh(s,base)
})
test('cancelled capture invalidates pre-cancellation base before next observation',async()=>{
 const a=setup(),s=a.server,base=parse(await obs(s)).frame_delta.frameId
 const ctl=new AbortController(),g=a.blockCapture(),older=obs(s,options,ctl.signal);await g.entered.promise
 ctl.abort(new Error('capture cancelled'));g.release.resolve()
 await assert.rejects(older,/capture cancelled/);await checkFresh(s,base)
})
test('stop while capture pending rejects it and invalidates base',async()=>{
 const a=setup(),s=a.server,base=parse(await obs(s)).frame_delta.frameId
 const g=a.blockCapture(),older=obs(s,options);await g.entered.promise
 await s.runTool('skydive_stop');g.release.resolve()
 await assert.rejects(older,/Cancelled by skydive_stop/);await checkFresh(s,base)
})
test('admission after delta serialization but before caller resumes prevents reusable response',async()=>{
 const a={width:400,height:400,pixels:Buffer.alloc(640000)}, b={...a,pixels:Buffer.from(a.pixels)}
 b.pixels[(125*400+125)*4]=255
 let selected=a,late,queued=false
 const original='data:image/jpeg;base64,'+'A'.repeat(4000)
 const box={text:'button',x:500,y:500,width:10,height:10}
 const s=createMcpServer({bridge:null,capture:async()=>original,ocr:{scan:async()=>selected===a?[]:[{...box,toJSON(){
  if(!queued){queued=true;queueMicrotask(()=>{late=obs(s,{include_ocr:true,frame_delta:false})})}
  return box
 }}]},deltaCodec:{decode:async()=>selected,encode:()=>png}})
 const old=parse(await obs(s)).frame_delta.frameId
 selected=b
 const first=await obs(s,{...options,base_frame_ids:[old]})
 assert.ok(late,'fixture did not enter concurrent full at final serialization')
 await late
 legacy(first)
 await checkFresh(s,old)
})
