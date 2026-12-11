import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'fs'; import http from 'http';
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
const dom=await JSDOM.fromURL(`http://127.0.0.1:${server.address().port}/`,{runScripts:'dangerously',resources:'usable',pretendToBeVisual:true,virtualConsole:new VirtualConsole(),
  beforeParse(w){ /* jsdom lacks createSVGRect, so Leaflet finds no vector renderer */ w.SVGSVGElement.prototype.createSVGRect=function(){return {x:0,y:0,width:0,height:0};}; }});
const {window}=dom; const {document}=window;
window.URL.createObjectURL=()=>'blob:f'; window.URL.revokeObjectURL=()=>{};
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };
const sl=window._groundplot;

/* ===== live location dot ===== */
let successCb=null, cleared=null, watchId=77;
Object.defineProperty(window.navigator,'geolocation',{configurable:true,value:{
  watchPosition:(ok,err,opts)=>{successCb=ok;return watchId;},
  clearWatch:id=>{cleared=id;}
}});
const locBtn=document.getElementById('locBtn');
assert(!!locBtn,'location button on the map');
locBtn.click();
assert(locBtn.classList.contains('on'),'button lights up');
successCb({coords:{latitude:53.5001,longitude:-113.5002,accuracy:8}});
assert(!!document.querySelector('#map .loc-dot span'),'blue dot rendered');
assert(document.querySelector('#map .loc-dot').className.includes('no-print'),'dot never prints');
assert(!!document.querySelector('#map path.no-print'),'accuracy circle rendered (no-print)');
const center=sl.map.getCenter();
assert(Math.abs(center.lat-53.5001)<1e-6,'map panned to first fix');
// live update without re-pan
sl.map.setView([53.6,-113.6],15);
successCb({coords:{latitude:53.5005,longitude:-113.5006,accuracy:4}});
assert(Math.abs(sl.map.getCenter().lat-53.6)<1e-6,'subsequent fixes do NOT yank the map');
// toggle off
locBtn.click();
assert(cleared===watchId,'watch cleared');
assert(!document.querySelector('#map .loc-dot'),'dot removed');
assert(!locBtn.classList.contains('on'),'button off');

/* plan mode: polite refusal */
window.setPlanBasemap('blob:plan',1000,700,'p.png',new window.Blob(['p']));
document.getElementById('locBtn').click();
assert(!document.getElementById('locBtn').classList.contains('on'),'refuses on plan view');
assert([...document.querySelectorAll('.notice')].some(n=>n.textContent.includes('site plan has no GPS')),'explains why');
document.getElementById('planBtn').click(); // back to map

/* dot resets when the map rebuilds */
document.getElementById('locBtn').click();
successCb({coords:{latitude:53.5,longitude:-113.5,accuracy:5}});
assert(!!document.querySelector('#map .loc-dot'),'dot on again');
document.getElementById('planBtn').click(); // plan → buildMap
assert(!document.getElementById('locBtn').classList.contains('on'),'rebuild resets the toggle');
document.getElementById('planBtn').click(); // back to map

/* ===== camera coordinate chip ===== */
assert(!!document.getElementById('camCoord'),'coordinate chip exists in camera bar');
Object.defineProperty(window,'isSecureContext',{configurable:true,value:true});
let camGeoCb=null;
Object.defineProperty(window.navigator,'geolocation',{configurable:true,value:{
  watchPosition:(ok)=>{camGeoCb=ok;return 5;}, clearWatch:()=>{}
}});
const fakeTrack={getCapabilities:()=>null,applyConstraints:async()=>{},stop:()=>{}};
Object.defineProperty(window.navigator,'mediaDevices',{configurable:true,value:{
  getUserMedia:async()=>({getVideoTracks:()=>[fakeTrack],getTracks:()=>[fakeTrack]})
}});
await window.openCapture();
assert(document.getElementById('camCoord').textContent==='—','placeholder before fix');
camGeoCb({coords:{latitude:53.5461,longitude:-113.4938,accuracy:6}});
assert(document.getElementById('camCoord').textContent==='53.54610, -113.49380','live lat/long on screen');
assert(document.getElementById('camCoord').className.includes('ok'),'chip goes green with a fix');
// respects the UTM toggle
window.closeCapture();
document.getElementById('coordBtn').click(); // → UTM
await window.openCapture();
camGeoCb({coords:{latitude:53.5461,longitude:-113.4938,accuracy:6}});
assert(document.getElementById('camCoord').textContent==='334775E 5935915N 12N','UTM readout follows the app setting');
window.closeCapture();
document.getElementById('coordBtn').click(); // back

console.log(fails?fails+' FAILURES':'GPS READOUT + BLUE DOT PASS');
window.close(); server.close(); process.exit(fails?1:0);
