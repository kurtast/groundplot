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

/* ---- free user opens the branding window (no Pro gate) ---- */
document.getElementById('logoBtn').click();
assert(document.getElementById('brandModal').hidden===false,'branding window opens for FREE users (no Pro wall)');
assert(document.getElementById('proModal').hidden===true,'no Pro nag on open');
assert(document.getElementById('bpWm').hidden===false,'preview shows the watermark chip to free users');
assert(document.getElementById('brandBuy').hidden===false,'"Get Pro" escape hatch visible');
assert(!document.getElementById('logoBtn').classList.contains('locked'),'menu button no longer padlocked');

/* type a company: live preview, save lands on the real title block */
const nameIn=document.getElementById('brandName');
nameIn.value='Pettersen Environmental';
nameIn.dispatchEvent(new window.Event('input'));
assert(document.getElementById('bpName').textContent==='Pettersen Environmental','preview updates as you type');
window.localStorage.setItem('sl_logo','data:image/png;base64,iVBORw0KGgo='); /* stand-in logo */
window.brandPreview();
assert(document.getElementById('bpLogo').hidden===false,'logo appears in the preview');
document.getElementById('brandSave').click();
await new Promise(r=>setTimeout(r,60));
assert(document.getElementById('brandModal').hidden===true,'save closes the window');
const brand=document.querySelector('.tb-brand');
assert(brand.textContent.includes('Pettersen Environmental'),'FREE title block shows their company');
assert(brand.querySelector('img')!==null,'and their logo');

/* the sell: watermark stays for free users and names the fix */
const wm=document.getElementById('wmark');
assert(wm.style.display!=='none','watermark still prints for free users');
assert(wm.textContent.includes('Pro removes this watermark'),'watermark now points at Pro: "'+wm.textContent+'"');

/* remove logo path */
document.getElementById('logoBtn').click();
document.getElementById('brandClearLogo').click();
assert(document.getElementById('bpLogo').hidden===true,'Remove logo clears the preview');
document.getElementById('brandClose').click();

/* ---- Pro: same branding, watermark gone, no upsell chrome ---- */
window.localStorage.setItem('sl_license','GR:REPO-TEST');
window.applyLicenseUI();
assert(wm.style.display==='none','Pro: watermark gone');
document.getElementById('logoBtn').click();
assert(document.getElementById('bpWm').hidden===true,'Pro preview shows no watermark chip');
assert(document.getElementById('brandBuy').hidden===true,'no Get Pro button for licensed users');
document.getElementById('brandClose').click();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('BRANDING WINDOW TESTS PASS');
