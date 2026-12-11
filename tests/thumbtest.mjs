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
const srcTxt=fs.readFileSync(APP+'/index.html','utf8');

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const p1=window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date());
window.addCapturedPhoto(blob,at(53.6,-113.6),45,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));

/* rows never decode the full-res original just to draw a 64px thumb */
const rows=[...document.querySelectorAll('#logBody img.thumb')];
assert(rows.length===2,'two rows rendered');
assert(rows.every(i=>i.src.startsWith('data:image/svg')),'rows show a light placeholder while the thumb is queued (NOT the 12MP original)');
assert(rows.every(i=>i.getAttribute('decoding')==='async'&&i.getAttribute('loading')==='lazy'),'lazy + async decode set');

/* when a thumb lands, the row swaps to it */
p1.thumbURL='blob:thumb-1';
window.updateRowThumb(p1);
const r1=document.querySelector('tr[data-pid="'+p1.id+'"] img.thumb');
assert(r1.src==='blob:thumb-1','row swaps in the generated thumb');

/* if generation fails outright, the row falls back to the original (old behavior) —
   simulate the post-failure callback directly (jsdom blob images hang, they don't error) */
const p3=window.addCapturedPhoto(blob,at(53.7,-113.7),10,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
window.updateRowThumb(p3); /* what pumpThumbs calls after a failed generation */
const r3=document.querySelector('tr[data-pid="'+p3.id+'"] img.thumb');
assert(r3&&r3.src===p3.url,'failed thumb generation falls back to the full image, never a dead placeholder');

/* pipeline mechanics */
assert(srcTxt.includes("createImageBitmap(p.file,{resizeWidth:320,resizeQuality:'low'})"),'fast path: createImageBitmap resize (off main thread)');
assert(srcTxt.includes('thumbActive<3'),'three thumbs generate in parallel');
assert(srcTxt.includes('p._thumbQueued'),'no photo queued twice');

/* popups still show SOMETHING immediately (thumb if ready, original otherwise) */
p1.marker.fire('mouseover'); await new Promise(r=>setTimeout(r,80));
const peek=document.querySelector('.leaflet-popup.peek-pop img');
assert(peek&&peek.src==='blob:thumb-1','peek uses the ready thumb');
window._groundplot.map.closePopup();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('THUMBNAIL SPEED TESTS PASS');
