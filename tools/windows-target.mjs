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
const reader=createWindowsAxReader(api)
try{
 const page=await app.firstWindow()
 await page.locator('#first').waitFor()
 await page.bringToFront()
 await page.evaluate(()=>{window.clicked=[]; document.onclick=e=>window.clicked.push(e.target.id)})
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
}finally{reader.close();await app.close()}
