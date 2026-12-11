/* One version everywhere: package.json, APP_VERSION, the footer, the bug report,
   and the debug hook. Also keeps the old _sightline handle from creeping back. */
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'fs'; import http from 'http';
const APP=new URL('../app',import.meta.url).pathname;
const LIBS=new URL('./libs',import.meta.url).pathname;
const ROOT=new URL('..',import.meta.url).pathname;
const src=fs.readFileSync(APP+'/index.html','utf8');
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };

const pkgVer=JSON.parse(fs.readFileSync(ROOT+'package.json','utf8')).version;
const appVer=(src.match(/const APP_VERSION='([^']+)'/)||[])[1];
const footVer=(src.match(/<span id="appVer">([^<]+)<\/span>/)||[])[1];
assert(/^\d+\.\d+\.\d+$/.test(pkgVer),'package.json has a semver version ('+pkgVer+')');
assert(appVer===pkgVer,'APP_VERSION matches package.json ('+appVer+')');
assert(footVer===pkgVer,'footer fallback text matches package.json ('+footVer+')');
assert(!/v1\.0\.0|GroundPlot v1\.0\b/.test(src),'no stale v1.0 strings left in the app');
assert(!/_sightline/.test(src),'debug hook uses the GroundPlot name, not the old _sightline one');

let html=src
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
window.setImmediate=(fn,...a)=>setTimeout(fn,0,...a);
await new Promise(r=>setTimeout(r,4000));

assert(!!window._groundplot,'debug hook is window._groundplot');
assert(window._sightline===undefined,'old window._sightline handle is gone');
assert(window._groundplot.version===pkgVer,'debug hook reports the release version');
assert(document.getElementById('appVer').textContent===pkgVer,'footer shows the release version at runtime');

server.close(); window.close();
console.log(fails?`\n${fails} failure(s)`:'\nversiontest: all pass');
process.exit(fails?1:0);
