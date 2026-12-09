# Hệ thống Quản lý Cấp Thẻ Nội Trú KTX 2026 (GitHub + Cloudflare Pages + Google Apps Script)

## Cấu trúc thư mục
- `index.html`: Giao diện chính của Web App.
- `style.css`: Định dạng giao diện và hiệu ứng.
- `app.js`: Xử lý nghiệp vụ Frontend & kết nối API Google Apps Script (Cấu hình biến `GAS_API_URL` ở dòng 12).
- `_headers`: Cấu hình HTTP Headers chuẩn cho Cloudflare Pages.
- `google-apps-script/Code.gs`: Mã nguồn Backend dán vào Google Apps Script gắn với Google Sheets (không cần file HTML trên Apps Script khi chạy qua Cloudflare Pages).

## Cách kết nối nhanh
1. Mở Google Sheet quản lý thẻ -> **Tiện ích mở rộng** -> **Apps Script** -> dán toàn bộ nội dung `google-apps-script/Code.gs` vào `Code.gs`.
2. Bấm **Triển khai (Deploy)** -> **Tùy chọn triển khai mới (New deployment)** -> Loại: **Ứng dụng web (Web app)**:
   - Thực thi dưới dạng: **Tôi (Me)**
   - Quyền truy cập: **Bất kỳ ai (Anyone)**
3. Sao chép đường dẫn `https://script.google.com/macros/s/.../exec` dán vào hằng số `GAS_API_URL` ở đầu tệp `app.js`.
4. Đẩy các tệp `index.html`, `style.css`, `app.js`, `_headers` lên GitHub và liên kết với **Cloudflare Pages** (Build command để trống, Build output directory đặt là `/`).
