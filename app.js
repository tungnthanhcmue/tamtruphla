/**
 * ============================================================================
 * FRONTEND LOGIC (app.js) - HỆ THỐNG QUẢN LÝ CẤP THẺ NỘI TRÚ KTX LLQ 2026 (v4.0)
 * Hỗ trợ chạy trên GitHub + Cloudflare Pages (kết nối API Google Apps Script)
 * ============================================================================
 */

// 👉 BƯỚC QUAN TRỌNG KHI ĐƯA LÊN GITHUB & CLOUDFLARE PAGES:
// Dán đường dẫn Web App của Google Apps Script (có đuôi /exec) vào giữa cặp nháy đơn bên dưới.
// Ví dụ: var GAS_API_URL = 'https://script.google.com/macros/s/AKfycbx.../exec';
var GAS_API_URL = '';

var IS_GAS_ENV = (typeof google !== 'undefined' && google && google.script && google.script.run);

function safeGetStorage(key, fallback) {
  try {
    var v = localStorage.getItem(key);
    return v !== null ? v : fallback;
  } catch (e) {
    return fallback;
  }
}

function safeSetStorage(key, val) {
  try { localStorage.setItem(key, val); } catch (e) {}
}

function safeRemoveStorage(key) {
  try { localStorage.removeItem(key); } catch (e) {}
}

function parseJsonSafe(raw, fallback) {
  try { return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
}

function normalizeMssvClient(mssv) {
  return String(mssv || '').replace(/[\.\s\-]/g, '').toUpperCase().trim();
}

function getActiveGasApiUrl() {
  var trimmed = String(GAS_API_URL || '').trim();
  return trimmed;
}

function makeAvatarSvgDataUri(name, bgHex) {
  var parts = String(name || 'SV').trim().split(/\s+/);
  var initials = parts.length >= 2
    ? (parts[parts.length - 2].charAt(0) + parts[parts.length - 1].charAt(0))
    : String(name || 'SV').slice(0, 2);
  initials = initials.toUpperCase();
  var color = bgHex || '#1e40af';
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160" viewBox="0 0 120 160">' +
    '<rect width="120" height="160" rx="12" fill="' + color + '"/>' +
    '<circle cx="60" cy="54" r="23" fill="rgba(255,255,255,0.22)"/>' +
    '<path d="M22 140c4-24 20-37 38-37s34 13 38 37" fill="rgba(255,255,255,0.22)"/>' +
    '<text x="60" y="148" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="16" font-weight="700">' + initials + '</text>' +
    '</svg>';
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

var DEFAULT_CLIENT_MAIL_SETTINGS = {
  ktxName: 'Ban Quản lý Ký túc xá Lạc Long Quân - Trường ĐHSP TP.HCM',
  senderName: 'Ban Quản lý KTX Lạc Long Quân',
  replyTo: '',
  portalUrl: '',
  useEmail1: true,
  useEmail2: true,
  useEmail3: true,
  subjectTemplate: '[KTX LLQ] Thông báo nhận Thẻ Nội Trú năm 2026 - {{HO_TEN}} ({{MSSV}})',
  bannerSubtitle: 'Ký túc xá Lạc Long Quân • Trường ĐHSP TP.HCM',
  bannerTitle: 'THÔNG BÁO NHẬN THẺ NỘI TRÚ NĂM 2026',
  greetingTemplate: 'Xin chào bạn {{HO_TEN}},',
  bodyIntroTemplate: '{{TEN_KTX}} thông báo thẻ nội trú của bạn đã hoàn tất và sẵn sàng cấp phát tại Văn phòng Ban Quản lý.',
  showStudentTable: true,
  pickupLocation: 'Văn phòng Ban Quản lý Ký túc xá (Khu A)',
  pickupHours: '07h30 – 11h30 và 13h30 – 17h00 (Thứ 2 đến Thứ 6)',
  pickupNote: 'Vui lòng mang theo Thẻ sinh viên hoặc CCCD (và hoàn trả thẻ tạm nếu có) khi đến ký nhận.',
  closingTemplate: 'Trân trọng,\n{{TEN_KTX}}'
};

var savedPageSize = parseInt(safeGetStorage('KTX_PAGE_SIZE', '20'), 10);
if (isNaN(savedPageSize) || savedPageSize < 1 || savedPageSize > 100) savedPageSize = 20;

var STATE = {
  token: safeGetStorage('KTX_SESSION_TOKEN', ''),
  user: parseJsonSafe(safeGetStorage('KTX_USER_INFO', ''), null),
  activeStaffTab: 'LIST',
  dashboard: null,
  mailSettings: Object.assign({}, DEFAULT_CLIENT_MAIL_SETTINGS),
  lastFocusedTemplateEl: null,
  studentRecords: [],
  selectedRows: {},
  cashierSelectedRows: {},
  notifySelectedRows: {},
  previewEmailRowIndex: null,
  editingStudentRow: null,
  editingPhotoRow: null,
  holdLookupTimer: null,
  currentPage: 1,
  pageSize: savedPageSize,
  feeChart: null,
  financeChart: null
};

// =========================================================================
// DỮ LIỆU MẪU TƯƠNG TÁC (Dùng khi xem trước chưa gắn GAS_API_URL)
// =========================================================================
var DEMO_STUDENTS_SEED = [
  { rowIndex: 5, stt: 2, mssv: '50.01.614.004', hoTen: 'Hoàng Thiên Ân', ngaySinh: '07/05/2006', phong: 'C206', nganh: 'Tâm lý học giáo dục', maThe: 'NT25-041', mddGoc: 'KTX261109418701048', linkAnh: '', theXe: 'S342', email1: 'hoangthienan0705@gmail.com', email2: '', email3: '5001614004@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'OLD_CARD', progressLabel: 'Thẻ đang tồn (NT25-041)', isHoldMatch: true, holdCardCode: 'NT25-041' },
  { rowIndex: 6, stt: 3, mssv: '52.01.101.002', hoTen: 'Lăng Thị Ngọc Anh', ngaySinh: '09/08/2007', phong: 'C005', nganh: 'Sư phạm Toán học', maThe: 'NTM002', mddGoc: 'KTX261109418701054', linkAnh: 'drive', theXe: 'S379', email1: 'ngocanh.ek2021@gmail.com', email2: 'ngocanh.ktx@gmail.com', email3: '5201101002@student.hcmue.edu.vn', mailLog: 'ĐÃ GỬI (02/12/2026 09:15 • 3 mail)', feeLog: 'ĐÃ THU 30.000đ (02/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 7, stt: 4, mssv: '52.01.101.003', hoTen: 'Lưu Bảo Anh', ngaySinh: '25/09/2008', phong: 'A205', nganh: 'Sư phạm Toán học', maThe: 'NTM003', mddGoc: 'KTX261109418701060', linkAnh: 'drive', theXe: '', email1: 'luubaoanh8.6@gmail.com', email2: 'baoanh.backup@gmail.com', email3: '5201101003@student.hcmue.edu.vn', mailLog: '', feeLog: 'ĐÃ THU 30.000đ (03/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 8, stt: 5, mssv: '52.01.101.004', hoTen: 'Trần Tuấn Anh', ngaySinh: '26/05/2008', phong: 'A406', nganh: 'Sư phạm Toán học', maThe: 'NTM004', mddGoc: 'KTX261109418701066', linkAnh: 'drive', theXe: '', email1: 'trantuananh.hg08@gmail.com', email2: 'tuananh.sp@gmail.com', email3: '5201101004@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 9, stt: 6, mssv: '52.01.101.016', hoTen: 'Nguyễn Văn Đạt', ngaySinh: '30/01/2008', phong: 'A405', nganh: 'Sư phạm Toán học', maThe: 'NTM005', mddGoc: 'KTX261109418701084', linkAnh: 'drive', theXe: 'T345', email1: 'datnguyenvan2008@gmail.com', email2: '', email3: '5201101016@student.hcmue.edu.vn', mailLog: '', feeLog: 'ĐÃ THU 30.000đ (04/12/2026 - Quản trị viên Hệ thống)', isPaid: true, progressStage: 'WAITING_PRINT', progressLabel: 'Đang làm thẻ' },
  { rowIndex: 10, stt: 7, mssv: '52.01.101.021', hoTen: 'Thạch Thị Bé Dung', ngaySinh: '02/01/2007', phong: 'B408', nganh: 'Sư phạm Toán học', maThe: 'NTM006', mddGoc: 'KTX261109418701090', linkAnh: 'drive', theXe: '', email1: 'thachthibedung0201@gmail.com', email2: '', email3: '5201101021@student.hcmue.edu.vn', mailLog: '', feeLog: 'ĐÃ THU 30.000đ (05/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 11, stt: 8, mssv: '52.01.101.034', hoTen: 'Mai Thanh Hằng', ngaySinh: '16/06/2008', phong: 'E410', nganh: 'Sư phạm Toán học', maThe: 'NTM007', mddGoc: 'KTX261109418701096', linkAnh: 'drive', theXe: '', email1: 'maihangbt2008@gmail.com', email2: '', email3: '5201101034@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'WAITING_PRINT', progressLabel: 'Đang làm thẻ' },
  { rowIndex: 12, stt: 9, mssv: '52.01.101.039', hoTen: 'Nguyễn Việt Hoàng', ngaySinh: '24/10/2008', phong: 'A408', nganh: 'Sư phạm Toán học', maThe: 'NTM008', mddGoc: 'KTX261109418701102', linkAnh: 'drive', theXe: '', email1: 'viethoang2008ntkh@gmail.com', email2: '', email3: '5201101039@student.hcmue.edu.vn', mailLog: '', feeLog: 'ĐÃ THU 30.000đ (05/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'WAITING_PRINT', progressLabel: 'Đang làm thẻ' },
  { rowIndex: 13, stt: 10, mssv: '52.01.101.040', hoTen: 'Nguyễn Hồ Thu Hồng', ngaySinh: '16/04/2008', phong: 'B407', nganh: 'Sư phạm Toán học', maThe: 'NTM009', mddGoc: 'KTX261109418701108', linkAnh: 'drive', theXe: 'S386', email1: 'hongnguyen.16041998@gmail.com', email2: '', email3: '5201101040@student.hcmue.edu.vn', mailLog: 'ĐÃ GỬI (02/12/2026 10:00 • 2 mail)', feeLog: 'ĐÃ THU 30.000đ (02/12/2026 - Quản trị viên Hệ thống)', isPaid: true, progressStage: 'DELIVERED', progressLabel: 'ĐÃ TRẢ THẺ (02/12/2026)' },
  { rowIndex: 14, stt: 11, mssv: '52.01.101.050', hoTen: 'Phương Thị Huyền', ngaySinh: '27/03/2007', phong: 'A010', nganh: 'Sư phạm Toán học', maThe: 'NTM010', mddGoc: 'KTX261109418701114', linkAnh: 'drive', theXe: '', email1: 'phuonghuyen2732007@gmail.com', email2: '', email3: '5201101050@student.hcmue.edu.vn', mailLog: '', feeLog: 'ĐÃ THU 30.000đ (06/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 15, stt: 12, mssv: '52.01.101.072', hoTen: 'Trần Tùng Lâm', ngaySinh: '13/04/2008', phong: 'A301', nganh: 'Sư phạm Toán học', maThe: 'NTM011', mddGoc: 'KTX261109418701120', linkAnh: '', theXe: '', email1: 'trantunglam049@gmail.com', email2: '', email3: '5201101072@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'PENDING_APPROVAL', progressLabel: 'Chờ duyệt hồ sơ' },
  { rowIndex: 16, stt: 13, mssv: '52.01.104.012', hoTen: 'Đặng Ngọc Minh Châu', ngaySinh: '19/02/2008', phong: 'C302', nganh: 'Sư phạm Ngữ văn', maThe: 'NTM012', mddGoc: 'KTX261109418701126', linkAnh: 'drive', theXe: 'S118', email1: 'minhchau1902@gmail.com', email2: '', email3: '5201104012@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 17, stt: 14, mssv: '52.01.104.025', hoTen: 'Võ Hoàng Gia Huy', ngaySinh: '11/11/2008', phong: 'A109', nganh: 'Sư phạm Tiếng Anh', maThe: 'NTM013', mddGoc: 'KTX261109418701132', linkAnh: 'drive', theXe: '', email1: 'giahuy.vo08@gmail.com', email2: '', email3: '5201104025@student.hcmue.edu.vn', mailLog: '', feeLog: 'ĐÃ THU 30.000đ (06/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'WAITING_PRINT', progressLabel: 'Đang làm thẻ' },
  { rowIndex: 18, stt: 15, mssv: '52.01.103.008', hoTen: 'Bùi Thị Khánh Linh', ngaySinh: '04/07/2008', phong: 'B210', nganh: 'Giáo dục Tiểu học', maThe: 'NTM014', mddGoc: 'KTX261109418701138', linkAnh: 'drive', theXe: 'S209', email1: 'khanhlinh.bui@gmail.com', email2: '', email3: '5201103008@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'PENDING_APPROVAL', progressLabel: 'Chờ duyệt hồ sơ' },
  { rowIndex: 19, stt: 16, mssv: '52.01.103.019', hoTen: 'Lý Quốc Khánh', ngaySinh: '02/09/2007', phong: 'A312', nganh: 'Sư phạm Vật lý', maThe: 'NTM015', mddGoc: 'KTX261109418701144', linkAnh: 'drive', theXe: '', email1: 'quockhanh.ly@gmail.com', email2: '', email3: '5201103019@student.hcmue.edu.vn', mailLog: 'ĐÃ GỬI (07/12/2026 08:30 • 2 mail)', feeLog: 'ĐÃ THU 30.000đ (07/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'DELIVERED', progressLabel: 'ĐÃ TRẢ THẺ (07/12/2026)' },
  { rowIndex: 20, stt: 17, mssv: '52.01.106.031', hoTen: 'Phan Ngọc Bảo Trâm', ngaySinh: '22/12/2008', phong: 'E204', nganh: 'Giáo dục Mầm non', maThe: 'NTM016', mddGoc: 'KTX261109418701150', linkAnh: 'drive', theXe: '', email1: 'baotram.phan@gmail.com', email2: '', email3: '5201106031@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 21, stt: 18, mssv: '52.01.102.014', hoTen: 'Trịnh Minh Quân', ngaySinh: '15/03/2008', phong: 'A208', nganh: 'Công nghệ thông tin', maThe: 'NTM017', mddGoc: 'KTX261109418701156', linkAnh: 'drive', theXe: 'T102', email1: 'minhquan.cntt@gmail.com', email2: '', email3: '5201102014@student.hcmue.edu.vn', mailLog: '', feeLog: 'ĐÃ THU 30.000đ (07/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 22, stt: 19, mssv: '52.01.105.027', hoTen: 'Ngô Phương Thảo', ngaySinh: '08/08/2007', phong: 'C401', nganh: 'Sư phạm Hóa học', maThe: 'NTM018', mddGoc: 'KTX261109418701162', linkAnh: 'drive', theXe: '', email1: 'phuongthao.ngo@gmail.com', email2: '', email3: '5201105027@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'WAITING_PRINT', progressLabel: 'Đang làm thẻ' },
  { rowIndex: 23, stt: 20, mssv: '52.01.107.005', hoTen: 'Đỗ Tuấn Kiệt', ngaySinh: '29/01/2008', phong: 'A410', nganh: 'Sư phạm Lịch sử', maThe: 'NTM019', mddGoc: 'KTX261109418701168', linkAnh: 'drive', theXe: '', email1: 'tuankiet.do@gmail.com', email2: '', email3: '5201107005@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'PENDING_APPROVAL', progressLabel: 'Chờ duyệt hồ sơ' },
  { rowIndex: 24, stt: 21, mssv: '52.01.108.044', hoTen: 'Huỳnh Ngọc Yến Nhi', ngaySinh: '17/10/2008', phong: 'B105', nganh: 'Sư phạm Địa lý', maThe: 'NTM020', mddGoc: 'KTX261109418701174', linkAnh: 'drive', theXe: 'S410', email1: 'yennhi.huynh@gmail.com', email2: '', email3: '5201108044@student.hcmue.edu.vn', mailLog: '', feeLog: 'ĐÃ THU 30.000đ (08/12/2026 - Quản trị viên Hệ thống)', isPaid: true, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 25, stt: 22, mssv: '52.01.109.011', hoTen: 'Lê Hoàng Nam', ngaySinh: '05/06/2007', phong: 'D202', nganh: 'Giáo dục Thể chất', maThe: 'NTM021', mddGoc: 'KTX261109418701180', linkAnh: 'drive', theXe: '', email1: 'hoangnam.le@gmail.com', email2: '', email3: '5201109011@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'WAITING_PRINT', progressLabel: 'Đang làm thẻ' },
  { rowIndex: 26, stt: 23, mssv: '52.01.104.053', hoTen: 'Châu Mỹ Duyên', ngaySinh: '12/04/2008', phong: 'E306', nganh: 'Ngôn ngữ Trung Quốc', maThe: 'NTM022', mddGoc: 'KTX261109418701186', linkAnh: 'drive', theXe: '', email1: 'myduyen.chau@gmail.com', email2: '', email3: '5201104053@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'PRINTED', progressLabel: 'Đã có thẻ • Chờ nhận' },
  { rowIndex: 27, stt: 24, mssv: '52.01.101.089', hoTen: 'Trương Gia Bảo', ngaySinh: '21/09/2008', phong: 'A105', nganh: 'Sư phạm Toán học', maThe: 'NTM023', mddGoc: 'KTX261109418701192', linkAnh: 'drive', theXe: 'T221', email1: 'giabao.truong@gmail.com', email2: '', email3: '5201101089@student.hcmue.edu.vn', mailLog: 'ĐÃ GỬI (08/12/2026 09:00 • 2 mail)', feeLog: 'ĐÃ THU 30.000đ (08/12/2026 - Chuyên viên Cấp thẻ)', isPaid: true, progressStage: 'DELIVERED', progressLabel: 'ĐÃ TRẢ THẺ (08/12/2026)' },
  { rowIndex: 28, stt: 25, mssv: '52.01.106.062', hoTen: 'Nguyễn Ngọc Thiên Kim', ngaySinh: '30/11/2008', phong: 'C210', nganh: 'Giáo dục Tiểu học', maThe: 'NTM024', mddGoc: 'KTX261109418701198', linkAnh: '', theXe: '', email1: 'thienkim.nguyen@gmail.com', email2: '', email3: '5201106062@student.hcmue.edu.vn', mailLog: '', feeLog: '', isPaid: false, progressStage: 'PENDING_APPROVAL', progressLabel: 'Chờ duyệt hồ sơ' }
];

var PALETTE_COLORS = ['#0f3d75', '#1d4ed8', '#0284c7', '#0f766e', '#4338ca', '#7c3aed', '#be185d', '#b45309', '#15803d', '#334155'];
DEMO_STUDENTS_SEED.forEach(function(item, idx) {
  item.thumbUrl = makeAvatarSvgDataUri(item.hoTen, PALETTE_COLORS[idx % PALETTE_COLORS.length]);
});

var DEMO_DB = {
  ktxName: 'Ban Quản lý Ký túc xá Lạc Long Quân - Trường ĐHSP TP.HCM',
  pickupLocation: 'Văn phòng Ban Quản lý Ký túc xá (Khu A)',
  pickupHours: '07h30 – 11h30 và 13h30 – 17h00 (Thứ 2 đến Thứ 6)',
  mailSettings: Object.assign({}, DEFAULT_CLIENT_MAIL_SETTINGS),
  legacySheetRemoved: true,
  quota: 96,
  students: DEMO_STUDENTS_SEED,
  holdCards: [
    { rowIndex: 2, mssv: '51.01.104.088', normMssv: '5101104088', hoTen: 'Phạm Minh Khôi', phong: 'B304', maTheTon: 'NT25-088', note: 'Thẻ tồn đợt HK1 chưa đến nhận', dateAdded: '25/11/2026', status: 'ĐANG TỒN', isClaimed: false },
    { rowIndex: 3, mssv: '50.01.701.019', normMssv: '5001701019', hoTen: 'Lê Thảo Nguyên', phong: 'C108', maTheTon: 'NT25-112', note: 'Đã in đợt 2 - Lưu tủ Văn phòng Khu A', dateAdded: '26/11/2026', status: 'ĐANG TỒN', isClaimed: false },
    { rowIndex: 4, mssv: '50.01.614.004', normMssv: '5001614004', hoTen: 'Hoàng Thiên Ân', phong: 'C206', maTheTon: 'NT25-041', note: 'Thẻ cũ tồn tại Văn phòng', dateAdded: '28/11/2026', status: 'ĐANG TỒN', isClaimed: false },
    { rowIndex: 5, mssv: '49.01.103.045', normMssv: '4901103045', hoTen: 'Đinh Quốc Bảo', phong: 'A214', maTheTon: 'NT25-019', note: 'Đã liên hệ nhận thẻ tồn', dateAdded: '20/11/2026', status: 'ĐÃ TRẢ THẺ TỒN (04/12/2026)', isClaimed: true }
  ],
  expenses: [
    { rowIndex: 2, code: 'CP001', date: '28/11/2026', category: 'Phôi thẻ nhựa PVC', detail: 'Phôi thẻ nhựa PVC trắng (lô đầu)', qty: 1, unitPrice: 65000, amount: 65000, recorder: 'Quản trị viên Hệ thống', note: 'HĐ0021' },
    { rowIndex: 3, code: 'CP002', date: '30/11/2026', category: 'Bao đựng thẻ & Dây đeo', detail: 'Bao nhựa đứng & dây đeo in logo KTX', qty: 15, unitPrice: 3000, amount: 45000, recorder: 'Chuyên viên Cấp thẻ', note: 'HĐ0025' }
  ],
  authUsers: [
    { rowIndex: 2, username: 'admin@ktx.edu.vn', password: '••••••••', fullName: 'Quản trị viên Hệ thống', role: 'ADMIN', status: 'ACTIVE' },
    { rowIndex: 3, username: 'chuyenvien@ktx.edu.vn', password: '••••••••', fullName: 'Chuyên viên Cấp thẻ', role: 'STAFF', status: 'ACTIVE' }
  ]
};

function stageToLabel(stage) {
  var map = {
    PENDING_APPROVAL: 'Chờ duyệt hồ sơ',
    WAITING_PRINT: 'Đang làm thẻ',
    PRINTED: 'Đã có thẻ • Chờ nhận',
    DELIVERED: 'ĐÃ TRẢ THẺ (08/12/2026)',
    OLD_CARD: 'Thẻ đang tồn'
  };
  return map[stage] || stage;
}

function getDemoActiveHoldMap() {
  var map = {};
  DEMO_DB.holdCards.forEach(function(h) {
    if (!h.isClaimed && h.normMssv) map[h.normMssv] = h;
  });
  return map;
}

function buildDemoDashboard() {
  var holdMap = getDemoActiveHoldMap();
  var st = {
    total: DEMO_DB.students.length,
    pendingApproval: 0,
    waitingPrint: 0,
    readyForPickup: 0,
    readyUnmailed: 0,
    mailed: 0,
    delivered: 0,
    oldCard: 0,
    holdInventoryActive: Object.keys(holdMap).length,
    paidCount: 0,
    unpaidCount: 0,
    totalRevenue: 0,
    expectedUnpaidRevenue: 0,
    totalExpense: 0,
    netBalance: 0
  };

  DEMO_DB.students.forEach(function(s) {
    var norm = normalizeMssvClient(s.mssv);
    var holdItem = holdMap[norm];
    s.isHoldMatch = Boolean(holdItem) || s.progressStage === 'OLD_CARD';
    s.holdCardCode = holdItem ? holdItem.maTheTon : (s.holdCardCode || '');
    s.holdCardNote = holdItem ? holdItem.note : (s.holdCardNote || '');
    if (holdItem && s.progressStage === 'PENDING_APPROVAL') {
      s.progressStage = 'OLD_CARD';
      s.progressLabel = 'Thẻ đang tồn (' + (holdItem.maTheTon || 'Kho VP') + ')';
    }

    var isMailed = Boolean(s.mailLog && s.mailLog.toUpperCase().indexOf('ĐÃ GỬI') === 0);
    if (s.progressStage === 'PENDING_APPROVAL') st.pendingApproval++;
    if (s.progressStage === 'WAITING_PRINT') st.waitingPrint++;
    if (s.progressStage === 'PRINTED') {
      st.readyForPickup++;
      if (!isMailed) st.readyUnmailed++;
    }
    if (s.progressStage === 'DELIVERED') st.delivered++;
    if (s.progressStage === 'OLD_CARD') st.oldCard++;
    if (isMailed) st.mailed++;
    if (s.isPaid) st.paidCount++; else st.unpaidCount++;
  });

  var expTotal = 0;
  DEMO_DB.expenses.forEach(function(e) { expTotal += Number(e.amount) || 0; });
  st.totalRevenue = st.paidCount * 30000;
  st.expectedUnpaidRevenue = st.unpaidCount * 30000;
  st.totalExpense = expTotal;
  st.netBalance = st.totalRevenue - st.totalExpense;

  return {
    user: STATE.user,
    cardFee: 30000,
    ktxName: DEMO_DB.mailSettings.ktxName || DEMO_DB.ktxName,
    pickupLocation: DEMO_DB.mailSettings.pickupLocation || DEMO_DB.pickupLocation,
    pickupHours: DEMO_DB.mailSettings.pickupHours || DEMO_DB.pickupHours,
    mailSettings: Object.assign({}, DEMO_DB.mailSettings),
    holdCards: DEMO_DB.holdCards.slice(),
    printSheetRemoved: DEMO_DB.legacySheetRemoved,
    quota: DEMO_DB.quota,
    stats: st,
    students: DEMO_DB.students,
    expenses: DEMO_DB.expenses
  };
}

// =========================================================================
// CẦU NỐI GỌI SERVER: CLOUDFLARE FETCH API / APPS SCRIPT / DEMO MODE
// =========================================================================
function callServer(fnName, args, onSuccess, onError) {
  var apiUrl = getActiveGasApiUrl();

  // 1. Chế độ chạy độc lập trên Cloudflare Pages / Tên miền riêng qua JSON-RPC POST
  if (apiUrl) {
    try {
      fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: fnName, args: args || [] })
      })
        .then(function(resp) {
          if (!resp.ok) throw new Error('Lỗi kết nối máy chủ API (' + resp.status + ')');
          return resp.json();
        })
        .then(function(json) {
          if (!json || json.ok === false) {
            throw new Error((json && json.error) ? json.error : 'Phản hồi API không hợp lệ.');
          }
          if (onSuccess) onSuccess(json.data);
        })
        .catch(function(err) {
          showLoader(false);
          showToast((err && err.message) ? err.message : String(err), 'error');
          if (onError) onError(err);
        });
    } catch (syncErr) {
      showLoader(false);
      showToast(syncErr.message || String(syncErr), 'error');
      if (onError) onError(syncErr);
    }
    return;
  }

  // 2. Chế độ chạy trực tiếp bên trong Google Apps Script HtmlService
  if (IS_GAS_ENV) {
    var runner = google.script.run
      .withSuccessHandler(function(res) { if (onSuccess) onSuccess(res); })
      .withFailureHandler(function(err) {
        showLoader(false);
        showToast((err && err.message) ? err.message : String(err), 'error');
        if (onError) onError(err);
      });
    runner[fnName].apply(runner, args || []);
    return;
  }

  // 3. Chế độ Xem trước Tương tác (Canvas / Local Preview)
  setTimeout(function() {
    try {
      var res = handleDemoCall(fnName, args || []);
      if (onSuccess) onSuccess(res);
    } catch (err) {
      showLoader(false);
      showToast(err.message || String(err), 'error');
      if (onError) onError(err);
    }
  }, 150);
}

function handleDemoCall(fn, args) {
  if (fn === 'loginSystem') {
    var p = args[0] || {};
    if (p.loginType === 'STAFF_ADMIN') {
      var u = String(p.username || '').trim().toLowerCase();
      var pw = String(p.password || '').trim();
      if ((u === 'admin@ktx.edu.vn' && pw === 'admin123') || u === 'admin') {
        return { success: true, token: 'demo-admin', user: { role: 'ADMIN', username: 'admin@ktx.edu.vn', fullName: 'Quản trị viên Hệ thống' } };
      }
      if ((u === 'chuyenvien@ktx.edu.vn' && pw === 'ktx2026') || u === 'staff') {
        return { success: true, token: 'demo-staff', user: { role: 'STAFF', username: 'chuyenvien@ktx.edu.vn', fullName: 'Chuyên viên Cấp thẻ' } };
      }
      return { success: false, message: 'Thử đăng nhập với admin@ktx.edu.vn / admin123' };
    } else {
      var normM = normalizeMssvClient(p.mssv);
      var found = DEMO_DB.students.find(function(s) {
        return normalizeMssvClient(s.mssv) === normM;
      }) || DEMO_DB.students[1];
      return {
        success: true,
        token: 'demo-stu',
        user: { role: 'STUDENT', mssv: found.mssv, fullName: found.hoTen, email: p.email || found.email3 || found.email1 }
      };
    }
  }

  if (fn === 'checkHoldCardPublic') {
    var normCheck = normalizeMssvClient(args[0]);
    if (!normCheck || normCheck.length < 4) return { isHold: false };
    var hMap = getDemoActiveHoldMap();
    if (hMap[normCheck]) {
      var hRec = hMap[normCheck];
      return {
        isHold: true,
        mssv: hRec.mssv,
        hoTen: hRec.hoTen,
        phong: hRec.phong,
        maTheTon: hRec.maTheTon || 'Thẻ tồn kho',
        note: hRec.note || 'Đang lưu tại Văn phòng KTX'
      };
    }
    var sOld = DEMO_DB.students.find(function(x) {
      return normalizeMssvClient(x.mssv) === normCheck && x.progressStage === 'OLD_CARD';
    });
    if (sOld) {
      return {
        isHold: true,
        mssv: sOld.mssv,
        hoTen: sOld.hoTen,
        phong: sOld.phong,
        maTheTon: sOld.maThe || 'Thẻ tồn',
        note: 'Đang tồn trên danh sách thẻ 2026'
      };
    }
    return { isHold: false };
  }

  if (fn === 'getStaffDashboardData') return buildDemoDashboard();

  if (fn === 'getStudentPortalData') {
    var stuMssv = STATE.user && STATE.user.mssv ? STATE.user.mssv : '52.01.101.002';
    var matched = DEMO_DB.students.filter(function(s) {
      return normalizeMssvClient(s.mssv) === normalizeMssvClient(stuMssv);
    });
    if (matched.length === 0) matched = [DEMO_DB.students[1]];
    return {
      user: STATE.user,
      cardFee: 30000,
      ktxName: DEMO_DB.ktxName,
      pickupLocation: DEMO_DB.pickupLocation,
      pickupHours: DEMO_DB.pickupHours,
      records: matched
    };
  }

  if (fn === 'updateCardProgress') {
    var item = DEMO_DB.students.find(function(x) { return x.rowIndex === Number(args[1]); });
    if (item) {
      item.progressStage = args[2];
      item.progressLabel = stageToLabel(args[2]);
    }
    return { success: true, message: 'Đã cập nhật trạng thái hồ sơ thẻ!' };
  }

  if (fn === 'batchUpdateCardProgress') {
    var rList = args[1] || [];
    var stNew = args[2];
    var cnt = 0;
    DEMO_DB.students.forEach(function(s) {
      if (rList.indexOf(s.rowIndex) !== -1) {
        s.progressStage = stNew;
        s.progressLabel = stageToLabel(stNew);
        cnt++;
      }
    });
    return { success: true, message: 'Đã cập nhật trạng thái cho ' + cnt + ' hồ sơ đã chọn!' };
  }

  if (fn === 'toggleCardFeeStatus') {
    var target = DEMO_DB.students.find(function(x) { return x.rowIndex === Number(args[1]); });
    if (target) {
      target.isPaid = Boolean(args[2]);
      var actor = STATE.user ? STATE.user.fullName : 'Cán bộ';
      target.feeLog = target.isPaid ? ('ĐÃ THU 30.000đ (08/12/2026 - ' + actor + ')') : '';
    }
    return { success: true, message: args[2] ? 'Đã ghi nhận thu 30.000đ lệ phí làm thẻ!' : 'Đã hoàn tác trạng thái thu lệ phí.' };
  }

  if (fn === 'batchToggleCardFeeStatus') {
    var feeRows = args[1] || [];
    var setP = Boolean(args[2]);
    var actorName = STATE.user ? STATE.user.fullName : 'Cán bộ';
    var cFee = 0;
    DEMO_DB.students.forEach(function(s) {
      if (feeRows.indexOf(s.rowIndex) !== -1) {
        s.isPaid = setP;
        s.feeLog = setP ? ('ĐÃ THU 30.000đ (08/12/2026 - ' + actorName + ')') : '';
        cFee++;
      }
    });
    return {
      success: true,
      message: setP
        ? ('Đã đánh dấu Đã thanh toán 30.000đ cho ' + cFee + ' sinh viên!')
        : ('Đã hoàn tác trạng thái thanh toán cho ' + cFee + ' sinh viên.')
    };
  }

  if (fn === 'updateStudentRecord') {
    var recEdit = DEMO_DB.students.find(function(x) { return x.rowIndex === Number(args[1]); });
    var fdEdit = args[2] || {};
    if (!fdEdit.hoTen || !fdEdit.mssv || !fdEdit.phong) {
      throw new Error('Họ tên, MSSV và Phòng nội trú không được để trống.');
    }
    if (recEdit) {
      recEdit.hoTen = fdEdit.hoTen.trim();
      recEdit.mssv = fdEdit.mssv.trim();
      recEdit.ngaySinh = (fdEdit.ngaySinh || '').trim();
      recEdit.phong = fdEdit.phong.trim().toUpperCase();
      recEdit.nganh = (fdEdit.nganh || '').trim();
      if (fdEdit.maThe) recEdit.maThe = fdEdit.maThe.trim().toUpperCase();
      recEdit.theXe = (fdEdit.theXe || '').trim().toUpperCase();
      recEdit.email1 = (fdEdit.email1 || '').trim();
      recEdit.email2 = (fdEdit.email2 || '').trim();
      recEdit.email3 = (fdEdit.email3 || '').trim();
    }
    return { success: true, message: 'Đã lưu thông tin hồ sơ của ' + fdEdit.hoTen + '!' };
  }

  if (fn === 'addHoldCardsBulk') {
    var pl = args[1] || {};
    var parsedEntries = [];
    if (pl.rawLines) {
      var defNote = String(pl.defaultNote || 'Thẻ tồn tại Văn phòng').trim();
      String(pl.rawLines).split(/\r?\n/).forEach(function(line) {
        var tr = line.trim();
        if (!tr) return;
        var pts = tr.split(/\t|\||;/);
        if (pts.length === 1 && tr.indexOf(',') !== -1) pts = tr.split(',');
        var mVal = String(pts[0] || '').trim();
        if (!mVal || mVal.toLowerCase() === 'mssv') return;
        parsedEntries.push({
          mssv: mVal,
          hoTen: String(pts[1] || '').trim(),
          phong: String(pts[2] || '').trim().toUpperCase(),
          maTheTon: String(pts[3] || '').trim().toUpperCase(),
          note: String(pts[4] || defNote).trim()
        });
      });
    } else if (pl.mssv) {
      parsedEntries.push({
        mssv: String(pl.mssv).trim(),
        hoTen: String(pl.hoTen || '').trim(),
        phong: String(pl.phong || '').trim().toUpperCase(),
        maTheTon: String(pl.maTheTon || '').trim().toUpperCase(),
        note: String(pl.note || 'Thẻ tồn tại Văn phòng').trim()
      });
    }
    if (parsedEntries.length === 0) throw new Error('Vui lòng nhập ít nhất 1 Mã số sinh viên tồn thẻ.');
    var addC = 0, updC = 0;
    parsedEntries.forEach(function(en) {
      var nm = normalizeMssvClient(en.mssv);
      var ex = DEMO_DB.holdCards.find(function(h) { return h.normMssv === nm; });
      if (ex) {
        ex.mssv = en.mssv;
        if (en.hoTen) ex.hoTen = en.hoTen;
        if (en.phong) ex.phong = en.phong;
        if (en.maTheTon) ex.maTheTon = en.maTheTon;
        if (en.note) ex.note = en.note;
        ex.status = 'ĐANG TỒN';
        ex.isClaimed = false;
        updC++;
      } else {
        DEMO_DB.holdCards.unshift({
          rowIndex: Date.now() + Math.floor(Math.random() * 1000),
          mssv: en.mssv,
          normMssv: nm,
          hoTen: en.hoTen,
          phong: en.phong,
          maTheTon: en.maTheTon || ('NT-TON' + (DEMO_DB.holdCards.length + 1)),
          note: en.note,
          dateAdded: '08/12/2026',
          status: 'ĐANG TỒN',
          isClaimed: false
        });
        addC++;
      }
    });
    return {
      success: true,
      message: 'Đã lưu danh sách thẻ tồn: Thêm mới ' + addC + ' MSSV' + (updC > 0 ? ', Cập nhật ' + updC + ' MSSV' : '') + '!'
    };
  }

  if (fn === 'markHoldCardClaimed') {
    var hRow = DEMO_DB.holdCards.find(function(h) { return h.rowIndex === Number(args[1]); });
    if (hRow) {
      hRow.isClaimed = Boolean(args[2]);
      hRow.status = hRow.isClaimed ? 'ĐÃ TRẢ THẺ TỒN (08/12/2026)' : 'ĐANG TỒN';
    }
    return {
      success: true,
      message: args[2] ? 'Đã xác nhận bàn giao thẻ tồn cho sinh viên!' : 'Đã chuyển lại trạng thái Đang tồn thẻ.'
    };
  }

  if (fn === 'deleteHoldCardItem') {
    DEMO_DB.holdCards = DEMO_DB.holdCards.filter(function(h) { return h.rowIndex !== Number(args[1]); });
    return { success: true, message: 'Đã xóa MSSV khỏi danh sách tồn thẻ.' };
  }

  if (fn === 'addOperatingExpense') {
    var pExp = args[1] || {};
    var q = Number(pExp.qty) || 1;
    var up = Number(pExp.unitPrice) || 0;
    if (up <= 0) throw new Error('Vui lòng nhập đơn giá hợp lệ (> 0).');
    DEMO_DB.expenses.unshift({
      rowIndex: Date.now(),
      code: 'CP' + String(DEMO_DB.expenses.length + 1).padStart(3, '0'),
      date: '08/12/2026',
      category: pExp.category,
      detail: pExp.detail || '',
      qty: q,
      unitPrice: up,
      amount: q * up,
      recorder: STATE.user ? STATE.user.fullName : 'Admin',
      note: pExp.note || ''
    });
    return { success: true, message: 'Đã ghi nhận khoản chi phí vận hành mới!' };
  }

  if (fn === 'deleteOperatingExpense') {
    DEMO_DB.expenses = DEMO_DB.expenses.filter(function(e) { return e.rowIndex !== Number(args[1]); });
    return { success: true, message: 'Đã xóa khoản chi phí vận hành.' };
  }

  if (fn === 'deleteStudentRecord') {
    DEMO_DB.students = DEMO_DB.students.filter(function(s) { return s.rowIndex !== Number(args[1]); });
    return { success: true, message: 'Đã xóa hồ sơ khỏi danh sách.' };
  }

  if (fn === 'uploadAndAttachPhoto' || fn === 'updatePhotoLinkDirect') {
    var sRec = DEMO_DB.students.find(function(s) { return s.rowIndex === Number(args[1]); });
    if (sRec) {
      sRec.thumbUrl = fn === 'uploadAndAttachPhoto' ? args[2] : makeAvatarSvgDataUri(sRec.hoTen, '#1d4ed8');
      sRec.linkAnh = args[2];
    }
    return { success: true, message: 'Đã cập nhật ảnh thẻ 3×4 thành công!' };
  }

  if (fn === 'submitNewCardRequest') {
    var fd = args[1] || {};
    if (!fd.hoTen || !fd.mssv || !fd.phong || (!fd.email1 && !fd.email2 && !fd.email3)) {
      return { success: false, message: 'Vui lòng điền đầy đủ Họ tên, MSSV, Phòng và ít nhất 1 Email.' };
    }
    var holdCheck = handleDemoCall('checkHoldCardPublic', [fd.mssv]);
    var maxStt = 0;
    DEMO_DB.students.forEach(function(s) { if (Number(s.stt) > maxStt) maxStt = Number(s.stt); });
    var nextStt = maxStt + 1;
    var nextCode = (holdCheck.isHold && holdCheck.maTheTon)
      ? holdCheck.maTheTon
      : ('NTM' + String(nextStt - 1).padStart(3, '0'));
    var isStaff = STATE.user && (STATE.user.role === 'ADMIN' || STATE.user.role === 'STAFF');

    var stageVal = holdCheck.isHold ? 'OLD_CARD' : (isStaff ? 'WAITING_PRINT' : 'PENDING_APPROVAL');
    var labelVal = holdCheck.isHold
      ? ('Thẻ đang tồn (' + nextCode + ')')
      : (isStaff ? 'Đang làm thẻ' : 'Chờ duyệt hồ sơ');

    DEMO_DB.students.unshift({
      rowIndex: Date.now(),
      stt: nextStt,
      mssv: fd.mssv.trim(),
      hoTen: fd.hoTen.trim(),
      ngaySinh: (fd.ngaySinh || '').trim(),
      phong: String(fd.phong).trim().toUpperCase(),
      nganh: (fd.nganh || '').trim(),
      maThe: nextCode,
      mddGoc: 'KTX26AUTO',
      thumbUrl: fd.base64Data || makeAvatarSvgDataUri(fd.hoTen, holdCheck.isHold ? '#c2410c' : '#0f766e'),
      linkAnh: fd.base64Data ? 'uploaded' : '',
      theXe: (fd.theXe || '').trim().toUpperCase(),
      email1: (fd.email1 || '').trim(),
      email2: (fd.email2 || '').trim(),
      email3: (fd.email3 || '').trim(),
      mailLog: '',
      feeLog: '',
      isPaid: false,
      isHoldMatch: Boolean(holdCheck.isHold),
      holdCardCode: holdCheck.isHold ? nextCode : '',
      holdCardNote: holdCheck.isHold ? (holdCheck.note || '') : '',
      progressStage: stageVal,
      progressLabel: labelVal
    });

    if (holdCheck.isHold) {
      return {
        success: true,
        isHoldDetected: true,
        message: '⚠️ PHÁT HIỆN THẺ ĐANG TỒN: Hồ sơ ' + fd.hoTen + ' (' + fd.mssv + ') đã được gắn nhãn "Thẻ đang tồn" (Mã thẻ: ' + nextCode + ')!'
      };
    }

    return {
      success: true,
      isHoldDetected: false,
      message: 'Đã lưu hồ sơ ' + fd.hoTen + ' (STT #' + nextStt + ' • Mã thẻ ' + nextCode + ')!'
    };
  }

  if (fn === 'sendReminderEmail') {
    var stMail = DEMO_DB.students.find(function(s) { return s.rowIndex === Number(args[1]); });
    var force = Boolean(args[2]);
    var chOpts = args[3] || DEMO_DB.mailSettings;
    if (!stMail) return { success: false, message: 'Không tìm thấy hồ sơ.' };
    var matchedEmails = getValidEmailsOfStudent(stMail, chOpts);
    if (matchedEmails.length === 0) {
      stMail.mailLog = 'LỖI: Không có Email ở kênh chọn';
      return { success: false, message: stMail.hoTen + ' chưa có địa chỉ email ở kênh nhận đã chọn.' };
    }
    if (!force && stMail.mailLog && stMail.mailLog.toUpperCase().indexOf('ĐÃ GỬI') === 0) {
      return { success: false, skipped: true, message: stMail.hoTen + ' đã được gửi thông báo trước đó.' };
    }
    stMail.mailLog = 'ĐÃ GỬI (08/12/2026 22:30 • ' + matchedEmails.length + ' mail)';
    if (chOpts.autoMarkReady !== false && (stMail.progressStage === 'WAITING_PRINT' || stMail.progressStage === 'PENDING_APPROVAL')) {
      stMail.progressStage = 'PRINTED';
      stMail.progressLabel = 'Đã có thẻ • Chờ nhận';
    }
    DEMO_DB.quota = Math.max(0, DEMO_DB.quota - 1);
    return {
      success: true,
      recipientCount: matchedEmails.length,
      message: 'Đã gửi thông báo tới ' + stMail.hoTen + ' (' + matchedEmails.join(', ') + ')!'
    };
  }

  if (fn === 'sendSelectedEmails') {
    var selIds = args[1] || [];
    var forceAll = Boolean(args[2]);
    var bulkOpts = args[3] || DEMO_DB.mailSettings;
    var sCnt = 0, addrCnt = 0, skCnt = 0, fCnt = 0;
    selIds.forEach(function(id) {
      var r = handleDemoCall('sendReminderEmail', [STATE.token, id, forceAll, bulkOpts]);
      if (r.success) {
        sCnt++;
        addrCnt += (r.recipientCount || 1);
      } else if (r.skipped) skCnt++;
      else fCnt++;
    });
    return {
      success: true,
      sentCount: sCnt,
      totalAddressCount: addrCnt,
      skipCount: skCnt,
      failCount: fCnt,
      message: 'Hoàn tất gửi thông báo: Thành công ' + sCnt + ' sinh viên (' + addrCnt + ' địa chỉ email)' +
        (skCnt > 0 ? ', Bỏ qua ' + skCnt : '') +
        (fCnt > 0 ? ', Thiếu email ' + fCnt : '') + '.'
    };
  }

  if (fn === 'saveMailSettings') {
    var incoming = args[1] || {};
    if (!incoming.subjectTemplate || !String(incoming.subjectTemplate).trim()) {
      throw new Error('Tiêu đề Email không được để trống.');
    }
    if (!incoming.useEmail1 && !incoming.useEmail2 && !incoming.useEmail3) {
      throw new Error('Phải bật ít nhất 1 kênh nhận (Email 1, Email 2 hoặc Email 3).');
    }
    DEMO_DB.mailSettings = Object.assign({}, DEMO_DB.mailSettings, incoming);
    return {
      success: true,
      mailSettings: Object.assign({}, DEMO_DB.mailSettings),
      message: 'Đã lưu cài đặt nội dung Email thành công!'
    };
  }

  if (fn === 'resetMailSettingsToDefault') {
    DEMO_DB.mailSettings = Object.assign({}, DEFAULT_CLIENT_MAIL_SETTINGS);
    return {
      success: true,
      mailSettings: Object.assign({}, DEMO_DB.mailSettings),
      message: 'Đã khôi phục mẫu nội dung Email mặc định!'
    };
  }

  if (fn === 'sendTestTemplateEmail') {
    var testTarget = String(args[1] || '').trim();
    if (testTarget.indexOf('@') === -1 || testTarget.indexOf('.') === -1) {
      throw new Error('Vui lòng nhập địa chỉ email nhận thử hợp lệ.');
    }
    DEMO_DB.quota = Math.max(0, DEMO_DB.quota - 1);
    return {
      success: true,
      message: 'Đã gửi email kiểm tra mẫu tới ' + testTarget + '!'
    };
  }

  if (fn === 'removeLegacyPrintSheets') {
    DEMO_DB.legacySheetRemoved = true;
    return {
      success: true,
      removedSheets: [],
      message: 'Bảng tính đã sạch — đã gỡ bỏ hoàn toàn sheet in thẻ trực tiếp cũ!'
    };
  }

  if (fn === 'getAuthUsersList') return DEMO_DB.authUsers;
  if (fn === 'addOrUpdateAuthUser') {
    var uo = args[1] || {};
    if (!uo.username || !uo.password || !uo.fullName) throw new Error('Vui lòng điền đủ thông tin tài khoản.');
    DEMO_DB.authUsers.push({ rowIndex: Date.now(), username: uo.username, password: '••••••••', fullName: uo.fullName, role: uo.role, status: 'ACTIVE' });
    return DEMO_DB.authUsers;
  }
  if (fn === 'deleteAuthUser') {
    DEMO_DB.authUsers = DEMO_DB.authUsers.filter(function(u) { return u.rowIndex !== Number(args[1]); });
    return DEMO_DB.authUsers;
  }

  return { success: true };
}

// =========================================================================
// TIỆN ÍCH GIAO DIỆN CHUNG
// =========================================================================
function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function formatVND(num) {
  return (Number(num) || 0).toLocaleString('vi-VN') + 'đ';
}

function showLoader(show, text) {
  var loader = document.getElementById('globalLoader');
  if (text) document.getElementById('loaderText').textContent = text;
  loader.classList.toggle('hidden', !show);
}

function showToast(msg, type) {
  var container = document.getElementById('toastContainer');
  var palette = {
    success: 'bg-slate-900 text-white border-emerald-500',
    error: 'bg-rose-700 text-white border-rose-300',
    info: 'bg-blue-900 text-white border-sky-400',
    warning: 'bg-amber-900 text-white border-amber-400'
  };
  var box = document.createElement('div');
  box.className = 'pointer-events-auto px-4 py-3 rounded-xl shadow-xl border-l-4 text-xs sm:text-sm font-semibold animate-enter ' + (palette[type] || palette.success);
  box.textContent = msg;
  container.appendChild(box);
  setTimeout(function() {
    if (box.parentNode) box.parentNode.removeChild(box);
  }, 4500);
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
  refreshIcons();
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function askConfirm(title, message, onConfirm, isDanger) {
  document.getElementById('confirmModalTitle').textContent = title;
  document.getElementById('confirmModalMsg').textContent = message;
  var okBtn = document.getElementById('confirmOkBtn');
  okBtn.className = isDanger
    ? 'px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-bold'
    : 'px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs sm:text-sm font-bold';
  okBtn.onclick = function() {
    closeModal('modalConfirm');
    if (onConfirm) onConfirm();
  };
  openModal('modalConfirm');
}

function el(tag, props, children) {
  var node = document.createElement(tag);
  if (props) {
    Object.keys(props).forEach(function(k) {
      if (k === 'className') node.className = props[k];
      else if (k === 'style') node.setAttribute('style', props[k]);
      else if (k === 'text') node.textContent = props[k];
      else if (k === 'value') node.value = props[k];
      else if (k === 'checked') node.checked = Boolean(props[k]);
      else if (k === 'selected') node.selected = Boolean(props[k]);
      else if (k.indexOf('on') === 0 && typeof props[k] === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), props[k]);
      } else {
        node.setAttribute(k, props[k]);
      }
    });
  }
  if (children !== undefined && children !== null) {
    (Array.isArray(children) ? children : [children]).forEach(function(c) {
      if (c === null || c === undefined || c === false) return;
      if (typeof c === 'string' || typeof c === 'number') node.appendChild(document.createTextNode(String(c)));
      else node.appendChild(c);
    });
  }
  return node;
}

function makeSafeAvatarImg(student, className, styleStr) {
  var fallback = makeAvatarSvgDataUri(student.hoTen, '#1e40af');
  var img = el('img', {
    src: student.thumbUrl || fallback,
    alt: student.hoTen || 'SV',
    className: className
  });
  if (styleStr) img.setAttribute('style', styleStr);
  img.onerror = function() {
    if (img.src !== fallback) img.src = fallback;
  };
  return img;
}

function getStageBadgeMeta(stage) {
  var map = {
    PENDING_APPROVAL: { text: '⏳ Chờ duyệt', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    WAITING_PRINT: { text: '⚙️ Đang làm thẻ', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
    PRINTED: { text: '✅ Đã có thẻ • Chờ nhận', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
    DELIVERED: { text: '🪪 Đã trả thẻ', cls: 'bg-teal-50 text-teal-800 border-teal-200' },
    OLD_CARD: { text: '📦 Thẻ đang tồn', cls: 'bg-orange-50 text-orange-800 border-orange-300' }
  };
  return map[stage] || map.WAITING_PRINT;
}

function getValidEmailsOfStudent(s, channelOpts) {
  var opts = channelOpts || STATE.mailSettings || { useEmail1: true, useEmail2: true, useEmail3: true };
  var arr = [];
  if (opts.useEmail1 !== false) arr.push(s.email1);
  if (opts.useEmail2 !== false) arr.push(s.email2);
  if (opts.useEmail3 !== false) arr.push(s.email3);

  var unique = [];
  var seenLower = {};
  arr.forEach(function(raw) {
    String(raw || '').split(/[,;\s]+/).forEach(function(part) {
      var clean = part.trim();
      var low = clean.toLowerCase();
      if (clean.indexOf('@') !== -1 && clean.indexOf('.') !== -1 && !seenLower[low]) {
        seenLower[low] = true;
        unique.push(clean);
      }
    });
  });
  return unique;
}

function substituteTemplateText(tpl, student, settings) {
  var cfg = settings || STATE.mailSettings || DEFAULT_CLIENT_MAIL_SETTINGS;
  var feeStr = student.isPaid ? 'Đã thanh toán 30.000đ' : '30.000đ (Nộp khi nhận thẻ)';
  var map = {
    HO_TEN: student.hoTen || '',
    MSSV: student.mssv || '',
    NGAY_SINH: student.ngaySinh || '',
    PHONG: student.phong || '',
    NGANH: student.nganh || '',
    MA_THE: student.maThe || '',
    THE_XE: student.theXe || 'Không đăng ký',
    LE_PHI: feeStr,
    DIA_DIEM: cfg.pickupLocation || DEMO_DB.pickupLocation,
    THOI_GIAN: cfg.pickupHours || DEMO_DB.pickupHours,
    TEN_KTX: cfg.ktxName || DEMO_DB.ktxName
  };
  var out = String(tpl === undefined || tpl === null ? '' : tpl);
  Object.keys(map).forEach(function(k) {
    out = out.split('{{' + k + '}}').join(map[k]);
  });
  return out;
}

// =========================================================================
// KIỂM TRA TRỰC TIẾP MSSV TỒN THẺ KHI GỬI YÊU CẦU LÀM THẺ MỚI
// =========================================================================
function renderHoldAlertBanner(boxId, holdRes) {
  var box = document.getElementById(boxId);
  if (!box) return;
  if (!holdRes || !holdRes.isHold) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  box.innerHTML = '';
  box.appendChild(el('div', { className: 'space-y-1.5' }, [
    el('div', { className: 'font-extrabold text-orange-900 flex items-center gap-1.5 text-xs sm:text-sm' }, [
      '⚠️ PHÁT HIỆN THẺ ĐANG TỒN TẠI VĂN PHÒNG KTX!'
    ]),
    el('div', { className: 'text-xs text-amber-950 leading-relaxed' }, [
      'MSSV ',
      el('strong', { text: holdRes.mssv }),
      holdRes.hoTen ? (' (' + holdRes.hoTen + (holdRes.phong ? ' • Phòng ' + holdRes.phong : '') + ')') : '',
      ' hiện đã có thẻ nội trú tồn kho (Mã thẻ: ',
      el('strong', { className: 'text-orange-800', text: holdRes.maTheTon || 'Kho VP' }),
      holdRes.note ? ' — ' + holdRes.note : '',
      ').'
    ]),
    el('div', { className: 'text-[11px] text-orange-800 font-semibold' }, [
      '👉 Sinh viên có thể đến trực tiếp Văn phòng Khu A nhận thẻ ngay. Nếu vẫn bấm lưu yêu cầu này, hệ thống sẽ tự động đánh dấu trạng thái "📦 Thẻ đang tồn".'
    ])
  ]));
  box.classList.remove('hidden');
}

function findHoldInClientCache(mssvInput) {
  var norm = normalizeMssvClient(mssvInput);
  if (!norm || norm.length < 4) return null;
  var holdList = (STATE.dashboard && STATE.dashboard.holdCards) ? STATE.dashboard.holdCards : DEMO_DB.holdCards;
  if (Array.isArray(holdList)) {
    var found = holdList.find(function(h) {
      return !h.isClaimed && normalizeMssvClient(h.mssv) === norm;
    });
    if (found) {
      return {
        isHold: true,
        mssv: found.mssv,
        hoTen: found.hoTen,
        phong: found.phong,
        maTheTon: found.maTheTon || 'Thẻ tồn kho',
        note: found.note || 'Đang lưu tại Văn phòng KTX'
      };
    }
  }
  return null;
}

function onTypeNewRequestMssv(prefix) {
  var inputEl = document.getElementById(prefix + 'Mssv');
  var boxId = prefix + 'HoldAlertBox';
  if (!inputEl) return;

  var rawVal = inputEl.value.trim();
  var norm = normalizeMssvClient(rawVal);
  if (!norm || norm.length < 4) {
    renderHoldAlertBanner(boxId, null);
    return;
  }

  // 1. Dò tức thì trên bộ nhớ đệm Client (0ms)
  var localHit = findHoldInClientCache(rawVal);
  if (localHit) {
    renderHoldAlertBanner(boxId, localHit);
    // Tự động điền gợi ý họ tên / phòng nếu ô đang trống
    var nameInput = document.getElementById(prefix + 'HoTen');
    var roomInput = document.getElementById(prefix + 'Phong');
    if (nameInput && !nameInput.value.trim() && localHit.hoTen) nameInput.value = localHit.hoTen;
    if (roomInput && !roomInput.value.trim() && localHit.phong) roomInput.value = localHit.phong;
    return;
  }

  // 2. Gọi lên API Server kiểm tra (dành cho Sinh viên khách chưa đăng nhập trên Cloudflare)
  if (STATE.holdLookupTimer) clearTimeout(STATE.holdLookupTimer);
  STATE.holdLookupTimer = setTimeout(function() {
    callServer('checkHoldCardPublic', [rawVal], function(res) {
      if (normalizeMssvClient(inputEl.value) !== norm) return;
      renderHoldAlertBanner(boxId, res);
      if (res && res.isHold) {
        var nameInput2 = document.getElementById(prefix + 'HoTen');
        var roomInput2 = document.getElementById(prefix + 'Phong');
        if (nameInput2 && !nameInput2.value.trim() && res.hoTen) nameInput2.value = res.hoTen;
        if (roomInput2 && !roomInput2.value.trim() && res.phong) roomInput2.value = res.phong;
      }
    });
  }, 260);
}

// =========================================================================
// ĐĂNG NHẬP, ĐĂNG XUẤT & CHUYỂN CHẾ ĐỘ XEM TRƯỚC
// =========================================================================
function switchAuthTab(tab) {
  var tabs = {
    STUDENT: ['tabLoginStudent', 'formStudentLogin'],
    STAFF_ADMIN: ['tabLoginStaff', 'formStaffLogin'],
    NEW_REQ: ['tabNewReq', 'formPublicNewCard']
  };
  Object.keys(tabs).forEach(function(key) {
    var btn = document.getElementById(tabs[key][0]);
    var form = document.getElementById(tabs[key][1]);
    var active = (key === tab);
    btn.className = active
      ? 'py-2.5 px-2 rounded-xl text-xs font-bold transition bg-white text-blue-800 shadow-sm'
      : 'py-2.5 px-2 rounded-xl text-xs font-bold transition text-slate-600 hover:text-slate-900';
    form.classList.toggle('hidden', !active);
  });
  refreshIcons();
}

function doLogin(type) {
  var payload = { loginType: type };
  if (type === 'STUDENT') {
    payload.mssv = document.getElementById('stuMssv').value;
    payload.email = document.getElementById('stuEmail').value;
  } else {
    payload.username = document.getElementById('staffUser').value;
    payload.password = document.getElementById('staffPass').value;
  }

  showLoader(true, 'Đang xác thực thông tin...');
  callServer('loginSystem', [payload], function(res) {
    showLoader(false);
    if (!res.success) {
      showToast(res.message, 'error');
      return;
    }
    STATE.token = res.token;
    STATE.user = res.user;
    safeSetStorage('KTX_SESSION_TOKEN', res.token);
    safeSetStorage('KTX_USER_INFO', JSON.stringify(res.user));
    showToast('Xin chào ' + (res.user.fullName || res.user.mssv) + '!', 'success');
    initWorkspace();
  });
}

function updateDemoTopBarHighlight(activeKey) {
  var map = {
    LIST: 'demoBtnList',
    HOLD: 'demoBtnHold',
    FINANCE: 'demoBtnFinance',
    NOTIFY: 'demoBtnNotify',
    SETTINGS: 'demoBtnSettings',
    STUDENT: 'demoBtnStudent',
    AUTH: 'demoBtnAuth'
  };
  Object.keys(map).forEach(function(k) {
    var b = document.getElementById(map[k]);
    if (!b) return;
    b.className = (k === activeKey)
      ? 'px-2.5 py-1 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-500 transition'
      : 'px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 font-medium hover:bg-slate-700 transition';
  });
}

function logoutToAuthScreen() {
  STATE.token = '';
  STATE.user = null;
  safeRemoveStorage('KTX_SESSION_TOKEN');
  safeRemoveStorage('KTX_USER_INFO');
  document.getElementById('userBar').classList.add('hidden');
  document.getElementById('userBar').classList.remove('flex');
  document.getElementById('studentPortal').classList.add('hidden');
  document.getElementById('staffPortal').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
  updateDemoTopBarHighlight('AUTH');
  refreshIcons();
}

function switchDemoRole(role, targetStaffTab) {
  if (role === 'STUDENT') {
    STATE.token = 'demo-stu';
    STATE.user = { role: 'STUDENT', mssv: '52.01.101.002', fullName: 'Lăng Thị Ngọc Anh', email: '5201101002@student.hcmue.edu.vn' };
    updateDemoTopBarHighlight('STUDENT');
  } else {
    STATE.token = 'demo-admin';
    STATE.user = { role: 'ADMIN', username: 'admin@ktx.edu.vn', fullName: 'Quản trị viên Hệ thống' };
    updateDemoTopBarHighlight(targetStaffTab || 'LIST');
  }
  initWorkspace(targetStaffTab);
}

function refreshCurrentPortal() {
  if (!STATE.user) return;
  if (STATE.user.role === 'STUDENT') loadStudentPortal();
  else loadStaffDashboard(STATE.activeStaffTab);
}

function initWorkspace(initialStaffTab) {
  if (!STATE.token || !STATE.user) return;
  document.getElementById('authScreen').classList.add('hidden');
  var uBar = document.getElementById('userBar');
  uBar.classList.remove('hidden');
  uBar.classList.add('flex');
  document.getElementById('userDisplay').textContent = STATE.user.fullName || STATE.user.mssv;

  var roleNames = { ADMIN: 'Quản trị viên', STAFF: 'Chuyên viên KTX', STUDENT: 'Sinh viên Nội trú' };
  document.getElementById('roleBadge').textContent = roleNames[STATE.user.role] || STATE.user.role;

  var psSelect = document.getElementById('pageSizeSelect');
  if (psSelect) psSelect.value = String(STATE.pageSize);

  if (STATE.user.role === 'STUDENT') {
    document.getElementById('studentPortal').classList.remove('hidden');
    document.getElementById('staffPortal').classList.add('hidden');
    loadStudentPortal();
  } else {
    document.getElementById('staffPortal').classList.remove('hidden');
    document.getElementById('studentPortal').classList.add('hidden');
    document.getElementById('navAdminBtn').classList.toggle('hidden', STATE.user.role !== 'ADMIN');
    loadStaffDashboard(initialStaffTab || STATE.activeStaffTab || 'LIST');
  }
  refreshIcons();
}

// =========================================================================
// CỔNG SINH VIÊN (HIỂN THỊ THẺ NỘI TRÚ SỐ & CẢNH BÁO THẺ TỒN NẾU CÓ)
// =========================================================================
function loadStudentPortal() {
  showLoader(true, 'Đang tải hồ sơ thẻ nội trú...');
  callServer('getStudentPortalData', [STATE.token], function(data) {
    showLoader(false);
    STATE.studentRecords = data.records || [];
    var container = document.getElementById('studentCardsContainer');
    container.innerHTML = '';

    if (STATE.studentRecords.length === 0) {
      container.appendChild(el('div', {
        className: 'surface-card p-8 text-center text-slate-500 text-sm',
        text: 'Chưa tìm thấy hồ sơ thẻ của bạn. Hãy bấm "Gửi yêu cầu cấp mới / cấp lại" ở góc phải.'
      }));
      return;
    }

    STATE.studentRecords.forEach(function(r) {
      var isReadyOrOld = r.progressStage === 'PRINTED' || r.progressStage === 'DELIVERED' || r.progressStage === 'OLD_CARD';
      var steps = [
        { label: '1. Tiếp nhận hồ sơ', desc: 'Đã ghi nhận thông tin', done: true },
        { label: '2. Xét duyệt & Làm thẻ', desc: r.progressStage === 'OLD_CARD' ? 'Đã có sẵn thẻ tồn' : 'Ban Quản lý xử lý phôi thẻ', done: r.progressStage !== 'PENDING_APPROVAL' },
        { label: '3. Đã có thẻ tại Văn phòng', desc: 'Sẵn sàng nhận tại Khu A', done: isReadyOrOld },
        { label: '4. Đã bàn giao thẻ', desc: 'Hoàn tất cấp phát', done: r.progressStage === 'DELIVERED' }
      ];

      var stepperRow = el('div', { className: 'grid grid-cols-1 sm:grid-cols-4 gap-3 my-5' },
        steps.map(function(st) {
          return el('div', {
            className: st.done
              ? 'p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900'
              : 'p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-slate-500'
          }, [
            el('div', { className: 'text-xs font-extrabold', text: (st.done ? '✅ ' : '⏳ ') + st.label }),
            el('div', { className: 'text-[11px] mt-0.5 opacity-80', text: st.desc })
          ]);
        })
      );

      var digitalCard = el('div', { className: 'digital-id-card p-5 max-w-md w-full' }, [
        el('div', { className: 'flex items-center justify-between pb-3 mb-3.5 border-b border-slate-200' }, [
          el('div', null, [
            el('div', { className: 'text-[10px] font-extrabold uppercase tracking-wider text-blue-800', text: 'TRƯỜNG ĐẠI HỌC SƯ PHẠM TP.HCM' }),
            el('div', { className: 'text-xs font-black text-slate-900', text: 'THẺ NỘI TRÚ KÝ TÚC XÁ 2026' })
          ]),
          el('span', { className: 'px-2.5 py-1 rounded-lg bg-blue-700 text-white text-xs font-extrabold', text: r.maThe || 'NTM---' })
        ]),
        el('div', { className: 'flex gap-4 items-center' }, [
          el('div', { className: 'shrink-0 flex flex-col items-center' }, [
            makeSafeAvatarImg(r, 'w-20 h-26 object-cover rounded-xl border-2 border-slate-200 shadow-xs bg-slate-100', 'width:82px;height:108px;'),
            el('button', {
              type: 'button',
              className: 'mt-2 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-bold transition',
              text: '📷 Đổi ảnh 3×4',
              onClick: function() { openPhotoModalByRow(r.rowIndex); }
            })
          ]),
          el('div', { className: 'space-y-1.5 text-xs flex-1 min-w-0' }, [
            el('div', { className: 'text-base font-extrabold text-slate-900 truncate', text: r.hoTen }),
            el('div', { className: 'text-slate-600' }, [el('span', { className: 'text-slate-400', text: 'MSSV: ' }), el('strong', { className: 'text-slate-800', text: r.mssv })]),
            el('div', { className: 'text-slate-600' }, [el('span', { className: 'text-slate-400', text: 'Ngày sinh: ' }), el('span', { className: 'font-semibold', text: r.ngaySinh || '--' })]),
            el('div', { className: 'text-slate-600 truncate' }, [el('span', { className: 'text-slate-400', text: 'Ngành: ' }), el('span', { className: 'font-semibold', text: r.nganh || '--' })]),
            el('div', { className: 'pt-1 flex flex-wrap items-center gap-1.5' }, [
              el('span', { className: 'px-2.5 py-0.5 rounded-md bg-blue-50 text-blue-900 font-extrabold text-xs border border-blue-200', text: 'Phòng ' + r.phong }),
              r.theXe ? el('span', { className: 'px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-bold text-[11px] border border-amber-200', text: '🚲 Xe: ' + r.theXe }) : null
            ])
          ])
        ])
      ]);

      var holdBannerStu = r.progressStage === 'OLD_CARD' ? el('div', {
        className: 'p-3.5 rounded-2xl bg-orange-50 border border-orange-300 text-xs text-orange-950 font-semibold'
      }, ['📦 Thẻ nội trú của bạn đang có sẵn trong kho thẻ tồn tại Văn phòng Khu A (' + r.progressLabel + '). Bạn có thể đến nhận ngay mà không cần chờ làm mới!']) : null;

      var rightDetails = el('div', { className: 'flex-1 space-y-3 w-full' }, [
        holdBannerStu,
        el('div', { className: 'grid grid-cols-1 sm:grid-cols-2 gap-3' }, [
          el('div', { className: 'p-4 rounded-2xl bg-slate-50 border border-slate-200' }, [
            el('div', { className: 'text-xs text-slate-500 font-medium', text: 'Trạng thái lệ phí cấp thẻ' }),
            el('div', {
              className: 'text-sm font-extrabold mt-1 ' + (r.isPaid ? 'text-emerald-700' : 'text-amber-700'),
              text: r.isPaid ? '✅ Đã thanh toán 30.000đ' : '⏳ Chưa nộp (30.000đ khi nhận thẻ)'
            }),
            el('div', { className: 'text-[11px] text-slate-500 mt-1', text: r.feeLog || 'Nộp trực tiếp tại Văn phòng Khu A' })
          ]),
          el('div', { className: 'p-4 rounded-2xl bg-slate-50 border border-slate-200' }, [
            el('div', { className: 'text-xs text-slate-500 font-medium', text: 'Thông báo nhận thẻ qua Email' }),
            el('div', {
              className: 'text-sm font-extrabold mt-1 ' + (r.mailLog && r.mailLog.indexOf('ĐÃ GỬI') === 0 ? 'text-blue-800' : 'text-slate-700'),
              text: r.mailLog || 'Chưa phát hành thông báo'
            }),
            el('div', { className: 'text-[11px] text-slate-500 mt-1 truncate', text: 'Email nhận: ' + (getValidEmailsOfStudent(r).join(', ') || 'Chưa cập nhật') })
          ])
        ]),
        el('div', { className: 'p-4 rounded-2xl bg-blue-50/80 border border-blue-200 text-xs sm:text-sm text-slate-700 space-y-1.5' }, [
          el('div', { className: 'font-extrabold text-blue-950', text: '📌 Hướng dẫn nhận thẻ nội trú' }),
          el('div', { className: 'text-xs text-slate-700', text: '• Địa điểm: ' + data.pickupLocation }),
          el('div', { className: 'text-xs text-slate-700', text: '• Thời gian: ' + data.pickupHours }),
          el('div', { className: 'text-xs text-slate-600', text: '• Khi nhận thẻ vui lòng xuất trình CCCD hoặc Thẻ sinh viên để đối chiếu.' })
        ])
      ]);

      var wrap = el('div', { className: 'surface-card p-6 animate-enter' }, [
        el('div', { className: 'flex flex-col lg:flex-row gap-6 items-start' }, [digitalCard, rightDetails]),
        stepperRow
      ]);
      container.appendChild(wrap);
    });
  });
}

// =========================================================================
// BẢNG ĐIỀU KHIỂN CÁN BỘ & ADMIN
// =========================================================================
function loadStaffDashboard(switchToTab) {
  showLoader(true, 'Đang đồng bộ dữ liệu hệ thống...');
  callServer('getStaffDashboardData', [STATE.token], function(data) {
    showLoader(false);
    STATE.dashboard = data;
    if (!Array.isArray(STATE.dashboard.holdCards)) {
      STATE.dashboard.holdCards = [];
    }
    if (data.mailSettings) {
      STATE.mailSettings = Object.assign({}, DEFAULT_CLIENT_MAIL_SETTINGS, data.mailSettings);
      populateSettingsFormFromState();
      syncNotifyChannelCheckboxesFromSettings();
    }
    var st = data.stats;

    var readyForPickup = st.readyForPickup !== undefined ? st.readyForPickup : 0;
    var readyUnmailed = st.readyUnmailed !== undefined ? st.readyUnmailed : 0;
    var activeHoldCount = STATE.dashboard.holdCards.filter(function(h) { return !h.isClaimed; }).length;

    document.getElementById('stTotal').textContent = st.total;
    document.getElementById('stProcessingSub').textContent = 'Đang làm thẻ: ' + (st.waitingPrint || 0) + ' hồ sơ';
    document.getElementById('stPending').textContent = st.pendingApproval || 0;
    document.getElementById('stHoldSub').textContent = 'Kho thẻ tồn: ' + activeHoldCount + ' MSSV';
    document.getElementById('stReady').textContent = readyForPickup;
    document.getElementById('stUnmailedSub').textContent = 'Chưa báo mail: ' + readyUnmailed;
    document.getElementById('stDelivered').textContent = st.delivered || 0;
    document.getElementById('stMailedSub').textContent = 'Đã gửi thông báo: ' + (st.mailed || 0);
    document.getElementById('stRevenue').textContent = formatVND(st.totalRevenue);
    document.getElementById('stPaidSub').textContent = st.paidCount + ' thẻ × 30.000đ';
    document.getElementById('stBalance').textContent = formatVND(st.netBalance);
    document.getElementById('stQuotaSub').textContent = 'Quota mail hôm nay: ' + (data.quota !== undefined ? data.quota : '--');

    var holdBadge = document.getElementById('navHoldCountBadge');
    if (holdBadge) holdBadge.textContent = activeHoldCount;

    var notifyBadge = document.getElementById('navNotifyCountBadge');
    if (readyUnmailed > 0) {
      notifyBadge.textContent = readyUnmailed;
      notifyBadge.classList.remove('hidden');
    } else {
      notifyBadge.classList.add('hidden');
    }

    document.getElementById('finTotalRev').textContent = formatVND(st.totalRevenue);
    document.getElementById('finPaidCountLbl').textContent = 'Đã thu: ' + st.paidCount + ' thẻ × 30.000đ';
    document.getElementById('finUnpaidRev').textContent = formatVND(st.expectedUnpaidRevenue);
    document.getElementById('finUnpaidCountLbl').textContent = 'Chưa thu: ' + st.unpaidCount + ' thẻ × 30.000đ';
    document.getElementById('finTotalExp').textContent = formatVND(st.totalExpense);
    document.getElementById('finNetBal').textContent = formatVND(st.netBalance);
    var rate = st.total > 0 ? Math.round((st.paidCount / st.total) * 100) : 0;
    document.getElementById('finRateLbl').textContent = 'Tỷ lệ hoàn thành thu phí: ' + rate + '%';

    var apiStatusEl = document.getElementById('apiModeStatusText');
    if (apiStatusEl) {
      var activeUrl = getActiveGasApiUrl();
      if (activeUrl) {
        apiStatusEl.textContent = '✅ Đang chạy trên Cloudflare / Web độc lập — Kết nối trực tiếp tới Google Apps Script API.';
      } else if (IS_GAS_ENV) {
        apiStatusEl.textContent = '✅ Đang chạy trực tiếp trên Google Apps Script gắn với Google Sheets.';
      } else {
        apiStatusEl.textContent = '🧪 Đang ở Chế độ Xem trước. Khi đưa lên GitHub + Cloudflare Pages, hãy dán link /exec vào biến GAS_API_URL ở dòng 12 tệp app.js.';
      }
    }

    renderStageQuickPills();
    renderStudentTable();
    renderHoldCardsSection();
    renderQuickFeeCashierTable();
    renderExpensesTable();
    renderNotificationCenter();
    renderFinanceCharts();

    if (switchToTab) switchStaffTab(switchToTab);
  });
}

function switchStaffTab(tab) {
  STATE.activeStaffTab = tab;
  var map = {
    LIST: ['navListBtn', 'tabStaffList'],
    HOLD: ['navHoldBtn', 'tabStaffHold'],
    FINANCE: ['navFinanceBtn', 'tabStaffFinance'],
    NOTIFY: ['navNotifyBtn', 'tabStaffNotify'],
    SETTINGS: ['navSettingsBtn', 'tabStaffSettings'],
    ADMIN: ['navAdminBtn', 'tabStaffAdmin']
  };
  Object.keys(map).forEach(function(k) {
    var btn = document.getElementById(map[k][0]);
    var sec = document.getElementById(map[k][1]);
    var isHiddenAdmin = (k === 'ADMIN' && (!STATE.user || STATE.user.role !== 'ADMIN'));
    if (isHiddenAdmin) {
      btn.classList.add('hidden');
      sec.classList.add('hidden');
      return;
    }
    var active = (k === tab);
    btn.className = active
      ? 'px-3 py-2 rounded-xl text-xs font-bold transition bg-blue-700 text-white shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap'
      : 'px-3 py-2 rounded-xl text-xs font-bold transition text-slate-600 hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap';
    sec.classList.toggle('hidden', !active);
  });

  if (!IS_GAS_ENV && !getActiveGasApiUrl() && STATE.user && STATE.user.role !== 'STUDENT') {
    if (tab === 'LIST' || tab === 'HOLD' || tab === 'FINANCE' || tab === 'NOTIFY' || tab === 'SETTINGS') {
      updateDemoTopBarHighlight(tab);
    }
  }
  if (tab === 'HOLD') renderHoldCardsSection();
  if (tab === 'FINANCE') renderFinanceCharts();
  if (tab === 'NOTIFY') renderNotificationCenter();
  if (tab === 'SETTINGS') {
    populateSettingsFormFromState();
    updateSettingsLivePreview();
  }
  if (tab === 'ADMIN') loadAuthUsers();
  refreshIcons();
}

function quickFilterFromKpi(stageVal, feeVal) {
  document.getElementById('filterStage').value = stageVal;
  document.getElementById('filterFee').value = feeVal;
  switchStaffTab('LIST');
  resetPageAndRenderTable();
}

function renderStageQuickPills() {
  if (!STATE.dashboard) return;
  var currentStage = document.getElementById('filterStage').value;
  var counts = { ALL: STATE.dashboard.students.length, PENDING_APPROVAL: 0, WAITING_PRINT: 0, PRINTED: 0, DELIVERED: 0, OLD_CARD: 0 };
  STATE.dashboard.students.forEach(function(s) {
    if (counts[s.progressStage] !== undefined) counts[s.progressStage]++;
  });

  var pills = [
    { key: 'ALL', label: 'Tất cả hồ sơ' },
    { key: 'PENDING_APPROVAL', label: '⏳ Chờ duyệt' },
    { key: 'OLD_CARD', label: '📦 Thẻ đang tồn' },
    { key: 'WAITING_PRINT', label: '⚙️ Đang làm thẻ' },
    { key: 'PRINTED', label: '✅ Đã có thẻ • Chờ nhận' },
    { key: 'DELIVERED', label: '🪪 Đã trả thẻ' }
  ];

  var wrap = document.getElementById('stageQuickPills');
  wrap.innerHTML = '';
  pills.forEach(function(p) {
    var active = (currentStage === p.key);
    wrap.appendChild(el('button', {
      type: 'button',
      className: active
        ? 'px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-xs transition inline-flex items-center gap-1.5'
        : 'px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition inline-flex items-center gap-1.5',
      onClick: function() {
        document.getElementById('filterStage').value = p.key;
        resetPageAndRenderTable();
      }
    }, [
      el('span', { text: p.label }),
      el('span', {
        className: active
          ? 'px-1.5 py-0.2 rounded-md bg-white/20 text-white text-[11px] font-extrabold'
          : 'px-1.5 py-0.2 rounded-md bg-white text-slate-700 text-[11px] font-bold',
        text: counts[p.key] || 0
      })
    ]));
  });
}

function getFilteredStudentsForMainTable() {
  if (!STATE.dashboard) return [];
  var kw = document.getElementById('filterKeyword').value.trim().toLowerCase();
  var blockFilter = document.getElementById('filterBlock').value;
  var stageFilter = document.getElementById('filterStage').value;
  var feeFilter = document.getElementById('filterFee').value;
  var mailFilter = document.getElementById('filterMail').value;

  return STATE.dashboard.students.filter(function(s) {
    if (stageFilter !== 'ALL' && s.progressStage !== stageFilter) return false;
    if (blockFilter !== 'ALL' && String(s.phong || '').toUpperCase().charAt(0) !== blockFilter) return false;
    if (feeFilter === 'PAID' && !s.isPaid) return false;
    if (feeFilter === 'UNPAID' && s.isPaid) return false;
    var isMailed = Boolean(s.mailLog && s.mailLog.toUpperCase().indexOf('ĐÃ GỬI') === 0);
    if (mailFilter === 'SENT' && !isMailed) return false;
    if (mailFilter === 'UNSENT' && isMailed) return false;
    if (kw) {
      var hay = (s.stt + ' ' + s.mssv + ' ' + s.hoTen + ' ' + s.phong + ' ' + s.maThe + ' ' + s.nganh + ' ' + s.theXe).toLowerCase();
      if (hay.indexOf(kw) === -1) return false;
    }
    return true;
  });
}

// =========================================================================
// PHÂN TRANG NÂNG CẤP (TỐI ĐA 100 SV/TRANG & NHẢY TRANG TRỰC TIẾP)
// =========================================================================
function resetPageAndRenderTable() {
  STATE.currentPage = 1;
  renderStageQuickPills();
  renderStudentTable();
}

function changePageSize(newSizeVal) {
  var parsed = parseInt(newSizeVal, 10) || 20;
  parsed = Math.min(100, Math.max(1, parsed));
  STATE.pageSize = parsed;
  safeSetStorage('KTX_PAGE_SIZE', String(parsed));
  STATE.currentPage = 1;
  renderStudentTable();
}

function changeTablePage(delta) {
  var filtered = getFilteredStudentsForMainTable();
  var totalPages = Math.max(1, Math.ceil(filtered.length / STATE.pageSize));
  STATE.currentPage = Math.min(totalPages, Math.max(1, STATE.currentPage + delta));
  renderStudentTable();
}

function jumpToPage(pageVal) {
  var filtered = getFilteredStudentsForMainTable();
  var totalPages = Math.max(1, Math.ceil(filtered.length / STATE.pageSize));
  var target = parseInt(pageVal, 10);
  if (isNaN(target)) return;
  STATE.currentPage = Math.min(totalPages, Math.max(1, target));
  renderStudentTable();
}

function jumpToPageFromInput() {
  var inp = document.getElementById('directPageInput');
  if (!inp || !inp.value) return;
  jumpToPage(inp.value);
}

function buildSmartPageNumbers(current, total) {
  if (total <= 7) {
    var arr = [];
    for (var i = 1; i <= total; i++) arr.push(i);
    return arr;
  }
  var pages = [1];
  if (current > 3) pages.push('...');
  var start = Math.max(2, current - 1);
  var end = Math.min(total - 1, current + 1);
  for (var p = start; p <= end; p++) pages.push(p);
  if (current < total - 2) pages.push('...');
  pages.push(total);
  return pages;
}

function renderPaginationControls(totalItems, totalPages, startIdx) {
  document.getElementById('tablePaginationNote').textContent =
    'Hiển thị ' + (totalItems === 0 ? 0 : startIdx + 1) + '–' + Math.min(startIdx + STATE.pageSize, totalItems) + ' trên tổng số ' + totalItems + ' hồ sơ';
  document.getElementById('pageIndicator').textContent = 'Trang ' + STATE.currentPage + ' / ' + totalPages;
  document.getElementById('btnPrevPage').disabled = (STATE.currentPage <= 1);
  document.getElementById('btnNextPage').disabled = (STATE.currentPage >= totalPages);

  var psSelect = document.getElementById('pageSizeSelect');
  if (psSelect) psSelect.value = String(STATE.pageSize);

  var numWrap = document.getElementById('pageNumberButtons');
  if (numWrap) {
    numWrap.innerHTML = '';
    var seq = buildSmartPageNumbers(STATE.currentPage, totalPages);
    seq.forEach(function(item) {
      if (item === '...') {
        numWrap.appendChild(el('span', { className: 'px-1.5 text-slate-400 font-bold', text: '…' }));
      } else {
        var isCur = (item === STATE.currentPage);
        numWrap.appendChild(el('button', {
          type: 'button',
          className: isCur
            ? 'min-w-[32px] h-8 px-2.5 rounded-xl bg-blue-700 text-white font-extrabold text-xs shadow-xs'
            : 'min-w-[32px] h-8 px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs transition',
          text: String(item),
          onClick: function() { jumpToPage(item); }
        }));
      }
    });
  }

  var directSelect = document.getElementById('directPageSelect');
  if (directSelect) {
    directSelect.innerHTML = '';
    for (var pIdx = 1; pIdx <= totalPages; pIdx++) {
      directSelect.appendChild(el('option', {
        value: String(pIdx),
        selected: pIdx === STATE.currentPage,
        text: 'Trang ' + pIdx + ' / ' + totalPages
      }));
    }
  }

  var directInp = document.getElementById('directPageInput');
  if (directInp) {
    directInp.max = String(totalPages);
    directInp.value = String(STATE.currentPage);
  }
}

// =========================================================================
// TÍCH CHỌN HÀNG LOẠT: TRẠNG THÁI + ĐÃ THANH TOÁN + GỬI MAIL 1,2,3
// =========================================================================
function syncBulkActionBar() {
  var selectedIds = Object.keys(STATE.selectedRows).filter(function(k) { return STATE.selectedRows[k]; });
  var bar = document.getElementById('bulkActionBar');
  document.getElementById('bulkSelectedCount').textContent = selectedIds.length;
  var tbCnt = document.getElementById('toolbarSelectedCount');
  if (tbCnt) tbCnt.textContent = selectedIds.length;
  var filteredLen = getFilteredStudentsForMainTable().length;
  var btnAllLbl = document.getElementById('btnSelectAllFilteredLbl');
  if (btnAllLbl) btnAllLbl.textContent = 'Tích chọn tất cả đang lọc (' + filteredLen + ')';
  bar.classList.toggle('hidden', selectedIds.length === 0);
}

function selectAllFilteredRecords() {
  var filtered = getFilteredStudentsForMainTable();
  if (filtered.length === 0) {
    showToast('Không có hồ sơ nào trong danh sách lọc hiện tại.', 'error');
    return;
  }
  filtered.forEach(function(s) {
    STATE.selectedRows[s.rowIndex] = true;
  });
  renderStudentTable();
  showToast('Đã tích chọn toàn bộ ' + filtered.length + ' hồ sơ đang lọc!', 'info');
}

function applyBulkDropdownStage() {
  var ids = getSelectedRowIndexNumbers();
  if (ids.length === 0) {
    showToast('Vui lòng tích chọn ít nhất 1 hồ sơ thẻ trong bảng trước khi cập nhật trạng thái.', 'error');
    return;
  }
  var targetStage = document.getElementById('bulkTargetStageSelect').value;
  var stageMeta = getStageBadgeMeta(targetStage);
  askConfirm(
    'Cập nhật trạng thái hàng loạt',
    'Chuyển trạng thái của ' + ids.length + ' hồ sơ đã tích chọn sang "' + stageMeta.text + '"?',
    function() {
      runBulkStageUpdate(targetStage);
    },
    false
  );
}

function toggleSelectRow(rowIndex, checked) {
  if (checked) STATE.selectedRows[rowIndex] = true;
  else delete STATE.selectedRows[rowIndex];
  syncBulkActionBar();
}

function toggleSelectAllCurrentPage(checked) {
  var filtered = getFilteredStudentsForMainTable();
  var startIdx = (STATE.currentPage - 1) * STATE.pageSize;
  var pageItems = filtered.slice(startIdx, startIdx + STATE.pageSize);
  pageItems.forEach(function(s) {
    if (checked) STATE.selectedRows[s.rowIndex] = true;
    else delete STATE.selectedRows[s.rowIndex];
  });
  renderStudentTable();
}

function clearBulkSelection() {
  STATE.selectedRows = {};
  var chkAll = document.getElementById('chkSelectAllPage');
  if (chkAll) chkAll.checked = false;
  renderStudentTable();
}

function getSelectedRowIndexNumbers() {
  return Object.keys(STATE.selectedRows)
    .filter(function(k) { return STATE.selectedRows[k]; })
    .map(function(k) { return Number(k); });
}

function runBulkStageUpdate(newStatus) {
  var ids = getSelectedRowIndexNumbers();
  if (ids.length === 0) return;
  showLoader(true, 'Đang cập nhật trạng thái ' + ids.length + ' hồ sơ...');
  callServer('batchUpdateCardProgress', [STATE.token, ids, newStatus], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
    STATE.selectedRows = {};
    loadStaffDashboard('LIST');
  });
}

function runBulkFeeCollect() {
  var ids = getSelectedRowIndexNumbers();
  if (ids.length === 0) {
    showToast('Vui lòng tích chọn ít nhất 1 sinh viên trong danh sách để đánh dấu Đã thanh toán.', 'error');
    return;
  }
  askConfirm(
    'Xác nhận Đã thanh toán hàng loạt',
    'Đánh dấu ĐÃ THU 30.000đ cho ' + ids.length + ' sinh viên đang tích chọn (Tổng lệ phí: ' + formatVND(ids.length * 30000) + ')?',
    function() {
      showLoader(true, 'Đang ghi nhận thanh toán hàng loạt...');
      callServer('batchToggleCardFeeStatus', [STATE.token, ids, true], function(res) {
        showLoader(false);
        showToast(res.message, 'success');
        STATE.selectedRows = {};
        loadStaffDashboard(STATE.activeStaffTab);
      });
    },
    false
  );
}

function runBulkFeeUncollect() {
  var ids = getSelectedRowIndexNumbers();
  if (ids.length === 0) return;
  askConfirm(
    'Hoàn tác trạng thái thanh toán hàng loạt',
    'Xóa đánh dấu thu lệ phí 30.000đ của ' + ids.length + ' hồ sơ đang chọn?',
    function() {
      showLoader(true, 'Đang hoàn tác trạng thái thu phí...');
      callServer('batchToggleCardFeeStatus', [STATE.token, ids, false], function(res) {
        showLoader(false);
        showToast(res.message, 'info');
        STATE.selectedRows = {};
        loadStaffDashboard(STATE.activeStaffTab);
      });
    },
    true
  );
}

function openBulkMailModalFromList() {
  var ids = getSelectedRowIndexNumbers();
  if (ids.length === 0) {
    showToast('Vui lòng tích chọn ít nhất 1 sinh viên trong bảng để gửi mail hàng loạt.', 'error');
    return;
  }
  var cfg = STATE.mailSettings || DEFAULT_CLIENT_MAIL_SETTINGS;
  document.getElementById('bulkMailChkE1').checked = cfg.useEmail1 !== false;
  document.getElementById('bulkMailChkE2').checked = cfg.useEmail2 !== false;
  document.getElementById('bulkMailChkE3').checked = cfg.useEmail3 !== false;
  document.getElementById('bulkMailForceResend').checked = false;
  document.getElementById('bulkMailAutoReady').checked = true;
  document.getElementById('bulkMailSubjectSummary').textContent = cfg.subjectTemplate;
  recalcBulkMailModalStats();
  openModal('modalBulkMail');
}

function recalcBulkMailModalStats() {
  var ids = getSelectedRowIndexNumbers();
  var opts = {
    useEmail1: document.getElementById('bulkMailChkE1').checked,
    useEmail2: document.getElementById('bulkMailChkE2').checked,
    useEmail3: document.getElementById('bulkMailChkE3').checked
  };
  var forceResend = document.getElementById('bulkMailForceResend').checked;
  var addrTotal = 0;
  var eligibleStudents = 0;
  if (STATE.dashboard) {
    STATE.dashboard.students.forEach(function(s) {
      if (ids.indexOf(s.rowIndex) === -1) return;
      var alreadySent = Boolean(s.mailLog && s.mailLog.toUpperCase().indexOf('ĐÃ GỬI') === 0);
      if (!forceResend && alreadySent) return;
      var ems = getValidEmailsOfStudent(s, opts);
      if (ems.length > 0) {
        eligibleStudents++;
        addrTotal += ems.length;
      }
    });
  }
  document.getElementById('bulkMailSelectedCardsLbl').textContent =
    ids.length + ' hồ sơ (Hợp lệ gửi: ' + eligibleStudents + ')';
  document.getElementById('bulkMailTotalAddressesLbl').textContent = addrTotal + ' địa chỉ email';
}

function confirmExecuteBulkMailModal() {
  var ids = getSelectedRowIndexNumbers();
  if (ids.length === 0) return;
  var opts = {
    useEmail1: document.getElementById('bulkMailChkE1').checked,
    useEmail2: document.getElementById('bulkMailChkE2').checked,
    useEmail3: document.getElementById('bulkMailChkE3').checked,
    autoMarkReady: document.getElementById('bulkMailAutoReady').checked
  };
  if (!opts.useEmail1 && !opts.useEmail2 && !opts.useEmail3) {
    showToast('Vui lòng tích chọn ít nhất 1 cột Email (Email 1, 2 hoặc 3).', 'error');
    return;
  }
  var forceResend = document.getElementById('bulkMailForceResend').checked;
  closeModal('modalBulkMail');
  showLoader(true, 'Đang gửi email hàng loạt tới các kênh đã chọn...');
  callServer('sendSelectedEmails', [STATE.token, ids, forceResend, opts], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
    STATE.selectedRows = {};
    loadStaffDashboard('LIST');
  });
}

function runBulkSendEmails() {
  openBulkMailModalFromList();
}

// =========================================================================
// RENDER BẢNG DANH SÁCH SINH VIÊN CHÍNH
// =========================================================================
function renderStudentTable() {
  if (!STATE.dashboard) return;
  var filtered = getFilteredStudentsForMainTable();
  var total = filtered.length;
  var totalPages = Math.max(1, Math.ceil(total / STATE.pageSize));
  if (STATE.currentPage > totalPages) STATE.currentPage = totalPages;

  var startIdx = (STATE.currentPage - 1) * STATE.pageSize;
  var pageItems = filtered.slice(startIdx, startIdx + STATE.pageSize);
  var isAdmin = STATE.user && STATE.user.role === 'ADMIN';
  var tbody = document.getElementById('studentTableBody');
  tbody.innerHTML = '';

  var allOnPageChecked = pageItems.length > 0 && pageItems.every(function(s) { return Boolean(STATE.selectedRows[s.rowIndex]); });
  document.getElementById('chkSelectAllPage').checked = allOnPageChecked;
  syncBulkActionBar();

  if (pageItems.length === 0) {
    tbody.appendChild(el('tr', null, [
      el('td', { colspan: '10', className: 'py-10 text-center text-slate-400 text-sm', text: 'Không tìm thấy hồ sơ sinh viên phù hợp điều kiện lọc.' })
    ]));
  }

  pageItems.forEach(function(s) {
    var stageSelect = el('select', {
      className: 'px-2.5 py-1.5 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-600 ' +
        (s.progressStage === 'OLD_CARD' ? 'border-orange-300 bg-orange-50 text-orange-900' : 'border-slate-300 bg-white text-slate-800'),
      onChange: function(e) { changeProgress(s.rowIndex, e.target.value); }
    }, [
      el('option', { value: 'PENDING_APPROVAL', selected: s.progressStage === 'PENDING_APPROVAL', text: '⏳ Chờ duyệt' }),
      el('option', { value: 'WAITING_PRINT', selected: s.progressStage === 'WAITING_PRINT', text: '⚙️ Đang làm thẻ' }),
      el('option', { value: 'PRINTED', selected: s.progressStage === 'PRINTED', text: '✅ Đã có thẻ • Chờ nhận' }),
      el('option', { value: 'DELIVERED', selected: s.progressStage === 'DELIVERED', text: '🪪 Đã trả thẻ' }),
      el('option', { value: 'OLD_CARD', selected: s.progressStage === 'OLD_CARD', text: '📦 Thẻ đang tồn' })
    ]);

    var feeBtn = s.isPaid
      ? el('button', {
          type: 'button',
          title: s.feeLog || 'Bấm để hoàn tác thu phí',
          className: 'whitespace-nowrap px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold hover:bg-emerald-100 transition',
          text: '✅ Đã thu 30k',
          onClick: function() { toggleFee(s.rowIndex, false); }
        })
      : el('button', {
          type: 'button',
          className: 'whitespace-nowrap px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-2xs transition',
          text: '💵 Thu 30.000đ',
          onClick: function() { toggleFee(s.rowIndex, true); }
        });

    var mailSent = s.mailLog && s.mailLog.toUpperCase().indexOf('ĐÃ GỬI') === 0;
    var mailErr = s.mailLog && s.mailLog.toUpperCase().indexOf('LỖI') === 0;
    var isHoldRow = Boolean(s.isHoldMatch || s.progressStage === 'OLD_CARD');

    var tr = el('tr', {
      className: (STATE.selectedRows[s.rowIndex] ? 'bg-blue-50/70 ' : (isHoldRow ? 'bg-orange-50/35 ' : '')) + 'hover:bg-slate-50/90 transition'
    }, [
      el('td', { className: 'py-2.5 px-3 text-center' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(STATE.selectedRows[s.rowIndex]),
          className: 'rounded border-slate-300 text-blue-700 focus:ring-blue-600',
          onChange: function(e) { toggleSelectRow(s.rowIndex, e.target.checked); }
        })
      ]),
      el('td', { className: 'py-2.5 px-2.5 font-extrabold text-slate-700', text: '#' + s.stt }),
      el('td', { className: 'py-2.5 px-2.5' }, [
        el('div', {
          className: 'relative inline-block cursor-pointer',
          title: 'Bấm để xem hoặc đổi ảnh 3×4',
          onClick: function() { openPhotoModalByRow(s.rowIndex); }
        }, [
          makeSafeAvatarImg(s, 'object-cover rounded-lg border border-slate-300 bg-slate-100', 'height:50px;width:38px;'),
          !s.linkAnh ? el('span', { title: 'Chưa đính kèm link ảnh Drive', className: 'absolute -top-1 -right-1 w-3 h-3 rounded-full bg-amber-500 border-2 border-white' }) : null
        ])
      ]),
      el('td', { className: 'py-2.5 px-3' }, [
        el('div', { className: 'flex flex-wrap items-center gap-1.5' }, [
          el('button', {
            type: 'button',
            className: 'font-bold text-slate-900 hover:text-blue-700 text-left transition',
            text: s.hoTen || '(Chưa có tên)',
            onClick: function() { openEditStudentModal(s.rowIndex); }
          }),
          isHoldRow ? el('span', {
            title: s.holdCardNote || 'MSSV nằm trong Danh sách Thẻ tồn',
            className: 'px-2 py-0.5 rounded-full bg-orange-100 text-orange-900 border border-orange-300 text-[10px] font-extrabold',
            text: '📦 Thẻ đang tồn'
          }) : null
        ]),
        el('div', { className: 'text-xs text-slate-500', text: s.mssv + (s.ngaySinh ? ' • ' + s.ngaySinh : '') })
      ]),
      el('td', { className: 'py-2.5 px-3' }, [
        el('span', { className: 'inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-extrabold text-xs', text: s.phong }),
        s.theXe ? el('span', { className: 'ml-1 inline-block px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 text-[11px] font-semibold', text: '🚲 ' + s.theXe }) : null,
        el('div', { className: 'text-[11px] text-slate-500 mt-0.5 truncate max-w-[165px]', text: s.nganh || '--' })
      ]),
      el('td', { className: 'py-2.5 px-3' }, [
        el('span', {
          className: isHoldRow
            ? 'px-2.5 py-1 rounded-full bg-orange-50 text-orange-900 font-extrabold text-xs border border-orange-300'
            : 'px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 font-extrabold text-xs border border-blue-200/80',
          text: s.maThe
        })
      ]),
      el('td', { className: 'py-2.5 px-3' }, [stageSelect]),
      el('td', { className: 'py-2.5 px-3' }, [feeBtn]),
      el('td', { className: 'py-2.5 px-3' }, [
        el('div', null, [
          el('span', {
            title: s.mailLog || '',
            className: mailSent
              ? 'inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[11px] font-bold'
              : (mailErr ? 'inline-flex items-center px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 text-[11px] font-bold' : 'text-[11px] text-slate-400 font-medium'),
            text: mailSent ? '✓ Đã gửi mail' : (s.mailLog || 'Chưa gửi')
          })
        ]),
        el('div', {
          className: 'text-[10px] text-slate-400 mt-0.5',
          title: getValidEmailsOfStudent(s, { useEmail1: true, useEmail2: true, useEmail3: true }).join(', '),
          text: getValidEmailsOfStudent(s, { useEmail1: true, useEmail2: true, useEmail3: true }).length + ' địa chỉ email'
        })
      ]),
      el('td', { className: 'py-2.5 px-3 text-right whitespace-nowrap space-x-1' }, [
        el('button', {
          type: 'button',
          title: 'Chi tiết & Sửa hồ sơ',
          className: 'px-2 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs',
          text: '✏️',
          onClick: function() { openEditStudentModal(s.rowIndex); }
        }),
        el('button', {
          type: 'button',
          title: 'Cập nhật ảnh thẻ 3×4',
          className: 'px-2 py-1.5 rounded-lg border border-slate-200 hover:bg-blue-50 text-xs',
          text: '🖼️',
          onClick: function() { openPhotoModalByRow(s.rowIndex); }
        }),
        el('button', {
          type: 'button',
          title: 'Gửi email thông báo nhận thẻ',
          className: 'px-2 py-1.5 rounded-lg border border-slate-200 hover:bg-amber-50 text-xs',
          text: '📧',
          onClick: function() { confirmSendSingleMail(s.rowIndex, s.hoTen); }
        }),
        isAdmin ? el('button', {
          type: 'button',
          title: 'Xóa hồ sơ',
          className: 'px-2 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs',
          text: '🗑️',
          onClick: function() { confirmDeleteRow(s.rowIndex, s.hoTen); }
        }) : null
      ])
    ]);

    tbody.appendChild(tr);
  });

  renderPaginationControls(total, totalPages, startIdx);
}

// =========================================================================
// PHÂN HỆ MỚI: QUẢN LÝ DANH SÁCH MSSV TỒN THẺ (DS_THE_TON)
// =========================================================================
function renderHoldCardsSection() {
  if (!STATE.dashboard) return;
  var holdList = STATE.dashboard.holdCards || [];
  var kw = (document.getElementById('holdSearchKeyword') ? document.getElementById('holdSearchKeyword').value : '').trim().toLowerCase();
  var stFilter = document.getElementById('holdStatusFilter') ? document.getElementById('holdStatusFilter').value : 'ALL';

  var activeCnt = 0, claimedCnt = 0;
  holdList.forEach(function(h) {
    if (h.isClaimed) claimedCnt++; else activeCnt++;
  });
  var matchedReqCnt = STATE.dashboard.students.filter(function(s) {
    return s.progressStage === 'OLD_CARD' || s.isHoldMatch;
  }).length;

  document.getElementById('holdStatActive').textContent = activeCnt;
  document.getElementById('holdStatMatchedRequests').textContent = matchedReqCnt;
  document.getElementById('holdStatClaimed').textContent = claimedCnt;

  var filtered = holdList.filter(function(h) {
    if (stFilter === 'ACTIVE' && h.isClaimed) return false;
    if (stFilter === 'CLAIMED' && !h.isClaimed) return false;
    if (kw) {
      var hay = (h.mssv + ' ' + h.hoTen + ' ' + h.phong + ' ' + h.maTheTon + ' ' + h.note).toLowerCase();
      if (hay.indexOf(kw) === -1) return false;
    }
    return true;
  });

  var tbody = document.getElementById('holdTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (filtered.length === 0) {
    tbody.appendChild(el('tr', null, [
      el('td', { colspan: '5', className: 'py-10 text-center text-slate-400 text-xs', text: 'Chưa có MSSV nào trong bộ lọc danh sách thẻ tồn.' })
    ]));
    return;
  }

  filtered.forEach(function(h) {
    tbody.appendChild(el('tr', { className: 'hover:bg-slate-50 transition' }, [
      el('td', { className: 'py-2.5 px-3' }, [
        el('div', { className: 'font-extrabold text-slate-900', text: h.mssv }),
        el('div', { className: 'text-[10px] text-slate-400', text: h.dateAdded ? ('Ngày nạp: ' + h.dateAdded) : '' })
      ]),
      el('td', { className: 'py-2.5 px-3' }, [
        el('div', { className: 'font-bold text-slate-800', text: h.hoTen || '(Chưa ghi tên)' }),
        h.phong ? el('span', { className: 'inline-block mt-0.5 px-2 py-0.2 rounded bg-slate-100 text-blue-800 font-extrabold text-[11px]', text: 'Phòng ' + h.phong }) : null
      ]),
      el('td', { className: 'py-2.5 px-3' }, [
        el('span', { className: 'px-2 py-0.5 rounded-md bg-orange-50 text-orange-900 border border-orange-200 font-extrabold text-xs', text: h.maTheTon || 'Thẻ tồn' }),
        el('div', { className: 'text-[11px] text-slate-500 mt-0.5', text: h.note || '' })
      ]),
      el('td', { className: 'py-2.5 px-3' }, [
        el('span', {
          className: h.isClaimed
            ? 'px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-bold'
            : 'px-2.5 py-1 rounded-full bg-orange-100 text-orange-900 border border-orange-300 text-[11px] font-extrabold',
          text: h.isClaimed ? '✅ Đã trả thẻ' : '📦 Đang tồn'
        })
      ]),
      el('td', { className: 'py-2.5 px-3 text-right whitespace-nowrap space-x-1' }, [
        !h.isClaimed ? el('button', {
          type: 'button',
          title: 'Mở thử form làm thẻ mới với MSSV này để xem cảnh báo Thẻ đang tồn',
          className: 'px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-bold transition',
          text: '🧪 Thử test đăng ký',
          onClick: function() { testHoldMssvInModal(h); }
        }) : null,
        el('button', {
          type: 'button',
          className: h.isClaimed
            ? 'px-2.5 py-1 rounded-lg border border-slate-300 text-slate-600 text-[11px] font-semibold'
            : 'px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-bold transition',
          text: h.isClaimed ? 'Hoàn tác' : '✓ Đã trả thẻ',
          onClick: function() { toggleHoldCardClaimed(h.rowIndex, !h.isClaimed); }
        }),
        el('button', {
          type: 'button',
          title: 'Xóa khỏi danh sách thẻ tồn',
          className: 'px-2 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs',
          text: '🗑️',
          onClick: function() { confirmDeleteHoldCard(h.rowIndex, h.mssv); }
        })
      ])
    ]));
  });
}

function submitBulkHoldCards() {
  var raw = document.getElementById('holdBulkTextarea').value;
  var defNote = document.getElementById('holdBulkDefaultNote').value;
  if (!String(raw || '').trim()) {
    showToast('Vui lòng dán danh sách MSSV tồn thẻ vào ô nhập liệu.', 'error');
    return;
  }
  showLoader(true, 'Đang nạp danh sách MSSV tồn thẻ...');
  callServer('addHoldCardsBulk', [STATE.token, { rawLines: raw, defaultNote: defNote }], function(res) {
    showLoader(false);
    document.getElementById('holdBulkTextarea').value = '';
    showToast(res.message, 'success');
    loadStaffDashboard('HOLD');
  });
}

function submitSingleHoldCard() {
  var mssv = document.getElementById('holdSingleMssv').value.trim();
  if (!mssv) {
    showToast('Vui lòng nhập Mã số sinh viên (MSSV) tồn thẻ.', 'error');
    return;
  }
  var payload = {
    mssv: mssv,
    hoTen: document.getElementById('holdSingleName').value.trim(),
    phong: document.getElementById('holdSingleRoom').value.trim(),
    maTheTon: document.getElementById('holdSingleCode').value.trim(),
    note: document.getElementById('holdSingleNote').value.trim() || 'Thẻ tồn tại Văn phòng Khu A'
  };
  showLoader(true, 'Đang lưu MSSV vào kho thẻ tồn...');
  callServer('addHoldCardsBulk', [STATE.token, payload], function(res) {
    showLoader(false);
    ['holdSingleMssv', 'holdSingleName', 'holdSingleRoom', 'holdSingleCode', 'holdSingleNote'].forEach(function(id) {
      document.getElementById(id).value = '';
    });
    showToast(res.message, 'success');
    loadStaffDashboard('HOLD');
  });
}

function toggleHoldCardClaimed(rowIndex, setClaimed) {
  showLoader(true, 'Đang cập nhật trạng thái thẻ tồn...');
  callServer('markHoldCardClaimed', [STATE.token, rowIndex, setClaimed], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
    loadStaffDashboard('HOLD');
  });
}

function confirmDeleteHoldCard(rowIndex, mssv) {
  askConfirm('Xóa MSSV khỏi kho thẻ tồn', 'Xác nhận xóa MSSV "' + mssv + '" khỏi danh sách cảnh báo tồn thẻ?', function() {
    showLoader(true, 'Đang xóa khỏi danh sách thẻ tồn...');
    callServer('deleteHoldCardItem', [STATE.token, rowIndex], function(res) {
      showLoader(false);
      showToast(res.message, 'success');
      loadStaffDashboard('HOLD');
    });
  }, true);
}

function testHoldMssvInModal(holdItem) {
  openModal('modalAddCard');
  document.getElementById('mMssv').value = holdItem.mssv || '';
  document.getElementById('mHoTen').value = holdItem.hoTen || '';
  document.getElementById('mPhong').value = holdItem.phong || '';
  onTypeNewRequestMssv('m');
}

// Xuất CSV danh sách đang lọc
function exportFilteredStudentsCSV() {
  var list = getFilteredStudentsForMainTable();
  if (list.length === 0) {
    showToast('Không có hồ sơ nào trong bộ lọc hiện tại để xuất CSV.', 'error');
    return;
  }
  var headers = ['STT', 'MSSV', 'Họ và tên', 'Ngày sinh', 'Phòng', 'Ngành', 'Mã thẻ', 'Thẻ xe', 'Trạng thái', 'Lệ phí 30.000đ', 'Thông báo Mail', 'Email 1', 'Email 2', 'Email 3'];
  var rows = [headers.join(',')];
  list.forEach(function(s) {
    var cols = [
      s.stt,
      s.mssv,
      s.hoTen,
      s.ngaySinh,
      s.phong,
      s.nganh,
      s.maThe,
      s.theXe,
      s.progressLabel,
      s.isPaid ? 'Đã thu 30.000đ' : 'Chưa thu',
      s.mailLog || 'Chưa gửi',
      s.email1,
      s.email2,
      s.email3
    ].map(function(val) {
      var str = String(val === undefined || val === null ? '' : val).replace(/"/g, '""');
      return '"' + str + '"';
    });
    rows.push(cols.join(','));
  });

  var csvContent = '\uFEFF' + rows.join('\n');
  var blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = 'DS_The_Noi_Tru_KTX_2026.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('Đã xuất ' + list.length + ' hồ sơ ra tệp CSV!', 'success');
}

// =========================================================================
// TAB 2: THU PHÍ TẠI QUẦY, TÍCH ĐÃ THANH TOÁN HÀNG LOẠT & SỔ CHI VẬN HÀNH
// =========================================================================
function getFilteredCashierList() {
  if (!STATE.dashboard) return [];
  var kw = document.getElementById('feeQuickSearch').value.trim().toLowerCase();
  var mode = document.getElementById('feeQuickFilter').value;

  return STATE.dashboard.students.filter(function(s) {
    if (mode === 'UNPAID' && s.isPaid) return false;
    if (mode === 'READY_UNPAID' && (s.isPaid || s.progressStage !== 'PRINTED')) return false;
    if (mode === 'PAID' && !s.isPaid) return false;
    if (kw) {
      var hay = (s.stt + ' ' + s.mssv + ' ' + s.hoTen + ' ' + s.phong + ' ' + s.maThe).toLowerCase();
      if (hay.indexOf(kw) === -1) return false;
    }
    return true;
  });
}

function toggleSelectAllCashier(checked) {
  var list = getFilteredCashierList();
  list.forEach(function(s) {
    if (checked) STATE.cashierSelectedRows[s.rowIndex] = true;
    else delete STATE.cashierSelectedRows[s.rowIndex];
  });
  renderQuickFeeCashierTable();
}

function runCashierBulkPay() {
  var ids = Object.keys(STATE.cashierSelectedRows)
    .filter(function(k) { return STATE.cashierSelectedRows[k]; })
    .map(function(k) { return Number(k); });
  if (ids.length === 0) {
    showToast('Vui lòng tích chọn ít nhất 1 sinh viên trong bảng thu phí bên dưới.', 'error');
    return;
  }
  askConfirm(
    'Xác nhận Đã thanh toán hàng loạt',
    'Ghi nhận ĐÃ THU 30.000đ cho ' + ids.length + ' sinh viên đã chọn tại bàn thu phí (Tổng: ' + formatVND(ids.length * 30000) + ')?',
    function() {
      showLoader(true, 'Đang cập nhật thanh toán hàng loạt...');
      callServer('batchToggleCardFeeStatus', [STATE.token, ids, true], function(res) {
        showLoader(false);
        STATE.cashierSelectedRows = {};
        showToast(res.message, 'success');
        loadStaffDashboard('FINANCE');
      });
    },
    false
  );
}

function renderQuickFeeCashierTable() {
  if (!STATE.dashboard) return;
  var list = getFilteredCashierList();
  var tbody = document.getElementById('quickFeeTableBody');
  tbody.innerHTML = '';

  var selectedCashierCount = Object.keys(STATE.cashierSelectedRows).filter(function(k) { return STATE.cashierSelectedRows[k]; }).length;
  var bulkBtn = document.getElementById('btnCashierBulkPay');
  if (bulkBtn) bulkBtn.textContent = '💵 Đã thanh toán hàng loạt (' + selectedCashierCount + ')';

  var chkAll = document.getElementById('chkCashierSelectAll');
  if (chkAll) {
    chkAll.checked = list.length > 0 && list.every(function(s) { return Boolean(STATE.cashierSelectedRows[s.rowIndex]); });
  }

  if (list.length === 0) {
    tbody.appendChild(el('tr', null, [
      el('td', { colspan: '8', className: 'py-8 text-center text-slate-400 text-xs', text: 'Không có hồ sơ nào trong danh sách thu phí này.' })
    ]));
    return;
  }

  list.forEach(function(s) {
    var meta = getStageBadgeMeta(s.progressStage);
    tbody.appendChild(el('tr', { className: (STATE.cashierSelectedRows[s.rowIndex] ? 'bg-emerald-50/50 ' : '') + 'hover:bg-slate-50 transition' }, [
      el('td', { className: 'py-2.5 px-3 text-center' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(STATE.cashierSelectedRows[s.rowIndex]),
          className: 'rounded border-slate-300 text-emerald-600',
          onChange: function(ev) {
            if (ev.target.checked) STATE.cashierSelectedRows[s.rowIndex] = true;
            else delete STATE.cashierSelectedRows[s.rowIndex];
            renderQuickFeeCashierTable();
          }
        })
      ]),
      el('td', { className: 'py-2.5 px-3 font-bold text-slate-700', text: '#' + s.stt }),
      el('td', { className: 'py-2.5 px-3' }, [
        el('div', { className: 'font-bold text-slate-900', text: s.hoTen }),
        el('div', { className: 'text-xs text-slate-500', text: s.mssv })
      ]),
      el('td', { className: 'py-2.5 px-3 font-extrabold text-blue-800', text: s.phong }),
      el('td', { className: 'py-2.5 px-3 font-bold text-slate-800', text: s.maThe }),
      el('td', { className: 'py-2.5 px-3' }, [
        el('span', { className: 'px-2.5 py-1 rounded-full border text-[11px] font-bold ' + meta.cls, text: meta.text })
      ]),
      el('td', { className: 'py-2.5 px-3 text-xs text-slate-600', text: s.feeLog || 'Chưa thu (30.000đ)' }),
      el('td', { className: 'py-2.5 px-3 text-right whitespace-nowrap space-x-1.5' }, [
        !s.isPaid ? el('button', {
          type: 'button',
          className: 'px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition',
          text: '💵 Thu 30.000đ',
          onClick: function() { toggleFee(s.rowIndex, true); }
        }) : el('button', {
          type: 'button',
          className: 'px-3 py-1.5 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-600 text-xs font-semibold transition',
          text: 'Hoàn tác',
          onClick: function() { toggleFee(s.rowIndex, false); }
        }),
        (!s.isPaid && s.progressStage !== 'DELIVERED') ? el('button', {
          type: 'button',
          className: 'px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold transition',
          text: '🪪 Thu 30k & Trả thẻ',
          onClick: function() { collectFeeAndDeliver(s.rowIndex); }
        }) : null
      ])
    ]));
  });
}

function collectFeeAndDeliver(rowIndex) {
  showLoader(true, 'Đang ghi nhận thu 30.000đ và bàn giao thẻ...');
  callServer('toggleCardFeeStatus', [STATE.token, rowIndex, true], function() {
    callServer('updateCardProgress', [STATE.token, rowIndex, 'DELIVERED'], function() {
      showLoader(false);
      showToast('Đã ghi nhận thu 30.000đ và chuyển trạng thái Đã trả thẻ!', 'success');
      loadStaffDashboard(STATE.activeStaffTab);
    });
  });
}

function renderFinanceCharts() {
  if (!STATE.dashboard || typeof Chart === 'undefined') return;
  var st = STATE.dashboard.stats;

  var ctx1 = document.getElementById('feeDoughnutChart');
  if (ctx1) {
    if (STATE.feeChart) STATE.feeChart.destroy();
    STATE.feeChart = new Chart(ctx1, {
      type: 'doughnut',
      data: {
        labels: ['Đã thu 30.000đ (' + st.paidCount + ')', 'Chưa thu (' + st.unpaidCount + ')'],
        datasets: [{
          data: [st.paidCount, st.unpaidCount],
          backgroundColor: ['#059669', '#f59e0b'],
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { position: 'bottom', labels: { font: { size: 12, weight: '600' } } }
        }
      }
    });
  }

  var ctx2 = document.getElementById('financeBarChart');
  if (ctx2) {
    if (STATE.financeChart) STATE.financeChart.destroy();
    STATE.financeChart = new Chart(ctx2, {
      type: 'bar',
      data: {
        labels: ['Đã thu thực tế', 'Chờ thu dự kiến', 'Chi phí vận hành', 'Tồn quỹ ròng'],
        datasets: [{
          label: 'Số tiền (VNĐ)',
          data: [st.totalRevenue, st.expectedUnpaidRevenue, st.totalExpense, st.netBalance],
          backgroundColor: ['#10b981', '#fbbf24', '#f43f5e', '#2563eb'],
          borderRadius: 8,
          maxBarThickness: 48
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false }
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              callback: function(v) { return Number(v).toLocaleString('vi-VN') + 'đ'; }
            }
          }
        }
      }
    });
  }
}

// =========================================================================
// TAB 3: TRUNG TÂM GỬI THÔNG BÁO NHẬN THẺ NỘI TRÚ (EMAIL 1, 2, 3)
// =========================================================================
function getNotifyCenterChannelOpts() {
  var c1 = document.getElementById('ntfChkEmail1');
  var c2 = document.getElementById('ntfChkEmail2');
  var c3 = document.getElementById('ntfChkEmail3');
  return {
    useEmail1: c1 ? c1.checked : true,
    useEmail2: c2 ? c2.checked : true,
    useEmail3: c3 ? c3.checked : true
  };
}

function syncNotifyChannelCheckboxesFromSettings() {
  var cfg = STATE.mailSettings || DEFAULT_CLIENT_MAIL_SETTINGS;
  var c1 = document.getElementById('ntfChkEmail1');
  var c2 = document.getElementById('ntfChkEmail2');
  var c3 = document.getElementById('ntfChkEmail3');
  if (c1) c1.checked = cfg.useEmail1 !== false;
  if (c2) c2.checked = cfg.useEmail2 !== false;
  if (c3) c3.checked = cfg.useEmail3 !== false;
}

function getFilteredNotifyStudents() {
  if (!STATE.dashboard) return [];
  var mode = document.getElementById('notifyQueueMode').value;
  var kw = document.getElementById('notifyKeyword').value.trim().toLowerCase();
  var chOpts = getNotifyCenterChannelOpts();

  return STATE.dashboard.students.filter(function(s) {
    var emails = getValidEmailsOfStudent(s, chOpts);
    var isMailed = Boolean(s.mailLog && s.mailLog.toUpperCase().indexOf('ĐÃ GỬI') === 0);

    if (mode === 'READY_UNMAILED' && !(s.progressStage === 'PRINTED' && !isMailed && emails.length > 0)) return false;
    if (mode === 'READY_ALL' && s.progressStage !== 'PRINTED') return false;
    if (mode === 'HOLD_CARDS' && s.progressStage !== 'OLD_CARD') return false;
    if (mode === 'ALL_UNMAILED' && (isMailed || s.progressStage === 'DELIVERED')) return false;
    if (mode === 'MISSING_EMAIL' && emails.length > 0) return false;

    if (kw) {
      var hay = (s.stt + ' ' + s.hoTen + ' ' + s.mssv + ' ' + s.phong + ' ' + s.maThe).toLowerCase();
      if (hay.indexOf(kw) === -1) return false;
    }
    return true;
  });
}

function onChangeNotifyQueueMode() {
  var mode = document.getElementById('notifyQueueMode').value;
  document.getElementById('chkForceResendCenter').checked = (mode === 'READY_ALL');
  STATE.notifySelectedRows = {};
  var chOpts = getNotifyCenterChannelOpts();
  var list = getFilteredNotifyStudents();
  if (mode === 'READY_UNMAILED' || mode === 'HOLD_CARDS') {
    list.forEach(function(s) {
      if (getValidEmailsOfStudent(s, chOpts).length > 0) STATE.notifySelectedRows[s.rowIndex] = true;
    });
  }
  renderNotificationCenter();
}

function toggleSelectAllNotifyQueue(checked) {
  var chOpts = getNotifyCenterChannelOpts();
  var list = getFilteredNotifyStudents();
  list.forEach(function(s) {
    if (checked && getValidEmailsOfStudent(s, chOpts).length > 0) {
      STATE.notifySelectedRows[s.rowIndex] = true;
    } else {
      delete STATE.notifySelectedRows[s.rowIndex];
    }
  });
  renderNotificationCenter();
}

function buildEmailChannelBadges(s, chOpts) {
  var items = [
    { tag: 'E1', val: s.email1, on: chOpts.useEmail1 },
    { tag: 'E2', val: s.email2, on: chOpts.useEmail2 },
    { tag: 'E3', val: s.email3, on: chOpts.useEmail3 }
  ];
  var nodes = [];
  items.forEach(function(it) {
    var clean = String(it.val || '').trim();
    if (!clean) return;
    nodes.push(el('div', {
      className: it.on
        ? 'text-[11px] text-slate-700 truncate max-w-[205px]'
        : 'text-[11px] text-slate-400 line-through truncate max-w-[205px]',
      title: it.tag + ': ' + clean
    }, [
      el('span', {
        className: it.on
          ? 'inline-block px-1 py-0.2 mr-1 rounded bg-blue-100 text-blue-900 font-extrabold text-[10px]'
          : 'inline-block px-1 py-0.2 mr-1 rounded bg-slate-100 text-slate-500 font-bold text-[10px]',
        text: it.tag
      }),
      clean
    ]));
  });
  if (nodes.length === 0) {
    nodes.push(el('span', { className: 'text-xs font-bold text-rose-600', text: '⚠ Chưa có Email 1, 2, 3' }));
  }
  return nodes;
}

function renderNotificationCenter() {
  if (!STATE.dashboard) return;
  var all = STATE.dashboard.students;
  var chOpts = getNotifyCenterChannelOpts();
  var readyUnmailed = 0, sentTotal = 0, notifiedWaiting = 0;

  all.forEach(function(s) {
    var isMailed = Boolean(s.mailLog && s.mailLog.toUpperCase().indexOf('ĐÃ GỬI') === 0);
    if (isMailed) sentTotal++;
    if (s.progressStage === 'PRINTED' && !isMailed) readyUnmailed++;
    if (s.progressStage === 'PRINTED' && isMailed) notifiedWaiting++;
  });

  document.getElementById('ntfReadyUnmailed').textContent = readyUnmailed;
  document.getElementById('ntfTotalSent').textContent = sentTotal;
  document.getElementById('ntfNotifiedWaiting').textContent = notifiedWaiting;
  document.getElementById('ntfQuotaRemain').textContent = STATE.dashboard.quota !== undefined ? STATE.dashboard.quota : '--';

  var queue = getFilteredNotifyStudents();
  if (Object.keys(STATE.notifySelectedRows).length === 0 && document.getElementById('notifyQueueMode').value === 'READY_UNMAILED') {
    queue.forEach(function(s) {
      if (getValidEmailsOfStudent(s, chOpts).length > 0) STATE.notifySelectedRows[s.rowIndex] = true;
    });
  }

  var selectedValidIds = queue
    .filter(function(s) { return STATE.notifySelectedRows[s.rowIndex] && getValidEmailsOfStudent(s, chOpts).length > 0; })
    .map(function(s) { return s.rowIndex; });

  document.getElementById('btnSendCenterLabel').textContent = 'Gửi thông báo (' + selectedValidIds.length + ')';
  var totalValidInQueue = queue.filter(function(s) { return getValidEmailsOfStudent(s, chOpts).length > 0; }).length;
  document.getElementById('chkNotifySelectAll').checked = totalValidInQueue > 0 && selectedValidIds.length === totalValidInQueue;

  var tbody = document.getElementById('notifyQueueBody');
  tbody.innerHTML = '';

  if (queue.length === 0) {
    tbody.appendChild(el('tr', null, [
      el('td', { colspan: '5', className: 'py-10 text-center text-slate-400 text-xs', text: 'Không có hồ sơ nào trong nhóm thông báo này.' })
    ]));
  } else {
    queue.forEach(function(s) {
      var emails = getValidEmailsOfStudent(s, chOpts);
      var isSelectedPreview = (STATE.previewEmailRowIndex === s.rowIndex);
      var emailBadgeNodes = buildEmailChannelBadges(s, chOpts);
      if (s.mailLog) {
        emailBadgeNodes.push(el('div', { className: 'text-[10px] text-emerald-700 font-semibold mt-0.5', text: s.mailLog }));
      }

      tbody.appendChild(el('tr', {
        className: (isSelectedPreview ? 'bg-blue-50/80 ' : '') + 'hover:bg-slate-50 cursor-pointer transition',
        onClick: function() {
          STATE.previewEmailRowIndex = s.rowIndex;
          renderNotificationCenter();
        }
      }, [
        el('td', { className: 'py-2.5 px-3 text-center', onClick: function(ev) { ev.stopPropagation(); } }, [
          el('input', {
            type: 'checkbox',
            checked: Boolean(STATE.notifySelectedRows[s.rowIndex]),
            className: 'rounded border-slate-300 text-blue-700',
            onChange: function(ev) {
              if (ev.target.checked) STATE.notifySelectedRows[s.rowIndex] = true;
              else delete STATE.notifySelectedRows[s.rowIndex];
              renderNotificationCenter();
            }
          })
        ]),
        el('td', { className: 'py-2.5 px-3' }, [
          el('div', { className: 'font-bold text-slate-900', text: s.hoTen }),
          el('div', { className: 'text-[11px] text-slate-500', text: s.mssv + ' • Phòng ' + s.phong + ' • ' + s.maThe })
        ]),
        el('td', { className: 'py-2.5 px-3 space-y-0.5' }, emailBadgeNodes),
        el('td', { className: 'py-2.5 px-3' }, [
          el('span', {
            className: s.isPaid
              ? 'px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold text-[11px]'
              : 'px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-bold text-[11px]',
            text: s.isPaid ? 'Đã nộp 30k' : 'Thu khi nhận'
          })
        ]),
        el('td', { className: 'py-2.5 px-3 text-right whitespace-nowrap', onClick: function(ev) { ev.stopPropagation(); } }, [
          emails.length > 0
            ? el('button', {
                type: 'button',
                className: 'px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 font-bold text-xs transition',
                text: 'Gửi ngay',
                onClick: function() { confirmSendSingleMail(s.rowIndex, s.hoTen, chOpts); }
              })
            : el('button', {
                type: 'button',
                className: 'px-2.5 py-1 rounded-lg border border-slate-300 text-slate-700 font-bold text-xs',
                text: '+ Email',
                onClick: function() { openEditStudentModal(s.rowIndex); }
              })
        ])
      ]));
    });
  }

  var previewTarget = all.find(function(s) { return s.rowIndex === STATE.previewEmailRowIndex; }) || queue[0] || all[0];
  renderEmailPreviewIntoBoxes(
    previewTarget,
    STATE.mailSettings || DEFAULT_CLIENT_MAIL_SETTINGS,
    chOpts,
    document.getElementById('emailPreviewMeta'),
    document.getElementById('emailPreviewCanvas')
  );
}

function makeMultilineTextNodes(rawText, boldFirstLine) {
  var lines = String(rawText || '').split(/\r?\n/);
  var out = [];
  lines.forEach(function(line, idx) {
    if (idx > 0) out.push(el('br'));
    if (boldFirstLine && idx > 0) out.push(el('strong', { className: 'text-slate-900', text: line }));
    else out.push(line);
  });
  return out;
}

function renderEmailPreviewIntoBoxes(s, settingsObj, chOpts, metaBox, canvasBox) {
  if (!metaBox || !canvasBox) return;
  metaBox.innerHTML = '';
  canvasBox.innerHTML = '';

  if (!s) {
    metaBox.textContent = 'Chưa có dữ liệu sinh viên để xem trước.';
    return;
  }

  var cfg = settingsObj || STATE.mailSettings || DEFAULT_CLIENT_MAIL_SETTINGS;
  var emails = getValidEmailsOfStudent(s, chOpts || cfg);
  var subj = substituteTemplateText(cfg.subjectTemplate, s, cfg);
  var bSub = substituteTemplateText(cfg.bannerSubtitle, s, cfg);
  var bTit = substituteTemplateText(cfg.bannerTitle, s, cfg);
  var greet = substituteTemplateText(cfg.greetingTemplate, s, cfg);
  var intro = substituteTemplateText(cfg.bodyIntroTemplate, s, cfg);
  var pLoc = substituteTemplateText(cfg.pickupLocation, s, cfg);
  var pHrs = substituteTemplateText(cfg.pickupHours, s, cfg);
  var pNote = substituteTemplateText(cfg.pickupNote, s, cfg);
  var closing = substituteTemplateText(cfg.closingTemplate, s, cfg);

  metaBox.appendChild(el('div', null, [
    el('span', { className: 'text-slate-500 font-semibold', text: 'Người gửi: ' }),
    el('span', { className: 'font-bold text-slate-800', text: (cfg.senderName || 'Ban Quản lý KTX') + (cfg.replyTo ? ' (Reply-To: ' + cfg.replyTo + ')' : '') })
  ]));
  metaBox.appendChild(el('div', null, [
    el('span', { className: 'text-slate-500 font-semibold', text: 'Gửi tới (' + emails.length + '): ' }),
    el('span', { className: 'font-bold text-slate-900', text: emails.length > 0 ? emails.join(', ') : 'Chưa có địa chỉ email ở kênh đã bật' })
  ]));
  metaBox.appendChild(el('div', null, [
    el('span', { className: 'text-slate-500 font-semibold', text: 'Tiêu đề: ' }),
    el('span', { className: 'font-bold text-blue-900', text: subj })
  ]));

  var detailTable = cfg.showStudentTable !== false ? el('div', { className: 'rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5' }, [
    el('div', { className: 'flex justify-between' }, [el('span', { className: 'text-slate-500', text: 'Họ và tên:' }), el('strong', { text: s.hoTen })]),
    el('div', { className: 'flex justify-between' }, [el('span', { className: 'text-slate-500', text: 'Mã sinh viên:' }), el('strong', { text: s.mssv })]),
    el('div', { className: 'flex justify-between' }, [el('span', { className: 'text-slate-500', text: 'Phòng nội trú:' }), el('strong', { className: 'text-blue-800', text: s.phong })]),
    el('div', { className: 'flex justify-between' }, [el('span', { className: 'text-slate-500', text: 'Mã thẻ nội trú:' }), el('strong', { className: 'text-amber-700', text: s.maThe })]),
    s.theXe ? el('div', { className: 'flex justify-between' }, [el('span', { className: 'text-slate-500', text: 'Thẻ xe đăng ký:' }), el('strong', { text: s.theXe })]) : null,
    el('div', { className: 'flex justify-between pt-1 border-t border-slate-200' }, [
      el('span', { className: 'text-slate-500', text: 'Lệ phí cấp thẻ:' }),
      el('strong', {
        className: s.isPaid ? 'text-emerald-700' : 'text-amber-700',
        text: s.isPaid ? 'Đã thanh toán 30.000đ' : '30.000đ (Nộp khi nhận thẻ)'
      })
    ])
  ]) : null;

  canvasBox.appendChild(el('div', null, [
    el('div', { className: 'hero-gradient text-white px-5 py-4' }, [
      el('div', { className: 'text-[10px] uppercase tracking-wider text-sky-200 font-semibold', text: bSub }),
      el('div', { className: 'text-sm font-extrabold mt-0.5', text: bTit })
    ]),
    el('div', { className: 'p-5 text-xs text-slate-700 space-y-3 leading-relaxed' }, [
      el('p', { className: 'm-0 font-bold text-slate-900' }, makeMultilineTextNodes(greet, false)),
      el('p', { className: 'm-0' }, makeMultilineTextNodes(intro, false)),
      detailTable,
      el('div', { className: 'rounded-xl bg-blue-50 border-l-4 border-blue-600 p-3 space-y-1 text-[11px] text-slate-700' }, [
        pLoc ? el('div', null, [el('strong', { text: '📍 Địa điểm: ' }), pLoc]) : null,
        pHrs ? el('div', null, [el('strong', { text: '🕒 Thời gian: ' }), pHrs]) : null,
        pNote ? el('div', null, [el('strong', { text: '🪪 Lưu ý: ' }), pNote]) : null
      ]),
      cfg.portalUrl ? el('div', { className: 'pt-1' }, [
        el('span', { className: 'inline-block px-3.5 py-2 rounded-lg bg-blue-700 text-white font-bold text-xs', text: 'Tra cứu Hồ sơ Thẻ Nội Trú' })
      ]) : null,
      el('p', { className: 'm-0 pt-2 border-t border-slate-200 text-[11px] text-slate-500' }, makeMultilineTextNodes(closing, true))
    ])
  ]));
}

function sendNotificationsFromCenter() {
  var chOpts = getNotifyCenterChannelOpts();
  if (!chOpts.useEmail1 && !chOpts.useEmail2 && !chOpts.useEmail3) {
    showToast('Vui lòng tích chọn ít nhất 1 kênh gửi đi (Email 1, Email 2 hoặc Email 3).', 'error');
    return;
  }
  var queue = getFilteredNotifyStudents();
  var ids = queue
    .filter(function(s) { return STATE.notifySelectedRows[s.rowIndex] && getValidEmailsOfStudent(s, chOpts).length > 0; })
    .map(function(s) { return s.rowIndex; });

  if (ids.length === 0) {
    showToast('Vui lòng tích chọn ít nhất 1 sinh viên có địa chỉ email hợp lệ ở kênh đã chọn.', 'error');
    return;
  }

  var totalAddresses = 0;
  queue.forEach(function(s) {
    if (ids.indexOf(s.rowIndex) !== -1) totalAddresses += getValidEmailsOfStudent(s, chOpts).length;
  });

  var forceResend = document.getElementById('chkForceResendCenter').checked;
  askConfirm(
    'Xác nhận phát hành Thông báo Nhận thẻ',
    'Gửi email thông báo nhận thẻ tới ' + ids.length + ' sinh viên (' + totalAddresses + ' địa chỉ trên các cột Email đã chọn)?',
    function() {
      showLoader(true, 'Đang gửi thông báo nhận thẻ...');
      callServer('sendSelectedEmails', [STATE.token, ids, forceResend, chOpts], function(res) {
        showLoader(false);
        showToast(res.message, 'success');
        STATE.notifySelectedRows = {};
        loadStaffDashboard('NOTIFY');
      });
    },
    false
  );
}

// =========================================================================
// TAB 5: CÀI ĐẶT NỘI DUNG EMAIL & QUẢN LÝ BẢNG TÍNH
// =========================================================================
function trackTemplateField(elNode) {
  STATE.lastFocusedTemplateEl = elNode;
}

function collectDraftMailSettingsFromUI() {
  return {
    useEmail1: document.getElementById('setUseEmail1').checked,
    useEmail2: document.getElementById('setUseEmail2').checked,
    useEmail3: document.getElementById('setUseEmail3').checked,
    senderName: document.getElementById('setSenderName').value,
    replyTo: document.getElementById('setReplyTo').value,
    portalUrl: document.getElementById('setPortalUrl') ? document.getElementById('setPortalUrl').value : '',
    subjectTemplate: document.getElementById('setSubjectTemplate').value,
    bannerSubtitle: document.getElementById('setBannerSubtitle').value,
    bannerTitle: document.getElementById('setBannerTitle').value,
    greetingTemplate: document.getElementById('setGreetingTemplate').value,
    ktxName: document.getElementById('setKtxName').value,
    bodyIntroTemplate: document.getElementById('setBodyIntroTemplate').value,
    showStudentTable: document.getElementById('setShowStudentTable').checked,
    pickupLocation: document.getElementById('setPickupLocation').value,
    pickupHours: document.getElementById('setPickupHours').value,
    pickupNote: document.getElementById('setPickupNote').value,
    closingTemplate: document.getElementById('setClosingTemplate').value
  };
}

function populateSettingsFormFromState() {
  var cfg = STATE.mailSettings || DEFAULT_CLIENT_MAIL_SETTINGS;
  document.getElementById('setUseEmail1').checked = cfg.useEmail1 !== false;
  document.getElementById('setUseEmail2').checked = cfg.useEmail2 !== false;
  document.getElementById('setUseEmail3').checked = cfg.useEmail3 !== false;
  document.getElementById('setSenderName').value = cfg.senderName || '';
  document.getElementById('setReplyTo').value = cfg.replyTo || '';
  if (document.getElementById('setPortalUrl')) document.getElementById('setPortalUrl').value = cfg.portalUrl || '';
  document.getElementById('setSubjectTemplate').value = cfg.subjectTemplate || '';
  document.getElementById('setBannerSubtitle').value = cfg.bannerSubtitle || '';
  document.getElementById('setBannerTitle').value = cfg.bannerTitle || '';
  document.getElementById('setGreetingTemplate').value = cfg.greetingTemplate || '';
  document.getElementById('setKtxName').value = cfg.ktxName || '';
  document.getElementById('setBodyIntroTemplate').value = cfg.bodyIntroTemplate || '';
  document.getElementById('setShowStudentTable').checked = cfg.showStudentTable !== false;
  document.getElementById('setPickupLocation').value = cfg.pickupLocation || '';
  document.getElementById('setPickupHours').value = cfg.pickupHours || '';
  document.getElementById('setPickupNote').value = cfg.pickupNote || '';
  document.getElementById('setClosingTemplate').value = cfg.closingTemplate || '';
}

function insertMergeTag(tag) {
  var target = STATE.lastFocusedTemplateEl || document.getElementById('setBodyIntroTemplate');
  if (!target) return;
  var start = target.selectionStart !== undefined ? target.selectionStart : target.value.length;
  var end = target.selectionEnd !== undefined ? target.selectionEnd : target.value.length;
  var val = target.value || '';
  target.value = val.slice(0, start) + tag + val.slice(end);
  target.focus();
  var nextPos = start + tag.length;
  if (target.setSelectionRange) target.setSelectionRange(nextPos, nextPos);
  updateSettingsLivePreview();
}

function updateSettingsLivePreview() {
  var draft = collectDraftMailSettingsFromUI();
  var sampleStu = (STATE.dashboard && STATE.dashboard.students && STATE.dashboard.students[1])
    || (STATE.dashboard && STATE.dashboard.students && STATE.dashboard.students[0])
    || DEMO_DB.students[1];
  renderEmailPreviewIntoBoxes(
    sampleStu,
    draft,
    draft,
    document.getElementById('settingsLivePreviewMeta'),
    document.getElementById('settingsLivePreviewCanvas')
  );
}

function saveMailSettingsFromUI() {
  var draft = collectDraftMailSettingsFromUI();
  if (!draft.useEmail1 && !draft.useEmail2 && !draft.useEmail3) {
    showToast('Phải bật ít nhất 1 kênh nhận (Email 1, Email 2 hoặc Email 3).', 'error');
    return;
  }
  if (!String(draft.subjectTemplate || '').trim()) {
    showToast('Tiêu đề Email không được để trống.', 'error');
    return;
  }
  showLoader(true, 'Đang lưu cài đặt nội dung Email...');
  callServer('saveMailSettings', [STATE.token, draft], function(res) {
    showLoader(false);
    if (res.mailSettings) STATE.mailSettings = Object.assign({}, DEFAULT_CLIENT_MAIL_SETTINGS, res.mailSettings);
    syncNotifyChannelCheckboxesFromSettings();
    updateSettingsLivePreview();
    renderNotificationCenter();
    showToast(res.message, 'success');
  });
}

function resetMailSettingsFromUI() {
  askConfirm(
    'Khôi phục mẫu Email mặc định',
    'Khôi phục toàn bộ tiêu đề và nội dung Email thông báo nhận thẻ về mẫu chuẩn ban đầu của KTX?',
    function() {
      showLoader(true, 'Đang khôi phục mẫu mặc định...');
      callServer('resetMailSettingsToDefault', [STATE.token], function(res) {
        showLoader(false);
        if (res.mailSettings) STATE.mailSettings = Object.assign({}, DEFAULT_CLIENT_MAIL_SETTINGS, res.mailSettings);
        populateSettingsFormFromState();
        syncNotifyChannelCheckboxesFromSettings();
        updateSettingsLivePreview();
        renderNotificationCenter();
        showToast(res.message, 'success');
      });
    },
    false
  );
}

function sendTestEmailFromSettings() {
  var addr = document.getElementById('testMailAddressInput').value.trim();
  if (!addr || addr.indexOf('@') === -1) {
    showToast('Vui lòng nhập địa chỉ email nhận thử hợp lệ.', 'error');
    return;
  }
  var draft = collectDraftMailSettingsFromUI();
  showLoader(true, 'Đang gửi email thử nghiệm...');
  callServer('sendTestTemplateEmail', [STATE.token, addr, draft], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
  });
}

function triggerRemoveLegacyPrintSheet() {
  showLoader(true, 'Đang kiểm tra và xóa bỏ sheet in thẻ cũ...');
  callServer('removeLegacyPrintSheets', [STATE.token], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
  });
}

// =========================================================================
// CHI TIẾT & CHỈNH SỬA HỒ SƠ SINH VIÊN, THU PHÍ, CHI PHÍ, ẢNH, ADMIN
// =========================================================================
function openEditStudentModal(rowIndex) {
  if (!STATE.dashboard) return;
  var s = STATE.dashboard.students.find(function(x) { return x.rowIndex === rowIndex; });
  if (!s) return;

  STATE.editingStudentRow = rowIndex;
  document.getElementById('editModalSub').textContent = 'STT #' + s.stt + ' • Mã định danh: ' + (s.mddGoc || '--');
  document.getElementById('edHoTen').value = s.hoTen || '';
  document.getElementById('edMssv').value = s.mssv || '';
  document.getElementById('edNgaySinh').value = s.ngaySinh || '';
  document.getElementById('edPhong').value = s.phong || '';
  document.getElementById('edMaThe').value = s.maThe || '';
  document.getElementById('edNganh').value = s.nganh || '';
  document.getElementById('edTheXe').value = s.theXe || '';
  document.getElementById('edEmail1').value = s.email1 || '';
  document.getElementById('edEmail2').value = s.email2 || '';
  document.getElementById('edEmail3').value = s.email3 || '';

  var previewWrap = document.getElementById('editModalCardPreview');
  previewWrap.innerHTML = '';
  var meta = getStageBadgeMeta(s.progressStage);

  previewWrap.appendChild(el('div', { className: 'p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4' }, [
    el('div', { className: 'flex items-center gap-3.5' }, [
      makeSafeAvatarImg(s, 'object-cover rounded-xl border border-slate-300 bg-white', 'width:54px;height:72px;'),
      el('div', null, [
        el('div', { className: 'font-extrabold text-slate-900 text-sm', text: s.hoTen + ' (' + s.maThe + ')' }),
        el('div', { className: 'text-xs text-slate-500 mt-0.5', text: 'Phòng ' + s.phong + ' • ' + (s.isPaid ? 'Đã nộp lệ phí 30.000đ' : 'Chưa nộp lệ phí 30.000đ') }),
        el('div', { className: 'mt-1.5' }, [
          el('span', { className: 'px-2.5 py-0.5 rounded-full border text-[11px] font-bold ' + meta.cls, text: meta.text })
        ])
      ])
    ]),
    !s.isPaid ? el('button', {
      type: 'button',
      className: 'px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition',
      text: '💵 Thu nhanh 30.000đ',
      onClick: function() {
        closeModal('modalEditStudent');
        toggleFee(s.rowIndex, true);
      }
    }) : null
  ]));

  openModal('modalEditStudent');
}

function saveEditedStudentRecord() {
  if (!STATE.editingStudentRow) return;
  var formData = {
    hoTen: document.getElementById('edHoTen').value,
    mssv: document.getElementById('edMssv').value,
    ngaySinh: document.getElementById('edNgaySinh').value,
    phong: document.getElementById('edPhong').value,
    maThe: document.getElementById('edMaThe').value,
    nganh: document.getElementById('edNganh').value,
    theXe: document.getElementById('edTheXe').value,
    email1: document.getElementById('edEmail1').value,
    email2: document.getElementById('edEmail2').value,
    email3: document.getElementById('edEmail3').value
  };
  showLoader(true, 'Đang lưu cập nhật hồ sơ...');
  callServer('updateStudentRecord', [STATE.token, STATE.editingStudentRow, formData], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
    closeModal('modalEditStudent');
    loadStaffDashboard(STATE.activeStaffTab);
  });
}

function openPhotoFromEditModal() {
  var r = STATE.editingStudentRow;
  closeModal('modalEditStudent');
  openPhotoModalByRow(r);
}

function sendMailFromEditModal() {
  if (!STATE.dashboard || !STATE.editingStudentRow) return;
  var s = STATE.dashboard.students.find(function(x) { return x.rowIndex === STATE.editingStudentRow; });
  closeModal('modalEditStudent');
  if (s) confirmSendSingleMail(s.rowIndex, s.hoTen);
}

function toggleFee(rowIndex, setPaid) {
  showLoader(true, 'Đang cập nhật lệ phí 30.000đ...');
  callServer('toggleCardFeeStatus', [STATE.token, rowIndex, setPaid], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
    loadStaffDashboard(STATE.activeStaffTab);
  });
}

function submitExpense() {
  var payload = {
    category: document.getElementById('expCategory').value,
    detail: document.getElementById('expDetail').value,
    qty: document.getElementById('expQty').value,
    unitPrice: document.getElementById('expUnitPrice').value,
    note: document.getElementById('expNote').value
  };
  showLoader(true, 'Đang lưu khoản chi vận hành...');
  callServer('addOperatingExpense', [STATE.token, payload], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
    document.getElementById('expDetail').value = '';
    document.getElementById('expQty').value = '1';
    document.getElementById('expUnitPrice').value = '';
    document.getElementById('expNote').value = '';
    loadStaffDashboard('FINANCE');
  });
}

function renderExpensesTable() {
  if (!STATE.dashboard) return;
  var isAdmin = STATE.user && STATE.user.role === 'ADMIN';
  var list = STATE.dashboard.expenses || [];
  var tbody = document.getElementById('expenseTableBody');
  tbody.innerHTML = '';

  if (list.length === 0) {
    tbody.appendChild(el('tr', null, [
      el('td', { colspan: '10', className: 'py-6 text-center text-slate-400 text-xs', text: 'Chưa có khoản chi phí vận hành nào.' })
    ]));
    return;
  }

  list.forEach(function(e) {
    tbody.appendChild(el('tr', { className: 'hover:bg-slate-50' }, [
      el('td', { className: 'py-2.5 px-3 font-bold text-slate-800', text: e.code }),
      el('td', { className: 'py-2.5 px-3 text-slate-600', text: e.date }),
      el('td', { className: 'py-2.5 px-3' }, [el('span', { className: 'px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 font-bold text-xs', text: e.category })]),
      el('td', { className: 'py-2.5 px-3 text-slate-700', text: e.detail }),
      el('td', { className: 'py-2.5 px-3 font-semibold', text: e.qty }),
      el('td', { className: 'py-2.5 px-3 text-slate-600', text: formatVND(e.unitPrice) }),
      el('td', { className: 'py-2.5 px-3 font-extrabold text-rose-600', text: formatVND(e.amount) }),
      el('td', { className: 'py-2.5 px-3 text-xs text-slate-500', text: e.recorder }),
      el('td', { className: 'py-2.5 px-3 text-xs text-slate-500', text: e.note }),
      el('td', { className: 'py-2.5 px-3 text-right' }, [
        isAdmin
          ? el('button', { type: 'button', className: 'px-2 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs', text: '🗑️', onClick: function() { confirmRemoveExpense(e.rowIndex); } })
          : el('span', { className: 'text-slate-300', text: '--' })
      ])
    ]));
  });
}

function confirmRemoveExpense(rowIndex) {
  askConfirm('Xóa khoản chi phí', 'Bạn có chắc chắn muốn xóa khoản chi phí vận hành này khỏi sổ nhật ký?', function() {
    showLoader(true, 'Đang xóa khoản chi...');
    callServer('deleteOperatingExpense', [STATE.token, rowIndex], function(res) {
      showLoader(false);
      showToast(res.message, 'success');
      loadStaffDashboard('FINANCE');
    });
  }, true);
}

function changeProgress(rowIndex, newStatus) {
  showLoader(true, 'Đang lưu tiến độ thẻ...');
  callServer('updateCardProgress', [STATE.token, rowIndex, newStatus], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
    loadStaffDashboard(STATE.activeStaffTab);
  });
}

function confirmDeleteRow(rowIndex, hoTen) {
  askConfirm('Xóa hồ sơ sinh viên', 'Xác nhận xóa vĩnh viễn hồ sơ của "' + hoTen + '" khỏi danh sách cấp thẻ?', function() {
    showLoader(true, 'Đang xóa hồ sơ...');
    callServer('deleteStudentRecord', [STATE.token, rowIndex], function(res) {
      showLoader(false);
      showToast(res.message, 'success');
      loadStaffDashboard(STATE.activeStaffTab);
    });
  }, true);
}

function confirmSendSingleMail(rowIndex, hoTen, customChOpts) {
  var opts = customChOpts || STATE.mailSettings || DEFAULT_CLIENT_MAIL_SETTINGS;
  askConfirm('Gửi email thông báo nhận thẻ', 'Gửi email thông báo nhận thẻ tới các địa chỉ Email 1, 2, 3 của sinh viên "' + hoTen + '"?', function() {
    showLoader(true, 'Đang gửi email thông báo...');
    callServer('sendReminderEmail', [STATE.token, rowIndex, true, opts], function(res) {
      showLoader(false);
      showToast(res.message, res.success ? 'success' : 'error');
      loadStaffDashboard(STATE.activeStaffTab);
    });
  }, false);
}

function openPhotoModalByRow(rowIndex) {
  var sourceList = (STATE.user && STATE.user.role === 'STUDENT')
    ? STATE.studentRecords
    : (STATE.dashboard ? STATE.dashboard.students : []);
  var rec = sourceList.find(function(x) { return x.rowIndex === rowIndex; });
  if (!rec) return;

  STATE.editingPhotoRow = rowIndex;
  document.getElementById('photoStudentTitle').textContent = rec.hoTen + ' • MSSV: ' + rec.mssv + ' (STT #' + rec.stt + ')';
  var fallback = makeAvatarSvgDataUri(rec.hoTen, '#0f3d75');
  var previewEl = document.getElementById('photoPreviewImg');
  previewEl.onerror = function() { previewEl.src = fallback; };
  previewEl.src = rec.thumbUrl || fallback;
  document.getElementById('modalPhotoLinkInput').value = rec.linkAnh || '';
  document.getElementById('modalPhotoFile').value = '';
  document.getElementById('directLinkSection').classList.toggle('hidden', STATE.user.role === 'STUDENT');
  openModal('modalPhoto');
}

function readFileAsBase64(file) {
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() { resolve(reader.result); };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function saveUploadedPhoto() {
  var fileInput = document.getElementById('modalPhotoFile');
  if (!fileInput.files || fileInput.files.length === 0) {
    showToast('Vui lòng chọn tệp hình ảnh 3×4 trước khi tải lên.', 'error');
    return;
  }
  showLoader(true, 'Đang tải ảnh lên Google Drive...');
  readFileAsBase64(fileInput.files[0]).then(function(base64Data) {
    callServer('uploadAndAttachPhoto', [STATE.token, STATE.editingPhotoRow, base64Data], function(res) {
      showLoader(false);
      showToast(res.message, 'success');
      closeModal('modalPhoto');
      refreshCurrentPortal();
    });
  });
}

function saveDirectPhotoLink() {
  var link = document.getElementById('modalPhotoLinkInput').value;
  showLoader(true, 'Đang lưu đường dẫn ảnh...');
  callServer('updatePhotoLinkDirect', [STATE.token, STATE.editingPhotoRow, link], function(res) {
    showLoader(false);
    showToast(res.message, 'success');
    closeModal('modalPhoto');
    loadStaffDashboard(STATE.activeStaffTab);
  });
}

function submitNewCard(isFromModal) {
  var p = isFromModal ? 'm' : 'req';
  var formData = {
    hoTen: document.getElementById(p + 'HoTen').value,
    mssv: document.getElementById(p + 'Mssv').value,
    ngaySinh: document.getElementById(p + 'NgaySinh').value,
    phong: document.getElementById(p + 'Phong').value,
    nganh: document.getElementById(p + 'Nganh').value,
    theXe: isFromModal ? document.getElementById('mTheXe').value : '',
    email1: document.getElementById(p + 'Email1').value,
    email2: document.getElementById(p + 'Email2') ? document.getElementById(p + 'Email2').value : '',
    email3: document.getElementById(p + 'Email3').value,
    lyDo: document.getElementById(p + 'LyDo').value
  };
  var fileEl = document.getElementById(p + 'PhotoFile');
  showLoader(true, 'Đang kiểm tra kho thẻ tồn & lưu hồ sơ...');

  var dispatch = function() {
    callServer('submitNewCardRequest', [STATE.token, formData], function(res) {
      showLoader(false);
      if (!res.success) {
        showToast(res.message, 'error');
        return;
      }
      showToast(res.message, res.isHoldDetected ? 'warning' : 'success');
      ['HoTen', 'Mssv', 'NgaySinh', 'Phong', 'Nganh', 'Email1', 'Email2', 'Email3'].forEach(function(field) {
        var input = document.getElementById(p + field);
        if (input) input.value = '';
      });
      renderHoldAlertBanner(p + 'HoldAlertBox', null);
      if (isFromModal && document.getElementById('mTheXe')) document.getElementById('mTheXe').value = '';
      if (fileEl) fileEl.value = '';

      if (isFromModal) {
        closeModal('modalAddCard');
        if (STATE.user && STATE.user.role !== 'STUDENT') loadStaffDashboard('LIST');
        else refreshCurrentPortal();
      } else {
        switchAuthTab('STUDENT');
      }
    });
  };

  if (fileEl && fileEl.files && fileEl.files.length > 0) {
    readFileAsBase64(fileEl.files[0]).then(function(b64) {
      formData.base64Data = b64;
      dispatch();
    });
  } else {
    dispatch();
  }
}

function loadAuthUsers() {
  callServer('getAuthUsersList', [STATE.token], function(list) {
    var tbody = document.getElementById('authUsersBody');
    tbody.innerHTML = '';
    (list || []).forEach(function(u) {
      tbody.appendChild(el('tr', { className: 'hover:bg-slate-50' }, [
        el('td', { className: 'py-2.5 px-3 font-bold text-slate-900', text: u.username }),
        el('td', { className: 'py-2.5 px-3 font-mono text-xs text-slate-500', text: u.password }),
        el('td', { className: 'py-2.5 px-3 text-slate-700', text: u.fullName }),
        el('td', { className: 'py-2.5 px-3' }, [
          el('span', {
            className: u.role === 'ADMIN'
              ? 'px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-800 font-bold text-xs'
              : 'px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold text-xs',
            text: u.role
          })
        ]),
        el('td', { className: 'py-2.5 px-3 text-xs font-semibold text-emerald-700', text: u.status }),
        el('td', { className: 'py-2.5 px-3 text-right' }, [
          u.rowIndex > 2
            ? el('button', { type: 'button', className: 'px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-bold', text: 'Thu hồi', onClick: function() { confirmRemoveAuthUser(u.rowIndex); } })
            : el('span', { className: 'text-xs text-slate-400', text: 'Mặc định' })
        ])
      ]));
    });
  });
}

function saveNewAuthUser() {
  var obj = {
    username: document.getElementById('newAuthUser').value,
    password: document.getElementById('newAuthPass').value,
    fullName: document.getElementById('newAuthName').value,
    role: document.getElementById('newAuthRole').value,
    status: 'ACTIVE'
  };
  showLoader(true, 'Đang lưu tài khoản cán bộ...');
  callServer('addOrUpdateAuthUser', [STATE.token, obj], function() {
    showLoader(false);
    showToast('Đã cập nhật danh sách phân quyền!', 'success');
    document.getElementById('newAuthUser').value = '';
    document.getElementById('newAuthPass').value = '';
    document.getElementById('newAuthName').value = '';
    loadAuthUsers();
  });
}

function confirmRemoveAuthUser(rowIndex) {
  askConfirm('Thu hồi tài khoản cán bộ', 'Bạn có chắc chắn muốn xóa quyền truy cập của tài khoản này?', function() {
    showLoader(true, 'Đang xóa tài khoản...');
    callServer('deleteAuthUser', [STATE.token, rowIndex], function() {
      showLoader(false);
      showToast('Đã xóa tài khoản cán bộ.', 'success');
      loadAuthUsers();
    });
  }, true);
}

// =========================================================================
// KHỞI ĐỘNG ỨNG DỤNG
// =========================================================================
window.addEventListener('DOMContentLoaded', function() {
  refreshIcons();
  var isDemoPreview = !IS_GAS_ENV && !getActiveGasApiUrl();
  if (isDemoPreview) {
    document.getElementById('previewDemoBar').classList.remove('hidden');
    document.getElementById('demoStaffHint').classList.remove('hidden');
    if (!STATE.token || !STATE.user) {
      switchDemoRole('ADMIN', 'LIST');
      return;
    }
  }
  if (STATE.token && STATE.user) {
    initWorkspace();
  }
});
