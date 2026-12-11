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
const css=document.querySelector('style').textContent;

/* popup layering */
assert(css.includes('#map .leaflet-popup-pane{z-index:1200}'),'station cards above zoom / layers / north arrow (controls are z1000)');

/* no sideways scroll on phones */
assert(css.includes('#logFilterBar{display:flex;flex-wrap:wrap'),'log filter bar wraps instead of widening the page');
assert(css.includes('@media screen and (max-width:760px){ html,body{overflow-x:hidden} }'),'phone viewport locked against horizontal pan');

/* install button: offered even without beforeinstallprompt */
const ib=document.getElementById('installBtn');
assert(ib.style.display==='inline-block','install button visible in a plain browser tab (no prompt event needed)');
/* the native flow: prompt event arrives AFTER the user clicks — must still auto-install */
let prompted=0;
const bip=new window.Event('beforeinstallprompt');
bip.prompt=()=>{prompted++;};
bip.userChoice=Promise.resolve({outcome:'accepted'});
ib.click();                       /* no prompt captured yet */
setTimeout(()=>window.dispatchEvent(bip),200); /* Chrome catches up */
await new Promise(r=>setTimeout(r,900));
assert(prompted===1,'late-arriving prompt still installs automatically on the same click');
assert(document.querySelectorAll('#notices .notice').length===0||![...document.querySelectorAll('#notices .notice')].some(n=>/Add to Home screen/i.test(n.textContent)),'no manual instructions when the native prompt worked');
assert(ib.style.display==='none','button hidden after successful install prompt');

/* fallback: no prompt ever arrives -> manual route after the grace period */
ib.style.display='inline-block';
ib.click();
await new Promise(r=>setTimeout(r,3600));
const notices=[...document.querySelectorAll('#notices .notice')].map(n=>n.textContent).join(' ');
assert(/Add to Home screen|Install app/i.test(notices),'clicking without a native prompt explains the manual route');

/* appinstalled hides it */
window.dispatchEvent(new window.Event('appinstalled'));
await new Promise(r=>setTimeout(r,60));
assert(ib.style.display==='none','button disappears once installed');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('MOBILE FIX TESTS PASS');
