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
window.confirm=()=>true;
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };
const css=document.querySelector('style').textContent;

/* ---- Chris's bug: markup-only project must save ---- */
window._groundplot.figAnn.push({type:'circle',mode:'map',lat:54.1,lng:-116.9,r:60,color:'#F25C05'});
window._groundplot.figAnn.push({type:'text',mode:'map',lat:54.101,lng:-116.9,text:'proposed staging area',color:'#F25C05'});
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));

assert(document.getElementById('printBtn').disabled===false,'print enabled with markup only (no photos)');
assert(document.getElementById('clearBtn').disabled===false,'clear enabled with markup only');

let saved=null; window.dl=(b,n)=>{saved=n;};
await window.saveProject(); await new Promise(r=>setTimeout(r,600));
assert(saved&&saved.endsWith('.groundplot'),'markup-only project saves to a file (Chris could not)');

/* the saved file round-trips */
const blob=await window.buildProjectBlob();
await window.openProjectFile(new window.File([blob],'markup.groundplot',{type:'application/zip'}));
await new Promise(r=>setTimeout(r,400));
assert(window._groundplot.figAnn.length===2,'markup-only project reopens with its shapes');

/* empty app: buttons stay off, save politely refuses */
window.clearAll(); await new Promise(r=>setTimeout(r,200));
assert(window._groundplot.figAnn.length===0,'clear works on markup-only project');
assert(document.getElementById('printBtn').disabled===true,'print disabled again when truly empty');
saved=null;
await window.saveProject();
const notices=[...document.querySelectorAll('#notices .notice')].map(n=>n.textContent).join(' ');
assert(saved===null&&notices.includes('add photos or draw on the map'),'empty save refused with a clearer message');

/* ---- text labels grow down, not across ---- */
assert(css.includes('white-space:pre-line;width:max-content;max-width:230px'),'diagram labels wrap at ~230px by default (and honour manual line breaks)');
assert(!css.includes('font-size:16px;white-space:nowrap'),'old nowrap rule gone');

/* ---- taller map option ---- */
const mh=document.getElementById('mapHBtn');
assert(!!mh,'Map height button in the Map menu');
mh.click(); await new Promise(r=>setTimeout(r,150));
assert(document.body.classList.contains('map-tall')&&mh.textContent==='Map height: tall','one tap makes the map tall');
assert(window.localStorage.getItem('gp_maph')==='tall','choice remembered');
assert(css.includes('body.map-tall #map{height:78vh}'),'tall = 78vh on screen only (print sizes untouched)');
mh.click();
assert(!document.body.classList.contains('map-tall'),'toggles back');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('TESTER FEEDBACK FIXES PASS');
