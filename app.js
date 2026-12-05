const {PDFDocument, degrees} = PDFLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const $ = id => document.getElementById(id);
let tool, files = [];

const bytes = async f => new Uint8Array(await f.arrayBuffer());
const load = async f => PDFDocument.load(await bytes(f));
const view = async f => pdfjsLib.getDocument({data: await bytes(f), isEvalSupported: false}).promise;
const base = f => f.name.replace(/\.[^.]+$/, '');
function save(data, name, type = 'application/pdf') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], {type}));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// "1-3,5" -> [0,1,2,4]
function pages(text, n) {
  if (!text.trim()) return [...Array(n).keys()];
  return text.split(',').flatMap(part => {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    const a = m && +m[1], b = m && +(m[2] || m[1]);
    if (!m || a < 1 || b > n || a > b) throw Error('Invalid page range: ' + part);
    return Array.from({length: b - a + 1}, (_, i) => a - 1 + i);
  });
}
async function pick(src, idx) {
  const out = await PDFDocument.create();
  (await out.copyPages(src, idx)).forEach(p => out.addPage(p));
  return out.save();
}
const canvas = (w, h) => Object.assign(document.createElement('canvas'), {width: Math.ceil(w), height: Math.ceil(h)});
async function render(doc, n, scale) {
  const page = await doc.getPage(n), vp = page.getViewport({scale});
  const c = canvas(vp.width, vp.height);
  await page.render({canvasContext: c.getContext('2d'), viewport: vp}).promise;
  return {c, vp, page};
}
const blobBytes = (c, type, q) => new Promise((ok, no) => c.toBlob(b => b ? b.arrayBuffer().then(ok) : no(Error('Page too large')), type, q));
// Text as an image, so Hindi and other scripts work
function textImage(text, size, color, family = 'sans-serif', weight = '') {
  const k = 3, font = `${weight} ${size * k}px ${family}`;
  const m = canvas(1, 1).getContext('2d'); m.font = font;
  const c = canvas(m.measureText(text).width + 4, size * k * 1.5), x = c.getContext('2d');
  x.font = font; x.fillStyle = color; x.textBaseline = 'middle'; x.fillText(text, 2, c.height / 2);
  return {c, w: c.width / k, h: c.height / k};
}
// Place a canvas at on-screen coordinates (points, top-left origin), respecting page rotation
async function stamp(doc, page, vp, c, x, y, w, h, opacity = 1) {
  const img = await doc.embedPng(await blobBytes(c, 'image/png'));
  const [px, py] = vp.convertToPdfPoint(x, y + h);
  page.drawImage(img, {x: px, y: py, width: w, height: h, rotate: degrees(vp.rotation), opacity});
}
async function stampAll(f, fn) {
  const doc = await load(f), v = await view(f);
  for (let i = 0; i < doc.getPageCount(); i++)
    await fn(doc, doc.getPage(i), (await v.getPage(i + 1)).getViewport({scale: 1}), i);
  save(await doc.save(), base(f) + '-pdfzen.pdf');
}

const range = '<label>Pages (e.g. 1-3,5) <input id="range"></label>';
const TOOLS = [
 {name: 'PDF Text Editor', help: 'Overlay editing: original text is hidden, not removed. Add text, draw and sign.', editor: true},
 {name: 'Merge PDF', help: 'Drag pages (or use the arrows) to set the order. Rotate or remove any page.', multi: true, organise: true, run: async () => {
   if (!order.length) throw Error('No pages left');
   const out = await PDFDocument.create(), src = new Map();
   for (const f of new Set(order.map(o => o.f))) {
     const d = await load(f), idx = order.filter(o => o.f === f).map(o => o.i);
     src.set(f, new Map((await out.copyPages(d, idx)).map((p, k) => [idx[k], p])));
   }
   for (const o of order) { const p = out.addPage(src.get(o.f).get(o.i)); p.setRotation(degrees((p.getRotation().angle + o.rot) % 360)); }
   save(await out.save(), 'merged.pdf'); }},
 {name: 'Split PDF', help: 'Split into single pages, or type groups like 1-3; 4,6 (one PDF per group).', opts: '<label>Groups (optional) <input id="groups" placeholder="1-3; 4-5"></label>', run: async ([f]) => {
   const s = await load(f), zip = new JSZip();
   const n = s.getPageCount(), text = $('groups').value.trim();
   const groups = text ? text.split(';').filter(g => g.trim()).map(g => pages(g, n)) : s.getPageIndices().map(i => [i]);
   for (const [k, g] of groups.entries()) zip.file(`${text ? 'part' : 'page'}-${k + 1}.pdf`, await pick(s, g));
   save(await zip.generateAsync({type: 'blob'}), base(f) + '-split.zip', 'application/zip'); }},
 {name: 'Extract / Reorder', help: 'Keep chosen pages, in the order you type them.', opts: range, run: async ([f]) => {
   const s = await load(f);
   save(await pick(s, pages($('range').value, s.getPageCount())), base(f) + '-pages.pdf'); }},
 {name: 'Delete Pages', help: 'Remove chosen pages.', opts: range, run: async ([f]) => {
   if (!$('range').value.trim()) throw Error('Enter pages to delete');
   const s = await load(f), del = new Set(pages($('range').value, s.getPageCount()));
   const keep = s.getPageIndices().filter(i => !del.has(i));
   if (!keep.length) throw Error('Cannot delete every page');
   save(await pick(s, keep), base(f) + '-trimmed.pdf'); }},
 {name: 'Rotate PDF', help: 'Rotate all pages.', opts: '<label>Angle <select id="angle"><option>90</option><option>180</option><option>270</option></select></label>', run: async ([f]) => {
   const d = await load(f);
   d.getPages().forEach(p => p.setRotation(degrees((p.getRotation().angle + +$('angle').value) % 360)));
   save(await d.save(), base(f) + '-rotated.pdf'); }},
 {name: 'Image to PDF', help: 'JPG, PNG or WebP into one PDF.', multi: true, accept: 'image/*', run: async () => {
   const out = await PDFDocument.create();
   for (const f of files) {
     const bmp = await createImageBitmap(f), c = canvas(bmp.width, bmp.height), x = c.getContext('2d');
     x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0);
     const img = await out.embedJpg(await blobBytes(c, 'image/jpeg', .92));
     out.addPage([img.width * .75, img.height * .75]).drawImage(img, {x: 0, y: 0, width: img.width * .75, height: img.height * .75});
   }
   save(await out.save(), 'images.pdf'); }},
 {name: 'PDF to JPG', help: 'Each page as an image (ZIP).', run: async ([f]) => {
   const v = await view(f), zip = new JSZip();
   for (let i = 1; i <= v.numPages; i++) zip.file(`page-${i}.jpg`, await blobBytes((await render(v, i, 2)).c, 'image/jpeg', .9));
   save(await zip.generateAsync({type: 'blob'}), base(f) + '-jpg.zip', 'application/zip'); }},
 {name: 'Compress PDF', help: 'Best for scanned files. Pages become images, so text is no longer selectable.', opts: '<label>Compression <select id="level"><option value="2,0.8">Low</option><option value="1.4,0.65" selected>Medium</option><option value="1,0.45">High</option></select></label>', run: async ([f]) => {
   const v = await view(f), out = await PDFDocument.create(), [k, q] = $('level').value.split(',').map(Number);
   for (let i = 1; i <= v.numPages; i++) {
     const {c, vp} = await render(v, i, k), img = await out.embedJpg(await blobBytes(c, 'image/jpeg', q));
     const w = vp.width / k, h = vp.height / k;
     out.addPage([w, h]).drawImage(img, {x: 0, y: 0, width: w, height: h});
   }
   const data = await out.save();
   if (data.length >= f.size) throw Error('This file is already small; compression would not help.');
   save(data, base(f) + '-small.pdf');
   const kb = n => Math.round(n / 1024) + ' KB';
   return `Done: ${kb(f.size)} to ${kb(data.length)} (${Math.round(100 - data.length * 100 / f.size)}% smaller).`; }},
 {name: 'Watermark', help: 'Add faded text on every page.', opts: '<label>Text <input id="wm" value="PDFZEN"></label>', run: async ([f]) => {
   const t = textImage($('wm').value, 48, '#666');
   await stampAll(f, (d, p, vp) => { const k = Math.min(1, vp.width * .8 / t.w);
     return stamp(d, p, vp, t.c, (vp.width - t.w * k) / 2, (vp.height - t.h * k) / 2, t.w * k, t.h * k, .3); }); }},
 {name: 'Page Numbers', help: 'Number every page at the bottom.', run: async ([f]) => stampAll(f, (d, p, vp, i) => {
   const t = textImage(String(i + 1), 12, '#000');
   return stamp(d, p, vp, t.c, (vp.width - t.w) / 2, vp.height - t.h - 12, t.w, t.h); })},
 {name: 'PDF to Text', help: 'Extract selectable text. Scanned pages need OCR (not included).', run: async ([f]) => {
   const v = await view(f); let s = '';
   for (let i = 1; i <= v.numPages; i++) {
     const t = await (await v.getPage(i)).getTextContent();
     s += t.items.map(x => x.str + (x.hasEOL ? '\n' : '')).join('') + '\n\n';
   }
   if (!s.trim()) throw Error('No selectable text found');
   save(s, base(f) + '.txt', 'text/plain;charset=utf-8'); }},
 {name: 'PDF to PNG', help: 'Each page as a PNG image (ZIP).', run: async ([f]) => {
   const v = await view(f), zip = new JSZip();
   for (let i = 1; i <= v.numPages; i++) zip.file(`page-${i}.png`, await blobBytes((await render(v, i, 2)).c, 'image/png'));
   save(await zip.generateAsync({type: 'blob'}), base(f) + '-png.zip', 'application/zip'); }},
 {name: 'Crop PDF', help: 'Trim the same margin from every page. Hidden content stays inside the file.', opts: '<label>Margin to cut (%) <input id="margin" type="number" value="5" min="1" max="45"></label>', run: async ([f]) => {
   const k = +$('margin').value / 100;
   if (!(k > 0 && k <= .45)) throw Error('Enter a margin from 1 to 45');
   const d = await load(f);
   d.getPages().forEach(p => { const b = p.getCropBox(); p.setCropBox(b.x + b.width * k, b.y + b.height * k, b.width * (1 - 2 * k), b.height * (1 - 2 * k)); });
   save(await d.save(), base(f) + '-cropped.pdf'); }},
 {name: 'Flatten PDF', help: 'Turn filled form fields into fixed page content.', run: async ([f]) => {
   const d = await load(f), form = d.getForm();
   if (!form.getFields().length) throw Error('This PDF has no form fields to flatten');
   form.flatten(); save(await d.save(), base(f) + '-flat.pdf'); }},
 {name: 'Remove Metadata', help: 'Show and remove document title, author, dates and XMP data. Does not clean page content, comments or data inside images.', run: async ([f]) => {
   const d = await PDFDocument.load(await bytes(f), {updateMetadata: false});
   const {PDFName, PDFRef} = PDFLib, ctx = d.context;
   const info = ctx.trailerInfo.Info;
   if (info) { if (info instanceof PDFRef) ctx.delete(info); delete ctx.trailerInfo.Info; }
   for (const [, obj] of ctx.enumerateIndirectObjects()) {
     const dict = obj.dict || obj;
     if (!dict.get || !dict.has) continue;
     const key = PDFName.of('Metadata'), ref = dict.get(key);
     if (ref) { if (ref instanceof PDFRef) ctx.delete(ref); dict.delete(key); }
   }
   save(await d.save(), base(f) + '-clean.pdf'); },
  info: async f => {
   const d = await PDFDocument.load(await bytes(f), {updateMetadata: false});
   return ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModificationDate']
     .map(k => { let v; try { v = d['get' + k](); } catch {} return v ? `${k}: ${v}` : ''; }).filter(Boolean).join(' | ') || 'No document properties found.'; }},
 {name: 'Redact PDF', help: 'Draw black boxes over secrets. Every page becomes an image, so covered text is really gone. Check the output before sharing.', editor: true, redact: true},
 {name: 'PDF to Word', help: 'Text only (.docx). Layout, tables, fonts and images are not kept.', run: async ([f]) => {
   await lib('docx.js');
   const pgs = await textRows(f);
   const doc = new docx.Document({sections: pgs.map(rows => ({children: rows.map(r => new docx.Paragraph(r.map(c => c.str).join(' ')))}))});
   save(await docx.Packer.toBlob(doc), base(f) + '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'); }},
 {name: 'PDF to Excel', help: 'Puts text into rows and columns by position (.xlsx). Check complex tables by hand.', run: async ([f]) => {
   const rows = (await textRows(f)).flat();
   save(await xlsx(rows.map(r => r.map(c => c.str))), base(f) + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); }},
 {name: 'PDF to PowerPoint', help: 'Each page becomes a picture on a slide. Slide text is not editable.', run: async ([f]) => {
   await lib('pptx.js');
   const v = await view(f), p = new PptxGenJS(), first = (await v.getPage(1)).getViewport({scale: 1});
   const W = first.width / 72, H = first.height / 72;
   p.defineLayout({name: 'PDF', width: W, height: H}); p.layout = 'PDF';
   for (let i = 1; i <= v.numPages; i++) {
     const {c, vp} = await render(v, i, 2), k = Math.min(W / vp.width, H / vp.height), w = vp.width * k, h = vp.height * k;
     p.addSlide().addImage({data: c.toDataURL('image/jpeg', .9), x: (W - w) / 2, y: (H - h) / 2, w, h});
   }
   save(await p.write({outputType: 'blob'}), base(f) + '.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'); }},
 {name: 'Text to PDF', help: 'A .txt file (UTF-8, Hindi too) to A4 PDF. Pages are images, so text is not selectable.', accept: '.txt,text/plain', run: async ([f]) => {
   const m = canvas(1, 1).getContext('2d'); m.font = '24px sans-serif';
   const lines = [];
   for (const para of (await f.text()).replace(/\t/g, '    ').split(/\r?\n/)) {
     let line = '';
     for (const word of para.split(/(\s+)/)) {
       if (m.measureText(line + word).width <= 1090) { line += word; continue; }
       if (line.trim()) lines.push(line);
       line = '';
       for (const ch of word) { if (m.measureText(line + ch).width > 1090) { lines.push(line); line = ''; } line += ch; }
     }
     lines.push(line);
   }
   const out = await PDFDocument.create();
   for (let i = 0; i < lines.length; i += 46) {
     const c = canvas(1190, 1684), x = c.getContext('2d');
     x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000'; x.font = '24px sans-serif';
     lines.slice(i, i + 46).forEach((l, n) => x.fillText(l, 50, 80 + n * 34));
     const img = await out.embedPng(await blobBytes(c, 'image/png'));
     out.addPage([595, 842]).drawImage(img, {x: 0, y: 0, width: 595, height: 842});
   }
   save(await out.save(), base(f) + '.pdf'); }},
 {name: 'Enhance PDF', help: 'Brightness, contrast and grayscale for scans. Output pages are images.', opts: '<label>Brightness % <input id="bright" type="number" value="105" min="50" max="200"></label><label>Contrast % <input id="contrast" type="number" value="130" min="50" max="250"></label><label>Colour <select id="tone"><option value="">Keep</option><option value="grayscale(1)">Grayscale</option></select></label>', run: async ([f]) => {
   const v = await view(f), out = await PDFDocument.create();
   for (let i = 1; i <= v.numPages; i++) {
     const {c, vp} = await render(v, i, 2), d = canvas(c.width, c.height), x = d.getContext('2d');
     filterImage(x, c);
     const img = await out.embedJpg(await blobBytes(d, 'image/jpeg', .88)), w = vp.width / 2, h = vp.height / 2;
     out.addPage([w, h]).drawImage(img, {x: 0, y: 0, width: w, height: h});
   }
   save(await out.save(), base(f) + '-enhanced.pdf'); }},
 {name: 'Resize Pages', help: 'Fit every page onto A4, Letter or Legal. Links and form fields are not kept.', opts: '<label>Size <select id="paper"><option value="595,842">A4</option><option value="612,792">Letter</option><option value="612,1008">Legal</option></select></label>', run: async ([f]) => {
   const v = await view(f), out = await PDFDocument.create(), [W, H] = $('paper').value.split(',').map(Number);
   for (let i = 1; i <= v.numPages; i++) {
     // embed the original page so text stays selectable
     const src = await load(f), page = src.getPage(i - 1), vp = (await v.getPage(i)).getViewport({scale: 1});
     const emb = await out.embedPage(page), turn = page.getRotation().angle % 360;
     const k = Math.min(W / vp.width, H / vp.height), x = (W - vp.width * k) / 2, y = (H - vp.height * k) / 2, w = emb.width * k, h = emb.height * k;
     const at = turn === 90 ? [x, y + w] : turn === 180 ? [x + w, y + h] : turn === 270 ? [x + h, y] : [x, y];
     out.addPage([W, H]).drawPage(emb, {x: at[0], y: at[1], width: w, height: h, rotate: degrees(-turn)});
   }
   save(await out.save(), base(f) + '-resized.pdf'); }},
 {name: 'Image Watermark', help: 'Choose the PDF, then a logo image below. It is added faded on every page.', opts: '<label>Logo image <input id="wmimg" type="file" accept="image/*"></label>', run: async ([f]) => {
   const file = $('wmimg').files[0];
   if (!file) throw Error('Choose a logo image');
   const b = await createImageBitmap(file), c = canvas(b.width, b.height);
   c.getContext('2d').drawImage(b, 0, 0);
   await stampAll(f, (d, p, vp) => { const w = vp.width * .5, h = w * c.height / c.width;
     return stamp(d, p, vp, c, (vp.width - w) / 2, (vp.height - h) / 2, w, h, .25); }); }},
 {name: 'Scan to PDF', help: 'Take photos or choose images, adjust, and save as one PDF.', multi: true, accept: 'image/*', opts: '<label>Brightness % <input id="bright" type="number" value="105" min="50" max="200"></label><label>Contrast % <input id="contrast" type="number" value="130" min="50" max="250"></label><label>Colour <select id="tone"><option value="">Keep</option><option value="grayscale(1)">Grayscale</option></select></label>', run: async () => {
   const out = await PDFDocument.create();
   for (const f of files) {
     const b = await createImageBitmap(f), k = Math.min(1, 2400 / Math.max(b.width, b.height)), c = canvas(b.width * k, b.height * k), x = c.getContext('2d');
     x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); filterImage(x, b, c.width, c.height);
     const img = await out.embedJpg(await blobBytes(c, 'image/jpeg', .88)), w = 595, h = w * c.height / c.width;
     out.addPage([w, h]).drawImage(img, {x: 0, y: 0, width: w, height: h});
   }
   save(await out.save(), 'scan.pdf'); }}
];

// Helpers for converters
const loaded = {};
const lib = src => loaded[src] ||= new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = src; s.onload = ok;
  s.onerror = () => { delete loaded[src]; no(Error('Could not load ' + src)); }; document.head.append(s);
});
// Pages -> rows (top to bottom) -> cells (left to right)
async function textRows(f) {
  const v = await view(f), out = [];
  for (let n = 1; n <= v.numPages; n++) {
    const page = await v.getPage(n), vp = page.getViewport({scale: 1}), rows = [];
    const items = (await page.getTextContent()).items.filter(i => i.str.trim()).map(i => {
      const m = pdfjsLib.Util.transform(vp.transform, i.transform); return {str: i.str, x: m[4], y: m[5]};
    }).sort((a, b) => a.y - b.y || a.x - b.x);
    for (const i of items) { const r = rows.at(-1); r && Math.abs(r[0].y - i.y) < 3 ? r.push(i) : rows.push([i]); }
    out.push(rows.map(r => r.sort((a, b) => a.x - b.x)));
  }
  if (!out.flat().length) throw Error('No selectable text found. Scanned PDFs need OCR, which is not included.');
  return out;
}
function xlsx(rows) {
  const esc = s => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const head = '<?xml version="1.0" encoding="UTF-8"?>', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const zip = new JSZip();
  zip.file('[Content_Types].xml', head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  zip.file('_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets><sheet name="PDF" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
  // all cells stay text, so account numbers and leading zeros are not altered
  zip.file('xl/worksheets/sheet1.xml', head + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    rows.map(r => '<row>' + r.map(c => `<c t="inlineStr"><is><t xml:space="preserve">${esc(c)}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>');
  return zip.generateAsync({type: 'blob'});
}
function filterImage(x, src, w = x.canvas.width, h = x.canvas.height) {
  if (!('filter' in x)) throw Error('This browser cannot apply image adjustments. Use Chrome or Edge.');
  x.filter = `brightness(${+$('bright').value || 100}%) contrast(${+$('contrast').value || 100}%) ${$('tone').value}`;
  x.drawImage(src, 0, 0, w, h); x.filter = 'none';
}

// Editor. Edits are stored in page points (top-left origin).
let S = 1.5, redo = [];
let ed = null, drag = null;
async function openEditor(f) {
  ed = null; selected = null; redo = []; $('editor').hidden = true;
  ed = {file: f, doc: await view(f), n: 1, edits: []};
  $('editor').hidden = false; await show();
}
async function show() {
  const {c, vp, page} = await render(ed.doc, ed.n, S);
  const t = await page.getTextContent();
  closeInput();
  const fontName = id => { try { return page.commonObjs.get(id).name || ''; } catch { return ''; } };
  ed.items = t.items.filter(i => i.str.trim()).map(i => {
    const m = pdfjsLib.Util.transform(vp.transform, i.transform), size = Math.hypot(m[2], m[3]) / S;
    const name = fontName(i.fontName);
    return {key: ed.n + ':' + m[4] + ':' + m[5], str: i.str, family: t.styles[i.fontName]?.fontFamily || 'sans-serif',
      weight: (/italic|oblique/i.test(name) ? 'italic ' : '') + (/bold|black/i.test(name) ? 'bold' : ''), x: m[4] / S, y: m[5] / S - size, w: i.width, h: size * 1.25, size};
  });
  for (const el of [$('base'), $('over')]) { el.width = c.width; el.height = c.height; }
  $('base').getContext('2d').drawImage(c, 0, 0);
  $('pageNo').textContent = `${ed.n} / ${ed.doc.numPages}`;
  paint();
}
function drawEdit(x, e) {
  if (e.type === 'text') x.drawImage(e.img.c, e.x, e.y, e.img.w, e.img.h);
  else if (e.type === 'black') { x.fillStyle = '#000'; x.fillRect(e.x, e.y, e.w, e.h); }
  else if (e.type === 'high') { x.fillStyle = 'rgba(255,230,0,.4)'; x.fillRect(e.x, e.y, e.w, e.h); }
  else if (e.type === 'box' || e.type === 'oval') { x.strokeStyle = e.color; x.lineWidth = 2; x.beginPath();
    e.type === 'box' ? x.rect(e.x, e.y, e.w, e.h) : x.ellipse(e.x + e.w / 2, e.y + e.h / 2, e.w / 2, e.h / 2, 0, 0, 7); x.stroke(); }
  else if (e.type === 'white') { x.fillStyle = '#fff'; x.fillRect(e.x, e.y, e.w, e.h); }
  else { x.strokeStyle = e.color; x.lineWidth = 2; x.lineCap = x.lineJoin = 'round'; x.beginPath();
    e.pts.forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b)); x.stroke(); }
}
function paint(extra) {
  const x = $('over').getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, x.canvas.width, x.canvas.height); x.setTransform(S, 0, 0, S, 0, 0);
  ed.edits.filter(e => e.page === ed.n).concat(extra || []).forEach(e => drawEdit(x, e));
  if (selected && selected.page === ed.n && ed.edits.includes(selected)) {
    x.save(); x.strokeStyle = '#0f766e'; x.lineWidth = 1; x.setLineDash([4, 3]);
    x.strokeRect(selected.x - 2, selected.y - 2, selected.img.w + 4, selected.img.h + 4); x.restore();
  }
}
const point = ev => { const r = $('over').getBoundingClientRect(); return [(ev.clientX - r.left) / S, (ev.clientY - r.top) / S]; };
const rect = (a, b, type = 'white') => ({color: $('color').value, type, page: ed.n, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1])});
let finish = null, selected = null;
function newText(x, y, color, size) {
  const doc = ed, page = ed.n, box = document.createElement('input');
  box.id = 'inline'; box.placeholder = 'Type, then Enter';
  Object.assign(box.style, {left: x * S + 'px', top: (y - size * .75) * S + 'px', width: '220px', font: `${size * S}px sans-serif`, color});
  $('stage').append(box); box.focus();
  finish = cancel => {
    finish = null; const str = box.value; box.remove();
    if (cancel || !str || ed !== doc) return;
    const img = textImage(str, size, color, $('font').value, $('style').value);
    selected = {type: 'text', free: true, str, size, color, page, x, y: y - img.h / 2, img};
    ed.edits.push(selected); paint();
  };
  box.onkeydown = e => { if (e.key === 'Enter') finish?.(); if (e.key === 'Escape') finish?.(true); };
  box.onblur = () => finish?.();
}
function restyle() {
  if (!selected) return;
  const size = +$('size').value || selected.size;
  if (selected.image) { const w = size * 10; selected.img = {...selected.img, w, h: w * selected.img.c.height / selected.img.c.width}; }
  else { selected.size = size; selected.color = $('color').value; selected.img = textImage(selected.str, size, selected.color, $('font').value, $('style').value); }
  paint();
}
$('size').oninput = $('color').oninput = $('font').onchange = $('style').onchange = restyle;
$('remove').onclick = () => { if (!selected) return; ed.edits = ed.edits.filter(e => e !== selected); selected = null; paint(); };
$('mode').onchange = () => { closeInput(); selected = null; if (ed) paint(); };
function closeInput() { finish?.(); }
// Type directly on top of the clicked line
function editLine(i, color) {
  closeInput();
  const page = ed.n, doc = ed, old = ed.edits.find(e => e.key === i.key && e.type === 'text');
  const white = ed.edits.find(e => e.key === i.key && e.type === 'white');
  const start = old ? old.str : white ? '' : i.str;
  const box = document.createElement('input');
  box.id = 'inline'; box.value = start;
  Object.assign(box.style, {left: i.x * S + 'px', top: i.y * S + 'px', width: Math.max(i.w * S + 40, 80) + 'px', height: i.h * S + 'px',
    font: `${i.weight} ${i.size * S}px ${i.family}`, color});
  $('stage').append(box); box.focus();
  finish = (cancel) => {
    finish = null; const s = box.value; box.remove();
    if (cancel || s === start || ed !== doc) return;
    ed.edits = ed.edits.filter(e => e.key !== i.key);
    const group = i.key + ':' + Date.now(), common = {group, key: i.key, page};
    ed.edits.push({...common, type: 'white', x: i.x, y: i.y, w: i.w, h: i.h});
    if (s) { const img = textImage(s, i.size, color, i.family, i.weight);
      ed.edits.push({...common, type: 'text', str: s, x: i.x - 2 / 3, y: i.y + i.size - img.h / 2 - i.size * .35, img}); }
    paint();
  };
  box.onkeydown = e => { if (e.key === 'Enter') finish?.(); if (e.key === 'Escape') finish?.(true); };
  box.onblur = () => finish?.();
}
$('over').onpointerdown = ev => {
  redo = [];
  const [x, y] = point(ev), mode = $('mode').value, color = $('color').value, size = +$('size').value || 14;
  if (mode === 'text') {
    ev.preventDefault();
    if (finish) { closeInput(); return; }
    const hit = [...ed.edits].reverse().find(e => e.free && e.page === ed.n && x >= e.x - 6 && x <= e.x + e.img.w + 6 && y >= e.y - 6 && y <= e.y + e.img.h + 6);
    if (hit) { selected = hit; drag = {move: hit, dx: x - hit.x, dy: y - hit.y}; $('over').setPointerCapture(ev.pointerId); }
    else if (selected) selected = null;
    else newText(x, y, color, size);
    paint();
  } else if (mode === 'replace') {
    const i = ed.items.find(i => x >= i.x && x <= i.x + i.w && y >= i.y && y <= i.y + i.h);
    if (!i) return void ($('status').textContent = 'Tap directly on a line of text.');
    ev.preventDefault();
    editLine(i, color);
  } else {
    $('over').setPointerCapture(ev.pointerId);
    drag = mode === 'draw' ? {type: 'draw', page: ed.n, color, pts: [[x, y]]} : {start: [x, y], kind: mode};
  }
};
$('over').onpointermove = ev => {
  if (!drag) return;
  if (drag.move) { const [x, y] = point(ev); drag.move.x = x - drag.dx; drag.move.y = y - drag.dy; paint(); return; }
  if (drag.pts) { drag.pts.push(point(ev)); paint(drag); } else paint(rect(drag.start, point(ev), drag.kind));
};
$('over').onpointerup = ev => { if (!drag) return; if (drag.move) { drag = null; return; } ed.edits.push(drag.pts ? drag : rect(drag.start, point(ev), drag.kind)); drag = null; paint(); };
$('over').onpointercancel = () => { drag = null; paint(); };
$('undo').onclick = () => { closeInput(); const e = ed.edits.pop(); if (!e) return;
  const batch = e.group ? [...ed.edits.filter(a => a.group === e.group), e] : [e];
  ed.edits = ed.edits.filter(a => !batch.includes(a)); redo.push(batch); selected = null; paint(); };
$('redo').onclick = () => { closeInput(); const b = redo.pop(); if (b) { ed.edits.push(...b); paint(); } };
const zoom = d => { if (!ed) return; closeInput(); S = Math.min(3, Math.max(.75, S + d)); guard(show); };
$('zin').onclick = () => zoom(.25); $('zout').onclick = () => zoom(-.25);
$('full').onclick = () => document.body.classList.toggle('full');
$('picture').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file || !ed) return;
  await guard(async () => {
    const b = await createImageBitmap(file), k = Math.min(1, 1600 / b.width), c = canvas(b.width * k, b.height * k);
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    const w = 150, img = {c, w, h: w * c.height / c.width};
    $('mode').value = 'text'; selected = {type: 'text', free: true, image: true, size: w, page: ed.n, x: 60, y: 60, img};
    ed.edits.push(selected); redo = []; paint();
    return 'Drag the image to move it. Change Size to resize.';
  });
};
$('prev').onclick = () => { closeInput(); if (ed.n > 1) { ed.n--; show(); } };
$('next').onclick = () => { closeInput(); if (ed.n < ed.doc.numPages) { ed.n++; show(); } };
async function exportRedacted() {
  if (!ed.edits.length) throw Error('Draw at least one black box first');
  const out = await PDFDocument.create();
  for (let n = 1; n <= ed.doc.numPages; n++) {
    const {c, vp} = await render(ed.doc, n, 2), x = c.getContext('2d');
    x.save(); x.scale(2, 2); ed.edits.filter(e => e.page === n).forEach(e => drawEdit(x, e)); x.restore();
    const img = await out.embedJpg(await blobBytes(c, 'image/jpeg', .9)), w = vp.width / 2, h = vp.height / 2;
    out.addPage([w, h]).drawImage(img, {x: 0, y: 0, width: w, height: h});
  }
  save(await out.save(), base(ed.file) + '-redacted.pdf');
}
async function exportEdits() {
  closeInput();
  await stampAll(ed.file, async (doc, page, vp, i) => {
    const list = ed.edits.filter(e => e.page === i + 1);
    if (!list.length) return;
    const c = canvas(vp.width * 3, vp.height * 3), x = c.getContext('2d');
    x.scale(3, 3); list.forEach(e => drawEdit(x, e));
    await stamp(doc, page, vp, c, 0, 0, vp.width, vp.height);
  });
}

// Previews
let order = [], dragged = null, version = 0;
async function preview() {
  const v = ++version, found = [];
  order = []; $('thumbs').replaceChildren();
  if (!tool || tool.editor) return;
  const old = new Map();
  for (const f of files) {
    if (f.type.startsWith('image/')) { const c = await createImageBitmap(f), t = canvas(160, 160 * c.height / c.width); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height); found.push({f, i: 0, rot: 0, c: t}); continue; }
    const d = await view(f);
    for (let n = 1; n <= d.numPages; n++) {
      if (v !== version) return;
      const w = (await d.getPage(n)).getViewport({scale: 1}).width;
      found.push({f, i: n - 1, rot: 0, c: (await render(d, n, 160 / w)).c});
    }
  }
  if (v !== version) return;
  order = found; grid();
}
function move(from, to) { if (to < 0 || to >= order.length) return; order.splice(to, 0, ...order.splice(from, 1)); grid(); }
function grid() {
  $('thumbs').replaceChildren(...order.map((o, k) => {
    const d = document.createElement('figure'), cap = document.createElement('figcaption');
    cap.textContent = `${k + 1}. ${o.f.name} (p${o.i + 1})`;
    o.c.style.transform = `rotate(${o.rot}deg)`; d.append(o.c, cap);
    if (tool.organise) {
      d.draggable = true;
      d.ondragstart = e => { dragged = k; e.dataTransfer.setData('text/plain', k); };
      d.ondragover = e => e.preventDefault();
      d.ondrop = e => { e.preventDefault(); if (dragged !== null) move(dragged, k); dragged = null; };
      const bar = document.createElement('div');
      for (const [label, title, fn] of [['←', 'Move earlier', () => move(k, k - 1)], ['→', 'Move later', () => move(k, k + 1)],
          ['⟳', 'Rotate', () => { o.rot = (o.rot + 90) % 360; grid(); }], ['✕', 'Remove', () => { order.splice(k, 1); grid(); }]]) {
        const b = document.createElement('button'); b.textContent = label; b.title = title; b.onclick = fn; bar.append(b);
      }
      d.append(bar);
    }
    return d;
  }));
}

// UI
function list() {
  $('list').replaceChildren(...files.map((f, i) => {
    const li = document.createElement('li'); li.textContent = f.name;
    for (const [label, fn] of [['↑', () => i && files.splice(i - 1, 0, ...files.splice(i, 1))], ['✕', () => files.splice(i, 1)]]) {
      const b = document.createElement('button'); b.textContent = label; b.onclick = () => { fn(); list(); if (tool.editor && !files.length) { closeInput(); ed = null; $('editor').hidden = true; } guard(preview); }; li.append(b);
    }
    return li;
  }));
}
function open(t) {
  tool = t; files = []; ed = null; if (!t) document.body.classList.remove('full', 'redact'); order = []; version++; $('thumbs').replaceChildren(); list();
  $('dash').hidden = !!t; $('work').hidden = !t;
  if (!t) return;
  $('title').textContent = t.name; $('help').textContent = t.help; $('opts').innerHTML = t.opts || '';
  Object.assign($('file'), {value: '', multiple: !!t.multi, accept: t.accept || '.pdf,application/pdf'});
  $('editor').hidden = true; $('status').textContent = '';
  document.body.classList.remove('full'); document.body.classList.toggle('redact', !!t.redact);
  $('mode').value = t.redact ? 'black' : 'replace'; selected = null;
}
async function guard(fn) {
  $('status').textContent = 'Working...'; $('run').disabled = true;
  try { const msg = await fn(); $('status').textContent = typeof msg === 'string' ? msg : 'Ready.'; }
  catch (e) { $('status').textContent = /encrypt|password/i.test(e.message) ? 'Password-protected PDFs are not supported.' : 'Error: ' + e.message; }
  $('run').disabled = false;
}
function add(chosen) {
  if (!chosen.length) return;
  files = tool.multi ? files.concat(chosen) : [chosen[0]]; list();
  guard(tool.editor ? () => openEditor(files[0]) : preview).then(async () => {
    if (tool?.info && files[0]) try { $('status').textContent = await tool.info(files[0]); } catch {}
  });
}
$('file').onchange = e => { add([...e.target.files]); e.target.value = ''; };
$('drop').ondragover = e => e.preventDefault();
$('drop').ondrop = e => { e.preventDefault(); add([...e.dataTransfer.files]); };
$('run').onclick = () => guard(async () => {
  if (tool.editor) { if (!ed) throw Error('Choose a file first'); await (tool.redact ? exportRedacted() : exportEdits()); }
  else { if (!files.length) throw Error('Choose a file first'); return await tool.run(files); }
});
$('home').onclick = () => open(null);
// Dashboard
const META = {
 'PDF Text Editor': ['✏️', 'PDF Editor'], 'Merge PDF': ['🧩', 'Organize PDF'], 'Split PDF': ['✂️', 'Organize PDF'],
 'Extract / Reorder': ['🔀', 'Organize PDF'], 'Delete Pages': ['🗑️', 'Organize PDF'], 'Rotate PDF': ['🔄', 'Organize PDF'],
 'Crop PDF': ['📐', 'Organize PDF'], 'Image to PDF': ['🖼️', 'Convert Files'], 'PDF to JPG': ['📷', 'Convert Files'],
 'PDF to PNG': ['🌄', 'Convert Files'], 'PDF to Text': ['📝', 'Convert Files'], 'Compress PDF': ['🗜️', 'Enhance Documents'],
 'Watermark': ['💧', 'Enhance Documents'], 'Page Numbers': ['🔢', 'Enhance Documents'], 'Flatten PDF': ['📄', 'PDF Security'],
 'Remove Metadata': ['🛡️', 'PDF Security'], 'Redact PDF': ['⬛', 'PDF Security'], 'PDF to Word': ['📘', 'Convert Files'],
 'PDF to Excel': ['📊', 'Convert Files'], 'PDF to PowerPoint': ['📽️', 'Convert Files'], 'Text to PDF': ['🔤', 'Convert Files'],
 'Enhance PDF': ['✨', 'Enhance Documents'], 'Resize Pages': ['📏', 'Organize PDF'], 'Image Watermark': ['🏷️', 'Enhance Documents'], 'Scan to PDF': ['📸', 'Convert Files']
};
const POPULAR = ['PDF Text Editor', 'Merge PDF', 'Compress PDF', 'Image to PDF'];
// Only tool names are stored, never documents
const store = {
  get(k) { try { const v = JSON.parse(localStorage.getItem(k)); return Array.isArray(v) ? v : []; } catch { return []; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
let category = '';
function card(t) {
  const wrap = document.createElement('div'); wrap.className = 'tile';
  const b = document.createElement('button'); b.className = 'card';
  b.innerHTML = `<i>${META[t.name][0]}</i><b>${t.name}</b><small>${t.help}</small>`;
  b.onclick = () => { store.set('recent', [t.name, ...store.get('recent').filter(n => n !== t.name)].slice(0, 4)); open(t); };
  const star = document.createElement('button'), on = store.get('fav').includes(t.name);
  star.className = 'star'; star.textContent = on ? '★' : '☆'; star.setAttribute('aria-label', 'Favourite ' + t.name);
  star.onclick = () => { store.set('fav', on ? store.get('fav').filter(n => n !== t.name) : [...store.get('fav'), t.name]); dashboard(); };
  wrap.append(b, star); return wrap;
}
function dashboard() {
  const q = $('search').value.trim().toLowerCase();
  const named = names => names.map(n => TOOLS.find(t => t.name === n)).filter(Boolean);
  const groups = q ? [['Results', TOOLS.filter(t => (t.name + ' ' + t.help).toLowerCase().includes(q))]]
    : category ? [[category, TOOLS.filter(t => META[t.name][1] === category)]]
    : [['Favourites', named(store.get('fav'))], ['Recently used tools', named(store.get('recent'))], ['Popular tools', named(POPULAR)], ['All tools', TOOLS]];
  $('sections').replaceChildren(...groups.filter(g => g[1].length || q).flatMap(([title, list]) => {
    const h = document.createElement('h2'), g = document.createElement('div');
    h.textContent = list.length ? title : 'No tool found'; g.className = 'grid'; g.append(...list.map(card)); return [h, g];
  }));
}
function go(c) {
  category = c; $('search').value = ''; open(null); dashboard(); document.body.classList.remove('nav');
  [...$('side').children].forEach(b => b.classList.toggle('on', b.dataset.c === c));
}
for (const [label, c] of [['🏠 Home', ''], ['✏️ PDF Editor', 'PDF Editor'], ['🔁 Convert Files', 'Convert Files'], ['🗂️ Organize PDF', 'Organize PDF'], ['🔒 PDF Security', 'PDF Security'], ['✨ Enhance Documents', 'Enhance Documents']]) {
  const b = document.createElement('button'); b.textContent = label; b.dataset.c = c; b.onclick = () => go(c); $('side').append(b);
}
const wipe = document.createElement('button'); wipe.textContent = '🧹 Clear history';
wipe.onclick = () => { store.set('recent', []); store.set('fav', []); go(''); }; $('side').append(wipe);
$('home').onclick = () => go('');
$('search').oninput = () => { open(null); dashboard(); };
$('menu').onclick = () => document.body.classList.toggle(innerWidth > 800 ? 'slim' : 'nav');
const setTheme = d => { document.documentElement.dataset.theme = d ? 'dark' : 'light'; };
setTheme(store.get('theme')[0] ? store.get('theme')[0] === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
$('theme').onclick = () => { const d = document.documentElement.dataset.theme !== 'dark'; setTheme(d); store.set('theme', [d ? 'dark' : 'light']); };
go('');

// Safe updates: a new version waits until the user accepts it
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  let asked = false;
  navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).then(reg => {
    const offer = w => { $('update').hidden = false; $('reload').onclick = () => { asked = true; w.postMessage('skip'); }; };
    if (reg.waiting && had) offer(reg.waiting);
    reg.onupdatefound = () => { const w = reg.installing; w.onstatechange = () => { if (w.state === 'installed' && had) offer(w); }; };
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (asked) location.reload(); });
}

// Install button
let installEvent = null;
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('install').hidden = true;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; });
addEventListener('appinstalled', () => { $('install').hidden = true; });
$('install').onclick = async () => {
  if (installEvent) { const e = installEvent; installEvent = null; await e.prompt(); return; }
  alert(/iphone|ipad/i.test(navigator.userAgent)
    ? 'iPhone/iPad: Safari > Share > Add to Home Screen'
    : 'Chrome: menu (3 dots) > Cast, save and share > Install page as app. Mac Safari: File > Add to Dock. If already installed, open PDFZEN from your apps.');
};
