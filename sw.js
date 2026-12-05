const CACHE='pdfzen-v5';
const CDN='https://cdnjs.cloudflare.com/ajax/libs/';
const FILES=['./','index.html','style.css','app.js','manifest.webmanifest','icon-192.png','icon-512.png','maskable-512.png','apple-180.png','favicon-48.png','docx.js','pptx.js',
CDN+'pdf-lib/1.17.1/pdf-lib.min.js',CDN+'pdf.js/3.11.174/pdf.min.js',CDN+'pdf.js/3.11.174/pdf.worker.min.js',CDN+'jszip/3.10.1/jszip.min.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(u=>new Request(u,{cache:'reload'}))))));
self.addEventListener('message',e=>{if(e.data==='skip')self.skipWaiting()});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('pdfzen-')&&n!==CACHE).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
// Cache first, so one version's files are never mixed with another's
self.addEventListener('fetch',e=>{if(e.request.method==='GET')e.respondWith(caches.open(CACHE).then(c=>c.match(e.request,{ignoreSearch:true})).then(r=>r||fetch(e.request)))});
