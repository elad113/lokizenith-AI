/**
 * Server-side file extraction for Lokizenith file analysis (BUI-33).
 * Pure Node (zlib) — no new dependencies. Handles DOCX/ODT, XLSX/ODS, PPTX, ZIP, CSV/TSV, JSON, code and text.
 * Tables are kept as Markdown tables so the model sees rows/columns, not a word soup.
 */
import zlib from 'zlib';
import crypto from 'crypto';

export interface ExtractedFile {
  name: string;
  text: string;
  kindLabel: string;
  language?: string;
  pages?: number;
  sheets?: string[];
  truncated?: boolean;
  hash: string;
  ms: number;
}

const MAX_TEXT = 1_500_000;

export function sha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function unzipBuffer(buf: Buffer, want?: (name: string) => boolean, maxEntryBytes = 40 * 1024 * 1024): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return out;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const rawSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (want && !want(name)) { out.set(name, Buffer.alloc(0)); continue; }
    if (rawSize > maxEntryBytes || localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) continue;
    const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const comp = buf.subarray(dataStart, dataStart + compSize);
    try {
      if (method === 0) out.set(name, Buffer.from(comp));
      else if (method === 8) out.set(name, zlib.inflateRawSync(comp));
    } catch { /* skip corrupt entry */ }
  }
  return out;
}

export function decodeXml(s: string): string {
  return String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function cellText(s: string): string {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
}

export function markdownTable(rows: string[][], maxRows = 3000): string {
  const clean = rows.filter((r) => r.some((c) => String(c || '').trim()));
  if (!clean.length) return '';
  const width = Math.min(60, Math.max(...clean.map((r) => r.length), 1));
  const norm = clean.slice(0, maxRows + 1).map((r) => {
    const x = r.slice(0, width).map(cellText);
    while (x.length < width) x.push('');
    return x;
  });
  const lines = ['| ' + norm[0].join(' | ') + ' |', '|' + norm[0].map(() => ' --- ').join('|') + '|', ...norm.slice(1).map((r) => '| ' + r.join(' | ') + ' |')];
  if (clean.length > maxRows + 1) lines.push(`\n[${clean.length - 1} data rows total — first ${maxRows} shown]`);
  return lines.join('\n');
}

export function parseCsv(text: string): string[][] {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const delim = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t'
    : (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
      continue;
    }
    if (ch === '"') { q = true; continue; }
    if (ch === delim) { row.push(cur); cur = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
      if (rows.length > 20000) break;
      continue;
    }
    cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

function docxToMarkdown(xml: string): string {
  const body = xml.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n');
  const out: string[] = [];
  const blockRe = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g;
  const paraText = (p: string) => decodeXml((p.match(/<w:t[^>]*>[^<]*<\/w:t>|\t|\n/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(body))) {
    const blk = m[0];
    if (blk.startsWith('<w:tbl>')) {
      const rows: string[][] = [];
      for (const tr of blk.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []) {
        rows.push((tr.match(/<w:tc>[\s\S]*?<\/w:tc>|<w:tc [\s\S]*?<\/w:tc>/g) || []).map((tc) => (tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(paraText).join(' ')));
      }
      const t = markdownTable(rows, 500);
      if (t) out.push(t);
      continue;
    }
    const txt = paraText(blk).trim();
    if (!txt) continue;
    const style = /<w:pStyle w:val="([^"]+)"/.exec(blk)?.[1] || '';
    const h = /^(Heading|heading|Title|כותרת)\s*(\d)?/.exec(style);
    if (h) out.push('#'.repeat(Math.min(6, Number(h[2] || 1))) + ' ' + txt);
    else if (/<w:numPr>/.test(blk)) out.push('- ' + txt);
    else out.push(txt);
  }
  return out.join('\n\n');
}

function colIndex(ref: string): number {
  const letters = /^([A-Z]+)/.exec(ref || '')?.[1] || '';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

function xlsxToMarkdown(zip: Map<string, Buffer>, maxRowsPerSheet = 3000): { text: string; sheets: string[] } {
  const str = (k: string) => (zip.get(k) || Buffer.alloc(0)).toString('utf8');
  const shared: string[] = [];
  for (const si of str('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>|<si [\s\S]*?<\/si>/g) || []) {
    shared.push(decodeXml((si.match(/<t[^>]*>[^<]*<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
  }
  const wb = str('xl/workbook.xml');
  const rels = str('xl/_rels/workbook.xml.rels');
  const relMap = new Map<string, string>();
  for (const r of rels.match(/<Relationship [^>]+>/g) || []) {
    const id = /Id="([^"]+)"/.exec(r)?.[1];
    const target = /Target="([^"]+)"/.exec(r)?.[1];
    if (id && target) relMap.set(id, target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }
  const sheets: Array<{ name: string; path: string }> = [];
  for (const s of wb.match(/<sheet [^>]+>/g) || []) {
    const name = decodeXml(/name="([^"]+)"/.exec(s)?.[1] || 'Sheet');
    const rid = /r:id="([^"]+)"/.exec(s)?.[1] || '';
    const target = relMap.get(rid);
    if (target) sheets.push({ name, path: 'xl/' + target });
  }
  if (!sheets.length) {
    for (const k of [...zip.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()) sheets.push({ name: k.replace(/^.*\//, '').replace('.xml', ''), path: k });
  }
  const parts: string[] = [];
  for (const sh of sheets.slice(0, 20)) {
    const xml = str(sh.path);
    const rows: string[][] = [];
    for (const row of xml.match(/<row[ >][\s\S]*?<\/row>/g) || []) {
      const cells: string[] = [];
      for (const c of row.match(/<c [^>]*\/>|<c [^>]*>[\s\S]*?<\/c>/g) || []) {
        const attrs = /<c ([^>]*)/.exec(c)?.[1] || '';
        const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1] || '';
        const t = /\bt="(\w+)"/.exec(attrs)?.[1] || '';
        let v = '';
        if (t === 's') v = shared[Number(/<v>(\d+)<\/v>/.exec(c)?.[1])] ?? '';
        else if (t === 'inlineStr') v = decodeXml((c.match(/<t[^>]*>[^<]*<\/t>/g) || []).map((x) => x.replace(/<[^>]+>/g, '')).join(''));
        else v = decodeXml(/<v>([^<]*)<\/v>/.exec(c)?.[1] || '');
        const formula = /<f[^>]*>([^<]*)<\/f>/.exec(c)?.[1];
        if (formula && v) v = `${v}`;
        const idx = ref ? colIndex(ref) : cells.length;
        while (cells.length < idx) cells.push('');
        cells[idx] = v;
      }
      rows.push(cells);
      if (rows.length > maxRowsPerSheet + 1) break;
    }
    const table = markdownTable(rows, maxRowsPerSheet);
    parts.push(`## Sheet: ${sh.name}${rows.length ? ` (${Math.max(0, rows.length - 1)} data rows)` : ''}\n\n${table || '_(empty sheet)_'}`);
  }
  return { text: parts.join('\n\n'), sheets: sheets.map((s) => s.name) };
}

function pptxToMarkdown(zip: Map<string, Buffer>): { text: string; pages: number } {
  const slides = [...zip.keys()].filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  const out: string[] = [];
  slides.forEach((k, i) => {
    const xml = zip.get(k)!.toString('utf8');
    const paras = (xml.match(/<a:p>[\s\S]*?<\/a:p>/g) || []).map((p) => decodeXml((p.match(/<a:t>[^<]*<\/a:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''))).filter((t) => t.trim());
    const notesKey = `ppt/notesSlides/notesSlide${/(\d+)\.xml$/.exec(k)![1]}.xml`;
    const notes = zip.get(notesKey) ? decodeXml((zip.get(notesKey)!.toString('utf8').match(/<a:t>[^<]*<\/a:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(' ')) : '';
    out.push(`## Slide ${i + 1}${paras[0] ? ': ' + paras[0] : ''}\n` + paras.slice(1).map((p) => '- ' + p).join('\n') + (notes.trim() ? `\n> Speaker notes: ${notes.trim()}` : ''));
  });
  return { text: out.join('\n\n'), pages: slides.length };
}

function odfToText(zip: Map<string, Buffer>): string {
  const xml = (zip.get('content.xml') || Buffer.alloc(0)).toString('utf8');
  return decodeXml(xml.replace(/<text:tab\/>/g, '\t').replace(/<\/text:p>|<\/text:h>|<table:table-row[^>]*>/g, '\n').replace(/<\/table:table-cell>/g, ' | ').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
}

const CODE_LANG: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx', py: 'python', java: 'java', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp', go: 'go', rs: 'rust', rb: 'ruby', php: 'php', sql: 'sql', sh: 'bash', bash: 'bash', ps1: 'powershell', html: 'html', htm: 'html', css: 'css', scss: 'scss', xml: 'xml', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini', kt: 'kotlin', swift: 'swift', dart: 'dart', lua: 'lua', r: 'r', m: 'matlab', lsl: 'lsl', vue: 'vue', svelte: 'svelte', scala: 'scala', pl: 'perl', ex: 'elixir', hs: 'haskell', json: 'json', ipynb: 'json', dockerfile: 'dockerfile', makefile: 'makefile', gradle: 'groovy', tex: 'latex',
};

export function detectCodeLanguage(name: string, text: string): string {
  const lower = String(name || '').toLowerCase();
  const base = lower.replace(/^.*\//, '');
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const ext = base.includes('.') ? base.split('.').pop()! : '';
  if (CODE_LANG[ext]) return CODE_LANG[ext];
  const t = String(text || '').slice(0, 4000);
  if (/^#!.*\b(bash|sh)\b/.test(t)) return 'bash';
  if (/^#!.*python/.test(t) || /^\s*(def |import \w+|from \w+ import)/m.test(t)) return 'python';
  if (/\bdefault\s*\{[\s\S]*state_entry\s*\(/.test(t) || /\bll[A-Z]\w+\(/.test(t)) return 'lsl';
  if (/^\s*(import|export) .* from ['"]/m.test(t) || /\bconst \w+ = \(/.test(t)) return 'javascript';
  if (/#include\s*<\w+/.test(t)) return 'cpp';
  if (/\bpublic\s+(static\s+)?class\b/.test(t)) return 'java';
  if (/^\s*package main\b/m.test(t)) return 'go';
  if (/\bfn main\s*\(\)/.test(t)) return 'rust';
  return '';
}

const TEXT_EXT = /\.(txt|md|markdown|rst|log|csv|tsv|json|ipynb|ya?ml|toml|ini|cfg|conf|env\.example|xml|html?|css|scss|svg|tex|srt|vtt|rtf|js|mjs|cjs|jsx|ts|tsx|py|java|c|h|cpp|cc|hpp|cs|go|rs|rb|php|sql|sh|bash|ps1|kt|swift|dart|lua|r|m|lsl|vue|svelte|scala|pl|ex|hs|gradle)$/i;

function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 4096);
  let bad = 0;
  for (let i = 0; i < n; i++) { const b = buf[i]; if (b === 0) return true; if (b < 9 || (b > 13 && b < 32)) bad++; }
  return n > 0 && bad / n > 0.1;
}

function textFileToMarkdown(name: string, raw: string): { text: string; kindLabel: string; language?: string } {
  const lower = name.toLowerCase();
  if (/\.(csv|tsv)$/.test(lower)) {
    const rows = parseCsv(raw);
    return { text: `${rows.length - 1} data rows × ${Math.max(...rows.slice(0, 50).map((r) => r.length), 0)} columns\n\n` + markdownTable(rows, 3000), kindLabel: 'spreadsheet' };
  }
  if (/\.ipynb$/.test(lower)) {
    try {
      const nb = JSON.parse(raw);
      const lang = nb?.metadata?.kernelspec?.language || 'python';
      const cells = (nb.cells || []).map((c: any, i: number) => {
        const src = Array.isArray(c.source) ? c.source.join('') : String(c.source || '');
        return c.cell_type === 'markdown' ? src : `\`\`\`${lang}\n# [cell ${i + 1}]\n${src}\n\`\`\``;
      });
      return { text: cells.join('\n\n'), kindLabel: 'notebook', language: lang };
    } catch { /* fall through */ }
  }
  if (/\.json$/.test(lower)) {
    try {
      const obj = JSON.parse(raw);
      const shape = Array.isArray(obj) ? `array[${obj.length}]` : obj && typeof obj === 'object' ? `object keys: ${Object.keys(obj).slice(0, 40).join(', ')}` : typeof obj;
      if (Array.isArray(obj) && obj.length && obj.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        const keys = [...new Set(obj.slice(0, 200).flatMap((x: any) => Object.keys(x)))].slice(0, 30);
        const rows = [keys, ...obj.slice(0, 2000).map((x: any) => keys.map((k) => (typeof x[k] === 'object' ? JSON.stringify(x[k]) : String(x[k] ?? ''))))];
        return { text: `JSON ${shape}\n\n` + markdownTable(rows, 2000), kindLabel: 'structured data', language: 'json' };
      }
      return { text: `JSON ${shape}\n\n\`\`\`json\n${JSON.stringify(obj, null, 2)}\n\`\`\``, kindLabel: 'structured data', language: 'json' };
    } catch { /* fall through */ }
  }
  if (/\.rtf$/.test(lower)) {
    return { text: raw.replace(/\\par[d]?/g, '\n').replace(/\{\\\*[^}]*\}/g, '').replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[a-z]+-?\d* ?/g, '').replace(/[{}]/g, '').trim(), kindLabel: 'document' };
  }
  if (/\.(srt|vtt)$/.test(lower)) {
    return { text: raw.replace(/^\d+\s*$/gm, '').replace(/^[\d:.,]+ --> [\d:.,]+.*$/gm, '').replace(/\n{2,}/g, '\n').trim(), kindLabel: 'transcript' };
  }
  const lang = detectCodeLanguage(name, raw);
  if (lang && !/\.(txt|md|markdown|log)$/.test(lower)) {
    const lines = raw.split('\n').length;
    return { text: `${lines} lines of ${lang}\n\n\`\`\`${lang}\n${raw}\n\`\`\``, kindLabel: 'source code', language: lang };
  }
  return { text: raw, kindLabel: /\.md|markdown$/.test(lower) ? 'markdown' : 'text' };
}


/** Minimal PDF text extraction: inflate FlateDecode streams, pull Tj/TJ strings. Scanned PDFs yield little text (client renders pages for OCR). */
export function pdfToText(buf: Buffer): { text: string; pages: number } {
  const pages = (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  const out: string[] = [];
  let i = 0;
  while (true) {
    const st = buf.indexOf('stream', i); if (st < 0) break;
    let start = st + 6; if (buf[start] === 13) start++; if (buf[start] === 10) start++;
    const en = buf.indexOf('endstream', start); if (en < 0) break;
    i = en + 9;
    let data: Buffer;
    try { data = zlib.inflateSync(buf.subarray(start, en)); } catch { try { data = zlib.inflateRawSync(buf.subarray(start, en)); } catch { continue; } }
    const t = data.toString('latin1');
    if (!/\b(Tj|TJ|BT)\b/.test(t)) continue;
    const parts: string[] = [];
    for (const m of t.matchAll(/\((?:\\.|[^\\()])*\)\s*(?:Tj|'|")|\[((?:\((?:\\.|[^\\()])*\)|[^\]])*)\]\s*TJ/g)) {
      const seg = m[0];
      for (const sm of seg.matchAll(/\((?:\\.|[^\\()])*\)/g)) {
        parts.push(sm[0].slice(1, -1).replace(/\\n/g,'\n').replace(/\\r/g,'').replace(/\\([()\\])/g,'$1').replace(/\\(\d{1,3})/g,(_,o)=>String.fromCharCode(parseInt(o,8))));
      }
      parts.push(' ');
    }
    const txt = parts.join('').replace(/[ \t]{2,}/g,' ').trim();
    if (txt) out.push(txt);
  }
  return { text: out.join('\n\n'), pages };
}

export function extractFileBuffer(name: string, mime: string, buf: Buffer): ExtractedFile {
  const t0 = Date.now();
  const lower = String(name || 'file').toLowerCase();
  const hash = sha256(buf);
  const done = (text: string, kindLabel: string, extra: Partial<ExtractedFile> = {}): ExtractedFile => {
    const truncated = text.length > MAX_TEXT;
    return { name, text: truncated ? text.slice(0, MAX_TEXT) : text, kindLabel, hash, ms: Date.now() - t0, truncated, ...extra };
  };
  if (/\.pdf$/.test(lower) || mime === 'application/pdf' || buf.subarray(0,5).toString() === '%PDF-') {
    const r = pdfToText(buf);
    return done(r.text, 'pdf', { pages: r.pages || undefined });
  }
  const isZip = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
  if (isZip && /\.(docx|docm|dotx)$/.test(lower)) {
    const z = unzipBuffer(buf, (n) => n === 'word/document.xml');
    return done(docxToMarkdown((z.get('word/document.xml') || Buffer.alloc(0)).toString('utf8')), 'document');
  }
  if (isZip && /\.(xlsx|xlsm|xltx)$/.test(lower)) {
    const z = unzipBuffer(buf, (n) => /^xl\/(sharedStrings|workbook)\.xml$|^xl\/_rels\/|^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    const r = xlsxToMarkdown(z);
    return done(r.text, 'spreadsheet', { sheets: r.sheets });
  }
  if (isZip && /\.(pptx|ppsx|potx)$/.test(lower)) {
    const z = unzipBuffer(buf, (n) => /^ppt\/(slides|notesSlides)\/\w+\d+\.xml$/.test(n));
    const r = pptxToMarkdown(z);
    return done(r.text, 'presentation', { pages: r.pages });
  }
  if (isZip && /\.(odt|ods|odp)$/.test(lower)) {
    const z = unzipBuffer(buf, (n) => n === 'content.xml');
    return done(odfToText(z), lower.endsWith('.ods') ? 'spreadsheet' : 'document');
  }
  if (isZip && (/\.zip$/.test(lower) || /zip/.test(mime))) {
    const z = unzipBuffer(buf, (n) => !n.endsWith('/') && !/(^|\/)(node_modules|\.git|__MACOSX)\//.test(n), 4 * 1024 * 1024);
    const names = [...z.keys()];
    const listing = names.slice(0, 400).map((n) => `- ${n}${z.get(n)?.length ? ` (${z.get(n)!.length} bytes)` : ''}`).join('\n');
    const parts: string[] = [`ZIP archive with ${names.length} entries:\n${listing}`];
    let budget = 600_000;
    for (const n of names) {
      if (budget <= 0) break;
      const b = z.get(n);
      if (!b || !b.length) continue;
      if (/\.(docx|xlsx|pptx)$/i.test(n)) {
        const inner = extractFileBuffer(n, '', b);
        parts.push(`### ${n}\n${inner.text.slice(0, 120_000)}`);
        budget -= Math.min(inner.text.length, 120_000);
      } else if (TEXT_EXT.test(n) && !looksBinary(b)) {
        const r = textFileToMarkdown(n, b.toString('utf8'));
        parts.push(`### ${n}\n${r.text.slice(0, 80_000)}`);
        budget -= Math.min(r.text.length, 80_000);
      }
    }
    return done(parts.join('\n\n'), 'archive');
  }
  if (TEXT_EXT.test(lower) || /^text\//.test(mime) || /json|xml|javascript/.test(mime) || !looksBinary(buf)) {
    const raw = buf.toString('utf8');
    const r = textFileToMarkdown(name, raw);
    return done(r.text, r.kindLabel, { language: r.language });
  }
  return done('', 'binary');
}

export function extractDataUrl(name: string, mime: string, dataUrl: string): ExtractedFile {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(String(dataUrl || ''));
  const buf = m ? (m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8')) : Buffer.from(String(dataUrl || ''), 'base64');
  return extractFileBuffer(name, mime || m?.[1] || '', buf);
}
