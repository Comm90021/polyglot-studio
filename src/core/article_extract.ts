export interface FeedCandidate {
  title: string;
  url: string;
  publishedAt: string;
  summary: string;
  sourceKind: string;
}

export interface ArticleBlock {
  type: 'h' | 'p';
  text: string;
}

export interface ExtractedArticle {
  title: string;
  url: string;
  author: string;
  blocks: ArticleBlock[];
  charCount: number;
}

const SKIP_WIKI_SECTIONS = new Set(
  'References|Notes|See also|External links|Further reading|Bibliography|Sources|Citations|Footnotes|脚注|注釈|出典|参考文献|関連項目|外部リンク|参照|参考资料|參考資料|外部链接'
    .split('|'),
);

const BOILERPLATE_PREFIXES = [
  '©',
  'Copyright',
  'All Rights Reserved',
  'Advertisement',
  'Sponsored',
  'Read more',
  '関連記事',
  'この記事は会員限定',
  '無料会員登録',
  'ログインして',
  '続きをみる',
  '広告',
];

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function decodeWebBytes(bytes: Uint8Array, fallbackEncoding = 'utf-8'): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes);
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  const sniff = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
  const xmlEnc = sniff.match(/<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i)?.[1];
  const metaTag = sniff.match(/<meta\b[^>]*charset\s*=[^>]+>/i)?.[0];
  const metaEnc = metaTag?.match(/charset\s*=\s*["']?([\w.:-]+)/i)?.[1];

  const candidates = [xmlEnc, metaEnc, fallbackEncoding].filter(Boolean) as string[];
  for (const enc of candidates) {
    try {
      return new TextDecoder(enc, { fatal: true }).decode(bytes);
    } catch {
      // try next candidate
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Shift_JIS is the common legacy Japanese encoding on older sites such as Aozora Bunko
    try {
      return new TextDecoder('shift_jis').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

export function wikiApiUrl(host: string, params: Record<string, string | number>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    qs.set(k, String(v));
  }
  qs.set('format', 'json');
  qs.set('formatversion', '2');
  qs.set('origin', '*');
  return `https://${host}/w/api.php?${qs.toString()}`;
}

export function wikiPageUrl(host: string, title: string): string {
  const slug = title
    .replace(/ /g, '_')
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `https://${host}/wiki/${slug}`;
}

export function parseRssOrAtomFeed(
  xmlText: string,
  baseUrl: string,
  ParserCtor: typeof DOMParser = globalThis.DOMParser,
): FeedCandidate[] {
  const doc = new ParserCtor().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Nguồn RSS/Atom không hợp lệ');
  }
  const nodes = Array.from(doc.querySelectorAll('item, entry'));
  const out: FeedCandidate[] = [];
  const seen = new Set<string>();

  for (const node of nodes) {
    const childLinks = Array.from(node.children).filter(
      (el) => el.tagName.toLowerCase() === 'link',
    );
    const chosenLink =
      childLinks.find((el) => (el.getAttribute('rel') || 'alternate') === 'alternate') ||
      childLinks[0] ||
      node.querySelector('link');

    const rawUrl = (chosenLink?.getAttribute('href') || chosenLink?.textContent || '').trim();
    if (!rawUrl) continue;
    let resolved: URL;
    try {
      resolved = new URL(rawUrl, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    if (seen.has(resolved.href)) continue;
    seen.add(resolved.href);

    const title = stripHtmlTags(node.querySelector('title')?.textContent || '') || resolved.hostname;
    const rawDate = (
      node.querySelector('pubDate, published, updated')?.textContent ||
      ''
    ).trim();
    const parsedTs = rawDate ? Date.parse(rawDate) : NaN;
    const publishedAt = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString().slice(0, 10) : '';
    const rawDesc =
      node.querySelector('description, summary, subtitle')?.textContent || '';
    const summary = stripHtmlTags(rawDesc).slice(0, 220);

    out.push({
      title,
      url: resolved.href,
      publishedAt,
      summary,
      sourceKind: 'rss',
    });
  }

  return out
    .sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''))
    .slice(0, 30);
}

export function parseWikipediaFeatured(data: any, host: string, todayIso: string): FeedCandidate[] {
  const tfa = data?.tfa;
  if (!tfa?.title) return [];
  const title = String(tfa.normalizedtitle || tfa.title);
  return [
    {
      title,
      url: wikiPageUrl(host, String(tfa.title)),
      publishedAt: todayIso.slice(0, 10),
      summary: String(tfa.extract || '').slice(0, 220),
      sourceKind: 'wikipedia_featured',
    },
  ];
}

export function parseWikipediaSearch(data: any, host: string): FeedCandidate[] {
  const list = Array.isArray(data?.query?.search) ? data.query.search : [];
  const out: FeedCandidate[] = [];
  for (const item of list) {
    const title = String(item?.title || '').trim();
    const size = Number(item?.size || 0);
    if (!title || size < 3500 || size > 75000) continue;
    out.push({
      title,
      url: wikiPageUrl(host, title),
      publishedAt: typeof item?.timestamp === 'string' ? item.timestamp.slice(0, 10) : '',
      summary: stripHtmlTags(String(item?.snippet || '')).slice(0, 200),
      sourceKind: 'wikipedia',
    });
  }
  return out.slice(0, 20);
}

export function extractWikipediaSections(extract: string): ArticleBlock[] {
  const blocks: ArticleBlock[] = [];
  let skipDepth = 0;

  for (const rawLine of (extract || '').split('\n')) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const h = /^(=+)\s*(.*?)\s*\1$/.exec(line);
    if (h) {
      const depth = h[1].length;
      const heading = h[2].trim();
      if (!skipDepth || depth <= skipDepth) {
        skipDepth = SKIP_WIKI_SECTIONS.has(heading) ? depth : 0;
      }
      if (!skipDepth && heading) {
        blocks.push({ type: 'h', text: heading });
      }
      continue;
    }
    if (!skipDepth && line.length >= 1) {
      if ((line.startsWith('。') || line.startsWith('、')) && blocks.length > 0 && blocks[blocks.length - 1].type === 'p') {
        blocks[blocks.length - 1].text += line;
      } else if (line.length >= 12) {
        blocks.push({ type: 'p', text: line });
      }
    }
  }
  return blocks;
}

export function extractAozoraDocument(doc: Document): {
  title: string;
  author: string;
  blocks: ArticleBlock[];
} {
  const title = (doc.querySelector('h1.title')?.textContent || doc.title || '').replace(/\s+/g, ' ').trim();
  const author = (doc.querySelector('.author')?.textContent || '').replace(/\s+/g, ' ').trim();
  const root = doc.querySelector('.main_text') || doc.body;
  if (!root) return { title, author, blocks: [] };

  const cloned = root.cloneNode(true) as Element;
  cloned.querySelectorAll('rt, rp, .notes, script, style').forEach((n) => n.remove());

  const blocks: ArticleBlock[] = [];
  let pending = '';
  const flush = () => {
    for (const part of pending.split('\n')) {
      const clean = part
        .replace(/［＃[^］]{1,50}］/g, '')
        .replace(/[ \t\r]+/g, ' ')
        .replace(/^[\u3000\s]+|[\u3000\s]+$/g, '');
      if (clean) blocks.push({ type: 'p', text: clean });
    }
    pending = '';
  };

  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      pending += node.textContent || '';
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const cls = el.getAttribute('class') || '';
    if (/(?:^|\s)(?:o-midashi|naka-midashi|ko-midashi)(?:\s|$)/.test(cls)) {
      flush();
      const heading = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (heading) blocks.push({ type: 'h', text: heading });
      return;
    }
    const tag = el.tagName.toLowerCase();
    if (tag === 'br' || tag === 'p' || tag === 'div') flush();
    el.childNodes.forEach((child) => visit(child));
    if (tag === 'p' || tag === 'div') flush();
  };

  visit(cloned);
  flush();
  return { title, author, blocks };
}

export function extractWikisourceBlocks(
  html: string,
  ParserCtor: typeof DOMParser = globalThis.DOMParser,
): ArticleBlock[] {
  const doc = new ParserCtor().parseFromString(html, 'text/html');
  doc
    .querySelectorAll('.ws-noexport,#headerContainer,.headertemplate,.mw-editsection,sup.reference,ol.references,table,style,script')
    .forEach((n) => n.remove());
  for (const br of Array.from(doc.querySelectorAll('br'))) {
    br.replaceWith('\n');
  }
  const root = doc.querySelector('.mw-parser-output') || doc.body;
  if (!root) return [];
  for (const poem of Array.from(root.querySelectorAll('div.poem'))) {
    const frag = doc.createDocumentFragment();
    for (const line of (poem.textContent || '').split('\n')) {
      const p = doc.createElement('p');
      p.textContent = line;
      frag.append(p);
    }
    poem.replaceWith(frag);
  }
  const blocks: ArticleBlock[] = [];
  for (const el of Array.from(root.querySelectorAll('h2, h3, h4, p, dd, li'))) {
    if (el.querySelector('h2, h3, h4, p, dd, li')) continue;
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    blocks.push({ type: /^H[1-4]$/.test(el.tagName) ? 'h' : 'p', text });
  }
  return blocks;
}

function isBoilerplate(text: string): boolean {
  return BOILERPLATE_PREFIXES.some((prefix) => text.startsWith(prefix));
}

function hasCjk(text: string): boolean {
  return /[\u3040-\u30ff\u4e00-\u9faf]/.test(text);
}

export function extractGenericArticle(doc: Document, url: string): {
  title: string;
  author: string;
  blocks: ArticleBlock[];
} {
  const cloned = doc.cloneNode(true) as Document;
  const ogTitle =
    cloned.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
    cloned.querySelector('h1')?.textContent ||
    cloned.title ||
    '';
  const title = ogTitle.replace(/\s(?:-|–|\||｜)\s.{1,28}$/u, '').replace(/\s+/g, ' ').trim();
  const author = (
    cloned.querySelector('meta[name="author"]')?.getAttribute('content') ||
    cloned.querySelector('[rel="author"], .author-name, .byline')?.textContent ||
    ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  cloned
    .querySelectorAll(
      'script,style,noscript,nav,header,footer,aside,figure,figcaption,form,button,iframe,svg,[aria-hidden="true"],.ad,.ads,.advertisement,.related,.ranking,.sns,.share',
    )
    .forEach((n) => n.remove());

  const candidateSelectors = [
    'article',
    'main',
    '[role="main"]',
    '.article-body',
    '.article__body',
    '.entry-content',
    '.post-content',
    '#article-body',
  ];
  let bestRoot: Element | null = null;
  let bestScore = 0;

  for (const sel of candidateSelectors) {
    for (const el of Array.from(cloned.querySelectorAll(sel))) {
      const score = Array.from(el.querySelectorAll('p')).reduce(
        (acc, p) => acc + ((p.textContent || '').trim().length >= 25 ? (p.textContent || '').trim().length : 0),
        0,
      );
      if (score > bestScore) {
        bestScore = score;
        bestRoot = el;
      }
    }
  }

  if (!bestRoot && cloned.body) {
    for (const el of Array.from(cloned.body.querySelectorAll('div, section'))) {
      if (el.querySelectorAll('p').length < 2) continue;
      const score = Array.from(el.querySelectorAll(':scope > p')).reduce(
        (acc, p) => acc + (p.textContent || '').trim().length,
        0,
      );
      if (score > bestScore) {
        bestScore = score;
        bestRoot = el;
      }
    }
  }

  const root = bestRoot || cloned.body || cloned.documentElement;
  const blocks: ArticleBlock[] = [];
  const seen = new Set<string>();

  const collect = (container: Element, minLen: number) => {
    for (const el of Array.from(container.querySelectorAll('h1, h2, h3, p, blockquote'))) {
      if (el.querySelector('h1, h2, h3, p, blockquote')) continue;
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || seen.has(text) || isBoilerplate(text)) continue;
      const isHeading = /^H[1-3]$/.test(el.tagName);
      const effectiveMin = isHeading ? 3 : hasCjk(text) ? Math.min(minLen, 14) : minLen;
      if (text.length < effectiveMin) continue;
      if (isHeading && text === title) continue;
      seen.add(text);
      blocks.push({ type: isHeading ? 'h' : 'p', text });
    }
  };

  if (root) collect(root, 24);
  if (blocks.length < 2 && cloned.body && root !== cloned.body) {
    collect(cloned.body, 30);
  }

  return {
    title: title || (() => { try { return new URL(url).hostname; } catch { return url; } })(),
    author,
    blocks,
  };
}

export function extractArticleContent(
  input: { url: string; htmlText?: string; json?: any },
  ParserCtor: typeof DOMParser = globalThis.DOMParser,
): ExtractedArticle {
  const uri = new URL(input.url);
  if (uri.hostname.endsWith('.wikipedia.org') && uri.pathname.startsWith('/wiki/') && input.json) {
    const page = input.json?.query?.pages?.[0];
    const blocks = extractWikipediaSections(String(page?.extract || ''));
    const charCount = blocks.reduce((acc, b) => acc + b.text.length, 0);
    return {
      title: String(page?.title || decodeURIComponent(uri.pathname.slice(6)).replace(/_/g, ' ')),
      url: input.url,
      author: 'Wikipedia (CC BY-SA 4.0)',
      blocks,
      charCount,
    };
  }

  if (uri.hostname.endsWith('.wikisource.org') && uri.pathname.startsWith('/wiki/') && input.json) {
    const parsed = input.json?.parse;
    const blocks = extractWikisourceBlocks(String(parsed?.text || ''), ParserCtor);
    const charCount = blocks.reduce((acc, b) => acc + b.text.length, 0);
    return {
      title: String(parsed?.title || decodeURIComponent(uri.pathname.slice(6)).replace(/_/g, ' ')),
      url: input.url,
      author: 'Wikisource',
      blocks,
      charCount,
    };
  }

  const html = input.htmlText || '';
  const doc = new ParserCtor().parseFromString(html, 'text/html');
  const isAozora = uri.hostname.endsWith('aozora.gr.jp') && Boolean(doc.querySelector('.main_text'));
  const extracted = isAozora ? extractAozoraDocument(doc) : extractGenericArticle(doc, input.url);
  const charCount = extracted.blocks.reduce((acc, b) => acc + b.text.length, 0);
  if (!extracted.blocks.length) {
    throw new Error('Không trích xuất được nội dung bài viết từ nguồn này');
  }

  return {
    title: extracted.title,
    url: input.url,
    author: extracted.author,
    blocks: extracted.blocks,
    charCount,
  };
}
