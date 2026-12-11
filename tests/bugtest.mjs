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
window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date());
window.addCapturedPhoto(blob,at(53.6,-113.6),45,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));

/* button exists in the Project menu, always enabled */
const btn=document.getElementById('bugBtn');
assert(!!btn&&!btn.disabled,'Report a bug button present and never disabled');

/* clicking opens a prefilled mailto */
let mailed=null;
window.openMailto=u=>{mailed=u;};
btn.click(); await new Promise(r=>setTimeout(r,60));
assert(mailed&&mailed.startsWith('mailto:kpettersen70@gmail.com'),'opens the mail app to the right address');
const body=decodeURIComponent(mailed.split('&body=')[1]);
assert(body.includes('What I did:')&&body.includes('What happened:')&&body.includes('What I expected:'),'the three questions are pre-typed');
assert(/GroundPlot \d+\.\d+\.\d+ \(v\d+\)/.test(body),'diagnostics carry the release version and build number');
assert(body.includes('2 photos')&&body.includes('map mode')&&body.includes('Pro: no'),'diagnostics carry app state: '+body.split('---')[2].split('\n')[1]);
assert(body.includes('Device: ')&&body.includes('Screen: '),'device + screen recorded');
assert(!/GP-[A-Z0-9]{5}-/.test(body),'no license key ever leaks into a report');

/* copy fallback for people with no mail app */
const note=document.getElementById('bugNote');
assert(!!note,'copy fallback offered');
let copied=null;
Object.defineProperty(window.navigator,'clipboard',{configurable:true,value:{writeText:async t=>{copied=t;}}});
[...note.querySelectorAll('button')].find(b=>b.textContent==='Copy report').click();
await new Promise(r=>setTimeout(r,50));
assert(copied===body,'Copy report puts the identical report on the clipboard');

/* build id stays in lockstep with the service worker */
const sw=fs.readFileSync(APP+'/sw.js','utf8');
const swv=sw.match(/groundplot-v\d+/)[0];
const appv=fs.readFileSync(APP+'/index.html','utf8').match(/GP_BUILD='(groundplot-v\d+)'/)[1];
assert(swv===appv,'GP_BUILD matches sw.js cache version ('+appv+')');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('BUG REPORT TESTS PASS');
