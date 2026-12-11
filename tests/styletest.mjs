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
window.confirm=()=>true; window.prompt=()=>'Acme classic';
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };
const css=document.querySelector('style').textContent;

/* ---- THE BUG: the three modals actually appear now ---- */
assert(css.includes('#proModal,#repModal,#projModal,#offModal,#jobModal,#moveModal{position:fixed'),'Report setup / Projects / Offline maps / Job details modals get real overlay CSS (they used to render at page bottom)');

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));

window.localStorage.setItem('sl_license','GR:REPO-TEST');
window.applyLicenseUI();
document.getElementById('reportBtn').click();
assert(document.getElementById('repModal').hidden===false,'Report setup opens');
assert(document.querySelectorAll('#accRow .acc-sw').length===5,'five accent swatches');
assert(document.querySelector('#accRow .acc-sw.on').dataset.acc==='#F25C05','orange highlighted by default');

/* pick navy + serif, save */
[...document.querySelectorAll('#accRow .acc-sw')].find(b=>b.dataset.acc==='#1F3A5F').click();
document.getElementById('repFont').value='serif';
document.getElementById('repDone').click();
await new Promise(r=>setTimeout(r,60));
const rootStyle=document.documentElement.style;
assert(rootStyle.getPropertyValue('--repAcc')==='#1F3A5F','accent variable applied (navy)');
assert(rootStyle.getPropertyValue('--repHead').includes('Georgia'),'serif heading variable applied');

/* the print CSS actually consumes the variables */
assert(css.includes('color:var(--repAcc,var(--orange))')&&css.includes('border-left:3px solid var(--repAcc,var(--orange))'),'cover kicker + photo-sheet caption use the accent');
assert(css.includes('font-family:var(--repHead,var(--head))'),'cover + plate headings use the font choice');

/* defaults leave everything exactly as before */
document.getElementById('reportBtn').click();
[...document.querySelectorAll('#accRow .acc-sw')].find(b=>b.dataset.acc==='#F25C05').click();
document.getElementById('repFont').value='sans';
document.getElementById('repDone').click();
await new Promise(r=>setTimeout(r,60));
assert(rootStyle.getPropertyValue('--repAcc')===''&&rootStyle.getPropertyValue('--repHead')==='','defaults = no overrides (original look untouched)');

/* style rides in templates */
document.getElementById('reportBtn').click();
[...document.querySelectorAll('#accRow .acc-sw')].find(b=>b.dataset.acc==='#2F5233').click();
document.getElementById('repFont').value='serif';
document.getElementById('tplSave').click();
await new Promise(r=>setTimeout(r,60));
const tpl=JSON.parse(window.localStorage.getItem('gp_templates'))[0];
assert(tpl.report.accent==='#2F5233'&&tpl.report.font==='serif','template stores accent + font');
/* wipe, apply template, style returns */
[...document.querySelectorAll('#accRow .acc-sw')].find(b=>b.dataset.acc==='#F25C05').click();
document.getElementById('repFont').value='sans';
document.getElementById('tplSel').value='Acme classic';
document.getElementById('tplApply').click();
await new Promise(r=>setTimeout(r,100));
assert(rootStyle.getPropertyValue('--repAcc')==='#2F5233','applying the template restores the accent');
assert(document.querySelector('#accRow .acc-sw.on').dataset.acc==='#2F5233','swatch highlight follows');
document.getElementById('repDone').click();

/* style rides in the project file too */
const pj=window.projectJSON?null:null;
const src2=fs.readFileSync(APP+'/index.html','utf8');
assert(src2.includes("accent:'#F25C05',font:'sans'},data.report||{})"),'project load merges style with safe defaults');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('REPORT STYLE TESTS PASS');
