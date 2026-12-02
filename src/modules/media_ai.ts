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
import { api } from '../core/bridge';
import { store } from '../core/store';
import type { MediaItem, SourceEntry, TokenSpan } from '../core/types';
import { esc, openDictPopup, renderTokenSpansHtml, showToast, speakText } from '../core/ui';

type MediaTab = 'curated' | 'feeds' | 'ai';
type CuratedFilter = 'all' | 'literature' | 'essay' | 'culture';

let activeTab: MediaTab = 'curated';
let curatedFilter: CuratedFilter = 'all';
let selectedCuratedId = '';
let selectedSourceId = '';
let selectedHeadlineUrl = '';
let feedFilterText = '';
let customUrlValue = '';
let highlightEnabled = true;

let feedLoading = false;
let feedError = '';
let articleLoading = false;
let articleError = '';
let liveArticle: ExtractedArticle | null = null;
let liveArticleSource = '';

let aiInputDraft = '';
let aiSending = false;
const aiHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
const feedCache = new Map<string, FeedCandidate[]>();

let ttsStopped = true;
let ttsRate = 0.95;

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

function stopMediaSpeech(): void {
  ttsStopped = true;
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

function speakParagraphQueue(paragraphs: string[], bcp47: string): void {
  const queue = paragraphs.map((s) => s.trim()).filter(Boolean);
  if (!queue.length) return;
  if (!('speechSynthesis' in window)) {
    showToast('Trình duyệt không hỗ trợ TTS');
    return;
  }
  stopMediaSpeech();
  ttsStopped = false;
  let idx = 0;
  const playNext = () => {
    if (ttsStopped || idx >= queue.length) {
      ttsStopped = true;
      return;
    }
    const utt = new SpeechSynthesisUtterance(queue[idx]);
    utt.lang = bcp47;
    utt.rate = ttsRate;
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((v) => v.lang.toLowerCase().startsWith(bcp47.slice(0, 2).toLowerCase()));
    if (match) utt.voice = match;
    utt.onend = () => {
      idx += 1;
      if (!ttsStopped) playNext();
    };
    utt.onerror = () => {
      ttsStopped = true;
    };
    window.speechSynthesis.speak(utt);
  };
  playNext();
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
  blocks: ArticleBlock[],
): Promise<string> {
  if (!blocks.length) {
    return '<div class="muted">Không có đoạn văn bản để hiển thị.</div>';
  }
  const tokenLines = highlightEnabled
    ? splitSpansByLine(await api.tokenizeText(packId, blocks.map((b) => b.text).join('\n')))
    : null;

  return blocks
    .map((block, idx) => {
      const inner = tokenLines?.[idx]?.length
        ? renderTokenSpansHtml(tokenLines[idx])
        : esc(block.text);
      if (block.type === 'h' || (block.text.startsWith('【') && block.text.endsWith('】'))) {
        const headingText = block.text.replace(/^【|】$/g, '');
        return `<h4 style="margin:14px 0 6px;color:var(--accent);font-size:16px">${esc(headingText)}</h4>`;
      }
      return `
        <div class="media-para-row" style="display:flex;gap:8px;align-items:flex-start;margin-bottom:10px">
          <button class="btn sm" data-speak-para="${idx}" title="Nghe đoạn này" style="flex:0 0 auto;padding:2px 7px;margin-top:3px">🔊</button>
          <p class="lang-text media-reading-text" style="margin:0;flex:1;line-height:1.95">${inner}</p>
        </div>`;
    })
    .join('');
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
  const packId = pack.manifest.id;
  const mediaList: MediaItem[] = await api.listMedia(packId);
  const readSet = getReadSet(packId);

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
  let activeBlocksForSpeech: ArticleBlock[] = [];
  let activeArticleTitle = '';
  let activeArticleTextForAi = '';

  if (activeTab === 'curated') {
    activeBlocksForSpeech = curatedBlocks;
    activeArticleTitle = currentCurated?.title || '';
    activeArticleTextForAi = curatedBlocks
      .slice(0, 6)
      .map((b) => b.text)
      .join('\n');
    bodyHtml = currentCurated ? await renderBlocksHtml(packId, curatedBlocks) : '';
  } else if (activeTab === 'feeds' && liveArticle) {
    activeBlocksForSpeech = liveArticle.blocks;
    activeArticleTitle = liveArticle.title;
    activeArticleTextForAi = liveArticle.blocks
      .slice(0, 6)
      .map((b) => b.text)
      .join('\n');
    bodyHtml = await renderBlocksHtml(packId, liveArticle.blocks);
  }

  const countByKind = {
    all: mediaList.length,
    literature: mediaList.filter((m) => m.kind === 'literature').length,
    essay: mediaList.filter((m) => m.kind === 'essay').length,
    culture: mediaList.filter((m) => m.kind === 'culture').length,
  };

  const legendHtml = highlightEnabled
    ? `<div class="row" style="gap:6px;margin-top:8px">
        ${pack.highlight_rules.groups
          .map(
            (g) =>
              `<span class="badge" style="color:${esc(g.color)};background:${esc(g.bg)}">${esc(g.label)}</span>`,
          )
          .join('')}
        <span class="muted" style="font-size:12px">Bấm từ được tô màu hoặc bôi đen từ bất kỳ để tra từ điển & lưu SRS</span>
      </div>`
    : `<div class="muted" style="margin-top:6px;font-size:12px">Bôi đen từ bất kỳ để tra từ điển & lưu SRS</div>`;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Báo, Nguồn đọc & AI · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Bài ngắn chọn lọc chất lượng (offline) · Nguồn báo, văn học & bách khoa uy tín · Tra từ 266k mục & Gia sư AI</div>
      </div>
      <div class="row">
        <button class="btn sm ${activeTab === 'curated' ? 'primary' : ''}" data-mtab="curated">📚 Tuyển tập chọn lọc (${mediaList.length})</button>
        <button class="btn sm ${activeTab === 'feeds' ? 'primary' : ''}" data-mtab="feeds">🌐 Nguồn uy tín (${pack.sources.length})</button>
        <button class="btn sm ${activeTab === 'ai' ? 'primary' : ''}" data-mtab="ai">🤖 Gia sư AI</button>
      </div>
    </div>

    ${
      activeTab === 'curated'
        ? `
        <div class="reader-layout">
          <aside class="card reader-sidebar">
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
          </aside>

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
                    <input class="input" id="media-lookup-input" placeholder="Tra từ nhanh..." style="width:140px" />
                    <button class="btn sm" id="media-lookup-btn">Tra từ</button>
                  </div>
                  <h2 style="margin:4px 0 8px;font-size:19px">${esc(currentCurated.title)}</h2>
                  <div class="muted" style="margin-bottom:10px">${esc(currentCurated.notes)}</div>
                  <div class="row">
                    <button class="btn sm primary" id="media-tts-play">▶ Nghe cả bài</button>
                    <button class="btn sm" id="media-tts-stop">⏹ Dừng</button>
                    <select class="select" id="media-tts-rate" style="padding:3px 6px;font-size:12px">
                      <option value="0.8" ${ttsRate === 0.8 ? 'selected' : ''}>0.8x</option>
                      <option value="0.95" ${ttsRate === 0.95 ? 'selected' : ''}>0.95x</option>
                      <option value="1.1" ${ttsRate === 1.1 ? 'selected' : ''}>1.1x</option>
                    </select>
                    <button class="btn sm ${highlightEnabled ? 'primary' : ''}" id="media-toggle-hl">${highlightEnabled ? '🎨 Đang tô màu' : '🎨 Tô màu'}</button>
                    <button class="btn sm ${readSet.has(currentCurated.id) ? 'success' : ''}" id="media-mark-done" data-read-key="${esc(currentCurated.id)}">${readSet.has(currentCurated.id) ? '✓ Đã đọc' : 'Đánh dấu đã đọc'}</button>
                    <button class="btn sm" id="media-ask-ai">🤖 Hỏi AI dịch & giải thích</button>
                  </div>
                  ${legendHtml}
                </div>
                <div class="card" id="media-reading-body">
                  ${bodyHtml}
                </div>`
                : `<div class="card muted">Chưa có tuyển tập nào trong gói này.</div>`
            }
          </div>
        </div>`
        : activeTab === 'feeds'
          ? `
        <div class="reader-layout">
          <aside class="card reader-sidebar">
            <div style="font-weight:700;margin-bottom:8px">Nguồn báo & Văn học (${pack.sources.length})</div>
            <div style="display:grid;gap:6px;margin-bottom:12px;max-height:260px;overflow:auto">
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
          </aside>

          <div>
            <div class="card" style="margin-bottom:12px">
              <div class="row">
                <input class="input" id="custom-article-url" placeholder="Hoặc dán URL bài viết tiếng ${esc(pack.manifest.name)} để trích xuất sạch..." value="${esc(customUrlValue)}" style="flex:1;min-width:200px" />
                <button class="btn sm primary" id="open-custom-url" ${articleLoading ? 'disabled' : ''}>Tải bài từ URL</button>
                <span class="spacer"></span>
                <input class="input" id="media-lookup-input" placeholder="Tra từ nhanh..." style="width:140px" />
                <button class="btn sm" id="media-lookup-btn">Tra từ</button>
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
                        <a class="btn sm" href="${esc(liveArticle.url)}" target="_blank" rel="noopener noreferrer">🔗 Mở bài gốc</a>
                      </div>
                      <h2 style="margin:4px 0 10px;font-size:19px">${esc(liveArticle.title)}</h2>
                      <div class="row">
                        <button class="btn sm primary" id="media-tts-play">▶ Nghe cả bài</button>
                        <button class="btn sm" id="media-tts-stop">⏹ Dừng</button>
                        <select class="select" id="media-tts-rate" style="padding:3px 6px;font-size:12px">
                          <option value="0.8" ${ttsRate === 0.8 ? 'selected' : ''}>0.8x</option>
                          <option value="0.95" ${ttsRate === 0.95 ? 'selected' : ''}>0.95x</option>
                          <option value="1.1" ${ttsRate === 1.1 ? 'selected' : ''}>1.1x</option>
                        </select>
                        <button class="btn sm ${highlightEnabled ? 'primary' : ''}" id="media-toggle-hl">${highlightEnabled ? '🎨 Đang tô màu' : '🎨 Tô màu'}</button>
                        <button class="btn sm ${readSet.has(liveArticle.url) ? 'success' : ''}" id="media-mark-done" data-read-key="${esc(liveArticle.url)}">${readSet.has(liveArticle.url) ? '✓ Đã đọc' : 'Đánh dấu đã đọc'}</button>
                        <button class="btn sm" id="media-ask-ai">🤖 Hỏi AI dịch & giải thích</button>
                      </div>
                      ${legendHtml}
                    </div>
                    <div class="card" id="media-reading-body">
                      ${bodyHtml}
                    </div>`
                    : `<div class="card muted">Chọn một nguồn bên trái (như <b>nippon.com</b>, <b>東洋経済</b>, <b>Wikipedia Bài chọn lọc</b> hoặc <b>青空文庫</b>), bấm <b>↻ Tải danh sách bài</b> rồi chọn bài để đọc ngay trong app với tô màu từ loại & tra từ điển offline.</div>`
            }
          </div>
        </div>`
          : `
        <div class="card">
          <h3>Hội thoại, Dịch thuật & Sửa câu với AI (${esc(store.settings.aiModel)})</h3>
          <div class="muted" style="margin-bottom:10px">
            ${store.settings.aiKey ? 'Đã cấu hình API Key. Bạn có thể hỏi giải thích ngữ pháp, dịch đoạn vừa đọc hoặc luyện viết.' : 'Chưa nhập API Key (vào tab Gói & Cài đặt để dán OpenAI/Gemini-compatible API Key).'}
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
            <button class="btn sm" id="ai-clear">Xoá lịch sử chat</button>
          </div>
        </div>`
    }
  `;

  // Sub-tab switchers
  root.querySelectorAll<HTMLElement>('[data-mtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopMediaSpeech();
      activeTab = btn.dataset.mtab as MediaTab;
      void renderMediaAi(root);
    });
  });

  // Curated filters & item selection
  root.querySelectorAll<HTMLElement>('[data-cf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopMediaSpeech();
      curatedFilter = btn.dataset.cf as CuratedFilter;
      void renderMediaAi(root);
    });
  });

  root.querySelectorAll<HTMLElement>('[data-cur-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopMediaSpeech();
      selectedCuratedId = btn.dataset.curId || '';
      void renderMediaAi(root);
    });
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
    stopMediaSpeech();
    selectedHeadlineUrl = url;
    articleLoading = true;
    articleError = '';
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

  // Reading toolbar actions
  root.querySelector('#media-tts-play')?.addEventListener('click', () => {
    speakParagraphQueue(
      activeBlocksForSpeech.filter((b) => b.type !== 'h').map((b) => b.text),
      pack.manifest.tts.bcp47,
    );
  });
  root.querySelector('#media-tts-stop')?.addEventListener('click', () => stopMediaSpeech());
  root.querySelector<HTMLSelectElement>('#media-tts-rate')?.addEventListener('change', (e) => {
    ttsRate = Number((e.target as HTMLSelectElement).value) || 0.95;
  });
  root.querySelector('#media-toggle-hl')?.addEventListener('click', () => {
    highlightEnabled = !highlightEnabled;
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

  // Paragraph TTS & Dictionary Popover
  root.querySelectorAll<HTMLElement>('[data-speak-para]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.speakPara);
      const text = activeBlocksForSpeech[idx]?.text || '';
      if (text) speakText(text, pack.manifest.tts.bcp47, ttsRate);
    });
  });

  const triggerLookup = (term: string) => {
    void openDictPopup(packId, pack.manifest.tts.bcp47, term);
  };
  root.querySelector('#media-lookup-btn')?.addEventListener('click', () => {
    const val = root.querySelector<HTMLInputElement>('#media-lookup-input')?.value || '';
    triggerLookup(val);
  });
  root.querySelectorAll<HTMLElement>('#media-reading-body .token-span').forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      triggerLookup(el.dataset.term || el.textContent || '');
    });
  });
  root.querySelector('#media-reading-body')?.addEventListener('mouseup', () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 1 && sel.length <= 24) {
      triggerLookup(sel);
    }
  });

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
      showToast('Hãy nhập API Key trong tab Gói & Cài đặt trước');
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
