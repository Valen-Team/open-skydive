import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPractice } from './launch-practice.mjs'
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
assert.equal(process.platform,'linux')
assert.ok(process.env.DISPLAY)
const run=(cmd,...args)=>execFileSync(cmd,args,{timeout:30000})
const cases=[
  ['en-us','Change the color to Sunset','dusk',145],
  ['cmn','把配色改成日落','dusk',145],
  ['cmn','把配色改成日落，算了取消','sea',145],
  ['cmn','把配色改成日落算了取消','sea',145],
  ['cmn','把配色改成日落，算了取消','sea',175],
  ['cmn','把配色改成日落，别改了','sea',145],
  ['cmn','把配色改成日落，不对，改成森林','forest',145],
]
for (const [voice,phrase,expected,rate] of cases) {
  const d=mkdtempSync(join(tmpdir(),'generated-voice-'))
  const file=join(d,'input.wav')
  run('espeak-ng','-v',voice,'-s',String(rate),'-w',file,phrase)
  const wav=join(d,'padded.wav')
  run('sox',file,'-r','16000','-c','1',wav,'pad','1','4')
  const ms=Math.ceil(1000*Number(run('soxi','-D',wav)))
  const child=await _electron.launch({executablePath:'/usr/bin/open-skydive',chromiumSandbox:true,
    args:['--disable-gpu','--user-data-dir='+join(d,'profile'),'--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+wav+'%noloop']})
  try {
    const page=await child.firstWindow()
    assert.equal(await child.evaluate(({app})=>app.getVersion()),'0.6.5')
    await openPractice(page)
    await page.bringToFront()
    await page.evaluate(()=>{
      const poster=document.querySelector('.poster')
      window.sample={initial:poster.dataset.theme,themes:[],finals:[],hints:[]}
      new MutationObserver(()=>window.sample.themes.push(poster.dataset.theme)).observe(poster,{attributes:true,attributeFilter:['data-theme']})
      window.sky.listen((op,d)=>{
        if(op==='transcript'&&!d.final&&d.text)window.sample.lastPartial=d.text
        if(op==='transcript'&&d.final&&d.text)window.sample[d.hint?'hints':'finals'].push(d.text)
      })
    })
    const mic=page.locator('#mic')
    await mic.click()
    await page.waitForTimeout(ms+2200)
    const active=await mic.getAttribute('aria-pressed')==='true'
    if(active)await mic.click()
    await page.waitForTimeout(850)
    const record=await page.evaluate(()=>({...window.sample,message:document.querySelector('#status').textContent.slice(0,160),final:document.querySelector('.poster').dataset.theme,phase:document.querySelector('#feedback').dataset.phase}))
    console.log('Generated sample',JSON.stringify({voice,rate,phrase,expected,active,...record}))
  }finally {await child.close()}
}
