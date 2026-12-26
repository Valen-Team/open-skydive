import assert from 'node:assert/strict'
import {createAxCollector, createLocalAxAccess} from '../desktop/ax.mjs'
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
assert.equal(process.env.WAYLAND_DISPLAY,'wayland-test')
const {writeFileSync}=await import('node:fs')
const {setTimeout:wait}=await import('node:timers/promises')
const collector=createAxCollector()
let enabled=true
const area={x:0,y:0,width:1280,height:800}
const access=createLocalAxAccess({
  getConfig:()=>({desktop:true,mode:'vision',guide:true,localAx:enabled,axTree:false}),
  hasControl:()=>true,getFocusToken:()=>null,getCollector:()=>collector,sessionType:'wayland',
  getArea:()=>area,getPanels:()=>[area],
})
try {
  for(let i=0;i<3;i++){
    const r=await access.snapshot({budgetMs:4000})
    console.log('Native GTK',r.ok,r.reason,'readOnly',r.readOnly,'Save count',r.numbered?.filter(c=>c.name==='Save').length,
      'protected regions',r.observation?.protectedRects.length,'ms',r.stats?.elapsedMs)
    assert.ok(r.ok && r.readOnly && !r.occlusionVerified)
    assert.equal(r.numbered.filter(c=>c.name==='Save').length,2)
    assert.ok(r.observation.protectedRects.length>0 && !JSON.stringify(r).includes('fixture-only-107'))
    if(i===0) {
      writeFileSync(process.env.XDG_RUNTIME_DIR+'/control','reorder\n')
      await wait(500)
      console.log('Swapped the two GTK panels before rechecking')
    }
    const hit=await access.hitTest({number:1})
    const direct=await collector.hitTest({sessionType:'wayland',budgetMs:4000})
    assert.equal(hit.reason,'wayland_occlusion_unverified')
    assert.equal(direct.reason,hit.reason)
    assert.ok(!hit.ok && !direct.ok)
  }
  enabled=false
  assert.equal((await access.snapshot()).reason,'local_ax_disabled')
  console.log('PASS local reader and worker both rejected hit tests; controls disabled before screen capture')
}finally{await collector.close()}
