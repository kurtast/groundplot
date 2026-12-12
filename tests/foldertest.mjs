/* Keep projects as real files in a folder on the PC (File System Access API), and open them back. */
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'fs'; import http from 'http'; import crypto from 'crypto';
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

let promptAnswers=[];
async function boot(){ const sharedIDB=new IDBFactory();
  const dom=await JSDOM.fromURL(`http://127.0.0.1:${server.address().port}/`,{
    runScripts:'dangerously',resources:'usable',pretendToBeVisual:true,
    virtualConsole:new VirtualConsole(),
    beforeParse(w){ w.TextEncoder=TextEncoder; w.TextDecoder=TextDecoder; if(!w.crypto||!w.crypto.getRandomValues)w.crypto=crypto.webcrypto; w.indexedDB=sharedIDB; w.IDBKeyRange=IDBKeyRange;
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
const fill=(d,v)=>{ for(const [k,x] of Object.entries(v)) d.getElementById(k).value=x; };
/* fake-indexeddb can't hold jsdom Blobs, so each device gets an in-memory store that can */
function device(s){
  const store=new Map(), w=s.w;
  w.idbGet=async k=>store.get(k); w.idbSet=async(k,v)=>{store.set(k,v);}; w.idbPut=async(k,v)=>{store.set(k,v);};
  w.idbDel=async k=>{store.delete(k);};
  w.idbKeys=async p=>[...store.keys()].filter(k=>k.startsWith(p)).sort();
  s.store=store; s.sent=[]; w.sendFile=(blob,name)=>{ s.sent.push({blob,name}); return true; };
  return s;
}
async function addJob(s,name,photos){
  const {w,d}=s; await w.newProject(); await sleep(150); fill(d,{jdName:name}); d.getElementById('jobGo').click(); await sleep(400);
  photos.forEach(([t,la,ln],i)=>w.addCapturedPhoto(new w.Blob([t],{type:'image/jpeg'}),at(la,ln),90,new Date(2025,5,10,9,i)));
  w.renumberAndRender(); w.scheduleAutosave(true); await w.flushAutosave();
  return s.gp.curProj;
}
function bytes(w,b){ return new Promise((res,rej)=>{const r=new w.FileReader(); r.onload=()=>res(Buffer.from(r.result)); r.onerror=()=>rej(r.error); r.readAsArrayBuffer(b);}); }
const textOf=async(w,b)=>(await bytes(w,b)).toString('utf8');
const notices=d=>d.getElementById('notices').textContent;


/* an in-memory stand-in for a folder the user picked */
function fakeDir(w,name,opts={}){
  const nf=()=>{const e=new Error('not found');e.name='NotFoundError';return e;};
  const file=(n)=>({kind:'file',name:n,data:new w.Blob([]),
    async getFile(){ return new w.File([this.data],n); },
    async createWritable(){ const self=this, parts=[]; return {async write(b){parts.push(b);}, async close(){
      self.data=new w.Blob(parts); if(opts.truncate)self.data=self.data.slice(0,Math.max(0,self.data.size-1)); }}; }});
  const dir=(n)=>({kind:'directory',name:n,kids:new Map(),
    async getDirectoryHandle(k,o){ let c=this.kids.get(k); if(!c){ if(!(o&&o.create))throw nf(); c=dir(k); this.kids.set(k,c);} if(c.kind!=='directory')throw new Error('type'); return c; },
    async getFileHandle(k,o){ let c=this.kids.get(k); if(!c){ if(!(o&&o.create))throw nf(); c=file(k); this.kids.set(k,c);} if(c.kind!=='file')throw new Error('type'); return c; },
    async removeEntry(k){ if(!this.kids.has(k))throw nf(); this.kids.delete(k); },
    async *entries(){ for(const e of [...this.kids]) yield e; },
    async queryPermission(){ return 'granted'; }, async requestPermission(){ return 'granted'; }});
  return dir(name);
}
const sub=(d,path)=>path.split('/').reduce((x,k)=>x&&x.kids.get(k),d);

const pc=device(await boot()); await sleep(300);
const {w:C,d:CD}=pc;
const root=fakeDir(C,'GroundPlot'); let picks=0;
C.showDirectoryPicker=async()=>{ picks++; return root; };
const smith=await addJob(pc,'25-00044 Smith 4-12',[['aaaa'.repeat(50),53.5,-113.5],['bbbbbb'.repeat(40),53.5004,-113.5],['cc'.repeat(30),53.5008,-113.5]]);
pc.gp.photos[1].desc='topsoil pile'; C.renumberAndRender(); C.scheduleAutosave(true); await C.flushAutosave();
const odd=await addJob(pc,'A/B: test? <pad>',[['dd'.repeat(20),52,-114]]);

await C.openMove(); await sleep(300);
assert(!CD.getElementById('moveFolderWrap').hidden&&CD.getElementById('moveKeepWrap').hidden,'Chrome/Edge: offers a folder on the PC');
assert(/Pick a folder once/.test(CD.getElementById('moveFolderInfo').textContent)&&CD.getElementById('moveFolderOpen').hidden,'explains it before a folder is picked');
assert(CD.getElementById('moveFolderSave').disabled,'Save is off until something is ticked');
CD.getElementById('moveAll').click(); await sleep(150);
assert(!CD.getElementById('moveFolderSave').disabled,'Save turns on when projects are ticked');
CD.getElementById('moveFolderSave').click(); await sleep(1500);
assert(picks===1,'asks for a folder the first time');
const sdirName=[...root.kids.keys()].find(k=>k.endsWith('['+smith+']'));
assert(sdirName==='25-00044 Smith 4-12 ['+smith+']','each job gets its own folder named after it ('+sdirName+')');
const odirName=[...root.kids.keys()].find(k=>k.endsWith('['+odd+']'));
assert(odirName&&!/[\/:?<>]/.test(odirName),'names Windows can’t store are cleaned up ('+odirName+')');
const sd=root.kids.get(sdirName);
assert([...sub(sd,'photos').kids.keys()].length===3&&sd.kids.has('project.json')&&sd.kids.has('groundplot-project.json'),'photos, project and checksum list are real files');
const man=JSON.parse(await textOf(C,sd.kids.get('groundplot-project.json').data));
assert(man.format==='groundplot-folder'&&man.formatVersion===1&&man.project.photos===3,'checksum list has a format version');
let ok=true; for(const f of man.project.files){ const b=await bytes(C,sub(sd,f.path).data);
  if(b.length!==f.size||crypto.createHash('sha256').update(b).digest('hex')!==f.sha256)ok=false; }
assert(ok&&man.project.files.length===4,'every saved file matches its checksum');
assert((await textOf(C,sub(sd,'photos').kids.values().next().value.data))==='aaaa'.repeat(50),'full-size photo saved byte for byte');
assert(/2 projects, 4 photos saved to “GroundPlot” and checked/.test(notices(CD)),'says what was saved and checked');
await sleep(200);
assert(/in folder/.test(CD.getElementById('moveList').textContent),'list shows which jobs are in the folder');
assert(/Folder: GroundPlot/.test(CD.getElementById('moveFolderInfo').textContent)&&!CD.getElementById('moveFolderOpen').hidden,'remembers the folder');

/* edit and save again: the folder copy is replaced, no stale photos */
await C.openProject(smith); await sleep(300);
pc.gp.photos.splice(2,1); C.renumberAndRender(); C.scheduleAutosave(true); await C.flushAutosave(); await sleep(50);
await C.renderMove(); await sleep(150);
assert(/folder copy is older/.test(CD.getElementById('moveList').textContent),'shows when the folder copy is out of date');
const r2=await C.saveToFolder([smith]); await sleep(200);
assert(picks===1&&r2.ok===1&&[...sub(sd,'photos').kids.keys()].length===2&&root.kids.size===2,'saving again updates the same folder');

/* an archived job can't be saved (only small pictures here) */
await C.projIndexPut({id:odd,archived:'pc'});
const r3=await C.saveToFolder([odd]);
assert(r3.ok===0&&/small pictures/.test(r3.bad[0]),'an On PC job is not saved over the full copy');
await C.projIndexPut({id:odd,archived:null});

/* a file that doesn't read back the same is reported */
const bad=fakeDir(C,'Flaky',{truncate:true}); C.idbPut('pcFolder',bad);
const r4=await C.saveToFolder([smith]); await sleep(100);
assert(r4.ok===0&&/could not check/.test(r4.bad[0])&&!bad.kids.values().next().value.kids.has('groundplot-project.json'),'a save that doesn’t check out is reported and left incomplete');
C.idbPut('pcFolder',root);

/* a fresh browser (or after clearing it): open the jobs back from the folder */
const pc2=device(await boot()); await sleep(300);
pc2.w.showDirectoryPicker=async()=>root;
await pc2.w.openMove(); await sleep(200);
const r5=await pc2.w.openFromFolder(); await sleep(300);
const idx2=pc2.store.get('projIndex');
assert(r5.ok===2&&idx2.length===2&&pc2.store.get('pf:'+smith).length===2&&pc2.store.get('pm:'+smith).photos[1].desc==='topsoil pile','opening the folder brings the jobs back with photos and notes');
assert(/2 projects, 3 photos imported OK/.test(pc2.d.getElementById('moveResult').textContent)&&!/No code/.test(pc2.d.getElementById('moveResult').textContent),'clear summary, no phone code talk');
const r6=await pc2.w.openFromFolder(); await sleep(200);
assert(r6.skipped.length===2&&pc2.store.get('projIndex').length===2,'opening it again skips what is already here');

/* a damaged file in the folder is caught */
const p0=sub(sd,'photos').kids.values().next().value; p0.data=new C.Blob(['tampered']);
const pc3=device(await boot()); await sleep(300); pc3.w.showDirectoryPicker=async()=>root;
const r7=await pc3.w.openFromFolder(); await sleep(200);
assert(r7.bad.length===1&&/checksum failed/.test(r7.bad[0])&&r7.ok===1,'a damaged photo in the folder is caught');

/* after importing a bundle in Chrome/Edge, offer the folder */
const phone=device(await boot()); await sleep(300);
const bj=await addJob(phone,'Brown battery',[['ee'.repeat(40),52,-114]]);
await phone.w.openMove(); await sleep(150);
await phone.w.renderMove(); await sleep(100);
phone.d.querySelectorAll('#moveList input').forEach(c=>{c.checked=true;});
await phone.w.sendBundle(); await sleep(500);
const bun=phone.sent[0];
await C.openMove(); await sleep(150);
await C.importBundle(new C.File([await bytes(phone.w,bun.blob)],bun.name)); await sleep(300);
const sv=CD.getElementById('moveResultSave');
assert(sv&&/Save it to a folder on this PC/.test(sv.textContent),'after an import, offers to save it to the folder');
sv.click(); await sleep(800);
assert([...root.kids.keys()].some(k=>k.endsWith('['+bj+']')),'one tap saves the imported job as files');

/* Firefox / Safari: no folder access, keep in browser storage and protect it */
const ff=device(await boot()); await sleep(300);
delete ff.w.showDirectoryPicker;
let asked=0;
Object.defineProperty(ff.w.navigator,'storage',{configurable:true,value:{persisted:async()=>asked>0,persist:async()=>{asked++;return true;},estimate:async()=>({usage:1000,quota:1e9})}});
await ff.w.openMove(); await sleep(300);
assert(ff.d.getElementById('moveFolderWrap').hidden&&!ff.d.getElementById('moveKeepWrap').hidden,'other browsers: keeps projects in browser storage');
assert(!ff.d.getElementById('moveKeepBtn').hidden&&/Protect it/.test(ff.d.getElementById('moveKeepInfo').textContent),'offers to protect storage');
ff.d.getElementById('moveKeepBtn').click(); await sleep(300);
assert(asked===1&&/Protected/.test(ff.d.getElementById('moveKeepInfo').textContent)&&ff.d.getElementById('moveKeepBtn').hidden,'asks for persistent storage and shows it is protected');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('FOLDER TESTS PASS');
process.exit(0);
