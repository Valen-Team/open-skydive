import assert from 'node:assert/strict'
import test from 'node:test'
import { diffFrame, FrameDeltaSession } from '../desktop/frame-delta.mjs'

function frame(width=128,height=96) {
  return {width,height,pixels:Buffer.alloc(width*height*4, 255)}
}
function change(f,x,y,w,h) {
  for(let row=y;row<y+h;row++) for(let col=x;col<x+w;col++) f.pixels[(row*f.width+col)*4]=0
  return f
}
test('first frame and geometry mismatch require full refresh', () => {
  assert.equal(diffFrame(null, frame()).kind,'full')
  assert.equal(diffFrame(frame(), frame(129,96)).kind,'full')
})
test('same frame is explicitly unchanged', () => {
  assert.deepEqual(diffFrame(frame(),frame()).rects,[])
  assert.equal(diffFrame(frame(),frame()).kind,'unchanged')
})
test('a one-pixel edit is never discarded and edges retain exact bounds', () => {
  const a=frame(130,98), b=change(frame(130,98),129,97,1,1)
  assert.deepEqual(diffFrame(a,b,{tileSize:32}).rects,[{x:128,y:96,width:2,height:2}])
})
test('small contiguous changes coalesce and all changed pixels are covered', () => {
  const a=frame(), b=change(frame(),31,31,3,3)
  const d=diffFrame(a,b,{tileSize:32,maxAreaRatio:0.6})
  assert.equal(d.kind,'delta')
  assert.deepEqual(d.rects,[{x:0,y:0,width:64,height:64}])
})
test('large change chooses full refresh', () => {
  assert.equal(diffFrame(frame(),change(frame(),0,0,128,96)).kind,'full')
})
test('frame session requires the client latest explicit base and same scope, expires and resets', () => {
  let now=0
  const s=new FrameDeltaSession({now:()=>now,ttlMs:10,tileSize:16,maxFrames:1})
  const a=s.observe(frame(),{scope:'native:1'})
  assert.equal(a.kind,'full')
  const b=s.observe(change(frame(),33,34,1,1),{scope:'native:1',baseFrameId:a.frameId})
  assert.equal(b.kind,'delta')
  assert.equal(b.baseFrameId,a.frameId)
  assert.notEqual(b.frameId,a.frameId)
  const wrong=s.observe(frame(),{scope:'native:1',baseFrameId:a.frameId})
  assert.equal(wrong.kind,'full')
  const scope=s.observe(frame(),{scope:'bridge:2',baseFrameId:wrong.frameId})
  assert.equal(scope.kind,'full')
  now=11
  const expired=s.observe(frame(),{scope:'bridge:2',baseFrameId:scope.frameId})
  assert.equal(expired.kind,'full')
  s.reset()
  assert.equal(s.observe(frame(),{scope:'bridge:2',baseFrameId:expired.frameId}).kind,'full')
})
test('invalid frame is rejected without poisoning a session and inputs cannot mutate cache', () => {
  const s=new FrameDeltaSession({tileSize:32})
  const a=frame(), first=s.observe(a,{scope:'native:1'})
  change(a,3,4,1,1)
  assert.equal(s.observe(frame(),{scope:'native:1',baseFrameId:first.frameId}).kind,'unchanged')
  assert.throws(()=>s.observe({width:128,height:96,pixels:Buffer.alloc(2)},{scope:'native:1'}),/frame/i)
})

test('bounded history can reuse an acknowledged older frame when returning to a workspace', () => {
  const s = new FrameDeltaSession({maxFrames:3,tileSize:16})
  const a = s.observe(frame(), {scope:'native:1'})
  const b = s.observe(change(frame(),0,0,128,96), {scope:'native:1',baseFrameId:a.frameId})
  const c = s.observe(change(frame(),32,32,1,1), {scope:'native:1',baseFrameIds:[b.frameId,a.frameId]})
  assert.equal(c.kind,'delta')
  assert.equal(c.baseFrameId,a.frameId)
})
test('history respects count/memory cap, scopes and explicitly acknowledged ids', () => {
  const s = new FrameDeltaSession({maxFrames:2,maxBytes:128*96*4*2,tileSize:16})
  const a=s.observe(frame(),{scope:'screen:1'})
  const b=s.observe(change(frame(),0,0,128,96),{scope:'screen:1',baseFrameId:a.frameId})
  const c=s.observe(frame(),{scope:'screen:2',baseFrameIds:[a.frameId,b.frameId]})
  assert.equal(c.kind,'full')
  assert.equal(s.observe(frame(),{scope:'screen:1',baseFrameIds:[a.frameId]}).kind,'full')
  const t = new FrameDeltaSession({maxFrames:100,maxBytes:128*96*4-1})
  const d=t.observe(frame(),{scope:'screen:1'})
  assert.equal(t.observe(frame(),{scope:'screen:1',baseFrameIds:[d.frameId]}).kind,'full')
})
