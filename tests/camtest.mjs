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
const css=document.querySelector('style').textContent;

/* button shape */
const btn=document.getElementById('captureBtn');
assert(btn.querySelector('svg')&&btn.querySelector('.cap-t'),'button has camera icon + title');
assert(btn.querySelector('.cap-t').textContent==='Capture station','clear label');
assert(btn.querySelector('.cap-s').textContent.includes('opens camera'),'sublabel explains what happens');
assert(css.includes('#captureBtn{')&&css.includes('border-radius:12px')&&css.includes('box-shadow:0 4px 0 #B34503'),'raised, unmistakably-a-button styling');
assert(css.includes('#captureBtn:active{transform:translateY(3px)'),'physical press feedback');
assert(css.includes('max-width:460px')&&css.includes('margin:0 auto 12px'),'centered pill, not an edge-to-edge banner');

/* preview never fake-zooms */
assert(css.includes('#camVideo{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000}'),'preview letterboxes full frame (object-fit:contain)');
assert(!css.includes('#camVideo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}'),'old cropping rule removed');

/* getUserMedia constraints + zoom reset */
let gotConstraints=null, appliedZoom=null, stopped=false;
const fakeTrack={
  getCapabilities:()=>({zoom:{min:0.5,max:8}}),
  applyConstraints:async c=>{appliedZoom=c.advanced[0].zoom;},
  stop:()=>{stopped=true;}
};
Object.defineProperty(window,'isSecureContext',{configurable:true,value:true});
Object.defineProperty(window.navigator,'mediaDevices',{configurable:true,value:{
  getUserMedia:async c=>{gotConstraints=c;return {getVideoTracks:()=>[fakeTrack],getTracks:()=>[fakeTrack]};}
}});
await window.openCapture();
assert(gotConstraints.video.width.ideal===1920&&gotConstraints.video.height.ideal===1440,'modest preview constraints (wide FOV): '+JSON.stringify(gotConstraints.video));
assert(appliedZoom===1,'digital zoom reset to 1× on open (was '+appliedZoom+')');
assert(document.getElementById('camOverlay').hidden===false,'overlay opened');
window.closeCapture();
assert(stopped&&document.getElementById('camOverlay').hidden===true,'clean close');

/* ultrawide-only device: clamps within range instead of forcing 1 */
fakeTrack.getCapabilities=()=>({zoom:{min:2,max:8}});
await window.openCapture();
assert(appliedZoom===2,'zoom clamps to device range when 1× unavailable');
window.closeCapture();

/* devices with no zoom control: no crash */
fakeTrack.getCapabilities=null;
await window.openCapture();
assert(document.getElementById('camOverlay').hidden===false,'no-zoom-API device still opens fine');
window.closeCapture();

console.log(fails?fails+' FAILURES':'CAPTURE BUTTON + CAMERA TESTS PASS');
window.close(); server.close(); process.exit(fails?1:0);
