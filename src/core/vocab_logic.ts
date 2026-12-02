import type { VocabQuizItem } from './types';

export type VocabMaskPreset = 'all' | 'meaning' | 'reading' | 'writing' | 'syn';

export interface MaskState {
  hideWord: boolean;
  hideReading: boolean;
  hideEtymology: boolean;
  hideMeaning: boolean;
}

export const VOCAB_MASK_PRESETS: Array<{ id: VocabMaskPreset; label: string; mask: MaskState }> = [
  { id: 'all', label: 'Xem hết', mask: { hideWord: false, hideReading: false, hideEtymology: false, hideMeaning: false } },
  { id: 'meaning', label: 'Đoán nghĩa', mask: { hideWord: false, hideReading: false, hideEtymology: true, hideMeaning: true } },
  { id: 'reading', label: '読み 問題1', mask: { hideWord: false, hideReading: true, hideEtymology: true, hideMeaning: true } },
  { id: 'writing', label: '表記 問題2', mask: { hideWord: true, hideReading: false, hideEtymology: true, hideMeaning: false } },
  { id: 'syn', label: '言い換え 問題5', mask: { hideWord: false, hideReading: false, hideEtymology: true, hideMeaning: true } },
];

export function formatQuizView(
  quiz: VocabQuizItem,
  reverseMeaning: boolean,
): {
  instruction: string;
  prompt: string;
  promptIsNative: boolean;
  options: Array<{ label: string; meta: string; is_correct: boolean }>;
  optionsAreNative: boolean;
} {
  const isReverse = quiz.kind === 'nghia' && reverseMeaning;
  const instructionMap: Record<string, string> = {
    doc: 'Chọn cách đọc đúng',
    nghia: isReverse ? 'Chọn từ phù hợp với nghĩa' : 'Chọn nghĩa tiếng Việt đúng',
    dong: 'Chọn từ gần nghĩa nhất',
    trai: 'Chọn từ trái nghĩa',
  };

  const options = quiz.options.map((op) => {
    if (!isReverse) return op;
    // meta format for `nghia`: "頭字 · reading · meaning"
    const headword = op.meta.split('·')[0]?.trim() || op.label;
    return {
      label: headword,
      meta: op.meta,
      is_correct: op.is_correct,
    };
  });

  return {
    instruction: instructionMap[quiz.kind] || 'Chọn đáp án đúng',
    prompt: isReverse ? quiz.prompt_meaning : quiz.prompt,
    promptIsNative: !isReverse,
    options,
    optionsAreNative: quiz.kind !== 'nghia' || isReverse,
  };
}
