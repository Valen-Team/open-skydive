import { _electron } from 'playwright-core'
import { spawn, execFileSync } from 'node:child_process'
import { symlinkSync, readFileSync, existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { openPractice } from './launch-practice.mjs'
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
assert.equal(process.env.WAYLAND_DISPLAY,'wayland-test')
function startGtk(){const child=spawn('/usr/bin/python3',['tools/gtk-target.py'],{stdio:['pipe','pipe','inherit']})
child.stdout.on('data',b=>{if(b.toString().includes('unexpected click')) clicks++})
return child}
let clicks=0,fixture=startGtk()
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
    args:['--ozone-platform=wayland','--enable-logging=stderr','--use-fake-device-for-media-stream','--user-data-dir='+process.env.XDG_RUNTIME_DIR+'/profile'],
    env:{...process.env,WAYLAND_DEBUG:'client',ELECTRON_ENABLE_LOGGING:'1',SKYDIVE_SPEECH_WARMUP:'0',
      BASE_URL:'http://127.0.0.1:'+service.address().port,AUTH_TOKEN:'offline-fixture',SKYDIVE_MODEL:'gpt-4.1'}})
  app.process().on('exit',(code,signal)=>console.log('App process exit',code,signal))
  app.process().stderr.on('data',d=>{
    for(const l of String(d).split('\n')) if(/TRACE_UI|FATAL|Check failed|:ERROR:|[Ee]rror[( ]|[Pp]rotocol|Gdk-|G[lt]ib-|[Tt]rap|[Ss]ignal [0-9]|[Ee]xception|[Aa]ssertion|[Cc]rash|[Ff]ail(ed|ure)|[Ww]arning/i.test(l)) console.log(l.slice(0,220))
  })
  await app.evaluate(({BrowserWindow,app})=>{
    function inspect(w){
      for(const key of ['setBounds','hide','showInactive','setOpacity','setVisibleOnAllWorkspaces','setAlwaysOnTop','destroy','setResizable','setSize','setMinimumSize','setMaximumSize']){
        const fn=w[key]
        if(typeof fn!=='function') continue
        w[key]=function(...args){
          process.stderr.write('TRACE_UI '+w.id+' '+key+' start\n')
          const result=fn.apply(this,args)
          process.stderr.write('TRACE_UI '+key+' end\n')
          return result
        }
      }
    }
    BrowserWindow.getAllWindows().forEach(inspect)
    app.on('browser-window-created',(_e,w)=>inspect(w))
  })
  const page=await app.firstWindow()
  page.on('crash',()=>console.log('Panel renderer crashed'))
  await openPractice(page)
  const call=(op,data)=>page.evaluate(([o,d])=>window.sky.call(o,d),[op,data])
  const profile={speed:'normal',mode:'vision',brain:'single',modelSlot:'primary',desktop:true,axTree:false,guide:true,quick:false,askPolicy:'always'}
  const configure=async localAx=>{
    const chooser=spawn('/usr/bin/python3',['-u','tools/check-portal-screen.py','choose'],{stdio:'inherit'})
    try { await call('configure',{...profile,localAx}) } finally { chooser.kill() }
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
    await wait(1100)
    console.log('After idle before querying mark',page.isClosed())
    const overlay=app.windows().find(w=>w.url().includes('overlay.html'))
    const mark=await overlay?.locator('ellipse, rect').first().boundingBox({timeout:2000}).catch(()=>null)
    console.log('Guide overlay drawn',Boolean(mark))
    console.log('Overlay content',await overlay?.evaluate(()=>[document.querySelectorAll('svg *').length,document.body.textContent.trim().slice(0,52),document.visibilityState]).catch(()=>null))
    await wait(800)
    console.log('Before configure desktop off')
    return images>start && !shared && phase==='done' && Boolean(mark)
  }
  await configure(false)
  assert.equal((await probe()).reason,'local_ax_disabled')
  const guided=await vision()
  console.log('Panel after guidance',page.isClosed(),app.windows().map(w=>w.url().split('/').pop().slice(0,22)))
  await call('configure',{desktop:false,mode:'local'})
  const before=images
  await wait(1500)
  const after=await call('localAxSnapshot')
  console.log('Packaged GNOME after close',after.reason,'additional images',images-before,'clicks',clicks)
  const clean=!after.ok && clicks===0 && before===images
  await configure(true)
  fixture.stdin.end()
  await wait(400)
  fixture=startGtk()
  await wait(1300)
  const visible=await probe()
  console.log('Packaged GNOME read',visible.ok,visible.reason,visible.readOnly,visible.numbered?.map(c=>c.role),visible.observation?.protectedRects.length)
  fixture.stdin.write('reorder\n')
  await wait(600)
  const hit=await call('localAxHitTest',{number:1})
  console.log('Packaged GNOME post-move hit',hit.ok,hit.reason)
  const withReading=await vision()
  await call('configure',{desktop:false,mode:'local'})
  assert.ok(withReading && guided && !shared && clean && clicks===0)
  assert.ok(visible.ok && visible.readOnly && visible.numbered.filter(c=>c.name==='Save').length===2)
  assert.ok(!JSON.stringify(visible).includes('fixture-only-107') && visible.observation.protectedRects.length>0)
  assert.ok(!hit.ok && hit.reason==='wayland_occlusion_unverified')
}finally{
  fixture.stdin.end()
  await app?.close()
  service.close()
}
