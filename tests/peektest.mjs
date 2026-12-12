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
const p1=window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date(2026,6,14,9,0,0)); p1.desc='north fence';
const p2=window.addCapturedPhoto(blob,at(53.5+2*M,-113.5),180,new Date(2026,6,14,9,1,0));
const lone=window.addCapturedPhoto(blob,at(53.6,-113.6),45,new Date(2026,6,14,9,2,0)); lone.desc='culvert';
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));
assert(p1.clusterSize===2&&lone.clusterSize===1,'setup: one group, one single');

/* ---- hover = small peek that leaves when you do ---- */
lone.marker.fire('mouseover'); await new Promise(r=>setTimeout(r,60));
let peek=document.querySelector('.leaflet-popup.peek-pop');
assert(!!peek,'hover opens a peek popup');
assert(peek.textContent.includes('Station 3')&&peek.textContent.includes('culvert'),'peek shows station + description');
assert(peek.textContent.includes('click to edit'),'peek hints at the click action');
assert(!peek.querySelector('.leaflet-popup-close-button'),'no close button — it closes itself');
assert(!peek.querySelector('input'),'peek has no editor (lightweight)');
lone.marker.fire('mouseout'); await new Promise(r=>setTimeout(r,60));
assert(!document.querySelector('.leaflet-popup.peek-pop'),'mouse leaves -> peek disappears');

/* group hover: compact peek, not the big card */
p1.marker.fire('mouseover'); await new Promise(r=>setTimeout(r,60));
peek=document.querySelector('.leaflet-popup.peek-pop');
assert(!!peek&&peek.textContent.includes('Same spot · stations 1, 2'),'group peek lists members compactly');
assert(!document.querySelector('.leaflet-popup .grp-pop'),'full group card NOT opened by hover');
p1.marker.fire('mouseout'); await new Promise(r=>setTimeout(r,60));
assert(!document.querySelector('.leaflet-popup.peek-pop'),'group peek also self-dismisses');

/* ---- click = pinned editing card ---- */
lone.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
const card=document.querySelector('.leaflet-popup:not(.peek-pop) .stn-pop');
assert(!!card,'click opens the pinned card');
const din=card.querySelector('input.sc-desc');
assert(!!din&&din.value==='culvert','description is editable in the card');
assert([...card.querySelectorAll('.sp-btns button')].map(b=>b.textContent).join('|')==='Photo|Move|Retake|In log','Photo + Move + Retake + In log buttons');
assert(card.querySelector('img.zoom')!==null,'photo itself is click-to-zoom');

/* editing writes through and refreshes the log on close */
din.value='culvert — repaired'; din.dispatchEvent(new window.Event('input',{bubbles:true}));
assert(lone.desc==='culvert — repaired','typing updates the photo record');
window._groundplot.map.closePopup(); await new Promise(r=>setTimeout(r,250));
const logDesc=[...document.querySelectorAll('#logBody .desc-in')].map(i=>i.value);
assert(logDesc.includes('culvert — repaired'),'log row shows the edited description after close');

/* hover while a card is pinned must not steal it */
lone.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
p1.marker.fire('mouseover'); await new Promise(r=>setTimeout(r,60));
assert(document.querySelector('.leaflet-popup:not(.peek-pop) .stn-pop')!==null,'pinned card survives hovering another marker');
window._groundplot.map.closePopup();

/* group click still opens the full member card */
p1.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
assert(document.querySelector('.leaflet-popup .grp-pop')!==null,'group click -> full member card unchanged');
window._groundplot.map.closePopup();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('PEEK + EDIT CARD TESTS PASS');
