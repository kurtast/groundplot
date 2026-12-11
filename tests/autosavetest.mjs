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

/* ONE shared in-memory IndexedDB across "app launches" = the phone's storage */
const sharedIDB=new IDBFactory();

async function boot(){
  const dom=await JSDOM.fromURL(`http://127.0.0.1:${server.address().port}/`,{
    runScripts:'dangerously',resources:'usable',pretendToBeVisual:true,
    virtualConsole:new VirtualConsole(),
    beforeParse(w){ w.indexedDB=sharedIDB; w.IDBKeyRange=IDBKeyRange;
      /* jsdom lacks createSVGRect, so Leaflet finds no vector renderer */ w.SVGSVGElement.prototype.createSVGRect=function(){return {x:0,y:0,width:0,height:0};}; }
  });
  const w=dom.window;
  w.URL.createObjectURL=()=>'blob:f'; w.URL.revokeObjectURL=()=>{};
  w.setImmediate=(fn,...a)=>setTimeout(fn,0,...a);
  w.confirm=()=>true;
  await new Promise(r=>setTimeout(r,4000));
  return {dom,w,d:w.document};
}
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});

/* ===== launch 1: do some work, get killed ===== */
let s1=await boot();
const blob1=new s1.w.Blob(['x'],{type:'image/jpeg'});
const p=s1.w.addCapturedPhoto(blob1,at(53.5,-113.5),90,new Date(2026,6,15,9,0,0));
s1.w.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
p.desc='flare stack, facing east';           /* last-second edit… */
s1.w.scheduleAutosave();                     /* …debounce armed, 1.2s away */
/* user swipes the app away 100ms later */
await new Promise(r=>setTimeout(r,100));
Object.defineProperty(s1.d,'visibilityState',{configurable:true,value:'hidden'});
s1.d.dispatchEvent(new s1.w.Event('visibilitychange'));
await new Promise(r=>setTimeout(r,400));     /* flush completes */
s1.dom.window.close();

/* ===== launch 2: everything must simply be there ===== */
let s2=await boot();
await new Promise(r=>setTimeout(r,800));     /* auto-restore runs at boot */
assert(s2.w._groundplot.photos.length===1,'accidental exit costs nothing — photo is back without clicking anything');
assert(s2.w._groundplot.photos[0].desc==='flare stack, facing east','the last-second edit survived (flushed on hide)');
const n2=[...s2.d.querySelectorAll('#notices .notice')].map(x=>x.textContent).join(' ');
assert(/Restored your last session/.test(n2),'a notice says what happened');
assert(/Projects/.test(n2),'with a way to the project list');

/* boot race: an empty-state autosave fires before the user does anything */
s2.dom.window.close();
let s3=await boot();
/* pretend restore hasn't happened & an empty save sneaks in first: */
s3.w.scheduleAutosave();                      /* app is empty at this instant? no - it auto-restored */
await new Promise(r=>setTimeout(r,2000));
s3.dom.window.close();

/* ===== launch 4: still there after the race ===== */
let s4=await boot();
await new Promise(r=>setTimeout(r,800));
assert(s4.w._groundplot.photos.length===1,'session survives repeated relaunches');

/* explicit Clear all DOES stick across a relaunch */
s4.w.clearAll(); await new Promise(r=>setTimeout(r,600));
s4.dom.window.close();
let s5=await boot();
await new Promise(r=>setTimeout(r,800));
assert(s5.w._groundplot.photos.length===0,'Clear this project empties the open project — and it sticks');
const n5=[...s5.d.querySelectorAll('#notices .notice')].map(x=>x.textContent).join(' ');
assert(!/Restored/.test(n5),'no ghost restore after an intentional clear');
s5.dom.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('AUTOSAVE HARDENING TESTS PASS');
