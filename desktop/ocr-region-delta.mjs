// Experimental local OCR: the OCR callback receives an RGBA crop and returns
// the existing 0..1000 center/extent box format relative to that crop.
// No action or approval state is reused. Everything remains in memory.
function union(a,b) {
  const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y)
  return {x,y,width:Math.max(a.x+a.width,b.x+b.width)-x,height:Math.max(a.y+a.height,b.y+b.height)-y}
}
function touches(a,b) {
  return a.x<=b.x+b.width && b.x<=a.x+a.width && a.y<=b.y+b.height && b.y<=a.y+a.height
}
const area=r=>r.width*r.height
function pad(r,p,W,H) {
  const x=Math.max(0,Math.floor(r.x-p)),y=Math.max(0,Math.floor(r.y-p))
  return {x,y,width:Math.min(W,Math.ceil(r.x+r.width+p))-x,height:Math.min(H,Math.ceil(r.y+r.height+p))-y}
}
function merge(rects) {
  const out=[]
  for(let r of rects) {
    for(let i=0;i<out.length;) {
      if(touches(out[i],r)){r=union(r,out.splice(i,1)[0]);i=0}else i++
    }
    out.push(r)
  }
  return out
}
function validBox(b) {
  return b && typeof b.text==='string' && ['x','y','width','height'].every(k=>Number.isFinite(b[k])&&b[k]>=0&&b[k]<=1000)
}
function pixelBox(b,W,H) {
  return {x:(b.x-b.width/2)*W/1000,y:(b.y-b.height/2)*H/1000,width:b.width*W/1000,height:b.height*H/1000}
}
export function cropFrame(frame,r) {
  const pixels=Buffer.allocUnsafe(r.width*r.height*4)
  for(let j=0;j<r.height;j++){
    const from=((r.y+j)*frame.width+r.x)*4
    frame.pixels.copy(pixels,j*r.width*4,from,from+r.width*4)
  }
  return {width:r.width,height:r.height,pixels}
}
function remap(b,r,W,H) {
  return {...b,x:Math.round((r.x+b.x*r.width/1000)*1000/W),
    y:Math.round((r.y+b.y*r.height/1000)*1000/H),
    width:Math.round(b.width*r.width/W),height:Math.round(b.height*r.height/H)}
}
// Conservative boundary check: a new box at a crop edge may represent only
// part of a label; never publish a misleading partial result.
function clipped(b,r,W,H) {
  const v=pixelBox(b,r.width,r.height),gap=3
  return (r.x>0&&v.x<=gap)||(r.y>0&&v.y<=gap)||
    (r.x+r.width<W&&v.x+v.width>=r.width-gap)||
    (r.y+r.height<H&&v.y+v.height>=r.height-gap)
}
export async function recognizeRegionDelta(frame,delta,previous,read,{padding=24,maxAreaRatio=.4,maxRects=12,preferFull,readOriginal}={}) {
  const {width:W,height:H,pixels}=frame
  if(!Number.isInteger(W)||!Number.isInteger(H)||W<1||H<1||!Buffer.isBuffer(pixels)||pixels.length!==W*H*4)throw Error('Invalid frame')
  if(!Number.isFinite(padding)||padding<0||!Number.isFinite(maxAreaRatio)||maxAreaRatio<=0||maxAreaRatio>1||!Number.isInteger(maxRects)||maxRects<1)throw Error('Invalid crop limits')
  let scannedPixels=0
  const full=async(reason)=>{
    scannedPixels+=W*H
    const boxes=await (reason==='payload-cost'&&readOriginal?readOriginal():read(frame))
    if(!Array.isArray(boxes)||!boxes.every(validBox))throw Error('Invalid OCR boxes')
    return {kind:'full',reason,boxes,rects:[],scannedPixels}
  }
  if(!Array.isArray(previous)||!previous.every(validBox)||!delta||delta.kind==='full')return full('no-valid-base')
  if(delta.kind==='unchanged')return {kind:'unchanged',boxes:previous.map(b=>({...b})),rects:[],scannedPixels}
  if(delta.kind!=='delta'||!Array.isArray(delta.rects)||!delta.rects.length)return full('invalid-delta')
  if(delta.rects.some(r=>!r||!['x','y','width','height'].every(k=>Number.isInteger(r[k]))||r.x<0||r.y<0||r.width<1||r.height<1||r.x+r.width>W||r.y+r.height>H))return full('invalid-rect')
  const old=previous.map(b=>pixelBox(b,W,H))
  let rects=merge(delta.rects.map(r=>pad(r,padding,W,H)))
  // Grow until every affected OLD box is contained with a margin. A crop that
  // reaches another box expands again; closure avoids clipped neighboring text.
  const dirty=new Set()
  let changed=true
  while(changed){
    changed=false
    for(let i=0;i<old.length;i++){
      if(dirty.has(i)||!rects.some(r=>touches(r,old[i])))continue
      dirty.add(i);rects=merge([...rects,pad(old[i],padding,W,H)]);changed=true
    }
    if(rects.length>maxRects||rects.reduce((s,r)=>s+area(r),0)>W*H*maxAreaRatio)return full('expanded-too-large')
  }
  // If the exact encoded region envelope cannot beat the full image,
  // skip regional OCR and scan the original once.
  if(preferFull?.(rects))return full('payload-cost')
  const fresh=[]
  for(const r of rects){
    scannedPixels+=area(r)
    const boxes=await read(cropFrame(frame,r),r)
    if(!Array.isArray(boxes)||!boxes.every(validBox))return full('invalid-crop-result')
    if(boxes.some(b=>clipped(b,r,W,H)))return full('text-at-crop-edge')
    fresh.push(...boxes.map(b=>remap(b,r,W,H)))
  }
  const boxes=[...previous.filter((_,i)=>!dirty.has(i)).map(b=>({...b})),...fresh]
  // Keep the upstream response cap; exceeding it requires a fresh global scan.
  if(boxes.length>160)return full('box-limit')
  return {kind:'delta',rects,boxes,scannedPixels}
}
