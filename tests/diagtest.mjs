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
const css=document.querySelector('style').textContent;
const sl=window._groundplot;

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));
window.figOpen(); await new Promise(r=>setTimeout(r,300));
const map=sl.map;

/* ---- setback circles ---- */
const sbBtn=document.querySelector('.fig-tool[data-tool="setback"]');
assert(!!sbBtn,'Setback tool in the draw bar');
window.figSetTool('setback');
window.prompt=()=>'100';
/* placement is a pointerdown handler — drive it directly with a synthetic event */
const tapAt=(lat,lng)=>{
  const orig=map.mouseEventToLatLng;
  map.mouseEventToLatLng=()=>window.L.latLng(lat,lng);
  window.figDown({target:{closest:()=>null}});
  map.mouseEventToLatLng=orig;
};
tapAt(53.5,-113.5);
await new Promise(r=>setTimeout(r,150));
const sb=sl.figAnn.find(s=>s.setback);
assert(!!sb&&sb.type==='circle','tap placed a setback circle');
assert(Math.abs(sb.r-100)<0.01&&sb.setback===100,'radius is a TRUE 100 m (not eyeballed)');
assert(sl.fig.tool==='pan','tool returns to pan after one setback (no ambush)');
const dimLbls=()=>[...document.querySelectorAll('#map .fig-dim span')].map(x=>x.textContent);
assert(dimLbls().some(t=>t==='100 m setback'),'circle labels itself "100 m setback" without any toggle');
/* dashed by default */
const dashedCircle=[...document.querySelectorAll('#map path')].find(p=>p.getAttribute('stroke-dasharray')&&p.getAttribute('d').includes('a'));
assert(!!dashedCircle,'setback ring renders dashed');
/* bad input rejected politely */
window.prompt=()=>'banana';
window.figSetTool('setback');
tapAt(53.501,-113.5);
await new Promise(r=>setTimeout(r,100));
assert(sl.figAnn.filter(s=>s.setback).length===1,'nonsense radius refused');

/* ---- polygon area labels: always on ---- */
const M=1/110540;
sl.figAnn.push({mode:'map',type:'polygon',color:'#F25C05',fill:'solid',
  pts:[{lat:53.5,lng:-113.5},{lat:53.5+65*M,lng:-113.5},{lat:53.5+65*M,lng:-113.5+65/(111320*Math.cos(53.5*Math.PI/180))},{lat:53.5,lng:-113.5+65/(111320*Math.cos(53.5*Math.PI/180))}]});
window.renderFigAnn(); await new Promise(r=>setTimeout(r,100));
assert(dimLbls().some(t=>/m²|ha/.test(t)),'polygon announces its area with Dims OFF: '+dimLbls().join(' | '));

/* ---- hatch fills ---- */
window.figSetTool('polygon');
const fills=[...document.querySelectorAll('.fig-fill')];
assert(fills.length===4&&fills.every(b=>b.style.display!=='none'),'fill choices appear for the Area tool');
assert(document.querySelector('.fig-style').style.display==='none','dash buttons step aside (not relevant to areas)');
fills.find(b=>b.dataset.fill==='hatch').click();
sl.figAnn[sl.figAnn.length-1].fill='hatch';
window.renderFigAnn(); await new Promise(r=>setTimeout(r,100));
const pat=document.querySelector('#map svg defs pattern');
assert(!!pat&&pat.id.startsWith('gpf-hatch'),'SVG hatch pattern created in the map renderer');
const filled=[...document.querySelectorAll('#map path')].find(p=>(p.getAttribute('fill')||'').includes('gpf-hatch'));
assert(!!filled,'polygon painted with the pattern (readable over imagery / in B&W)');
/* pattern reuse: same fill+color = one def */
window.renderFigAnn(); await new Promise(r=>setTimeout(r,80));
assert(document.querySelectorAll('#map svg defs pattern').length===1,'patterns are reused, not duplicated');
window.figSetTool('pan');

/* ---- fatter touch targets ---- */
assert(css.includes("@media (pointer:coarse){ .fig-handle{transform:scale(1.5)"),'handles grow 1.5× on touch screens');
const srcTxt=fs.readFileSync(APP+'/index.html','utf8');
assert(srcTxt.includes("iconSize:[18,18]"),'base handle bumped 14→18px');
sl.figAnn.push({mode:'map',type:'line',color:'#F25C05',a:{lat:53.5,lng:-113.5},b:{lat:53.502,lng:-113.5}});
window.renderFigAnn(); await new Promise(r=>setTimeout(r,100));
const hit=[...document.querySelectorAll('#map path')].find(p=>p.getAttribute('stroke-width')==='22');
assert(!!hit,'thin lines get an invisible 22px-wide tap zone');

/* ---- rays scale with shrunken pins ---- */
assert(srcTxt.includes('rayLenUnits(45), dSmall=rayLenUnits(32)'),'crowded pins get 32px rays vs 45px normal');
assert(srcTxt.includes('updateCrowding._dirty'),'shrink/grow re-renders the rays');

/* sanitize round-trip for the new fields */
const c1=window.sanitizeShape({type:'circle',mode:'map',a:{lat:1,lng:2},r:100,setback:100,color:'#F25C05'});
assert(c1.setback===100,'setback survives project save/load');
const c2=window.sanitizeShape({type:'polygon',mode:'map',pts:[{lat:0,lng:0},{lat:1,lng:0},{lat:1,lng:1}],fill:'stipple',color:'#F25C05'});
assert(c2.fill==='stipple','fill style survives project save/load');
assert(window.sanitizeShape({type:'polygon',mode:'map',pts:[{lat:0,lng:0},{lat:1,lng:0},{lat:1,lng:1}],fill:'evil',color:'#F25C05'}).fill===undefined,'unknown fill values rejected');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('DIAGRAM USABILITY TESTS PASS');
