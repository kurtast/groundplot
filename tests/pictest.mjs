/* Project list pictures: first photo thumbnail, or a station sketch when there's no photo. */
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
/* a 1.5.x list entry with no picture fields */
await rawPut([
  ['projIndex',[{id:'pold',name:'Old job',client:'',loc:'',date:'2024-08-20',savedAt:1700000000000,count:0}]],
  ['pm:pold',{version:2,app:'groundplot',meta:{project:'Old job',figure:'1',date:'2024-08-20'},report:{},
    photos:[{name:'a.jpg',lat:53.5,lng:-113.5,bearing:90,time:new Date().toISOString()},{name:'b.jpg',lat:53.501,lng:-113.5,bearing:null,time:new Date().toISOString()}],
    figAnn:[],track:[],customCols:[]}],
  ['pf:pold',[]],['pp:pold',null]]);
let s=await boot(); await sleep(600);
const {w,d,gp}=s;
let ent=(await rawGet('projIndex')).find(x=>x.id==='pold');
assert(Array.isArray(ent.sketch)&&ent.sketch.length===2&&ent.thumb==='','older entries get a station sketch once');
assert(ent.sketch[0][2]===90&&ent.sketch[1][2]===null,'sketch keeps facing where recorded');
assert(ent.sketch.every(p=>p[0]>=14&&p[0]<=86&&p[1]>=14&&p[1]<=86),'sketch fits the tile');
assert(ent.sketch[1][1]<ent.sketch[0][1],'north is up (the more northerly station is higher)');

await w.newProject(); await sleep(150); fill(d,{jdName:'Markup only'}); d.getElementById('jobGo').click(); await sleep(500);
await w.newProject(); await sleep(150); fill(d,{jdName:'Smith 4-12'}); d.getElementById('jobGo').click(); await sleep(500);
const B=()=>new w.Blob(['x'],{type:'image/jpeg'});
w.addCapturedPhoto(B(),at(53.5,-113.5),45,new Date(2025,5,10,9,0));
w.addCapturedPhoto(B(),at(53.5004,-113.4994),180,new Date(2025,5,10,9,5));
w.addCapturedPhoto(B(),at(53.5008,-113.5),null,new Date(2025,5,10,9,9));
w.renumberAndRender(); w.scheduleAutosave(true); await w.flushAutosave();
const smith=gp.curProj;
ent=(await rawGet('projIndex')).find(x=>x.id===smith);
assert(ent.sketch.length===3,'autosave keeps the sketch up to date (3 stations)');
await w.openProjectsModal(); await sleep(300);
const row=n=>[...d.querySelectorAll('#projList .proj-row')].find(r=>r.querySelector('.proj-name').textContent===n);
assert(row('Smith 4-12').querySelectorAll('.proj-pic svg circle').length===3,'row shows the sketch when no thumbnail can be made');
assert(row('Markup only').querySelector('.proj-pic').classList.contains('none'),'a job with nothing located shows a plain camera tile');

/* a real thumbnail wins over the sketch, and is only an image data URL */
const idx=await rawGet('projIndex');
idx.find(x=>x.id==='pold').thumb='data:image/jpeg;base64,AAAA';
idx.find(x=>x.name==='Markup only').thumb='javascript:alert(1)';
await rawPut([['projIndex',idx]]);
await w.openProjectsModal(); await sleep(300);
assert(row('Old job').querySelector('.proj-pic img')&&row('Old job').querySelector('.proj-pic img').getAttribute('src').startsWith('data:image/jpeg'),'thumbnail shows when there is one');
assert(!row('Markup only').querySelector('.proj-pic img'),'anything that is not a JPEG data URL is ignored');

/* tapping the picture opens the job */
row('Old job').querySelector('.proj-pic').click(); await sleep(400);
assert(gp.curProj==='pold','tap the picture to open the job');

/* repeat visit: sketch shows the stations still to shoot */
await w.openJobForm('repeat',smith); await sleep(200);
d.getElementById('jobGo').click(); await sleep(800);
ent=(await rawGet('projIndex')).find(x=>x.id===gp.curProj);
assert(ent.sketch.length===3&&ent.sketch.every(p=>p[3]===1),'repeat visit sketch shows last visit’s stations as targets');
await w.openProjectsModal(); await sleep(300);
assert(d.querySelector('#projList .proj-row.cur .proj-pic svg circle[stroke-dasharray]'),'drawn as dashed circles');
s.dom.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('PROJECT LIST PICTURE TESTS PASS');
