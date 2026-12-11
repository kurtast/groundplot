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
let printed=0; window.print=()=>{printed++;};
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };
const css=document.querySelector('style').textContent;

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const p1=window.addCapturedPhoto(blob,at(53.50,-113.50),90,new Date(2026,6,14,9,0,0)); p1.desc='pit wall';
window.addCapturedPhoto(blob,at(53.51,-113.49),180,new Date(2026,6,14,9,5,0));
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));
const map=window._groundplot.map;

/* ---- 1. print button re-centres on the stations ---- */
map.setView([40,-100],4,{animate:false}); /* wander off somewhere else */
const order=[]; const _inv=map.invalidateSize.bind(map), _fit=map.fitBounds.bind(map);
map.invalidateSize=(...a)=>{order.push('size:'+document.getElementById('map').style.height);return _inv(...a);};
map.fitBounds=(...a)=>{order.push('fit');return _fit(...a);};
document.getElementById('printBtn').click();
await new Promise(r=>setTimeout(r,5600)); /* focus wait + prepare + image-decode wait */
assert(printed===1,'print dialog invoked');
/* bug: the fit used the on-screen map box, so the printed (bigger) map came out zoomed out */
const mapEl=document.getElementById('map');
assert(mapEl.style.height==='150mm','map sized to the printed figure height while printing (got '+mapEl.style.height+')');
assert(mapEl.style.width.includes('215.9mm')||/701\.\d+px/.test(mapEl.style.width), /* (215.9-24)mm - 24px */'map sized to the printed page width while printing (got '+mapEl.style.width+')');
assert(order.indexOf('size:150mm')>-1&&order.indexOf('size:150mm')<order.indexOf('fit'),
  'map resized to print size BEFORE framing the stations ('+order.join(' → ')+')');
map.invalidateSize=_inv; map.fitBounds=_fit;
const c=map.getCenter();
assert(Math.abs(c.lat-53.505)<0.02&&Math.abs(c.lng+113.495)<0.02,
  'view centred on the stations for the figure (got '+c.lat.toFixed(3)+','+c.lng.toFixed(3)+')');
assert(map.getZoom()>=12,'zoomed to the cluster, not the continent (z'+map.getZoom()+')');

/* afterprint restores where the user was */
window.dispatchEvent(new window.Event('afterprint'));
await new Promise(r=>setTimeout(r,100));
const c2=map.getCenter();
assert(Math.abs(c2.lat-40)<0.5&&Math.abs(c2.lng+100)<0.5,'view restored after printing');
assert(mapEl.style.height===''&&mapEl.style.width===''&&!mapEl.classList.contains('print-framed'),'screen map size restored after printing');

/* ---- 2. Pro preview for free users ---- */
const pv=document.getElementById('proPrevBtn');
assert(!pv.hidden&&!pv.disabled,'free user sees an enabled "Preview Pro PDF" button');
assert(css.includes('body.pro-preview #prevStamp')&&css.includes('PRO PREVIEW')===false,'stamp shown only in preview prints');
assert(document.getElementById('prevStamp').textContent.includes('PRO PREVIEW'),'stamp names itself');
assert(document.getElementById('prevStamp').textContent.includes('groundplot.ca'),'stamp points at the store');

pv.click();
await new Promise(r=>setTimeout(r,5600));
assert(printed===2,'preview invokes the print dialog');
assert(document.body.classList.contains('pro-preview'),'preview class on body while printing');
assert(document.getElementById('coverPage')!==null,'cover page built for the preview (no license, no cover setting)');
assert(document.getElementById('sheetPages')!==null,'photo sheets built for the preview (sheets off, no license)');
assert(document.querySelectorAll('#sheetPages .photo-sheet').length===2,'one sheet per photo');

window.dispatchEvent(new window.Event('afterprint'));
await new Promise(r=>setTimeout(r,100));
assert(!document.body.classList.contains('pro-preview'),'preview flag cleared after printing');
assert(document.getElementById('coverPage')===null&&document.getElementById('sheetPages')===null,'preview pages removed');

/* a normal free print right after must NOT include Pro pages */
document.getElementById('printBtn').click();
await new Promise(r=>setTimeout(r,5600));
assert(document.getElementById('coverPage')===null&&document.getElementById('sheetPages')===null,'regular free print stays free (no leftover preview)');
window.dispatchEvent(new window.Event('afterprint'));
await new Promise(r=>setTimeout(r,100));

/* ---- 3. licensed users don't see the preview button ---- */
window.localStorage.setItem('sl_license','GR:REPO-TEST'); /* cached, pre-verified license */
window.applyLicenseUI();
assert(document.getElementById('proPrevBtn').hidden===true,'Pro users: preview button gone');


/* first-print race: the dialog must not open before plate images decode (3s cap) */
const srcTxt2=fs.readFileSync(APP+'/index.html','utf8');
assert(srcTxt2.includes('await waitForPrintImages();\n    window.print();'),'print waits for images before opening the dialog');
assert(srcTxt2.includes("setTimeout(r,3000)) /* never hold printing hostage */"),'with a 3s cap so printing can never hang');
server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('PRINT POLISH TESTS PASS');
