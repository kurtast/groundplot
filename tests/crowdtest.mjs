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
/* stations 3-4-5 style: singles ~12 m apart in a line (separate, past the 5 m grouping) + a far one */
const a=window.addCapturedPhoto(blob,at(53.5,-113.5),270,new Date());
const b=window.addCapturedPhoto(blob,at(53.5+12*M,-113.5),225,new Date());
const c=window.addCapturedPhoto(blob,at(53.5+24*M,-113.5),200,new Date());
const far=window.addCapturedPhoto(blob,at(53.6,-113.6),90,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
const map=window._groundplot.map;
assert([a,b,c].every(p=>p.clusterSize===1),'12 m spacing: separate pins, not a ring');

const iconSize=p=>p.marker.options.icon.options.iconSize[0];

/* zoomed to fit a whole lot (~z17): 12 m ≈ 26px — crowded → pins shrink */
map.setView([53.5+12*M,-113.5],17,{animate:false});
window.updateCrowding(); await new Promise(r=>setTimeout(r,100));
assert(iconSize(a)===42&&iconSize(b)===42&&iconSize(c)===42,'crowded pins shrink (to 42px) so rays show through');
assert(iconSize(far)===64,'lone station keeps full size');
const el=b.marker.getElement();
assert(el&&el.querySelector('svg').getAttribute('width')==='42','shrunken SVG actually rendered');
assert(el.querySelector('text').getAttribute('font-size')==='17','number bumped up inside the small pin (stays legible)');

/* rays are untouched by the shrink — still constant length */
const rays=[...document.querySelectorAll('#map path[stroke="#F25C05"]')].filter(p=>['2','2.5'].includes(p.getAttribute('stroke-width')));
assert(rays.length===4,'facing rays still drawn for all four');

/* zoom in: 12 m ≈ 105px at z20 — room again → pins grow back */
map.setView([53.5+12*M,-113.5],20,{animate:false});
window.updateCrowding(); await new Promise(r=>setTimeout(r,100));
assert(iconSize(a)===64&&iconSize(b)===64&&iconSize(c)===64,'zooming in restores full-size pins');

/* zoom back out: shrink again (it tracks the view both ways) */
map.setView([53.5+12*M,-113.5],17,{animate:false});
window.updateCrowding(); await new Promise(r=>setTimeout(r,100));
assert(iconSize(b)===42,'zooming out shrinks them again');

/* grouped rings are not part of the shrink game */
window.setPos(b,{lat:53.5+2*M,lng:-113.5});
window.refreshClustersAndMarkers(); await new Promise(r=>setTimeout(r,200));
assert(a.clusterSize===2,'a+b grouped now');
map.setView([53.5+12*M,-113.5],17,{animate:false});
window.updateCrowding(); await new Promise(r=>setTimeout(r,100));
assert(iconSize(a)<96&&iconSize(a)===iconSize(b),'crowded ring shrinks too (both members agree: '+iconSize(a)+'px)');
map.setView([53.5+12*M,-113.5],20,{animate:false});
window.updateCrowding(); await new Promise(r=>setTimeout(r,100));
assert(iconSize(a)===96,'ring back to full 96px with room around it');

/* five photos from one spot, all facing ~north: the numbers must not stack */
const spot=[0,1,2,3,4].map(k=>window.addCapturedPhoto(blob,at(53.55+k*0.3*M,-113.55),350+k*4,new Date()));
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
assert(spot.every(p=>p.clusterSize===5),'five-photo same-spot ring');
const lbl=()=>spot.map(p=>{const t=p.marker.getElement().querySelector('.stn-txt');
  const sz=iconSize(p); return {x:+t.getAttribute('x')-sz/2,y:+t.getAttribute('y')-sz/2,f:+t.getAttribute('font-size')};});
const minGap=L=>{let m=1e9;for(let i=0;i<L.length;i++)for(let j=i+1;j<L.length;j++)m=Math.min(m,Math.hypot(L[i].x-L[j].x,L[i].y-L[j].y));return m;};
for(const z of [20,18,16]){
  map.setView([53.55,-113.55],z,{animate:false}); window.updateCrowding(); await new Promise(r=>setTimeout(r,50));
  const L=lbl();
  assert(minGap(L)>=L[0].f*1.1,'z'+z+': ring numbers spread apart (closest '+minGap(L).toFixed(1)+'px, font '+L[0].f+'px)');
}
/* wedges still point the true way, only the numbers moved */
const w=spot[2].marker.getElement().querySelector('.dirgrp').getAttribute('transform');
assert(/rotate\(358\)/.test(w),'wedge keeps the real bearing ('+w+')');
/* a bearing edit re-spreads the ring-mates without a full rebuild */
spot[0].bearing=180; window.refreshMarkerGraphic(spot[0]); await new Promise(r=>setTimeout(r,50));
const L2=lbl(); assert(L2[0].y>0,'edited member\'s number follows its new facing (south)');
assert(minGap(L2)>=L2[0].f*1.1,'still no overlaps after the edit');

/* two stations ~6 m apart (past the 5 m grouping): at z17 they'd sit on the same pixels */
const n1=window.addCapturedPhoto(blob,at(53.58,-113.58),200,new Date());
const n2=window.addCapturedPhoto(blob,at(53.58,-113.58+6/(111320*Math.cos(53.58*Math.PI/180))),20,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
assert(n1.clusterSize===1&&n2.clusterSize===1,'6 m apart: two separate pins');
const shownAt=p=>{const q=map.latLngToContainerPoint(p.marker.getLatLng()),a=p.marker.options.icon.options.iconAnchor,sz=iconSize(p);return {x:q.x+sz/2-a[0],y:q.y+sz/2-a[1]};};
map.setView([53.58,-113.58],17,{animate:false}); window.updateCrowding(); await new Promise(r=>setTimeout(r,50));
const g17=Math.hypot(shownAt(n1).x-shownAt(n2).x,shownAt(n1).y-shownAt(n2).y);
assert(g17>=26,'zoomed out: overlapping pins nudged apart on screen ('+g17.toFixed(1)+'px)');
assert(window.getPos(n1).lng===-113.58,'nudge never changes the saved position');
assert(document.querySelectorAll('#map path.leaflet-interactive, #map path').length>0&&
  [...document.querySelectorAll('#map path')].some(p=>p.getAttribute('stroke')==='#26323B'&&p.getAttribute('stroke-width')==='1.3'),'leader line back to the true spot');
map.setView([53.58,-113.58],21,{animate:false}); window.updateCrowding(); await new Promise(r=>setTimeout(r,50));
assert(!n1._off&&!n2._off,'zoomed in: room again, nudge melts away');
assert(![...document.querySelectorAll('#map path')].some(p=>p.getAttribute('stroke-width')==='1.3'),'no leader lines when nothing is nudged');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('CROWDING TESTS PASS');
