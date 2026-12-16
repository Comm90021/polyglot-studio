/**
 * Pháo giấy bằng canvas, một bộ hạt dùng chung cho cả màn.
 *
 * Vòng lặp chỉ chạy khi còn hạt, hết hạt là tự dừng và xoá canvas — app mở
 * suốt ngày thì không được tốn CPU lúc không có gì để bắn.
 */

interface Hat {
  x: number;
  y: number;
  vx: number;
  vy: number;
  quay: number;
  vquay: number;
  r: number;
  mau: string;
  song: number;
  tuoi: number;
  tron: boolean;
}

const MAU = ["#ff6363", "#ffd60a", "#32d74b", "#0a84ff", "#bf5af2", "#ff9f0a"];
const MAU_LAP_LANH = ["#fff3b0", "#ffd60a", "#ffffff"];

export type KieuPhao = "lon" | "nho" | "cap";

export function taoPhaoGiay(canvas: HTMLCanvasElement) {
  const g = canvas.getContext("2d");
  let hat: Hat[] = [];
  let raf = 0;
  let truoc = 0;
  let dpr = 1;

  function canKich() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
  }

  function them(n: number, goc: { x: number; y: number }, huong: number, xoe: number, luc: number, mau: string[], tron = false, song = 2.4) {
    for (let i = 0; i < n; i++) {
      const a = huong + (Math.random() - 0.5) * xoe;
      const v = luc * (0.45 + Math.random() * 0.75);
      hat.push({
        x: goc.x,
        y: goc.y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        quay: Math.random() * Math.PI * 2,
        vquay: (Math.random() - 0.5) * 12,
        r: tron ? 2 + Math.random() * 2.5 : 5 + Math.random() * 5,
        mau: mau[Math.floor(Math.random() * mau.length)]!,
        song: song * (0.7 + Math.random() * 0.5),
        tuoi: 0,
        tron,
      });
    }
  }

  function buoc(ts: number) {
    if (!g) return;
    const dt = Math.min(0.05, (ts - truoc) / 1000 || 0.016);
    truoc = ts;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.scale(dpr, dpr);
    hat = hat.filter((h) => h.tuoi < h.song && h.y < window.innerHeight + 40);
    for (const h of hat) {
      h.tuoi += dt;
      h.vy += (h.tron ? 160 : 520) * dt;
      h.vx *= 1 - 1.4 * dt;
      h.vy *= 1 - (h.tron ? 0.8 : 1.1) * dt;
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.quay += h.vquay * dt;
      g.globalAlpha = Math.max(0, Math.min(1, (h.song - h.tuoi) * 2));
      g.fillStyle = h.mau;
      if (h.tron) {
        g.beginPath();
        g.arc(h.x, h.y, h.r * (1 - h.tuoi / h.song / 2), 0, Math.PI * 2);
        g.fill();
      } else {
        g.save();
        g.translate(h.x, h.y);
        g.rotate(h.quay);
        // Co theo chiều dọc cho giống mảnh giấy đang lật.
        g.scale(1, Math.cos(h.quay * 1.7));
        g.fillRect(-h.r / 2, -h.r / 4, h.r, h.r / 2);
        g.restore();
      }
    }
    g.globalAlpha = 1;
    if (hat.length > 0) raf = requestAnimationFrame(buoc);
    else {
      raf = 0;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  function chay() {
    if (raf) return;
    truoc = performance.now();
    raf = requestAnimationFrame(buoc);
  }

  return {
    ban(kieu: KieuPhao) {
      canKich();
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (kieu === "nho") {
        // Chỉ lấp lánh nhỏ ở giữa trên, không làm rối mắt.
        them(14, { x: w / 2, y: h * 0.4 }, -Math.PI / 2, Math.PI * 2, 170, MAU_LAP_LANH, true, 0.9);
      } else {
        const n = kieu === "cap" ? 150 : 90;
        // Hai nòng từ hai bên đáy, bắn chéo vào giữa.
        them(n / 2, { x: w * 0.12, y: h * 0.95 }, -Math.PI / 3, 0.9, 900, MAU);
        them(n / 2, { x: w * 0.88, y: h * 0.95 }, (-2 * Math.PI) / 3, 0.9, 900, MAU);
        if (kieu === "cap") them(60, { x: w / 2, y: h * 0.35 }, -Math.PI / 2, Math.PI * 2, 520, MAU);
      }
      chay();
    },
    dung() {
      hat = [];
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
