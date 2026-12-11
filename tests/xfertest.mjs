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
const base=`http://127.0.0.1:${server.address().port}/`;
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };

async function boot(url){
  const dom=await JSDOM.fromURL(url,{runScripts:'dangerously',resources:'usable',pretendToBeVisual:true,virtualConsole:new VirtualConsole(),
  beforeParse(w){ /* jsdom lacks createSVGRect, so Leaflet finds no vector renderer */ w.SVGSVGElement.prototype.createSVGRect=function(){return {x:0,y:0,width:0,height:0};}; }});
  dom.window.URL.createObjectURL=()=>'blob:f'; dom.window.URL.revokeObjectURL=()=>{};
  await new Promise(r=>setTimeout(r,4000));
  return dom;
}

/* derive a valid key using only the app's public validator (no generator needed) */
let d1=await boot(base);
const CH='ABCDEFGHJKMNPQRSTVWXYZ0123456789';
let key=null;
for(const c of CH){
  const raw='ABCDEFGHJKMNPQ'+c;
  const k='GP-'+raw.slice(0,5)+'-'+raw.slice(5,10)+'-'+raw.slice(10,15);
  if(d1.window.validateKey(k)){key=k;break;}
}
assert(!!key,'a checkable key exists for testing');

/* ---- device A: activate normally, transfer panel appears ---- */
assert(d1.window.document.getElementById('proXfer').hidden===true,'transfer section hidden while unlicensed');
d1.window.document.getElementById('proKey').value=key;
await d1.window.activateKey();
d1.window.document.getElementById('proBtn').click();
assert(d1.window.document.getElementById('proXfer').hidden===false,'licensed device sees the transfer section');

d1.window.document.getElementById('xferBtn').click();
await new Promise(r=>setTimeout(r,300));
const link=d1.window.document.getElementById('xferLink').textContent;
assert(link.includes('#key='+encodeURIComponent(key)),'transfer link carries the key in the hash: '+link);
assert(link.startsWith(base),'link points at this install');
/* QR lib can't load in the test sandbox — the link fallback must stand alone */
assert(d1.window.document.getElementById('xferBox').hidden===false,'link shown even when the QR library is unreachable');

let copied=null;
Object.defineProperty(d1.window.navigator,'clipboard',{configurable:true,value:{writeText:async t=>{copied=t;}}});
d1.window.document.getElementById('copyKeyBtn').click();
await new Promise(r=>setTimeout(r,50));
assert(copied===key,'Copy key puts the bare key on the clipboard');
d1.window.close();

/* ---- device B: opens the transfer link, activates itself ---- */
let d2=await boot(base+'#key='+encodeURIComponent(key));
assert(d2.window.isPro()===true,'opening the link licenses the new device automatically');
assert(d2.window.location.hash==='','key scrubbed from the address bar');
const n2=[...d2.window.document.querySelectorAll('#notices .notice')].map(x=>x.textContent).join(' ');
assert(/Pro activated/.test(n2),'activation notice shown');
d2.window.close();

/* ---- already-licensed device opening a link: no double-activation fuss ---- */
let d3=await boot(base+'#key='+encodeURIComponent(key));
assert(d3.window.isPro()===true,'(pre-check) licensed via link');
d3.window.close();

/* ---- garbage key in the hash: rejected cleanly, URL still scrubbed ---- */
let d4=await boot(base+'#key=GP-AAAAA-AAAAA-AAAAB');
await new Promise(r=>setTimeout(r,600));
assert(d4.window.location.hash==='','bad key still scrubbed from URL');
const n4=[...d4.window.document.querySelectorAll('#notices .notice')].map(x=>x.textContent).join(' ');
await new Promise(r=>setTimeout(r,2500));
const n4b=[...d4.window.document.querySelectorAll('#notices .notice')].map(x=>x.textContent).join(' ');
assert(d4.window.isPro()===false,'bad key does NOT license the device');
assert(/recognized|Couldn/.test(n4+n4b),'bad key gets a clear rejection');
d4.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('PRO TRANSFER TESTS PASS');
