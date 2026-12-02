import { unzipSync } from 'fflate';
import { decodeWebBytes } from './article_extract.ts';

export interface BookBlock {
  type: 'h' | 'p';
  text: string;
  rubyHtml?: string;
}

export interface BookChapter {
  id: string;
  title: string;
  blocks: BookBlock[];
  charCount: number;
}

export interface ParsedBook {
  id: string;
  title: string;
  author: string;
  format: 'epub' | 'txt';
  chapters: BookChapter[];
  totalChars: number;
}

const CHAPTER_HEADING_RE =
  /^(?:第[一二三四五六七八九十百千0-9０-９]+[章話回節編幕部].*|Chapter\s+\d+.*|CHAPTER\s+\d+.*|Part\s+\d+.*|Episode\s+\d+.*|【[^】]{1,40}】|[一二三四五六七八九十]+[、.].{1,30})$/;

function stripFileExt(name: string): string {
  return name.replace(/\.(txt|epub)$/i, '').trim() || 'Truyện chưa đặt tên';
}

function cleanAozoraPlainText(raw: string): { text: string; rubyHtml?: string } {
  const withoutNotes = raw
    .replace(/［＃[^］]{1,80}］/g, '')
    .replace(/\r/g, '')
    .trim();
  if (!withoutNotes) return { text: '' };

  const hasRuby = /《[^》\n]{1,24}》/.test(withoutNotes);
  const plain = withoutNotes
    .replace(/｜([^《\n]+)《[^》\n]{1,24}》/g, '$1')
    .replace(/([一-龯々〆ヶ]+)《[^》\n]{1,24}》/g, '$1')
    .replace(/《[^》\n]{1,24}》/g, '')
    .replace(/｜/g, '')
    .trim();

  if (!hasRuby) return { text: plain };

  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const rubyHtml = esc(withoutNotes)
    .replace(/｜([^《\n]+)《([^》\n]{1,24})》/g, '<ruby>$1<rp>(</rp><rt>$2</rt><rp>)</rp></ruby>')
    .replace(/([一-龯々〆ヶ]+)《([^》\n]{1,24})》/g, '<ruby>$1<rp>(</rp><rt>$2</rt><rp>)</rp></ruby>');
  return { text: plain, rubyHtml };
}

function splitLongChapterBlocks(title: string, blocks: BookBlock[], maxChars = 5500): BookChapter[] {
  const chunks: BookBlock[][] = [];
  let current: BookBlock[] = [];
  let curLen = 0;

  for (const b of blocks) {
    if (curLen > 0 && curLen + b.text.length > maxChars && current.length >= 3) {
      chunks.push(current);
      current = [];
      curLen = 0;
    }
    current.push(b);
    curLen += b.text.length;
  }
  if (current.length) chunks.push(current);

  return chunks.map((partBlocks, idx) => {
    const chTitle = chunks.length > 1 ? `${title} (${idx + 1}/${chunks.length})` : title;
    const charCount = partBlocks.reduce((acc, b) => acc + b.text.length, 0);
    return {
      id: `ch-${idx + 1}`,
      title: chTitle,
      blocks: partBlocks,
      charCount,
    };
  });
}

export function parseTxtBook(fileName: string, bytes: Uint8Array): ParsedBook {
  const decoded = decodeWebBytes(bytes, 'utf-8').replace(/^\uFEFF/, '');
  const lines = decoded.split(/\r?\n/);
  const title = stripFileExt(fileName);

  const rawChapters: Array<{ title: string; blocks: BookBlock[] }> = [];
  let curTitle = 'Phần mở đầu';
  let curBlocks: BookBlock[] = [];

  const flushChapter = () => {
    if (curBlocks.length) {
      rawChapters.push({ title: curTitle, blocks: curBlocks });
      curBlocks = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.replace(/^[\u3000\s]+|[\u3000\s]+$/g, '');
    if (!trimmed) continue;
    const cleaned = cleanAozoraPlainText(trimmed);
    if (!cleaned.text) continue;

    if (cleaned.text.length <= 48 && CHAPTER_HEADING_RE.test(cleaned.text)) {
      flushChapter();
      curTitle = cleaned.text.replace(/^【|】$/g, '');
      curBlocks.push({ type: 'h', text: curTitle });
      continue;
    }
    curBlocks.push({ type: 'p', text: cleaned.text, rubyHtml: cleaned.rubyHtml });
  }
  flushChapter();

  if (rawChapters.length === 0) {
    throw new Error('File TXT trống hoặc không đọc được nội dung');
  }

  const chapters: BookChapter[] = [];
  rawChapters.forEach((rc, chIdx) => {
    const split = splitLongChapterBlocks(rc.title, rc.blocks, 5500);
    split.forEach((s, subIdx) => {
      chapters.push({
        ...s,
        id: `txt-${chIdx + 1}-${subIdx + 1}`,
      });
    });
  });

  const totalChars = chapters.reduce((acc, c) => acc + c.charCount, 0);
  return {
    id: `book-txt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    author: 'TXT Local',
    format: 'txt',
    chapters,
    totalChars,
  };
}

function normalizeZipPath(path: string): string {
  const parts: string[] = [];
  for (const seg of path.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function resolveRelativePath(baseFile: string, relHref: string): string {
  const cleanHref = decodeURIComponent(relHref.split('#')[0] || '');
  const idx = baseFile.lastIndexOf('/');
  const dir = idx >= 0 ? baseFile.slice(0, idx + 1) : '';
  return normalizeZipPath(`${dir}${cleanHref}`);
}

function findZipEntry(files: Record<string, Uint8Array>, targetPath: string): Uint8Array | undefined {
  const norm = normalizeZipPath(targetPath);
  if (files[norm]) return files[norm];
  const lower = norm.toLowerCase();
  const key = Object.keys(files).find((k) => normalizeZipPath(k).toLowerCase() === lower);
  return key ? files[key] : undefined;
}

function sanitizeRubyHtmlFromElement(el: Element): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  let out = '';
  el.childNodes.forEach((node) => {
    if (node.nodeType === 3) {
      out += esc(node.textContent || '');
      return;
    }
    if (node.nodeType !== 1) return;
    const child = node as Element;
    const tag = child.tagName.toLowerCase();
    if (tag === 'ruby') {
      out += `<ruby>${sanitizeRubyHtmlFromElement(child)}</ruby>`;
    } else if (tag === 'rt') {
      out += `<rt>${esc(child.textContent || '')}</rt>`;
    } else if (tag === 'rp') {
      out += `<rp>${esc(child.textContent || '')}</rp>`;
    } else if (tag === 'br') {
      out += ' ';
    } else {
      out += sanitizeRubyHtmlFromElement(child);
    }
  });
  return out;
}

function extractPlainAndRubyFromEl(el: Element): { text: string; rubyHtml?: string } {
  const hasRuby = Boolean(el.querySelector('ruby, rt'));
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('rt, rp, script, style, svg').forEach((n) => n.remove());
  const text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
  if (!text) return { text: '' };
  if (!hasRuby) return { text };
  return { text, rubyHtml: sanitizeRubyHtmlFromElement(el) };
}

function extractXhtmlBlocks(
  html: string,
  ParserCtor: typeof DOMParser,
): { docTitle: string; blocks: BookBlock[] } {
  const doc = new ParserCtor().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, svg, nav').forEach((n) => n.remove());
  const body = doc.body;
  if (!body) return { docTitle: '', blocks: [] };

  const blocks: BookBlock[] = [];
  const seenBlocks = new Set<Element>();
  const leafSelector = 'h1, h2, h3, h4, h5, p, blockquote, li';

  const candidates = Array.from(body.querySelectorAll(leafSelector));
  for (const el of candidates) {
    // Skip nested blocks whose parent block is already extracted
    if (el.parentElement?.closest(leafSelector)) continue;
    if (seenBlocks.has(el)) continue;
    seenBlocks.add(el);
    const { text, rubyHtml } = extractPlainAndRubyFromEl(el);
    if (!text) continue;
    const isHeading = /^h[1-5]$/i.test(el.tagName);
    blocks.push({ type: isHeading ? 'h' : 'p', text, rubyHtml });
  }

  if (blocks.length === 0) {
    const { text, rubyHtml } = extractPlainAndRubyFromEl(body);
    for (const line of text.split(/\n+/)) {
      const t = line.trim();
      if (t) blocks.push({ type: 'p', text: t, rubyHtml });
    }
  }

  const firstHeading = blocks.find((b) => b.type === 'h')?.text || doc.title || '';
  return { docTitle: firstHeading.trim(), blocks };
}

export function parseEpubBook(
  fileName: string,
  bytes: Uint8Array,
  ParserCtor: typeof DOMParser = globalThis.DOMParser,
): ParsedBook {
  const files = unzipSync(bytes);
  const containerBytes = findZipEntry(files, 'META-INF/container.xml');
  if (!containerBytes) {
    throw new Error('File EPUB thiếu META-INF/container.xml');
  }
  const containerDoc = new ParserCtor().parseFromString(decodeWebBytes(containerBytes, 'utf-8'), 'application/xml');
  const opfPath = containerDoc.querySelector('rootfile')?.getAttribute('full-path')?.trim();
  if (!opfPath) {
    throw new Error('Không tìm thấy tệp OPF trong EPUB');
  }
  const opfBytes = findZipEntry(files, opfPath);
  if (!opfBytes) {
    throw new Error(`Không đọc được OPF: ${opfPath}`);
  }
  const opfDoc = new ParserCtor().parseFromString(decodeWebBytes(opfBytes, 'utf-8'), 'application/xml');

  const metaTitle =
    opfDoc.getElementsByTagName('dc:title')[0]?.textContent?.trim() ||
    opfDoc.querySelector('title')?.textContent?.trim() ||
    stripFileExt(fileName);
  const metaAuthor =
    opfDoc.getElementsByTagName('dc:creator')[0]?.textContent?.trim() ||
    opfDoc.querySelector('creator')?.textContent?.trim() ||
    'EPUB';

  const manifestMap = new Map<string, { href: string; mediaType: string; properties: string }>();
  Array.from(opfDoc.querySelectorAll('manifest > item')).forEach((it) => {
    const id = it.getAttribute('id') || '';
    const href = it.getAttribute('href') || '';
    if (id && href) {
      manifestMap.set(id, {
        href,
        mediaType: it.getAttribute('media-type') || '',
        properties: it.getAttribute('properties') || '',
      });
    }
  });

  // Optional TOC title lookup from EPUB 3 nav or EPUB 2 ncx
  const tocTitleByPath = new Map<string, string>();
  const navEntry = Array.from(manifestMap.values()).find((m) => m.properties.includes('nav'));
  if (navEntry) {
    const navFull = resolveRelativePath(opfPath, navEntry.href);
    const navBytes = findZipEntry(files, navFull);
    if (navBytes) {
      const navDoc = new ParserCtor().parseFromString(decodeWebBytes(navBytes, 'utf-8'), 'text/html');
      navDoc.querySelectorAll('nav a[href]').forEach((a) => {
        const target = resolveRelativePath(navFull, a.getAttribute('href') || '');
        const lbl = (a.textContent || '').replace(/\s+/g, ' ').trim();
        if (target && lbl && !tocTitleByPath.has(target)) tocTitleByPath.set(target, lbl);
      });
    }
  }
  const ncxEntry = Array.from(manifestMap.values()).find((m) => m.mediaType.includes('ncx'));
  if (ncxEntry && tocTitleByPath.size === 0) {
    const ncxFull = resolveRelativePath(opfPath, ncxEntry.href);
    const ncxBytes = findZipEntry(files, ncxFull);
    if (ncxBytes) {
      const ncxDoc = new ParserCtor().parseFromString(decodeWebBytes(ncxBytes, 'utf-8'), 'application/xml');
      ncxDoc.querySelectorAll('navPoint').forEach((np) => {
        const lbl = (np.querySelector('navLabel > text')?.textContent || '').replace(/\s+/g, ' ').trim();
        const src = np.querySelector('content')?.getAttribute('src') || '';
        if (lbl && src) {
          const target = resolveRelativePath(ncxFull, src);
          if (!tocTitleByPath.has(target)) tocTitleByPath.set(target, lbl);
        }
      });
    }
  }

  const spineIds = Array.from(opfDoc.querySelectorAll('spine > itemref'))
    .map((r) => r.getAttribute('idref') || '')
    .filter(Boolean);

  const chapters: BookChapter[] = [];
  spineIds.forEach((idref, sIdx) => {
    const item = manifestMap.get(idref);
    if (!item) return;
    if (item.properties.includes('nav')) return;
    if (item.mediaType && !/html|xhtml|xml/i.test(item.mediaType)) return;
    const fullPath = resolveRelativePath(opfPath, item.href);
    const entryBytes = findZipEntry(files, fullPath);
    if (!entryBytes) return;
    const html = decodeWebBytes(entryBytes, 'utf-8');
    const { docTitle, blocks } = extractXhtmlBlocks(html, ParserCtor);
    const textLen = blocks.reduce((acc, b) => acc + b.text.length, 0);
    if (textLen < 8) return;

    const baseTitle = tocTitleByPath.get(fullPath) || docTitle || `Chương ${chapters.length + 1}`;
    const split = splitLongChapterBlocks(baseTitle, blocks, 6500);
    split.forEach((s, subIdx) => {
      chapters.push({
        ...s,
        id: `epub-${sIdx + 1}-${subIdx + 1}`,
      });
    });
  });

  if (chapters.length === 0) {
    throw new Error('Không trích xuất được chương văn bản nào từ file EPUB');
  }

  const totalChars = chapters.reduce((acc, c) => acc + c.charCount, 0);
  return {
    id: `book-epub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: metaTitle,
    author: metaAuthor,
    format: 'epub',
    chapters,
    totalChars,
  };
}

export async function parseBookFile(file: File): Promise<ParsedBook> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.epub$/i.test(file.name)) {
    return parseEpubBook(file.name, bytes);
  }
  if (/\.txt$/i.test(file.name)) {
    return parseTxtBook(file.name, bytes);
  }
  throw new Error('Chỉ hỗ trợ định dạng .epub hoặc .txt');
}
