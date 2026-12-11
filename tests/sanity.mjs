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
window.setImmediate=(fn,...a)=>setTimeout(fn,0,...a);
window.URL.createObjectURL=()=>'blob:f'; window.URL.revokeObjectURL=()=>{}; window.confirm=()=>true;
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };
const sl=window._groundplot;
const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const p1=window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date(2026,6,11,9,0,0));
p1.desc='culvert';
assert(document.querySelectorAll('#logBody tr').length===1,'log builds');
assert(document.getElementById('repCount').textContent==='1/1 in report','report counter present');
p1.marker.fire('mouseover');
await new Promise(r=>setTimeout(r,60));
assert(!!document.querySelector('.leaflet-popup .stn-pop'),'hover popup works');
sl.map.closePopup();
document.getElementById('figOpenBtn').click();
document.querySelector('.fig-tool[data-tool="line"]').click();
const mapEl=document.getElementById('map');
const pev=(t,x,y)=>mapEl.dispatchEvent(new window.MouseEvent(t,{clientX:x,clientY:y,bubbles:true,cancelable:true}));
pev('pointerdown',60,60); pev('pointermove',160,90); pev('pointerup',160,90);
assert(sl.figAnn.length===1,'diagram drawing works');
document.getElementById('figDone').click();
const zip=new window.JSZip();
zip.file('project.json',JSON.stringify(window.projectJSON()));
sl.photos.forEach((p,i)=>zip.file('photos/'+i+'_'+p.name,p.file));
const pb=await zip.generateAsync({type:'blob'});
await window.openProjectFile(new window.File([pb],'t.groundplot'));
await new Promise(r=>setTimeout(r,200));
assert(sl.photos.length===1&&sl.figAnn.length===1,'project round-trip');
window.localStorage.setItem('sl_license','GR:REPO-TEST'); /* cached, pre-verified license */
window.applyLicenseUI();
assert(window.isPro(),'licensing intact');
console.log(fails?fails+' FAILURES':'SANITY PASS');
window.close(); server.close(); process.exit(fails?1:0);
