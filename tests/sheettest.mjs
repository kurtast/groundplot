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

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const p1=window.addCapturedPhoto(blob,at(53.5461,-113.4938),135,new Date(2026,6,12,9,0,0));
p1.desc='NW corner — rutting along access road';
window.addCapturedPhoto(blob,at(53.5471,-113.4948),200,new Date(2026,6,12,9,10,0));
document.getElementById('tbProject').value='Ridge Rd Reclamation';
window.prompt=()=>'Sample ID';
document.getElementById('addColBtn').click();
const ci=document.querySelector('#logBody .custom-in');
ci.value='SS-01'; ci.dispatchEvent(new window.Event('input',{bubbles:true}));

window.localStorage.setItem('sl_license','GR:REPO-TEST'); /* cached, pre-verified license */
window.applyLicenseUI();
document.getElementById('coordBtn').click(); // sheets follow the UTM setting
try{window.localStorage.setItem('sl_sheets','1');}catch(e){}

window.preparePrintFigures();
const sheets=[...document.querySelectorAll('.photo-sheet')];
assert(sheets.length===2,'one plate per photo');

/* plate anatomy */
const s1=sheets[0];
assert(s1.querySelector('.ps-k').textContent==='PHOTO RECORD','kicker present');
assert(s1.querySelector('.ps-stn').textContent==='STATION 1','big station header');
assert(s1.querySelector('.ps-proj').textContent==='Ridge Rd Reclamation','project in header band');
assert(s1.querySelector('.ps-sub').textContent.includes('photo 1 of 2'),'numbering in header');
assert(!!s1.querySelector('.ps-imgwrap img'),'large image present');
assert(s1.querySelector('.ps-cap').textContent.includes('rutting along access road'),'description as prominent caption');
assert(!s1.querySelector('table'),'plain table replaced by meta grid');
const meta=s1.querySelector('.ps-meta');
assert(meta.textContent.includes('334775 E')&&meta.textContent.includes('(12N)'),'UTM location in grid');
assert(meta.textContent.includes('135° SE'),'facing in grid');
assert(meta.textContent.includes('Sample ID')&&meta.textContent.includes('SS-01'),'custom column in grid');
assert(meta.textContent.includes('Camera'),'camera field present');
assert(!!s1.querySelector('.ps-stamp'),'verification stamp still on the photo');
/* no-description photo: caption omitted, not an em-dash */
assert(!sheets[1].querySelector('.ps-cap'),'empty description = no caption block');

/* hard page isolation + paper-aware sizing */
const css=document.querySelector('style').textContent;
assert(css.includes('break-before:page;break-after:page;break-inside:avoid'),'each plate owns its page (before AND after breaks)');
assert(css.includes('.photo-sheet .ps-cap')&&css.includes('border-left:3px solid var(--orange)'),'caption styled as a callout');
window.cleanupPrintFigures();
document.getElementById('reportBtn').click();
document.getElementById('repPaper').value='tabloid-l';
document.getElementById('repDone').click();
assert(document.getElementById('pageStyle').textContent.includes('.photo-sheet img{max-height:170mm'),'image grows on 11×17');
document.getElementById('reportBtn').click();
document.getElementById('repPaper').value='letter-p';
document.getElementById('repDone').click();
assert(document.getElementById('pageStyle').textContent.includes('.photo-sheet img{max-height:150mm'),'letter sizing restored');

console.log(fails?fails+' FAILURES':'PHOTO PLATE TESTS PASS');
window.close(); server.close(); process.exit(fails?1:0);
