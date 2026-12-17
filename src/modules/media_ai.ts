import { AOZORA_CURATED_CATALOG } from '../core/aozora_catalog';
import {
  extractArticleContent,
  parseRssOrAtomFeed,
  parseWikipediaFeatured,
  parseWikipediaSearch,
  wikiApiUrl,
  wikiPageUrl,
  type ArticleBlock,
  type ExtractedArticle,
  type FeedCandidate,
} from '../core/article_extract';
import { parseBookFile, type BookBlock, type ParsedBook } from '../core/book_parser';
import { bookStore, type StoredBookMeta } from '../core/book_store';
import { api } from '../core/bridge';
import { store } from '../core/store';
import { ttsPlayer } from '../core/tts';
import type { MediaItem, SourceEntry, TokenSpan } from '../core/types';
import {
  bindDictLookupArea,
  esc,
  fixedScopeSelectHtml,
  fixedScopeToLevels,
  renderFixedTermsSummary,
  renderTokenSpansHtml,
  showToast,
  type FixedScope,
} from '../core/ui';

type MediaTab = 'curated' | 'feeds' | 'books' | 'ai';
type CuratedFilter = 'all' | 'literature' | 'essay' | 'culture';

const isMobileViewport = () => typeof window !== 'undefined' && window.innerWidth <= 900;

let activeTab: MediaTab = 'curated';
let curatedFilter: CuratedFilter = 'all';
let selectedCuratedId = '';
let selectedSourceId = '';
let selectedHeadlineUrl = '';
let feedFilterText = '';
let customUrlValue = '';
let highlightEnabled = true;
let fixedScope: FixedScope = 'ALL';
let showMediaDrawer = !isMobileViewport();

let feedLoading = false;
let feedError = '';
let articleLoading = false;
let articleError = '';
let liveArticle: ExtractedArticle | null = null;
let liveArticleSource = '';

// Imported EPUB / TXT book reader state
let selectedBookId = '';
let activeBook: ParsedBook | null = null;
let activeChapterIdx = 0;
let showBookFurigana = false;
let bookImporting = false;
let bookImportError = '';

let aiInputDraft = '';
let aiSending = false;
const aiHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
const feedCache = new Map<string, FeedCandidate[]>();

let ttsRate = 0.95;
let ttsLoop = false;
let activeParaIdx = -1;

function getReadSet(packId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`pg_media_read_${packId}`);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function toggleReadMark(packId: string, key: string): boolean {
  const set = getReadSet(packId);
  if (set.has(key)) set.delete(key);
  else set.add(key);
  localStorage.setItem(`pg_media_read_${packId}`, JSON.stringify(Array.from(set)));
  return set.has(key);
}

function stopMediaSpeech(root?: HTMLElement): void {
  activeParaIdx = -1;
  ttsPlayer.stop();
  root?.querySelectorAll('.media-reading-text.playing').forEach((el) => el.classList.remove('playing'));
}

function highlightMediaPara(root: HTMLElement, idx: number): void {
  activeParaIdx = idx;
  root.querySelectorAll<HTMLElement>('.media-reading-text[data-pidx]').forEach((el) => {
    const isHit = Number(el.dataset.pidx) === idx;
    el.classList.toggle('playing', isHit);
    if (isHit) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });
}

function playMediaBlocks(
  root: HTMLElement,
  blocks: Array<{ type: 'h' | 'p'; text: string }>,
  bcp47: string,
  title: string,
  startBlockIdx = 0,
): void {
  const playable: Array<{ blockIdx: number; text: string }> = [];
  blocks.forEach((b, idx) => {
    if (b.type === 'h' || idx < startBlockIdx) return;
    if (b.text.trim()) playable.push({ blockIdx: idx, text: b.text });
  });
  if (!playable.length) {
    showToast('Không có đoạn văn bản để đọc');
    return;
  }
  void ttsPlayer.playItems(
    playable.map((x) => x.text),
    {
      title,
      bcp47,
      rate: ttsRate,
      loopSingle: ttsLoop,
      onChunkChange: (_, chunk) => {
        const target = playable[chunk.sourceIdx];
        if (target) highlightMediaPara(root, target.blockIdx);
      },
      onStateChange: (st) => {
        if (st === 'idle') {
          activeParaIdx = -1;
          root.querySelectorAll('.media-reading-text.playing').forEach((el) => el.classList.remove('playing'));
        }
      },
    },
  );
}

function splitSpansByLine(spans: TokenSpan[]): TokenSpan[][] {
  const lines: TokenSpan[][] = [[]];
  for (const sp of spans) {
    if (sp.group_id || !sp.text.includes('\n')) {
      lines[lines.length - 1].push(sp);
      continue;
    }
    const parts = sp.text.split('\n');
    parts.forEach((part, idx) => {
      if (part) {
        lines[lines.length - 1].push({ ...sp, text: part });
      }
      if (idx < parts.length - 1) {
        lines.push([]);
      }
    });
  }
  return lines;
}

function kindLabel(kind: string): string {
  if (kind === 'literature') return 'Văn học ngắn';
  if (kind === 'essay') return 'Tùy bút & Khoa học';
  if (kind === 'culture') return 'Văn hoá & Xã hội';
  if (kind === 'rss') return 'Báo / RSS';
  if (kind === 'wikipedia_featured') return 'Wiki Chọn lọc';
  if (kind === 'wikipedia') return 'Wikipedia';
  if (kind === 'aozora') return 'Aozora Bunko';
  if (kind === 'wikisource') return 'Wikisource';
  return kind;
}

async function renderBlocksHtml(
  packId: string,
  blocks: Array<ArticleBlock | BookBlock>,
  useRubyHtml = false,
): Promise<{ html: string; summaryHtml: string; fixedCount: number }> {
  if (!blocks.length) {
    return {
      html: '<div class="muted">Không có đoạn văn bản để hiển thị.</div>',
      summaryHtml: '',
      fixedCount: 0,
    };
  }
  const useHighlight = highlightEnabled && !useRubyHtml;
  const allSpans = useHighlight
    ? await api.tokenizeText(
        packId,
        blocks.map((b) => b.text).join('\n'),
        fixedScopeToLevels(fixedScope),
      )
    : [];
  const tokenLines = useHighlight ? splitSpansByLine(allSpans) : null;
  const fixedCount = allSpans.filter((s) => Boolean(s.group_id)).length;

  const html = blocks
    .map((block, idx) => {
      const ruby = 'rubyHtml' in block ? block.rubyHtml : undefined;
      const inner =
        useRubyHtml && ruby
          ? ruby
          : tokenLines?.[idx]?.length
            ? renderTokenSpansHtml(tokenLines[idx])
            : esc(block.text);
      if (block.type === 'h' || (block.text.startsWith('【') && block.text.endsWith('】'))) {
        const headingText = block.text.replace(/^【|】$/g, '');
        return `<h4 style="margin:16px 0 8px;color:var(--accent);font-size:16px">${esc(headingText)}</h4>`;
      }
      const playingCls = activeParaIdx === idx ? 'playing' : '';
      return `<p class="lang-text media-reading-text jp-sent ${playingCls}" data-pidx="${idx}">${inner}</p>`;
    })
    .join('');

  return {
    html,
    summaryHtml: useHighlight ? renderFixedTermsSummary(allSpans) : '',
    fixedCount,
  };
}

async function fetchSourceCandidates(source: SourceEntry): Promise<FeedCandidate[]> {
  if (source.kind === 'aozora') {
    const items: FeedCandidate[] = AOZORA_CURATED_CATALOG.map((entry) => ({
      title: entry.title,
      url: entry.url,
      publishedAt: entry.ndc,
      summary: 'Văn học / Tùy bút công cộng trên 青空文庫 (nhấn để tải bản đọc sạch không furigana)',
      sourceKind: 'aozora',
    }));
    // Deterministic slice + gentle rotation only on manual refresh can shuffle later
    return items;
  }

  if (source.kind === 'wikipedia_featured') {
    const wiki = source.wiki || 'ja';
    const host = `${wiki}.wikipedia.org`;
    const today = new Date().toISOString().slice(0, 10);
    const datePath = today.replace(/-/g, '/');
    const urls = [
      `https://api.wikimedia.org/feed/v1/wikipedia/${wiki}/featured/${datePath}`,
      `https://${host}/api/rest_v1/feed/featured/${datePath}`,
    ];
    let lastErr: unknown;
    for (const u of urls) {
      try {
        const data = await api.fetchWebJson(u);
        const list = parseWikipediaFeatured(data, host, today);
        if (list.length) return list;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Không tải được bài chọn lọc Wikipedia');
  }

  if (source.kind === 'wikipedia') {
    const wiki = source.wiki || 'ja';
    const host = `${wiki}.wikipedia.org`;
    const url = wikiApiUrl(host, {
      action: 'query',
      list: 'search',
      srsearch: source.query || 'articletopic:history',
      srsort: 'random',
      srlimit: 35,
      srnamespace: 0,
      srprop: 'size|snippet|timestamp',
    });
    const data = await api.fetchWebJson(url);
    return parseWikipediaSearch(data, host);
  }

  if (source.kind === 'wikisource') {
    const wiki = source.wiki || 'ja';
    const host = `${wiki}.wikisource.org`;
    const seedQuery = wiki === 'ja' ? '随筆 OR 小説 OR 紀行 OR 物語' : 'essay OR history OR letter';
    const url = wikiApiUrl(host, {
      action: 'query',
      list: 'search',
      srsearch: seedQuery,
      srsort: 'random',
      srlimit: 25,
      srnamespace: 0,
      srprop: 'size|snippet|timestamp',
    });
    const data = await api.fetchWebJson(url);
    const list = Array.isArray(data?.query?.search) ? data.query.search : [];
    return list
      .filter((x: any) => Number(x?.size || 0) >= 1200)
      .map((x: any) => ({
        title: String(x.title || ''),
        url: wikiPageUrl(host, String(x.title || '')),
        publishedAt: typeof x.timestamp === 'string' ? x.timestamp.slice(0, 10) : '',
        summary: String(x.snippet || '').replace(/<[^>]+>/g, ' ').trim().slice(0, 180),
        sourceKind: 'wikisource',
      }));
  }

  // Default: RSS / Atom feed
  const xmlText = await api.fetchWebText(source.url, 'utf-8');
  return parseRssOrAtomFeed(xmlText, source.url);
}

async function fetchFullArticle(url: string): Promise<ExtractedArticle> {
  const uri = new URL(url);
  if (uri.hostname.endsWith('.wikipedia.org') && uri.pathname.startsWith('/wiki/')) {
    const pageTitle = decodeURIComponent(uri.pathname.slice(6)).replace(/_/g, ' ');
    const jsonUrl = wikiApiUrl(uri.host, {
      action: 'query',
      prop: 'extracts',
      explaintext: 1,
      exsectionformat: 'wiki',
      redirects: 1,
      titles: pageTitle,
    });
    const json = await api.fetchWebJson(jsonUrl);
    return extractArticleContent({ url, json });
  }

  if (uri.hostname.endsWith('.wikisource.org') && uri.pathname.startsWith('/wiki/')) {
    const pageTitle = decodeURIComponent(uri.pathname.slice(6)).replace(/_/g, ' ');
    const jsonUrl = wikiApiUrl(uri.host, {
      action: 'parse',
      page: pageTitle,
      prop: 'text',
    });
    const json = await api.fetchWebJson(jsonUrl);
    return extractArticleContent({ url, json });
  }

  const isAozora = uri.hostname.endsWith('aozora.gr.jp');
  const htmlText = await api.fetchWebText(url, isAozora ? 'shift_jis' : 'utf-8');
  return extractArticleContent({ url, htmlText });
}

function mediaItemToBlocks(item: MediaItem): ArticleBlock[] {
  return (item.transcript || [])
    .map((entry) => String(entry?.text || '').trim())
    .filter(Boolean)
    .map((text) => ({
      type: text.startsWith('【') && text.endsWith('】') ? ('h' as const) : ('p' as const),
      text,
    }));
}

export async function renderMediaAi(root: HTMLElement): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  if (store.subIntent === 'media_books') {
    activeTab = 'books';
    store.subIntent = '';
  }

  const packId = pack.manifest.id;
  const mediaList: MediaItem[] = await api.listMedia(packId);
  const readSet = getReadSet(packId);
  const savedBooks: StoredBookMeta[] = activeTab === 'books' ? await bookStore.listBooks() : [];

  if (activeTab === 'books') {
    if (!selectedBookId && savedBooks.length > 0) {
      selectedBookId = savedBooks[0].id;
    }
    if (selectedBookId && (!activeBook || activeBook.id !== selectedBookId)) {
      activeBook = await bookStore.getBook(selectedBookId);
      const savedProg = activeBook ? bookStore.getProgress(activeBook.id) : null;
      activeChapterIdx = savedProg ? Math.min(savedProg.chapterIdx, Math.max(0, (activeBook?.chapters.length || 1) - 1)) : 0;
    }
  }

  if (!selectedSourceId && pack.sources.length > 0) {
    selectedSourceId = pack.sources[0].id;
  }

  const filteredCurated = mediaList.filter((m) =>
    curatedFilter === 'all' ? true : m.kind === curatedFilter,
  );
  const currentCurated: MediaItem | undefined =
    filteredCurated.find((m) => m.id === selectedCuratedId) ||
    mediaList.find((m) => m.id === selectedCuratedId) ||
    filteredCurated[0] ||
    mediaList[0];
  if (currentCurated) selectedCuratedId = currentCurated.id;

  const curatedBlocks = currentCurated ? mediaItemToBlocks(currentCurated) : [];
  const activeSource = pack.sources.find((s) => s.id === selectedSourceId) || pack.sources[0];
  let cachedHeadlines = activeSource ? feedCache.get(`${packId}:${activeSource.id}`) : undefined;

  // Auto-populate local Aozora list immediately without network wait when Aozora source is active
  if (activeTab === 'feeds' && activeSource?.kind === 'aozora' && !cachedHeadlines) {
    cachedHeadlines = await fetchSourceCandidates(activeSource);
    feedCache.set(`${packId}:${activeSource.id}`, cachedHeadlines);
  }

  const renderHeadlineItems = (items: FeedCandidate[]) => {
    const q = feedFilterText.trim().toLowerCase();
    const visible = items.filter((h) =>
      q ? `${h.title} ${h.summary} ${h.publishedAt}`.toLowerCase().includes(q) : true,
    );
    if (!visible.length) {
      return '<div class="muted">Không có bài nào khớp bộ lọc.</div>';
    }
    return visible
      .map(
        (item) => `
          <button class="reader-list-item ${item.url === selectedHeadlineUrl ? 'active' : ''}" data-open-url="${esc(item.url)}">
            <div style="font-weight:600">${esc(item.title)}</div>
            <div class="muted" style="font-size:11px;margin-top:2px">${item.publishedAt ? esc(item.publishedAt) : ''}${item.summary ? ` · ${esc(item.summary.slice(0, 70))}...` : ''}</div>
          </button>`,
      )
      .join('');
  };

  let bodyHtml = '';
  let fixedSummaryHtml = '';
  let fixedCount = 0;
  let activeBlocksForSpeech: Array<{ type: 'h' | 'p'; text: string }> = [];
  let activeArticleTitle = '';
  let activeArticleTextForAi = '';

  const currentChapter = activeBook?.chapters[activeChapterIdx];
  const chapterHasRuby = Boolean(currentChapter?.blocks.some((b) => Boolean(b.rubyHtml)));

  if (activeTab === 'curated') {
    activeBlocksForSpeech = curatedBlocks;
    activeArticleTitle = currentCurated?.title || '';
    activeArticleTextForAi = curatedBlocks
      .slice(0, 6)
      .map((b) => b.text)
      .join('\n');
    if (currentCurated) {
      const rendered = await renderBlocksHtml(packId, curatedBlocks);
      bodyHtml = rendered.html;
      fixedSummaryHtml = rendered.summaryHtml;
      fixedCount = rendered.fixedCount;
    }
  } else if (activeTab === 'feeds' && liveArticle) {
    activeBlocksForSpeech = liveArticle.blocks;
    activeArticleTitle = liveArticle.title;
    activeArticleTextForAi = liveArticle.blocks
      .slice(0, 6)
      .map((b) => b.text)
      .join('\n');
    const rendered = await renderBlocksHtml(packId, liveArticle.blocks);
    bodyHtml = rendered.html;
    fixedSummaryHtml = rendered.summaryHtml;
    fixedCount = rendered.fixedCount;
  } else if (activeTab === 'books' && activeBook && currentChapter) {
    activeBlocksForSpeech = currentChapter.blocks;
    activeArticleTitle = `${activeBook.title} · ${currentChapter.title}`;
    activeArticleTextForAi = currentChapter.blocks
      .slice(0, 6)
      .map((b) => b.text)
      .join('\n');
    const rendered = await renderBlocksHtml(packId, currentChapter.blocks, showBookFurigana && chapterHasRuby);
    bodyHtml = rendered.html;
    fixedSummaryHtml = rendered.summaryHtml;
    fixedCount = rendered.fixedCount;
  }

  const countByKind = {
    all: mediaList.length,
    literature: mediaList.filter((m) => m.kind === 'literature').length,
    essay: mediaList.filter((m) => m.kind === 'essay').length,
    culture: mediaList.filter((m) => m.kind === 'culture').length,
  };

  const legendHtml =
    activeTab === 'books' && showBookFurigana && chapterHasRuby
      ? `<div class="muted" style="margin-top:6px;font-size:12px">Đang hiển thị Furigana gốc · Tắt Furigana để bật tô màu 4 nhóm ngữ pháp & cụm cố định.</div>`
      : highlightEnabled
        ? `<div class="row" style="gap:6px;margin-top:8px">
            ${pack.highlight_rules.groups
              .map(
                (g) =>
                  `<span class="badge" style="color:${esc(g.color)};background:${esc(g.bg)}">${esc(g.label)}</span>`,
              )
              .join('')}
            ${fixedCount > 0 ? `<span class="badge primary">📌 ${fixedCount} lượt cụm cố định</span>` : ''}
            <span class="muted" style="font-size:12px">Bấm cụm màu hoặc bôi đen từ để tra từ điển · Bấm đoạn văn để nghe</span>
          </div>`
        : `<div class="muted" style="margin-top:6px;font-size:12px">Bôi đen từ bất kỳ để tra từ điển & lưu SRS · Bấm đoạn văn để nghe</div>`;

  const ttsState = ttsPlayer.getState();
  const renderReadingToolbar = (readKey: string, isBook = false) => `
    <div class="row">
      <button class="btn sm primary" id="media-tts-play">▶ Nghe từ đầu</button>
      <button class="btn sm" id="media-tts-pause">${ttsState.state === 'paused' ? '▶ Tiếp tục' : '⏸ Tạm dừng'}</button>
      <button class="btn sm" id="media-tts-stop">⏹ Dừng</button>
      <button class="btn sm ${ttsLoop ? 'primary' : ''}" id="media-tts-loop" title="Lặp đoạn đang nghe">🔁</button>
      <select class="select" id="media-tts-rate" style="padding:3px 6px;font-size:12px">
        <option value="0.65" ${ttsRate === 0.65 ? 'selected' : ''}>0.65x</option>
        <option value="0.8" ${ttsRate === 0.8 ? 'selected' : ''}>0.8x</option>
        <option value="0.95" ${ttsRate === 0.95 ? 'selected' : ''}>0.95x</option>
        <option value="1.1" ${ttsRate === 1.1 ? 'selected' : ''}>1.1x</option>
        <option value="1.25" ${ttsRate === 1.25 ? 'selected' : ''}>1.25x</option>
      </select>
      ${
        isBook && chapterHasRuby
          ? `<button class="btn sm ${showBookFurigana ? 'primary' : ''}" id="book-toggle-ruby">${showBookFurigana ? 'あ Ẩn Furigana' : 'あ Hiện Furigana'}</button>`
          : ''
      }
      <button class="btn sm ${highlightEnabled ? 'primary' : ''}" id="media-toggle-hl">${highlightEnabled ? '🎨 Đang tô màu' : '🎨 Tô màu'}</button>
      ${highlightEnabled && !(isBook && showBookFurigana) ? fixedScopeSelectHtml('media-fixed-scope', fixedScope) : ''}
      ${
        !isBook
          ? `<button class="btn sm ${readSet.has(readKey) ? 'success' : ''}" id="media-mark-done" data-read-key="${esc(readKey)}">${readSet.has(readKey) ? '✓ Đã đọc' : 'Đánh dấu đã đọc'}</button>`
          : ''
      }
      <button class="btn sm" id="media-ask-ai">🤖 Hỏi AI</button>
    </div>`;

  const drawerToggleLabel =
    activeTab === 'curated'
      ? showMediaDrawer
        ? 'Ẩn danh sách'
        : `📚 Chọn bài (${filteredCurated.length})`
      : activeTab === 'feeds'
        ? showMediaDrawer
          ? 'Ẩn nguồn'
          : `🌐 Chọn nguồn & bài`
        : showMediaDrawer
          ? 'Ẩn tủ truyện'
          : `📕 Tủ truyện & Chương (${savedBooks.length})`;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Báo, Truyện & AI · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Tuyển tập ngoại tuyến · Nguồn báo/Aozora · Đọc tệp EPUB/TXT · Trình phát TTS & Tra từ 266k mục</div>
      </div>
      <div class="row">
        ${activeTab !== 'ai' ? `<button class="btn sm" id="media-toggle-drawer">${drawerToggleLabel}</button>` : ''}
        <button class="btn sm ${activeTab === 'curated' ? 'primary' : ''}" data-mtab="curated">📚 Chọn lọc (${mediaList.length})</button>
        <button class="btn sm ${activeTab === 'feeds' ? 'primary' : ''}" data-mtab="feeds">🌐 Nguồn (${pack.sources.length})</button>
        <button class="btn sm ${activeTab === 'books' ? 'primary' : ''}" data-mtab="books">📕 Truyện EPUB/TXT</button>
        <button class="btn sm ${activeTab === 'ai' ? 'primary' : ''}" data-mtab="ai">🤖 Gia sư AI</button>
      </div>
    </div>

    ${
      activeTab === 'curated'
        ? `
        <div class="reader-layout ${showMediaDrawer ? '' : 'drawer-hidden'}">
          ${
            showMediaDrawer
              ? `<aside class="card reader-sidebar">
                  <div style="font-weight:700;margin-bottom:8px">Bài đọc ngắn chất lượng</div>
                  <div class="row" style="gap:4px;margin-bottom:8px">
                    <button class="btn sm ${curatedFilter === 'all' ? 'primary' : ''}" data-cf="all">Tất cả (${countByKind.all})</button>
                    <button class="btn sm ${curatedFilter === 'literature' ? 'primary' : ''}" data-cf="literature">Văn học (${countByKind.literature})</button>
                    <button class="btn sm ${curatedFilter === 'essay' ? 'primary' : ''}" data-cf="essay">Tùy bút (${countByKind.essay})</button>
                    <button class="btn sm ${curatedFilter === 'culture' ? 'primary' : ''}" data-cf="culture">Văn hoá (${countByKind.culture})</button>
                  </div>
                  <div class="reader-list">
                    ${
                      filteredCurated.length === 0
                        ? `<div class="muted">Chưa có bài đọc trong mục này.</div>`
                        : filteredCurated
                            .map((m) => {
                              const chars = (m.transcript || []).reduce((acc, x) => acc + String(x?.text || '').length, 0);
                              const isDone = readSet.has(m.id);
                              return `
                                <button class="reader-list-item ${m.id === currentCurated?.id ? 'active' : ''}" data-cur-id="${esc(m.id)}">
                                  <div class="row" style="justify-content:space-between">
                                    <span class="badge">${esc(kindLabel(m.kind))}</span>
                                    <span class="muted" style="font-size:11px">${isDone ? '✓ Đã đọc · ' : ''}${chars} chữ</span>
                                  </div>
                                  <div style="font-weight:600;margin-top:4px">${esc(m.title)}</div>
                                </button>`;
                            })
                            .join('')
                    }
                  </div>
                </aside>`
              : ''
          }

          <div>
            ${
              currentCurated
                ? `
                <div class="card" style="margin-bottom:12px">
                  <div class="row" style="margin-bottom:6px">
                    <span class="badge">${esc(kindLabel(currentCurated.kind))}</span>
                    <span class="badge">${esc(currentCurated.level || pack.manifest.default_level)}</span>
                    ${currentCurated.url ? `<a class="btn sm" href="${esc(currentCurated.url)}" target="_blank" rel="noopener noreferrer">🔗 Nguồn gốc</a>` : ''}
                    <span class="spacer"></span>
                    <input class="input" id="media-lookup-input" placeholder="Tra từ nhanh..." style="width:135px" />
                    <button class="btn sm" id="media-lookup-btn">Tra từ</button>
                  </div>
                  <h2 style="margin:4px 0 8px;font-size:19px">${esc(currentCurated.title)}</h2>
                  <div class="muted" style="margin-bottom:10px">${esc(currentCurated.notes)}</div>
                  ${renderReadingToolbar(currentCurated.id)}
                  ${legendHtml}
                </div>
                <div class="card reader-prose-card" id="media-reading-body">
                  ${bodyHtml}
                </div>
                ${fixedSummaryHtml}`
                : `<div class="card muted">Chưa có tuyển tập nào trong gói này.</div>`
            }
          </div>
        </div>`
        : activeTab === 'feeds'
          ? `
        <div class="reader-layout ${showMediaDrawer ? '' : 'drawer-hidden'}">
          ${
            showMediaDrawer
              ? `<aside class="card reader-sidebar">
                  <div style="font-weight:700;margin-bottom:8px">Nguồn báo & Văn học (${pack.sources.length})</div>
                  <div style="display:grid;gap:6px;margin-bottom:12px;max-height:240px;overflow:auto">
                    ${pack.sources
                      .map(
                        (s) => `
                        <button class="reader-list-item ${s.id === activeSource?.id ? 'active' : ''}" data-src-id="${esc(s.id)}">
                          <div class="row" style="justify-content:space-between">
                            <b>${esc(s.name)}</b>
                            <span class="badge">${esc(kindLabel(s.kind))}</span>
                          </div>
                          ${s.description ? `<div class="muted" style="font-size:11px;margin-top:2px">${esc(s.description)}</div>` : ''}
                        </button>`,
                      )
                      .join('')}
                  </div>
                  ${
                    activeSource
                      ? `<div class="row" style="margin-bottom:8px">
                          <button class="btn sm primary" id="feed-refresh" ${feedLoading ? 'disabled' : ''}>${feedLoading ? '⏳ Đang tải...' : '↻ Tải danh sách bài'}</button>
                          <input class="input" id="feed-filter" placeholder="Lọc tiêu đề..." value="${esc(feedFilterText)}" style="flex:1;min-width:90px" />
                        </div>`
                      : ''
                  }
                  ${feedError ? `<div class="badge warn" style="margin-bottom:8px;white-space:normal">${esc(feedError)}</div>` : ''}
                  <div class="reader-list" id="feed-list-container">
                    ${
                      !cachedHeadlines
                        ? `<div class="muted">Bấm <b>↻ Tải danh sách bài</b> để lấy các bài viết mới nhất từ <b>${esc(activeSource?.name || '')}</b>.</div>`
                        : renderHeadlineItems(cachedHeadlines)
                    }
                  </div>
                </aside>`
              : ''
          }

          <div>
            <div class="card" style="margin-bottom:12px">
              <div class="row">
                <input class="input" id="custom-article-url" placeholder="Dán URL bài viết tiếng ${esc(pack.manifest.name)} để trích xuất sạch..." value="${esc(customUrlValue)}" style="flex:1;min-width:170px" />
                <button class="btn sm primary" id="open-custom-url" ${articleLoading ? 'disabled' : ''}>Tải URL</button>
                <input class="input" id="media-lookup-input" placeholder="Tra từ..." style="width:120px" />
                <button class="btn sm" id="media-lookup-btn">Tra</button>
              </div>
            </div>

            ${
              articleLoading
                ? `<div class="card">⏳ Đang tải và tách nội dung sạch từ bài viết...</div>`
                : articleError
                  ? `<div class="card"><div class="badge warn" style="white-space:normal">${esc(articleError)}</div></div>`
                  : liveArticle
                    ? `
                    <div class="card" style="margin-bottom:12px">
                      <div class="row" style="margin-bottom:6px">
                        <span class="badge">${esc(liveArticleSource || 'Bài trực tuyến')}</span>
                        <span class="badge">${liveArticle.charCount} chữ</span>
                        ${liveArticle.author ? `<span class="muted">${esc(liveArticle.author)}</span>` : ''}
                        <a class="btn sm" href="${esc(liveArticle.url)}" target="_blank" rel="noopener noreferrer">🔗 Bài gốc</a>
                      </div>
                      <h2 style="margin:4px 0 10px;font-size:19px">${esc(liveArticle.title)}</h2>
                      ${renderReadingToolbar(liveArticle.url)}
                      ${legendHtml}
                    </div>
                    <div class="card reader-prose-card" id="media-reading-body">
                      ${bodyHtml}
                    </div>
                    ${fixedSummaryHtml}`
                    : `<div class="card muted">Bấm <b>🌐 Chọn nguồn & bài</b> (hoặc chọn nguồn bên trái như <b>nippon.com</b>, <b>東洋経済</b>, <b>Wikipedia</b>, <b>青空文庫</b>) để tải và đọc ngay trong app.</div>`
            }
          </div>
        </div>`
          : activeTab === 'books'
            ? `
        <div class="reader-layout ${showMediaDrawer ? '' : 'drawer-hidden'}">
          ${
            showMediaDrawer
              ? `<aside class="card reader-sidebar">
                  <div style="font-weight:700;margin-bottom:8px">Nạp truyện (.epub · .txt)</div>
                  <label class="btn primary sm" style="display:inline-flex;justify-content:center;width:100%;margin-bottom:8px">
                    ${bookImporting ? '⏳ Đang nạp truyện...' : '📂 Chọn tệp .EPUB / .TXT'}
                    <input type="file" id="book-file-input" accept=".epub,.txt,text/plain,application/epub+zip" style="display:none" ${bookImporting ? 'disabled' : ''} />
                  </label>
                  ${bookImportError ? `<div class="badge unknown" style="margin-bottom:8px;white-space:normal">${esc(bookImportError)}</div>` : ''}
                  <div class="muted" style="font-size:11.5px;margin-bottom:8px">Tự tách chương, giữ tùy chọn Furigana, hỗ trợ UTF-8 / Shift_JIS, lưu ngoại tuyến ngay trên máy.</div>
                  <div style="font-weight:700;margin-bottom:6px">Tủ truyện đã lưu (${savedBooks.length})</div>
                  <div class="reader-list" style="max-height:200px;margin-bottom:10px">
                    ${
                      savedBooks.length === 0
                        ? `<div class="muted">Chưa có truyện nào. Hãy chọn tệp .epub hoặc .txt ở trên!</div>`
                        : savedBooks
                            .map((b) => {
                              const prog = bookStore.getProgress(b.id);
                              const chLabel = prog ? `Chương ${prog.chapterIdx + 1}/${b.chapterCount}` : `${b.chapterCount} chương`;
                              return `
                                <div class="reader-list-item ${b.id === activeBook?.id ? 'active' : ''}" style="display:flex;gap:6px;align-items:center">
                                  <button type="button" data-open-book="${esc(b.id)}" style="flex:1;background:transparent;border:0;color:inherit;text-align:left;cursor:pointer;padding:0">
                                    <div style="font-weight:600">${esc(b.title)}</div>
                                    <div class="muted" style="font-size:11px">${b.format.toUpperCase()} · ${chLabel} · ${b.totalChars.toLocaleString('vi-VN')} chữ</div>
                                  </button>
                                  <button type="button" class="btn sm" data-del-book="${esc(b.id)}" title="Xoá truyện">✕</button>
                                </div>`;
                            })
                            .join('')
                    }
                  </div>
                  ${
                    activeBook
                      ? `<div style="font-weight:700;margin-bottom:6px">Mục lục (${activeBook.chapters.length} phần)</div>
                         <div class="reader-list" style="max-height:230px">
                           ${activeBook.chapters
                             .map(
                               (ch, ci) => `
                                 <button type="button" class="reader-list-item ${ci === activeChapterIdx ? 'active' : ''}" data-book-ch="${ci}">
                                   <div style="font-weight:600;font-size:12.5px">${ci + 1}. ${esc(ch.title)}</div>
                                   <div class="muted" style="font-size:11px">${ch.charCount.toLocaleString('vi-VN')} chữ</div>
                                 </button>`,
                             )
                             .join('')}
                         </div>`
                      : ''
                  }
                </aside>`
              : ''
          }

          <div>
            ${
              activeBook && currentChapter
                ? `
                <div class="card" style="margin-bottom:12px">
                  <div class="row" style="margin-bottom:6px">
                    <span class="badge">${activeBook.format.toUpperCase()}</span>
                    <span class="badge">Phần ${activeChapterIdx + 1}/${activeBook.chapters.length}</span>
                    <span class="muted">${esc(activeBook.author)}</span>
                    <span class="spacer"></span>
                    <input class="input" id="media-lookup-input" placeholder="Tra từ nhanh..." style="width:130px" />
                    <button class="btn sm" id="media-lookup-btn">Tra</button>
                  </div>
                  <h2 style="margin:4px 0 8px;font-size:19px">${esc(activeBook.title)}</h2>
                  <div class="row" style="margin-bottom:10px">
                    <button class="btn sm" id="book-ch-prev" ${activeChapterIdx <= 0 ? 'disabled' : ''}>← Trước</button>
                    <select class="select" id="book-ch-select" style="flex:1;min-width:140px;max-width:340px">
                      ${activeBook.chapters
                        .map((c, i) => `<option value="${i}" ${i === activeChapterIdx ? 'selected' : ''}>${i + 1}. ${esc(c.title)}</option>`)
                        .join('')}
                    </select>
                    <button class="btn sm" id="book-ch-next" ${activeChapterIdx + 1 >= activeBook.chapters.length ? 'disabled' : ''}>Tiếp →</button>
                  </div>
                  ${renderReadingToolbar(activeBook.id, true)}
                  ${legendHtml}
                </div>
                <div class="card reader-prose-card" id="media-reading-body">
                  ${bodyHtml}
                </div>
                <div class="row" style="margin-top:12px;justify-content:space-between">
                  <button class="btn sm" id="book-ch-prev-bottom" ${activeChapterIdx <= 0 ? 'disabled' : ''}>← Chương trước</button>
                  <button class="btn sm primary" id="book-ch-next-bottom" ${activeChapterIdx + 1 >= activeBook.chapters.length ? 'disabled' : ''}>Chương tiếp →</button>
                </div>
                ${fixedSummaryHtml}`
                : `<div class="card">
                    <h3>📕 Đọc truyện Light Novel / Sách tiếng ${esc(pack.manifest.name)} (.EPUB & .TXT)</h3>
                    <p class="muted">Nạp tệp truyện <code>.epub</code> hoặc <code>.txt</code> từ máy để đọc ngoại tuyến với tô màu 4 nhóm từ loại, nhận diện 1.427 cụm cố định, tra từ điển 266k mục và nghe TTS từng đoạn.</p>
                    <label class="btn primary">
                      📂 Chọn tệp .EPUB hoặc .TXT
                      <input type="file" id="book-file-input-empty" accept=".epub,.txt,text/plain,application/epub+zip" style="display:none" />
                    </label>
                    ${bookImportError ? `<div class="badge unknown" style="margin-top:10px;white-space:normal">${esc(bookImportError)}</div>` : ''}
                  </div>`
            }
          </div>
        </div>`
            : `
        <div class="card">
          <h3>Hội thoại, Dịch thuật & Sửa câu với AI (${esc(store.settings.aiModel)})</h3>
          <div class="muted" style="margin-bottom:10px">
            ${store.settings.aiKey ? 'Đã cấu hình khóa API. Bạn có thể hỏi giải thích ngữ pháp, dịch đoạn vừa đọc hoặc luyện viết.' : 'Nhập khóa API tương thích với OpenAI hoặc Gemini trong mục Gói & Cài đặt.'}
          </div>
          <div id="ai-log" style="display:grid;gap:8px;margin-bottom:10px">
            ${aiHistory
              .map(
                (m) => `
                <div style="padding:10px;border-radius:9px;background:${m.role === 'user' ? 'var(--accent-soft)' : 'var(--surface-2)'}">
                  <b>${m.role === 'user' ? 'Bạn' : 'AI Gia sư'}:</b>
                  <div style="white-space:pre-wrap;margin-top:4px">${esc(m.content)}</div>
                </div>`,
              )
              .join('')}
          </div>
          <textarea class="textarea" id="ai-input" placeholder="Nhập câu hỏi, đoạn văn tiếng ${esc(pack.manifest.native_name)} cần dịch/phân tích hoặc câu tự viết để AI sửa...">${esc(aiInputDraft)}</textarea>
          <div class="row" style="margin-top:8px">
            <button class="btn primary" id="ai-send" ${aiSending ? 'disabled' : ''}>${aiSending ? '⏳ Đang trả lời...' : 'Gửi AI'}</button>
            <button class="btn sm" id="ai-clear">Xoá lịch sử trò chuyện</button>
          </div>
        </div>`
    }
  `;

  root.querySelector('#media-toggle-drawer')?.addEventListener('click', () => {
    showMediaDrawer = !showMediaDrawer;
    void renderMediaAi(root);
  });

  // Sub-tab switchers
  root.querySelectorAll<HTMLElement>('[data-mtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopMediaSpeech(root);
      activeTab = btn.dataset.mtab as MediaTab;
      if (isMobileViewport()) {
        if (activeTab === 'feeds' && !liveArticle) showMediaDrawer = true;
        else if (activeTab === 'books' && !activeBook) showMediaDrawer = true;
        else showMediaDrawer = false;
      }
      void renderMediaAi(root);
    });
  });

  // Curated filters & item selection
  root.querySelectorAll<HTMLElement>('[data-cf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopMediaSpeech(root);
      curatedFilter = btn.dataset.cf as CuratedFilter;
      void renderMediaAi(root);
    });
  });

  root.querySelectorAll<HTMLElement>('[data-cur-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopMediaSpeech(root);
      selectedCuratedId = btn.dataset.curId || '';
      if (isMobileViewport()) showMediaDrawer = false;
      void renderMediaAi(root);
    });
  });

  // Book import & chapter navigation handlers
  const handleBookFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    bookImporting = true;
    bookImportError = '';
    void renderMediaAi(root);
    try {
      const parsed = await parseBookFile(file);
      await bookStore.saveBook(parsed);
      selectedBookId = parsed.id;
      activeBook = parsed;
      activeChapterIdx = 0;
      bookStore.saveProgress(parsed.id, 0, 0);
      if (isMobileViewport()) showMediaDrawer = false;
      showToast(`Đã nạp "${parsed.title}" (${parsed.chapters.length} phần)`);
    } catch (err) {
      bookImportError = err instanceof Error ? err.message : String(err);
    } finally {
      bookImporting = false;
      void renderMediaAi(root);
    }
  };

  root.querySelector<HTMLInputElement>('#book-file-input')?.addEventListener('change', (e) => {
    void handleBookFile(e.target as HTMLInputElement);
  });
  root.querySelector<HTMLInputElement>('#book-file-input-empty')?.addEventListener('change', (e) => {
    void handleBookFile(e.target as HTMLInputElement);
  });

  root.querySelectorAll<HTMLElement>('[data-open-book]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopMediaSpeech(root);
      selectedBookId = btn.dataset.openBook || '';
      activeBook = null;
      if (isMobileViewport()) showMediaDrawer = false;
      void renderMediaAi(root);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-del-book]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const bid = btn.dataset.delBook || '';
      if (!bid) return;
      await bookStore.deleteBook(bid);
      if (selectedBookId === bid) {
        selectedBookId = '';
        activeBook = null;
        activeChapterIdx = 0;
      }
      showToast('Đã xoá truyện khỏi tủ');
      void renderMediaAi(root);
    });
  });

  const goChapter = (nextIdx: number) => {
    if (!activeBook) return;
    const clamped = Math.max(0, Math.min(activeBook.chapters.length - 1, nextIdx));
    stopMediaSpeech(root);
    activeChapterIdx = clamped;
    bookStore.saveProgress(activeBook.id, clamped, 0);
    if (isMobileViewport()) showMediaDrawer = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    void renderMediaAi(root);
  };

  root.querySelectorAll<HTMLElement>('[data-book-ch]').forEach((btn) => {
    btn.addEventListener('click', () => goChapter(Number(btn.dataset.bookCh)));
  });
  root.querySelector<HTMLSelectElement>('#book-ch-select')?.addEventListener('change', (e) => {
    goChapter(Number((e.target as HTMLSelectElement).value));
  });
  root.querySelector('#book-ch-prev')?.addEventListener('click', () => goChapter(activeChapterIdx - 1));
  root.querySelector('#book-ch-next')?.addEventListener('click', () => goChapter(activeChapterIdx + 1));
  root.querySelector('#book-ch-prev-bottom')?.addEventListener('click', () => goChapter(activeChapterIdx - 1));
  root.querySelector('#book-ch-next-bottom')?.addEventListener('click', () => goChapter(activeChapterIdx + 1));
  root.querySelector('#book-toggle-ruby')?.addEventListener('click', () => {
    showBookFurigana = !showBookFurigana;
    void renderMediaAi(root);
  });

  // Feeds actions
  const triggerFeedLoad = async (source: SourceEntry, forceRefresh = false) => {
    const cacheKey = `${packId}:${source.id}`;
    if (!forceRefresh && feedCache.has(cacheKey)) {
      void renderMediaAi(root);
      return;
    }
    feedLoading = true;
    feedError = '';
    void renderMediaAi(root);
    try {
      const candidates = await fetchSourceCandidates(source);
      feedCache.set(cacheKey, candidates);
    } catch (err) {
      feedError = err instanceof Error ? err.message : String(err);
    } finally {
      feedLoading = false;
      void renderMediaAi(root);
    }
  };

  root.querySelectorAll<HTMLElement>('[data-src-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedSourceId = btn.dataset.srcId || '';
      feedError = '';
      const src = pack.sources.find((s) => s.id === selectedSourceId);
      if (src) {
        void triggerFeedLoad(src, false);
      } else {
        void renderMediaAi(root);
      }
    });
  });

  root.querySelector('#feed-refresh')?.addEventListener('click', () => {
    if (activeSource) {
      void triggerFeedLoad(activeSource, true);
    }
  });

  const openArticleUrl = async (url: string, sourceLabel?: string) => {
    stopMediaSpeech(root);
    selectedHeadlineUrl = url;
    articleLoading = true;
    articleError = '';
    if (isMobileViewport()) showMediaDrawer = false;
    void renderMediaAi(root);
    try {
      liveArticle = await fetchFullArticle(url);
      liveArticleSource = sourceLabel || new URL(url).hostname;
    } catch (err) {
      articleError = err instanceof Error ? err.message : String(err);
    } finally {
      articleLoading = false;
      void renderMediaAi(root);
    }
  };

  const bindHeadlineClicks = () => {
    root.querySelectorAll<HTMLElement>('[data-open-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const url = btn.dataset.openUrl || '';
        if (url) void openArticleUrl(url, activeSource?.name);
      });
    });
  };
  bindHeadlineClicks();

  root.querySelector<HTMLInputElement>('#feed-filter')?.addEventListener('input', (e) => {
    feedFilterText = (e.target as HTMLInputElement).value;
    const container = root.querySelector<HTMLElement>('#feed-list-container');
    if (container && cachedHeadlines) {
      container.innerHTML = renderHeadlineItems(cachedHeadlines);
      bindHeadlineClicks();
    }
  });

  root.querySelector('#open-custom-url')?.addEventListener('click', () => {
    const val = root.querySelector<HTMLInputElement>('#custom-article-url')?.value.trim() || '';
    customUrlValue = val;
    if (!val) {
      showToast('Hãy dán URL bài viết hợp lệ');
      return;
    }
    void openArticleUrl(val);
  });

  // Reading toolbar & unified TTS Player actions
  root.querySelector('#media-tts-play')?.addEventListener('click', () => {
    playMediaBlocks(root, activeBlocksForSpeech, pack.manifest.tts.bcp47, activeArticleTitle || 'Đọc bài', 0);
  });
  root.querySelector('#media-tts-pause')?.addEventListener('click', () => {
    ttsPlayer.togglePause();
    const btn = root.querySelector('#media-tts-pause');
    if (btn) btn.textContent = ttsPlayer.getState().state === 'paused' ? '▶ Tiếp tục' : '⏸ Tạm dừng';
  });
  root.querySelector('#media-tts-stop')?.addEventListener('click', () => stopMediaSpeech(root));
  root.querySelector('#media-tts-loop')?.addEventListener('click', () => {
    ttsLoop = !ttsLoop;
    ttsPlayer.setLoopSingle(ttsLoop);
    root.querySelector('#media-tts-loop')?.classList.toggle('primary', ttsLoop);
  });
  root.querySelector<HTMLSelectElement>('#media-tts-rate')?.addEventListener('change', (e) => {
    ttsRate = Number((e.target as HTMLSelectElement).value) || 0.95;
    ttsPlayer.setRate(ttsRate);
  });
  root.querySelector('#media-toggle-hl')?.addEventListener('click', () => {
    highlightEnabled = !highlightEnabled;
    void renderMediaAi(root);
  });
  root.querySelector<HTMLSelectElement>('#media-fixed-scope')?.addEventListener('change', (e) => {
    fixedScope = ((e.target as HTMLSelectElement).value as FixedScope) || 'ALL';
    void renderMediaAi(root);
  });
  root.querySelector('#media-mark-done')?.addEventListener('click', (e) => {
    const key = (e.currentTarget as HTMLElement).dataset.readKey || '';
    if (!key) return;
    const nowDone = toggleReadMark(packId, key);
    showToast(nowDone ? 'Đã đánh dấu đã đọc' : 'Đã bỏ đánh dấu');
    void renderMediaAi(root);
  });
  root.querySelector('#media-ask-ai')?.addEventListener('click', () => {
    aiInputDraft = `Hãy dịch sang tiếng Việt và giải thích từ vựng/ngữ pháp N2-N1 quan trọng trong bài "${activeArticleTitle}":\n\n${activeArticleTextForAi.slice(0, 900)}`;
    activeTab = 'ai';
    void renderMediaAi(root);
  });

  // Tap paragraph (when not selecting text / clicking colored term) to play TTS from that paragraph
  root.querySelectorAll<HTMLElement>('.media-reading-text[data-pidx]').forEach((pEl) => {
    pEl.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('.token-span')) return;
      if ((window.getSelection()?.toString().trim() || '').length > 0) return;
      const idx = Number(pEl.dataset.pidx);
      playMediaBlocks(root, activeBlocksForSpeech, pack.manifest.tts.bcp47, activeArticleTitle || 'Đọc bài', idx);
    });
  });

  bindDictLookupArea(
    root,
    '#media-reading-body',
    '#media-lookup-input',
    '#media-lookup-btn',
    packId,
    pack.manifest.tts.bcp47,
  );

  // AI Tutor handlers
  root.querySelector<HTMLTextAreaElement>('#ai-input')?.addEventListener('input', (e) => {
    aiInputDraft = (e.target as HTMLTextAreaElement).value;
  });
  root.querySelector('#ai-clear')?.addEventListener('click', () => {
    aiHistory.length = 0;
    aiInputDraft = '';
    void renderMediaAi(root);
  });
  root.querySelector('#ai-send')?.addEventListener('click', async () => {
    const prompt = (root.querySelector<HTMLTextAreaElement>('#ai-input')?.value || '').trim();
    if (!prompt) return;
    if (!store.settings.aiKey) {
      showToast('Hãy nhập khóa API trong mục Gói & Cài đặt trước');
      return;
    }
    aiInputDraft = '';
    aiSending = true;
    aiHistory.push({ role: 'user', content: prompt });
    void renderMediaAi(root);
    try {
      const res = await fetch(store.settings.aiEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${store.settings.aiKey}`,
        },
        body: JSON.stringify({
          model: store.settings.aiModel,
          messages: [
            {
              role: 'system',
              content: `Bạn là gia sư ${pack.manifest.name}. Hãy giải thích, dịch tự nhiên hoặc sửa câu của học viên ngắn gọn, rõ ràng bằng tiếng Việt.`,
            },
            ...aiHistory,
          ],
        }),
      });
      const json = await res.json();
      const reply = json?.choices?.[0]?.message?.content || JSON.stringify(json);
      aiHistory.push({ role: 'assistant', content: reply });
    } catch (err) {
      aiHistory.push({ role: 'assistant', content: `Lỗi gọi API: ${String(err)}` });
    } finally {
      aiSending = false;
      void renderMediaAi(root);
    }
  });
}
