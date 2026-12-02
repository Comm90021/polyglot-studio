# Polyglot Studio — Khung Học Ngoại Ngữ Đa Nền Tảng (Rust + Tauri v2)

Dự án hợp nhất kiến trúc và tính năng cốt lõi từ các dự án học tiếng Nhật trước đó thành **1 khung ứng dụng duy nhất** (`Core Engine` + `Language Packs`), chạy nhẹ và nhanh trên **Windows & Android**, và cho phép **thay thế/mở rộng sang bất kỳ ngôn ngữ nào** (`ja`, `en`, `zh`, `ko`...) bằng cách thêm thư mục vào `packs/`.

## 1. Nguồn ý tưởng đã hợp nhất
- **Luyện đề, Nghe hiểu & Quét từ vựng lưới che cột**: từ `tai-lieu-on-thi-n2` (`D:\N2`)
- **Đọc hiểu tô màu 4 nhóm & Từ điển / Báo**: từ `nihongo-doc-nghe-studio` (`D:\JLPT n2 ôn thi`)
- **Khung đa ngôn ngữ, nguồn mở RSS/Wikipedia/Aozora & đóng gói mobile**: từ `doc-song-ngu` (`D:\app doc van ban`)
- **SRS 5 hộp (1·3·7·14·30 ngày), Sổ tay, YouTube phụ đề sync, Dự đoán đỗ Monte Carlo, Importer tách dữ liệu bản quyền**: từ `nihongo-n2`

## 2. Cấu trúc dự án

```text
├── packs/
│   ├── _schema/          # JSON Schema & SQLite schema chuẩn (content_db.sql, progress_db.sql)
│   ├── _template/        # Khung mẫu để nhân bản khi thêm ngôn ngữ mới
│   ├── ja/               # Gói Tiếng Nhật (JLPT N5→N1)
│   └── en/               # Gói Tiếng Anh mẫu (IELTS / B2) — chứng minh tính đa ngôn ngữ
├── src-tauri/            # Core Rust (Tauri v2): SQLite, SRS, Exam Engine, PassPredictor, NLP/Highlight
├── src/                  # Giao diện TypeScript + Vite responsive (Windows + Android)
├── content-tools/        # Bộ Importer Python nén dữ liệu từ D:\N2 và D:\JLPT n2 ôn thi -> content.sqlite
└── tests/                # Kiểm thử hợp đồng Pack Contract
```

## 3. Chạy thử ngay trên máy (chỉ cần Node + Python)

```powershell
npm install
npm run dev
```

Mở `http://localhost:1420` — giao diện Web chạy trực tiếp với đầy đủ 6 module và dữ liệu mẫu của cả `ja` lẫn `en`.

## 4. Nạp toàn bộ dữ liệu local vào gói Tiếng Nhật (`packs/ja/content.sqlite`)

Repo giữ nguyên tắc **không chứa dữ liệu có bản quyền**. Trên máy của bạn, chạy 1 lệnh Python để gom dữ liệu từ `D:\N2` và `D:\JLPT n2 ôn thi` vào `packs/ja/content.sqlite`:

```powershell
py -3 content-tools\import_all_local.py --reset
```

## 5. Build ứng dụng Native (Rust + Tauri v2)

Sau khi dọn trống ổ đĩa và cài `rustup` + Visual Studio C++ Build Tools:

```powershell
# Chạy cửa sổ desktop native
npm run tauri dev

# Đóng gói file cài Windows (.exe / .msi)
npm run tauri build

# Khởi tạo & build Android (.apk) khi đã có Android SDK/NDK
npm run tauri android init
npm run tauri android build
```

## 6. Cách thêm một ngôn ngữ mới (ví dụ Tiếng Trung `zh`)

1. Copy thư mục `packs/_template/` thành `packs/zh/`.
2. Chỉnh `manifest.json` (`script_type`, `levels`, `tts`), `highlight_rules.json` (các nhóm màu), `exam_blueprint.json`, `sources.json`.
3. Đưa dữ liệu vào `sample_seed.json` hoặc build thành `packs/zh/content.sqlite` theo `packs/_schema/content_db.sql`.
4. Khởi động lại app và chọn gói `zh` trong tab **Gói & Cài đặt** — toàn bộ SRS, Quét lưới, Đọc tô màu, Luyện đề và Dự đoán đỗ tự hoạt động mà không cần sửa code lõi!

## 7. Cập nhật lên bản mới mà không cần xóa bản cũ
- **Windows (cập nhật nhanh ~15 MB)**: Tải `CapNhat-PolyglotStudio.bat` (hoặc `PolyglotStudio-<version>-win64-update.zip`) trên GitHub Releases rồi chạy. Script tự tìm thư mục đã cài, thay riêng `polyglot-studio.exe` và giữ nguyên toàn bộ `packs/` lẫn dữ liệu học (`progress.sqlite`). Hoặc chạy trực tiếp file `-setup.exe` mới để cài đè.
- **Android**: Luôn dùng nút **Xuất sao lưu (`.json`)** trong tab **Gói & Cài đặt** trước khi cập nhật. Để file `.apk` cài đè trực tiếp không cần gỡ bản cũ trên mọi lần build CI, hãy cấu hình 3 GitHub Secrets cố định: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASS`, `ANDROID_KEY_ALIAS`.
