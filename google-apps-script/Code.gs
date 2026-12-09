/**
 * ============================================================================
 * HỆ THỐNG WEB APP QUẢN LÝ CẤP THẺ NỘI TRÚ KTX LLQ - NĂM 2026 (v4.0)
 * - Hỗ trợ song song 2 kiến trúc chạy:
 *   1. Frontend tách 3 file (index.html, style.css, app.js) trên GitHub + Cloudflare Pages
 *      gọi sang Google Apps Script qua chuẩn JSON-RPC (doPost text/plain không lỗi CORS)
 *   2. Chạy trực tiếp trên Google Apps Script HtmlService (doGet)
 * - Phân trang linh hoạt tối đa 100 SV/trang & nhảy trang trực tiếp
 * - Tích chọn cập nhật trạng thái hàng loạt, Đã thanh toán 30.000đ hàng loạt, Gửi Mail 1,2,3
 * - Quản lý Danh sách MSSV Tồn thẻ (sheet DS_THE_TON) & tự động cảnh báo / gắn nhãn
 *   "Thẻ đang tồn" khi có yêu cầu làm thẻ mới trùng MSSV tồn thẻ
 * ============================================================================
 */

const CONFIG = {
  SPREADSHEET_ID: '1SPKMqqw1CYceNx55OmW9zKB2FhoL5cnZHmjXfbX8xCg',
  SHEET_DATA: 'DS LÀM THẺ 2026',
  SHEET_HOLD_CARDS: 'DS_THE_TON',
  SHEET_AUTH: 'PHAN_QUYEN',
  SHEET_EXPENSE: 'chi phí vận hành',
  SHEET_SETTINGS: 'CAI_DAT',
  PHOTO_FOLDER_NAME: 'Anh_The_Noi_Tru_KTX_2026',
  HEADER_ROW: 3,             // Dòng tiêu đề cột trên DS LÀM THẺ 2026
  START_DATA_ROW: 4,         // Dòng bắt đầu dữ liệu sinh viên
  CARD_FEE: 30000,           // Lệ phí cấp thẻ: 30.000đ/thẻ
  KTX_NAME: 'Ban Quản lý Ký túc xá Lạc Long Quân - Trường ĐHSP TP.HCM',
  PICKUP_LOCATION: 'Văn phòng Ban Quản lý Ký túc xá (Khu A)',
  PICKUP_HOURS: '07h30 – 11h30 và 13h30 – 17h00 (Thứ 2 đến Thứ 6)'
};

// Ánh xạ chỉ số cột trên sheet DS LÀM THẺ 2026 (A = 1)
const COL = {
  T1: 1,          // A: Trạng thái hồ sơ (CHỜ DUYỆT / CHỜ IN / ĐÃ IN THẺ / THẺ TỒN)
  CP: 2,          // B: Trạng thái cấp phát (ĐÃ TRẢ THẺ)
  TRUNG: 3,       // C: Trùng
  STT: 4,         // D: STT
  MSSV: 5,        // E: Mã sinh viên
  HO_TEN: 6,      // F: Họ và tên
  NGAY_SINH: 7,   // G: Ngày sinh
  PHONG: 8,       // H: Phòng
  NGANH: 9,       // I: Ngành
  MA_THE: 10,     // J: Mã thẻ (NTM...)
  MDD_GOC: 11,    // K: MĐD GỐC
  COL_L: 12,      // L: Mã nhóm (18)
  QR: 13,         // M: QR
  LINK_ANH: 14,   // N: Link ảnh Drive
  THE_XE: 15,     // O: TT Thẻ xe
  EMAIL1: 19,     // S: Email 1
  EMAIL2: 20,     // T: Email 2
  EMAIL3: 21,     // U: Email 3
  MAIL_LOG: 22,   // V: Trạng thái gửi Mail
  FEE_PAID: 23    // W: Thu tiền thẻ (30.000đ)
};

const DEFAULT_MAIL_SETTINGS = {
  ktxName: CONFIG.KTX_NAME,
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
  pickupLocation: CONFIG.PICKUP_LOCATION,
  pickupHours: CONFIG.PICKUP_HOURS,
  pickupNote: 'Vui lòng mang theo Thẻ sinh viên hoặc CCCD (và hoàn trả thẻ tạm nếu có) khi đến ký nhận.',
  closingTemplate: 'Trân trọng,\n{{TEN_KTX}}'
};

function getSpreadsheet() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🪪 Quản lý Thẻ KTX 2026')
    .addItem('🌐 Lấy URL API kết nối Cloudflare Pages', 'showWebAppUrlAlert')
    .addItem('⚙️ Khởi tạo đầy đủ các Sheet hệ thống', 'initAllSystemSheets')
    .addToUi();
}

function showWebAppUrlAlert() {
  const url = ScriptApp.getService().getUrl();
  const msg = url
    ? 'URL Web App / API Endpoint (dán vào biến GAS_API_URL trong file app.js):\n\n' + url
    : 'Chưa triển khai Web App. Vào Triển khai -> Tùy chọn triển khai mới -> Ứng dụng web (Quyền truy cập: Bất kỳ ai).';
  SpreadsheetApp.getUi().alert(msg);
}

/**
 * ============================================================================
 * CỔNG GIAO TIẾP API CHO CLOUDFLARE PAGES (doPost JSON-RPC & doGet)
 * ============================================================================
 */

const RPC_HANDLERS_ = {
  loginSystem: loginSystem,
  checkHoldCardPublic: checkHoldCardPublic,
  getStaffDashboardData: getStaffDashboardData,
  getStudentPortalData: getStudentPortalData,
  updateCardProgress: updateCardProgress,
  batchUpdateCardProgress: batchUpdateCardProgress,
  toggleCardFeeStatus: toggleCardFeeStatus,
  batchToggleCardFeeStatus: batchToggleCardFeeStatus,
  updateStudentRecord: updateStudentRecord,
  addOperatingExpense: addOperatingExpense,
  deleteOperatingExpense: deleteOperatingExpense,
  deleteStudentRecord: deleteStudentRecord,
  uploadAndAttachPhoto: uploadAndAttachPhoto,
  updatePhotoLinkDirect: updatePhotoLinkDirect,
  submitNewCardRequest: submitNewCardRequest,
  sendReminderEmail: sendReminderEmail,
  sendSelectedEmails: sendSelectedEmails,
  saveMailSettings: saveMailSettings,
  resetMailSettingsToDefault: resetMailSettingsToDefault,
  sendTestTemplateEmail: sendTestTemplateEmail,
  removeLegacyPrintSheets: removeLegacyPrintSheets,
  getHoldCardsList: getHoldCardsList,
  addHoldCardsBulk: addHoldCardsBulk,
  markHoldCardClaimed: markHoldCardClaimed,
  deleteHoldCardItem: deleteHoldCardItem,
  getAuthUsersList: getAuthUsersList,
  addOrUpdateAuthUser: addOrUpdateAuthUser,
  deleteAuthUser: deleteAuthUser
};

function doPost(e) {
  try {
    const rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const req = JSON.parse(rawBody);
    const action = String(req.action || '').trim();
    const args = Array.isArray(req.args) ? req.args : [];

    if (action === 'ping') {
      return jsonResponse_({ ok: true, status: 'ONLINE', version: '4.0', system: CONFIG.KTX_NAME });
    }

    const fn = RPC_HANDLERS_[action];
    if (!fn) {
      return jsonResponse_({ ok: false, error: 'Không tìm thấy API action: ' + action });
    }

    const data = fn.apply(null, args);
    return jsonResponse_({ ok: true, data: data });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: (err && err.message) ? err.message : String(err)
    });
  }
}

function doGet(e) {
  initAllSystemSheets();
  const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : '';

  if (action === 'ping') {
    return jsonResponse_({
      ok: true,
      status: 'ONLINE',
      version: '4.0',
      message: 'API Hệ thống Quản lý Cấp Thẻ Nội Trú KTX 2026 đang hoạt động sẵn sàng cho Cloudflare Pages.'
    });
  }

  if (action === 'checkHold' && e.parameter.mssv) {
    return jsonResponse_({ ok: true, data: checkHoldCardPublic(e.parameter.mssv) });
  }

  let htmlOut;
  try {
    htmlOut = HtmlService.createHtmlOutputFromFile('Index');
  } catch (err1) {
    try {
      htmlOut = HtmlService.createHtmlOutputFromFile('WebApp');
    } catch (err2) {
      return jsonResponse_({
        ok: true,
        status: 'API_ONLY_MODE',
        version: '4.0',
        message: 'Backend Google Apps Script đang chạy ở chế độ API phục vụ giao diện Cloudflare Pages.'
      });
    }
  }

  return htmlOut
    .setTitle('Hệ thống Quản lý Cấp Thẻ Nội Trú KTX 2026')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * ============================================================================
 * KHỞI TẠO CÁC SHEET HỆ THỐNG & DỌN DẸP SHEET IN THẺ CŨ
 * ============================================================================
 */

function removeLegacyPrintSheets(token) {
  verifySession(token, ['ADMIN', 'STAFF']);
  return {
    success: true,
    removedSheets: [],
    message: 'Đã khóa chức năng xóa sheet để giữ nguyên an toàn sheet Thẻ mới 2026 và các sheet làm việc khác.'
  };
}

function initAllSystemSheets() {
  ensureAuthSheet();
  ensureExtraColumns();
  ensureExpenseSheet();
  ensureHoldCardsSheet();
  ensureSettingsSheet();
}

function ensureAuthSheet() {
  const ss = getSpreadsheet();
  let authSheet = ss.getSheetByName(CONFIG.SHEET_AUTH);
  if (!authSheet) {
    authSheet = ss.insertSheet(CONFIG.SHEET_AUTH);
    authSheet.getRange(1, 1, 1, 5)
      .setValues([['Tài khoản / Email', 'Mật khẩu', 'Họ và tên', 'Vai trò (ADMIN / STAFF)', 'Trạng thái']])
      .setFontWeight('bold')
      .setBackground('#cfe2f3');
    authSheet.appendRow(['admin@ktx.edu.vn', 'admin123', 'Quản trị viên Hệ thống', 'ADMIN', 'ACTIVE']);
    authSheet.appendRow(['chuyenvien@ktx.edu.vn', 'ktx2026', 'Chuyên viên Cấp thẻ', 'STAFF', 'ACTIVE']);
    authSheet.setFrozenRows(1);
  }
  return authSheet;
}

function ensureExpenseSheet() {
  const ss = getSpreadsheet();
  let expSheet = ss.getSheetByName(CONFIG.SHEET_EXPENSE);
  if (!expSheet) {
    expSheet = ss.insertSheet(CONFIG.SHEET_EXPENSE);
    expSheet.getRange(1, 1, 1, 9)
      .setValues([[
        'Mã CP', 'Ngày chi', 'Hạng mục chi phí', 'Nội dung chi tiết',
        'Số lượng', 'Đơn giá (VNĐ)', 'Thành tiền (VNĐ)', 'Người ghi nhận', 'Ghi chú'
      ]])
      .setFontWeight('bold')
      .setBackground('#fce5cd');
    expSheet.setFrozenRows(1);
  }
  return expSheet;
}

/**
 * Khởi tạo sheet DS_THE_TON lưu danh sách MSSV đang có thẻ tồn tại Văn phòng
 */
function ensureHoldCardsSheet() {
  const ss = getSpreadsheet();
  let holdSheet = ss.getSheetByName(CONFIG.SHEET_HOLD_CARDS);
  if (!holdSheet) {
    holdSheet = ss.insertSheet(CONFIG.SHEET_HOLD_CARDS);
    holdSheet.getRange(1, 1, 1, 7)
      .setValues([[
        'MSSV', 'Họ và tên', 'Phòng', 'Mã thẻ tồn', 'Đợt / Ghi chú tồn', 'Ngày ghi nhận', 'Trạng thái'
      ]])
      .setFontWeight('bold')
      .setBackground('#fff2cc');
    holdSheet.setFrozenRows(1);
  }
  return holdSheet;
}

function ensureSettingsSheet() {
  const ss = getSpreadsheet();
  let stSheet = ss.getSheetByName(CONFIG.SHEET_SETTINGS);
  if (!stSheet) {
    stSheet = ss.insertSheet(CONFIG.SHEET_SETTINGS);
    stSheet.getRange(1, 1, 1, 2)
      .setValues([['Khóa cấu hình (Key)', 'Giá trị (Value)']])
      .setFontWeight('bold')
      .setBackground('#d9d2e9');
    stSheet.setFrozenRows(1);
    writeSettingsToSheetInternal(stSheet, DEFAULT_MAIL_SETTINGS);
  }
  return stSheet;
}

function writeSettingsToSheetInternal(stSheet, settingsObj) {
  const keys = Object.keys(DEFAULT_MAIL_SETTINGS);
  const rows = keys.map(k => [
    k,
    typeof settingsObj[k] === 'boolean' ? String(settingsObj[k]) : String(settingsObj[k] ?? '')
  ]);
  const lastRow = stSheet.getLastRow();
  if (lastRow >= 2) {
    stSheet.getRange(2, 1, lastRow - 1, 2).clearContent();
  }
  stSheet.getRange(2, 1, rows.length, 2).setValues(rows);
}

function getMailSettingsInternal() {
  const merged = Object.assign({}, DEFAULT_MAIL_SETTINGS);
  try {
    const rawProp = PropertiesService.getScriptProperties().getProperty('KTX_MAIL_SETTINGS_V40');
    if (rawProp) {
      const parsed = JSON.parse(rawProp);
      Object.keys(DEFAULT_MAIL_SETTINGS).forEach(k => {
        if (parsed[k] !== undefined) merged[k] = parsed[k];
      });
      return merged;
    }
  } catch (e) {}

  try {
    const ss = getSpreadsheet();
    const stSheet = ss.getSheetByName(CONFIG.SHEET_SETTINGS);
    if (stSheet && stSheet.getLastRow() >= 2) {
      const data = stSheet.getRange(2, 1, stSheet.getLastRow() - 1, 2).getValues();
      data.forEach(r => {
        const key = String(r[0] || '').trim();
        const val = r[1];
        if (key && Object.prototype.hasOwnProperty.call(DEFAULT_MAIL_SETTINGS, key)) {
          if (typeof DEFAULT_MAIL_SETTINGS[key] === 'boolean') {
            merged[key] = String(val).toLowerCase() === 'true';
          } else {
            merged[key] = String(val ?? '');
          }
        }
      });
    }
  } catch (e) {}

  return merged;
}

function saveMailSettings(token, newSettings) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const current = getMailSettingsInternal();
  const updated = Object.assign({}, current);

  Object.keys(DEFAULT_MAIL_SETTINGS).forEach(k => {
    if (newSettings && newSettings[k] !== undefined) {
      if (typeof DEFAULT_MAIL_SETTINGS[k] === 'boolean') {
        updated[k] = Boolean(newSettings[k]);
      } else {
        updated[k] = String(newSettings[k] ?? '').trim();
      }
    }
  });

  if (!updated.subjectTemplate) {
    throw new Error('Tiêu đề Email không được để trống.');
  }
  if (!updated.useEmail1 && !updated.useEmail2 && !updated.useEmail3) {
    throw new Error('Phải bật ít nhất 1 kênh nhận (Email 1, Email 2 hoặc Email 3).');
  }

  PropertiesService.getScriptProperties().setProperty('KTX_MAIL_SETTINGS_V40', JSON.stringify(updated));
  const stSheet = ensureSettingsSheet();
  writeSettingsToSheetInternal(stSheet, updated);
  SpreadsheetApp.flush();

  return {
    success: true,
    mailSettings: updated,
    message: 'Đã lưu cài đặt nội dung Email thành công!'
  };
}

function resetMailSettingsToDefault(token) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const defaults = Object.assign({}, DEFAULT_MAIL_SETTINGS);
  PropertiesService.getScriptProperties().setProperty('KTX_MAIL_SETTINGS_V40', JSON.stringify(defaults));
  const stSheet = ensureSettingsSheet();
  writeSettingsToSheetInternal(stSheet, defaults);
  SpreadsheetApp.flush();

  return {
    success: true,
    mailSettings: defaults,
    message: 'Đã khôi phục mẫu nội dung Email mặc định!'
  };
}

function ensureExtraColumns() {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  if (!sheet) return;
  if (!sheet.getRange(CONFIG.HEADER_ROW, COL.MAIL_LOG).getValue()) {
    sheet.getRange(CONFIG.HEADER_ROW, COL.MAIL_LOG)
      .setValue('Trạng thái gửi Mail')
      .setFontWeight('bold')
      .setBackground('#d9ead3');
  }
  if (!sheet.getRange(CONFIG.HEADER_ROW, COL.FEE_PAID).getValue()) {
    sheet.getRange(CONFIG.HEADER_ROW, COL.FEE_PAID)
      .setValue('Thu tiền thẻ (30.000đ)')
      .setFontWeight('bold')
      .setBackground('#fff2cc');
  }
}

function normalizeMSSV(mssv) {
  return String(mssv || '').replace(/[\.\s\-]/g, '').toUpperCase().trim();
}

/**
 * ============================================================================
 * QUẢN LÝ DANH SÁCH MSSV TỒN THẺ (DS_THE_TON) & TRA CỨU TỰ ĐỘNG
 * ============================================================================
 */

function getHoldCardsInternal_() {
  const holdSheet = ensureHoldCardsSheet();
  const lastRow = holdSheet.getLastRow();
  const list = [];
  const activeMap = {}; // normalizedMSSV -> holdObj (chỉ các thẻ ĐANG TỒN)

  if (lastRow >= 2) {
    const raw = holdSheet.getRange(2, 1, lastRow - 1, 7).getValues();
    raw.forEach((r, idx) => {
      const mssv = String(r[0] || '').trim();
      if (!mssv) return;
      const statusRaw = String(r[6] || 'ĐANG TỒN').trim();
      const isClaimed = statusRaw.toUpperCase().includes('ĐÃ TRẢ') || statusRaw.toUpperCase().includes('ĐÃ NHẬN');
      const item = {
        rowIndex: idx + 2,
        mssv: mssv,
        normMssv: normalizeMSSV(mssv),
        hoTen: String(r[1] || '').trim(),
        phong: String(r[2] || '').trim(),
        maTheTon: String(r[3] || '').trim(),
        note: String(r[4] || '').trim(),
        dateAdded: r[5] instanceof Date
          ? Utilities.formatDate(r[5], 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy')
          : String(r[5] || ''),
        status: statusRaw || 'ĐANG TỒN',
        isClaimed: isClaimed
      };
      list.push(item);
      if (!isClaimed && item.normMssv) {
        activeMap[item.normMssv] = item;
      }
    });
  }

  return { list, activeMap };
}

/**
 * API công khai để kiểm tra ngay khi sinh viên / cán bộ gõ MSSV đăng ký làm thẻ mới
 */
function checkHoldCardPublic(mssvInput) {
  const norm = normalizeMSSV(mssvInput);
  if (!norm || norm.length < 4) {
    return { isHold: false };
  }

  const holdData = getHoldCardsInternal_();
  if (holdData.activeMap[norm]) {
    const h = holdData.activeMap[norm];
    return {
      isHold: true,
      source: 'DS_THE_TON',
      mssv: h.mssv,
      hoTen: h.hoTen,
      phong: h.phong,
      maTheTon: h.maTheTon || 'Thẻ tồn kho',
      note: h.note || 'Đang lưu tại Văn phòng KTX'
    };
  }

  // Kiểm tra thêm các dòng có trạng thái THẺ TỒN trên DS LÀM THẺ 2026
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  if (sheet && sheet.getLastRow() >= CONFIG.START_DATA_ROW) {
    const data = sheet.getRange(CONFIG.START_DATA_ROW, 1, sheet.getLastRow() - CONFIG.START_DATA_ROW + 1, COL.MA_THE).getValues();
    for (let i = 0; i < data.length; i++) {
      const r = data[i];
      if (normalizeMSSV(r[COL.MSSV - 1]) === norm) {
        const t1 = String(r[COL.T1 - 1] || '').toUpperCase();
        const cp = String(r[COL.CP - 1] || '').toUpperCase();
        if (t1.includes('THẺ TỒN') && !cp.includes('ĐÃ TRẢ')) {
          return {
            isHold: true,
            source: 'DS_LAM_THE',
            mssv: String(r[COL.MSSV - 1] || '').trim(),
            hoTen: String(r[COL.HO_TEN - 1] || '').trim(),
            phong: String(r[COL.PHONG - 1] || '').trim(),
            maTheTon: String(r[COL.MA_THE - 1] || 'Thẻ tồn').trim(),
            note: 'Đang tồn trên danh sách thẻ 2026'
          };
        }
      }
    }
  }

  return { isHold: false };
}

function getHoldCardsList(token) {
  verifySession(token, ['ADMIN', 'STAFF']);
  return getHoldCardsInternal_().list;
}

/**
 * Thêm 1 hoặc hàng loạt MSSV vào danh sách tồn thẻ (hỗ trợ dán nhiều dòng từ Excel/Sheets)
 */
function addHoldCardsBulk(token, payload) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const holdSheet = ensureHoldCardsSheet();
  const current = getHoldCardsInternal_();
  const existingRowByNorm = {};
  current.list.forEach(item => {
    if (item.normMssv) existingRowByNorm[item.normMssv] = item.rowIndex;
  });

  const nowStr = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');
  const entries = [];

  if (payload && payload.rawLines) {
    const defaultNote = String(payload.defaultNote || 'Thẻ tồn tại Văn phòng').trim();
    const lines = String(payload.rawLines).split(/\r?\n/);
    lines.forEach(line => {
      const trimmed = line.trim();
      if (!trimmed) return;
      // Hỗ trợ phân tách bằng Tab (copy từ Excel/Sheet), dấu |, dấu ; hoặc dấu phẩy
      let parts = trimmed.split(/\t|\||;/);
      if (parts.length === 1 && trimmed.includes(',')) {
        parts = trimmed.split(',');
      }
      const mssv = String(parts[0] || '').trim();
      if (!mssv || mssv.toLowerCase() === 'mssv' || mssv.toLowerCase() === 'mã sinh viên') return;
      entries.push({
        mssv: mssv,
        hoTen: String(parts[1] || '').trim(),
        phong: String(parts[2] || '').trim().toUpperCase(),
        maTheTon: String(parts[3] || '').trim().toUpperCase(),
        note: String(parts[4] || defaultNote).trim()
      });
    });
  } else if (payload && payload.mssv) {
    entries.push({
      mssv: String(payload.mssv || '').trim(),
      hoTen: String(payload.hoTen || '').trim(),
      phong: String(payload.phong || '').trim().toUpperCase(),
      maTheTon: String(payload.maTheTon || '').trim().toUpperCase(),
      note: String(payload.note || 'Thẻ tồn tại Văn phòng').trim()
    });
  }

  if (entries.length === 0) {
    throw new Error('Vui lòng nhập ít nhất 1 Mã số sinh viên (MSSV) tồn thẻ.');
  }

  let addedCount = 0;
  let updatedCount = 0;
  const rowsToAppend = [];

  entries.forEach(e => {
    const norm = normalizeMSSV(e.mssv);
    if (!norm) return;
    if (existingRowByNorm[norm]) {
      const rIdx = existingRowByNorm[norm];
      const curRow = holdSheet.getRange(rIdx, 1, 1, 7).getValues()[0];
      holdSheet.getRange(rIdx, 1, 1, 7).setValues([[
        e.mssv,
        e.hoTen || curRow[1] || '',
        e.phong || curRow[2] || '',
        e.maTheTon || curRow[3] || '',
        e.note || curRow[4] || '',
        nowStr,
        'ĐANG TỒN'
      ]]);
      updatedCount++;
    } else {
      rowsToAppend.push([
        e.mssv,
        e.hoTen,
        e.phong,
        e.maTheTon,
        e.note,
        nowStr,
        'ĐANG TỒN'
      ]);
      addedCount++;
    }
  });

  if (rowsToAppend.length > 0) {
    const startRow = holdSheet.getLastRow() + 1;
    holdSheet.getRange(startRow, 1, rowsToAppend.length, 7).setValues(rowsToAppend);
  }

  // Đồng bộ đánh dấu trạng thái "THẺ TỒN" cho những hồ sơ đang CHỜ DUYỆT trên DS LÀM THẺ 2026 nếu trùng MSSV
  syncPendingRequestsWithHoldCards_();

  SpreadsheetApp.flush();
  return {
    success: true,
    addedCount: addedCount,
    updatedCount: updatedCount,
    message: `Đã lưu danh sách thẻ tồn: Thêm mới ${addedCount} MSSV` + (updatedCount > 0 ? `, Cập nhật ${updatedCount} MSSV` : '') + '!'
  };
}

function syncPendingRequestsWithHoldCards_() {
  const holdMap = getHoldCardsInternal_().activeMap;
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  if (!sheet || sheet.getLastRow() < CONFIG.START_DATA_ROW) return;

  const lastRow = sheet.getLastRow();
  const range = sheet.getRange(CONFIG.START_DATA_ROW, 1, lastRow - CONFIG.START_DATA_ROW + 1, COL.MSSV);
  const vals = range.getValues();

  for (let i = 0; i < vals.length; i++) {
    const t1 = String(vals[i][COL.T1 - 1] || '').trim();
    const cp = String(vals[i][COL.CP - 1] || '').trim();
    const norm = normalizeMSSV(vals[i][COL.MSSV - 1]);
    if (norm && holdMap[norm] && !cp.toUpperCase().includes('ĐÃ TRẢ')) {
      if (t1.toUpperCase().startsWith('CHỜ DUYỆT') || t1 === '') {
        const tag = holdMap[norm].maTheTon ? `THẺ TỒN (${holdMap[norm].maTheTon})` : 'THẺ TỒN';
        sheet.getRange(CONFIG.START_DATA_ROW + i, COL.T1).setValue(tag);
      }
    }
  }
}

function markHoldCardClaimed(token, rowIndex, setClaimed) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const holdSheet = ensureHoldCardsSheet();
  const r = Number(rowIndex);
  const nowStr = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');
  holdSheet.getRange(r, 7).setValue(setClaimed ? `ĐÃ TRẢ THẺ TỒN (${nowStr})` : 'ĐANG TỒN');
  SpreadsheetApp.flush();
  return {
    success: true,
    message: setClaimed ? 'Đã xác nhận bàn giao thẻ tồn cho sinh viên!' : 'Đã chuyển lại trạng thái Đang tồn thẻ.'
  };
}

function deleteHoldCardItem(token, rowIndex) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const holdSheet = ensureHoldCardsSheet();
  holdSheet.deleteRow(Number(rowIndex));
  SpreadsheetApp.flush();
  return { success: true, message: 'Đã xóa MSSV khỏi danh sách tồn thẻ.' };
}

/**
 * ============================================================================
 * 1. ĐĂNG NHẬP & PHÂN QUYỀN
 * ============================================================================
 */

function loginSystem(payload) {
  const loginType = payload.loginType;
  const cache = CacheService.getScriptCache();

  if (loginType === 'STAFF_ADMIN') {
    const username = String(payload.username || '').trim().toLowerCase();
    const password = String(payload.password || '').trim();
    if (!username || !password) {
      return { success: false, message: 'Vui lòng nhập đầy đủ tài khoản và mật khẩu.' };
    }

    const authSheet = ensureAuthSheet();
    const rows = authSheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const u = String(rows[i][0] || '').trim().toLowerCase();
      const p = String(rows[i][1] || '').trim();
      const fullName = String(rows[i][2] || '').trim();
      const role = String(rows[i][3] || '').trim().toUpperCase();
      const status = String(rows[i][4] || 'ACTIVE').trim().toUpperCase();

      if (u === username && p === password) {
        if (status !== 'ACTIVE') {
          return { success: false, message: 'Tài khoản này đã bị tạm khóa.' };
        }
        const token = Utilities.getUuid();
        const sessionObj = { role: role, username: u, fullName: fullName };
        cache.put('SESSION_' + token, JSON.stringify(sessionObj), 21600);
        return { success: true, token: token, user: sessionObj };
      }
    }
    return { success: false, message: 'Sai tài khoản hoặc mật khẩu quản trị/chuyên viên.' };
  }

  if (loginType === 'STUDENT') {
    const mssvInput = normalizeMSSV(payload.mssv);
    const emailInput = String(payload.email || '').trim().toLowerCase();
    if (!mssvInput || !emailInput) {
      return { success: false, message: 'Vui lòng nhập Mã số sinh viên và Email đã đăng ký.' };
    }

    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
    const lastRow = sheet.getLastRow();
    if (lastRow < CONFIG.START_DATA_ROW) {
      return { success: false, message: 'Danh sách chưa có dữ liệu.' };
    }

    const data = sheet.getRange(CONFIG.START_DATA_ROW, 1, lastRow - CONFIG.START_DATA_ROW + 1, COL.EMAIL3).getValues();
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (normalizeMSSV(row[COL.MSSV - 1]) === mssvInput) {
        const e1 = String(row[COL.EMAIL1 - 1] || '').trim().toLowerCase();
        const e2 = String(row[COL.EMAIL2 - 1] || '').trim().toLowerCase();
        const e3 = String(row[COL.EMAIL3 - 1] || '').trim().toLowerCase();

        if (emailInput === e1 || emailInput === e2 || emailInput === e3) {
          const token = Utilities.getUuid();
          const sessionObj = {
            role: 'STUDENT',
            mssv: String(row[COL.MSSV - 1]).trim(),
            fullName: String(row[COL.HO_TEN - 1] || '').trim(),
            email: emailInput
          };
          cache.put('SESSION_' + token, JSON.stringify(sessionObj), 21600);
          return { success: true, token: token, user: sessionObj };
        }
      }
    }
    return {
      success: false,
      message: 'MSSV và Email không khớp hồ sơ. Nếu bạn chưa có tên, hãy chọn tab "Đăng ký thẻ mới".'
    };
  }

  return { success: false, message: 'Phương thức đăng nhập không hợp lệ.' };
}

function verifySession(token, allowedRoles) {
  if (!token) throw new Error('Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.');
  const raw = CacheService.getScriptCache().get('SESSION_' + token);
  if (!raw) throw new Error('Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.');
  const session = JSON.parse(raw);
  if (allowedRoles && !allowedRoles.includes(session.role)) {
    throw new Error('Bạn không có quyền thực hiện chức năng này.');
  }
  return session;
}

/**
 * ============================================================================
 * 2. TỔNG HỢP DỮ LIỆU QUẢN LÝ HỒ SƠ, THẺ TỒN, THU PHÍ & THÔNG BÁO NHẬN THẺ
 * ============================================================================
 */

function extractDriveFileId(url) {
  const s = String(url || '').trim();
  const match = s.match(/[-\w]{25,}/);
  return match ? match[0] : '';
}

function mapRowToStudentObj(row, rowIndex, activeHoldMap) {
  const linkAnh = String(row[COL.LINK_ANH - 1] || '').trim();
  const fileId = extractDriveFileId(linkAnh);
  const t1 = String(row[COL.T1 - 1] || '').trim();
  const cp = String(row[COL.CP - 1] || '').trim();
  const mssv = String(row[COL.MSSV - 1] || '').trim();
  const normMssv = normalizeMSSV(mssv);
  const mailLog = String(row[COL.MAIL_LOG - 1] || '').trim();
  const feeLog = String(row[COL.FEE_PAID - 1] || '').trim();
  const isPaid = feeLog.toUpperCase().includes('ĐÃ THU');

  const holdInfo = (activeHoldMap && normMssv && activeHoldMap[normMssv]) ? activeHoldMap[normMssv] : null;

  let progressStage = 'WAITING_PRINT';
  let progressLabel = 'Đang làm thẻ';
  if (cp.toUpperCase().includes('ĐÃ TRẢ') || cp.toUpperCase().includes('ĐÃ NHẬN')) {
    progressStage = 'DELIVERED';
    progressLabel = cp;
  } else if (t1.toUpperCase().includes('THẺ TỒN') || (holdInfo && t1.toUpperCase().startsWith('CHỜ DUYỆT'))) {
    progressStage = 'OLD_CARD';
    progressLabel = holdInfo && holdInfo.maTheTon
      ? `Thẻ đang tồn (${holdInfo.maTheTon})`
      : (t1 || 'Thẻ đang tồn');
  } else if (t1.toUpperCase().includes('ĐÃ IN') || t1.toUpperCase().includes('ĐÃ CÓ THẺ')) {
    progressStage = 'PRINTED';
    progressLabel = 'Đã có thẻ • Chờ nhận';
  } else if (t1.toUpperCase().includes('CHỜ DUYỆT')) {
    progressStage = 'PENDING_APPROVAL';
    progressLabel = 'Chờ duyệt hồ sơ';
  }

  return {
    rowIndex: rowIndex,
    t1: t1,
    cp: cp,
    stt: row[COL.STT - 1] || '',
    mssv: mssv,
    hoTen: String(row[COL.HO_TEN - 1] || '').trim(),
    ngaySinh: row[COL.NGAY_SINH - 1] instanceof Date
      ? Utilities.formatDate(row[COL.NGAY_SINH - 1], 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy')
      : String(row[COL.NGAY_SINH - 1] || '').trim(),
    phong: String(row[COL.PHONG - 1] || '').trim(),
    nganh: String(row[COL.NGANH - 1] || '').trim(),
    maThe: String(row[COL.MA_THE - 1] || '').trim(),
    mddGoc: String(row[COL.MDD_GOC - 1] || '').trim(),
    linkAnh: linkAnh,
    thumbUrl: fileId ? 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w300' : '',
    theXe: String(row[COL.THE_XE - 1] || '').trim(),
    email1: String(row[COL.EMAIL1 - 1] || '').trim(),
    email2: String(row[COL.EMAIL2 - 1] || '').trim(),
    email3: String(row[COL.EMAIL3 - 1] || '').trim(),
    mailLog: mailLog,
    feeLog: feeLog,
    isPaid: isPaid,
    isHoldMatch: Boolean(holdInfo) || progressStage === 'OLD_CARD',
    holdCardCode: holdInfo ? (holdInfo.maTheTon || '') : '',
    holdCardNote: holdInfo ? (holdInfo.note || '') : '',
    progressStage: progressStage,
    progressLabel: progressLabel
  };
}

function getExpensesListInternal() {
  const expSheet = ensureExpenseSheet();
  const lastRow = expSheet.getLastRow();
  const expenses = [];
  let totalExpense = 0;

  if (lastRow >= 2) {
    const raw = expSheet.getRange(2, 1, lastRow - 1, 9).getValues();
    raw.forEach((r, idx) => {
      const code = String(r[0] || '').trim();
      const item = String(r[2] || '').trim();
      if (!code && !item) return;

      const qty = Number(r[4]) || 0;
      const unitPrice = Number(r[5]) || 0;
      const amount = Number(r[6]) || (qty * unitPrice);
      totalExpense += amount;

      expenses.push({
        rowIndex: idx + 2,
        code: code,
        date: r[1] instanceof Date ? Utilities.formatDate(r[1], 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy') : String(r[1] || ''),
        category: item,
        detail: String(r[3] || ''),
        qty: qty,
        unitPrice: unitPrice,
        amount: amount,
        recorder: String(r[7] || ''),
        note: String(r[8] || '')
      });
    });
  }
  return { expenses, totalExpense };
}

function getStaffDashboardData(token) {
  const session = verifySession(token, ['ADMIN', 'STAFF']);
  initAllSystemSheets();

  const mailSettings = getMailSettingsInternal();
  const holdData = getHoldCardsInternal_();
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  const lastRow = sheet.getLastRow();
  const allStudents = [];

  let stats = {
    total: 0,
    pendingApproval: 0,
    waitingPrint: 0,
    readyForPickup: 0,
    readyUnmailed: 0,
    mailed: 0,
    delivered: 0,
    oldCard: 0,
    holdInventoryActive: Object.keys(holdData.activeMap).length,
    paidCount: 0,
    unpaidCount: 0,
    totalRevenue: 0,
    expectedUnpaidRevenue: 0,
    totalExpense: 0,
    netBalance: 0
  };

  if (lastRow >= CONFIG.START_DATA_ROW) {
    const raw = sheet.getRange(CONFIG.START_DATA_ROW, 1, lastRow - CONFIG.START_DATA_ROW + 1, COL.FEE_PAID).getValues();
    raw.forEach((row, idx) => {
      const mssv = String(row[COL.MSSV - 1] || '').trim();
      const hoTen = String(row[COL.HO_TEN - 1] || '').trim();
      if (!mssv && !hoTen) return;

      const obj = mapRowToStudentObj(row, CONFIG.START_DATA_ROW + idx, holdData.activeMap);
      allStudents.push(obj);

      const isMailed = obj.mailLog.toUpperCase().startsWith('ĐÃ GỬI');
      stats.total++;
      if (obj.progressStage === 'PENDING_APPROVAL') stats.pendingApproval++;
      if (obj.progressStage === 'WAITING_PRINT') stats.waitingPrint++;
      if (obj.progressStage === 'PRINTED') {
        stats.readyForPickup++;
        if (!isMailed) stats.readyUnmailed++;
      }
      if (obj.progressStage === 'DELIVERED') stats.delivered++;
      if (obj.progressStage === 'OLD_CARD') stats.oldCard++;
      if (isMailed) stats.mailed++;

      if (obj.isPaid) stats.paidCount++;
      else stats.unpaidCount++;
    });
  }

  const expData = getExpensesListInternal();
  stats.totalRevenue = stats.paidCount * CONFIG.CARD_FEE;
  stats.expectedUnpaidRevenue = stats.unpaidCount * CONFIG.CARD_FEE;
  stats.totalExpense = expData.totalExpense;
  stats.netBalance = stats.totalRevenue - stats.totalExpense;

  return {
    user: session,
    cardFee: CONFIG.CARD_FEE,
    ktxName: mailSettings.ktxName || CONFIG.KTX_NAME,
    pickupLocation: mailSettings.pickupLocation || CONFIG.PICKUP_LOCATION,
    pickupHours: mailSettings.pickupHours || CONFIG.PICKUP_HOURS,
    mailSettings: mailSettings,
    holdCards: holdData.list,
    printSheetRemoved: true,
    quota: MailApp.getRemainingDailyQuota(),
    stats: stats,
    students: allStudents,
    expenses: expData.expenses
  };
}

function getStudentPortalData(token) {
  const session = verifySession(token, ['STUDENT']);
  ensureExtraColumns();
  const mailSettings = getMailSettingsInternal();
  const holdData = getHoldCardsInternal_();
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  const lastRow = sheet.getLastRow();

  const records = [];
  if (lastRow >= CONFIG.START_DATA_ROW) {
    const raw = sheet.getRange(CONFIG.START_DATA_ROW, 1, lastRow - CONFIG.START_DATA_ROW + 1, COL.FEE_PAID).getValues();
    raw.forEach((row, idx) => {
      if (normalizeMSSV(row[COL.MSSV - 1]) === normalizeMSSV(session.mssv)) {
        records.push(mapRowToStudentObj(row, CONFIG.START_DATA_ROW + idx, holdData.activeMap));
      }
    });
  }

  return {
    user: session,
    cardFee: CONFIG.CARD_FEE,
    ktxName: mailSettings.ktxName || CONFIG.KTX_NAME,
    pickupLocation: mailSettings.pickupLocation || CONFIG.PICKUP_LOCATION,
    pickupHours: mailSettings.pickupHours || CONFIG.PICKUP_HOURS,
    records: records
  };
}

/**
 * ============================================================================
 * 3. CẬP NHẬT TRẠNG THÁI HÀNG LOẠT, ĐÃ THANH TOÁN HÀNG LOẠT & SỔ CHI PHÍ
 * ============================================================================
 */

function applyStageToRowInternal(sheet, rowIndex, newStatus, nowStr) {
  if (newStatus === 'DELIVERED') {
    sheet.getRange(rowIndex, COL.CP).setValue('ĐÃ TRẢ THẺ (' + nowStr + ')');
    const curT1 = String(sheet.getRange(rowIndex, COL.T1).getValue() || '').trim();
    if (!curT1 || curT1.startsWith('CHỜ DUYỆT') || curT1 === 'CHỜ IN') {
      sheet.getRange(rowIndex, COL.T1).setValue('ĐÃ IN THẺ');
    }
  } else if (newStatus === 'PRINTED') {
    sheet.getRange(rowIndex, COL.T1).setValue('ĐÃ IN THẺ');
    sheet.getRange(rowIndex, COL.CP).clearContent();
  } else if (newStatus === 'WAITING_PRINT') {
    sheet.getRange(rowIndex, COL.T1).setValue('CHỜ IN');
    sheet.getRange(rowIndex, COL.CP).clearContent();
  } else if (newStatus === 'PENDING_APPROVAL') {
    sheet.getRange(rowIndex, COL.T1).setValue('CHỜ DUYỆT');
    sheet.getRange(rowIndex, COL.CP).clearContent();
  } else if (newStatus === 'OLD_CARD') {
    sheet.getRange(rowIndex, COL.T1).setValue('THẺ TỒN');
    sheet.getRange(rowIndex, COL.CP).clearContent();
  }
}

function updateCardProgress(token, rowIndex, newStatus) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  const nowStr = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');
  applyStageToRowInternal(sheet, Number(rowIndex), newStatus, nowStr);
  SpreadsheetApp.flush();
  return { success: true, message: 'Đã cập nhật trạng thái hồ sơ thẻ!' };
}

function batchUpdateCardProgress(token, rowIndexes, newStatus) {
  verifySession(token, ['ADMIN', 'STAFF']);
  if (!Array.isArray(rowIndexes) || rowIndexes.length === 0) {
    return { success: false, message: 'Chưa chọn hồ sơ nào để cập nhật.' };
  }
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  const nowStr = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');
  let count = 0;

  rowIndexes.forEach(rIdx => {
    const r = Number(rIdx);
    if (r >= CONFIG.START_DATA_ROW) {
      applyStageToRowInternal(sheet, r, newStatus, nowStr);
      count++;
    }
  });

  SpreadsheetApp.flush();
  return { success: true, message: `Đã cập nhật trạng thái cho ${count} hồ sơ đã chọn!` };
}

function toggleCardFeeStatus(token, rowIndex, setPaid) {
  const session = verifySession(token, ['ADMIN', 'STAFF']);
  ensureExtraColumns();
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);

  if (setPaid) {
    const nowStr = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm');
    sheet.getRange(Number(rowIndex), COL.FEE_PAID).setValue(`ĐÃ THU 30.000đ (${nowStr} - ${session.fullName})`);
  } else {
    sheet.getRange(Number(rowIndex), COL.FEE_PAID).clearContent();
  }

  SpreadsheetApp.flush();
  return {
    success: true,
    message: setPaid ? 'Đã ghi nhận thu 30.000đ lệ phí làm thẻ!' : 'Đã hoàn tác trạng thái thu lệ phí.'
  };
}

function batchToggleCardFeeStatus(token, rowIndexes, setPaid) {
  const session = verifySession(token, ['ADMIN', 'STAFF']);
  if (!Array.isArray(rowIndexes) || rowIndexes.length === 0) {
    return { success: false, message: 'Chưa tích chọn sinh viên nào.' };
  }
  ensureExtraColumns();
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  const nowStr = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm');
  let count = 0;

  rowIndexes.forEach(rIdx => {
    const r = Number(rIdx);
    if (r >= CONFIG.START_DATA_ROW) {
      if (setPaid) {
        sheet.getRange(r, COL.FEE_PAID).setValue(`ĐÃ THU 30.000đ (${nowStr} - ${session.fullName})`);
      } else {
        sheet.getRange(r, COL.FEE_PAID).clearContent();
      }
      count++;
    }
  });

  SpreadsheetApp.flush();
  return {
    success: true,
    message: setPaid
      ? `Đã đánh dấu Đã thanh toán 30.000đ cho ${count} sinh viên!`
      : `Đã hoàn tác trạng thái thanh toán cho ${count} sinh viên.`
  };
}

function updateStudentRecord(token, rowIndex, formData) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const r = Number(rowIndex);
  if (!r || r < CONFIG.START_DATA_ROW) {
    throw new Error('Dòng dữ liệu không hợp lệ.');
  }

  const hoTen = String(formData.hoTen || '').trim();
  const mssv = String(formData.mssv || '').trim();
  const phong = String(formData.phong || '').trim().toUpperCase();
  if (!hoTen || !mssv || !phong) {
    throw new Error('Họ tên, MSSV và Phòng nội trú không được để trống.');
  }

  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);

  sheet.getRange(r, COL.MSSV).setValue(mssv);
  sheet.getRange(r, COL.HO_TEN).setValue(hoTen);
  sheet.getRange(r, COL.NGAY_SINH).setValue(String(formData.ngaySinh || '').trim());
  sheet.getRange(r, COL.PHONG).setValue(phong);
  sheet.getRange(r, COL.NGANH).setValue(String(formData.nganh || '').trim());
  if (formData.maThe !== undefined) {
    sheet.getRange(r, COL.MA_THE).setValue(String(formData.maThe || '').trim().toUpperCase());
  }
  sheet.getRange(r, COL.THE_XE).setValue(String(formData.theXe || '').trim().toUpperCase());
  sheet.getRange(r, COL.EMAIL1).setValue(String(formData.email1 || '').trim());
  if (formData.email2 !== undefined) {
    sheet.getRange(r, COL.EMAIL2).setValue(String(formData.email2 || '').trim());
  }
  sheet.getRange(r, COL.EMAIL3).setValue(String(formData.email3 || '').trim());

  SpreadsheetApp.flush();
  return { success: true, message: `Đã lưu thông tin hồ sơ của ${hoTen}!` };
}

function addOperatingExpense(token, expData) {
  const session = verifySession(token, ['ADMIN', 'STAFF']);
  const expSheet = ensureExpenseSheet();

  const category = String(expData.category || '').trim();
  const detail = String(expData.detail || '').trim();
  const qty = Number(expData.qty) || 1;
  const unitPrice = Number(expData.unitPrice) || 0;
  const note = String(expData.note || '').trim();
  const dateStr = expData.date
    ? String(expData.date).trim()
    : Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');

  if (!category || unitPrice <= 0) {
    throw new Error('Vui lòng chọn hạng mục và nhập đơn giá hợp lệ (> 0).');
  }

  const amount = qty * unitPrice;
  const nextNum = expSheet.getLastRow();
  const code = 'CP' + String(nextNum).padStart(3, '0');

  expSheet.appendRow([
    code,
    dateStr,
    category,
    detail,
    qty,
    unitPrice,
    amount,
    session.fullName,
    note
  ]);
  SpreadsheetApp.flush();
  return { success: true, message: `Đã ghi nhận khoản chi "${category}" (${amount.toLocaleString('vi-VN')}đ).` };
}

function deleteOperatingExpense(token, rowIndex) {
  verifySession(token, ['ADMIN']);
  const expSheet = ensureExpenseSheet();
  expSheet.deleteRow(Number(rowIndex));
  SpreadsheetApp.flush();
  return { success: true, message: 'Đã xóa khoản chi phí vận hành.' };
}

function deleteStudentRecord(token, rowIndex) {
  verifySession(token, ['ADMIN']);
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  sheet.deleteRow(Number(rowIndex));
  SpreadsheetApp.flush();
  return { success: true, message: 'Đã xóa hồ sơ khỏi danh sách.' };
}

/**
 * ============================================================================
 * 4. UPLOAD ẢNH DRIVE & TIẾP NHẬN YÊU CẦU LÀM THẺ MỚI (CÓ KIỂM TRA THẺ TỒN)
 * ============================================================================
 */

function getOrCreatePhotoFolder() {
  const folders = DriveApp.getFoldersByName(CONFIG.PHOTO_FOLDER_NAME);
  if (folders.hasNext()) return folders.next();
  const folder = DriveApp.createFolder(CONFIG.PHOTO_FOLDER_NAME);
  folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return folder;
}

function uploadAndAttachPhoto(token, rowIndex, base64Data) {
  const session = verifySession(token, ['ADMIN', 'STAFF', 'STUDENT']);
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  const r = Number(rowIndex);

  const rowMssv = String(sheet.getRange(r, COL.MSSV).getValue() || '').trim();
  const rowName = String(sheet.getRange(r, COL.HO_TEN).getValue() || '').trim();

  if (session.role === 'STUDENT' && normalizeMSSV(rowMssv) !== normalizeMSSV(session.mssv)) {
    throw new Error('Bạn chỉ được phép cập nhật ảnh cho hồ sơ của chính mình.');
  }

  const parts = String(base64Data || '').split(',');
  if (parts.length < 2) throw new Error('Dữ liệu hình ảnh không hợp lệ.');

  const mimeMatch = parts[0].match(/:(.*?);/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bytes = Utilities.base64Decode(parts[1]);
  const blob = Utilities.newBlob(bytes, mimeType, `${rowMssv}_${rowName || 'SV'}_${Date.now()}.jpg`);

  const folder = getOrCreatePhotoFolder();
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  const driveUrl = `https://drive.google.com/file/d/${file.getId()}/view?usp=sharing`;
  sheet.getRange(r, COL.LINK_ANH).setValue(driveUrl);
  SpreadsheetApp.flush();

  return {
    success: true,
    driveUrl: driveUrl,
    message: 'Đã tải ảnh lên Google Drive và cập nhật vào hồ sơ!'
  };
}

function updatePhotoLinkDirect(token, rowIndex, newLink) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  sheet.getRange(Number(rowIndex), COL.LINK_ANH).setValue(String(newLink || '').trim());
  SpreadsheetApp.flush();
  return { success: true, message: 'Đã cập nhật đường dẫn ảnh thành công!' };
}

function submitNewCardRequest(token, formData) {
  let role = 'GUEST_STUDENT';
  if (token) {
    try {
      role = verifySession(token, ['ADMIN', 'STAFF', 'STUDENT']).role;
    } catch (e) {
      role = 'GUEST_STUDENT';
    }
  }

  const hoTen = String(formData.hoTen || '').trim();
  const mssv = String(formData.mssv || '').trim();
  const ngaySinh = String(formData.ngaySinh || '').trim();
  const phong = String(formData.phong || '').trim().toUpperCase();
  const nganh = String(formData.nganh || '').trim();
  const theXe = String(formData.theXe || '').trim().toUpperCase();
  const email1 = String(formData.email1 || '').trim();
  const email2 = String(formData.email2 || '').trim();
  const email3 = String(formData.email3 || '').trim();
  const lyDo = String(formData.lyDo || 'Cấp thẻ mới').trim();

  if (!hoTen || !mssv || !phong || (!email1 && !email2 && !email3)) {
    return { success: false, message: 'Vui lòng điền đầy đủ Họ tên, MSSV, Phòng và ít nhất 1 Email.' };
  }

  ensureExtraColumns();
  const holdCheck = checkHoldCardPublic(mssv);
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  const lastRow = sheet.getLastRow();

  let maxSTT = 0;
  let maxNTM = 0;
  if (lastRow >= CONFIG.START_DATA_ROW) {
    const existing = sheet.getRange(CONFIG.START_DATA_ROW, 1, lastRow - CONFIG.START_DATA_ROW + 1, COL.MA_THE).getValues();
    existing.forEach(r => {
      const sttVal = Number(r[COL.STT - 1]);
      if (!isNaN(sttVal) && sttVal > maxSTT) maxSTT = sttVal;

      const maTheStr = String(r[COL.MA_THE - 1] || '');
      const m = maTheStr.match(/NTM(\d+)/i);
      if (m) {
        const num = parseInt(m[1], 10);
        if (num > maxNTM) maxNTM = num;
      }
    });
  }

  const nextSTT = maxSTT + 1;
  const nextMaThe = (holdCheck.isHold && holdCheck.maTheTon)
    ? holdCheck.maTheTon
    : ('NTM' + String(maxNTM + 1).padStart(3, '0'));
  const mddAuto = 'KTX26' + Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'MMddHHmmss');

  // Nếu MSSV nằm trong Danh sách Tồn thẻ -> Tự động gắn trạng thái "THẺ TỒN"
  let initialStatus;
  if (holdCheck.isHold) {
    initialStatus = holdCheck.maTheTon ? `THẺ TỒN (${holdCheck.maTheTon})` : 'THẺ TỒN';
  } else {
    initialStatus = (role === 'ADMIN' || role === 'STAFF') ? 'CHỜ IN' : `CHỜ DUYỆT (${lyDo})`;
  }

  let driveUrl = String(formData.linkAnh || '').trim();
  if (formData.base64Data) {
    const parts = String(formData.base64Data).split(',');
    if (parts.length >= 2) {
      const mimeMatch = parts[0].match(/:(.*?);/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const bytes = Utilities.base64Decode(parts[1]);
      const blob = Utilities.newBlob(bytes, mimeType, `${mssv}_${hoTen}_${Date.now()}.jpg`);
      const folder = getOrCreatePhotoFolder();
      const file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      driveUrl = `https://drive.google.com/file/d/${file.getId()}/view?usp=sharing`;
    }
  }

  const newRow = new Array(COL.FEE_PAID).fill('');
  newRow[COL.T1 - 1] = initialStatus;
  newRow[COL.TRUNG - 1] = 1;
  newRow[COL.STT - 1] = nextSTT;
  newRow[COL.MSSV - 1] = mssv;
  newRow[COL.HO_TEN - 1] = hoTen;
  newRow[COL.NGAY_SINH - 1] = ngaySinh;
  newRow[COL.PHONG - 1] = phong;
  newRow[COL.NGANH - 1] = nganh;
  newRow[COL.MA_THE - 1] = nextMaThe;
  newRow[COL.MDD_GOC - 1] = mddAuto;
  newRow[COL.COL_L - 1] = 18;
  newRow[COL.LINK_ANH - 1] = driveUrl;
  newRow[COL.THE_XE - 1] = theXe;
  newRow[COL.EMAIL1 - 1] = email1;
  newRow[COL.EMAIL2 - 1] = email2;
  newRow[COL.EMAIL3 - 1] = email3;

  sheet.appendRow(newRow);
  SpreadsheetApp.flush();

  if (holdCheck.isHold) {
    return {
      success: true,
      isHoldDetected: true,
      message: `⚠️ PHÁT HIỆN THẺ ĐANG TỒN: Hồ sơ ${hoTen} (${mssv}) đã được gắn nhãn "THẺ TỒN" (Mã thẻ có sẵn: ${nextMaThe}) để nhận thẻ tại Văn phòng mà không cần làm thẻ trùng!`
    };
  }

  return {
    success: true,
    isHoldDetected: false,
    message: (role === 'ADMIN' || role === 'STAFF')
      ? `Đã thêm hồ sơ ${hoTen} (STT #${nextSTT} • Mã thẻ ${nextMaThe})!`
      : `Đã gửi yêu cầu làm thẻ mới thành công! Mã thẻ dự kiến: ${nextMaThe} (STT #${nextSTT}). Đăng nhập bằng MSSV và Email để theo dõi.`
  };
}

/**
 * ============================================================================
 * 5. KẾT XUẤT MẪU EMAIL TÙY CHỈNH & GỬI THÔNG BÁO (EMAIL 1, 2, 3)
 * ============================================================================
 */

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function replaceMailPlaceholders(templateStr, varsMap, asHtml) {
  let out = String(templateStr ?? '');
  if (asHtml) out = escapeHtml(out);
  Object.keys(varsMap).forEach(tag => {
    const val = asHtml ? escapeHtml(varsMap[tag]) : String(varsMap[tag] ?? '');
    out = out.split('{{' + tag + '}}').join(val);
  });
  if (asHtml) {
    out = out.replace(/\r?\n/g, '<br>');
  }
  return out;
}

function buildRenderedEmailContent(student, settings, webAppUrl) {
  const feeText = student.isPaid ? 'Đã thanh toán 30.000đ' : '30.000đ (Nộp khi nhận thẻ)';
  const vars = {
    HO_TEN: student.hoTen || '',
    MSSV: student.mssv || '',
    NGAY_SINH: student.ngaySinh || '',
    PHONG: student.phong || '',
    NGANH: student.nganh || '',
    MA_THE: student.maThe || '',
    THE_XE: student.theXe || 'Không đăng ký',
    LE_PHI: feeText,
    DIA_DIEM: settings.pickupLocation || CONFIG.PICKUP_LOCATION,
    THOI_GIAN: settings.pickupHours || CONFIG.PICKUP_HOURS,
    TEN_KTX: settings.ktxName || CONFIG.KTX_NAME
  };

  const subject = replaceMailPlaceholders(settings.subjectTemplate, vars, false);
  const bannerSub = replaceMailPlaceholders(settings.bannerSubtitle, vars, true);
  const bannerTitle = replaceMailPlaceholders(settings.bannerTitle, vars, true);
  const greetingHtml = replaceMailPlaceholders(settings.greetingTemplate, vars, true);
  const introHtml = replaceMailPlaceholders(settings.bodyIntroTemplate, vars, true);
  const locHtml = replaceMailPlaceholders(settings.pickupLocation, vars, true);
  const hrsHtml = replaceMailPlaceholders(settings.pickupHours, vars, true);
  const noteHtml = replaceMailPlaceholders(settings.pickupNote, vars, true);
  const closingHtml = replaceMailPlaceholders(settings.closingTemplate, vars, true);
  const actionUrl = settings.portalUrl || webAppUrl;

  const tableHtml = settings.showStudentTable ? `
    <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #f8fafc; border-radius: 8px;">
      <tr><td style="padding: 9px 12px; border: 1px solid #e2e8f0; width: 38%;"><strong>Họ và tên:</strong></td><td style="padding: 9px 12px; border: 1px solid #e2e8f0;">${escapeHtml(student.hoTen)}</td></tr>
      <tr><td style="padding: 9px 12px; border: 1px solid #e2e8f0;"><strong>Mã sinh viên:</strong></td><td style="padding: 9px 12px; border: 1px solid #e2e8f0;">${escapeHtml(student.mssv)}</td></tr>
      <tr><td style="padding: 9px 12px; border: 1px solid #e2e8f0;"><strong>Phòng nội trú:</strong></td><td style="padding: 9px 12px; border: 1px solid #e2e8f0; font-weight: bold; color: #1e40af;">${escapeHtml(student.phong)}</td></tr>
      <tr><td style="padding: 9px 12px; border: 1px solid #e2e8f0;"><strong>Mã thẻ nội trú:</strong></td><td style="padding: 9px 12px; border: 1px solid #e2e8f0; color: #b45309; font-weight: bold;">${escapeHtml(student.maThe)}</td></tr>
      ${student.theXe ? `<tr><td style="padding: 9px 12px; border: 1px solid #e2e8f0;"><strong>Thẻ xe đăng ký:</strong></td><td style="padding: 9px 12px; border: 1px solid #e2e8f0;">${escapeHtml(student.theXe)}</td></tr>` : ''}
      <tr><td style="padding: 9px 12px; border: 1px solid #e2e8f0;"><strong>Lệ phí cấp thẻ:</strong></td><td style="padding: 9px 12px; border: 1px solid #e2e8f0;">${student.isPaid ? '<span style="color:#15803d;font-weight:bold;">Đã thanh toán 30.000đ</span>' : '<span style="color:#b45309;font-weight:bold;">30.000đ (Nộp khi nhận thẻ)</span>'}</td></tr>
    </table>
  ` : '';

  const htmlBody = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; line-height: 1.6; color: #1e293b; max-width: 600px; margin: auto; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #0a2540 0%, #1d4ed8 100%); color: #ffffff; padding: 20px 24px;">
        <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; opacity: 0.85;">${bannerSub}</div>
        <h2 style="margin: 6px 0 0; font-size: 19px;">${bannerTitle}</h2>
      </div>
      <div style="padding: 22px 24px; background: #ffffff;">
        <p style="margin-top: 0; font-weight: 600; color: #0f172a;">${greetingHtml}</p>
        <p>${introHtml}</p>
        ${tableHtml}
        <div style="background: #eff6ff; border-left: 4px solid #2563eb; padding: 12px 16px; border-radius: 6px; margin: 16px 0; font-size: 14px;">
          ${locHtml ? `<div><strong>📍 Địa điểm nhận thẻ:</strong> ${locHtml}</div>` : ''}
          ${hrsHtml ? `<div style="margin-top: 4px;"><strong>🕒 Thời gian làm việc:</strong> ${hrsHtml}</div>` : ''}
          ${noteHtml ? `<div style="margin-top: 4px;"><strong>🪪 Lưu ý:</strong> ${noteHtml}</div>` : ''}
        </div>
        ${actionUrl ? `<p style="margin: 18px 0;"><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:10px 18px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:14px;">Tra cứu Hồ sơ Thẻ Nội Trú</a></p>` : ''}
        <p style="font-size: 13px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 12px; margin-bottom: 0;">
          ${closingHtml}
        </p>
      </div>
    </div>
  `;

  return { subject, htmlBody };
}

function collectSelectedStudentEmails(row, channelOpts) {
  const candidates = [];
  if (channelOpts.useEmail1) candidates.push(row[COL.EMAIL1 - 1]);
  if (channelOpts.useEmail2) candidates.push(row[COL.EMAIL2 - 1]);
  if (channelOpts.useEmail3) candidates.push(row[COL.EMAIL3 - 1]);

  const seen = new Set();
  const valid = [];
  candidates.forEach(raw => {
    String(raw || '').split(/[,;\s]+/).forEach(part => {
      const clean = part.trim();
      const lower = clean.toLowerCase();
      if (clean.includes('@') && clean.includes('.') && !seen.has(lower)) {
        seen.add(lower);
        valid.push(clean);
      }
    });
  });
  return valid;
}

function sendReminderEmail(token, rowIndex, forceResend, customChannelOpts) {
  verifySession(token, ['ADMIN', 'STAFF']);
  ensureExtraColumns();

  const settings = getMailSettingsInternal();
  const channelOpts = {
    useEmail1: customChannelOpts && customChannelOpts.useEmail1 !== undefined ? Boolean(customChannelOpts.useEmail1) : Boolean(settings.useEmail1),
    useEmail2: customChannelOpts && customChannelOpts.useEmail2 !== undefined ? Boolean(customChannelOpts.useEmail2) : Boolean(settings.useEmail2),
    useEmail3: customChannelOpts && customChannelOpts.useEmail3 !== undefined ? Boolean(customChannelOpts.useEmail3) : Boolean(settings.useEmail3),
    autoMarkReady: customChannelOpts && customChannelOpts.autoMarkReady !== undefined ? Boolean(customChannelOpts.autoMarkReady) : true
  };

  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_DATA);
  const r = Number(rowIndex);
  const row = sheet.getRange(r, 1, 1, COL.FEE_PAID).getValues()[0];
  const student = mapRowToStudentObj(row, r, null);

  if (!student.hoTen || !student.mssv) return { success: false, message: 'Thiếu họ tên hoặc MSSV.' };
  if (!forceResend && student.mailLog.toUpperCase().startsWith('ĐÃ GỬI')) {
    return { success: false, skipped: true, message: `${student.hoTen} đã được gửi thông báo trước đó.` };
  }

  const validEmails = collectSelectedStudentEmails(row, channelOpts);
  if (validEmails.length === 0) {
    sheet.getRange(r, COL.MAIL_LOG).setValue('LỖI: Không có Email ở kênh đã chọn');
    return { success: false, message: `${student.hoTen} chưa có địa chỉ email hợp lệ ở kênh nhận đã chọn.` };
  }

  const webAppUrl = ScriptApp.getService().getUrl();
  const rendered = buildRenderedEmailContent(student, settings, webAppUrl);

  const mailPayload = {
    to: validEmails.join(','),
    subject: rendered.subject,
    htmlBody: rendered.htmlBody
  };
  if (settings.senderName) mailPayload.name = settings.senderName;
  if (settings.replyTo && settings.replyTo.includes('@')) mailPayload.replyTo = settings.replyTo;

  try {
    MailApp.sendEmail(mailPayload);
    const ts = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm');
    sheet.getRange(r, COL.MAIL_LOG).setValue(`ĐÃ GỬI (${ts} • ${validEmails.length} mail)`);
    if (channelOpts.autoMarkReady) {
      const curT1 = String(sheet.getRange(r, COL.T1).getValue() || '').trim();
      if (!curT1 || curT1 === 'CHỜ IN' || curT1.startsWith('CHỜ DUYỆT')) {
        sheet.getRange(r, COL.T1).setValue('ĐÃ IN THẺ');
      }
    }
    SpreadsheetApp.flush();
    return {
      success: true,
      recipientCount: validEmails.length,
      message: `Đã gửi thông báo tới ${student.hoTen} (${validEmails.join(', ')})!`
    };
  } catch (err) {
    sheet.getRange(r, COL.MAIL_LOG).setValue(`LỖI GỬI: ${err.message}`);
    SpreadsheetApp.flush();
    return { success: false, message: `Lỗi gửi cho ${student.hoTen}: ${err.message}` };
  }
}

function sendSelectedEmails(token, rowIndexes, forceResend, customChannelOpts) {
  verifySession(token, ['ADMIN', 'STAFF']);
  if (!Array.isArray(rowIndexes) || rowIndexes.length === 0) {
    return { success: false, message: 'Vui lòng tích chọn ít nhất 1 sinh viên để gửi thông báo.' };
  }

  let sentCount = 0;
  let totalAddressCount = 0;
  let skipCount = 0;
  let failCount = 0;

  rowIndexes.forEach(rIdx => {
    const r = Number(rIdx);
    if (r >= CONFIG.START_DATA_ROW) {
      const res = sendReminderEmail(token, r, Boolean(forceResend), customChannelOpts);
      if (res.success) {
        sentCount++;
        totalAddressCount += (res.recipientCount || 1);
      } else if (res.skipped) {
        skipCount++;
      } else {
        failCount++;
      }
    }
  });

  SpreadsheetApp.flush();
  return {
    success: true,
    sentCount: sentCount,
    totalAddressCount: totalAddressCount,
    skipCount: skipCount,
    failCount: failCount,
    message: `Hoàn tất gửi thông báo: Thành công ${sentCount} sinh viên (${totalAddressCount} địa chỉ email)` +
      (skipCount > 0 ? `, Bỏ qua (đã gửi) ${skipCount}` : '') +
      (failCount > 0 ? `, Thiếu/Lỗi email ${failCount}` : '') + '.'
  };
}

function sendTestTemplateEmail(token, testEmail, draftSettings) {
  verifySession(token, ['ADMIN', 'STAFF']);
  const target = String(testEmail || '').trim();
  if (!target.includes('@') || !target.includes('.')) {
    throw new Error('Vui lòng nhập địa chỉ email nhận thử hợp lệ.');
  }

  const mergedSettings = Object.assign({}, getMailSettingsInternal(), draftSettings || {});
  const sampleStudent = {
    hoTen: 'Lăng Thị Ngọc Anh',
    mssv: '52.01.101.002',
    ngaySinh: '09/08/2007',
    phong: 'C005',
    nganh: 'Sư phạm Toán học',
    maThe: 'NTM002',
    theXe: 'S379',
    isPaid: true
  };

  const webAppUrl = ScriptApp.getService().getUrl();
  const rendered = buildRenderedEmailContent(sampleStudent, mergedSettings, webAppUrl);

  const mailPayload = {
    to: target,
    subject: '[EMAIL THỬ MẪU] ' + rendered.subject,
    htmlBody: rendered.htmlBody
  };
  if (mergedSettings.senderName) mailPayload.name = mergedSettings.senderName;
  if (mergedSettings.replyTo && mergedSettings.replyTo.includes('@')) mailPayload.replyTo = mergedSettings.replyTo;

  MailApp.sendEmail(mailPayload);
  return {
    success: true,
    message: `Đã gửi email kiểm tra mẫu tới ${target}!`
  };
}

/**
 * ============================================================================
 * 6. QUẢN TRỊ PHÂN QUYỀN (ADMIN)
 * ============================================================================
 */

function getAuthUsersList(token) {
  verifySession(token, ['ADMIN']);
  const authSheet = ensureAuthSheet();
  const rows = authSheet.getDataRange().getValues();
  const list = [];
  for (let i = 1; i < rows.length; i++) {
    list.push({
      rowIndex: i + 1,
      username: rows[i][0],
      password: rows[i][1],
      fullName: rows[i][2],
      role: rows[i][3],
      status: rows[i][4]
    });
  }
  return list;
}

function addOrUpdateAuthUser(token, userObj) {
  verifySession(token, ['ADMIN']);
  const authSheet = ensureAuthSheet();
  const username = String(userObj.username || '').trim().toLowerCase();
  const password = String(userObj.password || '').trim();
  const fullName = String(userObj.fullName || '').trim();
  const role = String(userObj.role || 'STAFF').trim().toUpperCase();
  const status = String(userObj.status || 'ACTIVE').trim().toUpperCase();

  if (!username || !password || !fullName) {
    throw new Error('Vui lòng nhập đầy đủ Email/Tài khoản, Mật khẩu và Họ tên.');
  }

  if (userObj.rowIndex) {
    authSheet.getRange(Number(userObj.rowIndex), 1, 1, 5).setValues([[username, password, fullName, role, status]]);
  } else {
    authSheet.appendRow([username, password, fullName, role, status]);
  }
  SpreadsheetApp.flush();
  return getAuthUsersList(token);
}

function deleteAuthUser(token, rowIndex) {
  verifySession(token, ['ADMIN']);
  if (Number(rowIndex) <= 2) throw new Error('Không thể xóa tài khoản Admin gốc mặc định.');
  const authSheet = ensureAuthSheet();
  authSheet.deleteRow(Number(rowIndex));
  SpreadsheetApp.flush();
  return getAuthUsersList(token);
}
