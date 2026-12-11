/* Send reports from the phone: exports open a "Ready to send" sheet on touch devices
   that can share the file, the Send tap calls navigator.share with the file, and
   everything else (desktop, Android + .docx, no share API) downloads as before. */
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
const base=`http://127.0.0.1:${server.address().port}/`;
let fails=0; const assert=(c,m)=>{ if(!c){fails++;console.error('FAIL:',m);} else console.log('PASS:',m); };

/* opts: touch (pointer:coarse), share (has share API), allow (ext regex the browser will share), shareErr */
async function boot(opts){
  const dom=await JSDOM.fromURL(base,{runScripts:'dangerously',resources:'usable',pretendToBeVisual:true,virtualConsole:new VirtualConsole(),
  beforeParse(w){
    w.SVGSVGElement.prototype.createSVGRect=function(){return {x:0,y:0,width:0,height:0};};
    w.matchMedia=q=>({matches:/pointer:\s*coarse/.test(q)?!!opts.touch:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
    w.__shared=[]; w.__downloads=[];
    if(opts.share){
      w.navigator.canShare=d=>!!(d&&d.files&&d.files.every(f=>opts.allow.test(f.name)));
      w.navigator.share=async d=>{ if(opts.shareErr){const e=new Error('x');e.name=opts.shareErr;throw e;} w.__shared.push(d); };
    }
    w.HTMLAnchorElement.prototype.click=function(){ if(this.download)w.__downloads.push(this.download); };
  }});
  dom.window.URL.createObjectURL=()=>'blob:f'; dom.window.URL.revokeObjectURL=()=>{};
  await new Promise(r=>setTimeout(r,4000));
  return dom;
}
const tick=()=>new Promise(r=>setTimeout(r,20));
const DOCX='application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/* iPhone-like: touch, shares any file */
let {window:w}=await boot({touch:true,share:true,allow:/./});
let d=w.document, sheet=d.getElementById('sendModal');
assert(sheet&&sheet.hidden,'send sheet exists and starts hidden');
assert(w.sendFile(new w.Blob(['x']),'job-photo-log.docx',DOCX)===true,'phone that can share Word: sendFile offers the sheet');
assert(!sheet.hidden,'sheet is shown');
assert(/job-photo-log\.docx/.test(d.getElementById('sendName').textContent),'sheet names the file');
assert(w.__downloads.length===0,'nothing downloaded before the user chooses');
d.getElementById('sendShare').click(); await tick();
assert(w.__shared.length===1&&w.__shared[0].files[0].name==='job-photo-log.docx','Send… hands the file to navigator.share');
assert(w.__shared[0].files[0].type===DOCX,'shared file carries the Word mime type');
assert(sheet.hidden,'sheet closes after sharing');
w.sendFile(new w.Blob(['x']),'a.csv','text/csv');
d.getElementById('sendDl').click();
assert(w.__downloads.includes('a.csv')&&sheet.hidden,'Download button saves the file and closes the sheet');
w.sendFile(new w.Blob(['x']),'b.csv','text/csv');
d.getElementById('sendClose').click();
assert(sheet.hidden&&!w.__downloads.includes('b.csv'),'Close dismisses without downloading');
w.close();

/* user cancels the share menu: sheet stays so they can pick again */
({window:w}=await boot({touch:true,share:true,allow:/./,shareErr:'AbortError'}));
d=w.document; sheet=d.getElementById('sendModal');
w.sendFile(new w.Blob(['x']),'c.docx',DOCX); d.getElementById('sendShare').click(); await tick();
assert(!sheet.hidden&&w.__downloads.length===0,'cancelled share keeps the sheet open, no download');
w.close();

/* share blocked (e.g. NotAllowedError): falls back to a download */
({window:w}=await boot({touch:true,share:true,allow:/./,shareErr:'NotAllowedError'}));
d=w.document; sheet=d.getElementById('sendModal');
w.sendFile(new w.Blob(['x']),'c.docx',DOCX); d.getElementById('sendShare').click(); await tick();
assert(sheet.hidden&&w.__downloads.includes('c.docx'),'blocked share downloads the file instead');
w.close();

/* Android Chrome-like: only PDF/CSV/images shareable */
({window:w}=await boot({touch:true,share:true,allow:/\.(csv|pdf|jpe?g|png|txt)$/}));
d=w.document; sheet=d.getElementById('sendModal');
assert(w.sendFile(new w.Blob(['x']),'d.docx',DOCX)===false,'Android + Word: no sheet');
assert(sheet.hidden&&w.__downloads.includes('d.docx'),'Android + Word: downloads');
assert(/Files/.test(d.getElementById('notices').textContent),'Android + Word: tells the user how to share from Files');
assert(w.sendFile(new w.Blob(['x']),'e.csv','text/csv')===true&&!sheet.hidden,'Android + CSV: sheet offered');
w.close();

/* desktop with a share API: exports keep downloading directly */
({window:w}=await boot({touch:false,share:true,allow:/./}));
d=w.document; sheet=d.getElementById('sendModal');
assert(w.sendFile(new w.Blob(['x']),'f.docx',DOCX)===false&&sheet.hidden&&w.__downloads.includes('f.docx'),'desktop: export downloads, no sheet');
assert(w.sendFile(new w.Blob(['x']),'g.groundplot','application/zip',true)===true,'desktop: Share project still offers sharing');
w.close();

/* no share API at all */
({window:w}=await boot({touch:true,share:false}));
assert(w.sendFile(new w.Blob(['x']),'h.docx',DOCX)===false&&w.__downloads.includes('h.docx'),'no share API: downloads');
w.close();

/* ---- Send PDF: button wiring + the built-in PDF writer ---- */
({window:w}=await boot({touch:true,share:true,allow:/\.pdf$/}));
d=w.document;
const pb=d.getElementById('pdfBtn');
assert(pb&&pb.textContent==='Send PDF','phone shows a Send PDF button next to Print');
assert(pb.disabled,'Send PDF is disabled until there is something to report');
const jpg=new Uint8Array([0xFF,0xD8,0xFF,0xD9]);
const pdf=w.buildPdfBlob([{bytes:jpg,w:10,h:20},{bytes:jpg,w:20,h:10}],215.9,279.4,
  {title:'Smith Well \u2014 (12-34)',left:'Smith Well \u00b7 drawn by KP',right:'2026-12-11'});
const buf=await new Promise(r=>{const fr=new w.FileReader();fr.onload=()=>r(new Uint8Array(fr.result));fr.readAsArrayBuffer(pdf);});
const txt=String.fromCharCode(...buf);
assert(pdf.type==='application/pdf'&&txt.startsWith('%PDF-1.4'),'writer makes a PDF');
assert(/\/Count 2/.test(txt)&&(txt.match(/\/Type \/Page\b/g)||[]).length===2,'one PDF page per snapshot');
assert(txt.includes('Page 1 of 2')&&txt.includes('Page 2 of 2'),'footer numbers the pages');
assert(txt.includes('(Smith Well - \\(12-34\\))'),'title text is escaped and dashes made PDF-safe');
const sx=+txt.match(/startxref\n(\d+)/)[1];
assert(txt.slice(sx,sx+4)==='xref','startxref points at the xref table');
const offs=[...txt.slice(sx).matchAll(/^(\d{10}) 00000 n $/gm)].map(m=>+m[1]);
assert(offs.length===10&&offs.every((o,i)=>txt.startsWith((i+1)+' 0 obj',o)),'every xref offset lands on its object');
w.close();

/* service worker cache bumped in lockstep */
const sw=fs.readFileSync(APP+'/sw.js','utf8');
const h2c=(fs.readFileSync(APP+'/index.html','utf8').match(/const H2C_URL='([^']+)'/)||[])[1];
assert(h2c&&sw.includes("'"+h2c+"'"),'PDF builder library is pre-cached by the service worker (works offline)');
const build=(fs.readFileSync(APP+'/index.html','utf8').match(/const GP_BUILD='([^']+)'/)||[])[1];
assert(new RegExp("const CACHE\\s*=\\s*'"+build+"'").test(sw),'sw.js cache name matches GP_BUILD ('+build+')');

server.close();
console.log(fails?`\n${fails} failure(s)`:'\nsharetest: all pass');
process.exit(fails?1:0);
