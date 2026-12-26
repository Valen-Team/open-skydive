import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {openPractice} from './launch-practice.mjs'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { release } from "node:os"
import { winAxApi, createWindowsAxReader } from '../desktop/ax-windows.mjs'
import koffi from 'koffi'
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
const dir=mkdtempSync(join(tmpdir(),'uia-'))
assert.equal(process.platform,'win32')
const install=join(dir,'setup.exe')
execFileSync('curl.exe',['-fsSL','--retry','3','-o',install,'https://github.com/Valen-Team/open-skydive/releases/download/v0.6.5/Open-Skydive-0.6.5-windows-x64.exe'],{timeout:180000})
assert.equal(createHash('sha256').update(readFileSync(install)).digest('hex'),'f7e62d4bdbe3251323bd184fa784a5b6920e1af91a9afb38a780d279016ec138')
execFileSync(install,['/S'],{timeout:120000})
const script=join(dir,'window.cjs')
writeFileSync(script,`
const {app,BrowserWindow}=require('electron')
app.whenReady().then(async()=>{
 const w=new BrowserWindow({x:40,y:60,width:570,height:390,frame:false,webPreferences:{sandbox:true}})
 global.win=w
 await w.loadURL('data:text/html,'+encodeURIComponent('<style>button {width:140px;height:52px;margin:10px}</style><fieldset><legend>First document</legend><button id="first">Save</button></fieldset><fieldset><legend>Second document</legend><button id="second">Save</button></fieldset><input aria-label="Protected" type=password value="fictional-531"><canvas width=60 height=30></canvas>'))
 w.focus()
})
`)
const app=await _electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:['--user-data-dir='+dir,'--force-renderer-accessibility',script]})
const user=koffi.load('user32.dll')
user.func('int SetProcessDpiAwarenessContext(intptr_t)')(-4)
const metric=user.func('int GetSystemMetrics(int)')
const api=winAxApi()
let images=0, shared=false
const service=createServer(async(req,res)=>{
  if(req.method!=='POST'||!req.url.endsWith('/responses')){res.writeHead(404);res.end();return}
  let raw=''
  for await(const chunk of req) raw+=chunk
  if(raw.includes('data:image/')) images++
  const content=JSON.parse(raw).input.flatMap(item=>item.content)
  if(raw.includes('fictional-531')||content.some(c=>c.type==='input_text' && /"uiControls"\s*:\s*\[/.test(c.text))) shared=true
  const text=JSON.stringify({actions:[{name:'mark',x:230,y:215,width:86,height:30,label:'First action',color:'blue'},{name:'done',text:'Marked'}]})
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]}))
})
service.listen(0,'127.0.0.1')
await once(service,'listening')
let client
const reader=createWindowsAxReader(api)
try{
 const page=await app.firstWindow()
 await page.locator('#first').waitFor()
 await page.bringToFront()
 await page.evaluate(()=>{window.clicked=[]; document.addEventListener('pointerdown',e=>window.clicked.push(['down',e.target.id]),true); document.onclick=e=>window.clicked.push(['click',e.target.id])})
 await wait(1700)
 const displays=await app.evaluate(({screen})=>screen.getAllDisplays().map(d=>({bounds:d.bounds,scale:d.scaleFactor})))
 console.log('Displays',displays,'Windows build',release(),process.arch)
 const {pid,hwnd}=await app.evaluate(({BrowserWindow})=>{
   const own=BrowserWindow.getAllWindows()[0]
   own.setAlwaysOnTop(true)
   own.show()
   own.focus()
   return {pid:process.pid,hwnd:own.getNativeWindowHandle().readBigUInt64LE().toString()}
 })
 const setForeground=user.func('int SetForegroundWindow(intptr_t)')
 setForeground(BigInt(hwnd))
 await wait(550)
 console.log('own window',pid,hwnd,'foreground',api.getForegroundWindow(),'listed',api.onScreenWindows().filter(w=>w.pid===pid))
 const options={pid,hwnd,area:{x:0,y:0,width:metric(0),height:metric(1)},budgetMs:5000}
 const snap=reader.snapshot(options)
 console.log('UIA',snap.ok,snap.reason,snap.stats?.elapsedMs,snap.observation?.candidates.map(c=>[c.role,c.name==='Save']))
 assert.equal(snap.ok,true)
 assert.ok(!JSON.stringify(snap).includes('fictional-531'))
 assert.ok(snap.observation.protectedRects.length>0)
 const saves=Object.values(snap.observation.bindings).filter(c=>c.name==='Save').sort((a,b)=>a.rawRect.y-b.rawRect.y)
 assert.equal(saves.length,2)
 const hit=()=>{
   const binding=saves[0], r=binding.rawRect
   const result=reader.hitTest({...options,binding,point:{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})
   console.log('UIA hit test',result.ok,result.matched,result.reason,result.stats.elapsedMs)
   return result.ok && result.matched
 }
 assert.ok(hit())
 await page.evaluate(()=>document.querySelector('#first').disabled=true)
 await wait(500)
 assert.equal(Boolean(hit()),false)
 await page.evaluate(()=>document.querySelector('#first').disabled=false)
 await wait(500)
 assert.ok(hit())
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setPosition(320,285))
 await wait(500)
 assert.equal(Boolean(hit()),false)
 assert.deepEqual(await page.evaluate(()=>window.clicked),[])
 console.log('PASS same display: 2 Save controls, password protected, disabled and moved targets rejected; no dispatch')
 await app.evaluate(({BrowserWindow})=>{
    const target=BrowserWindow.getAllWindows()[0]
    target.setBounds({x:10,y:95,width:400,height:385})
    target.setAlwaysOnTop(false)
 })
 client=await _electron.launch({executablePath:join(process.env.LOCALAPPDATA,'Programs','Open Skydive','Open Skydive.exe'),
    chromiumSandbox:true,args:['--disable-gpu','--user-data-dir='+join(dir,'profile'),'--use-fake-device-for-media-stream'],
    env:{...process.env,BASE_URL:'http://127.0.0.1:'+service.address().port,AUTH_TOKEN:'offline-fixture',SKYDIVE_MODEL:'gpt-4.1',SKYDIVE_SPEECH_WARMUP:'0'}})
 assert.equal(await client.evaluate(({app})=>app.getVersion()),'0.6.5')
 const bar=await client.firstWindow()
 await openPractice(bar)
 const call=(o,d)=>bar.evaluate(([op,data])=>window.sky.call(op,data),[o,d])
 const cfg={speed:'normal',mode:'vision',brain:'single',modelSlot:'primary',desktop:true,localAx:true,axTree:false,guide:false,quick:true,askPolicy:'always'}
 await call('configure',cfg)
 const config=(await call('boot','en')).settings
 assert.ok(config.localAx&&!config.axTree&&config.askPolicy==='always'&&!config.guide)
 await wait(900)
 await page.bringToFront()
 setForeground(BigInt(hwnd))
 await wait(700)
 const seen=await call('localAxSnapshot',{budgetMs:4000})
 console.log('Installed UIA',seen.ok,seen.reason,seen.numbered?.map(c=>[c.role,c.name==='Save']),seen.observation?.protectedRects.length,seen.stats?.elapsedMs)
 assert.ok(seen.ok && seen.numbered.filter(c=>c.name==='Save').length===2 && seen.observation.protectedRects.length)
 assert.ok(!JSON.stringify(seen).includes('fictional-531'))
 async function issue(text,expected) {
   if(text){
     await bar.locator('#prompt').fill(text)
     await bar.locator('#prompt').press('Enter')
   }
   await bar.waitForFunction(p=>[p,'error','paused'].includes(document.querySelector('#feedback').dataset.phase),expected,{timeout:8000}).catch(()=>{})
   const actual=await bar.locator('#feedback').getAttribute('data-phase')
   const msg=(await bar.locator('#status').textContent()).slice(0,150)
   assert.ok(!msg.includes('fictional-531'))
   console.log('Installed panel',text||'approval',actual,msg)
   assert.equal(actual,expected)
   return msg
 }
 await issue('show numbers','done')
 const pending=await issue('click 1','review')
 assert.match(pending,/Save/i)
 await page.evaluate(()=>document.querySelector('#first').disabled=true)
 await wait(500)
 await bar.locator('#allow').click({timeout:3000})
 const msg=await issue(null,'error')
 assert.match(msg,/移动|变化|编号|moved|changed|number|stale|again|disabled/i)
 await wait(500)
 assert.deepEqual(await page.evaluate(()=>window.clicked),[])
 console.log('PASS installed application rejected disabled Save during approval; neither button clicked')
 await call('configure',{...cfg,guide:true,quick:false})
 await wait(1000)
 const start=images
 await issue('Please mark the canvas','done')
 const overlay=client.windows().find(w=>w.url().includes('overlay.html'))
 const mark=await overlay?.locator('ellipse, rect').first().boundingBox({timeout:3000})
 console.log('Installed guide overlay',Boolean(mark),'images',images-start,'metadata shared',shared)
 assert.ok(mark && images>start && !shared)
 assert.deepEqual(await page.evaluate(()=>window.clicked),[])
 await call('configure',{desktop:false,mode:'local'})
}finally{service.close();reader.close();await client?.close();await app.close()}
