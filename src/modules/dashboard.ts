import { api, isTauri } from '../core/bridge';
import { hub } from './hub';
import { store, type RouteId } from '../core/store';
import { esc } from '../core/ui';
import { examLevels, examSessions } from '../core/exam_logic';
import { icon, levelTabs, type Icon } from '../core/icons';

const number = (n: number) => n.toLocaleString('vi-VN');

export async function renderDashboard(root: HTMLElement, navigate: (r: RouteId) => void): Promise<void> {
  const pack = store.activePack;
  if (!pack) {
    root.innerHTML = `<div class="card">Chưa có gói ngôn ngữ nào trong thư mục <code>packs/</code>.</div>`;
    return;
  }

  const { id } = pack.manifest;
  const [papers, dash, books, statuses] = await Promise.all([
    api.listExams(id), api.getDashboard(id, store.examLevel), api.getVocabBooks(id), api.listQuestionStatuses(id),
  ]);
  const levels = examLevels(papers);
  const level = store.examLevel;
  const sessions = examSessions(papers, level).filter(s => !s.predicted);
  const total = sessions.reduce((sum, x) => sum + x.doc.question_count + (x.audio?.question_count || 0), 0);
  const years = sessions.map(s => s.doc.year).filter(Boolean);
  const ids = new Set(sessions.flatMap(s => [s.doc.id, s.audio?.id]));
  const attempts = statuses.filter(s => ids.has(s.exam_id) && s.attempts_count > 0);
  const correct = attempts.filter(s => s.is_correct).length;
  const course = id === 'ja' ? 'JLPT ' + level : pack.manifest.name.split(' (')[0] + ' ' + level;
  const date = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const action = (name: Icon, color: string, label: string, desc: string, route: RouteId, intent = '') =>
    `<button class="study-link card" data-go="${route}" data-intent="${intent}">
      <span class="study-icon ${color}">${icon(name)}</span>
      <span><strong>${label}</strong><small>${desc}</small></span>${icon('right')}
    </button>`;
  const progress = (label: string, value: number, max: number, color: string) =>
    `<div class="stat-line">
      <div><span>${label}</span><small><b>${number(value)}</b> / ${number(max)}</small></div>
      <progress class="${color}" max="${max || 1}" value="${value}"></progress>
    </div>`;

  root.innerHTML = `
    <header class="page-header dash-header">
      <h1 class="page-title">Hôm nay</h1>
      <div class="today-date">${icon('calendar')}${esc(date.charAt(0).toUpperCase() + date.slice(1))}</div>
    </header>
    ${id==='ja'&&isTauri()?`<section class="card" style="margin-bottom:16px">
      <h3>Học mỗi ngày · Đọc, nghe và Kaiwa</h3>
      <div class="row"><span class="muted">Mở gói học liệu cá nhân từ máy để bắt đầu.</span>
      <button class="btn primary" data-go="packs">Nhập gói học liệu</button></div></section>`:''}
    <section class="course-hero ${id === 'ja' ? 'japan' : ''}">
      <div class="hero-copy">
        ${levelTabs(levels, level) || `<span class="badge">${pack.has_content_db ? 'Bộ đề' : 'Dữ liệu mẫu'}</span>`}
        <h2>Ôn thi ${esc(course)}</h2>
        <p>${sessions.length} kỳ thi ${years.length && Math.max(...years) !== Math.min(...years) ? `(${Math.min(...years)}–${Math.max(...years)})` : ''} <span>·</span> ${number(total)} câu hỏi</p>
        <div class="row">
          <button class="btn primary" data-go="exam" data-intent="exam_practice">${icon('play')} Luyện từng câu</button>
          <button class="btn" data-go="exam" data-intent="exam_draw">${icon('shuffle')} Bốc đề thi thử</button>
        </div>
      </div>
    </section>
    <h2 class="dash-title">Học nhanh</h2>
    <div class="study-grid">
      ${id==='ja'?action('grammar','teal','Ngữ pháp','N5 – N1 · Ôn mẫu câu','grammar'):''}
      ${action('cards', 'rose', 'Từ vựng', id==='ja'?'Lộ trình và sổ từ':number(dash.vocab_total) + ' mục từ', 'vocab', id==='ja'?'':'vocab_grid')}
      ${action('book', 'teal', 'Đọc hiểu', number(dash.articles_total) + ' bài đọc', 'reader')}
      ${action('headphones', 'gold', 'Luyện nghe', number(sessions.reduce((n, s) => n + (s.audio?.question_count || 0), 0)) + ' câu nghe', 'exam', 'exam_listen')}
    </div>

    <div class="dash-columns">
      <section class="card paper-list">
        <div class="block-header"><h2>Đề thi gần đây</h2><button class="text-link" data-go="exam">Tất cả ${icon('arrow')}</button></div>
        ${sessions.slice(0, 3).map(({ doc, audio }) => `
          <div class="paper-row">
            <div class="paper-icon">${icon('file')}</div>
            <div class="paper-label">
              <b>${esc(doc.label)}</b>
              <span>${doc.question_count} câu đọc${audio ? ` · ${audio.question_count} câu nghe` : ''}</span>
            </div>
            <div class="row">
              <button class="btn sm" data-go="exam" data-intent="browse:${esc(doc.id)}">Xem đề</button>
              ${audio ? `<button class="btn sm" data-go="exam" data-intent="browse:${esc(audio.id)}" aria-label="Nghe ${esc(doc.label)}">${icon('headphones')}</button>` : ''}
              <button class="btn sm start-mock" data-go="exam" data-intent="mock:${esc(doc.id)}">Thi thử</button>
            </div>
          </div>`).join('') || '<p class="muted">Chưa có đề ở cấp độ này.</p>'}
      </section>
      <section class="card progress-card">
        <div class="block-header"><h2>Tiến độ học tập</h2></div>
        ${progress('Câu đã làm · ' + esc(level), attempts.length, total, 'rose')}
        ${progress('Từ đã thuộc', dash.vocab_known, dash.vocab_total, 'gold')}
        ${progress('Bài đã đọc', dash.articles_done, dash.articles_total, 'teal')}
        <div class="progress-note">${icon('target')} Tỉ lệ đúng ${esc(level)}<strong>${attempts.length ? Math.round(correct * 100 / attempts.length) + '%' : '—'}</strong></div>
      </section>
    </div>
    <div class="more-tools row">
      ${books.some(b => b.id === 'TET') ? '<button class="btn" data-go="vocab" data-intent="vocab_tettei">Goi Tettei N1</button>' : ''}
      <button class="btn" data-go="vocab" data-intent="vocab_quiz">Trắc nghiệm từ vựng</button>
      <button class="btn" data-go="vocab" data-intent="vocab_srs">Thẻ đến hạn (${dash.srs_due})</button>
      <button class="btn" data-go="exam" data-intent="exam_wrong">Ôn câu sai</button>
      <button class="btn" data-go="media" data-intent="media_books">Đọc EPUB / TXT</button>
    </div>
    ${dash.prediction ? `<section class="card">
      <h3>Dự đoán khả năng đỗ ${esc(level)}</h3>
      <p class="muted">${dash.prediction.probability === null
        ? 'Cần luyện thêm các phần ' + esc(dash.prediction.missing.join(', '))
        : `Xác suất ước tính ${Math.round(dash.prediction.probability * 100)}% · Độ tin cậy ${esc(dash.prediction.confidence)}`}</p>
      <div class="row">${dash.prediction.sections.map(s => `<span class="badge">${esc(s.label)} · ${s.expected_score} điểm (${Math.round(s.low_score)}–${Math.round(s.high_score)})</span>`).join('')}</div>
    </section>` : ''}
  `;

  void hub(root,navigate,false);
  root.querySelectorAll<HTMLElement>('[data-level]').forEach(btn => {
    btn.onclick = () => {
      store.selectLevel(btn.dataset.level!);
      void renderDashboard(root, navigate);
    };
  });
  root.querySelectorAll<HTMLElement>('[data-go]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.subIntent = btn.dataset.intent || '';
      navigate(btn.dataset.go as RouteId);
    });
  });
}
