/* v1.8 layout: map-first screen, one action bar, one tabbed menu, map tools on the map. */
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
const $=id=>document.getElementById(id);
const css=[...document.querySelectorAll('style')].map(s=>s.textContent).join('\n');

/* one action bar with the everyday actions, everything else in the menu */
const bar=$('actionBar');
assert(bar&&bar.classList.contains('no-print'),'action bar exists and never prints');
['addPhotosBtn','captureBtn','pdfBtn','printBtn','moreBtn'].forEach(id=>assert(bar.contains($(id)),id+' is in the action bar'));
assert(!document.querySelector('.menu-wrap')&&!document.querySelector('.toolbar'),'old dropdown toolbars are gone');
['projBtn','projNewBtn','jobBtn','moveBtn','saveBtn','openBtn','mergeBtn','shareBtn','clearBtn','planBtn','offBtn','mapHBtn','coordBtn','grpBtn','rayBtn','reportBtn','sheetsBtn','logoBtn','zipBtn','csvBtn','geoBtn','kmlBtn','kmzBtn','shpBtn','docxBtn','proBtn','bugBtn','proPrevBtn']
  .forEach(id=>assert($('drawer').contains($(id)),id+' lives in the menu'));
assert($('mapTools').contains($('measBtn'))&&$('mapTools').contains($('figOpenBtn'))&&$('mapTools').contains($('locBtn')),'measure, diagram and locate sit on the map');
assert($('mapTools').classList.contains('no-print'),'map tools never print');

/* menu opens, switches tabs, closes */
assert($('drawer').hidden,'menu starts closed');
$('moreBtn').click();
assert(!$('drawer').hidden&&$('moreBtn').getAttribute('aria-expanded')==='true','Menu opens the sheet');
document.querySelector('.dr-tab[data-tab="export"]').click();
assert(!document.querySelector('#drawer .menu[data-group="export"]').hidden&&document.querySelector('#drawer .menu[data-group="project"]').hidden,'tabs switch groups');
assert(window.localStorage.getItem('gp_menuTab')==='export','last tab is remembered');
$('drawerScrim').click();
assert($('drawer').hidden,'tapping outside closes it');
$('moreBtn').click();
document.querySelector('.dr-tab[data-tab="map"]').click();
$('coordBtn').click();
assert($('drawer').hidden,'picking an item closes the menu');
$('moreBtn').click();
document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
assert($('drawer').hidden,'Escape closes it');

/* header shows the open project + summary */
assert($('hdrProjName').textContent==='Untitled project','header names an untitled project');
$('tbProject').value='North Pad'; $('tbProject').dispatchEvent(new window.Event('input'));
assert($('hdrProjName').textContent==='North Pad','header follows the project name');
let opened=false; const pb=$('projBtn'); pb.addEventListener('click',()=>{opened=true;},{once:true});
$('hdrProj').click();
assert(opened,'tapping the project name opens the project list');
const pm=$('projModal'); if(pm)pm.hidden=true;

/* photos */
let picked=false; $('fileInput').click=()=>{picked=true;};
$('addPhotosBtn').click();
assert(picked,'Photos opens the picker');
assert(!document.body.classList.contains('has-photos'),'empty project: drop strip shows');
const blob=new window.Blob(['x'],{type:'image/jpeg'});
window.addCapturedPhoto(blob,{coords:{latitude:53.5,longitude:-113.5,accuracy:5}},90,new Date(2026,6,11,9,0,0));
assert(document.body.classList.contains('has-photos'),'with photos the map comes first');
assert(/1\/1 located/.test($('summary').textContent)&&$('hdrProj').contains($('summary')),'summary shows in the header');

/* measure is a map toggle */
$('measBtn').click();
assert($('measBtn').classList.contains('on')&&/finish/i.test($('measBtn').title),'measure lights up while measuring');
$('measBtn').click();
assert(!$('measBtn').classList.contains('on'),'tap again to finish');

/* screen-only layout never reaches paper or the PDF */
assert(/@media screen and \(max-width:760px\)\{\s*main\{padding:8px 8px 0\}/.test(css),'phone layout is screen-only');
assert(/#map\{height:62vh;height:62svh/.test(css),'phone map fills most of the screen');
/* title block folds on phone screens only, and prints in full */
assert(/#sheet:not\(\.tb-open\) #titleblock \.cell:nth-child\(n\+3\),#sheet:not\(\.tb-open\) #tbJob\{display:none\}/.test(css),'title block folds on phones');
assert($('tbToggle').classList.contains('no-print'),'fold toggle never prints');
$('tbToggle').click();
assert($('sheet').classList.contains('tb-open')&&$('tbToggle').getAttribute('aria-expanded')==='true','toggle opens the title block');
$('tbToggle').click();
assert(!$('sheet').classList.contains('tb-open'),'and folds it again');

/* photo log cards on phones */
assert(/#log thead\{display:none\}/.test(css)&&/#log tr\{\s*display:grid/.test(css),'photo log becomes cards on phones');

/* station card jumps to its log row */
const pp=window._groundplot.photos[0];
let scrolled=false; const row=document.querySelector('#logBody tr[data-pid="'+pp.id+'"]');
row.scrollIntoView=()=>{scrolled=true;};
pp.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
const inLog=[...document.querySelectorAll('.leaflet-popup .sp-btns button')].find(b=>b.textContent==='In log');
assert(!!inLog,'station card has an In log button');
inLog.click();
assert(scrolled&&row.classList.contains('row-flash'),'In log scrolls to the row and flashes it');
console.log(fails?fails+' FAILURES':'UI LAYOUT TESTS PASS');
window.close(); server.close(); process.exit(fails?1:0);
