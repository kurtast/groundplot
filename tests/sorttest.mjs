/* Project list: search and sort by job no., client, location or visit date. */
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
/* a 1.4.0 list entry with no client / location / date fields */
await rawPut([
  ['projIndex',[{id:'pold',name:'24-00310 Jones pad',savedAt:1700000000000,count:0}]],
  ['pm:pold',{version:2,app:'groundplot',meta:{project:'24-00310 Jones pad',figure:'1',drawn:'KP',date:'2024-08-20'},
    report:{client:'Jones Oil',lsd:'10-33-051-25 W4M'},photos:[],figAnn:[],track:[],customCols:[]}],
  ['pf:pold',[]],['pp:pold',null]]);
let s=await boot(); await sleep(600);
const {w,d}=s;
const ent=(await rawGet('projIndex')).find(x=>x.id==='pold');
assert(ent.client==='Jones Oil'&&ent.loc==='10-33-051-25 W4M'&&ent.date==='2024-08-20','older list entries get client, location and visit date filled in');

const jobs=[
  {jdName:'25-00044 Smith 4-12',jdClient:'Smith Energy',jdLoc:'04-12-052-24 W4M',jdDate:'2025-06-10'},
  {jdName:'25-00102 Brown battery',jdClient:'Brown Resources',jdLoc:'07-03-050-26 W4M',jdDate:'2025-09-02'},
  {jdName:'25-00009 Acme lease',jdClient:'Acme Ltd',jdLoc:'Range Rd 254, Leduc County',jdDate:'2025-03-15'},
];
for(const j of jobs){ await w.newProject(); await sleep(150); fill(d,j); d.getElementById('jobGo').click(); await sleep(500); }
await w.openProjectsModal(); await sleep(300);
const names=()=>[...d.querySelectorAll('#projList .proj-name')].map(x=>x.textContent);
assert(!d.getElementById('projTools').hidden,'search and sort show once there are 2+ projects');
assert(names()[0]==='25-00009 Acme lease','default sort: last worked on first');
assert(/Acme Ltd/.test(d.querySelector('#projList .proj-meta').textContent)&&/visit 2025-03-15/.test(d.querySelector('#projList .proj-meta').textContent),'rows show client and visit date');

const sort=v=>{ const el=d.getElementById('projSort'); el.value=v; el.dispatchEvent(new w.Event('change')); return sleep(200); };
const search=v=>{ const el=d.getElementById('projSearch'); el.value=v; el.dispatchEvent(new w.Event('input')); return sleep(200); };
await sort('name');
assert(names().join('|')==='24-00310 Jones pad|25-00009 Acme lease|25-00044 Smith 4-12|25-00102 Brown battery','sort by job no. / name');
await sort('date');
assert(names()[0]==='25-00102 Brown battery'&&names()[3]==='24-00310 Jones pad','sort by visit date, newest first');
await sort('client');
assert(names().join('|')==='25-00009 Acme lease|25-00102 Brown battery|24-00310 Jones pad|25-00044 Smith 4-12','sort by client A–Z');
assert(w.localStorage.getItem('gp_projSort')==='client','sort choice is remembered');

await search('smith'); assert(names().join('|')==='25-00044 Smith 4-12','search by name / client');
await search('W4M 050'); assert(names().join('|')==='25-00102 Brown battery','search by LSD, every word must match');
await search('leduc'); assert(names().join('|')==='25-00009 Acme lease','search by site address');
await search('00310'); assert(names().join('|')==='24-00310 Jones pad','search by job number');
await search('2025-06'); assert(names().join('|')==='25-00044 Smith 4-12','search by visit date');
await search('zzz'); assert(names().length===0&&/No projects match/.test(d.getElementById('projList').textContent),'no match says so');
await search('jones');
d.querySelector('#projList .proj-info').click(); await sleep(400);
assert(d.getElementById('tbProject').value==='24-00310 Jones pad','tap a search result to open it');
await w.openProjectsModal(); await sleep(200);
assert(d.getElementById('projSearch').value===''&&names().length===4,'search clears next time the list opens');
s.dom.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('PROJECT SEARCH + SORT TESTS PASS');
