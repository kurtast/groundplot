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

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const M=1/110540;
/* two stations ~8 m apart (separate, not grouped) looking different ways + one with no bearing */
const a=window.addCapturedPhoto(blob,at(53.5,-113.5),45,new Date());
const b=window.addCapturedPhoto(blob,at(53.5+8*M,-113.5),270,new Date());
const c=window.addCapturedPhoto(blob,at(53.6,-113.6),null,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
const map=window._groundplot.map;
assert(a.clusterSize===1&&b.clusterSize===1,'stations close but separate (8 m > 5 m grouping)');

const rays=()=>[...document.querySelectorAll('#map path[stroke="#F25C05"]')].filter(p=>['2','2.5'].includes(p.getAttribute('stroke-width'))); /* crowded pins draw 2-weight rays */
const tips=()=>[...document.querySelectorAll('#map .ray-tip')];
assert(rays().length===2,'one ray per bearing-bearing station (none for the no-bearing one)');
assert(tips().length===2,'arrowheads at the ray tips');
assert(tips()[0].querySelector('span').getAttribute('style').includes('rotate(45deg)')||tips()[1].querySelector('span').getAttribute('style').includes('rotate(45deg)'),'tip rotated to the bearing');

/* constant screen length across zooms */
map.setView([53.5,-113.5],18,{animate:false}); await new Promise(r=>setTimeout(r,150));
const lenAt=()=>{
  const ph=window._groundplot.photos[0];
  const s=map.latLngToContainerPoint([ph.lat,ph.lng]);
  /* recompute expected end from ray geometry: measure the drawn polyline instead */
  const d=map.latLngToContainerPoint;
  const pl=rays()[0];
  return null;
};
const pxLen=z=>{
  map.setView([53.5,-113.5],z,{animate:false});
  return new Promise(res=>setTimeout(()=>{
    const ph=window._groundplot.photos.find(p=>p.bearing===45);
    const s=map.latLngToContainerPoint([ph.lat,ph.lng]);
    const tip=tips().length?window._groundplot.map:null;
    /* measure via the ray end helper */
    const d=window.rayLenUnits();
    const e=window.rayEnd({lat:ph.lat,lng:ph.lng},45,d);
    const t=map.latLngToContainerPoint([e.lat,e.lng]);
    res(Math.round(s.distanceTo(t)));
  },120));
};
const l14=await pxLen(14), l19=await pxLen(19);
assert(Math.abs(l14-45)<=2&&Math.abs(l19-45)<=2,'ray stays ~45px at any zoom (z14: '+l14+'px, z19: '+l19+'px)');

/* grouped stations: rays fan out from the shared ring */
window.setPos(b,{lat:53.5+2*M,lng:-113.5});
window.refreshClustersAndMarkers(); await new Promise(r=>setTimeout(r,200));
assert(a.clusterSize===2,'now grouped');
assert(rays().length===2,'both members still get rays from the ring');

/* toggle off, persists */
document.getElementById('rayBtn').click(); await new Promise(r=>setTimeout(r,100));
assert(rays().length===0,'toggle removes the rays');
assert(window.localStorage.getItem('gp_rays')==='0','choice remembered');
assert(document.getElementById('rayBtn').textContent==='Facing rays: off','button reflects state');
document.getElementById('rayBtn').click(); await new Promise(r=>setTimeout(r,100));
assert(rays().length===2,'toggle brings them back');

/* rays print (no no-print class anywhere in the ray layer) */
assert(!document.querySelector('#map .ray-tip.no-print'),'rays are part of the printed figure');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('FACING RAY TESTS PASS');
