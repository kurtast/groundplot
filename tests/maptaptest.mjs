/* Tap a photo's location in the log: the map flies to where it was taken and opens its pin;
   the pin card links the spot in Google Maps. */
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
const B=()=>new w.Blob(['x'],{type:'image/jpeg'});
const p1=w.addCapturedPhoto(B(),at(53.5,-113.5),90,new Date(2025,5,10,9,0));
const p2=w.addCapturedPhoto(B(),at(53.52,-113.46),180,new Date(2025,5,10,9,5));
const p3=w.addCapturedPhoto(B(),null,null,new Date(2025,5,10,9,9));
w.renumberAndRender(); await sleep(300);
gp.map.setView([53.5,-113.5],12,{animate:false});
const go=d.querySelector('tr[data-pid="'+p2.id+'"] .coord-cell .coord-go');
assert(!!go&&/53\.52/.test(go.textContent),'location in the photo log is a tap target');
let scrolled=false; d.getElementById('map').scrollIntoView=()=>{scrolled=true;};
go.click(); await sleep(2200);
assert(scrolled,'the map scrolls into view');
const c=gp.map.getCenter();
assert(Math.abs(c.lat-53.52)<0.002&&Math.abs(c.lng+113.46)<0.002&&gp.map.getZoom()>=18,'map flies to where station 2 was taken ('+c.lat.toFixed(4)+','+c.lng.toFixed(4)+' z'+gp.map.getZoom()+')');
const pop=d.querySelector('.leaflet-popup');
assert(pop&&/Station 2/.test(pop.textContent),'its pin card opens');
const gl=pop&&pop.querySelector('a.gmap-link');
assert(gl&&gl.getAttribute('href')==='https://www.google.com/maps/search/?api=1&query=53.520000,-113.460000','card links the spot in Google Maps');
assert(gl&&gl.getAttribute('target')==='_blank'&&/noopener/.test(gl.getAttribute('rel')),'Google Maps opens outside the app');
assert(!d.querySelector('tr[data-pid="'+p3.id+'"] .coord-go'),'a photo with no GPS shows Place pin instead');
w.showOnMap(p3); await sleep(100);
assert(/no location yet/.test(d.getElementById('notices').textContent),'and says so if asked to show it');
s.dom.window.close();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('SHOW ON MAP TESTS PASS');
