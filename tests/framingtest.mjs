/* The report figure frames the stations, not the whole walked path: a path that
   includes the drive to site (or a GPS jump) zoomed a one-spot site out to a
   100 km view. Path near the stations is still kept in frame. */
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
  beforeParse(w){ w.SVGSVGElement.prototype.createSVGRect=function(){return {x:0,y:0,width:0,height:0};}; }});
const {window}=dom;
window.URL.createObjectURL=()=>'blob:f'; window.URL.revokeObjectURL=()=>{};
window.setImmediate=(fn,...a)=>setTimeout(fn,0,...a);
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
/* 22 stations on one well pad near Dawson Creek */
for(let i=0;i<22;i++)window.addCapturedPhoto(blob,at(55.76+i*0.000004,-120.24+i*0.000004),i*16,new Date(2026,8,12,9,i,0));
/* walked path: the drive in from Grande Prairie, then a lap of the pad */
const tp=(la,ln)=>window.trackPoint(at(la,ln));
for(let k=0;k<=20;k++)tp(55.17+(55.76-55.17)*k/20,-118.79+(-120.24+118.79)*k/20);
[[55.7605,-120.2405],[55.7605,-120.2395],[55.7595,-120.2395],[55.7595,-120.2405]].forEach(q=>tp(q[0],q[1]));
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));

const pts=window.framePoints();
const far=pts.filter(q=>window.distMeters(q[0],q[1],55.76,-120.24)>2000);
assert(far.length===0,'the drive to site is left out of the figure frame ('+far.length+' far points)');
assert(pts.some(q=>Math.abs(q[0]-55.7605)<1e-6),'the walk around the pad stays in frame');
assert(pts.length>=22,'every station is in frame');

const map=window._groundplot.map;
map.setView([54,-116],6,{animate:false});
await window.focusMapForPrint();
assert(map.getZoom()>=17,'one-spot site with a long drive prints zoomed in on the stations (z'+map.getZoom()+')');
window.restorePrintView();
/* stations only a few metres apart, no path: framed like a single station */
window.eval('track.length=0; updateTrackLine();');
map.setView([54,-116],6,{animate:false});
await window.focusMapForPrint();
assert(map.getZoom()===17,'stations on one spot print at the single-station zoom (z'+map.getZoom()+')');
window.restorePrintView();

server.close(); window.close();
console.log(fails?`\n${fails} failure(s)`:'\nframingtest: all pass');
process.exit(fails?1:0);
