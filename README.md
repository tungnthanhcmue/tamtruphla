# Hệ thống Quản lý & Ký điện tử Phiếu Đăng ký Tạm trú (Mẫu CT01)

Kiến trúc Frontend tách 3 file chạy trên **GitHub + Cloudflare Pages** kết nối với Backend **Google Apps Script (`Code.gs`)**:

## Cấu trúc thư mục trên GitHub
- `index.html` — Giao diện HTML chính (bao gồm Cổng ký trực tiếp mã hóa, Đăng nhập Tài khoản/CCCD, Sinh viên đăng nhập Gmail + 6 số OTP, Quản trị & In A4 chuẩn Nghị định 30/2020/NĐ-CP)
- `style.css` — Toàn bộ định dạng giao diện, khung ô OTP 6 số và chuẩn in 1 trang A4 Nghị định 30
- `app.js` — Toàn bộ logic ứng dụng & kết nối API sang Google Apps Script (`GAS_API_URL` ở dòng 11)
- `_headers` — Cấu hình bảo mật và làm mới bộ nhớ đệm tức thì trên Cloudflare Pages
- `google-apps-script/Code.gs` & `google-apps-script/appsscript.json` — Mã nguồn Backend để dán vào dự án Google Apps Script gắn với Google Sheets

## Kết nối nhanh
1. Dán `google-apps-script/Code.gs` vào Google Apps Script, bấm **Triển khai (Deploy) → Tùy chọn triển khai mới (Web App)** với **Execute as: Me (Tôi)** và **Who has access: Anyone (Bất kỳ ai)** để lấy link `/exec`.
2. Mở `app.js`, dán link `/exec` vào biến `GAS_API_URL` (dòng 11), rồi đẩy code lên GitHub.
3. Trên **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**, chọn repository này (Build command để trống, Build output directory để `/`) và bấm **Save and Deploy**.
