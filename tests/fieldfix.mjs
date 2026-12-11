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
window.setImmediate=(fn,...a)=>setTimeout(fn,0,...a);
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };
const css=document.querySelector('style').textContent;

/* ---------- 1. camera exit button always reachable ---------- */
const camClose=document.getElementById('camClose');
assert(camClose.parentElement.id==='camOverlay','close button is a direct child of the overlay (not trapped in the chip row)');
assert(css.includes('#camClose{position:absolute')&&css.includes('z-index:12'),'close button pinned top-right above everything');
assert(css.includes('.cam-top{position:absolute;top:0;left:0;right:0;display:flex;flex-wrap:wrap'),'chip row wraps instead of overflowing off-screen');
assert(css.includes('padding:calc(8px + env(safe-area-inset-top)) 66px'),'chip row reserves space for the close button');
assert(css.includes('width:48px;height:48px'),'48px touch target for close');

/* ---------- 2. lens switcher ---------- */
const lensRow=document.getElementById('camLens');
assert(!!lensRow&&lensRow.parentElement.classList.contains('cam-bottom'),'lens row lives above the shutter');
assert(css.includes('#camLens:empty{display:none}'),'lens row hides when the device offers nothing');

let applied=[], gumCalls=[], stopped=0;
const mkTrack=caps=>({
  getCapabilities:()=>caps,
  getSettings:()=>({zoom:1}),
  applyConstraints:async c=>{applied.push(c.advanced[0].zoom);},
  stop:()=>{stopped++;}
});
let track=mkTrack({zoom:{min:0.5,max:8}});
Object.defineProperty(window,'isSecureContext',{configurable:true,value:true});
Object.defineProperty(window.navigator,'mediaDevices',{configurable:true,value:{
  getUserMedia:async c=>{gumCalls.push(c);return {getVideoTracks:()=>[track],getTracks:()=>[track]};},
  enumerateDevices:async()=>[
    {kind:'videoinput',deviceId:'b0',label:'camera2 0, facing back'},
    {kind:'videoinput',deviceId:'b1',label:'camera2 2, facing back (ultra-wide)'},
    {kind:'videoinput',deviceId:'f0',label:'camera2 1, facing front'}
  ]
}});
await window.openCapture();
await new Promise(r=>setTimeout(r,50));
const zmBtns=[...lensRow.querySelectorAll('button.zm')];
assert(zmBtns.map(b=>b.textContent).join(' ')==='0.5× 1× 2× 4×','zoom presets 0.5/1/2/4 offered for a 0.5-8 zoom range');
assert(zmBtns[1].classList.contains('on'),'current zoom (1x) highlighted');
applied=[];
zmBtns[3].click(); await new Promise(r=>setTimeout(r,20));
assert(applied[0]===4&&zmBtns[3].classList.contains('on')&&!zmBtns[1].classList.contains('on'),'tapping 4x applies zoom and moves the highlight');

const lensBtns=[...lensRow.querySelectorAll('button.lens')];
assert(lensBtns.length===2,'one readable button per rear lens (front camera excluded)');
assert(lensBtns.map(b=>b.textContent).join('|')==='Lens 1|Ultra','plain-language labels, no cryptic glyphs');
assert(lensBtns.every(b=>/^[A-Za-z0-9 ]+$/.test(b.textContent)),'labels are plain ASCII text');
gumCalls=[]; const preStopped=stopped;
lensBtns[1].click(); await new Promise(r=>setTimeout(r,50));
assert(gumCalls.length===1&&gumCalls[0].video.deviceId.exact==='b1','tapping Ultra requests that camera by deviceId');
assert(stopped>preStopped,'old stream stopped before swapping');
const lit=[...lensRow.querySelectorAll('button.lens.on')];
assert(lit.length===1&&lit[0].textContent==='Ultra','active lens highlighted after switch');
window.closeCapture();
assert(lensRow.childElementCount===0,'lens row cleared on close');

/* zoomless single-camera device: row stays empty, no crash */
track=mkTrack(null);
Object.defineProperty(window.navigator,'mediaDevices',{configurable:true,value:{
  getUserMedia:async()=>({getVideoTracks:()=>[track],getTracks:()=>[track]}),
  enumerateDevices:async()=>[{kind:'videoinput',deviceId:'b0',label:'back'}]
}});
await window.openCapture(); await new Promise(r=>setTimeout(r,50));
assert(lensRow.childElementCount===0,'basic device: no lens buttons, no error');
window.closeCapture();

/* ---------- 3. tap (micro-drag) opens the popup ---------- */
const sl=window._groundplot, map=sl.map;
const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const a=window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date(2026,6,12,9,0,0));
const b=window.addCapturedPhoto(blob,at(53.500002,-113.500002),180,new Date(2026,6,12,9,1,0));
const lone=window.addCapturedPhoto(blob,at(53.6,-113.6),90,new Date(2026,6,12,9,2,0));
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
assert(a.clusterSize===2&&b.clusterSize===2&&lone.clusterSize===1,'two same-spot photos grouped, third stays solo');

lone.marker.fire('dragstart');
const j=map.containerPointToLatLng(map.latLngToContainerPoint(lone.marker.getLatLng()).add([2,1]));
lone.marker.setLatLng(j); lone.marker.fire('dragend');
await new Promise(r=>setTimeout(r,100));
assert(document.querySelector('.leaflet-popup')!==null,'2-px jitter "drag" opens the station popup (tap on a phone)');
assert(Math.abs(window.getPos(lone).lat-53.6)<1e-9,'and the station did not move');
map.closePopup();

a.marker.fire('dragstart');
const j2=map.containerPointToLatLng(map.latLngToContainerPoint(a.marker.getLatLng()).add([1,2]));
a.marker.setLatLng(j2); a.marker.fire('dragend');
await new Promise(r=>setTimeout(r,100));
const pop=document.querySelector('.leaflet-popup');
assert(pop&&pop.textContent.includes('Same spot'),'jitter-tap on a ring opens the group card');
map.closePopup();

/* ---------- 4. number-drag out splits and STAYS out ---------- */
a._dragSolo=true;
a.marker.fire('dragstart');
const out=map.containerPointToLatLng(map.latLngToContainerPoint(a.marker.getLatLng()).add([60,0]));
a.marker.setLatLng(out); a.marker.fire('dragend');
await new Promise(r=>setTimeout(r,250));
assert(a.noGroup===true,'number-drag out sets the stay-out flag');
assert(a.clusterSize===1&&b.clusterSize===1,'group dissolved - no snap-back');

window.setPos(a,{lat:53.5,lng:-113.5});
window.refreshClustersAndMarkers(); await new Promise(r=>setTimeout(r,150));
assert(a.clusterSize===1,'split-out station never re-snaps by recompute alone');

/* park it far away first so the return drag is a real (many-pixel) drag;
   zoom in so metres are pixels (jsdom's zero-size map sits at zoom 0) */
window.setPos(a,{lat:53.55,lng:-113.55});
window.refreshClustersAndMarkers(); await new Promise(r=>setTimeout(r,150));
map.setView([53.52,-113.52],17,{animate:false});
a.marker.fire('dragstart');
/* drop it ~0.3 m from station B (well inside the 5 m grouping range) */
a.marker.setLatLng([53.500002+3e-6,-113.500002]); a.marker.fire('dragend');
await new Promise(r=>setTimeout(r,250));
assert(a.noGroup===false,'dragging it back beside a station clears the flag');
assert(a.clusterSize===2&&b.clusterSize===2,'and they regroup');

a._dragSolo=true;
a.marker.fire('dragstart');
a.marker.setLatLng(out); a.marker.fire('dragend');
await new Promise(r=>setTimeout(r,250));
assert(a.noGroup===true,'split again for undo test');
const undoBtn=[...document.querySelectorAll('#undoNote button')].find(x=>x.textContent.includes('Undo'));
undoBtn.click(); await new Promise(r=>setTimeout(r,250));
assert(a.noGroup===false&&a.clusterSize===2,'Undo move restores position AND group membership');

/* ---------- 5. noGroup survives save/load serialization ---------- */
const src=fs.readFileSync(APP+'/index.html','utf8');
assert(src.includes('noGroup:!!p.noGroup')&&src.includes('noGroup:!!d.noGroup'),'noGroup in save + load paths');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('FIELD FIX TESTS PASS');
