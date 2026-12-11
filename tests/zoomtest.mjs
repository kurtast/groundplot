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

/* viewport + CSS */
const vp=document.querySelector('meta[name="viewport"]').content;
assert(vp.includes('maximum-scale=1')&&vp.includes('user-scalable=no'),'page pinch-zoom locked (Android)');
assert(document.querySelector('style').textContent.includes('#camOverlay{position:fixed;inset:0;background:#000;z-index:5000;touch-action:none}'),'overlay swallows touch gestures');

/* visualViewport tracking */
Object.defineProperty(window,'isSecureContext',{configurable:true,value:true});
const vvListeners={};
Object.defineProperty(window,'visualViewport',{configurable:true,value:{
  width:390,height:640,offsetTop:23,offsetLeft:11,
  addEventListener:(t,f)=>{vvListeners[t]=f;},
  removeEventListener:(t)=>{delete vvListeners[t];}
}});
const fakeTrack={getCapabilities:()=>null,applyConstraints:async()=>{},stop:()=>{}};
Object.defineProperty(window.navigator,'mediaDevices',{configurable:true,value:{
  getUserMedia:async()=>({getVideoTracks:()=>[fakeTrack],getTracks:()=>[fakeTrack]})
}});
await window.openCapture();
const ov=document.getElementById('camOverlay');
assert(ov.style.top==='23px'&&ov.style.left==='11px','overlay pinned to the VISIBLE viewport origin');
assert(ov.style.width==='390px'&&ov.style.height==='640px','overlay sized to the visible viewport — shutter always on-screen');
assert(!!vvListeners.resize&&!!vvListeners.scroll,'follows zoom/scroll changes live');
// simulate the user pinch-zooming the page while camera open
window.visualViewport.width=200; window.visualViewport.height=320;
window.visualViewport.offsetTop=100; window.visualViewport.offsetLeft=50;
vvListeners.resize();
assert(ov.style.top==='100px'&&ov.style.width==='200px','overlay re-fits when zoom changes');

/* multi-touch pinch inside the camera is cancelled */
const pinch=new window.Event('touchmove',{bubbles:true,cancelable:true});
pinch.touches=[{},{}];
ov.dispatchEvent(pinch);
assert(pinch.defaultPrevented,'two-finger pinch swallowed (iOS path)');
const pan=new window.Event('touchmove',{bubbles:true,cancelable:true});
pan.touches=[{}];
ov.dispatchEvent(pan);
assert(!pan.defaultPrevented,'one-finger touches unaffected');

/* clean teardown */
window.closeCapture();
assert(ov.style.top===''&&ov.style.width==='','inline fit styles cleared on close');
assert(!vvListeners.resize&&!vvListeners.scroll,'viewport listeners removed');
const pinch2=new window.Event('touchmove',{bubbles:true,cancelable:true});
pinch2.touches=[{},{}];
ov.dispatchEvent(pinch2);
assert(!pinch2.defaultPrevented,'gesture blocking removed after close');

console.log(fails?fails+' FAILURES':'CAMERA ZOOM CONTAINMENT PASS');
window.close(); server.close(); process.exit(fails?1:0);
