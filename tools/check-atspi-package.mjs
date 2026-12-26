import { _electron } from 'playwright-core'
import { spawn, execFileSync } from 'node:child_process'
import { symlinkSync, readFileSync, existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { openPractice } from './launch-practice.mjs'
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
const address=process.env.TEST_BUS
const link=process.env.XDG_RUNTIME_DIR+'/late-bus'
const fixture=spawn('/usr/bin/python3',['tools/gtk-target.py'],{env:{...process.env,AT_SPI_BUS_ADDRESS:address},stdio:['pipe','pipe','inherit']})
let clicks=0
fixture.stdout.on('data',b=>{if(b.toString().includes('unexpected click')) clicks++})
let images=0, shared=false
const service=createServer(async(req,res)=>{
  if(req.method!=='POST'||!req.url.endsWith('/responses')){res.writeHead(404);res.end();return}
  let raw=''
  for await(const chunk of req) raw+=chunk
  if(raw.includes('data:image/')) images++
  const content=JSON.parse(raw).input.flatMap(item=>item.content)
  if(raw.includes('fixture-only-107')||content.some(c=>c.type==='input_text' && /"uiControls"\s*:\s*\[/.test(c.text))) shared=true
  const text=JSON.stringify({actions:[{name:'mark',x:230,y:215,width:86,height:30,label:'First action',color:'blue'},{name:'done',text:'Marked'}]})
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]}))
})
service.listen(0,'127.0.0.1')
await once(service,'listening')
let app
try {
  app=await _electron.launch({executablePath:'/usr/bin/open-skydive',chromiumSandbox:true,
    args:['--disable-gpu','--use-fake-device-for-media-stream','--user-data-dir='+process.env.XDG_RUNTIME_DIR+'/profile'],
    env:{...process.env,AT_SPI_BUS_ADDRESS:'unix:path='+link,SKYDIVE_SPEECH_WARMUP:'0',
      BASE_URL:'http://127.0.0.1:'+service.address().port,AUTH_TOKEN:'offline-fixture',SKYDIVE_MODEL:'gpt-4.1'}})
  const page=await app.firstWindow()
  await openPractice(page)
  const call=(op,data)=>page.evaluate(([o,d])=>window.sky.call(o,d),[op,data])
  const profile={speed:'normal',mode:'vision',brain:'single',modelSlot:'primary',desktop:true,axTree:false,guide:true,quick:false,askPolicy:'always'}
  const configure=async localAx=>{
    await call('configure',{...profile,localAx})
    const settings=(await call('boot','en')).settings
    console.log('Settings',settings.mode,settings.brain,settings.localAx,settings.axTree,settings.guide)
    assert.ok(settings.guide && settings.localAx===localAx && !settings.axTree)
    await wait(850)
  }
  const probe=async()=>{
    fixture.stdin.write('focus\n')
    await wait(400)
    return call('localAxSnapshot',{budgetMs:4000})
  }
  async function vision(){
    const start=images
    await page.locator('#prompt').fill('Please mark the first action on the form')
    await page.locator('#prompt').press('Enter')
    await page.waitForFunction(()=>['review','done','error'].includes(document.querySelector('#feedback').dataset.phase),null,{timeout:12000}).catch(()=>{})
    const phase=await page.locator('#feedback').getAttribute('data-phase')
    console.log('Loopback visual guidance',phase,'image count',images-start,'shared controls or text',shared)
    if(phase==='error')console.log((await page.locator('#status').textContent()).slice(0,160))
    if(phase==='review')await call('stop')
    const overlay=app.windows().find(w=>w.url().includes('overlay.html'))
    const mark=await overlay?.locator('ellipse, rect').first().boundingBox({timeout:2000}).catch(()=>null)
    console.log('Guide overlay drawn',Boolean(mark))
    return images>start && !shared && phase==='done' && Boolean(mark)
  }
  await configure(false)
  assert.equal((await probe()).reason,'local_ax_disabled')
  const without=await vision()
  await configure(true)
  const unavailable=await probe()
  console.log('Initial unavailable',unavailable.reason,unavailable.hint)
  const fallback=await vision()
  const children=()=>readFileSync('/proc/'+app.process().pid+'/task/'+app.process().pid+'/children','utf8').trim().split(/\s+/)
    .filter(id=>id && existsSync('/proc/'+id+'/cmdline')&&readFileSync('/proc/'+id+'/cmdline','utf8').includes('--ax-process'))
  const before=children()
  symlinkSync(address.slice(10).split(',')[0],link)
  console.log('App PID',app.process().pid,'AX children before restore',before)
  let visible
  for(let i=0;i<5;i++){
    visible=await probe()
    console.log('After bus restore',visible.ok,visible.reason,visible.numbered?.map(e=>e.role),visible.stats?.elapsedMs)
    if(visible.ok && visible.numbered?.length) break
  }
  assert.ok(visible.ok && !visible.readOnly)
  const saves=visible.numbered.filter(c=>c.name==='Save')
  console.log('Save count',saves.length,'password regions',visible.observation.protectedRects.length)
  assert.equal(saves.length,2)
  assert.ok(!JSON.stringify(visible).includes('fixture-only-107') && visible.observation.protectedRects.length>0)
  const hit=async()=>call('localAxHitTest',{id:saves[0].id,budgetMs:3000})
  const valid=await hit()
  console.log('Before move',valid.ok,valid.matched,valid.reason)
  fixture.stdin.write('move\n')
  await wait(500)
  const stale=await hit()
  console.log('After move',stale.ok,stale.reason,'clicks',clicks)
  const recovered=await vision()
  const ids=children()
  await call('configure',{desktop:false,mode:'local'})
  await wait(1500)
  const stopped=ids.every(id=>!existsSync('/proc/'+id))
  console.log('AX children at close',ids,'exited',stopped)
  assert.equal(unavailable.reason,'atspi_unavailable')
  assert.ok(without && fallback && recovered,'guidance did not finish on all three paths')
  assert.ok(ids.length && stopped && valid.matched && !stale.ok && clicks===0)
  await call('configure',{...profile,localAx:true,quick:true,guide:false,askPolicy:'always'})
  await wait(900)
  fixture.stdin.write('restore\n')
  await wait(600)
  const second=await probe()
  console.log('Before pending test',second.ok,second.numbered.map(f=>f.role),second.reason)
  assert.equal(second.numbered.filter(c=>c.name==='Save').length,2)
  const action=async(text,expected)=>{
    if(text) {
      await page.locator('#prompt').fill(text)
      await page.locator('#prompt').press('Enter')
    }
    await page.waitForFunction(expected=>[expected,'error','paused'].includes(document.querySelector('#feedback').dataset.phase),expected,{timeout:8000}).catch(()=>{})
    const phase=await page.locator('#feedback').getAttribute('data-phase')
    const msg=(await page.locator('#status').textContent()).slice(0,200)
    console.log('Numbered control',text||'approve',phase,msg)
    assert.equal(phase,expected)
    return msg
  }
  await action('show numbers','done')
  await action('click 1','review')
  fixture.stdin.write('move\n')
  await wait(500)
  await page.locator('#allow').click({timeout:3000})
  const rejected=await action(null,'error')
  await wait(600)
  assert.match(rejected,/移动|变化|编号|moved|changed|number|stale|again/i)
  console.log('GTK moved while approval pending. Total Save clicks',clicks)
  assert.equal(clicks,0)
  await call('configure',{desktop:false,mode:'local'})
}finally{
  fixture.stdin.end()
  await app?.close()
  service.close()
}
