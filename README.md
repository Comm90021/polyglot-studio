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
├── content-tools/        # Nhập đề N1, N2, Tettei và bài đọc cho SQLite và web
└── tests/                # Kiểm thử hợp đồng Pack Contract
```

## 3. Mở Polyglot Studio

Trên Windows, nhấp đúp `Mo-Polyglot-Studio.bat`. Khi chạy lần đầu cần Node.js và các gói npm. Nếu đã có máy chủ tại [127.0.0.1:1420](http://127.0.0.1:1420/), tệp này chỉ mở lại ứng dụng. Khi chạy bằng dòng lệnh, dùng cùng địa chỉ để trình duyệt đọc đúng tiến độ cũ.

```powershell
npm ci
npm run dev -- --host 127.0.0.1
```

Chọn **N1** hoặc **N2** ở **Hôm nay** hoặc **Luyện đề**. Ứng dụng nhớ cấp độ đã chọn. Khi luyện nghe N1, một tệp chứa cả nhóm câu. Trình phát tiếp tục chạy khi chọn đáp án rồi chuyển sang câu kế tiếp cùng nhóm. Với các kỳ có lời thoại, nút **Lời thoại** mở trang đầu của kỳ đó trong PDF trên trình duyệt. N2 dùng các tệp đã cắt theo câu.

Bảng tiến độ đếm từng câu theo kết quả gần nhất và không tính đề dự đoán. Từ vựng và bài đã đọc được tính cho cả gói ngôn ngữ. Để thi thử cả đề, nộp phần đọc rồi chọn **Làm tiếp phần nghe**. Điểm quy đổi theo tỷ lệ trả lời đúng chỉ dùng để tham khảo. Có thể sao lưu tiến độ trong **Gói & Cài đặt** trước khi đổi trình duyệt hoặc địa chỉ.

## Học từ vựng 0.4.0

Trên máy có tài liệu nguồn, chạy `py -3 content-tools\import_vocab_decks.py` từ thư mục dự án. Gói web nằm trong `packs/ja/web/vocab/`. Giữ học liệu riêng ngoài Git.

Trên điện thoại, chép `Tu-vung-Polyglot.vocab.json.gz` vào máy. Mở **Từ vựng → Nhập gói từ vựng** hoặc **Thêm → Gói & Cài đặt** rồi chọn tệp. Vào **Hôm nay** để chọn cấp JLPT, mục tiêu XP và bắt đầu học. Sao lưu tiến độ riêng khi đổi máy.

Lộ trình, luật học, pháo giấy và âm thanh được chuyển thể từ Denken 3-shuu của heynyren, [giấy phép MIT](LICENSE-Denken).

### Có gì mới ở 0.4.1

- Ôn từ đến hạn không hỏi lại một từ hai lần; "Ôn chủ điểm" chỉ hỏi những từ đã học.
- Kiểm tra nhanh mở được khi đã học 6 từ trong phần đang chọn.
- Máy không có giọng đọc tiếng Nhật: app báo một lần rồi đổi câu nghe thành câu chữ.
- Hàng chữ Hán của bộ Khang hiện âm On; nghĩa bị lặp trong dữ liệu được gộp khi hiển thị.
- Đang học thì thanh điều hướng dưới được ẩn; bấm Thoát sẽ hỏi lại trước khi rời bài.
- Trên máy tính: phím 1–4 chọn đáp án, Enter hoặc Space lật thẻ và đi tiếp, H xem gợi ý, Esc thoát.
- Mục tiêu ngày đổi thành 100 / 200 / 400 XP (khoảng ½, 1, 2 bài); mục tiêu cũ 20 và 50 XP tự chuyển sang 100 và 200.

## 4. Cập nhật học liệu trên máy

Chạy công cụ Python 3.10+ trong thư mục `polyglot-studio` khi đổi nguồn. Công cụ tự tìm các thư mục cùng cấp và giữ nguyên tệp gốc.

| Nguồn | Nội dung |
|---|---|
| `N1/YYYY-MM/exam.json` | Đề N1, đoạn đọc, bản dịch có sẵn, ảnh và audio theo nhóm |
| `taitei 3000 N1/Tettei_N1_*tu_vung*.md` | Goi Tettei, số thứ tự gốc, ví dụ song ngữ, trắc nghiệm cách đọc và nghĩa |
| `tai-lieu-on-thi-n2` | Bộ đề N2, đề dự đoán riêng, lời giải, audio, từ vựng và trắc nghiệm |
| `nihongo-doc-nghe-studio` | Bài đọc từ `data.js` và từ điển nếu có `app-doc-nhat/data/app.db` |
| `*Script*Nghe*N1*.pdf` | Bản tổng hợp 127 trang đã đối chiếu số trang cho từng kỳ |

```powershell
py -3 content-tools\import_all_local.py
# Nếu py không nhận Python 3.14 đã cài trên máy
& "$env:LOCALAPPDATA\Programs\Python\Python314\python.exe" content-tools\import_all_local.py
```

Có thể chỉ định đường dẫn bằng `--n1-dir`, `--tettei-dir`, `--n2-dir`, `--studio-dir` và `--scripts`. Tùy chọn `--reset` tạo lại cơ sở dữ liệu nội dung từ các nguồn hiện có. Tiến độ nằm riêng. Sau khi nhập xong, tải lại trang.

Dữ liệu tạo trong `packs/ja/content.sqlite` cho Tauri, `packs/ja/web/` cho trình duyệt và `packs/ja/audio/` dùng chung. Git bỏ qua các tệp này. Cả `npm run dev` và `npm run preview` đều đọc kho trên máy. Thư mục `dist/` riêng lẻ chỉ kèm dữ liệu mẫu.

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

## Ngữ pháp JLPT N5–N1

Từ thư mục dự án, chạy `python content-tools/import_grammar.py <đường-dẫn-markdown>` để chuyển một tài liệu cá nhân sang `packs/ja/web/grammar.json`. Tệp nguồn dùng tiêu đề cấp hai cho cấp độ, cấp ba cho từng bài và nhãn in đậm cho công thức, cách dùng, ví dụ. Công cụ sử dụng vị trí mục trong từng cấp làm mã bài.

Chép tệp kết quả với tên `Ngu-phap-N5-N1.json` vào thiết bị, mở **Hôm nay → Ngữ pháp → Nhập ngữ pháp**. Có thể dùng `python content-tools/make_private_pack.py <tệp-đích.tar>` sau khi tạo thư viện tiếng Nhật đầy đủ để đóng gói cả ngữ pháp. Giữ tệp cá nhân ngoài Git.

Lọc theo cấp độ, gõ mẫu câu hoặc nghĩa tiếng Việt không dấu, chọn sao để lưu. Mỗi lượt ôn ưu tiên tối đa năm thẻ đến hạn rồi mới đến bài mới. Đánh dấu đã nhớ để hẹn lại sau 1, 3, 7, 14, 30 ngày. **Xuất sao lưu** và **Nhập & Gộp** chuyển dấu sao và lịch ôn giữa hai thiết bị. Nội dung thư viện cần được nhập trên từng máy.
