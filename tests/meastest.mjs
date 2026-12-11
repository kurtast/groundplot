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

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));
const map=window._groundplot.map;

/* ---- measure labels sit on the line ---- */
window.measToggle();
const A={lat:53.5,lng:-113.5}, B={lat:53.5,lng:-113.49}, C={lat:53.51,lng:-113.49};
window.measClick(A); window.measClick(B);
await new Promise(r=>setTimeout(r,50));
let lbls=[...document.querySelectorAll('.meas-lbl span')];
assert(lbls.length===1,'one segment -> one midpoint label');
const midPx=map.latLngToContainerPoint([(A.lat+B.lat)/2,(A.lng+B.lng)/2]);
assert(/m$|km$/.test(lbls[0].textContent.trim()),'label shows a distance: "'+lbls[0].textContent+'"');
const expected=map.distance(A,B);
const shown=parseFloat(lbls[0].textContent);
assert(Math.abs(shown-expected)/expected<0.02,'midpoint label matches the segment length ('+shown+' vs '+Math.round(expected)+')');

window.measClick(C); await new Promise(r=>setTimeout(r,50));
lbls=[...document.querySelectorAll('.meas-lbl span')];
assert(lbls.length===2,'two segments -> two labels');

/* close the area: click near the first point */
window.measClick({lat:A.lat+0.000001,lng:A.lng}); await new Promise(r=>setTimeout(r,50));
lbls=[...document.querySelectorAll('.meas-lbl span')];
const areaLbl=document.querySelector('.meas-lbl.big span');
assert(!!areaLbl&&/ha|m²/.test(areaLbl.textContent),'closed shape -> area label at the centre: "'+(areaLbl&&areaLbl.textContent)+'"');
assert(lbls.length===4,'closing adds the closing segment label + area (3 sides + area)');
window.measToggle(); await new Promise(r=>setTimeout(r,50));
assert(document.querySelectorAll('.meas-lbl').length===0,'finish measuring clears the labels');

/* ---- Delete key removes the selected diagram shape ---- */
window.figOpen();
await new Promise(r=>setTimeout(r,200));
window._groundplot.figAnn.push({type:'circle',lat:53.5,lng:-113.5,r:40,color:'#F25C05'});
window.renderFigAnn?window.renderFigAnn():null;
await new Promise(r=>setTimeout(r,100));
window._groundplot.fig.sel=0; document.getElementById('figDel').disabled=false;
const n0=window._groundplot.figAnn.length;
document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Delete',bubbles:true}));
await new Promise(r=>setTimeout(r,50));
assert(window._groundplot.figAnn.length===n0-1,'Delete key removes the selected shape');
assert(window._groundplot.fig.sel===-1,'selection cleared after delete');

/* typing in an input must NOT delete shapes */
window._groundplot.figAnn.push({type:'circle',lat:53.5,lng:-113.5,r:40,color:'#F25C05'});
window._groundplot.fig.sel=0;
const inp=document.createElement('input'); document.body.appendChild(inp); inp.focus();
inp.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Backspace',bubbles:true}));
await new Promise(r=>setTimeout(r,50));
assert(window._groundplot.figAnn.length===1,'Backspace inside a text field leaves shapes alone');
inp.remove();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('MEASURE LABEL + DELETE KEY TESTS PASS');
