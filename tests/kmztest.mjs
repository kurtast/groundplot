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
window.setImmediate=(fn,...a)=>setTimeout(fn,0,...a);
await new Promise(r=>setTimeout(r,4000));
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
const p1=window.addCapturedPhoto(blob,at(53.5,-113.5),135,new Date(2026,6,17,9,0,0)); p1.desc='NW corner';
window.addCapturedPhoto(blob,at(53.51,-113.49),null,new Date(2026,6,17,9,5,0));
window.trackPoint(at(53.5,-113.5)); window.trackPoint(at(53.5006,-113.5));
window.renumberAndRender(); await new Promise(r=>setTimeout(r,300));
document.getElementById('tbProject').value='Ridge Rd';

/* Pro gate */
document.getElementById('kmzBtn').click(); await new Promise(r=>setTimeout(r,80));
assert(document.getElementById('proModal').hidden===false,'KMZ is Pro-gated');
document.getElementById('proModal').hidden=true;
window.localStorage.setItem('sl_license','GR:REPO-TEST'); window.applyLicenseUI();
assert(!document.getElementById('kmzBtn').classList.contains('locked'),'unlocked for Pro');

/* fake fast image path so jsdom can produce a "photo" */
window.createImageBitmap=async()=>({width:100,height:75,close(){}});
const realCreate=document.createElement.bind(document);
document.createElement=t=>{
  const el=realCreate(t);
  if(t==='canvas'){
    el.getContext=()=>({drawImage(){}});
    el.toBlob=cb=>cb(new window.Blob(['jpegbytes'],{type:'image/jpeg'}));
  }
  return el;
};

let saved=null; window.dl=(b,n)=>{saved={b,n};};
await window.exportKMZ(); await new Promise(r=>setTimeout(r,300));
assert(saved&&saved.n==='Ridge-Rd-stations.kmz','KMZ downloads with the project name');
const zip=await window.JSZip.loadAsync(saved.b);
const names=Object.keys(zip.files);
assert(names.includes('doc.kml'),'doc.kml inside');
assert(names.includes('files/stn_1.jpg'),'photo embedded for the located station');
const kml=await zip.file('doc.kml').async('string');
assert(kml.includes('<name>Station 1</name>')&&kml.includes('<name>Station 2</name>'),'both stations placemarked');
assert(kml.includes('files/stn_1.jpg'),'popup shows the photo');
assert(kml.includes('NW corner')&&kml.includes('Facing 135° SE'),'description + bearing in the popup');
assert(kml.includes('<heading>135</heading>')&&kml.includes('arrow.png'),'oriented arrow icon for bearing stations');
assert(kml.includes('wht-circle.png'),'plain pin for the no-bearing station');
assert(kml.includes('Walked path')&&kml.includes('<LineString>'),'walked path rides along');

/* image failure still ships a valid KMZ */
window.createImageBitmap=async()=>{throw new Error('nope');};
document.createElement=t=>{const el=realCreate(t); if(t==='canvas'){el.getContext=()=>null;} return el;};
saved=null;
await window.exportKMZ(); await new Promise(r=>setTimeout(r,6000));
assert(saved!==null,'KMZ still exports when images cannot be generated (timeout fallback)');
const zip2=await window.JSZip.loadAsync(saved.b);
assert(Object.keys(zip2.files).includes('doc.kml')&&!Object.keys(zip2.files).some(n=>n.endsWith('.jpg')),'placemarks intact, no broken image refs');
const kml2=await zip2.file('doc.kml').async('string');
assert(!kml2.includes('src="files/'),'popup omits missing images');

/* ---- dynamic legend ---- */
document.createElement=realCreate;
assert(document.getElementById('lgRay').hidden===false,'legend shows the facing-ray row (rays on + bearings exist)');
assert(document.getElementById('lgPath').hidden===false,'legend shows the walked-path row');
assert(document.getElementById('lgSetback').hidden===true,'no setback row until one is drawn');
window._groundplot.figAnn.push({mode:'map',type:'circle',color:'#F25C05',a:{lat:53.5,lng:-113.5},r:100,setback:100,dash:'dash'});
window.renderFigAnn(); await new Promise(r=>setTimeout(r,100));
assert(document.getElementById('lgSetback').hidden===false,'setback row appears once one exists');
document.getElementById('rayBtn').click(); await new Promise(r=>setTimeout(r,100));
assert(document.getElementById('lgRay').hidden===true,'ray row hides when rays are toggled off');
document.getElementById('rayBtn').click();

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('KMZ + LEGEND TESTS PASS');
