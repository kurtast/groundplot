/* Job details per project (fill the title block) and Repeat visit
   (a new job from an old job's station locations, without its photos). */
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'fs'; import http from 'http';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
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
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

let sharedIDB=new IDBFactory();   /* the phone's storage, shared across launches */
let promptAnswers=[];
async function boot(){
  const dom=await JSDOM.fromURL(`http://127.0.0.1:${server.address().port}/`,{
    runScripts:'dangerously',resources:'usable',pretendToBeVisual:true,
    virtualConsole:new VirtualConsole(),
    beforeParse(w){ w.indexedDB=sharedIDB; w.IDBKeyRange=IDBKeyRange;
      w.SVGSVGElement.prototype.createSVGRect=function(){return {x:0,y:0,width:0,height:0};}; }
  });
  const w=dom.window;
  w.URL.createObjectURL=()=>'blob:f'; w.URL.revokeObjectURL=()=>{};
  w.setImmediate=(fn,...a)=>setTimeout(fn,0,...a);
  w.confirm=()=>true;
  w.prompt=()=>promptAnswers.shift();
  await sleep(4000);
  return {dom,w,d:w.document,gp:w._groundplot};
}

const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
function rawGet(k){ return new Promise((res,rej)=>{
  const r=sharedIDB.open('sightline-autosave',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('kv');
  r.onsuccess=()=>{ const db=r.result, rq=db.transaction('kv','readonly').objectStore('kv').get(k);
    rq.onsuccess=()=>{db.close();res(rq.result);}; rq.onerror=()=>rej(rq.error); }; }); }
const fill=(d,v)=>{ for(const [k,x] of Object.entries(v)) d.getElementById(k).value=x; };
let s=await boot(); await sleep(500);
const {w,d,gp}=s;

/* ===== job details: new project form fills the title block ===== */
w.localStorage.setItem('gp_lastCons','Acme Enviro'); w.localStorage.setItem('gp_lastDrawn','KP');
await w.newProject(); await sleep(200);
assert(d.getElementById('jdCons').value==='Acme Enviro'&&d.getElementById('jdDrawn').value==='KP','new form remembers consultant + drawn by from last time');
assert(/^\d{4}-\d{2}-\d{2}$/.test(d.getElementById('jdDate').value),'visit date defaults to today');
fill(d,{jdName:'25-00044 Smith 4-12',jdClient:'Smith Energy',jdLoc:'04-12-052-24 W4M',jdDate:'2025-06-10'});
d.getElementById('jobGo').click(); await sleep(500);
assert(d.getElementById('tbProject').value==='25-00044 Smith 4-12','title block: project');
assert(d.getElementById('tbClient').value==='Smith Energy','title block: client');
assert(d.getElementById('tbLoc').value==='04-12-052-24 W4M','title block: location');
assert(d.getElementById('tbCons').value==='Acme Enviro','title block: consultant');
assert(d.getElementById('tbDrawn').value==='KP'&&d.getElementById('tbDate').value==='2025-06-10','title block: drawn by + visit date');
assert(!d.getElementById('tbJob').classList.contains('tbj-empty'),'job row shows when filled');
const src=gp.curProj;

/* three stations + a diagram arrow on that job */
const B=()=>new w.Blob(['x'],{type:'image/jpeg'});
const p1=w.addCapturedPhoto(B(),at(53.5,-113.5),90,new Date(2025,5,10,9,0));
const p2=w.addCapturedPhoto(B(),at(53.5005,-113.5),180,new Date(2025,5,10,9,5));
w.addCapturedPhoto(B(),null,null,new Date(2025,5,10,9,9));   /* never located: can't be repeated */
p1.desc='wellhead, facing east'; p2.desc='topsoil pile';
gp.figAnn.push({mode:'map',type:'arrow',color:'#F25C05',a:{lat:53.5,lng:-113.5},b:{lat:53.501,lng:-113.5}});
w.renumberAndRender(); w.scheduleAutosave(true); await w.flushAutosave();

/* editing details of a project that is NOT open */
await w.newProject(); await sleep(200);
fill(d,{jdName:'Other job'}); d.getElementById('jobGo').click(); await sleep(500);
await w.openJobForm('edit',src); await sleep(200);
assert(d.getElementById('jdClient').value==='Smith Energy','details of a closed project load into the form');
fill(d,{jdClient:'Smith Energy Ltd.'}); d.getElementById('jobGo').click(); await sleep(500);
assert((await rawGet('pm:'+src)).report.client==='Smith Energy Ltd.','details of a closed project save without opening it');
assert(d.getElementById('tbProject').value==='Other job','…and the open project is untouched');
assert([...d.querySelectorAll('#projList .proj-meta')].some(x=>/Smith Energy Ltd\./.test(x.textContent)),'list shows the client');

/* report setup keeps the consultant; title-block edits flow into the report */
d.getElementById('tbClient').value='Typed client'; d.getElementById('tbClient').dispatchEvent(new w.Event('input'));
await w.flushAutosave();
await w.openJobForm('edit'); await sleep(100);
assert(d.getElementById('jdClient').value==='Typed client','typing in the title block updates the job details');
d.getElementById('jobCancel').click();

/* ===== repeat visit ===== */
await w.openJobForm('repeat',src); await sleep(200);
assert(d.getElementById('jobTitle').textContent==='REPEAT VISIT','repeat visit opens the form');
assert(d.getElementById('jdName').value==='25-00044 Smith 4-12'&&d.getElementById('jdClient').value==='Smith Energy Ltd.','details carry over from last visit');
assert(d.getElementById('jdDate').value!=='2025-06-10','visit date is today, not last visit');
fill(d,{jdName:'25-00044 Smith 4-12 (2026)'});
d.getElementById('jobGo').click(); await sleep(800);
assert(gp.photos.length===0,'repeat visit: no photos copied');
assert(gp.curProj!==src,'repeat visit is its own project');
assert(gp.figAnn.length===1,'site diagram markup comes along');
const tg=d.querySelectorAll('.gp-target');
assert(tg.length===2,'two located stations become targets on the map (unlocated one skipped)');
assert([...tg].map(x=>x.textContent).join(',')==='1,2','targets keep last visit’s station numbers');
assert(/2 last-visit stations to shoot/.test(d.getElementById('summary').textContent),'summary counts what is left');
assert((await rawGet('pf:'+src)).length===3,'last visit’s project still has its 3 photos');

/* tap target 1 → Shoot here → camera guide → shot is tagged as its repeat */
const fakeTrack={getCapabilities:()=>null,getSettings:()=>({}),applyConstraints:async()=>{},stop:()=>{}};
Object.defineProperty(w,'isSecureContext',{configurable:true,value:true});
Object.defineProperty(w.navigator,'mediaDevices',{configurable:true,value:{
  getUserMedia:async()=>({getVideoTracks:()=>[fakeTrack],getTracks:()=>[fakeTrack]}),enumerateDevices:async()=>[]}});
Object.defineProperty(w.navigator,'geolocation',{configurable:true,value:{
  watchPosition:(ok)=>{ setTimeout(()=>ok(at(53.50003,-113.5)),10); return 7; },clearWatch:()=>{}}});
w.ImageCapture=class{ takePhoto(){ return Promise.resolve(new w.Blob(['n'],{type:'image/jpeg'})); } };
const mk=[];gp.map.eachLayer(l=>{ if(l.options&&l.options.icon&&l.options.icon.options.className&&/gp-target/.test(l.options.icon.options.className))mk.push(l); });
mk[0].fire('click'); await sleep(80);
const shoot=[...d.querySelectorAll('.leaflet-popup .tg-pop button')].find(b=>b.textContent==='Shoot here');
assert(!!shoot&&/wellhead/.test(d.querySelector('.tg-pop').textContent),'target popup shows last visit’s note and a Shoot here button');
shoot.click(); await sleep(200);
assert(d.getElementById('camOverlay').hidden===false,'Shoot here opens the camera');
const aim=d.getElementById('camAim');
assert(aim.hidden===false&&/RETAKE STN 1/.test(aim.textContent)&&/face 90/.test(aim.textContent),'guide names the station and its facing: "'+aim.textContent+'"');
Object.defineProperty(d.getElementById('camVideo'),'videoWidth',{configurable:true,value:640});
await w.shootStation(); await sleep(200);
w.closeCapture();
assert(gp.photos.length===1&&gp.photos[0].repeatOf===p1.name,'new shot is tagged as the repeat of last visit’s station 1');
assert(gp.photos[0].desc==='wellhead, facing east','last visit’s description carries over');
assert(d.querySelectorAll('.gp-target').length===1,'that target leaves the map');
assert(/1 last-visit station to shoot/.test(d.getElementById('summary').textContent),'summary: 1 to go');
await w.flushAutosave();

/* relaunch keeps the remaining target */
const rid=gp.curProj;
s.dom.window.close();
s=await boot(); await sleep(800);
assert(s.gp.curProj===rid&&s.d.querySelectorAll('.gp-target').length===1&&s.gp.photos.length===1,'relaunch: remaining target and new photo are still there');
/* targets never print */
assert(s.d.querySelector('.gp-target').classList.contains('no-print'),'targets are hidden on the printed figure');
s.dom.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('JOB DETAILS + REPEAT VISIT TESTS PASS');
