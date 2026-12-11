/* Move projects between devices: bundle, checksums, import, confirmation code, safe free-up, send back. */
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

const phone=device(await boot()); await sleep(300);
const pc=device(await boot()); await sleep(300);
const P=phone.w, PD=phone.d;

const smith=await addJob(phone,'25-00044 Smith 4-12',[['aaaa'.repeat(50),53.5,-113.5],['bbbbbb'.repeat(40),53.5004,-113.5]]);
phone.gp.photos[1].desc='topsoil pile'; phone.w.renumberAndRender(); P.scheduleAutosave(true); await P.flushAutosave();
const brown=await addJob(phone,'Brown battery',[['cc'.repeat(80),52,-114]]);

/* 1. pick projects and send */
await P.openMove(); await sleep(200);
const rows=[...PD.querySelectorAll('#moveList .move-row')];
assert(rows.length===2&&/2 photos/.test(PD.getElementById('moveList').textContent),'move sheet lists each project with photos and size');
assert(/GroundPlot is using/.test(PD.getElementById('moveStore').textContent),'shows the space used');
PD.getElementById('moveAll').click(); await sleep(100);
assert(PD.querySelectorAll('#moveList input:checked').length===2,'Select all ticks every project');
await sleep(100);
assert(/2 projects · 3 photos/.test(PD.getElementById('moveSum').textContent),'summary counts the selection ('+PD.getElementById('moveSum').textContent+')');
PD.getElementById("moveGo").click(); await sleep(1500);
const bundle=phone.sent[0];
assert(bundle&&/^groundplot-2-projects-\d{4}-\d{2}-\d{2}\.zip$/.test(bundle.name),'one bundle file ('+(bundle&&bundle.name)+')');
assert(!PD.getElementById('moveTip').hidden&&/Files/.test(PD.getElementById('moveTip').textContent)&&/Downloads/.test(PD.getElementById('moveTip').textContent),'tells you where the file ends up');

/* the bundle is a normal zip with a versioned manifest and a real SHA-256 for every file */
const zip=await P.JSZip.loadAsync(bundle.blob);
const man=JSON.parse(await zip.file('groundplot-bundle.json').async('string'));
assert(man.format==='groundplot-bundle'&&man.formatVersion===1&&man.minReaderVersion===1&&man.appVersion,'manifest has format and version');
let shaOk=true, n=0;
for(const p of man.projects)for(const f of p.files){ n++;
  const u=await zip.file(f.path).async('uint8array');
  if(u.length!==f.size||crypto.createHash('sha256').update(u).digest('hex')!==f.sha256)shaOk=false; }
assert(shaOk&&n===2+3,'every file checksum matches ('+n+' files)');
const xkey=[...phone.store.keys()].find(k=>k.startsWith('xfer:'));
assert(!!xkey,'phone remembers what it sent');

/* nothing to free up until the PC confirms */
assert(!PD.querySelector('.move-free')&&PD.querySelector('.mv-code-in'),'no Free up buttons before the code');

/* 4. PC imports */
const C=pc.w, CD=pc.d;
const file=new C.File([await bytes(P,bundle.blob)],bundle.name,{type:'application/zip'});
await C.openMove(); await sleep(100);
const r1=await C.importBundle(file); await sleep(300);
assert(/2 projects, 3 photos imported OK/.test(CD.getElementById('moveResult').textContent),'clear summary on the PC ('+CD.getElementById('moveResult').textContent.slice(0,60)+')');
const code=r1.code;
assert(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(code)&&CD.querySelector('.move-code').textContent===code,'PC shows a short code ('+code+')');
const pidx=pc.store.get('projIndex');
assert(pidx.length===2&&pc.store.get('pf:'+smith).length===2&&pc.store.get('pm:'+smith).photos[1].desc==='topsoil pile','PC has the projects, photos and notes');
assert((await textOf(C,pc.store.get('pf:'+smith)[0].blob))==='aaaa'.repeat(50),'full-size photo arrived byte for byte');
await C.openProject(smith); await sleep(300);
assert(pc.gp.photos.length===2,'an imported project opens on the PC');
await C.openMove(); await sleep(150);
assert(new RegExp(code).test(CD.getElementById('moveReceived').textContent),'PC keeps the code in case you need it again');

/* importing again changes nothing */
const r2=await C.importBundle(file); await sleep(200);
assert(pc.store.get('projIndex').length===2&&/Already here/.test(CD.getElementById('moveResult').textContent)&&r2.code===code,'importing the same bundle twice skips what is already there');

/* 5. free up the phone, only with the code */
await P.openMove(); await sleep(200);
let inp=PD.querySelector('.mv-code-in'); inp.value='AAA-AAA'; inp.nextSibling.click(); await sleep(200);
assert(/doesn’t match/.test(notices(PD))&&!PD.querySelector('.move-free'),'a wrong code unlocks nothing');
inp=PD.querySelector('.mv-code-in'); inp.value=code.toLowerCase().replace('-',' '); inp.nextSibling.click(); await sleep(300);
const frees=[...PD.querySelectorAll('.move-free')];
assert(frees.length===2&&/Archive/.test(frees[0].textContent)&&/Remove/.test(frees[0].textContent),'the right code offers Archive or Remove for each project');
assert(phone.store.get('pf:'+smith).length===2&&phone.store.get('projIndex').length===2,'nothing deleted by itself');

/* a project edited after sending can't be freed */
await P.openProject(brown); await sleep(300);
P.addCapturedPhoto(new P.Blob(['new'],{type:'image/jpeg'}),at(52.0003,-114),0,new Date());
P.renumberAndRender(); P.scheduleAutosave(true); await P.flushAutosave();
await P.renderMove(); await sleep(100);
const brownRow=[...PD.querySelectorAll('.move-free')].find(r=>/Brown/.test(r.textContent));
brownRow.querySelector('.proj-del').click(); await sleep(300);
assert(/changed after it was sent/.test(notices(PD))&&phone.store.get('pf:'+brown).length===2,'a project changed after sending is not freed');

/* archive Smith */
const before=phone.store.get('projIndex').find(e=>e.id===smith).bytes;
[...PD.querySelectorAll('.move-free')].find(r=>/Smith/.test(r.textContent)).querySelector('.pin-btn').click(); await sleep(400);
const se=phone.store.get('projIndex').find(e=>e.id===smith);
assert(se.archived==='pc'&&phone.store.get('pf:'+smith).length===2&&phone.store.get('pm:'+smith).photos[1].desc==='topsoil pile','archive keeps the station list and notes');
assert(phone.store.get('pf:'+smith).every(f=>!/aaaa|bbbb/.test(f.blob.type))&&phone.store.get('pf:'+smith)[0].blob.size!==200,'archive drops the full-size photos');
await P.openProjectsModal(); await sleep(300);
assert(/On PC/.test([...PD.querySelectorAll('#projList .proj-row, #projList > *')].map(x=>x.textContent).join(' ')),'archived project shows “On PC” in My projects');
await P.openMove(); await sleep(200);
const sm=[...PD.querySelectorAll('#moveList .move-row')].find(r=>/Smith/.test(r.textContent));
assert(sm.querySelector('input').disabled&&/On PC/.test(sm.textContent),'an archived project can’t be sent again from the phone');

/* 6. send it back from the PC for retakes */
await C.openMove(); await sleep(200);
[...CD.querySelectorAll('#moveList input')].forEach(c=>{c.checked=c.value===smith; c.dispatchEvent(new C.Event("change"));}); await sleep(100);
CD.getElementById('moveGo').click(); await sleep(1200);
const back=pc.sent[0];
assert(back&&/1-project/.test(back.name),'PC sends a project back the same way');
const rb=await P.importBundle(new P.File([await bytes(C,back.blob)],back.name)); await sleep(400);
const se2=phone.store.get('projIndex').find(e=>e.id===smith);
assert(rb.res.ok===1&&!se2.archived&&(await textOf(P,phone.store.get('pf:'+smith)[0].blob))==='aaaa'.repeat(50),'the phone gets the original photos back (ready for retakes)');
assert(phone.store.get('projIndex').length===2,'it replaces the archived copy instead of adding one');

/* a different version of a project already on the PC: both are kept */
await P.openMove(); await sleep(200);
[...PD.querySelectorAll('#moveList input')].forEach(c=>{c.checked=c.value===brown; c.dispatchEvent(new P.Event("change"));}); await sleep(100);
PD.getElementById('moveGo').click(); await sleep(1200);
const b2=phone.sent[1];
const r3=await C.importBundle(new C.File([await bytes(P,b2.blob)],b2.name)); await sleep(300);
const browns=pc.store.get('projIndex').filter(e=>/Brown/.test(e.name));
assert(r3.res.copies.length===1&&browns.length===2&&r3.code,'a newer version doesn’t overwrite the PC copy: both are kept');

/* Remove after confirming */
await P.openMove(); await sleep(200);
inp=PD.querySelector('.mv-code-in'); inp.value=r3.code; inp.nextSibling.click(); await sleep(300);
[...PD.querySelectorAll('.move-free')].find(r=>/Brown/.test(r.textContent)).querySelector('.proj-del').click(); await sleep(400);
assert(!phone.store.get('projIndex').some(e=>e.id===brown)&&!phone.store.has('pf:'+brown),'Remove takes it off the phone once the PC has it');

/* a damaged bundle: no code, nothing freed */
const raw=await bytes(P,bundle.blob);
const i=raw.indexOf(Buffer.from('bbbbbb')); raw[i]=0x7a;
const fresh=device(await boot()); await sleep(300);
const r4=await fresh.w.importBundle(new fresh.w.File([raw],'bad.zip')); await sleep(300);
const txt=fresh.d.getElementById('moveResult').textContent;
assert(r4.res.bad.length===1&&/checksum failed/.test(txt)&&!r4.code&&!fresh.d.querySelector('.move-code'),'a damaged photo is caught and no code is shown');
assert(r4.res.ok===1&&!fresh.store.get('projIndex').some(e=>e.id===smith),'the damaged project is not imported; the good one is');

/* a bundle from a newer app */
const nz=new P.JSZip(); nz.file('groundplot-bundle.json',JSON.stringify({...man,formatVersion:2,minReaderVersion:2}));
const nb=await nz.generateAsync({type:'uint8array',compression:'STORE'});
await fresh.w.importBundle(new fresh.w.File([nb],'new.zip')); await sleep(200);
assert(/newer GroundPlot/.test(notices(fresh.d)),'a bundle from a newer version asks you to update');
/* a newer bundle that old readers can still read is fine */
const fz=await P.JSZip.loadAsync(bundle.blob);
fz.file('groundplot-bundle.json',JSON.stringify({...man,formatVersion:3,extra:{x:1}}));
const fb=await fz.generateAsync({type:'uint8array',compression:'STORE'});
const f2=device(await boot()); await sleep(300);
const r5=await f2.w.importBundle(new f2.w.File([fb],'fwd.zip')); await sleep(200);
assert(r5.res.ok===2,'newer bundles that still allow this reader import fine');

/* not a bundle */
await f2.w.importBundle(new f2.w.File(['hello'],'x.zip')); await sleep(100);
assert(/isn’t a GroundPlot bundle/.test(notices(f2.d)),'a random file is refused politely');

/* the bundle reader agrees with JSZip on a JSZip-written STORE zip */
const zi=await P.zipIndex(new P.Blob([fb]));
assert(zi.names.includes('groundplot-bundle.json')&&(await textOf(P,await zi.get(man.projects[0].files[1].path))).length>0,'reader handles zips from other tools');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('BUNDLE TESTS PASS');
process.exit(0);
