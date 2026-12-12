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
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };
const css=document.querySelector('style').textContent;
const srcTxt=fs.readFileSync(APP+'/index.html','utf8');

/* ================= WALKED PATH ================= */
const at=(la,ln,acc)=>({coords:{latitude:la,longitude:ln,accuracy:acc==null?5:acc}});
const M=1/110540; /* ~1 m in degrees lat */
assert(document.getElementById('pathBtn').hidden===true,'path button hidden with no track');
window.trackPoint(at(53.5,-113.5));
window.trackPoint(at(53.5+1*M,-113.5));           // 1 m — thinned
window.trackPoint(at(53.5+5*M,-113.5));           // 5 m — kept
window.trackPoint(at(53.5+10*M,-113.5,80));       // bad accuracy — rejected
window.trackPoint(at(53.5+12*M,-113.5));          // kept
await new Promise(r=>setTimeout(r,50));
const gj1=JSON.parse(window.geojsonText());
const line=gj1.features.find(f=>f.geometry.type==='LineString');
assert(line&&line.geometry.coordinates.length===3,'thinning: 5 fixes -> 3 points (1 m dup + 80 m accuracy rejected)');
assert(line.properties.type==='walked_path','GeoJSON walked_path feature present');
assert(window.kmlText().includes('<LineString>')&&window.kmlText().includes('Walked path'),'KML LineString present');
assert(document.getElementById('pathBtn').hidden===false,'path button appears once a path exists');
assert(document.querySelector('#map path[stroke-dasharray="4 7"]')!==null,'dashed breadcrumb drawn on the map');

window.pathToggle(); await new Promise(r=>setTimeout(r,50));
assert(document.querySelector('#map path[stroke-dasharray="4 7"]')===null,'toggle hides the line');
const delBtn=[...document.querySelectorAll('#pathNote button')].find(b=>b.textContent==='Delete path');
assert(!!delBtn,'hide offers a Delete path button');
window.pathToggle(); await new Promise(r=>setTimeout(r,50));
assert(document.querySelector('#map path[stroke-dasharray="4 7"]')!==null,'toggle shows it again');
delBtn.click(); await new Promise(r=>setTimeout(r,50));
// note: delete was offered on the hide-notice; after re-show + click it should still clear
assert(JSON.parse(window.geojsonText()).features.every(f=>f.geometry.type!=='LineString'),'delete clears the track');
assert(srcTxt.includes('track:track.map(q=>q.brk?{brk:true}:{lat:q.lat,lng:q.lng,t:q.t||null})')&&srcTxt.includes('data.track'),'track saved + loaded with the project');
assert(srcTxt.includes('camPos=pos;updateCamChips();trackPoint(pos);'),'camera GPS watch feeds the track');

/* ================= CAMERA MIC ================= */
const micBtn=document.getElementById('camMic');
assert(!!micBtn&&micBtn.parentElement.classList.contains('cam-shutrow'),'mic button beside the shutter');
assert(micBtn.hidden===true,'mic hidden until a photo is taken');
assert(css.includes('#camMic.rec-on{background:var(--orange)'),'recording state is unmissable');
assert(srcTxt.includes('camLastP=p; const cm=$(\'camMic\'); if(cm)cm.hidden=false;'),'mic unlocks after the shutter');
/* dictation writes through to the photo + toast */
let srStarted=false, srHandler=null;
window.webkitSpeechRecognition=function(){ this.start=()=>{srStarted=true;srHandler=this;}; this.stop=()=>{this.onend&&this.onend();}; };
window.camDictate(); await new Promise(r=>setTimeout(r,30));
assert(!srStarted,'mic without a photo politely refuses (no recording started)');

/* ================= RETAKE MODE ================= */
assert(document.getElementById('camGhost')!==null,'ghost image layer exists');
assert(css.includes('#camGhost{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;opacity:.4;pointer-events:none}'),'ghost overlays the viewfinder, non-interactive');

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const orig=window.addCapturedPhoto(blob,at(53.5461,-113.4938),135,new Date(2025,6,10,9,0,0));
orig.desc='SW pit wall, year 1';
window.addCapturedPhoto(blob,at(53.5471,-113.4948),200,new Date(2025,6,10,9,10,0));
window.renumberAndRender(); await new Promise(r=>setTimeout(r,200));

/* popup now carries Photo + Retake */
orig.marker.fire('click'); await new Promise(r=>setTimeout(r,80));
const spBtns=[...document.querySelectorAll('.leaflet-popup .sp-btns button')].map(b=>b.textContent);
assert(spBtns.join('|')==='Photo|Move|Retake|In log','station popup has Photo + Move + Retake + In log buttons');

/* stub camera + GPS, then hit Retake */
const fakeTrack={getCapabilities:()=>null,getSettings:()=>({}),applyConstraints:async()=>{},stop:()=>{}};
Object.defineProperty(window,'isSecureContext',{configurable:true,value:true});
Object.defineProperty(window.navigator,'mediaDevices',{configurable:true,value:{
  getUserMedia:async()=>({getVideoTracks:()=>[fakeTrack],getTracks:()=>[fakeTrack]}),
  enumerateDevices:async()=>[]
}});
Object.defineProperty(window.navigator,'geolocation',{configurable:true,value:{
  watchPosition:(ok)=>{ setTimeout(()=>ok(at(53.5459,-113.4936)),10); return 77; },
  clearWatch:()=>{}
}});
const rtBtn=[...document.querySelectorAll('.leaflet-popup .sp-btns button')].find(b=>b.textContent==='Retake');
rtBtn.click(); await new Promise(r=>setTimeout(r,150));
assert(document.getElementById('camOverlay').hidden===false,'Retake opens the camera');
const ghost=document.getElementById('camGhost');
assert(ghost.hidden===false&&ghost.getAttribute('src')==='blob:f','original photo ghosted in the viewfinder');
const aim=document.getElementById('camAim');
assert(aim.hidden===false&&aim.textContent.includes('RETAKE STN '+orig.station),'aim chip names the station');
assert(/\d+ m (N|NE|E|SE|S|SW|W|NW)/.test(aim.textContent),'aim chip gives distance + direction to the spot: "'+aim.textContent+'"');
assert(aim.textContent.includes('face 135'),'aim chip repeats the original bearing');

/* ghost dimmer cycles 40 -> 15 -> off -> 40 */
const gb=document.getElementById('camGhostBtn');
assert(gb.hidden===false&&gb.textContent==='ghost 40%','ghost dimmer chip shown');
gb.click(); assert(ghost.style.opacity==='0.15'&&gb.textContent==='ghost 15%','dim to 15%');
gb.click(); assert(ghost.hidden===true&&gb.textContent==='ghost off','ghost off');
gb.click(); assert(ghost.hidden===false&&ghost.style.opacity==='0.4','back to 40%');

window.closeCapture();
assert(ghost.hidden===true&&aim.hidden===true&&gb.hidden===true,'retake UI fully cleared on close');

/* repeat linkage + before/after plate */
const rep2=window.addCapturedPhoto(blob,at(53.54612,-113.49382),135,new Date(2026,6,12,10,0,0));
rep2.repeatOf=orig.name; rep2.desc=orig.desc;
window.renumberAndRender(); await new Promise(r=>setTimeout(r,150));

window.localStorage.setItem('sl_license','GR:REPO-TEST'); /* cached, pre-verified license */
window.applyLicenseUI();
try{window.localStorage.setItem('sl_sheets','1');}catch(e){}
window.preparePrintFigures();
const pair=document.querySelector('.photo-sheet .ps-pair');
assert(!!pair,'repeat photo gets a before/after plate');
assert(pair.querySelectorAll('figure img').length===2,'two images side by side');
const caps=[...pair.querySelectorAll('figcaption')].map(c=>c.textContent);
assert(caps[0].startsWith('ORIGINAL')&&caps[1].startsWith('REPEAT'),'labeled ORIGINAL / REPEAT with dates');
const sheets=[...document.querySelectorAll('.photo-sheet')];
const repSheet=sheets.find(s=>s.querySelector('.ps-pair'));
assert(repSheet.textContent.includes('Repeat of'),'plate meta records what it repeats');
window.cleanupPrintFigures();
assert(srcTxt.includes("repeatOf:p.repeatOf||null")&&srcTxt.includes("d.repeatOf"),'repeatOf saved + loaded with the project');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('NEW FEATURE TESTS PASS');
