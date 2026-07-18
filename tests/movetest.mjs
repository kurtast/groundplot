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
const dom=await JSDOM.fromURL(`http://127.0.0.1:${server.address().port}/`,{runScripts:'dangerously',resources:'usable',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});
const {window}=dom; const {document}=window;
window.URL.createObjectURL=()=>'blob:f'; window.URL.revokeObjectURL=()=>{};
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const M=1/110540;
const a=window.addCapturedPhoto(blob,at(53.5,-113.5),45,new Date());
const b=window.addCapturedPhoto(blob,at(53.5+2*M,-113.5),220,new Date());
const lone=window.addCapturedPhoto(blob,at(53.6,-113.6),135,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
const map=window._sightline.map;
assert(a.clusterSize===2&&lone.clusterSize===1,'setup: one ring, one single');

/* ---- pins locked by default ---- */
assert(lone.marker.dragging&&lone.marker.dragging.enabled()===false,'single pin locked against accidental drags');
assert(a.marker.dragging.enabled()===false,'ring locked too');

/* ---- Move button arms exactly one drag ---- */
lone.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
const mv=[...document.querySelectorAll('.leaflet-popup .sp-btns button')].find(x=>x.textContent==='Move');
assert(!!mv,'station card has Photo | Move | Retake');
mv.click(); await new Promise(r=>setTimeout(r,60));
assert(lone.marker.dragging.enabled()===true,'Move unlocks the pin');
assert(document.querySelector('.leaflet-popup')===null,'card closes so the drag is unobstructed');
/* do the drag (zoom in first: jsdom's zero-size map sits at z0 where any drag looks like a tap) */
map.setView([53.6,-113.6],15,{animate:false});
lone.marker.fire('dragstart');
lone.marker.setLatLng([53.605,-113.605]); lone.marker.fire('dragend');
await new Promise(r=>setTimeout(r,250));
assert(Math.abs(window.getPos(lone).lat-53.605)<1e-9,'armed drag moves the station');
assert(lone.marker.dragging.enabled()===false,'pin relocks after the one drag');

/* ---- group: Move group arms the ring, whole group moves ---- */
a.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
const mg=document.querySelector('.leaflet-popup .gp-move');
assert(!!mg&&mg.textContent==='Move group','group card has a Move group button');
const beforeA=window.getPos(a).lat, beforeB=window.getPos(b).lat;
mg.click(); await new Promise(r=>setTimeout(r,60));
assert(a.marker.dragging.enabled()===true,'ring unlocked');
map.setView([53.5,-113.5],15,{animate:false});
a.marker.fire('dragstart');
const anchor=a.marker.getLatLng();
a.marker.setLatLng([anchor.lat+0.001,anchor.lng]); a.marker.fire('dragend');
await new Promise(r=>setTimeout(r,250));
assert(Math.abs(window.getPos(a).lat-(beforeA+0.001))<1e-7&&Math.abs(window.getPos(b).lat-(beforeB+0.001))<1e-7,'whole group moved together');
assert(a.marker.dragging.enabled()===false&&b.marker.dragging.enabled()===false,'ring relocked after');

/* ---- direction at a glance ---- */
lone.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
const dd=document.querySelector('.leaflet-popup .d-dir');
assert(!!dd&&dd.textContent.includes('135° SE'),'station card: facing line with cardinal');
assert(dd.querySelector('.dir-g svg').getAttribute('style').includes('rotate(135deg)'),'arrow glyph rotated to the bearing');
map.closePopup();

/* peek popup gets it too */
lone.marker.fire('mouseover'); await new Promise(r=>setTimeout(r,60));
assert(document.querySelector('.peek-pop .d-dir')!==null,'peek shows the direction line');
lone.marker.fire('mouseout');

/* group card rows */
a.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
const dirs=[...document.querySelectorAll('.leaflet-popup .gp-dir')];
assert(dirs.length===2,'every member row has a direction glyph');
assert(dirs.some(x=>x.querySelector('svg').getAttribute('style').includes('rotate(45deg)'))
     &&dirs.some(x=>x.querySelector('svg').getAttribute('style').includes('rotate(220deg)')),'each rotated to its own bearing');
assert(dirs.some(x=>x.textContent.includes('NE'))&&dirs.some(x=>x.textContent.includes('SW')),'cardinal (with degrees) beside the arrows');
map.closePopup();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('MOVE LOCK + DIRECTION GLYPH TESTS PASS');
