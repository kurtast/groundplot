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
// ~1 m of latitude ≈ 1/110540 degrees
const M=1/110540;

/* A at 0 m, B at 9 m, C at 18 m north — the old chaining scenario */
const pA=window.addCapturedPhoto(blob,at(53.5,-113.5),0,new Date(2026,6,12,9,0,0));
const pB=window.addCapturedPhoto(blob,at(53.5+9*M,-113.5),0,new Date(2026,6,12,9,1,0));
const pC=window.addCapturedPhoto(blob,at(53.5+18*M,-113.5),0,new Date(2026,6,12,9,2,0));
window.renumberAndRender();

assert(document.getElementById('grpBtn').textContent==='Grouping: 5 m','default is a tight 5 m');
assert(pA.clusterSize===1&&pB.clusterSize===1&&pC.clusterSize===1,'9 m apart no longer snaps at the 5 m default');

/* cycle: 5 → 10 */
document.getElementById('grpBtn').click();
assert(document.getElementById('grpBtn').textContent==='Grouping: 10 m','cycles to 10 m');
assert(pA.clusterSize===2&&pB.clusterSize===2,'A+B (9 m) group at 10 m');
assert(pC.clusterSize===1,'C (18 m from A) NOT chained in — no more 20 m groups');

/* two photos 2 m apart: the GPS-scatter case grouping exists for */
const pD=window.addCapturedPhoto(blob,at(53.6,-113.6),0,new Date(2026,6,12,9,3,0));
const pE=window.addCapturedPhoto(blob,at(53.6+2*M,-113.6),0,new Date(2026,6,12,9,4,0));
window.renumberAndRender();
assert(pD.clusterSize===2&&pE.clusterSize===2,'true same-spot pair (2 m) still groups');

/* 10 → off */
document.getElementById('grpBtn').click();
assert(document.getElementById('grpBtn').textContent==='Grouping: off','cycles to off');
assert([pA,pB,pC,pD,pE].every(p=>p.clusterSize===1),'off = every photo its own pin');
assert([...document.querySelectorAll('.notice')].some(n=>n.textContent.includes('own pin')),'explains the change');

/* off → 3 */
document.getElementById('grpBtn').click();
assert(document.getElementById('grpBtn').textContent==='Grouping: 3 m','cycles to 3 m');
assert(pD.clusterSize===2,'2 m pair groups at 3 m');
assert(pA.clusterSize===1&&pB.clusterSize===1,'9 m pair does not');

/* setting persists */
assert(window.localStorage.getItem('gp_cluster')==='3','choice saved for next session');

console.log(fails?fails+' FAILURES':'GROUPING TESTS PASS');
window.close(); server.close(); process.exit(fails?1:0);
