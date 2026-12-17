let toastNotifier: (msg: string) => void = () => {};
export function setTtsNotifier(fn: (msg: string) => void): void {
  toastNotifier = fn;
}
const showToast = (msg: string) => toastNotifier(msg);

export type TtsPlayState = 'idle' | 'playing' | 'paused';

export interface TtsChunk {
  text: string;
  sourceIdx: number;
}

export interface TtsQueueOptions {
  title?: string;
  bcp47: string;
  rate?: number;
  loopSingle?: boolean;
  startIndex?: number;
  onChunkChange?: (chunkIdx: number, chunk: TtsChunk) => void;
  onStateChange?: (state: TtsPlayState) => void;
}

const isTauriEnv = (): boolean =>
  typeof window !== 'undefined' && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

function cleanSpeechText(raw: string): string {
  return String(raw ?? '')
    .replace(/\uE000/g, '、')
    .replace(/\uE001/g, '、')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\*\*([^*]+)\*\*\[(\d+)\]/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[\d+\]/g, '')
    .replace(/[＿★]+/g, '、')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits paragraphs or sentences into safe chunks under native TTS byte limits (~450 chars max). */
export function buildTtsChunks(items: string[], maxLen = 450): TtsChunk[] {
  const out: TtsChunk[] = [];
  items.forEach((raw, sourceIdx) => {
    const clean = cleanSpeechText(raw);
    if (!clean) return;
    if (clean.length <= maxLen) {
      out.push({ text: clean, sourceIdx });
      return;
    }
    const subParts = clean
      .split(/(?<=[。！？.!?、,])/)
      .map((s) => s.trim())
      .filter(Boolean);
    let buf = '';
    for (const part of subParts) {
      if (buf && buf.length + part.length > maxLen) {
        out.push({ text: buf, sourceIdx });
        buf = part;
      } else {
        buf = buf ? `${buf}${part}` : part;
      }
      while (buf.length > maxLen) {
        out.push({ text: buf.slice(0, maxLen), sourceIdx });
        buf = buf.slice(maxLen);
      }
    }
    if (buf) out.push({ text: buf, sourceIdx });
  });
  return out;
}

type TtsApiModule = typeof import('tauri-plugin-tts-api');
let cachedPlugin: TtsApiModule | null = null;
let listenersBound = false;

async function getNativeTts(): Promise<TtsApiModule | null> {
  if (!isTauriEnv()) return null;
  if (cachedPlugin) return cachedPlugin;
  try {
    cachedPlugin = await import('tauri-plugin-tts-api');
    return cachedPlugin;
  } catch {
    return null;
  }
}

function speakWebUtterance(
  text: string,
  bcp47: string,
  rate: number,
  onEnd?: () => void,
  onError?: () => void,
  single = false,
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.lang = bcp47;
    utt.rate = rate;
    const voices = window.speechSynthesis.getVoices();
    const prefix = bcp47.slice(0, 2).toLowerCase();
    const match = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (single && prefix === 'ja' && voices.length && !match) return false;
    if (match) utt.voice = match;
    if (onEnd) utt.onend = onEnd;
    if (onError) utt.onerror = e => {
      if (!single || !['canceled','interrupted'].includes(e.error)) onError();
    };
    if (single && !voices.length) {
      // Some WebViews report no voices until the first utterance starts.
      const timer = setTimeout(() => onError?.(), 1500);
      utt.onstart = () => clearTimeout(timer);
      utt.onend = () => clearTimeout(timer);
    }
    window.speechSynthesis.speak(utt);
    return true;
  } catch {
    return false;
  }
}

let activeSingleSeq = 0;
let reportedJapanese = false;

/** Speaks a single short word or sentence on Desktop, Android native TTS, or Web Speech API. */
export async function speakOnce(rawText: string, bcp47 = 'ja-JP', rate = 1.0, unavailable?: () => void): Promise<void> {
  const clean = cleanSpeechText(rawText);
  if (!clean) return;
  ttsPlayer.stop();
  const seq = ++activeSingleSeq;

  const native = await getNativeTts();
  if (seq !== activeSingleSeq) return;
  if (native) {
    try {
      await native.speak({
        text: clean.slice(0, 1200),
        language: bcp47,
        rate,
        pitch: 1.0,
        volume: 1.0,
        queueMode: 'flush',
      });
      return;
    } catch {
      if (seq !== activeSingleSeq) return;
    }
  }

  const failed = () => {
    if (seq !== activeSingleSeq) return;
    activeSingleSeq++;
    unavailable?.();
    if (!bcp47.startsWith('ja')) return showToast('Không có giọng đọc phù hợp.');
    if (reportedJapanese) return;
    reportedJapanese = true;
    showToast('Không phát được tiếng Nhật. Hãy kiểm tra giọng đọc trong cài đặt máy.');
  };
  if (!speakWebUtterance(clean, bcp47, rate, undefined, failed, true)) failed();
}

function showAndroidOrTtsHelp(err: unknown): void {
  const msg = typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err);
  if (/init|voice|not installed|missing/i.test(msg)) {
    showToast('Chưa có giọng đọc: bật Google TTS tiếng Nhật trong Cài đặt máy');
  } else {
    showToast(`Không phát được TTS: ${msg.slice(0, 80)}`);
  }
}

class TtsQueuePlayer {
  private chunks: TtsChunk[] = [];
  private idx = 0;
  private title = '';
  private bcp47 = 'ja-JP';
  private rate = 0.95;
  private loopSingle = false;
  private state: TtsPlayState = 'idle';
  private seq = 0;
  private usingNative = false;
  private onChunkChange?: (chunkIdx: number, chunk: TtsChunk) => void;
  private onStateChange?: (state: TtsPlayState) => void;
  private barEl: HTMLElement | null = null;

  getState(): {
    state: TtsPlayState;
    idx: number;
    total: number;
    sourceIdx: number;
    rate: number;
    loopSingle: boolean;
    title: string;
  } {
    return {
      state: this.state,
      idx: this.idx,
      total: this.chunks.length,
      sourceIdx: this.chunks[this.idx]?.sourceIdx ?? -1,
      rate: this.rate,
      loopSingle: this.loopSingle,
      title: this.title,
    };
  }

  private async ensureNativeListeners(native: TtsApiModule): Promise<void> {
    if (listenersBound) return;
    listenersBound = true;
    try {
      await native.onSpeechEvent('speech:finish', () => {
        if (this.usingNative && this.state === 'playing') {
          const mySeq = this.seq;
          window.setTimeout(() => {
            if (mySeq === this.seq && this.state === 'playing') {
              this.advance();
            }
          }, 40);
        }
      });
      await native.onSpeechEvent('speech:error', (ev) => {
        if (this.usingNative && this.state === 'playing') {
          showAndroidOrTtsHelp(ev?.error || ev?.reason || 'TTS error');
          this.stop();
        }
      });
      await native.onSpeechEvent('speech:backgroundPause', () => {
        if (this.usingNative && this.state === 'playing') {
          this.pause();
        }
      });
    } catch {
      listenersBound = false;
    }
  }

  async playItems(items: string[], opts: TtsQueueOptions): Promise<void> {
    const chunks = buildTtsChunks(items);
    if (!chunks.length) {
      showToast('Không có nội dung để đọc');
      return;
    }
    this.stop(false);
    this.chunks = chunks;
    this.title = opts.title || 'Trình phát TTS';
    this.bcp47 = opts.bcp47;
    this.rate = opts.rate ?? this.rate;
    this.loopSingle = opts.loopSingle ?? this.loopSingle;
    this.onChunkChange = opts.onChunkChange;
    this.onStateChange = opts.onStateChange;

    const startChunkIdx = Math.max(0, Math.min(chunks.length - 1, opts.startIndex ?? 0));
    this.idx = startChunkIdx;
    this.state = 'playing';
    this.onStateChange?.('playing');
    this.renderMiniBar();
    await this.speakCurrent();
  }

  /** Plays a list of source paragraphs/sentences starting from `sourceIdx`. */
  async playFromSourceIndex(items: string[], sourceIdx: number, opts: Omit<TtsQueueOptions, 'startIndex'>): Promise<void> {
    const chunks = buildTtsChunks(items);
    const found = chunks.findIndex((c) => c.sourceIdx >= sourceIdx);
    this.stop(false);
    this.chunks = chunks;
    this.title = opts.title || 'Trình phát TTS';
    this.bcp47 = opts.bcp47;
    this.rate = opts.rate ?? this.rate;
    this.loopSingle = opts.loopSingle ?? this.loopSingle;
    this.onChunkChange = opts.onChunkChange;
    this.onStateChange = opts.onStateChange;
    if (!chunks.length) {
      showToast('Không có nội dung để đọc');
      return;
    }
    this.idx = found >= 0 ? found : 0;
    this.state = 'playing';
    this.onStateChange?.('playing');
    this.renderMiniBar();
    await this.speakCurrent();
  }

  private advance(): void {
    if (this.state !== 'playing') return;
    if (this.loopSingle) {
      void this.speakCurrent();
      return;
    }
    if (this.idx + 1 < this.chunks.length) {
      this.idx += 1;
      void this.speakCurrent();
    } else {
      this.stop();
      showToast('Đã đọc hết bài');
    }
  }

  private async speakCurrent(): Promise<void> {
    const chunk = this.chunks[this.idx];
    if (!chunk || this.state !== 'playing') return;
    const seq = ++this.seq;
    this.onChunkChange?.(this.idx, chunk);
    this.renderMiniBar();

    const native = await getNativeTts();
    if (native) {
      await this.ensureNativeListeners(native);
      if (seq !== this.seq || this.state !== 'playing') return;
      try {
        this.usingNative = true;
        await native.speak({
          text: chunk.text,
          language: this.bcp47,
          rate: this.rate,
          pitch: 1.0,
          volume: 1.0,
          queueMode: 'flush',
        });
        return;
      } catch (err) {
        if (seq !== this.seq) return;
        this.usingNative = false;
        const ok = speakWebUtterance(
          chunk.text,
          this.bcp47,
          this.rate,
          () => {
            if (seq === this.seq && this.state === 'playing') this.advance();
          },
          () => {
            if (seq === this.seq) {
              this.stop();
              showAndroidOrTtsHelp(err);
            }
          },
        );
        if (!ok) {
          this.stop();
          showAndroidOrTtsHelp(err);
        }
        return;
      }
    }

    this.usingNative = false;
    const ok = speakWebUtterance(
      chunk.text,
      this.bcp47,
      this.rate,
      () => {
        if (seq === this.seq && this.state === 'playing') this.advance();
      },
      () => {
        if (seq === this.seq) this.stop();
      },
    );
    if (!ok) {
      this.stop();
      showToast('Thiết bị không hỗ trợ Web Speech TTS');
    }
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.seq += 1;
    this.state = 'paused';
    void this.cancelOutput();
    this.onStateChange?.('paused');
    this.renderMiniBar();
  }

  resume(): void {
    if (this.state !== 'paused' || !this.chunks.length) return;
    this.state = 'playing';
    this.onStateChange?.('playing');
    this.renderMiniBar();
    void this.speakCurrent();
  }

  togglePause(): void {
    if (this.state === 'playing') this.pause();
    else if (this.state === 'paused') this.resume();
  }

  prev(): void {
    if (!this.chunks.length) return;
    this.idx = Math.max(0, this.idx - 1);
    this.state = 'playing';
    this.onStateChange?.('playing');
    void this.speakCurrent();
  }

  next(): void {
    if (!this.chunks.length) return;
    if (this.idx + 1 < this.chunks.length) {
      this.idx += 1;
      this.state = 'playing';
      this.onStateChange?.('playing');
      void this.speakCurrent();
    } else {
      this.stop();
    }
  }

  setRate(rate: number): void {
    this.rate = rate;
    if (this.state === 'playing') {
      void this.speakCurrent();
    } else {
      this.renderMiniBar();
    }
  }

  setLoopSingle(loop: boolean): void {
    this.loopSingle = loop;
    this.renderMiniBar();
  }

  stop(notify = true): void {
    activeSingleSeq++;
    this.seq += 1;
    this.state = 'idle';
    this.chunks = [];
    this.idx = 0;
    this.usingNative = false;
    void this.cancelOutput();
    if (notify) this.onStateChange?.('idle');
    this.renderMiniBar();
  }

  private async cancelOutput(): Promise<void> {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    const native = await getNativeTts();
    if (native) {
      try {
        await native.stop();
      } catch {
        // ignore
      }
    }
  }

  private renderMiniBar(): void {
    if (typeof document === 'undefined') return;
    if (this.state === 'idle' || this.chunks.length === 0) {
      this.barEl?.remove();
      this.barEl = null;
      return;
    }
    if (!this.barEl) {
      this.barEl = document.createElement('div');
      this.barEl.className = 'tts-mini-bar';
      document.body.appendChild(this.barEl);
    }

    const pct = Math.round(((this.idx + 1) / this.chunks.length) * 100);
    const titleShort = this.title.length > 34 ? `${this.title.slice(0, 33)}…` : this.title;
    this.barEl.innerHTML = `
      <div class="tts-mini-progress"><div style="width:${pct}%"></div></div>
      <div class="tts-mini-row">
        <div class="tts-mini-info">
          <b>🔊 ${titleShort.replace(/</g, '&lt;')}</b>
          <span class="muted">Câu ${this.idx + 1}/${this.chunks.length}</span>
        </div>
        <div class="tts-mini-actions">
          <button type="button" class="btn sm" data-tts-act="prev" title="Câu trước" ${this.idx <= 0 ? 'disabled' : ''}>⏮</button>
          <button type="button" class="btn sm primary" data-tts-act="toggle">${this.state === 'playing' ? '⏸' : '▶'}</button>
          <button type="button" class="btn sm" data-tts-act="next" title="Câu tiếp">⏭</button>
          <button type="button" class="btn sm ${this.loopSingle ? 'primary' : ''}" data-tts-act="loop" title="Lặp 1 câu">🔁</button>
          <select class="select" data-tts-act="rate" style="padding:3px 5px;font-size:11.5px">
            ${[0.65, 0.8, 0.95, 1.1, 1.25, 1.5]
              .map((r) => `<option value="${r}" ${Math.abs(this.rate - r) < 0.01 ? 'selected' : ''}>${r}x</option>`)
              .join('')}
          </select>
          <button type="button" class="btn sm" data-tts-act="stop" title="Dừng">⏹</button>
        </div>
      </div>
    `;

    this.barEl.querySelector('[data-tts-act="prev"]')?.addEventListener('click', () => this.prev());
    this.barEl.querySelector('[data-tts-act="toggle"]')?.addEventListener('click', () => this.togglePause());
    this.barEl.querySelector('[data-tts-act="next"]')?.addEventListener('click', () => this.next());
    this.barEl.querySelector('[data-tts-act="loop"]')?.addEventListener('click', () => this.setLoopSingle(!this.loopSingle));
    this.barEl.querySelector('[data-tts-act="stop"]')?.addEventListener('click', () => this.stop());
    this.barEl.querySelector<HTMLSelectElement>('[data-tts-act="rate"]')?.addEventListener('change', (e) => {
      this.setRate(Number((e.target as HTMLSelectElement).value) || 0.95);
    });
  }
}

export const ttsPlayer = new TtsQueuePlayer();
