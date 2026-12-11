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
const sl=window._groundplot;
const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const M=1/110540;

// tight group of 3 (within the 5 m default) + a loner
const p1=window.addCapturedPhoto(blob,at(53.5,-113.5),0,new Date(2026,6,12,9,0,0)); p1.desc='north view';
const p2=window.addCapturedPhoto(blob,at(53.5+2*M,-113.5),120,new Date(2026,6,12,9,1,0)); p2.desc='east fence';
const p3=window.addCapturedPhoto(blob,at(53.5+1*M,-113.5),240,new Date(2026,6,12,9,2,0));
const p4=window.addCapturedPhoto(blob,at(53.6,-113.6),90,new Date(2026,6,12,9,3,0)); p4.desc='loner';
window.renumberAndRender();
assert(p1.clusterSize===3,'group of 3 formed');

/* group click → member card */
p1.marker.fire('click');
await new Promise(r=>setTimeout(r,60));
const card=document.querySelector('.leaflet-popup .grp-pop');
assert(!!card,'group opens the member card (not a single popup)');
assert(card.querySelector('.gp-h').textContent.includes('stations 1, 2, 3'),'header lists all stations');
assert(card.querySelectorAll('.gp-row').length===3,'one row per photo');
assert(card.querySelectorAll('.gp-row img').length===3,'thumbnails shown');
assert(card.textContent.includes('north view')&&card.textContent.includes('east fence'),'descriptions shown');
assert(card.querySelector('.gp-hint').textContent.includes('Move group')&&card.querySelector('.gp-hint').textContent.includes('Split'),'card explains Move group + Split (pins are click-to-move now)');

/* Photo button → full lightbox viewer */
card.querySelectorAll('.gp-row')[1].querySelector('button').click();
assert(document.getElementById('lbOverlay').hidden===false,'Photo opens the big viewer');
assert(document.getElementById('lbStn').textContent==='2','…for the right station');
document.getElementById('lbDone').click();

/* Split button → member pops out, ready to drag, undoable */
p1.marker.fire('click');
await new Promise(r=>setTimeout(r,60));
const card2=document.querySelector('.leaflet-popup .grp-pop');
const before={lat:p2.lat,lng:p2.lng};
card2.querySelectorAll('.gp-row')[1].querySelector('.gp-split').click();
await new Promise(r=>setTimeout(r,80));
assert(p2.clusterSize===1,'split member is its own pin');
assert(p1.clusterSize===2,'remaining two stay grouped');
const moved=window.toUTM?Math.abs(p2.lng-before.lng)*111320*Math.cos(53.5*Math.PI/180):0;
assert(moved>5&&moved<15,'offset just past grouping range (~'+moved.toFixed(1)+' m)');
assert(!document.querySelector('.leaflet-popup .grp-pop'),'card closes after split');
const un=document.getElementById('undoNote');
assert(!!un&&un.textContent.includes('split out'),'undo banner offered');
un.querySelector('button').click();
await new Promise(r=>setTimeout(r,80));
assert(p2.clusterSize===3||p1.clusterSize===3,'undo rejoins the group');

/* singles keep the classic photo popup */
p4.marker.fire('click');
await new Promise(r=>setTimeout(r,60));
assert(!!document.querySelector('.leaflet-popup .stn-pop'),'single station popup unchanged');
const sd=document.querySelector('.leaflet-popup .stn-pop input.sc-desc');
assert(sd&&sd.value==='loner','right content (desc now lives in the editable field)');

console.log(fails?fails+' FAILURES':'GROUP CARD TESTS PASS');
window.close(); server.close(); process.exit(fails?1:0);
