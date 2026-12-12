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
/* libraries ship with the app */
const src=fs.readFileSync(APP+'/index.html','utf8'), sw=fs.readFileSync(APP+'/sw.js','utf8');
assert(!/<script src="https:|<link rel="stylesheet" href="https:\/\/cdnjs/.test(src),'no CDN script or Leaflet CSS tags left');
['leaflet.min.js','leaflet.min.css','jszip.min.js','exifr.full.umd.min.js','html2canvas-pro.min.js','pdf.min.js','pdf.worker.min.js','qrcode.min.js','images/layers.png']
  .forEach(f=>assert(fs.existsSync(APP+'/vendor/'+f),'vendor/'+f+' is shipped'));
assert(/\.\/vendor\/leaflet\.min\.js/.test(sw)&&!/cdnjs/.test(sw),'service worker precaches the bundled libraries');

/* undo instead of "are you sure?" */
let asked=0; window.confirm=()=>{asked++;return true;};
const n0=window._groundplot.photos.length;
document.querySelector('#logBody tr .del-btn').click();
assert(asked===0&&window._groundplot.photos.length===n0-1,'remove station acts at once, no dialog');
assert(!$('undoBar').hidden&&/removed/.test($('undoMsg').textContent),'undo bar offers it back');
$('undoBtn').click();
assert(window._groundplot.photos.length===n0&&$('undoBar').hidden,'Undo puts the station back');
$('clearBtn').disabled=false; $('clearBtn').click();
assert(asked===0&&window._groundplot.photos.length===0,'clear project acts at once');
$('undoBtn').click();
assert(window._groundplot.photos.length===n0,'Undo restores the cleared project');

/* station sheet on phones */
window.matchMedia=q=>({matches:/max-width:760px/.test(q),addListener(){},removeListener(){}});
window._groundplot.map.closePopup();
const p0=window._groundplot.photos[0];
p0.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
assert(!$('stnSheet').hidden&&$('stnSheet').querySelector('.sp-btns')&&!document.querySelector('.leaflet-popup .sp-btns'),'phones: station card opens as a bottom sheet');
$('stnSheet').querySelector('.sc-desc').value='culvert outlet';
$('stnSheet').querySelector('.sc-desc').dispatchEvent(new window.Event('input'));
$('stnSheetX').click();
assert($('stnSheet').hidden&&p0.desc==='culvert outlet','sheet closes and keeps the edit');
p0.marker.fire('click'); await new Promise(r=>setTimeout(r,40));
window._groundplot.map.closePopup();
assert($('stnSheet').hidden,'closing map cards closes the sheet too');

/* field niceties */
assert(/navigator\.wakeLock\.request\('screen'\)/.test(src)&&/buzz\(pos\?40/.test(src),'screen wake lock + capture buzz are wired');
const man=JSON.parse(fs.readFileSync(APP+'/manifest.webmanifest','utf8'));
assert(man.shortcuts&&man.shortcuts.map(s=>s.url).join()==='./?action=capture,./?action=projects','home-screen shortcuts');
assert(man.file_handlers&&JSON.stringify(man.file_handlers).includes('.groundplot'),'.groundplot files open in the installed app');
assert(/prefers-color-scheme:dark/.test(css)&&/@media screen and \(prefers-color-scheme:dark\)/.test(css),'dark mode is screen-only');
/* photo log: needs notes */
const G=window._groundplot;
G.photos.forEach(x=>{x.desc='';});
window.addCapturedPhoto(blob,{coords:{latitude:53.5002,longitude:-113.5001,accuracy:5}},180,new Date(2026,6,11,9,5,0));
await new Promise(r=>setTimeout(r,60));
const nn=$('needNotesBtn');
assert(!nn.hidden&&/^2 need notes/.test(nn.textContent),'chip counts stations with no notes ('+nn.textContent+')');
assert(document.querySelectorAll('#logBody tr.no-notes').length===2,'empty cards are flagged');
nn.click();
const firstEmpty=document.querySelector('#logBody tr.no-notes td:nth-child(3) .desc-in');
assert(document.activeElement===firstEmpty,'Next jumps into the first empty description');
firstEmpty.value='culvert inlet, looking north'; firstEmpty.dispatchEvent(new window.Event('input',{bubbles:true}));
await new Promise(r=>setTimeout(r,60));
assert(/^1 needs notes/.test(nn.textContent),'count drops as notes are written');

/* quick phrases */
firstEmpty.dispatchEvent(new window.FocusEvent('focusout',{bubbles:true}));
const other=document.querySelector('#logBody tr.no-notes td:nth-child(3) .desc-in');
other.focus(); other.dispatchEvent(new window.FocusEvent('focusin',{bubbles:true}));
const chips=[...document.querySelectorAll('#phraseBar .phrase')].map(b=>b.textContent);
assert(!$('phraseBar').hidden&&chips.includes('culvert inlet, looking north'),'past descriptions are offered as chips');
document.querySelector('#phraseBar .phrase').dispatchEvent(new window.MouseEvent('pointerdown',{bubbles:true,cancelable:true}));
assert(other.value==='culvert inlet, looking north','tapping a chip fills the description');
assert(/culvert inlet/.test(window.localStorage.getItem('gp_phrases')||''),'phrases are remembered for next time');

/* photo view steps between stations with notes underneath */
window.openLightbox(G.photos[0]);
assert($('lbPrev').disabled&&!$('lbNext').disabled,'first station: only Next');
$('lbNext').click();
assert($('lbStn').textContent==='2','Next moves to station 2');
$('lbDesc').value='gate'; $('lbDesc').dispatchEvent(new window.Event('input'));
$('lbPrev').click();
assert($('lbStn').textContent==='1'&&G.photos[1].desc==='gate','notes typed in the photo view are kept');
document.getElementById('lbDone').click();
assert(document.querySelector('#logBody tr[data-pid="'+G.photos[1].id+'"] td:nth-child(3) .desc-in').value==='gate','and show in the log');
/* bug-scan regressions */
// phrase bar survives its host being torn down (table rebuild)
const d0=document.querySelector('#logBody td:nth-child(3) .desc-in');
d0.focus(); d0.dispatchEvent(new window.FocusEvent('focusin',{bubbles:true}));
window.renumberAndRender ? window.renumberAndRender() : document.getElementById('sortBtn').click();
const d1=document.querySelector('#logBody td:nth-child(3) .desc-in');
d1.value=''; d1.focus(); d1.dispatchEvent(new window.FocusEvent('focusin',{bubbles:true}));
assert(!!$('phraseBar')&&!$('phraseBar').hidden,'phrase chips still work after the log is rebuilt');
// tapping a chip in the station sheet keeps the sheet open
window._groundplot.map.closePopup();
G.photos[0].marker.fire('click'); await new Promise(r=>setTimeout(r,60));
const sd=$('stnSheet').querySelector('.sc-desc'); sd.value=''; sd.focus(); sd.dispatchEvent(new window.FocusEvent('focusin',{bubbles:true}));
const chip=document.querySelector('#stnSheet #phraseBar .phrase');
assert(!!chip,'chips show in the station sheet');
chip.dispatchEvent(new window.MouseEvent('pointerdown',{bubbles:true,cancelable:true}));
chip.dispatchEvent(new window.MouseEvent('click',{bubbles:true,detail:1}));
await new Promise(r=>setTimeout(r,20));
assert(!$('stnSheet').hidden,'tapping a chip does not close the sheet');
$('stnSheetX').click();
assert(!!$('phraseBar'),'phrase bar is not lost when the sheet closes');
// an Undo offered in one project can't land in another
const before=G.photos.length;
document.querySelector('#logBody tr .del-btn').click();
assert(!$('undoBar').hidden,'undo offered');
await window.loadProjectData({meta:{project:'Other site'}},async()=>null,async()=>null);
assert($('undoBar').hidden,'switching projects ends the pending Undo');
$('undoBtn').click();
assert(G.photos.length===0,'and nothing from the old project lands in the new one');
console.log(fails?fails+' FAILURES':'UI LAYOUT TESTS PASS');
window.close(); server.close(); process.exit(fails?1:0);
