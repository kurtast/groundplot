/* Project list: status tags (In progress / Sent / Archived); finished jobs tucked away. */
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
const {w,d}=s;
for(const n of ['Alpha pad','Bravo lease','Charlie well']){ await w.newProject(); await sleep(150); fill(d,{jdName:n}); d.getElementById('jobGo').click(); await sleep(500); }
await w.openProjectsModal(); await sleep(300);
const names=()=>[...d.querySelectorAll('#projList .proj-name')].map(x=>x.textContent).sort().join('|');
const row=n=>[...d.querySelectorAll('#projList .proj-row')].find(r=>r.querySelector('.proj-name').textContent===n);
const setSt=async(n,v)=>{ const sl=row(n).querySelector('.proj-status'); sl.value=v; sl.dispatchEvent(new w.Event('change')); await sleep(250); };
const show=async v=>{ d.querySelector('#projShow button[data-show="'+v+'"]').click(); await sleep(250); };
assert(row('Alpha pad').querySelector('.proj-status').value==='active','new jobs start In progress');
await setSt('Alpha pad','sent');
assert(row('Alpha pad').classList.contains('st-sent')&&row('Alpha pad').querySelector('.proj-status').value==='sent','mark a job Sent');
await setSt('Bravo lease','archived');
assert(names()==='Alpha pad|Charlie well','archived job leaves the Active list');
assert(/Active \(2\)/.test(d.getElementById('projShow').textContent)&&/Archived \(1\)/.test(d.getElementById('projShow').textContent),'counts on the filter');
await show('archived');
assert(names()==='Bravo lease','Archived shows only finished jobs');
await show('all');
assert(names()==='Alpha pad|Bravo lease|Charlie well','All shows everything');
assert(w.localStorage.getItem('gp_projShow')==='all','filter choice remembered');
await show('active');
const se=d.getElementById('projSearch'); se.value='bravo'; se.dispatchEvent(new w.Event('input')); await sleep(250);
assert(names()==='Bravo lease','search finds archived jobs too');
se.value=''; se.dispatchEvent(new w.Event('input')); await sleep(250);
/* the open job always shows, even archived */
const cur=w._groundplot.curProj;
await setSt('Charlie well','archived');
assert(names().includes('Charlie well'),'the open job stays visible even when archived');
/* status survives autosave of the open job + relaunch */
d.getElementById('tbProject').value='Charlie well renamed'; d.getElementById('tbProject').dispatchEvent(new w.Event('input'));
await w.flushAutosave();
s.dom.window.close();
s=await boot(); await sleep(800);
const idx=await rawGet('projIndex');
assert(idx.find(x=>x.id===cur).status==='archived'&&idx.find(x=>x.name==='Alpha pad').status==='sent','statuses survive autosave and relaunch');
/* a copy starts In progress */
await s.w.duplicateProject(idx.find(x=>x.name==='Alpha pad').id); await sleep(300);
assert(!(await rawGet('projIndex')).find(x=>x.name==='Alpha pad (copy)').status,'a copy starts In progress');
s.dom.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('PROJECT STATUS TESTS PASS');
