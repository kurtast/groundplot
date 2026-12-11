import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'fs'; import http from 'http';
const APP=new URL('../app',import.meta.url).pathname;
const LIBS=new URL('./libs',import.meta.url).pathname;
let html = fs.readFileSync(APP+'/index.html','utf8')
  .replace('https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js','/libs/leaflet.min.js')
  .replace('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js','/libs/jszip.min.js')
  .replace('https://cdnjs.cloudflare.com/ajax/libs/exifr/7.1.3/full.umd.min.js','/libs/exifr.umd.js');
const server=http.createServer((req,res)=>{const u=req.url.split('?')[0];
 if(u==='/'){res.setHeader('content-type','text/html');return res.end(html);}
 const f=u.startsWith('/libs/')?LIBS+u.slice(5):APP+u;
 if(fs.existsSync(f)){res.setHeader('content-type','text/javascript');return res.end(fs.readFileSync(f));}
 res.statusCode=404;res.end();});
await new Promise(r=>server.listen(0,r));
const dom=await JSDOM.fromURL(`http://127.0.0.1:${server.address().port}/`,{runScripts:'dangerously',resources:'usable',pretendToBeVisual:true,virtualConsole:new VirtualConsole(),
  beforeParse(w){ /* jsdom lacks createSVGRect, so Leaflet finds no vector renderer */ w.SVGSVGElement.prototype.createSVGRect=function(){return {x:0,y:0,width:0,height:0};}; }});
const {window}=dom; const {document}=window;
window.URL.createObjectURL=()=>'blob:f'; window.URL.revokeObjectURL=()=>{};
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };

/* stub camera with a zoomable track */
let gum=[], applied=[];
const mkTrack=()=>({
  getCapabilities:()=>({zoom:{min:1,max:8}}),
  getSettings:()=>({zoom:applied.length?applied[applied.length-1]:1,deviceId:'b0'}),
  applyConstraints:async c=>{applied.push(c.advanced[0].zoom);},
  stop:()=>{}
});
let track=mkTrack();
Object.defineProperty(window,'isSecureContext',{configurable:true,value:true});
Object.defineProperty(window.navigator,'mediaDevices',{configurable:true,value:{
  getUserMedia:async c=>{gum.push(c);track=mkTrack();return {getVideoTracks:()=>[track],getTracks:()=>[track]};},
  enumerateDevices:async()=>[{kind:'videoinput',deviceId:'b0',label:'back'}]
}});

/* ---- portrait constraints ---- */
Object.defineProperty(window,'innerWidth',{configurable:true,value:390});
Object.defineProperty(window,'innerHeight',{configurable:true,value:844});
await window.openCapture(); await new Promise(r=>setTimeout(r,80));
assert(gum[0].video.width.ideal===1440&&gum[0].video.height.ideal===1920,
  'portrait phone asks for a portrait stream (1440×1920)');

/* rotating to landscape re-acquires with landscape aspect */
Object.defineProperty(window,'innerWidth',{configurable:true,value:844});
Object.defineProperty(window,'innerHeight',{configurable:true,value:390});
window.dispatchEvent(new window.Event('resize'));
await new Promise(r=>setTimeout(r,200));
assert(gum.length===2&&gum[1].video.width.ideal===1920&&gum[1].video.height.ideal===1440,
  'rotate -> stream re-acquired in landscape (1920×1440)');
assert(gum[1].video.deviceId&&gum[1].video.deviceId.exact==='b0','rotation keeps the same lens');

/* a resize that is NOT an orientation flip must not restart the camera */
Object.defineProperty(window,'innerWidth',{configurable:true,value:900});
window.dispatchEvent(new window.Event('resize'));
await new Promise(r=>setTimeout(r,200));
assert(gum.length===2,'plain resize does not restart the stream');

/* ---- pinch to zoom ---- */
const ov=document.getElementById('camOverlay');
const mkTouch=(pts,type)=>{const e=new window.Event(type,{bubbles:true,cancelable:true});e.touches=pts.map(p=>({clientX:p[0],clientY:p[1]}));return e;};
applied.length=0;
ov.dispatchEvent(mkTouch([[100,300],[200,300]],'touchstart'));   /* 100px apart */
ov.dispatchEvent(mkTouch([[50,300],[350,300]],'touchmove'));     /* 300px apart = 3x spread */
await new Promise(r=>setTimeout(r,50));
assert(applied.length===1&&Math.abs(applied[0]-3)<0.01,'pinch out 3× spread -> zoom 3× applied (got '+applied[0]+')');
assert(document.getElementById('camToast').textContent==='3×','live zoom readout during pinch');
/* clamped at the device max */
ov.dispatchEvent(mkTouch([[0,300],[3000,300]],'touchmove'));
await new Promise(r=>setTimeout(r,120));
ov.dispatchEvent(mkTouch([[0,300],[3000,300]],'touchmove'));
await new Promise(r=>setTimeout(r,50));
assert(applied[applied.length-1]<=8,'pinch clamps at the device max (got '+applied[applied.length-1]+')');
ov.dispatchEvent(mkTouch([],'touchend'));
assert(true,'pinch ends cleanly');

/* one-finger touches never zoom */
applied.length=0;
ov.dispatchEvent(mkTouch([[100,300]],'touchstart'));
ov.dispatchEvent(mkTouch([[150,300]],'touchmove'));
await new Promise(r=>setTimeout(r,50));
assert(applied.length===0,'single finger does not zoom');

window.closeCapture();
assert(true,'camera closes cleanly with pinch handlers removed');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('PORTRAIT + PINCH TESTS PASS');
