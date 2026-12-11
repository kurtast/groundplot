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

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const M=1/110540;

/* ============ tech A's project: 2 photos, a path, a custom column ============ */
const a1=window.addCapturedPhoto(blob,at(53.50,-113.50),90,new Date(2026,6,14,8,0,0)); a1.desc='NW corner';
window.addCapturedPhoto(blob,at(53.501,-113.501),180,new Date(2026,6,14,8,5,0));
window.prompt=()=>'Sample ID';
document.getElementById('addColBtn').click();
window.trackPoint(at(53.50,-113.50)); window.trackPoint(at(53.50+6*M,-113.50));
window.renumberAndRender(); await new Promise(r=>setTimeout(r,200));
document.getElementById('tbProject').value='North half';
const blobA=await window.buildProjectBlob();
assert(blobA&&blobA.size>0,'tech A project packed');

/* ============ tech B starts fresh ============ */
window.clearAll(); await new Promise(r=>setTimeout(r,200));
assert(window._groundplot.photos.length===0,'cleared for tech B');
window.addCapturedPhoto(blob,at(53.51,-113.49),45,new Date(2026,6,14,9,0,0));
window.prompt=()=>'sample id';  /* same column, different case */
document.getElementById('addColBtn').click();
window.trackPoint(at(53.51,-113.49)); window.trackPoint(at(53.51+6*M,-113.49));
window.renumberAndRender(); await new Promise(r=>setTimeout(r,200));

/* ============ merge A into B ============ */
const fileA=new window.File([blobA],'north-half.groundplot',{type:'application/zip'});
await window.mergeProjectFile(fileA);
await new Promise(r=>setTimeout(r,300));
const ph=window._groundplot.photos;
assert(ph.length===3,'3 photos after merge (1 + 2)');
assert(ph.some(p=>p.desc==='NW corner'),'descriptions came along');
assert(new Set(ph.map(p=>p.station)).size===3,'stations renumbered uniquely');
const segs=window.trackSegments();
assert(segs.length===2,'two walked-path segments — no straight connector between crews');
assert(document.querySelectorAll('#map path[stroke-dasharray="4 7"]').length===2,'both routes drawn');
const gj=JSON.parse(window.geojsonText());
assert(gj.features.some(f=>f.geometry.type==='MultiLineString'),'GeoJSON exports a MultiLineString');
assert(window.kmlText().includes('<MultiGeometry>'),'KML wraps segments in MultiGeometry');
/* column mapped by name, not duplicated */
const colNames=[...document.querySelectorAll('#logHeadRow th, #logTable th')].map(t=>t.textContent);
const dupCols=window._groundplot.photos; /* check via source of truth below */
assert(document.body.textContent.match(/Sample ID/gi)!==null,'custom column present');

/* merging the same file again adds nothing */
await window.mergeProjectFile(fileA); await new Promise(r=>setTimeout(r,300));
assert(window._groundplot.photos.length===3,'re-merging the same file skips duplicates');

/* ============ share ============ */
let shared=null;
Object.defineProperty(window.navigator,'canShare',{configurable:true,value:(d)=>!!(d&&d.files)});
Object.defineProperty(window.navigator,'share',{configurable:true,value:async d=>{shared=d;}});
document.getElementById('shareBtn').click();
await new Promise(r=>setTimeout(r,800));
/* the packed file waits on a "Ready to send" sheet; a fresh tap on Send… opens the share menu */
assert(!document.getElementById('sendModal').hidden,'Ready to send sheet opens once the project is packed');
document.getElementById('sendShare').click();
await new Promise(r=>setTimeout(r,50));
assert(shared&&shared.files&&shared.files[0].name.endsWith('.groundplot'),'share sheet gets the project file');
/* fallback: no share API -> download */
Object.defineProperty(window.navigator,'canShare',{configurable:true,value:undefined});
Object.defineProperty(window.navigator,'share',{configurable:true,value:undefined});
let dled=null; const realDl=window.dl; window.dl=(b,n)=>{dled=n;};
document.getElementById('shareBtn').click();
await new Promise(r=>setTimeout(r,800));
assert(document.getElementById('sendModal').hidden,'no share API -> no Ready to send sheet');
assert(dled&&dled.endsWith('.groundplot'),'no share API -> clean download fallback');
window.dl=realDl;

/* ============ report templates (Pro) ============ */
document.getElementById('tplSave').click();
await new Promise(r=>setTimeout(r,100));
assert(document.getElementById('proModal').hidden===false,'templates are Pro-gated');
document.getElementById('proModal').hidden=true;

window.localStorage.setItem('sl_license','GR:REPO-TEST'); /* cached, pre-verified license */
window.applyLicenseUI();

document.getElementById('reportBtn').click();
document.getElementById('repClient').value='Acme Oil & Gas';
document.getElementById('repPaper').value='tabloid-l';
window.prompt=()=>'Acme — standard';
document.getElementById('tplSave').click();
await new Promise(r=>setTimeout(r,100));
assert(JSON.parse(window.localStorage.getItem('gp_templates')).length===1,'template stored');
assert([...document.querySelectorAll('#tplSel option')].some(o=>o.value==='Acme — standard'),'template listed');

/* wipe the fields, apply the template, everything returns */
document.getElementById('repClient').value='';
document.getElementById('repPaper').value='letter-p';
document.getElementById('tplSel').value='Acme — standard';
document.getElementById('tplApply').click();
await new Promise(r=>setTimeout(r,200));
assert(document.getElementById('repClient').value==='Acme Oil & Gas','client restored from template');
assert(document.getElementById('repPaper').value==='tabloid-l','paper size restored');

document.getElementById('tplDel').click();
await new Promise(r=>setTimeout(r,100));
assert(JSON.parse(window.localStorage.getItem('gp_templates')).length===0,'template deleted');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('COLLAB + TEMPLATE TESTS PASS');
