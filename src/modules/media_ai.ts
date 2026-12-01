import { api } from '../core/bridge';
import { store } from '../core/store';
import { esc, showToast, speakText } from '../core/ui';
import type { MediaItem } from '../core/types';

const aiHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];

function extractYoutubeId(url: string): string | null {
  const m = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

export async function renderMediaAi(root: HTMLElement): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  const packId = pack.manifest.id;
  const mediaList: MediaItem[] = await api.listMedia(packId);
  const current = mediaList[0];
  const ytId = current ? extractYoutubeId(current.url) : null;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Báo, Video & AI · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Nguồn RSS/Văn học từ <code>sources.json</code> · Phụ đề YouTube lặp câu · Luyện hội thoại AI</div>
      </div>
    </div>

    <div class="grid-cards">
      <div class="card">
        <h3>Nguồn đọc theo gói (${pack.sources.length})</h3>
        ${
          pack.sources.length === 0
            ? `<div class="muted">Chưa cấu hình nguồn trong <code>sources.json</code>.</div>`
            : pack.sources
                .map(
                  (s) => `
                  <div style="padding:8px 0;border-bottom:1px solid var(--border)">
                    <div><b>${esc(s.name)}</b> <span class="badge">${esc(s.kind)}</span></div>
                    <div class="muted" style="word-break:break-all">${esc(s.url)}</div>
                  </div>`,
                )
                .join('')
        }
      </div>

      <div class="card">
        <h3>Video & Phụ đề đồng bộ</h3>
        ${
          current
            ? `<div><b>${esc(current.title)}</b> <span class="badge">${esc(current.level)}</span></div>
               ${
                 ytId
                   ? `<div style="margin:10px 0;aspect-ratio:16/9;background:#000;border-radius:10px;overflow:hidden">
                        <iframe width="100%" height="100%" src="https://www.youtube.com/embed/${esc(ytId)}" frameborder="0" allowfullscreen></iframe>
                      </div>`
                   : ''
               }
               <div style="display:grid;gap:6px;margin-top:8px">
                 ${current.transcript
                   .map(
                     (t) => `
                     <div style="padding:8px;border-radius:8px;background:var(--surface-2)">
                       <div class="row">
                         <span class="badge">${t.start}s–${t.end}s</span>
                         <button class="btn sm" data-speak-line="${esc(t.text)}">🔊 Lặp câu</button>
                       </div>
                       <div class="lang-text" style="font-size:15px">${esc(t.text)}</div>
                       <div class="muted">${esc(t.vi)}</div>
                     </div>`,
                   )
                   .join('')}
               </div>`
            : `<div class="muted">Chưa có video mẫu trong gói này.</div>`
        }
      </div>
    </div>

    <div class="card">
      <h3>Hội thoại & Sửa câu với AI (${esc(store.settings.aiModel)})</h3>
      <div class="muted" style="margin-bottom:10px">
        ${store.settings.aiKey ? 'Đã cấu hình API Key. Nhập câu bằng ngôn ngữ đang học để AI sửa tự nhiên như người bản xứ.' : 'Chưa nhập API Key (vào tab Gói & Cài đặt để dán Gemini/OpenAI API Key).'}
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
      <textarea class="textarea" id="ai-input" placeholder="Viết 1–3 câu bằng ${esc(pack.manifest.native_name)} để AI sửa lỗi & gợi ý cách nói tự nhiên..."></textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn primary" id="ai-send">Gửi AI sửa câu</button>
      </div>
    </div>
  `;

  root.querySelectorAll<HTMLElement>('[data-speak-line]').forEach((btn) => {
    btn.addEventListener('click', () => speakText(btn.dataset.speakLine || '', pack.manifest.tts.bcp47));
  });

  root.querySelector('#ai-send')?.addEventListener('click', async () => {
    const prompt = root.querySelector<HTMLTextAreaElement>('#ai-input')?.value.trim() || '';
    if (!prompt) return;
    if (!store.settings.aiKey) {
      showToast('Hãy nhập API Key trong tab Gói & Cài đặt trước');
      return;
    }
    aiHistory.push({ role: 'user', content: prompt });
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
              content: `Bạn là gia sư ${pack.manifest.name}. Hãy sửa lỗi ngữ pháp/tự nhiên cho câu của học viên và giải thích ngắn gọn bằng tiếng Việt.`,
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
    }
    void renderMediaAi(root);
  });
}
