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

const blob=new window.Blob(['x'],{type:'image/jpeg'});
const at=(la,ln)=>({coords:{latitude:la,longitude:ln,accuracy:5}});
window.addCapturedPhoto(blob,at(53.5,-113.5),90,new Date());
window.renumberAndRender(); await new Promise(r=>setTimeout(r,250));

/* ---- create a label through the editor ---- */
window.openTxtEditor(null,v=>{
  window._groundplot.figAnn.push({mode:'map',type:'text',color:'#F25C05',
    a:{lat:53.5,lng:-113.5},text:v.text,size:v.size,w:v.w});
});
assert(document.getElementById('txtModal').hidden===false,'editor opens');
document.getElementById('txtInput').value='Steep and rough\nwatch for pooling\nafter rain';
document.getElementById('txtSize').value='24';
document.getElementById('txtSize').dispatchEvent(new window.Event('input'));
assert(document.getElementById('txtSizeVal').textContent==='24 px','size readout live-updates');
[...document.querySelectorAll('.txtw')].find(b=>b.dataset.w==='400').click();
document.getElementById('txtOK').click();
await new Promise(r=>setTimeout(r,50));
assert(document.getElementById('txtModal').hidden===true,'editor closes on OK');
const s=window._groundplot.figAnn[0];
assert(s.text.includes('\n'),'multi-line text kept (Enter = new line)');
assert(s.size===24&&s.w===400,'size and wrap width stored (24px, Wide)');

/* renders with the chosen wrap + newlines */
const icon=window.figTxtIcon(s,false);
assert(icon.options.html.includes('max-width:400px'),'label renders at its own wrap width');
assert(css.includes('white-space:pre-line'),'newlines render as line breaks');

/* no-wrap option */
s.w=0;
assert(window.figTxtIcon(s,false).options.html.includes('white-space:nowrap'),'"No wrap" = single line, any length');

/* ---- edit an existing label: editor is prefilled ---- */
s.w=400;
window.openTxtEditor(s,v=>{ s.text=v.text; s.size=v.size; s.w=v.w; });
assert(document.getElementById('txtInput').value===s.text,'editor prefilled with current text');
assert(document.getElementById('txtSize').value==='24','prefilled size');
assert([...document.querySelectorAll('.txtw')].find(b=>b.classList.contains('on')).dataset.w==='400','current width highlighted');
document.getElementById('txtInput').value='';
document.getElementById('txtOK').click();
await new Promise(r=>setTimeout(r,50));
assert(s.text==='','empty OK path returns empty text (delete is caller\'s decision)');

/* cancel changes nothing */
s.text='keep me';
window.openTxtEditor(s,v=>{ s.text=v.text; });
document.getElementById('txtInput').value='discard this';
document.getElementById('txtCancel').click();
assert(s.text==='keep me','Cancel leaves the label alone');

/* wrap width survives sanitize (project round-trip) */
const clean=window.sanitizeShape({type:'text',mode:'map',a:{lat:1,lng:2},text:'x',size:24,w:400,color:'#F25C05'});
assert(clean.w===400,'w survives sanitizeShape');
assert(window.sanitizeShape({type:'text',a:{lat:1,lng:2},text:'x',w:99999,color:'#F25C05'}).w===700,'w clamped against abuse');

server.close();
if(fails){console.error(fails+' FAILURES');process.exit(1);}
console.log('LABEL EDITOR TESTS PASS');
