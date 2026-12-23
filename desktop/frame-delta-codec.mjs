import { spawn } from 'node:child_process'
import { deflateSync,crc32 } from 'node:zlib'
// Explicit opt-in experimental codec. Python/Pillow are optional local
// dependencies; caller must fall back to original observation on failure.
export async function decode(dataUrl,signal) {
  const b=Buffer.from(dataUrl.slice(dataUrl.indexOf(',')+1),'base64')
  if(b.length>10*1024*1024)throw Error('Input too large')
  const script=`import sys,io,struct
from PIL import Image
Image.MAX_IMAGE_PIXELS=16*1024*1024
im=Image.open(io.BytesIO(sys.stdin.buffer.read()))
w,h=im.size
if w*h>16*1024*1024: raise ValueError("too large")
im=im.convert("RGBA")
sys.stdout.buffer.write(struct.pack(">II",w,h)+im.tobytes())`
  const child=spawn('python3',['-c',script],{signal,stdio:['pipe','pipe','ignore']})
  const parts=[];let len=0
  const timeout=setTimeout(()=>child.kill(),10000);timeout.unref()
  try{
    const result=await new Promise((resolve,reject)=>{
      child.on('error',reject);child.stdin.on('error',reject)
      child.stdout.on('data',c=>{len+=c.length;if(len>64*1024*1024+8){child.kill();reject(Error('Decoded frame too large'))}else parts.push(c)})
      child.on('close',code=>code===0?resolve(Buffer.concat(parts)):reject(Error('Local image decode failed')))
      child.stdin.end(b)
    })
    if(result.length<8)throw Error('Invalid decode')
    const width=result.readUInt32BE(0),height=result.readUInt32BE(4),pixels=result.subarray(8)
    if(!width||!height||pixels.length!==width*height*4)throw Error('Invalid decode geometry')
    return {width,height,pixels}
  }finally{clearTimeout(timeout)}
}
function chunk(type,data){
  const name=Buffer.from(type),len=Buffer.alloc(4),sum=Buffer.alloc(4)
  len.writeUInt32BE(data.length);sum.writeUInt32BE(crc32(Buffer.concat([name,data])))
  return Buffer.concat([len,name,data,sum])
}
export function encode({width,height,pixels}) {
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6
  const stride=width*4,scan=Buffer.alloc((stride+1)*height)
  for(let y=0;y<height;y++)pixels.copy(scan,y*(stride+1)+1,y*stride,(y+1)*stride)
  return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(scan)),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
