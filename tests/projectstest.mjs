/* Projects: several jobs on one phone. New / open / switch / rename / copy / delete,
   each project saves itself, and work saved by 1.3.12 and earlier moves over safely. */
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
/* raw access to the phone's IndexedDB, as the old app version would have written it */
function rawPut(entries){ return new Promise((res,rej)=>{
  const r=sharedIDB.open('sightline-autosave',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('kv');
  r.onsuccess=()=>{ const db=r.result, tx=db.transaction('kv','readwrite');
    for(const [k,v] of entries)tx.objectStore('kv').put(v,k);
    tx.oncomplete=()=>{db.close();res();}; tx.onerror=()=>rej(tx.error); };
  r.onerror=()=>rej(r.error); }); }
function rawGet(k){ return new Promise((res,rej)=>{
  const r=sharedIDB.open('sightline-autosave',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('kv');
  r.onsuccess=()=>{ const db=r.result, rq=db.transaction('kv','readonly').objectStore('kv').get(k);
    rq.onsuccess=()=>{db.close();res(rq.result);}; rq.onerror=()=>rej(rq.error); }; }); }
const listNames=d=>[...d.querySelectorAll('#projList .proj-name')].map(x=>x.textContent);
const oldMeta=(proj,names)=>({version:2,app:'groundplot',meta:{project:proj,figure:'1',drawn:'KP',date:'2026-11-02'},
  manualOrder:false,customCols:[],report:{},planActive:false,figAnn:[],figDims:false,plan:null,track:[],
  photos:names.map((n,i)=>({name:n,lat:53.5+i*0.0001,lng:-113.5,coordSource:'exif',bearing:90,bearingSource:'exif',
    time:new Date(2026,10,2,9,i).toISOString(),timeSource:'exif',desc:'old desc '+i,annotations:[],custom:{}}))});

/* ===== 1 · a phone upgraded from 1.3.12: one autosaved session + one saved snapshot ===== */
{
  const { Blob } = new JSDOM('').window;
  const b=n=>new Blob(['x'.repeat(n)],{type:'image/jpeg'});
  await rawPut([
    ['meta',oldMeta('Smith 4-12 reclamation',['a.jpg','b.jpg','c.jpg'])],
    ['files',[{name:'a.jpg',blob:b(10)},{name:'b.jpg',blob:b(20)},{name:'c.jpg',blob:b(30)}]],
    ['plan',null],
    ['projIndex',[{id:'p1700000000000',name:'Jones pad (saved)',savedAt:1700000000000,count:2}]],
    ['proj:p1700000000000',{id:'p1700000000000',name:'Jones pad (saved)',savedAt:1700000000000,
      meta:oldMeta('',['j1.jpg','j2.jpg']),files:[{name:'j1.jpg',blob:b(5)},{name:'j2.jpg',blob:b(6)}],plan:null}],
  ]);
}
let s=await boot(); await sleep(800);
assert(s.gp.photos.length===3,'upgrade: the session that was open comes back by itself (3 photos)');
assert(s.gp.photos[1].desc==='old desc 1','upgrade: descriptions intact');
assert(s.d.getElementById('tbProject').value==='Smith 4-12 reclamation','upgrade: title block intact');
assert(await rawGet('meta')===undefined&&await rawGet('files')===undefined,'upgrade: old session keys removed only after the copy');
assert(await rawGet('proj:p1700000000000')===undefined,'upgrade: old snapshot record moved over');
const pf=await rawGet('pf:'+s.gp.curProj);
assert(pf&&pf.length===3&&!!pf[2].blob,'upgrade: the session photos are stored under its project');
s.w.openProjectsModal(); await sleep(400);
let names=listNames(s.d);
assert(names.length===2&&names.includes('Smith 4-12 reclamation')&&names.includes('Jones pad (saved)'),'upgrade: both jobs are in the list ('+names.join(' | ')+')');
assert(s.d.querySelector('#projList .proj-row.cur .proj-name').textContent==='Smith 4-12 reclamation','the open project is marked');

/* ===== 2 · switch to the old snapshot, edit it, switch back ===== */
await s.w.openProject('p1700000000000'); await sleep(300);
assert(s.gp.photos.length===2&&s.gp.curProj==='p1700000000000','open: the saved job opens (2 photos)');
assert(s.d.getElementById('projModal').hidden,'open: list closes');
s.gp.photos[0].desc='edited on site'; s.w.scheduleAutosave();
const smith=(await rawGet('projIndex')).find(x=>x.name==='Smith 4-12 reclamation').id;
await s.w.openProject(smith); await sleep(300);
assert(s.gp.photos.length===3,'switch back: first job is untouched (3 photos)');
await s.w.openProject('p1700000000000'); await sleep(300);
assert(s.gp.photos[0].desc==='edited on site','edits save themselves when you switch away (no Save button)');

/* ===== 3 · new project ===== */
await s.w.newProject(); await sleep(200);
assert(!s.d.getElementById('jobModal').hidden&&s.d.getElementById('jobTitle').textContent==='NEW PROJECT','new: opens the job details form');
s.d.getElementById('jdName').value='Brown battery 7-3';
s.d.getElementById('jobGo').click(); await sleep(500);
assert(s.gp.photos.length===0&&s.d.getElementById('tbProject').value==='Brown battery 7-3','new: empty workspace with the name filled in');
s.w.addCapturedPhoto(new s.w.Blob(['y'],{type:'image/jpeg'}),at(52,-114),45,new Date(2026,11,11,10,0,0));
s.w.renumberAndRender(); await sleep(200); await s.w.flushAutosave();
s.w.openProjectsModal(); await sleep(400);
names=listNames(s.d);
assert(names.length===3&&names[0]==='Brown battery 7-3','new: it joins the list, newest first ('+names.join(' | ')+')');

/* ===== 4 · rename (current + another) ===== */
promptAnswers=['Brown battery 7-3 (2026 annual)'];
await s.w.renameProject(s.gp.curProj); await sleep(200);
assert(s.d.getElementById('tbProject').value==='Brown battery 7-3 (2026 annual)','rename current: title block follows');
promptAnswers=['Jones pad 2026'];
await s.w.renameProject('p1700000000000'); await sleep(200);
names=listNames(s.d);
assert(names.includes('Jones pad 2026')&&names.includes('Brown battery 7-3 (2026 annual)'),'rename: list shows new names');

/* ===== 5 · copy ===== */
await s.w.duplicateProject('p1700000000000'); await sleep(300);
names=listNames(s.d);
assert(names.includes('Jones pad 2026 (copy)'),'copy: a copy appears');
const copyId=(await rawGet('projIndex')).find(x=>x.name==='Jones pad 2026 (copy)').id;
const cf=await rawGet('pf:'+copyId);
assert(cf&&cf.length===2,'copy: the photos came along');
assert(s.gp.photos.length===1,'copy: does not replace what is open');

/* ===== 6 · delete (another, then the open one) ===== */
await s.w.deleteProject(copyId); await sleep(200);
assert(!listNames(s.d).includes('Jones pad 2026 (copy)'),'delete: gone from the list');
assert(await rawGet('pf:'+copyId)===undefined&&await rawGet('pm:'+copyId)===undefined,'delete: its photos are removed from storage');
assert((await rawGet('pf:p1700000000000')).length===2,'delete: the original is untouched');
const brown=s.gp.curProj;
await s.w.deleteProject(brown); await sleep(300);
assert(s.gp.photos.length===0&&!s.gp.curProj,'delete open project: workspace empties');
assert(listNames(s.d).length===2,'delete open project: two left');
await sleep(1500);
assert((await rawGet('projIndex')).length===2,'delete open project: no ghost re-save');

/* ===== 7 · relaunch: the last opened project comes back, list persists ===== */
await s.w.openProject(smith); await sleep(300);
s.dom.window.close();
s=await boot(); await sleep(800);
assert(s.gp.photos.length===3&&s.gp.curProj===smith,'relaunch: the last open project is back');
const n=[...s.d.querySelectorAll('#notices .notice')].map(x=>x.textContent).join(' ');
assert(/Smith 4-12 reclamation/.test(n),'relaunch notice names the project');

/* ===== 8 · photos added with no project open start one by themselves ===== */
await s.w.deleteProject(smith); await sleep(300);
s.w.addCapturedPhoto(new s.w.Blob(['z'],{type:'image/jpeg'}),at(52,-114),45,new Date(2026,11,11,11,0,0));
s.w.renumberAndRender(); await sleep(200); await s.w.flushAutosave();
assert(!!s.gp.curProj&&(await rawGet('projIndex')).some(x=>x.id===s.gp.curProj&&x.count===1),'first photo with nothing open makes a new project');
s.dom.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('PROJECTS TESTS PASS');
