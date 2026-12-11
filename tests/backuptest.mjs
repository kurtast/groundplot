/* Storage meter + one-file backup of every project, and restoring it. */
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
function rawPut(entries){ return new Promise((res,rej)=>{
  const r=sharedIDB.open('sightline-autosave',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('kv');
  r.onsuccess=()=>{ const db=r.result, tx=db.transaction('kv','readwrite');
    for(const [k,v] of entries)tx.objectStore('kv').put(v,k);
    tx.oncomplete=()=>{db.close();res();}; tx.onerror=()=>rej(tx.error); };
  r.onerror=()=>rej(r.error); }); }
const fill=(d,v)=>{ for(const [k,x] of Object.entries(v)) d.getElementById(k).value=x; };
let s=await boot(); await sleep(500);
const {w,d,gp}=s;
/* fake-indexeddb can't hold jsdom Blobs, so give the app an in-memory store that can */
let store=new Map();
w.idbGet=async k=>store.get(k); w.idbSet=async(k,v)=>{store.set(k,v);}; w.idbPut=async(k,v)=>{store.set(k,v);}; w.idbDel=async k=>{store.delete(k);};
const B=t=>new w.Blob([t],{type:'image/jpeg'});
await w.newProject(); await sleep(150); fill(d,{jdName:'25-00044 Smith 4-12',jdClient:'Smith Energy'}); d.getElementById('jobGo').click(); await sleep(500);
w.addCapturedPhoto(B('aaaa'),at(53.5,-113.5),90,new Date(2025,5,10,9,0));
w.addCapturedPhoto(B('bbbbbb'),at(53.5004,-113.5),180,new Date(2025,5,10,9,5));
gp.photos[1].desc='topsoil pile';
w.renumberAndRender(); w.scheduleAutosave(true); await w.flushAutosave();
const smith=gp.curProj;
await w.newProject(); await sleep(150); fill(d,{jdName:'Brown battery'}); d.getElementById('jobGo').click(); await sleep(500);
w.addCapturedPhoto(B('cc'),at(52,-114),45,new Date(2025,8,2,10,0));
w.renumberAndRender(); w.scheduleAutosave(true); await w.flushAutosave();
await w.setProjStatus(smith,'sent');

let idx=store.get('projIndex');
assert(idx.find(x=>x.id===smith).bytes===10,'each project knows how much space its photos take');
await w.openProjectsModal(); await sleep(400);
assert(/10 B|1 KB/.test(d.querySelector('#projList').textContent)||/KB/.test(d.querySelector('#projList').textContent),'size shows on the row');
assert(/GroundPlot is using/.test(d.getElementById('projStore').textContent),'storage meter shows what is used');
assert(/No backup yet/.test(d.getElementById('projStore').textContent)&&d.querySelector('.ps-backup').classList.contains('due'),'nudges when there is no backup');

/* back up everything */
let got=null; w.sendFile=(blob,name)=>{ got={blob,name}; return true; };
d.getElementById('projBackup').click(); await sleep(1500);
assert(got&&/^groundplot-backup-\d{4}-\d{2}-\d{2}\.zip$/.test(got.name),'backup is one dated zip ('+(got&&got.name)+')');
const zip=await w.JSZip.loadAsync(got.blob);
const man=JSON.parse(await zip.file('backup.json').async('string'));
assert(man.projects.length===2&&man.kind==='backup','backup lists both projects');
const sm=man.projects.find(p=>p.id===smith);
const inner=await w.JSZip.loadAsync(await zip.file(sm.file).async('blob'));
assert(!!inner.file('project.json')&&Object.keys(inner.files).filter(f=>f.startsWith('photos/')&&!f.endsWith('/')).length===2,'each project inside is a normal project file with its photos');
assert(/Last backup today/.test(d.getElementById('projStore').textContent),'meter remembers the last backup');

/* a new phone: nothing stored. Restore the backup */
store=new Map();
await w.restoreBackup(new w.File([got.blob],got.name)); await sleep(300);
idx=store.get('projIndex')||[];
assert(idx.length===2,'restore brings back both projects');
const r=idx.find(x=>x.id===smith);
assert(r&&r.name==='25-00044 Smith 4-12'&&r.client==='Smith Energy'&&r.status==='sent'&&r.count===2,'names, client, status and counts come back');
assert(store.get('pf:'+smith).length===2&&store.get('pm:'+smith).photos[1].desc==='topsoil pile','photos and notes come back');
await w.openProject(smith); await sleep(300);
assert(gp.photos.length===2&&gp.photos[1].desc==='topsoil pile','a restored project opens normally');

/* restoring the same backup again doesn't duplicate */
await w.restoreBackup(new w.File([got.blob],got.name)); await sleep(300);
assert(store.get('projIndex').length===2,'restoring twice skips what is already here');
assert(/already on this phone/.test(d.getElementById('notices').textContent),'and says so');

/* a single project file picked by mistake opens as a project instead */
const one=await inner.generateAsync({type:'blob'});
await w.restoreBackup(new w.File([one],'smith.groundplot')); await sleep(500);
assert(store.get('projIndex').length===3,'a single project file is opened as a project');
s.dom.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('BACKUP + STORAGE TESTS PASS');
