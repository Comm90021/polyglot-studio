import { api } from '../core/bridge';
import { store, type RouteId } from '../core/store';
import { esc } from '../core/ui';

export async function renderDashboard(root: HTMLElement, navigate: (r: RouteId) => void): Promise<void> {
  const pack = store.activePack;
  if (!pack) {
    root.innerHTML = `<div class="card">Chưa có gói ngôn ngữ nào trong thư mục <code>packs/</code>.</div>`;
    return;
  }

  const dash = await api.getDashboard(pack.manifest.id, pack.manifest.default_level);
  const acc = dash.attempts_total > 0 ? Math.round((dash.attempts_correct / dash.attempts_total) * 100) : 0;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Hôm nay · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Gói đang active: <b>${esc(pack.manifest.id)}</b> (${esc(pack.manifest.native_name)}) · ${pack.has_content_db ? 'SQLite đầy đủ' : 'Dữ liệu mẫu (chạy importer để nạp full)'}</div>
      </div>
      <div class="row">
        <button class="btn primary" data-go="vocab" data-intent="vocab_srs">Ôn SRS (${dash.srs_due})</button>
        <button class="btn" data-go="exam" data-intent="exam_practice">🎯 Luyện từng câu</button>
        <button class="btn" data-go="exam" data-intent="exam_draw">🎲 Bốc đề thi thử</button>
      </div>
    </div>

    <div class="grid-cards">
      <div class="card">
        <div class="muted">Thẻ SRS đến hạn</div>
        <div class="kpi">${dash.srs_due} <span class="muted" style="font-size:14px">/ ${dash.srs_total}</span></div>
        <div class="muted">Thuật toán 5 hộp (1 · 3 · 7 · 14 · 30 ngày)</div>
      </div>
      <div class="card">
        <div class="muted">Từ vựng lưới</div>
        <div class="kpi">${dash.vocab_known} <span class="muted" style="font-size:14px">/ ${dash.vocab_total}</span></div>
        <div class="muted">Đánh dấu chưa thuộc: <b>${dash.vocab_unknown}</b></div>
      </div>
      <div class="card">
        <div class="muted">Bài đọc hiểu</div>
        <div class="kpi">${dash.articles_done} <span class="muted" style="font-size:14px">/ ${dash.articles_total}</span></div>
        <div class="muted">Tô màu theo ${pack.highlight_rules.groups.length} nhóm quy tắc</div>
      </div>
      <div class="card">
        <div class="muted">Tỉ lệ làm câu hỏi</div>
        <div class="kpi">${acc}%</div>
        <div class="muted">${dash.attempts_correct} / ${dash.attempts_total} câu đúng</div>
      </div>
    </div>

    ${
      dash.prediction
        ? `<div class="card" style="margin-bottom:16px">
            <h3>Dự đoán khả năng đỗ (${esc(pack.manifest.default_level)})</h3>
            <p class="muted">
              ${
                dash.prediction.probability !== null
                  ? `Xác suất ước tính: <b>${Math.round(dash.prediction.probability * 100)}%</b> (ngưỡng ${dash.prediction.pass_mark}/${dash.prediction.max_score}, độ tin cậy: ${esc(dash.prediction.confidence)})`
                  : `Cần thêm dữ liệu ở phần: <b>${esc(dash.prediction.missing.join(', '))}</b> để dự đoán tổng thể.`
              }
            </p>
            <div class="grid-cards">
              ${dash.prediction.sections
                .map(
                  (s) => `
                  <div class="card" style="box-shadow:none;background:var(--surface-2)">
                    <div class="muted">${esc(s.label)}</div>
                    <div style="font-size:20px;font-weight:700">${s.expected_score} điểm</div>
                    <div class="muted">Chính xác ${Math.round(s.accuracy * 100)}% · Khoảng ${Math.round(s.low_score)}–${Math.round(s.high_score)}</div>
                  </div>`,
                )
                .join('')}
            </div>
          </div>`
        : ''
    }

    <div class="card">
      <h3>Bắt đầu nhanh</h3>
      <div class="row" style="margin-top:8px">
        <button class="btn" data-go="vocab" data-intent="vocab_grid">🗂️ Quét từ vựng che cột</button>
        <button class="btn" data-go="vocab" data-intent="vocab_quiz">📝 Trắc nghiệm từ vựng</button>
        <button class="btn" data-go="reader">📖 Đọc & tô màu bài mới</button>
        <button class="btn" data-go="exam" data-intent="exam_practice">🎯 Luyện từng câu</button>
        <button class="btn" data-go="exam" data-intent="exam_draw">🎲 Bốc đề ngẫu nhiên</button>
        <button class="btn" data-go="exam" data-intent="exam_wrong">❌ Ôn câu sai</button>
        <button class="btn" data-go="media">📰 Báo, Nguồn đọc & AI</button>
        <button class="btn" data-go="media" data-intent="media_books">📕 Đọc truyện EPUB / TXT</button>
        <button class="btn" data-go="packs">🧩 Gói ngôn ngữ</button>
      </div>
    </div>
  `;

  root.querySelectorAll<HTMLElement>('[data-go]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.subIntent = btn.dataset.intent || '';
      navigate(btn.dataset.go as RouteId);
    });
  });
}
