import {test} from 'node:test'
import assert from 'node:assert/strict'
import {recognizeRegionDelta} from '../desktop/ocr-region-delta.mjs'
const frame={width:1000,height:1000,pixels:Buffer.alloc(4000000)}
const prior=[{text:'unchanged',x:100,y:100,width:80,height:30},{text:'old label',x:500,y:500,width:120,height:40}]
const change={kind:'delta',rects:[{x:480,y:480,width:40,height:40}]}
const opts={padding:20,maxAreaRatio:.4}
test('unchanged frame reuses boxes without OCR',async()=>{
 const result=await recognizeRegionDelta(frame,{kind:'unchanged',rects:[]},prior,()=>{throw Error('unexpected OCR')},opts)
 assert.deepEqual(result.boxes,prior);assert.equal(result.scannedPixels,0)
})
test('expands changed crop to contain old intersecting label, drops old and transforms new coordinates',async()=>{
 let seen
 const result=await recognizeRegionDelta(frame,change,prior,async(crop)=>{
  seen=crop;return [{text:'new label',x:500,y:500,width:200,height:200}]
 },opts)
 assert.ok(seen.width>=160);assert.ok(seen.height>=80)
 assert.deepEqual(result.boxes.map(b=>b.text),['unchanged','new label'])
 assert.equal(result.boxes[1].x,500);assert.equal(result.boxes[1].y,500)
 assert.ok(result.scannedPixels<1000000)
})
test('removed label is not retained',async()=>{
 const result=await recognizeRegionDelta(frame,change,prior,async()=>[],opts)
 assert.deepEqual(result.boxes,[prior[0]])
})
test('new text touching crop boundary forces full refresh',async()=>{
 const result=await recognizeRegionDelta(frame,change,prior,async(crop)=>crop.width===1000?[{text:'full refreshed',x:500,y:500,width:120,height:40}]:[{text:'clipped',x:0,y:500,width:50,height:50}],opts)
 assert.equal(result.kind,'full');assert.equal(result.boxes[0].text,'full refreshed')
})
test('full change always rescans entire screen',async()=>{
 const result=await recognizeRegionDelta(frame,{kind:'full',rects:[]},prior,async(crop)=>{assert.equal(crop.width,1000);return []},opts)
 assert.equal(result.kind,'full');assert.equal(result.scannedPixels,1000000)
})
