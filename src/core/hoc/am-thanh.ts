/**
 * Âm thanh hiệu ứng tổng hợp bằng WebAudio — không kèm file âm thanh nào.
 *
 * Âm lượng cố ý nhỏ: app mở suốt buổi học, một tiếng "ting" quá to là tắt luôn.
 * Bật/tắt theo settings.amThanh (thiếu = bật), VuiHost gọi datAmThanh() mỗi khi
 * cài đặt đổi để các nơi khác (vòng quay…) không phải biết cài đặt.
 */

export type LoaiAm = "ting" | "hopAm" | "fanfare" | "chuong" | "tach";

let bat = true;
let ctx: AudioContext | null = null;

export function datAmThanh(b: boolean): void {
  bat = b;
}

function lay(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AC =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  // Trình duyệt chỉ cho phát sau thao tác của người dùng; lúc đó mới resume được.
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** Một nốt: sóng `kieu`, tần số `f`, bắt đầu sau `tre` giây, kéo dài `dai` giây. */
function not(
  c: AudioContext,
  f: number,
  tre: number,
  dai: number,
  vol: number,
  kieu: OscillatorType = "sine",
): void {
  const t0 = c.currentTime + tre;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = kieu;
  o.frequency.setValueAtTime(f, t0);
  // Vào nhanh, tắt dần theo hàm mũ để không nghe tiếng "bụp" ở cuối.
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dai);
  o.connect(g).connect(c.destination);
  o.start(t0);
  o.stop(t0 + dai + 0.05);
}

const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const C6 = 1046.5;

export function phatAm(loai: LoaiAm): void {
  if (!bat) return;
  const c = lay();
  if (!c) return;
  switch (loai) {
    case "ting":
      not(c, 1318.5, 0, 0.35, 0.07);
      not(c, 1976, 0, 0.2, 0.025);
      break;
    case "hopAm":
      [C5, E5, G5].forEach((f, i) => not(c, f, i * 0.07, 0.6, 0.06, "triangle"));
      not(c, C6, 0.2, 0.7, 0.04);
      break;
    case "fanfare": {
      const dong: Array<[number, number, number]> = [
        [C5, 0, 0.16],
        [C5, 0.17, 0.16],
        [G5, 0.34, 0.2],
        [E5 * 2, 0.56, 0.5],
      ];
      for (const [f, tre, dai] of dong) not(c, f, tre, dai + 0.2, 0.07, "triangle");
      [C5, E5, G5].forEach((f) => not(c, f, 0.56, 0.9, 0.04, "sine"));
      break;
    }
    case "chuong":
      not(c, 880, 0, 1.4, 0.06);
      not(c, 880 * 2.76, 0, 0.8, 0.02);
      not(c, 880 * 5.4, 0, 0.4, 0.01);
      break;
    case "tach":
      not(c, 1500, 0, 0.04, 0.05, "square");
      break;
  }
}
