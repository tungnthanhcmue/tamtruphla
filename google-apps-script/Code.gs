/**
 * ============================================================================
 * HỆ THỐNG QUẢN LÝ & KÝ ĐIỆN TỬ PHIẾU ĐĂNG KÝ TẠM TRÚ (MẪU CT01)
 * Chuẩn thể thức văn bản hành chính theo Nghị định số 30/2020/NĐ-CP
 * Đơn vị: Ký túc xá Phân hiệu Long An - Trường ĐH Sư phạm TP. Hồ Chí Minh
 * Kiến trúc: Google Apps Script Web App + Google Sheets + Google Docs/Drive + MailApp
 * Phân quyền: ADMIN (Toàn quyền) | STAFF (Chuyên viên) | STUDENT (Sinh viên)
 * Hỗ trợ:
 *   1. Xuất Word (.docx) & PDF chuẩn thể thức Phụ lục I Nghị định 30/2020/NĐ-CP
 *   2. Chữ ký Đại diện Ban Quản lý tại vị trí Chủ hộ tự động căn vừa khít khung
 *   3. Gửi Email mời ký điện tử Mẫu CT01 gồm 2 ô:
 *      - Ô 1: Đăng nhập hệ thống để ký
 *      - Ô 2: Bấm vào ký trực tiếp mã hóa (HMAC-SHA256) không cần đăng nhập
 *   4. Tự động gửi Email thông báo khi hồ sơ Kiểm tra xong hoặc Đăng ký xong
 *   5. Hỗ trợ Quản trị viên (ADMIN) ký thay hồ sơ Mẫu CT01 cho sinh viên (lưu vết Logs)
 *   6. Kho lưu trữ chữ ký điện tử (SavedSignatures & ChuKy_LuuTru) để tái sử dụng cho các đợt về sau
 *   7. Sinh viên đăng nhập bằng Gmail & xác thực mã OTP 6 chữ số (hiệu lực 5 phút, chống dò mã)
 *   8. API Backend JSON RPC (doPost) không lỗi CORS cho Frontend tách 3 file trên GitHub & Cloudflare Pages
 * ============================================================================
 */

const SHEETS = {
  USERS: 'Users',
  STUDENTS: 'Students',
  BATCHES: 'Batches',
  REGISTRATIONS: 'Registrations',
  SAVED_SIGNATURES: 'SavedSignatures',
  CONFIG: 'Config',
  LOGS: 'Logs'
};

const HEAD_VAULT_PREFIX = '__HEAD_BQL__';

const ROLES = {
  ADMIN: 'ADMIN',
  STAFF: 'STAFF',
  STUDENT: 'STUDENT'
};

const REG_STATUS = {
  CHO_KY: 'CHO_KY',                   // Mới tạo, chờ sinh viên kiểm tra & ký điện tử
  DA_GUI: 'DA_GUI',                   // Sinh viên đã ký và gửi, chờ chuyên viên kiểm tra (được thu hồi)
  THU_HOI: 'THU_HOI',                 // Sinh viên thu hồi để chỉnh sửa/ký lại
  YEU_CAU_BO_SUNG: 'YEU_CAU_BO_SUNG', // Chuyên viên trả hồ sơ yêu cầu bổ sung/ký lại
  DU_HO_SO: 'DU_HO_SO',               // Đã kiểm tra xong (Đủ hồ sơ) -> gửi mail báo SV
  DA_DANG_KY: 'DA_DANG_KY'            // Đã đăng ký xong tạm trú -> gửi mail báo SV
};

const SESSION_TTL_SECONDS = 21600; // Cache nhanh 6 giờ
const SIGNED_SESSION_EXP_SECONDS = 7 * 24 * 3600; // Phiên ký HMAC bền vững 7 ngày trên Cloudflare Pages
const OTP_TTL_SECONDS = 300; // Mã OTP 6 số có hiệu lực 5 phút (300 giây)
const OTP_RESEND_COOLDOWN_MS = 30000; // Chống bấm gửi lại liên tục trong 30 giây
const OTP_MAX_ATTEMPTS = 5; // Tối đa 5 lần nhập sai mã OTP

// Ảnh PNG 1x1 đen dùng để kẻ đường ngang nét liền dưới Tiêu ngữ đúng độ dài theo Nghị định 30/2020/NĐ-CP
const SOLID_BLACK_LINE_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAPAAAAAGCAIAAABy/ITBAAAAG0lEQVR4nO3BAQ0AAADCoPdPbQ8HFAAAAMCDARDmAAExdeTPAAAAAElFTkSuQmCC';

// ============================================================================
// 1. WEB APP ENTRY POINT & KHỞI TẠO / NÂNG CẤP HỆ THỐNG TỰ ĐỘNG
// ============================================================================

/**
 * Tự động chạy khi mở file Google Sheets:
 * - Đồng bộ ngay số CCCD trong sheet Students từ Cột K sang Cột E (tịnh tiến cùng 1 hàng, bù đủ 12 chữ số).
 * - Tạo menu thao tác nhanh "📋 Quản lý CT01" ngay trên thanh công cụ Google Sheets.
 */
function onOpen(e) {
  try {
    syncStudentsCccdColKToColE_({ fromSimpleTrigger: true, quiet: true });
  } catch (err) {}
  try {
    SpreadsheetApp.getUi()
      .createMenu('📋 Quản lý CT01')
      .addItem('🔄 Đồng bộ CCCD Cột K → Cột E (đủ 12 số)', 'menuSyncStudentsCccdColKToColE')
      .addItem('💾 Đồng bộ kho chữ ký đã lưu từ hồ sơ cũ', 'menuSyncSavedSignaturesVault')
      .addSeparator()
      .addItem('⚙️ Khởi tạo / Nâng cấp hệ thống CT01', 'setupSystem')
      .addToUi();
  } catch (uiErr) {}
}

/**
 * Tự động chạy tức thì khi người dùng nhập/dán dữ liệu trên Google Sheets:
 * Nếu chỉnh sửa chạm vào Cột K (11) hoặc Cột E (5) của sheet Students, tự động đồng bộ
 * tịnh tiến ngang cùng 1 hàng từ Cột K sang Cột E và chuẩn hóa Text '@' đủ 12 chữ số.
 */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    const sh = e.range.getSheet();
    if (!sh) return;
    if (String(sh.getName() || '').trim().toLowerCase() !== SHEETS.STUDENTS.toLowerCase()) return;
    const cStart = e.range.getColumn();
    const cEnd = cStart + e.range.getNumColumns() - 1;
    if ((cStart <= 11 && cEnd >= 11) || (cStart <= 5 && cEnd >= 5)) {
      try { CacheService.getScriptCache().remove('CCCD_SYNC_RECENT_V1'); } catch (ce) {}
      syncStudentsCccdColKToColE_({ fromSimpleTrigger: true, quiet: true, bypassThrottle: true });
    }
  } catch (err) {}
}

/**
 * Hàm gọi từ Menu Google Sheets hoặc chạy trực tiếp trong Apps Script Editor.
 */
function menuSyncStudentsCccdColKToColE() {
  const res = syncStudentsCccdColKToColE_({ forceAccountSync: true });
  const msg = 'Đồng bộ CCCD sheet Students (Cột K → Cột E, tịnh tiến cùng 1 hàng, chuẩn đủ 12 số) hoàn tất:\n'
    + '- Tổng số hàng dữ liệu kiểm tra: ' + res.totalRows + ' hàng\n'
    + '- Số hàng có CCCD tại Cột K đã tịnh tiến sang Cột E: ' + res.rowsWithColK + ' hàng\n'
    + '- Số ô Cột E được cập nhật / bù thêm số 0 đủ 12 số: ' + res.updatedColE + ' ô\n'
    + '- Số ô Cột E hiện đạt chuẩn đủ 12 chữ số: ' + res.rowsWithColE12 + ' ô';
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(
      'Đã đồng bộ ' + res.rowsWithColK + ' dòng Cột K → Cột E (cập nhật ' + res.updatedColE + ' ô đủ 12 số).',
      'Đồng bộ CCCD 12 số',
      8
    );
  } catch (err) {}
  return msg;
}

function menuSyncSavedSignaturesVault() {
  const res = syncHistoricalSignaturesToVault_({ quiet: false });
  const msg = 'Đã đồng bộ kho chữ ký lưu trữ (SavedSignatures): tổng cộng ' + res.totalSaved + ' chữ ký sinh viên sẵn sàng tái sử dụng (mới lưu thêm ' + res.newlySynced + ' chữ ký).';
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(msg, 'Kho chữ ký đã lưu', 8);
  } catch (err) {}
  return msg;
}

var __REQ_MEMO__ = {
  ts: 0,
  ss: null,
  configMap: null,
  hmacSecret: '',
  subFolders: {},
  sigBlobByFileId: {},
  headSigDims: null
};

function resetRequestMemo_() {
  __REQ_MEMO__.ts = Date.now();
  __REQ_MEMO__.configMap = null;
  __REQ_MEMO__.hmacSecret = '';
}

function getActiveSsFast_() {
  if (!__REQ_MEMO__.ss) {
    __REQ_MEMO__.ss = SpreadsheetApp.getActiveSpreadsheet();
  }
  return __REQ_MEMO__.ss;
}

function invalidateConfigMemo_() {
  __REQ_MEMO__.configMap = null;
  __REQ_MEMO__.hmacSecret = '';
  try {
    CacheService.getScriptCache().remove('HEAD_SIG_DATA_URL_CACHE_V1');
  } catch (e) {}
}

function jsonRpcOutput_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Cổng API JSON RPC (POST text/plain;charset=utf-8 để trình duyệt không bắn OPTIONS preflight CORS)
 * phục vụ Frontend tách 3 file (index.html, style.css, app.js) chạy trên GitHub & Cloudflare Pages.
 */
function doPost(e) {
  resetRequestMemo_();
  try {
    ensureSystemInitialized_();
    const rawBody = (e && e.postData && e.postData.contents) ? String(e.postData.contents) : '';
    if (!rawBody) {
      return jsonRpcOutput_({ ok: false, error: 'Yêu cầu API rỗng (thiếu JSON payload).' });
    }
    const req = JSON.parse(rawBody);
    const action = String(req.action || '').trim();
    const args = Array.isArray(req.args) ? req.args : [];
    const clientOrigin = String(req.clientOrigin || '').trim();

    // Tự động ghi nhận tên miền Cloudflare Pages nếu Admin chưa điền WEB_APP_URL thủ công
    if (clientOrigin && /^https:\/\//i.test(clientOrigin) &&
        !/script\.google\.com|googleusercontent\.com|localhost|127\.0\.0\.1/i.test(clientOrigin)) {
      try {
        const cleanOrigin = clientOrigin.split('?')[0].split('#')[0].replace(/\/+$/, '');
        CacheService.getScriptCache().put('DETECTED_CF_FRONTEND_URL', cleanOrigin, 21600);
      } catch (originErr) {}
    }

    const result = dispatchApiAction_(action, args);
    return jsonRpcOutput_({ ok: true, data: result });
  } catch (err) {
    return jsonRpcOutput_({
      ok: false,
      error: (err && err.message) ? String(err.message) : String(err)
    });
  }
}

function dispatchApiAction_(action, args) {
  const ALLOWED_APIS = {
    apiLogin: apiLogin,
    apiRequestStudentEmailOtp: apiRequestStudentEmailOtp,
    apiVerifyStudentEmailOtp: apiVerifyStudentEmailOtp,
    apiGetSession: apiGetSession,
    apiLogout: apiLogout,
    apiChangePassword: apiChangePassword,
    apiGetDirectSignContext: apiGetDirectSignContext,
    apiSubmitDirectSignature: apiSubmitDirectSignature,
    apiGetMailQuota: apiGetMailQuota,
    apiGenerateDirectSignLink: apiGenerateDirectSignLink,
    apiSendInviteEmails: apiSendInviteEmails,
    apiSyncStudentsCccdColKToColE: apiSyncStudentsCccdColKToColE,
    apiGetStudents: apiGetStudents,
    apiSaveStudent: apiSaveStudent,
    apiDeleteStudent: apiDeleteStudent,
    apiImportStudents: apiImportStudents,
    apiGetUsers: apiGetUsers,
    apiSaveUser: apiSaveUser,
    apiToggleUserStatus: apiToggleUserStatus,
    apiResetPassword: apiResetPassword,
    apiSyncAllStudentAccounts: apiSyncAllStudentAccounts,
    apiGetBatches: apiGetBatches,
    apiCreateBatch: apiCreateBatch,
    apiDeleteBatch: apiDeleteBatch,
    apiGetRegistrations: apiGetRegistrations,
    apiGetSignatureImage: apiGetSignatureImage,
    apiVerifyRegistration: apiVerifyRegistration,
    apiAdminSignOnBehalf: apiAdminSignOnBehalf,
    apiBatchVerifyRegistrations: apiBatchVerifyRegistrations,
    apiMarkBatchRegistered: apiMarkBatchRegistered,
    apiGetStudentPortal: apiGetStudentPortal,
    apiStudentUpdateContact: apiStudentUpdateContact,
    apiStudentSubmitSignature: apiStudentSubmitSignature,
    apiStudentManageSavedSignature: apiStudentManageSavedSignature,
    apiStudentRecallSubmission: apiStudentRecallSubmission,
    apiExportBatch: apiExportBatch,
    apiGetConfig: apiGetConfig,
    apiSaveConfig: apiSaveConfig,
    apiSyncDashboardData: apiSyncDashboardData,
    apiGetLogs: apiGetLogs,
    apiSyncSavedSignatures: apiSyncSavedSignatures,
    apiAdminSaveStudentSignatureTemplate: apiAdminSaveStudentSignatureTemplate,
    apiApplySavedSignaturesToRegistrations: apiApplySavedSignaturesToRegistrations,
    apiManageHeadSignatureVault: apiManageHeadSignatureVault
  };

  if (!Object.prototype.hasOwnProperty.call(ALLOWED_APIS, action)) {
    throw new Error('API không tồn tại hoặc không được phép gọi: ' + action);
  }
  return ALLOWED_APIS[action].apply(null, args || []);
}

function doGet(e) {
  ensureSystemInitialized_();
  const p = (e && e.parameter) ? e.parameter : {};
  if (String(p.action || '') === 'ping') {
    return jsonRpcOutput_({
      ok: true,
      service: 'CT01-GAS-Backend-API',
      version: 'Cloudflare-OTP-V2',
      timestamp: formatDateTime_(new Date())
    });
  }

  const params = {
    mode: String(p.mode || ''),
    signToken: String(p.signToken || ''),
    regId: String(p.regId || ''),
    u: String(p.u || ''),
    email: String(p.email || '')
  };

  // Nếu đã cấu hình tên miền Cloudflare Pages trong WEB_APP_URL mà người dùng mở link /exec cũ,
  // tự động chuyển tiếp kèm tham số sang trang Cloudflare Pages nhanh & mượt.
  const cfg = getConfigMap_();
  const publicUrl = getEffectiveWebAppUrl_(cfg);
  if (publicUrl && !/script\.google\.com/i.test(publicUrl) && (params.signToken || params.mode)) {
    const qs = [];
    Object.keys(params).forEach(function (k) {
      if (params[k]) qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
    });
    const targetUrl = publicUrl + (qs.length ? ((publicUrl.indexOf('?') === -1 ? '?' : '&') + qs.join('&')) : '');
    const redirectHtml = '<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"/>' +
      '<meta http-equiv="refresh" content="0;url=' + htmlEsc_(targetUrl) + '"/>' +
      '<script>window.top.location.replace(' + JSON.stringify(targetUrl) + ');</script></head>' +
      '<body style="font-family:sans-serif;text-align:center;padding:40px;">' +
      '<p>Đang chuyển tới Cổng Đăng ký Tạm trú CT01...</p>' +
      '<p><a href="' + htmlEsc_(targetUrl) + '">Bấm vào đây nếu trình duyệt không tự chuyển</a></p></body></html>';
    return HtmlService.createHtmlOutput(redirectHtml)
      .setTitle('Đang chuyển hướng - Cổng Tạm trú CT01')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }

  // Hỗ trợ song song: nếu trong dự án Apps Script vẫn giữ file Index.html thì hiển thị bình thường;
  // nếu đã xóa Index.html để chạy hoàn toàn trên GitHub + Cloudflare Pages thì trả thông báo API Sẵn sàng.
  try {
    let htmlContent = HtmlService.createHtmlOutputFromFile('Index').getContent();
    const bootScript = '<script>window.__INITIAL_PARAMS__ = ' + JSON.stringify(params) + ';</script>';
    htmlContent = htmlContent.replace('</head>', bootScript + '\n</head>');

    return HtmlService.createHtmlOutput(htmlContent)
      .setTitle('Hệ thống Quản lý & Ký điện tử Phiếu Đăng ký Tạm trú CT01')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (noHtmlErr) {
    return jsonRpcOutput_({
      ok: true,
      service: 'CT01-GAS-Backend-API',
      message: 'Backend Google Apps Script đang hoạt động. Giao diện người dùng được phục vụ từ Cloudflare Pages.'
    });
  }
}

/**
 * Chạy hàm này 1 lần trong Apps Script Editor để khởi tạo hoặc tự động nâng cấp
 * toàn bộ bảng dữ liệu, cột mới, khóa mã hóa HMAC và cấu hình chuẩn Nghị định 30.
 */
function setupSystem() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schemas = {};
  schemas[SHEETS.USERS] = [
    'Username', 'PasswordHash', 'FullName', 'Role', 'StudentId', 'Status', 'CreatedAt', 'LastLogin'
  ];
  schemas[SHEETS.STUDENTS] = [
    'StudentId', 'FullName', 'Dob', 'Gender', 'Cccd', 'Phone', 'Email', 'Room', 'Note', 'UpdatedAt'
  ];
  schemas[SHEETS.BATCHES] = [
    'BatchId', 'BatchName', 'CreatedBy', 'CreatedAt', 'TotalStudents', 'Status',
    'WordFileId', 'WordUrl', 'PdfZipFileId', 'PdfZipUrl', 'PdfFolderId', 'PdfFolderUrl', 'Note'
  ];
  schemas[SHEETS.REGISTRATIONS] = [
    'RegId', 'BatchId', 'StudentId', 'FullName', 'Dob', 'Gender', 'Cccd', 'Phone', 'Email',
    'Status', 'SignatureFileId', 'SignatureDataUrl', 'SignedAt', 'SubmittedAt', 'RecalledAt',
    'CheckedBy', 'CheckedAt', 'StaffNote', 'PdfFileId', 'PdfUrl', 'UpdatedAt',
    'SignToken', 'InviteSentAt', 'RegisteredBy', 'RegisteredAt', 'LastMailType'
  ];
  schemas[SHEETS.SAVED_SIGNATURES] = [
    'Cccd', 'StudentId', 'FullName', 'SignatureFileId', 'SignatureDataUrl', 'SavedSource', 'UpdatedBy', 'UpdatedAt'
  ];
  schemas[SHEETS.CONFIG] = ['Key', 'Value', 'Description'];
  schemas[SHEETS.LOGS] = ['Timestamp', 'Username', 'Role', 'Action', 'Target', 'Detail'];

  Object.keys(schemas).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    const expectedHeaders = schemas[name];
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
      sh.getRange(1, 1, 1, expectedHeaders.length)
        .setFontWeight('bold')
        .setBackground('#1e3a8a')
        .setFontColor('#ffffff');
      sh.setFrozenRows(1);
    } else {
      // Tự động bổ sung cột còn thiếu nếu nâng cấp từ phiên bản cũ
      const lastCol = Math.max(1, sh.getLastColumn());
      const curHeaders = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
      expectedHeaders.forEach(function (colName) {
        if (curHeaders.indexOf(colName) === -1) {
          const nextCol = sh.getLastColumn() + 1;
          sh.getRange(1, nextCol).setValue(colName)
            .setFontWeight('bold')
            .setBackground('#1e3a8a')
            .setFontColor('#ffffff');
          curHeaders.push(colName);
        }
      });
    }
  });

  const configSheet = ss.getSheetByName(SHEETS.CONFIG);
  const existingKeys = configSheet.getLastRow() > 1
    ? configSheet.getRange(2, 1, configSheet.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); })
    : [];

  let rootFolderId = '';
  if (existingKeys.indexOf('DRIVE_ROOT_FOLDER_ID') === -1) {
    const folder = DriveApp.createFolder('KTX_LongAn_TamTru_CT01');
    rootFolderId = folder.getId();
  }

  let webAppUrl = '';
  try {
    const detectedUrl = normalizePublicWebAppUrl_(ScriptApp.getService().getUrl() || '');
    // Không lưu URL /dev (chỉ dành cho người sửa code, sẽ bắt sinh viên đăng nhập & đòi quyền)
    if (detectedUrl && !/\/dev(\?|$)/i.test(detectedUrl)) {
      webAppUrl = detectedUrl;
    }
  } catch (e) {}

  const randomSecret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');

  const defaultConfigs = [
    ['MAU_VAN_BAN_HEADER', 'Mẫu CT01 ban hành kèm theo Thông tư số 116/2026/TT-BCA ngày 29 tháng 6 năm 2026 của Bộ trưởng Bộ Công an', 'Dòng ghi chú mẫu văn bản phía trên Quốc hiệu'],
    ['CO_QUAN_CONG_AN', 'Công an phường Khánh Hậu', 'Cơ quan Công an tiếp nhận tờ khai (mục Kính gửi)'],
    ['NOI_DUNG_DE_NGHI', 'Đăng ký tạm trú tại Ký túc xá Phân hiệu Trường Đại học Sư phạm Thành phố Hồ Chí Minh tại Long An, Số 934 Quốc lộ 1, phường Khánh Hậu, tỉnh Tây Ninh.', 'Nội dung đề nghị mục 10 trên Mẫu CT01'],
    ['DIA_DANH', 'Tây Ninh', 'Địa danh hành chính ghi ngày tháng năm ký (theo Nghị định 30/2020/NĐ-CP)'],
    ['TEN_DON_VI', 'Ký túc xá Phân hiệu Long An - Trường ĐH Sư phạm TP.HCM', 'Tên đơn vị hiển thị trên giao diện và Email'],
    ['TEN_CHU_HO', '', 'Họ và tên Đại diện Ban Quản lý (ký tại vị trí Chủ hộ và hiển thị mục 7)'],
    ['CHUC_VU_CHU_HO', '', 'Tư cách hiển thị dưới Ý kiến chủ hộ (để trống theo mẫu chuẩn)'],
    ['SO_DDCN_CHU_HO', '', 'Số định danh cá nhân của Đại diện BQL / Chủ hộ (12 số, mục 9)'],
    ['QUAN_HE_CHU_HO', '', 'Mối quan hệ với chủ hộ (để trống trên Mẫu CT01)'],
    ['Y_KIEN_CHU_HO', '', 'Nội dung ý kiến tại ô Ý KIẾN CỦA CHỦ HỘ (để trống)'],
    ['CHU_KY_CHU_HO_FILE_ID', '', 'ID ảnh PNG chữ ký Đại diện Ban Quản lý (nền trong suốt) trên Google Drive'],
    ['CHU_KY_CHU_HO_DATA_URL', '', 'Ảnh chữ ký Đại diện Ban Quản lý dạng Base64 PNG để hiển thị nhanh'],
    ['DRIVE_ROOT_FOLDER_ID', rootFolderId, 'ID thư mục gốc trên Google Drive lưu chữ ký, Word tổng và PDF'],
    ['ALLOW_STUDENT_EDIT_CONTACT', 'TRUE', 'Cho phép sinh viên tự cập nhật SĐT và Email khi kiểm tra thông tin (TRUE/FALSE)'],
    ['WEB_APP_URL', webAppUrl, 'Đường dẫn Web App dùng trong Email mời ký điện tử (để trống sẽ tự nhận diện)'],
    ['AUTO_EMAIL_ON_CREATE', 'TRUE', 'Mặc định gửi email mời ký khi tạo đợt hồ sơ mới (TRUE/FALSE)'],
    ['AUTO_EMAIL_ON_SIGNED', 'TRUE', 'Tự động gửi email xác nhận cho sinh viên ngay sau khi ký điện tử thành công (TRUE/FALSE)'],
    ['AUTO_EMAIL_ON_CHECKED', 'TRUE', 'Tự động gửi email báo sinh viên khi hồ sơ ở trạng thái Kiểm tra xong (TRUE/FALSE)'],
    ['AUTO_EMAIL_ON_REGISTERED', 'TRUE', 'Tự động gửi email báo sinh viên khi hồ sơ ở trạng thái Đăng ký xong (TRUE/FALSE)'],
    ['SIGN_TOKEN_EXP_DAYS', '30', 'Số ngày hiệu lực của liên kết ký trực tiếp mã hóa không cần đăng nhập'],
    ['SIGN_HMAC_SECRET', randomSecret, 'Khóa bí mật HMAC-SHA256 dùng mã hóa liên kết ký trực tiếp (không chia sẻ)']
  ];

  defaultConfigs.forEach(function (cfg) {
    if (existingKeys.indexOf(cfg[0]) === -1) {
      configSheet.appendRow(cfg);
    }
  });

  const userSheet = ss.getSheetByName(SHEETS.USERS);
  if (userSheet.getLastRow() <= 1) {
    const now = formatDateTime_(new Date());
    userSheet.appendRow(['admin', sha256_('Admin@123'), 'Quản trị viên KTX Long An', ROLES.ADMIN, '', 'ACTIVE', now, '']);
    userSheet.appendRow(['chuyenvien', sha256_('Staff@123'), 'Chuyên viên Quản lý Hồ sơ', ROLES.STAFF, '', 'ACTIVE', now, '']);
  }

  ['Sheet1', 'Trang tính1'].forEach(function (defName) {
    const sh = ss.getSheetByName(defName);
    if (sh && ss.getSheets().length > 1 && sh.getLastRow() === 0) {
      ss.deleteSheet(sh);
    }
  });

  // Định dạng sẵn cột CCCD / Username dạng Văn bản thuần '@' để không bao giờ bị mất số 0 ở đầu
  try {
    const stuSh = getStudentsSheet_(ss);
    if (stuSh && stuSh.getMaxRows() >= 2) {
      stuSh.getRange(2, 5, stuSh.getMaxRows() - 1, 1).setNumberFormat('@');
    }
    const regSh = ss.getSheetByName(SHEETS.REGISTRATIONS);
    if (regSh && regSh.getMaxRows() >= 2) {
      regSh.getRange(2, 7, regSh.getMaxRows() - 1, 1).setNumberFormat('@');
    }
    const usrSh = ss.getSheetByName(SHEETS.USERS);
    if (usrSh && usrSh.getMaxRows() >= 2) {
      usrSh.getRange(2, 1, usrSh.getMaxRows() - 1, 1).setNumberFormat('@');
    }
    const sigSh = ss.getSheetByName(SHEETS.SAVED_SIGNATURES);
    if (sigSh && sigSh.getMaxRows() >= 2) {
      sigSh.getRange(2, 1, sigSh.getMaxRows() - 1, 1).setNumberFormat('@');
    }
    syncStudentsCccdColKToColE_({ forceAccountSync: true, quiet: true });
    syncHistoricalSignaturesToVault_({ quiet: true });
  } catch (syncErr) {}

  return 'Khởi tạo / nâng cấp hệ thống CT01 chuẩn Nghị định 30/2020/NĐ-CP & đồng bộ CCCD 12 số thành công!';
}

/**
 * Chạy hàm này 1 lần bằng tài khoản Admin trong trình biên tập Apps Script
 * để cấp quyền MailApp / DriveApp / DocumentApp cho Admin trước khi Deploy.
 * Khi Deploy Web App, bắt buộc chọn:
 *   - Thực thi dưới tư cách (Execute as): Tôi (Me)
 *   - Ai có quyền truy cập (Who has access): Bất kỳ ai (Anyone)
 * Như vậy sinh viên bấm link ký trực tiếp sẽ KHÔNG BAO GIỜ bị đòi đăng nhập hay quyền truy cập Mail.
 */
function authorizeAdminPermissionsOnce() {
  ensureSystemInitialized_();
  const quota = MailApp.getRemainingDailyQuota();
  const root = getRootFolder_();
  return 'Đã cấp quyền Admin thành công! Thư mục gốc: ' + root.getName() + ', Hạn mức gửi mail còn lại trong ngày: ' + quota;
}

function ensureSystemInitialized_() {
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    if (cache && cache.get('SYS_SCHEMA_READY_V3') === '1') {
      return;
    }
  } catch (e) {}

  const ss = getActiveSsFast_();
  const regSheet = ss.getSheetByName(SHEETS.REGISTRATIONS);
  if (!ss.getSheetByName(SHEETS.USERS) || !regSheet || regSheet.getLastColumn() < 26) {
    setupSystem();
  } else {
    try {
      ensureSavedSignaturesSheet_(ss);
      syncStudentsCccdColKToColE_({ quiet: true, throttleSec: 90 });
    } catch (e) {}
  }
  if (cache) {
    try { cache.put('SYS_SCHEMA_READY_V3', '1', 1800); } catch (e) {}
  }
}

// ============================================================================
// 2. XÁC THỰC, BẢO MẬT, PHÂN QUYỀN & MÃ HÓA LINK KÝ TRỰC TIẾP (HMAC-SHA256)
// ============================================================================

function sha256_(text) {
  const rawHash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8);
  return rawHash.map(function (b) {
    const v = (b < 0) ? b + 256 : b;
    return (v < 16 ? '0' : '') + v.toString(16);
  }).join('');
}

function toBase64Url_(bytesOrStr) {
  const b64 = (typeof bytesOrStr === 'string')
    ? Utilities.base64EncodeWebSafe(bytesOrStr, Utilities.Charset.UTF_8)
    : Utilities.base64EncodeWebSafe(bytesOrStr);
  return b64.replace(/=+$/g, '');
}

function fromBase64UrlToString_(b64Url) {
  let padded = String(b64Url || '');
  while (padded.length % 4 !== 0) padded += '=';
  const bytes = Utilities.base64DecodeWebSafe(padded);
  return Utilities.newBlob(bytes).getDataAsString('UTF-8');
}

function getHmacSecret_() {
  if (__REQ_MEMO__.hmacSecret && (Date.now() - __REQ_MEMO__.ts < 1500)) {
    return __REQ_MEMO__.hmacSecret;
  }
  const cfg = getConfigMap_();
  if (cfg.SIGN_HMAC_SECRET && cfg.SIGN_HMAC_SECRET.length >= 16) {
    __REQ_MEMO__.hmacSecret = cfg.SIGN_HMAC_SECRET;
    return cfg.SIGN_HMAC_SECRET;
  }
  const secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  upsertConfigKey_('SIGN_HMAC_SECRET', secret, 'Khóa bí mật HMAC-SHA256');
  __REQ_MEMO__.hmacSecret = secret;
  return secret;
}

/**
 * Sinh token ký trực tiếp mã hóa xác thực HMAC-SHA256 không cần đăng nhập (dùng chung cfg & secret đã memoize).
 */
function generateEncryptedSignToken_(regId, studentId, cccd, optCfg, optSecret) {
  const cfg = optCfg || getConfigMap_();
  const secret = optSecret || getHmacSecret_();
  const expDays = Math.max(1, parseInt(cfg.SIGN_TOKEN_EXP_DAYS || '30', 10) || 30);
  const nowSec = Math.floor(Date.now() / 1000);
  const payloadObj = {
    r: String(regId),
    s: String(studentId || ''),
    c: normalizeCccd_(cccd),
    iat: nowSec,
    exp: nowSec + expDays * 86400
  };
  const payloadB64 = toBase64Url_(JSON.stringify(payloadObj));
  const sigBytes = Utilities.computeHmacSha256Signature(payloadB64, secret, Utilities.Charset.UTF_8);
  const sigB64 = toBase64Url_(sigBytes);
  return payloadB64 + '.' + sigB64;
}

/**
 * Kiểm tra chữ ký HMAC-SHA256 và thời hạn của token ký trực tiếp.
 */
function verifyEncryptedSignToken_(signToken) {
  const raw = String(signToken || '').trim();
  const parts = raw.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Liên kết ký trực tiếp không hợp lệ hoặc bị thiếu mã xác thực.');
  }
  const payloadB64 = parts[0];
  const sigB64 = parts[1];

  const expectedSigBytes = Utilities.computeHmacSha256Signature(payloadB64, getHmacSecret_(), Utilities.Charset.UTF_8);
  const expectedSigB64 = toBase64Url_(expectedSigBytes);

  // So sánh hằng thời gian chống giả mạo chữ ký
  if (sigB64.length !== expectedSigB64.length) {
    throw new Error('Mã xác thực điện tử không hợp lệ.');
  }
  let diff = 0;
  for (let i = 0; i < sigB64.length; i++) {
    diff |= (sigB64.charCodeAt(i) ^ expectedSigB64.charCodeAt(i));
  }
  if (diff !== 0) {
    throw new Error('Mã xác thực điện tử không hợp lệ hoặc đã bị thay đổi.');
  }

  let payload;
  try {
    payload = JSON.parse(fromBase64UrlToString_(payloadB64));
  } catch (e) {
    throw new Error('Không đọc được dữ liệu phiên ký trực tiếp.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.exp && nowSec > payload.exp) {
    throw new Error('Liên kết ký trực tiếp này đã hết hạn. Vui lòng đăng nhập bằng Số ĐDCN hoặc liên hệ Ban Quản lý KTX để nhận liên kết mới.');
  }
  return payload;
}

function apiLogin(username, password) {
  ensureSystemInitialized_();
  const uname = String(username || '').trim();
  const pwd = String(password || '');
  if (!uname || !pwd) {
    return { ok: false, message: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' };
  }

  const isNumericUname = /^\d{6,12}$/.test(uname);
  const unamePadded = isNumericUname ? padCccd12_(uname) : uname;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.USERS);
  const rows = sh.getDataRange().getValues();
  const pwdHash = sha256_(pwd);
  const pwdPaddedHash = /^\d{6,12}$/.test(pwd) ? sha256_(padCccd12_(pwd)) : pwdHash;

  for (let i = 1; i < rows.length; i++) {
    const rawRowUser = String(rows[i][0]).trim();
    const rowUser = /^\d{6,12}$/.test(rawRowUser) ? padCccd12_(rawRowUser) : rawRowUser;
    if (rawRowUser.toLowerCase() === uname.toLowerCase() || (isNumericUname && rowUser === unamePadded)) {
      if (String(rows[i][5]).toUpperCase() !== 'ACTIVE') {
        return { ok: false, message: 'Tài khoản đã bị khóa. Vui lòng liên hệ Quản trị viên.' };
      }
      const storedHash = String(rows[i][1]);
      if (storedHash !== pwdHash && storedHash !== pwdPaddedHash) {
        return { ok: false, message: 'Mật khẩu không chính xác.' };
      }

      const session = {
        username: rowUser,
        fullName: String(rows[i][2]),
        role: String(rows[i][3]).toUpperCase(),
        studentId: String(rows[i][4] || '')
      };
      const token = createSessionToken_(session);

      sh.getRange(i + 1, 8).setValue(formatDateTime_(new Date()));
      logAction_(session, 'LOGIN', rowUser, 'Đăng nhập hệ thống');

      let bootstrap = null;
      try { bootstrap = buildFastLoginBootstrap_(session); } catch (bootErr) {}

      return {
        ok: true,
        token: token,
        user: session,
        config: getPublicConfig_(session.role),
        bootstrap: bootstrap
      };
    }
  }
  return { ok: false, message: 'Tài khoản không tồn tại trong hệ thống.' };
}

function createSessionToken_(sessionObj) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    u: String(sessionObj.username || ''),
    n: String(sessionObj.fullName || ''),
    r: String(sessionObj.role || ''),
    s: String(sessionObj.studentId || ''),
    m: String(sessionObj.loginMethod || 'PASSWORD'),
    iat: nowSec,
    exp: nowSec + SIGNED_SESSION_EXP_SECONDS
  };
  const bodyB64 = toBase64Url_(JSON.stringify(payload));
  const sigBytes = Utilities.computeHmacSha256Signature('SES.' + bodyB64, getHmacSecret_(), Utilities.Charset.UTF_8);
  const token = 'SES.' + bodyB64 + '.' + toBase64Url_(sigBytes);
  try {
    CacheService.getScriptCache().put('SESSION_' + sha256_(token), JSON.stringify(sessionObj), SESSION_TTL_SECONDS);
  } catch (e) {}
  return token;
}

function maskEmailAddress_(email) {
  const parts = String(email || '').trim().split('@');
  if (parts.length !== 2) return email;
  const name = parts[0];
  const dom = parts[1];
  if (name.length <= 2) return name.charAt(0) + '***@' + dom;
  return name.slice(0, 2) + '***' + name.slice(-1) + '@' + dom;
}

function findStudentByEmailForOtp_(emailLower, optionalCccd) {
  syncStudentsCccdColKToColE_({ quiet: true, throttleSec: 60 });
  const targetCccd = optionalCccd ? padCccd12_(optionalCccd) : '';
  let allStudents = readAllObjects_(SHEETS.STUDENTS);
  let matches = allStudents.filter(function (s) {
    return String(s.Email || '').trim().toLowerCase() === emailLower;
  });
  if (matches.length === 0) {
    // Nếu vừa mới nhập vào Sheet mà đang trong cửa sổ throttle thì quét đồng bộ tức thì 1 lần
    const forced = syncStudentsCccdColKToColE_({ quiet: true, bypassThrottle: true });
    if (forced && forced.updatedColE > 0) {
      allStudents = readAllObjects_(SHEETS.STUDENTS);
      matches = allStudents.filter(function (s) {
        return String(s.Email || '').trim().toLowerCase() === emailLower;
      });
    }
  }

  // Dự phòng: nếu sinh viên mới điền/cập nhật Gmail trên phiếu Registrations thì đối chiếu luôn
  if (matches.length === 0) {
    const regs = readAllObjects_(SHEETS.REGISTRATIONS);
    const byStuKey = {};
    for (let i = regs.length - 1; i >= 0; i--) {
      const r = regs[i];
      if (String(r.Email || '').trim().toLowerCase() === emailLower) {
        const c12 = padCccd12_(r.Cccd);
        const key = c12 || r.StudentId;
        if (key && !byStuKey[key]) {
          const masterStu = allStudents.find(function (st) {
            return st.StudentId === r.StudentId || padCccd12_(st.Cccd) === c12;
          });
          byStuKey[key] = masterStu || {
            StudentId: r.StudentId,
            FullName: r.FullName,
            Dob: r.Dob,
            Gender: r.Gender,
            Cccd: c12,
            Phone: r.Phone,
            Email: r.Email,
            Room: ''
          };
        }
      }
    }
    matches = Object.keys(byStuKey).map(function (k) { return byStuKey[k]; });
  }

  if (targetCccd && matches.length > 1) {
    matches = matches.filter(function (m) { return padCccd12_(m.Cccd) === targetCccd; });
  }
  return matches;
}

/**
 * Bước 1 đăng nhập Sinh viên bằng Gmail: Kiểm tra Gmail sinh viên trong danh sách KTX & gửi mã OTP 6 chữ số.
 */
function apiRequestStudentEmailOtp(rawEmail, optionalCccd) {
  ensureSystemInitialized_();
  const emailLower = String(rawEmail || '').trim().toLowerCase();
  if (!emailLower || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower)) {
    throw new Error('Vui lòng nhập đúng định dạng địa chỉ Gmail / Email của bạn.');
  }

  const matches = findStudentByEmailForOtp_(emailLower, optionalCccd);
  if (matches.length === 0) {
    throw new Error('Địa chỉ email "' + emailLower + '" chưa có trong danh sách sinh viên KTX. Vui lòng kiểm tra lại đúng Gmail đã đăng ký với KTX hoặc đăng nhập bằng Số ĐDCN (CCCD).');
  }
  if (matches.length > 1 && !optionalCccd) {
    return {
      ok: false,
      requireCccdDisambiguation: true,
      message: 'Có nhiều hơn 1 hồ sơ dùng chung email này. Vui lòng nhập kèm Số ĐDCN (CCCD 12 số) để xác định đúng hồ sơ của bạn.'
    };
  }

  const student = matches[0];
  const cleanCccd = padCccd12_(student.Cccd);
  if (!cleanCccd) {
    throw new Error('Hồ sơ sinh viên gắn với email này chưa có Số ĐDCN (CCCD) hợp lệ. Vui lòng báo Ban Quản lý KTX.');
  }

  // Kiểm tra tài khoản không bị khóa
  const users = readAllObjects_(SHEETS.USERS);
  const existingUser = users.find(function (u) {
    return padCccd12_(u.Username) === cleanCccd || (student.StudentId && u.StudentId === student.StudentId);
  });
  if (existingUser && String(existingUser.Status || 'ACTIVE').toUpperCase() !== 'ACTIVE') {
    throw new Error('Tài khoản sinh viên gắn với email này đang tạm khóa. Vui lòng liên hệ Ban Quản lý KTX.');
  }

  const cache = CacheService.getScriptCache();
  const cacheKey = 'STU_OTP_' + sha256_(emailLower + '|' + cleanCccd);
  const latestEmailKey = 'STU_OTP_LATEST_' + sha256_(emailLower);

  const prevRaw = cache.get(cacheKey);
  if (prevRaw) {
    try {
      const prev = JSON.parse(prevRaw);
      const elapsed = Date.now() - Number(prev.sentAtMs || 0);
      if (elapsed >= 0 && elapsed < OTP_RESEND_COOLDOWN_MS) {
        const waitSec = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000));
        throw new Error('Mã OTP vừa được gửi vào Gmail của bạn. Vui lòng chờ ' + waitSec + ' giây trước khi yêu cầu gửi lại.');
      }
    } catch (cooldownErr) {
      if (cooldownErr.message && cooldownErr.message.indexOf('Vui lòng chờ') !== -1) {
        throw cooldownErr;
      }
    }
  }

  // Sinh mã OTP ngẫu nhiên gồm đúng 6 chữ số (100000 .. 999999)
  const otpNum = Math.floor(100000 + Math.random() * 900000);
  const otpCode = String(otpNum);
  const nowMs = Date.now();
  const otpPayload = {
    otpHash: sha256_(otpCode + '|' + emailLower + '|' + cleanCccd),
    email: emailLower,
    studentId: String(student.StudentId || ''),
    cccd: cleanCccd,
    fullName: String(student.FullName || ''),
    sentAtMs: nowMs,
    expMs: nowMs + OTP_TTL_SECONDS * 1000,
    attempts: 0
  };

  const cfg = getConfigMap_();
  sendStudentLoginOtpEmail_({
    to: emailLower,
    fullName: student.FullName,
    cccd: cleanCccd,
    otpCode: otpCode,
    cfg: cfg
  });

  cache.put(cacheKey, JSON.stringify(otpPayload), OTP_TTL_SECONDS);
  cache.put(latestEmailKey, cacheKey, OTP_TTL_SECONDS);

  logAction_(
    { username: cleanCccd, role: ROLES.STUDENT },
    'REQUEST_GMAIL_OTP',
    emailLower,
    'Gửi mã OTP 6 số đăng nhập cho SV ' + student.FullName
  );

  return {
    ok: true,
    email: emailLower,
    maskedEmail: maskEmailAddress_(emailLower),
    studentName: student.FullName,
    cccdHint: '********' + cleanCccd.slice(-4),
    expiresInSeconds: OTP_TTL_SECONDS,
    cooldownSeconds: 30,
    message: 'Đã gửi mã xác thực OTP (6 chữ số) tới hộp thư ' + emailLower + '. Mã có hiệu lực trong 5 phút.'
  };
}

/**
 * Bước 2 đăng nhập Sinh viên bằng Gmail: Xác thực 6 mã OTP & cấp phiên đăng nhập Cổng Sinh viên.
 */
function apiVerifyStudentEmailOtp(rawEmail, rawOtpCode, optionalCccd) {
  ensureSystemInitialized_();
  const emailLower = String(rawEmail || '').trim().toLowerCase();
  const otpDigits = String(rawOtpCode || '').replace(/\D/g, '');

  if (!emailLower) {
    throw new Error('Thiếu địa chỉ Gmail cần xác thực.');
  }
  if (otpDigits.length !== 6) {
    throw new Error('Vui lòng nhập đủ đúng 6 chữ số của mã xác thực OTP.');
  }

  const cache = CacheService.getScriptCache();
  const latestEmailKey = 'STU_OTP_LATEST_' + sha256_(emailLower);
  const targetCccd = optionalCccd ? padCccd12_(optionalCccd) : '';
  const cacheKey = targetCccd
    ? ('STU_OTP_' + sha256_(emailLower + '|' + targetCccd))
    : (cache.get(latestEmailKey) || '');

  const rawRecord = cacheKey ? cache.get(cacheKey) : null;
  if (!rawRecord) {
    throw new Error('Mã OTP đã hết hạn (quá 5 phút) hoặc chưa được gửi. Vui lòng bấm "Gửi lại mã OTP".');
  }

  let rec;
  try {
    rec = JSON.parse(rawRecord);
  } catch (e) {
    cache.remove(cacheKey);
    throw new Error('Dữ liệu xác thực OTP không hợp lệ. Vui lòng gửi lại mã mới.');
  }

  if (Date.now() > Number(rec.expMs || 0)) {
    cache.remove(cacheKey);
    cache.remove(latestEmailKey);
    throw new Error('Mã OTP đã hết thời hạn 5 phút. Vui lòng bấm "Gửi lại mã OTP" để nhận mã mới.');
  }

  const inputHash = sha256_(otpDigits + '|' + emailLower + '|' + rec.cccd);
  let diff = (inputHash.length === String(rec.otpHash).length) ? 0 : 1;
  for (let i = 0; i < Math.min(inputHash.length, String(rec.otpHash).length); i++) {
    diff |= (inputHash.charCodeAt(i) ^ String(rec.otpHash).charCodeAt(i));
  }

  if (diff !== 0) {
    rec.attempts = Number(rec.attempts || 0) + 1;
    if (rec.attempts >= OTP_MAX_ATTEMPTS) {
      cache.remove(cacheKey);
      cache.remove(latestEmailKey);
      throw new Error('Bạn đã nhập sai mã OTP quá ' + OTP_MAX_ATTEMPTS + ' lần. Mã cũ đã bị hủy, vui lòng bấm "Gửi lại mã OTP".');
    }
    const remainSec = Math.max(10, Math.floor((Number(rec.expMs) - Date.now()) / 1000));
    cache.put(cacheKey, JSON.stringify(rec), remainSec);
    throw new Error('Mã xác thực OTP không đúng (còn ' + (OTP_MAX_ATTEMPTS - rec.attempts) + ' lần thử).');
  }

  // Mã OTP hợp lệ -> hủy ngay để đảm bảo mỗi mã chỉ dùng đúng 1 lần duy nhất
  cache.remove(cacheKey);
  cache.remove(latestEmailKey);

  // Gộp kiểm tra/khởi tạo tài khoản SV và cập nhật LastLogin trong 1 lần đọc sheet Users duy nhất
  try {
    const ss = getActiveSsFast_();
    const uSh = ss.getSheetByName(SHEETS.USERS);
    if (uSh) {
      const uRows = uSh.getDataRange().getValues();
      const nowLoginStr = formatDateTime_(new Date());
      let foundUserRow = -1;
      for (let i = 1; i < uRows.length; i++) {
        if (padCccd12_(uRows[i][0]) === rec.cccd || (rec.studentId && String(uRows[i][4] || '') === rec.studentId)) {
          if (String(uRows[i][5]).toUpperCase() !== 'ACTIVE') {
            throw new Error('Tài khoản sinh viên hiện đang tạm khóa.');
          }
          foundUserRow = i + 1;
          uSh.getRange(foundUserRow, 8).setValue(nowLoginStr);
          break;
        }
      }
      if (foundUserRow === -1 && rec.cccd) {
        const nextURow = uSh.getLastRow() + 1;
        uSh.getRange(nextURow, 1).setNumberFormat('@');
        uSh.getRange(nextURow, 1, 1, 8).setValues([[
          rec.cccd, sha256_(rec.cccd), rec.fullName, ROLES.STUDENT, rec.studentId || '', 'ACTIVE', nowLoginStr, nowLoginStr
        ]]);
      }
    }
  } catch (uErr) {
    if (uErr.message && uErr.message.indexOf('tạm khóa') !== -1) throw uErr;
  }

  const session = {
    username: rec.cccd,
    fullName: rec.fullName,
    role: ROLES.STUDENT,
    studentId: rec.studentId,
    loginMethod: 'GMAIL_OTP'
  };
  const token = createSessionToken_(session);

  logAction_(session, 'LOGIN_GMAIL_OTP', emailLower, 'Sinh viên xác thực 6 số OTP qua Gmail thành công');

  let bootstrap = null;
  try { bootstrap = buildFastLoginBootstrap_(session); } catch (bootErr) {}

  return {
    ok: true,
    token: token,
    user: session,
    config: getPublicConfig_(ROLES.STUDENT),
    bootstrap: bootstrap,
    message: 'Xác thực OTP thành công! Chào mừng sinh viên ' + rec.fullName + '.'
  };
}

function sendStudentLoginOtpEmail_(info) {
  const unitName = (info.cfg && info.cfg.TEN_DON_VI) || 'Ký túc xá Phân hiệu Long An - Trường ĐH Sư phạm TP.HCM';
  const otp = String(info.otpCode || '');
  const spacedOtp = otp.split('').join(' ');
  const maskedCccd = info.cccd ? ('********' + String(info.cccd).slice(-4)) : '';
  const subject = '[' + unitName + '] Mã xác thực OTP (' + otp + ') đăng nhập Cổng Tạm trú CT01';

  const htmlBody =
    '<div style="font-family:Segoe UI,Roboto,Arial,sans-serif;max-width:560px;margin:0 auto;background:#f8fafc;padding:20px;">' +
      '<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;box-shadow:0 4px 14px rgba(15,23,42,0.06);">' +
        '<div style="background:linear-gradient(135deg,#1e3a8a,#312e81);color:#ffffff;padding:20px 24px;">' +
          '<div style="font-size:11px;text-transform:uppercase;letter-spacing:0.8px;opacity:0.9;">' + htmlEsc_(unitName) + '</div>' +
          '<h2 style="margin:6px 0 0;font-size:18px;">MÃ XÁC THỰC ĐĂNG NHẬP (OTP 6 SỐ)</h2>' +
        '</div>' +
        '<div style="padding:24px;color:#1e293b;font-size:14px;line-height:1.6;">' +
          '<p style="margin-top:0;">Xin chào sinh viên <strong>' + htmlEsc_(info.fullName) + '</strong>' + (maskedCccd ? (' (CCCD: <code>' + htmlEsc_(maskedCccd) + '</code>)') : '') + ',</p>' +
          '<p>Bạn vừa yêu cầu đăng nhập vào <strong>Hệ thống Quản lý &amp; Ký điện tử Phiếu Đăng ký Tạm trú (Mẫu CT01)</strong> bằng Gmail. Đây là mã xác thực gồm 6 chữ số của bạn:</p>' +
          '<div style="margin:20px 0;padding:18px;background:#eff6ff;border:2px dashed #3b82f6;border-radius:14px;text-align:center;">' +
            '<div style="font-size:11px;color:#1d4ed8;font-weight:700;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Mã xác thực OTP (Hiệu lực 5 phút)</div>' +
            '<div style="font-family:Consolas,Monaco,monospace;font-size:32px;font-weight:800;letter-spacing:6px;color:#1e3a8a;">' + htmlEsc_(spacedOtp) + '</div>' +
          '</div>' +
          '<p style="font-size:12.5px;color:#64748b;margin-bottom:0;">• Mã này chỉ sử dụng <strong>01 lần duy nhất</strong> và tự động hết hạn sau <strong>05 phút</strong>.<br/>• Tuyệt đối không chia sẻ mã OTP này cho bất kỳ ai. Nếu không phải bạn thực hiện yêu cầu, vui lòng bỏ qua email này.</p>' +
        '</div>' +
      '</div>' +
    '</div>';

  MailApp.sendEmail({
    to: info.to,
    subject: subject,
    htmlBody: htmlBody,
    name: unitName
  });
}

function buildFastLoginBootstrap_(session) {
  if (!session) return null;
  if (session.role === ROLES.STUDENT) {
    return buildStudentPortalDataInternal_(session, true);
  }
  if (session.role === ROLES.ADMIN || session.role === ROLES.STAFF) {
    return buildStaffBootstrapDataInternal_();
  }
  return null;
}

function buildStaffBootstrapDataInternal_() {
  const batches = readAllObjects_(SHEETS.BATCHES);
  const regs = readAllObjects_(SHEETS.REGISTRATIONS);
  const savedVault = getSavedSignaturesMap_(true);
  const cfg = getConfigMap_();
  const secret = getHmacSecret_();
  const baseUrl = getEffectiveWebAppUrl_(cfg);
  const sep = baseUrl ? (baseUrl.indexOf('?') === -1 ? '?' : '&') : '';

  const statsMap = {};
  const batchNameMap = {};
  batches.forEach(function (b) {
    batchNameMap[b.BatchId] = b.BatchName;
    statsMap[b.BatchId] = { total: 0, choKy: 0, daGui: 0, thuHoi: 0, boSung: 0, duHoSo: 0, daDangKy: 0 };
  });

  const regList = new Array(regs.length);
  for (let i = 0; i < regs.length; i++) {
    const r = regs[i];
    const st = statsMap[r.BatchId];
    if (st) {
      st.total++;
      if (r.Status === REG_STATUS.CHO_KY) st.choKy++;
      else if (r.Status === REG_STATUS.DA_GUI) st.daGui++;
      else if (r.Status === REG_STATUS.THU_HOI) st.thuHoi++;
      else if (r.Status === REG_STATUS.YEU_CAU_BO_SUNG) st.boSung++;
      else if (r.Status === REG_STATUS.DU_HO_SO) st.duHoSo++;
      else if (r.Status === REG_STATUS.DA_DANG_KY) st.daDangKy++;
    }
    const cleanCccd = normalizeCccd_(r.Cccd);
    const sToken = r.SignToken || generateEncryptedSignToken_(r.RegId, r.StudentId, cleanCccd, cfg, secret);
    const savedEntry = savedVault.byCccd[cleanCccd] || savedVault.byStudentId[r.StudentId] || null;
    const hasSavedSig = Boolean(savedEntry && (savedEntry.SignatureFileId || savedEntry.SignatureDataUrl));

    regList[regs.length - 1 - i] = {
      RegId: r.RegId,
      BatchId: r.BatchId,
      BatchName: batchNameMap[r.BatchId] || r.BatchId,
      StudentId: r.StudentId,
      FullName: r.FullName,
      Dob: formatDobString_(r.Dob),
      Gender: r.Gender,
      Cccd: cleanCccd,
      Phone: normalizePhone_(r.Phone),
      Email: r.Email,
      Status: r.Status,
      HasSignature: Boolean(r.SignatureFileId || r.SignatureDataUrl),
      SignatureDataUrl: r.SignatureDataUrl || '',
      HasSavedSignature: hasSavedSig,
      SavedSignatureDataUrl: savedEntry ? (savedEntry.SignatureDataUrl || '') : '',
      SavedSignatureAt: savedEntry ? (savedEntry.UpdatedAt || '') : '',
      SignedAt: r.SignedAt,
      SubmittedAt: r.SubmittedAt,
      RecalledAt: r.RecalledAt,
      CheckedBy: r.CheckedBy,
      CheckedAt: r.CheckedAt,
      StaffNote: r.StaffNote,
      PdfUrl: r.PdfUrl,
      UpdatedAt: r.UpdatedAt,
      InviteSentAt: r.InviteSentAt || '',
      RegisteredBy: r.RegisteredBy || '',
      RegisteredAt: r.RegisteredAt || '',
      LastMailType: r.LastMailType || '',
      DirectSignUrl: baseUrl ? (baseUrl + sep + 'mode=direct_sign&signToken=' + encodeURIComponent(sToken)) : ''
    };
  }

  const batchList = batches.map(function (b) {
    return Object.assign({}, b, {
      Stats: statsMap[b.BatchId] || { total: 0, choKy: 0, daGui: 0, thuHoi: 0, boSung: 0, duHoSo: 0, daDangKy: 0 }
    });
  }).reverse();

  return {
    role: 'STAFF_OR_ADMIN',
    batches: batchList,
    registrations: regList
  };
}

function apiGetSession(token) {
  const session = getSession_(token);
  if (!session) return { ok: false };
  let bootstrap = null;
  try { bootstrap = buildFastLoginBootstrap_(session); } catch (bootErr) {}
  return { ok: true, user: session, config: getPublicConfig_(session.role), bootstrap: bootstrap };
}

function apiLogout(token) {
  if (token) {
    const cache = CacheService.getScriptCache();
    cache.remove('SESSION_' + token);
    cache.remove('SESSION_' + sha256_(token));
    cache.put('REVOKED_' + sha256_(token), '1', 21600);
  }
  return { ok: true };
}

function apiChangePassword(token, oldPassword, newPassword) {
  const session = requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF, ROLES.STUDENT]);
  if (!newPassword || String(newPassword).length < 6) {
    throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.USERS);
  const rows = sh.getDataRange().getValues();
  const oldHash = sha256_(oldPassword);

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === session.username) {
      if (String(rows[i][1]) !== oldHash) {
        throw new Error('Mật khẩu hiện tại không đúng.');
      }
      sh.getRange(i + 1, 2).setValue(sha256_(newPassword));
      logAction_(session, 'CHANGE_PASSWORD', session.username, 'Đổi mật khẩu cá nhân');
      return { ok: true, message: 'Đổi mật khẩu thành công.' };
    }
  }
  throw new Error('Không tìm thấy tài khoản.');
}

function getSession_(token) {
  const rawToken = String(token || '').trim();
  if (!rawToken) return null;
  const cache = CacheService.getScriptCache();
  const tkHash = sha256_(rawToken);

  if (cache.get('REVOKED_' + tkHash)) {
    return null;
  }

  const cached = cache.get('SESSION_' + tkHash) || cache.get('SESSION_' + rawToken);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {}
  }

  // Xác thực chữ ký HMAC cho phiên bền vững 7 ngày trên Cloudflare Pages (khi CacheService bị Google giải phóng sớm)
  if (rawToken.indexOf('SES.') === 0) {
    const parts = rawToken.split('.');
    if (parts.length === 3 && parts[1] && parts[2]) {
      const expectedBytes = Utilities.computeHmacSha256Signature('SES.' + parts[1], getHmacSecret_(), Utilities.Charset.UTF_8);
      const expectedSig = toBase64Url_(expectedBytes);
      if (parts[2].length === expectedSig.length) {
        let diff = 0;
        for (let i = 0; i < parts[2].length; i++) {
          diff |= (parts[2].charCodeAt(i) ^ expectedSig.charCodeAt(i));
        }
        if (diff === 0) {
          try {
            const p = JSON.parse(fromBase64UrlToString_(parts[1]));
            const nowSec = Math.floor(Date.now() / 1000);
            if (!p.exp || nowSec <= p.exp) {
              const restored = {
                username: String(p.u || ''),
                fullName: String(p.n || ''),
                role: String(p.r || ''),
                studentId: String(p.s || ''),
                loginMethod: String(p.m || 'PASSWORD')
              };
              cache.put('SESSION_' + tkHash, JSON.stringify(restored), SESSION_TTL_SECONDS);
              return restored;
            }
          } catch (parseErr) {}
        }
      }
    }
  }
  return null;
}

function requireAuth_(token, allowedRoles) {
  const session = getSession_(token);
  if (!session) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  if (allowedRoles && allowedRoles.indexOf(session.role) === -1) {
    throw new Error('Bạn không có quyền thực hiện chức năng này.');
  }
  // Tránh gọi CacheService.put thừa cho token ký HMAC SES. đã có hạn 7 ngày
  if (String(token || '').indexOf('SES.') !== 0) {
    try {
      CacheService.getScriptCache().put('SESSION_' + token, JSON.stringify(session), SESSION_TTL_SECONDS);
    } catch (e) {}
  }
  return session;
}

// ============================================================================
// 3. KÝ ĐIỆN TỬ TRỰC TIẾP QUA LINK MÃ HÓA (KHÔNG CẦN ĐĂNG NHẬP)
// ============================================================================

function apiGetDirectSignContext(signToken) {
  ensureSystemInitialized_();
  const decoded = verifyEncryptedSignToken_(signToken);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const regSheet = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = regSheet.getDataRange().getValues();

  const batches = readAllObjects_(SHEETS.BATCHES);
  const batchMap = {};
  batches.forEach(function (b) { batchMap[b.BatchId] = b; });

  const students = readAllObjects_(SHEETS.STUDENTS);
  const stuMap = {};
  students.forEach(function (s) { stuMap[s.StudentId] = s; });

  for (let i = 1; i < rows.length; i++) {
    const rId = String(rows[i][0]);
    const rCccd = normalizeCccd_(rows[i][6]);
    if (rId === decoded.r && rCccd === decoded.c) {
      const savedToken = String(rows[i][21] || '').trim();
      if (savedToken && savedToken !== String(signToken).trim()) {
        throw new Error('Liên kết ký cũ đã được thay thế bằng liên kết mới hơn trong email gần nhất. Vui lòng mở email mới nhất.');
      }

      let sigDataUrl = String(rows[i][11] || '');
      if (!sigDataUrl && rows[i][10]) {
        try {
          const blob = DriveApp.getFileById(String(rows[i][10])).getBlob();
          sigDataUrl = 'data:image/png;base64,' + Utilities.base64Encode(blob.getBytes());
        } catch (e) {}
      }

      const stuInfo = stuMap[String(rows[i][2])] || {};
      const batchInfo = batchMap[String(rows[i][1])] || {};
      const status = String(rows[i][9]);
      const canSign = [REG_STATUS.CHO_KY, REG_STATUS.THU_HOI, REG_STATUS.YEU_CAU_BO_SUNG].indexOf(status) !== -1;
      const savedEntry = findStudentSavedSignature_(rCccd, String(rows[i][2]));
      const savedDataUrl = savedEntry ? resolveSavedSignatureDataUrl_(savedEntry) : '';

      return {
        ok: true,
        canSign: canSign,
        config: getPublicConfig_('DIRECT_SIGN'),
        savedSignature: {
          hasSaved: Boolean(savedDataUrl),
          dataUrl: savedDataUrl,
          updatedAt: savedEntry ? (savedEntry.UpdatedAt || '') : '',
          source: savedEntry ? (savedEntry.SavedSource || '') : ''
        },
        registration: {
          RegId: rId,
          BatchId: String(rows[i][1]),
          BatchName: batchInfo.BatchName || String(rows[i][1]),
          StudentId: String(rows[i][2]),
          FullName: String(rows[i][3]),
          Dob: formatDobString_(rows[i][4]),
          Gender: String(rows[i][5]),
          Cccd: rCccd,
          Phone: normalizePhone_(rows[i][7]),
          Email: String(rows[i][8] || ''),
          Room: stuInfo.Room || '',
          Status: status,
          SignatureDataUrl: sigDataUrl,
          SignedAt: String(rows[i][12] || ''),
          SubmittedAt: String(rows[i][13] || ''),
          StaffNote: String(rows[i][17] || ''),
          PdfUrl: ''
        }
      };
    }
  }
  throw new Error('Không tìm thấy hồ sơ đăng ký tạm trú tương ứng với liên kết này.');
}

function apiSubmitDirectSignature(payload) {
  ensureSystemInitialized_();
  const p = payload || {};
  const signToken = String(p.signToken || '').trim();
  const signatureBase64 = String(p.signatureBase64 || '');
  const decoded = verifyEncryptedSignToken_(signToken);

  if (!signatureBase64 || signatureBase64.indexOf('data:image/png;base64,') !== 0) {
    throw new Error('Chữ ký điện tử không hợp lệ (yêu cầu ký trên màn hình hoặc tải ảnh chữ ký PNG).');
  }

  const cfg = getConfigMap_();
  const allowEditContact = String(cfg.ALLOW_STUDENT_EDIT_CONTACT).toUpperCase() === 'TRUE';

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    const rId = String(rows[i][0]);
    const rCccd = normalizeCccd_(rows[i][6]);
    if (rId === decoded.r && rCccd === decoded.c) {
      const savedToken = String(rows[i][21] || '').trim();
      if (savedToken && savedToken !== signToken) {
        throw new Error('Liên kết ký này đã hết hiệu lực do có liên kết mới hơn.');
      }

      const currentStatus = String(rows[i][9]);
      if (currentStatus === REG_STATUS.DA_GUI || currentStatus === REG_STATUS.DU_HO_SO || currentStatus === REG_STATUS.DA_DANG_KY) {
        throw new Error('Hồ sơ này đã được ký điện tử và gửi đi trước đó nên đã khóa ký lại.');
      }

      const now = formatDateTime_(new Date());
      let finalEmail = String(rows[i][8] || '').trim();

      // Nếu sinh viên cập nhật SĐT / Email ngay trên màn hình ký trực tiếp
      if (allowEditContact && (p.phone !== undefined || p.email !== undefined)) {
        const nextPhone = p.phone !== undefined ? normalizePhone_(p.phone) : normalizePhone_(rows[i][7]);
        const nextEmail = p.email !== undefined ? String(p.email || '').trim() : finalEmail;
        finalEmail = nextEmail;
        sh.getRange(i + 1, 8, 1, 2).setValues([["'" + nextPhone, nextEmail]]);
        updateStudentContactInMaster_(String(rows[i][2]), rCccd, nextPhone, nextEmail, now);
      }

      const b64Body = signatureBase64.split(',')[1];
      const bytes = Utilities.base64Decode(b64Body);
      const blob = Utilities.newBlob(bytes, 'image/png', 'SIG_' + rCccd + '_' + rId + '.png');
      const sigFolder = getOrCreateSubFolder_(getRootFolder_(), 'ChuKy_SinhVien');

      const oldFileId = String(rows[i][10] || '').trim();
      if (oldFileId && !isDriveFileSharedWithOtherReg_(rows, i, oldFileId)) {
        try { DriveApp.getFileById(oldFileId).setTrashed(true); } catch (e) {}
      }
      const savedFile = sigFolder.createFile(blob);
      const savedFileId = savedFile.getId();
      const storedDataUrl = signatureBase64.length <= 45000 ? signatureBase64 : '';

      // Gửi email xác nhận đã ký điện tử thành công cho sinh viên (trước khi gộp 1 lệnh setValues duy nhất)
      let mailSent = false;
      let nextMailType = String(rows[i][25] || '');
      if (finalEmail && finalEmail.indexOf('@') > -1 && String(cfg.AUTO_EMAIL_ON_SIGNED || 'TRUE').toUpperCase() === 'TRUE') {
        try {
          const batches = readAllObjects_(SHEETS.BATCHES);
          const bFound = batches.find(function (b) { return b.BatchId === String(rows[i][1]); });
          mailSent = sendSignedConfirmationEmail_({
            to: finalEmail,
            fullName: String(rows[i][3]),
            cccd: rCccd,
            regId: rId,
            batchName: bFound ? bFound.BatchName : String(rows[i][1]),
            signedAt: now,
            cfg: cfg
          });
          if (mailSent) {
            nextMailType = 'SIGNED_OK';
          }
        } catch (mailErr) {}
      }

      // Gộp toàn bộ cập nhật cột J..Z (10..26) vào đúng 1 lệnh setValues duy nhất
      sh.getRange(i + 1, 10, 1, 17).setValues([[
        REG_STATUS.DA_GUI,
        savedFileId,
        storedDataUrl,
        now,
        now,
        rows[i][14] || '',
        rows[i][15] || '',
        rows[i][16] || '',
        '',
        rows[i][18] || '',
        rows[i][19] || '',
        now,
        rows[i][21] || '',
        rows[i][22] || '',
        rows[i][23] || '',
        rows[i][24] || '',
        nextMailType
      ]]);

      const saveForFuture = p.saveForFuture !== undefined ? Boolean(p.saveForFuture) : true;
      if (saveForFuture) {
        try {
          upsertStudentSavedSignature_({
            cccd: rCccd,
            studentId: String(rows[i][2]),
            fullName: String(rows[i][3]),
            signatureBase64: signatureBase64,
            reuseFileId: savedFileId,
            source: 'DIRECT_SIGN',
            updatedBy: rCccd
          });
        } catch (saveVaultErr) {}
      }

      logAction_(
        { username: rCccd, role: 'DIRECT_LINK' },
        'DIRECT_SIGN_SUBMIT',
        rId,
        'Sinh viên ' + rows[i][3] + ' ký trực tiếp qua link mã hóa' + (mailSent ? ' (Đã gửi mail xác nhận)' : '')
      );

      return {
        ok: true,
        submittedAt: now,
        mailSent: mailSent,
        status: REG_STATUS.DA_GUI,
        message: 'Đã ký điện tử Mẫu CT01 và gửi hồ sơ thành công!' + (mailSent ? ' Hệ thống đã gửi email xác nhận vào hộp thư của bạn.' : '')
      };
    }
  }
  throw new Error('Không tìm thấy hồ sơ cần ký.');
}

function updateStudentContactInMaster_(studentId, cccd, phone, email, nowStr) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const stuSheet = ss.getSheetByName(SHEETS.STUDENTS);
  const stuRows = stuSheet.getDataRange().getValues();
  for (let i = 1; i < stuRows.length; i++) {
    if (String(stuRows[i][0]) === studentId || normalizeCccd_(stuRows[i][4]) === cccd) {
      stuSheet.getRange(i + 1, 6, 1, 2).setValues([["'" + phone, email]]);
      stuSheet.getRange(i + 1, 10).setValue(nowStr);
      break;
    }
  }
}

// ============================================================================
// 4. HỆ THỐNG GỬI EMAIL TỰ ĐỘNG (MỜI KÝ 2 Ô + KIỂM TRA XONG + ĐĂNG KÝ XONG)
// ============================================================================

/**
 * Chuẩn hóa URL Web App sang dạng công khai (public /exec):
 * - Tự động gỡ bỏ tiền tố Google Workspace '/a/macros/<ten-mien>/' hoặc '/a/<ten-mien>/'
 *   (nguyên nhân khiến sinh viên bị ép đăng nhập mail trường/tổ chức khi mở link).
 * - Loại bỏ khoảng trắng và dấu '/' dư ở cuối.
 */
function normalizePublicWebAppUrl_(rawUrl) {
  let u = String(rawUrl || '').trim();
  if (!u) return '';
  u = u.replace(/https:\/\/script\.google\.com\/a\/macros\/[^\/]+\/s\//i, 'https://script.google.com/macros/s/');
  u = u.replace(/https:\/\/script\.google\.com\/a\/[^\/]+\/macros\/s\//i, 'https://script.google.com/macros/s/');
  u = u.split('?')[0].split('#')[0].replace(/\/+$/, '');
  return u;
}

function getEffectiveWebAppUrl_(cfg) {
  let configured = normalizePublicWebAppUrl_((cfg && cfg.WEB_APP_URL) || '');
  // Ưu tiên 1: Tên miền Cloudflare Pages hoặc link /exec được Admin cấu hình trong tab Cấu hình
  if (configured && !/\/dev$/i.test(configured)) {
    return configured;
  }
  // Ưu tiên 2: Tên miền Cloudflare Pages tự động nhận diện từ clientOrigin khi gọi API doPost
  try {
    const detectedCf = normalizePublicWebAppUrl_(CacheService.getScriptCache().get('DETECTED_CF_FRONTEND_URL') || '');
    if (detectedCf && /^https:\/\//i.test(detectedCf)) {
      return detectedCf;
    }
  } catch (cfErr) {}
  // Ưu tiên 3: Link /exec trực tiếp của Google Apps Script
  try {
    const live = normalizePublicWebAppUrl_(ScriptApp.getService().getUrl() || '');
    if (live && !/\/dev$/i.test(live)) return live;
    if (live) return live;
  } catch (e) {}
  return configured;
}

function inspectWebAppUrlStatus_(cfg) {
  const rawCfg = String((cfg && cfg.WEB_APP_URL) || '').trim();
  let rawLive = '';
  try { rawLive = String(ScriptApp.getService().getUrl() || '').trim(); } catch (e) {}
  const effective = getEffectiveWebAppUrl_(cfg);
  const isDev = /\/dev$/i.test(effective);
  const hadDomainPrefix = /\/a\/(macros\/)?[^\/]+\//i.test(rawCfg || rawLive);
  return {
    effectiveUrl: effective,
    isDevUrl: isDev,
    hadDomainPrefix: hadDomainPrefix,
    readyForAnonymousSign: Boolean(effective && !isDev)
  };
}

function apiGetMailQuota(token) {
  requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  let remaining = -1;
  try {
    remaining = MailApp.getRemainingDailyQuota();
  } catch (e) {}
  const cfg = getConfigMap_();
  return {
    ok: true,
    remaining: remaining,
    urlStatus: inspectWebAppUrlStatus_(cfg)
  };
}

/**
 * Tạo/lấy liên kết ký trực tiếp đã mã hóa (công khai, không gọi MailApp).
 */
function apiGenerateDirectSignLink(token, regId) {
  requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const cfg = getConfigMap_();
  const status = inspectWebAppUrlStatus_(cfg);
  if (!status.effectiveUrl) {
    throw new Error('Chưa có URL triển khai Web App (/exec). Hãy vào Triển khai > Tùy chọn triển khai mới để lấy URL /exec.');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(regId)) {
      const stuId = String(rows[i][2]);
      const cccd = normalizeCccd_(rows[i][6]);
      let sToken = String(rows[i][21] || '').trim();
      if (!sToken) {
        sToken = generateEncryptedSignToken_(regId, stuId, cccd);
        sh.getRange(i + 1, 22).setValue(sToken);
      }
      const sep = status.effectiveUrl.indexOf('?') === -1 ? '?' : '&';
      return {
        ok: true,
        directSignUrl: status.effectiveUrl + sep + 'mode=direct_sign&signToken=' + encodeURIComponent(sToken),
        isDevUrl: status.isDevUrl
      };
    }
  }
  throw new Error('Không tìm thấy hồ sơ.');
}

/**
 * Gửi email mời ký điện tử Mẫu CT01 cho danh sách hồ sơ chọn hoặc theo đợt.
 * Trong email hiển thị rõ 2 ô:
 *   - Ô 1: Đăng nhập hệ thống để ký
 *   - Ô 2: Bấm vào ký trực tiếp (đã mã hóa HMAC-SHA256, không cần đăng nhập)
 */
function apiSendInviteEmails(token, payload) {
  const session = requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const p = payload || {};
  const batchId = String(p.batchId || '').trim();
  const regIds = Array.isArray(p.regIds) ? p.regIds : [];
  const onlyUnsigned = p.onlyUnsigned !== false;

  const idSet = {};
  regIds.forEach(function (id) { idSet[String(id)] = true; });

  const cfg = getConfigMap_();
  const urlStatus = inspectWebAppUrlStatus_(cfg);
  const baseUrl = urlStatus.effectiveUrl;
  if (!baseUrl || urlStatus.isDevUrl) {
    throw new Error('Đường dẫn Web App hiện tại chưa triển khai chính thức (đang trống hoặc đang là đuôi /dev). Vui lòng vào Triển khai > Tùy chọn triển khai mới, chọn Thực thi dưới tư cách: Tôi (Me) và Ai có quyền truy cập: Bất kỳ ai (Anyone), rồi dán link đuôi /exec vào mục Cấu hình.');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const regSheet = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = regSheet.getDataRange().getValues();
  const batches = readAllObjects_(SHEETS.BATCHES);
  const batchMap = {};
  batches.forEach(function (b) { batchMap[b.BatchId] = b.BatchName; });

  let sentCount = 0;
  let skippedNoEmail = 0;
  let skippedSigned = 0;
  const errors = [];
  const now = formatDateTime_(new Date());

  for (let i = 1; i < rows.length; i++) {
    const rId = String(rows[i][0]);
    const rBatchId = String(rows[i][1]);
    const matchById = regIds.length > 0 && idSet[rId];
    const matchByBatch = regIds.length === 0 && batchId && batchId !== 'ALL' && rBatchId === batchId;
    if (!matchById && !matchByBatch) continue;

    const status = String(rows[i][9]);
    if (onlyUnsigned && regIds.length === 0 && [REG_STATUS.DA_GUI, REG_STATUS.DU_HO_SO, REG_STATUS.DA_DANG_KY].indexOf(status) !== -1) {
      skippedSigned++;
      continue;
    }
    if (status === REG_STATUS.DU_HO_SO || status === REG_STATUS.DA_DANG_KY) {
      skippedSigned++;
      continue;
    }

    const email = String(rows[i][8] || '').trim();
    if (!email || email.indexOf('@') === -1) {
      skippedNoEmail++;
      continue;
    }

    const studentId = String(rows[i][2]);
    const fullName = String(rows[i][3]);
    const dob = formatDobString_(rows[i][4]);
    const cccd = normalizeCccd_(rows[i][6]);
    const batchName = batchMap[rBatchId] || rBatchId;

    const signToken = generateEncryptedSignToken_(rId, studentId, cccd);
    try {
      sendInviteSignEmail_({
        to: email,
        fullName: fullName,
        dob: dob,
        cccd: cccd,
        regId: rId,
        batchName: batchName,
        signToken: signToken,
        baseUrl: baseUrl,
        cfg: cfg,
        staffNote: status === REG_STATUS.YEU_CAU_BO_SUNG ? String(rows[i][17] || '') : ''
      });
      regSheet.getRange(i + 1, 22, 1, 2).setValues([[signToken, now]]);
      regSheet.getRange(i + 1, 26).setValue('INVITE_SIGN');
      sentCount++;
    } catch (err) {
      errors.push(fullName + ' (' + email + '): ' + err.message);
    }
  }

  let remaining = 0;
  try { remaining = MailApp.getRemainingDailyQuota(); } catch (e) {}

  logAction_(session, 'SEND_INVITE_EMAILS', batchId || 'SELECTED', 'Đã gửi: ' + sentCount + ', Thiếu email: ' + skippedNoEmail);

  let msg = 'Đã gửi thành công ' + sentCount + ' email mời ký điện tử Mẫu CT01.';
  if (skippedNoEmail > 0) msg += ' Bỏ qua ' + skippedNoEmail + ' hồ sơ chưa có địa chỉ email.';
  if (skippedSigned > 0) msg += ' Bỏ qua ' + skippedSigned + ' hồ sơ đã ký/duyệt.';
  if (errors.length > 0) msg += ' Lỗi gửi ' + errors.length + ' email.';

  return {
    ok: true,
    sentCount: sentCount,
    skippedNoEmail: skippedNoEmail,
    skippedSigned: skippedSigned,
    quotaRemaining: remaining,
    errors: errors,
    message: msg
  };
}

/**
 * Thiết kế HTML Email mời ký Mẫu CT01 với 2 Ô hành động riêng biệt:
 *   1. Ô Đăng nhập để ký
 *   2. Ô Bấm vào ký trực tiếp mã hóa không cần đăng nhập
 */
function sendInviteSignEmail_(info) {
  const unitName = info.cfg.TEN_DON_VI || 'Ban Quản lý Ký túc xá';
  const sep = info.baseUrl.indexOf('?') === -1 ? '?' : '&';
  const loginSignUrl = info.baseUrl + sep + 'mode=login&regId=' + encodeURIComponent(info.regId) + '&u=' + encodeURIComponent(info.cccd) + '&email=' + encodeURIComponent(info.to || '');
  const directSignUrl = info.baseUrl + sep + 'mode=direct_sign&signToken=' + encodeURIComponent(info.signToken);

  const isResign = Boolean(info.staffNote);
  const subject = isResign
    ? ('[' + unitName + '] Yêu cầu kiểm tra & ký lại Tờ khai tạm trú CT01 - ' + info.fullName)
    : ('[' + unitName + '] Mời ký điện tử Tờ khai đăng ký tạm trú (Mẫu CT01) - ' + info.fullName);

  const reasonBlock = isResign ? (
    '<div style="margin:16px 0;padding:12px 16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:6px;color:#991b1b;font-size:14px;">' +
      '<strong>Nội dung cần bổ sung / ký lại từ Ban Quản lý:</strong><br/>' + htmlEsc_(info.staffNote) +
    '</div>'
  ) : '';

  const htmlBody =
    '<div style="font-family:Segoe UI,Roboto,Arial,sans-serif;max-width:660px;margin:0 auto;background:#f8fafc;padding:20px;">' +
      '<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">' +
        '<div style="background:#1e3a8a;color:#ffffff;padding:20px 24px;">' +
          '<div style="font-size:12px;text-transform:uppercase;letter-spacing:0.6px;opacity:0.9;">' + htmlEsc_(unitName) + '</div>' +
          '<h2 style="margin:6px 0 0;font-size:19px;line-height:1.35;">' +
            (isResign ? 'THÔNG BÁO KÝ LẠI TỜ KHAI ĐĂNG KÝ TẠM TRÚ (MẪU CT01)' : 'MỜI KÝ ĐIỆN TỬ TỜ KHAI ĐĂNG KÝ TẠM TRÚ (MẪU CT01)') +
          '</h2>' +
        '</div>' +
        '<div style="padding:24px;color:#1e293b;font-size:14px;line-height:1.6;">' +
          '<p style="margin-top:0;">Thân gửi sinh viên <strong>' + htmlEsc_(info.fullName) + '</strong>,</p>' +
          '<p>Ban Quản lý Ký túc xá đã khởi tạo Tờ khai thay đổi thông tin cư trú (<strong>Mẫu CT01</strong>) thuộc đợt: <strong>' + htmlEsc_(info.batchName) + '</strong>. Vui lòng kiểm tra thông tin và thực hiện ký điện tử trực tiếp trên màn hình điện thoại hoặc máy tính.</p>' +
          reasonBlock +
          '<div style="background:#f1f5f9;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;">' +
            '<div><strong>• Mã hồ sơ:</strong> ' + htmlEsc_(info.regId) + '</div>' +
            '<div><strong>• Họ và tên:</strong> ' + htmlEsc_(info.fullName) + ' &nbsp;|&nbsp; <strong>Ngày sinh:</strong> ' + htmlEsc_(info.dob) + '</div>' +
            '<div><strong>• Số định danh cá nhân (CCCD):</strong> ' + htmlEsc_(info.cccd) + '</div>' +
          '</div>' +
          '<p style="font-weight:600;color:#0f172a;margin-bottom:10px;">Bạn có thể chọn 1 trong 2 hình thức dưới đây để ký điện tử trên màn hình:</p>' +

          // BẢNG 2 Ô: Ô 1 ĐĂNG NHẬP ĐỂ KÝ | Ô 2 KÝ TRỰC TIẾP MÃ HÓA KHÔNG CẦN ĐĂNG NHẬP
          '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:10px 0;margin:0 -10px;">' +
            '<tr>' +
              '<td width="50%" valign="top" style="background:#eff6ff;border:2px solid #bfdbfe;border-radius:12px;padding:18px;text-align:center;">' +
                '<div style="font-size:12px;font-weight:700;color:#1d4ed8;text-transform:uppercase;margin-bottom:6px;">Cách 1 • Cổng tài khoản</div>' +
                '<div style="font-size:15px;font-weight:700;color:#1e3a8a;margin-bottom:8px;">Đăng nhập để ký</div>' +
                '<div style="font-size:12.5px;color:#475569;margin-bottom:16px;min-height:54px;">Đăng nhập bằng Số ĐDCN để kiểm tra hồ sơ, ký tên, theo dõi tiến trình hoặc thu hồi khi cần.</div>' +
                '<a href="' + loginSignUrl + '" target="_blank" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:700;font-size:13.5px;padding:11px 18px;border-radius:8px;">Đăng nhập để ký</a>' +
              '</td>' +
              '<td width="50%" valign="top" style="background:#ecfdf5;border:2px solid #6ee7b7;border-radius:12px;padding:18px;text-align:center;">' +
                '<div style="font-size:12px;font-weight:700;color:#047857;text-transform:uppercase;margin-bottom:6px;">Cách 2 • Ký nhanh mã hóa</div>' +
                '<div style="font-size:15px;font-weight:700;color:#065f46;margin-bottom:8px;">Ký trực tiếp ngay</div>' +
                '<div style="font-size:12.5px;color:#475569;margin-bottom:16px;min-height:54px;">Liên kết đã mã hóa bảo mật riêng cho bạn — bấm vào ký trực tiếp trên màn hình, <strong>không cần đăng nhập</strong>.</div>' +
                '<a href="' + directSignUrl + '" target="_blank" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:13.5px;padding:11px 18px;border-radius:8px;">Bấm vào ký trực tiếp</a>' +
              '</td>' +
            '</tr>' +
          '</table>' +

          '<p style="font-size:12px;color:#64748b;margin-top:18px;margin-bottom:0;">Lưu ý bảo mật: Liên kết ký trực tiếp đã được mã hóa xác thực riêng cho hồ sơ của bạn, vui lòng không chuyển tiếp email này cho người khác.</p>' +
        '</div>' +
      '</div>' +
    '</div>';

  MailApp.sendEmail({
    to: info.to,
    subject: subject,
    htmlBody: htmlBody,
    name: unitName
  });
}

/**
 * Gửi email thông báo trạng thái cho sinh viên khi:
 *   - CHECKED_OK (DU_HO_SO): Đã kiểm tra xong (Đủ hồ sơ)
 *   - REGISTERED_OK (DA_DANG_KY): Đã đăng ký xong tạm trú
 */
/**
 * Gửi email xác nhận ngay sau khi sinh viên ký điện tử và gửi hồ sơ thành công.
 */
function sendSignedConfirmationEmail_(info) {
  if (!info.to || String(info.to).indexOf('@') === -1) return false;
  const unitName = info.cfg.TEN_DON_VI || 'Ban Quản lý Ký túc xá';
  const baseUrl = getEffectiveWebAppUrl_(info.cfg);
  const sep = baseUrl ? (baseUrl.indexOf('?') === -1 ? '?' : '&') : '';
  const portalUrl = baseUrl ? (baseUrl + sep + 'mode=login&u=' + encodeURIComponent(info.cccd)) : '';

  const subject = '[' + unitName + '] Xác nhận đã ký điện tử Tờ khai tạm trú Mẫu CT01 - ' + info.fullName;
  const htmlBody =
    '<div style="font-family:Segoe UI,Roboto,Arial,sans-serif;max-width:640px;margin:0 auto;background:#f8fafc;padding:20px;">' +
      '<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">' +
        '<div style="background:#0f766e;color:#ffffff;padding:20px 24px;">' +
          '<div style="font-size:12px;text-transform:uppercase;opacity:0.9;">' + htmlEsc_(unitName) + '</div>' +
          '<h2 style="margin:6px 0 0;font-size:18px;">XÁC NHẬN ĐÃ KÝ ĐIỆN TỬ &amp; GỬI HỒ SƠ MẪU CT01</h2>' +
        '</div>' +
        '<div style="padding:24px;color:#1e293b;font-size:14px;line-height:1.6;">' +
          '<p style="margin-top:0;">Thân gửi sinh viên <strong>' + htmlEsc_(info.fullName) + '</strong>,</p>' +
          '<p>Hệ thống xác nhận bạn đã <strong>ký điện tử thành công</strong> và gửi Tờ khai thay đổi thông tin cư trú (<strong>Mẫu CT01</strong>) thuộc đợt <strong>' + htmlEsc_(info.batchName) + '</strong>.</p>' +
          '<div style="background:#f0fdfa;border:1px solid #99f6e4;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;">' +
            '<div><strong>• Mã hồ sơ:</strong> ' + htmlEsc_(info.regId) + '</div>' +
            '<div><strong>• Họ và tên:</strong> ' + htmlEsc_(info.fullName) + ' &nbsp;|&nbsp; <strong>Số ĐDCN:</strong> ' + htmlEsc_(info.cccd) + '</div>' +
            '<div><strong>• Thời gian ký &amp; gửi:</strong> ' + htmlEsc_(info.signedAt) + '</div>' +
            '<div><strong>• Trạng thái hiện tại:</strong> <span style="color:#0f766e;font-weight:700;">ĐÃ KÝ GỬI - CHỜ BAN QUẢN LÝ KIỂM TRA</span></div>' +
          '</div>' +
          '<p style="font-size:13px;color:#475569;">Liên kết ký trực tiếp trong email trước đã được khóa tự động để tránh ký đè. Hệ thống sẽ tiếp tục gửi email thông báo cho bạn ngay khi hồ sơ được <strong>Kiểm tra xong</strong> và <strong>Đăng ký xong</strong>.</p>' +
          (portalUrl ? ('<div style="margin-top:16px;"><a href="' + htmlEsc_(portalUrl) + '" target="_blank" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:10px 18px;border-radius:8px;">Tra cứu tiến trình trên Cổng thông tin</a></div>') : '') +
        '</div>' +
      '</div>' +
    '</div>';

  MailApp.sendEmail({
    to: info.to,
    subject: subject,
    htmlBody: htmlBody,
    name: unitName
  });
  return true;
}

function sendStatusNotificationEmail_(info) {
  if (!info.to || String(info.to).indexOf('@') === -1) return false;
  const unitName = info.cfg.TEN_DON_VI || 'Ban Quản lý Ký túc xá';
  const coQuan = info.cfg.CO_QUAN_CONG_AN || 'Công an phường';
  const baseUrl = getEffectiveWebAppUrl_(info.cfg);

  const isRegistered = info.type === 'REGISTERED_OK';
  const headerBg = isRegistered ? '#065f46' : '#0369a1';
  const badgeText = isRegistered ? 'ĐÃ ĐĂNG KÝ TẠM TRÚ XONG' : 'ĐÃ KIỂM TRA HỒ SƠ XONG (ĐỦ HỒ SƠ)';
  const subject = isRegistered
    ? ('[' + unitName + '] Thông báo hoàn tất đăng ký tạm trú (Mẫu CT01) - ' + info.fullName)
    : ('[' + unitName + '] Hồ sơ tạm trú Mẫu CT01 của bạn đã được kiểm tra xong - ' + info.fullName);

  const messageHtml = isRegistered
    ? ('<p>Ban Quản lý Ký túc xá trân trọng thông báo: Hồ sơ đăng ký tạm trú (<strong>Mẫu CT01</strong>) của bạn thuộc đợt <strong>' + htmlEsc_(info.batchName) + '</strong> đã được <strong>đăng ký xong</strong> tại <strong>' + htmlEsc_(coQuan) + '</strong>.</p>')
    : ('<p>Ban Quản lý Ký túc xá thông báo: Hồ sơ đăng ký tạm trú (<strong>Mẫu CT01</strong>) của bạn thuộc đợt <strong>' + htmlEsc_(info.batchName) + '</strong> đã được chuyên viên <strong>kiểm tra xong và xác nhận hợp lệ (Đủ hồ sơ)</strong>.</p>' +
       '<p>Hồ sơ của bạn đang được tổng hợp để thực hiện thủ tục đăng ký tạm trú với <strong>' + htmlEsc_(coQuan) + '</strong>. Hệ thống sẽ tiếp tục gửi email báo cho bạn ngay khi hoàn tất đăng ký.</p>');

  let actionButtons = '';
  if (baseUrl) {
    actionButtons += '<a href="' + htmlEsc_(baseUrl) + '" target="_blank" style="display:inline-block;background:#1e40af;color:#ffffff;text-decoration:none;font-weight:700;font-size:13.5px;padding:10px 18px;border-radius:8px;">Xem trên Cổng thông tin</a>';
  }

  const htmlBody =
    '<div style="font-family:Segoe UI,Roboto,Arial,sans-serif;max-width:640px;margin:0 auto;background:#f8fafc;padding:20px;">' +
      '<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">' +
        '<div style="background:' + headerBg + ';color:#ffffff;padding:20px 24px;">' +
          '<div style="font-size:12px;text-transform:uppercase;opacity:0.9;">' + htmlEsc_(unitName) + '</div>' +
          '<h2 style="margin:6px 0 0;font-size:18px;">' + badgeText + '</h2>' +
        '</div>' +
        '<div style="padding:24px;color:#1e293b;font-size:14px;line-height:1.6;">' +
          '<p style="margin-top:0;">Thân gửi sinh viên <strong>' + htmlEsc_(info.fullName) + '</strong>,</p>' +
          messageHtml +
          '<div style="background:#f1f5f9;border-radius:10px;padding:14px 16px;margin:16px 0;font-size:13px;">' +
            '<div><strong>• Mã hồ sơ:</strong> ' + htmlEsc_(info.regId) + '</div>' +
            '<div><strong>• Họ và tên:</strong> ' + htmlEsc_(info.fullName) + ' &nbsp;|&nbsp; <strong>Số ĐDCN:</strong> ' + htmlEsc_(info.cccd) + '</div>' +
            '<div><strong>• Trạng thái hiện tại:</strong> <span style="color:' + headerBg + ';font-weight:700;">' + badgeText + '</span></div>' +
            '<div><strong>• Thời gian cập nhật:</strong> ' + htmlEsc_(info.timestamp) + '</div>' +
          '</div>' +
          (info.staffNote ? ('<p style="font-size:13px;color:#334155;"><strong>Ghi chú:</strong> ' + htmlEsc_(info.staffNote) + '</p>') : '') +
          (actionButtons ? ('<div style="margin-top:18px;">' + actionButtons + '</div>') : '') +
        '</div>' +
      '</div>' +
    '</div>';

  MailApp.sendEmail({
    to: info.to,
    subject: subject,
    htmlBody: htmlBody,
    name: unitName
  });
  return true;
}

// ============================================================================
// 5. QUẢN LÝ DATA SINH VIÊN (ADMIN & STAFF XEM, ADMIN TOÀN QUYỀN)
// ============================================================================

function getStudentsSheet_(ssInput) {
  const ss = ssInput || SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEETS.STUDENTS);
  if (sh) return sh;
  const all = ss.getSheets();
  for (let i = 0; i < all.length; i++) {
    if (String(all[i].getName() || '').trim().toLowerCase() === SHEETS.STUDENTS.toLowerCase()) {
      return all[i];
    }
  }
  return null;
}

/**
 * TỰ ĐỘNG ĐỒNG BỘ SỐ CCCD TRONG SHEET 'Students' TỪ CỘT K (11) SANG CỘT E (5):
 * 1. Đảm bảo tịnh tiến ngang đúng cùng 1 hàng tuyệt đối (dòng r Cột K -> dòng r Cột E, không bao giờ lệch/dồn dòng).
 * 2. Định dạng Cột E sang Văn bản thuần ('@') TRƯỚC khi ghi để Google Sheets không cắt mất số 0 ở đầu.
 * 3. Bù đủ các chữ số '0' ở đầu sao cho số CCCD tại Cột E luôn đủ đúng 12 chữ số (LEN = 12).
 * 4. Nếu một dòng có Cột K để trống nhưng Cột E đã có sẵn CCCD bị thiếu số 0 ở đầu, tự động bù đủ 12 số tại đúng dòng đó.
 * 5. Đồng bộ lan tỏa CCCD 12 số sang bảng Registrations (Cột G) và Users (tài khoản SV) theo StudentId để toàn hệ thống nhất quán.
 */
function isDriveFileSharedWithOtherReg_(regRows, currentIdx, fileId) {
  if (!fileId || !Array.isArray(regRows)) return false;
  for (let k = 1; k < regRows.length; k++) {
    if (k !== currentIdx && String(regRows[k][10] || '').trim() === fileId) {
      return true;
    }
  }
  return false;
}

function syncStudentsCccdColKToColE_(options) {
  const opts = options || {};
  let cache = null;
  if (opts.throttleSec && !opts.forceAccountSync && !opts.bypassThrottle) {
    try {
      cache = CacheService.getScriptCache();
      const cachedJson = cache ? cache.get('CCCD_SYNC_RECENT_V1') : null;
      if (cachedJson) {
        return JSON.parse(cachedJson);
      }
    } catch (e) {}
  }

  const ss = getActiveSsFast_();
  const sh = getStudentsSheet_(ss);
  const emptyStats = {
    ok: true,
    totalRows: 0,
    rowsWithColK: 0,
    rowsWithColE12: 0,
    syncedFromColK: 0,
    paddedOnlyColE: 0,
    updatedColE: 0,
    newAccounts: 0
  };
  if (!sh) return emptyStats;

  let lock = null;

  try {
    const lastRow = sh.getLastRow();
    if (lastRow < 1) return emptyStats;

    // Kiểm tra dòng 1 là dòng tiêu đề hay dòng dữ liệu
    const row1Vals = sh.getRange(1, 1, 1, 11).getValues()[0];
    const hA = String(row1Vals[0] || '').trim().toLowerCase();
    const hE = String(row1Vals[4] || '').trim().toLowerCase();
    const k1Digits = extractCccdDigits_(row1Vals[10]);
    const e1Digits = extractCccdDigits_(row1Vals[4]);
    const isRow1Header = (
      hA === 'studentid' ||
      hE === 'cccd' ||
      hE.indexOf('dinh danh') > -1 ||
      (k1Digits.length < 6 && e1Digits.length < 6)
    );

    const startRow = isRow1Header ? 2 : 1;
    if (lastRow < startRow) {
      if (sh.getMaxRows() >= 2) {
        sh.getRange(2, 5, sh.getMaxRows() - 1, 1).setNumberFormat('@');
      }
      return emptyStats;
    }

    const numRows = lastRow - startRow + 1;
    // Đọc nguyên khối A..K từ startRow..lastRow để giữ tuyệt đối chỉ số hàng (tịnh tiến cùng 1 hàng)
    const blockVals = sh.getRange(startRow, 1, numRows, 11).getValues();
    const colEDisp = sh.getRange(startRow, 5, numRows, 1).getDisplayValues();
    const colEFmts = sh.getRange(startRow, 5, numRows, 1).getNumberFormats();

    const outColE = new Array(numRows);
    const outColA = new Array(numRows);
    let needWriteColE = false;
    let needWriteColA = false;

    let rowsWithColK = 0;
    let rowsWithColE12 = 0;
    let syncedFromColK = 0;
    let paddedOnlyColE = 0;
    let updatedColE = 0;

    const stamp = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyMMddHHmmss');
    const cccdByStudentId = {};
    const cccdByUnpadded = {};
    const accountsToEnsure = [];

    for (let idx = 0; idx < numRows; idx++) {
      const rowArr = blockVals[idx];
      let stuId = String(rowArr[0] || '').trim();
      const fullName = String(rowArr[1] || '').trim();
      const rawE = rowArr[4];   // Cột E (index 4) trên đúng hàng (startRow + idx)
      const rawK = rowArr[10];  // Cột K (index 10) trên đúng hàng (startRow + idx)

      const curDispE = String(colEDisp[idx][0] || '').trim();
      const curFmtE = String(colEFmts[idx][0] || '');

      const digitsK = extractCccdDigits_(rawK);
      const digitsE = extractCccdDigits_(rawE);

      let targetE = '';
      if (digitsK !== '') {
        // Ưu tiên đồng bộ tịnh tiến ngang từ Cột K sang Cột E trên cùng 1 hàng và bù đủ số 0 đầu thành 12 số
        rowsWithColK++;
        targetE = padCccd12_(digitsK);
        if (curDispE !== targetE || curFmtE !== '@' || typeof rawE === 'number') {
          syncedFromColK++;
        }
      } else if (digitsE !== '') {
        // Hàng có Cột K trống nhưng Cột E có số CCCD -> giữ đúng hàng và đảm bảo đủ 12 số
        targetE = padCccd12_(digitsE);
        if (curDispE !== targetE || curFmtE !== '@' || typeof rawE === 'number') {
          paddedOnlyColE++;
        }
      } else {
        // Cả Cột K và Cột E đều trống -> giữ nguyên ô trống tại đúng chỉ số hàng idx, tuyệt đối không dồn dòng
        targetE = '';
      }

      outColE[idx] = [targetE];
      if (targetE.length === 12) {
        rowsWithColE12++;
      }

      if (curDispE !== targetE || (targetE !== '' && curFmtE !== '@') || typeof rawE === 'number') {
        needWriteColE = true;
        if (targetE !== '' || curDispE !== '') {
          updatedColE++;
        }
      }

      // Nếu người dùng dán trực tiếp danh sách vào Sheet Students mà chưa điền cột A (StudentId)
      if (!stuId && (targetE !== '' || fullName !== '')) {
        stuId = 'SV_' + stamp + '_' + (1000 + idx);
        needWriteColA = true;
      }
      outColA[idx] = [stuId];

      if (targetE !== '') {
        if (stuId) cccdByStudentId[stuId] = targetE;
        const stripped = targetE.replace(/^0+/, '');
        if (stripped) cccdByUnpadded[stripped] = targetE;
        if (stuId && fullName) {
          accountsToEnsure.push({ studentId: stuId, fullName: fullName, cccd: targetE });
        }
      }
    }

    if ((needWriteColE || needWriteColA || opts.forceAccountSync) && !opts.fromSimpleTrigger) {
      try {
        lock = LockService.getScriptLock();
        lock.tryLock(3000);
      } catch (e) {
        lock = null;
      }
    }

    if (needWriteColE) {
      const rangeE = sh.getRange(startRow, 5, numRows, 1);
      // Bắt buộc chuyển định dạng Cột E sang Văn bản thuần '@' trước khi ghi mảng giá trị 12 số
      rangeE.setNumberFormat('@');
      SpreadsheetApp.flush();
      rangeE.setValues(outColE);
    }

    if (needWriteColA) {
      sh.getRange(startRow, 1, numRows, 1).setValues(outColA);
    }

    // Đồng bộ lan tỏa CCCD đủ 12 số sang bảng Registrations (Cột G) và Users (Cột A) nếu có cập nhật
    let newAccounts = 0;
    if ((needWriteColE || opts.forceAccountSync) && accountsToEnsure.length > 0) {
      try {
        propagatePaddedCccdToRegistrationsAndUsers_(ss, cccdByStudentId, cccdByUnpadded);
        if (!opts.fromSimpleTrigger) {
          newAccounts = batchSyncStudentAccounts_(accountsToEnsure);
        }
      } catch (propErr) {}
    }

    const finalStats = {
      ok: true,
      totalRows: numRows,
      rowsWithColK: rowsWithColK,
      rowsWithColE12: rowsWithColE12,
      syncedFromColK: syncedFromColK,
      paddedOnlyColE: paddedOnlyColE,
      updatedColE: updatedColE,
      newAccounts: newAccounts
    };
    try {
      const c = cache || CacheService.getScriptCache();
      if (c) c.put('CCCD_SYNC_RECENT_V1', JSON.stringify(finalStats), 90);
    } catch (ce) {}
    return finalStats;
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

/**
 * Lan tỏa số CCCD chuẩn 12 số sang bảng Registrations (Cột G) và bảng Users (Cột A)
 * để các hồ sơ CT01 đã tạo trước đó và tài khoản đăng nhập sinh viên đều có đủ số 0 ở đầu.
 */
function propagatePaddedCccdToRegistrationsAndUsers_(ss, cccdByStudentId, cccdByUnpadded) {
  // 1. Cập nhật Cột G (Cccd) trong bảng Registrations
  const regSh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  if (regSh && regSh.getLastRow() >= 2) {
    const numReg = regSh.getLastRow() - 1;
    const regVals = regSh.getRange(2, 1, numReg, 7).getValues();
    const regDispG = regSh.getRange(2, 7, numReg, 1).getDisplayValues();
    const regFmtG = regSh.getRange(2, 7, numReg, 1).getNumberFormats();
    const outG = new Array(numReg);
    let needRegWrite = false;

    for (let i = 0; i < numReg; i++) {
      const rStuId = String(regVals[i][2] || '').trim();
      const rawG = regVals[i][6];
      const dispG = String(regDispG[i][0] || '').trim();
      const fmtG = String(regFmtG[i][0] || '');
      const digitsG = extractCccdDigits_(rawG);
      const strippedG = digitsG.replace(/^0+/, '');

      let nextG = '';
      if (rStuId && cccdByStudentId[rStuId]) {
        nextG = cccdByStudentId[rStuId];
      } else if (strippedG && cccdByUnpadded[strippedG]) {
        nextG = cccdByUnpadded[strippedG];
      } else if (digitsG) {
        nextG = padCccd12_(digitsG);
      } else {
        nextG = dispG;
      }

      outG[i] = [nextG];
      if (dispG !== nextG || (nextG !== '' && fmtG !== '@') || typeof rawG === 'number') {
        needRegWrite = true;
      }
    }

    if (needRegWrite) {
      const rangeG = regSh.getRange(2, 7, numReg, 1);
      rangeG.setNumberFormat('@');
      SpreadsheetApp.flush();
      rangeG.setValues(outG);
    }
  }

  // 2. Cập nhật Cột A (Username = CCCD 12 số) cho tài khoản STUDENT trong bảng Users
  const usrSh = ss.getSheetByName(SHEETS.USERS);
  if (usrSh && usrSh.getLastRow() >= 2) {
    const numUsr = usrSh.getLastRow() - 1;
    const usrVals = usrSh.getRange(2, 1, numUsr, 5).getValues();
    const usrDispA = usrSh.getRange(2, 1, numUsr, 1).getDisplayValues();
    const usrFmtA = usrSh.getRange(2, 1, numUsr, 1).getNumberFormats();
    const outA = new Array(numUsr);
    const outPwd = new Array(numUsr);
    let needUsrWrite = false;
    let needPwdWrite = false;

    for (let i = 0; i < numUsr; i++) {
      const dispU = String(usrDispA[i][0] || '').trim();
      const fmtU = String(usrFmtA[i][0] || '');
      const curPwdHash = String(usrVals[i][1] || '');
      const role = String(usrVals[i][3] || '').trim().toUpperCase();
      const uStuId = String(usrVals[i][4] || '').trim();

      let nextU = dispU;
      if (role === ROLES.STUDENT) {
        const digitsU = extractCccdDigits_(usrVals[i][0]);
        const strippedU = digitsU.replace(/^0+/, '');
        if (uStuId && cccdByStudentId[uStuId]) {
          nextU = cccdByStudentId[uStuId];
        } else if (strippedU && cccdByUnpadded[strippedU]) {
          nextU = cccdByUnpadded[strippedU];
        } else if (digitsU) {
          nextU = padCccd12_(digitsU);
        }
        // Nếu mật khẩu vẫn đang là mặc định theo CCCD cũ thiếu số 0 thì nâng cấp luôn sang CCCD 12 số
        if (digitsU && nextU !== digitsU && curPwdHash === sha256_(digitsU)) {
          outPwd[i] = [sha256_(nextU)];
          needPwdWrite = true;
        } else {
          outPwd[i] = [curPwdHash];
        }
      } else {
        outPwd[i] = [curPwdHash];
      }

      outA[i] = [nextU];
      if (dispU !== nextU || (role === ROLES.STUDENT && nextU !== '' && fmtU !== '@')) {
        needUsrWrite = true;
      }
    }

    if (needUsrWrite) {
      const rangeA = usrSh.getRange(2, 1, numUsr, 1);
      rangeA.setNumberFormat('@');
      SpreadsheetApp.flush();
      rangeA.setValues(outA);
    }
    if (needPwdWrite) {
      usrSh.getRange(2, 2, numUsr, 1).setValues(outPwd);
    }
  }
}

/**
 * API cho phép Admin / Chuyên viên bấm đồng bộ ngay CCCD Cột K -> Cột E (đủ 12 số) trên Web App.
 */
function apiSyncStudentsCccdColKToColE(token) {
  const session = requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const stats = syncStudentsCccdColKToColE_({ forceAccountSync: true });
  logAction_(
    session,
    'SYNC_CCCD_COL_K_TO_E',
    SHEETS.STUDENTS,
    'Kiểm tra ' + stats.totalRows + ' dòng | Cột K có dữ liệu: ' + stats.rowsWithColK + ' | Cập nhật Cột E đủ 12 số: ' + stats.updatedColE
  );
  return {
    ok: true,
    stats: stats,
    students: readAllObjects_(SHEETS.STUDENTS),
    message: 'Đã đồng bộ Cột K → Cột E (tịnh tiến cùng 1 hàng, chuẩn đủ 12 số): '
      + stats.rowsWithColK + ' dòng từ Cột K, cập nhật ' + stats.updatedColE
      + ' ô Cột E (' + stats.rowsWithColE12 + ' sinh viên đạt chuẩn 12 chữ số).'
  };
}

function enrichStudentsWithSavedSignatures_(studentsList) {
  const vault = getSavedSignaturesMap_();
  return (studentsList || []).map(function (s) {
    const cleanCccd = normalizeCccd_(s.Cccd);
    const saved = vault.byCccd[cleanCccd] || vault.byStudentId[s.StudentId] || null;
    const hasSaved = Boolean(saved && (saved.SignatureDataUrl || saved.SignatureFileId));
    return Object.assign({}, s, {
      Cccd: cleanCccd,
      HasSavedSignature: hasSaved,
      SavedSignatureDataUrl: saved ? (saved.SignatureDataUrl || '') : '',
      SavedSignatureAt: saved ? (saved.UpdatedAt || '') : '',
      SavedSignatureSource: saved ? (saved.SavedSource || '') : ''
    });
  });
}

function apiGetStudents(token) {
  requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const cccdSync = syncStudentsCccdColKToColE_({ quiet: true, throttleSec: 60 });
  const list = enrichStudentsWithSavedSignatures_(readAllObjects_(SHEETS.STUDENTS));
  return {
    ok: true,
    students: list,
    cccdSync: cccdSync
  };
}

function apiSaveStudent(token, student) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  syncStudentsCccdColKToColE_({ quiet: true });

  const fullName = String(student.FullName || '').trim();
  const dob = formatDobString_(student.Dob);
  const gender = String(student.Gender || '').trim();
  const cccd = padCccd12_(student.Cccd);
  const phone = normalizePhone_(student.Phone);
  const email = String(student.Email || '').trim();
  const room = String(student.Room || '').trim();
  const note = String(student.Note || '').trim();

  if (!fullName || !cccd) {
    throw new Error('Họ và tên và Số định danh cá nhân (CCCD) là bắt buộc.');
  }
  if (cccd.length !== 12) {
    throw new Error('Số định danh cá nhân (CCCD) sau khi chuẩn hóa phải đủ 12 chữ số.');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getStudentsSheet_(ss);
  const lastRow = Math.max(1, sh.getLastRow());
  const rows = sh.getRange(1, 1, lastRow, 11).getValues();
  const now = formatDateTime_(new Date());

  let foundRow = -1;
  let studentId = String(student.StudentId || '').trim();

  for (let i = 1; i < rows.length; i++) {
    const rowId = String(rows[i][0]).trim();
    const rowCccd = normalizeCccd_(rows[i][4]);
    if (studentId && rowId === studentId) {
      foundRow = i + 1;
      break;
    }
    if (!studentId && rowCccd === cccd) {
      foundRow = i + 1;
      studentId = rowId;
      break;
    }
  }

  for (let i = 1; i < rows.length; i++) {
    if ((i + 1) !== foundRow && normalizeCccd_(rows[i][4]) === cccd) {
      throw new Error('Số định danh cá nhân ' + cccd + ' đã thuộc về sinh viên khác.');
    }
  }

  if (foundRow > 0) {
    sh.getRange(foundRow, 5).setNumberFormat('@');
    sh.getRange(foundRow, 1, 1, 10).setValues([[
      studentId, fullName, "'" + dob, gender, cccd, "'" + phone, email, room, note, now
    ]]);
    // Nếu dòng này đang có dữ liệu ở Cột K thì cập nhật đồng bộ luôn Cột K để không bị ghi đè ngược ở lần đồng bộ sau
    if (extractCccdDigits_(rows[foundRow - 1][10]) !== '') {
      const cellK = sh.getRange(foundRow, 11);
      cellK.setNumberFormat('@');
      cellK.setValue(cccd);
    }
    syncSingleStudentAccount_(studentId, fullName, cccd);
    logAction_(session, 'UPDATE_STUDENT', studentId, fullName + ' - ' + cccd);
  } else {
    studentId = generateId_('SV');
    const targetRow = sh.getLastRow() + 1;
    sh.getRange(targetRow, 5).setNumberFormat('@');
    sh.getRange(targetRow, 1, 1, 10).setValues([[
      studentId, fullName, "'" + dob, gender, cccd, "'" + phone, email, room, note, now
    ]]);
    syncSingleStudentAccount_(studentId, fullName, cccd);
    logAction_(session, 'CREATE_STUDENT', studentId, fullName + ' - ' + cccd);
  }

  return { ok: true, studentId: studentId, message: 'Lưu thông tin sinh viên thành công (CCCD chuẩn 12 số: ' + cccd + ').' };
}

function apiDeleteStudent(token, studentId) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.STUDENTS);
  const rows = sh.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === String(studentId).trim()) {
      const name = rows[i][1];
      sh.deleteRow(i + 1);
      logAction_(session, 'DELETE_STUDENT', studentId, 'Xóa sinh viên: ' + name);
      return { ok: true, message: 'Đã xóa sinh viên khỏi danh sách.' };
    }
  }
  throw new Error('Không tìm thấy sinh viên.');
}

function apiImportStudents(token, rowsData) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  if (!Array.isArray(rowsData) || rowsData.length === 0) {
    throw new Error('Danh sách import đang trống.');
  }

  syncStudentsCccdColKToColE_({ quiet: true });
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getStudentsSheet_(ss);
  const lastRow = Math.max(1, sh.getLastRow());
  const existing = sh.getRange(1, 1, lastRow, 11).getValues();
  const cccdMap = {};
  for (let i = 1; i < existing.length; i++) {
    cccdMap[normalizeCccd_(existing[i][4])] = {
      rowIndex: i + 1,
      studentId: String(existing[i][0]),
      hasColK: extractCccdDigits_(existing[i][10]) !== ''
    };
  }

  const now = formatDateTime_(new Date());
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const newRows = [];
  const toSyncAccounts = [];

  rowsData.forEach(function (item) {
    const fullName = String(item.FullName || '').trim();
    const cccd = padCccd12_(item.Cccd);
    if (!fullName || !cccd) {
      skipped++;
      return;
    }
    const dob = formatDobString_(item.Dob);
    const gender = String(item.Gender || '').trim();
    const phone = normalizePhone_(item.Phone);
    const email = String(item.Email || '').trim();
    const room = String(item.Room || '').trim();
    const note = String(item.Note || '').trim();

    if (cccdMap[cccd]) {
      const info = cccdMap[cccd];
      sh.getRange(info.rowIndex, 5).setNumberFormat('@');
      sh.getRange(info.rowIndex, 1, 1, 10).setValues([[
        info.studentId, fullName, "'" + dob, gender, cccd, "'" + phone, email, room, note, now
      ]]);
      if (info.hasColK) {
        const cellK = sh.getRange(info.rowIndex, 11);
        cellK.setNumberFormat('@');
        cellK.setValue(cccd);
      }
      toSyncAccounts.push({ studentId: info.studentId, fullName: fullName, cccd: cccd });
      updated++;
    } else {
      const newId = generateId_('SV');
      cccdMap[cccd] = { rowIndex: -1, studentId: newId, hasColK: false };
      newRows.push([
        newId, fullName, "'" + dob, gender, cccd, "'" + phone, email, room, note, now
      ]);
      toSyncAccounts.push({ studentId: newId, fullName: fullName, cccd: cccd });
      created++;
    }
  });

  if (newRows.length > 0) {
    const startAppend = sh.getLastRow() + 1;
    sh.getRange(startAppend, 5, newRows.length, 1).setNumberFormat('@');
    SpreadsheetApp.flush();
    sh.getRange(startAppend, 1, newRows.length, 10).setValues(newRows);
  }

  batchSyncStudentAccounts_(toSyncAccounts);
  logAction_(session, 'IMPORT_STUDENTS', 'Excel', 'Thêm mới: ' + created + ', Cập nhật: ' + updated + ', Bỏ qua: ' + skipped);

  return {
    ok: true,
    created: created,
    updated: updated,
    skipped: skipped,
    message: 'Import hoàn tất: Thêm mới ' + created + ', Cập nhật ' + updated + (skipped ? (', Bỏ qua ' + skipped + ' dòng thiếu dữ liệu') : '') + '. Tài khoản sinh viên đã được đồng bộ.'
  };
}

// ============================================================================
// 6. QUẢN LÝ TÀI KHOẢN (ADMIN)
// ============================================================================

function apiGetUsers(token) {
  requireAuth_(token, [ROLES.ADMIN]);
  const users = readAllObjects_(SHEETS.USERS).map(function (u) {
    return {
      Username: u.Username,
      FullName: u.FullName,
      Role: u.Role,
      StudentId: u.StudentId,
      Status: u.Status,
      CreatedAt: u.CreatedAt,
      LastLogin: u.LastLogin
    };
  });
  return { ok: true, users: users };
}

function apiSaveUser(token, userObj) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const username = String(userObj.Username || '').trim();
  const fullName = String(userObj.FullName || '').trim();
  const role = String(userObj.Role || ROLES.STAFF).toUpperCase();
  const password = String(userObj.Password || '');
  const studentId = String(userObj.StudentId || '').trim();

  if (!username || !fullName) {
    throw new Error('Tên đăng nhập và Họ tên không được để trống.');
  }
  if ([ROLES.ADMIN, ROLES.STAFF, ROLES.STUDENT].indexOf(role) === -1) {
    throw new Error('Vai trò không hợp lệ.');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.USERS);
  const rows = sh.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim().toLowerCase() === username.toLowerCase()) {
      sh.getRange(i + 1, 3, 1, 3).setValues([[fullName, role, studentId]]);
      if (password) {
        sh.getRange(i + 1, 2).setValue(sha256_(password));
      }
      logAction_(session, 'UPDATE_USER', username, 'Cập nhật tài khoản (' + role + ')');
      return { ok: true, message: 'Cập nhật tài khoản thành công.' };
    }
  }

  if (!password || password.length < 6) {
    throw new Error('Mật khẩu cho tài khoản mới phải có ít nhất 6 ký tự.');
  }
  sh.appendRow([username, sha256_(password), fullName, role, studentId, 'ACTIVE', formatDateTime_(new Date()), '']);
  logAction_(session, 'CREATE_USER', username, 'Tạo tài khoản mới (' + role + ')');
  return { ok: true, message: 'Tạo tài khoản mới thành công.' };
}

function apiToggleUserStatus(token, username) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  if (String(username).trim() === session.username) {
    throw new Error('Không thể tự khóa tài khoản đang đăng nhập.');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.USERS);
  const rows = sh.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === String(username).trim()) {
      const nextStatus = String(rows[i][5]).toUpperCase() === 'ACTIVE' ? 'LOCKED' : 'ACTIVE';
      sh.getRange(i + 1, 6).setValue(nextStatus);
      logAction_(session, 'TOGGLE_USER', username, 'Đổi trạng thái -> ' + nextStatus);
      return { ok: true, status: nextStatus, message: 'Đã đổi trạng thái tài khoản thành ' + nextStatus };
    }
  }
  throw new Error('Không tìm thấy tài khoản.');
}

function apiResetPassword(token, username, newPassword) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  if (!newPassword || String(newPassword).length < 6) {
    throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.USERS);
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === String(username).trim()) {
      sh.getRange(i + 1, 2).setValue(sha256_(newPassword));
      logAction_(session, 'RESET_PASSWORD', username, 'Admin đặt lại mật khẩu');
      return { ok: true, message: 'Đã đặt lại mật khẩu cho ' + username };
    }
  }
  throw new Error('Không tìm thấy tài khoản.');
}

function apiSyncAllStudentAccounts(token) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const cccdStats = syncStudentsCccdColKToColE_({ quiet: true });
  const students = readAllObjects_(SHEETS.STUDENTS);
  const list = students.map(function (s) {
    return { studentId: s.StudentId, fullName: s.FullName, cccd: normalizeCccd_(s.Cccd) };
  });
  const count = batchSyncStudentAccounts_(list) + (cccdStats.newAccounts || 0);
  logAction_(session, 'SYNC_STUDENT_ACCOUNTS', 'ALL', 'Đồng bộ CCCD Cột K->E (' + cccdStats.updatedColE + ' ô) & tạo mới ' + count + ' tài khoản SV');
  return {
    ok: true,
    created: count,
    cccdSync: cccdStats,
    message: 'Đã đồng bộ CCCD Cột K → Cột E (chuẩn 12 số) và tạo mới ' + count + ' tài khoản sinh viên (Username & Mật khẩu mặc định = Số ĐDCN 12 số).'
  };
}

function syncSingleStudentAccount_(studentId, fullName, cccd) {
  if (!cccd) return;
  batchSyncStudentAccounts_([{ studentId: studentId, fullName: fullName, cccd: cccd }]);
}

function batchSyncStudentAccounts_(items) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.USERS);
  const rows = sh.getDataRange().getValues();
  const existingUsers = {};
  for (let i = 1; i < rows.length; i++) {
    existingUsers[String(rows[i][0]).trim().toLowerCase()] = i + 1;
  }

  const now = formatDateTime_(new Date());
  const toAppend = [];
  items.forEach(function (it) {
    if (!it.cccd) return;
    const key = String(it.cccd).toLowerCase();
    const clean12 = padCccd12_(it.cccd);
    if (!clean12) return;
    const key12 = clean12.toLowerCase();
    if (!existingUsers[key12]) {
      existingUsers[key12] = -1;
      toAppend.push([
        clean12,
        sha256_(clean12),
        it.fullName,
        ROLES.STUDENT,
        it.studentId,
        'ACTIVE',
        now,
        ''
      ]);
    }
  });

  if (toAppend.length > 0) {
    const startRow = sh.getLastRow() + 1;
    sh.getRange(startRow, 1, toAppend.length, 1).setNumberFormat('@');
    SpreadsheetApp.flush();
    sh.getRange(startRow, 1, toAppend.length, 8).setValues(toAppend);
  }
  return toAppend.length;
}

// ============================================================================
// 7. TẠO ĐỢT HỒ SƠ (ĐƠN LẺ | CHỌN DANH SÁCH | EXCEL) & GỬI MAIL MỜI KÝ
// ============================================================================

function apiGetBatches(token) {
  requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const batches = readAllObjects_(SHEETS.BATCHES);
  const regs = readAllObjects_(SHEETS.REGISTRATIONS);

  const statsMap = {};
  regs.forEach(function (r) {
    if (!statsMap[r.BatchId]) {
      statsMap[r.BatchId] = { total: 0, choKy: 0, daGui: 0, thuHoi: 0, boSung: 0, duHoSo: 0, daDangKy: 0 };
    }
    const st = statsMap[r.BatchId];
    st.total++;
    if (r.Status === REG_STATUS.CHO_KY) st.choKy++;
    else if (r.Status === REG_STATUS.DA_GUI) st.daGui++;
    else if (r.Status === REG_STATUS.THU_HOI) st.thuHoi++;
    else if (r.Status === REG_STATUS.YEU_CAU_BO_SUNG) st.boSung++;
    else if (r.Status === REG_STATUS.DU_HO_SO) st.duHoSo++;
    else if (r.Status === REG_STATUS.DA_DANG_KY) st.daDangKy++;
  });

  const result = batches.map(function (b) {
    b.Stats = statsMap[b.BatchId] || { total: 0, choKy: 0, daGui: 0, thuHoi: 0, boSung: 0, duHoSo: 0, daDangKy: 0 };
    return b;
  }).reverse();

  return { ok: true, batches: result };
}

function apiCreateBatch(token, payload) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const mode = String(payload.mode || 'SELECTED').toUpperCase();
  const batchName = String(payload.batchName || '').trim() || ('Đợt đăng ký tạm trú ' + Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm'));
  const note = String(payload.note || '').trim();
  const sendInviteNow = Boolean(payload.sendInviteEmail);
  const deferInviteEmails = Boolean(payload.deferInviteEmails);

  syncStudentsCccdColKToColE_({ quiet: true, throttleSec: 60 });
  let targetStudents = [];
  const allStudents = readAllObjects_(SHEETS.STUDENTS);
  const studentById = {};
  const studentByCccd = {};
  allStudents.forEach(function (s) {
    studentById[s.StudentId] = s;
    studentByCccd[normalizeCccd_(s.Cccd)] = s;
  });

  if (mode === 'SINGLE' || mode === 'SELECTED') {
    const ids = Array.isArray(payload.studentIds) ? payload.studentIds : [];
    const seen = {};
    ids.forEach(function (id) {
      if (studentById[id] && !seen[id]) {
        seen[id] = true;
        targetStudents.push(studentById[id]);
      }
    });
  } else if (mode === 'EXCEL') {
    const excelRows = Array.isArray(payload.excelRows) ? payload.excelRows : [];
    if (excelRows.length === 0) {
      throw new Error('File Excel không có dòng dữ liệu hợp lệ.');
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const stuSheet = ss.getSheetByName(SHEETS.STUDENTS);
    const now = formatDateTime_(new Date());
    const newStuRows = [];
    const toSyncAcc = [];
    const seenCccd = {};

    excelRows.forEach(function (row) {
      const cccd = normalizeCccd_(row.Cccd);
      const fullName = String(row.FullName || '').trim();
      if (!cccd || seenCccd[cccd]) return;
      seenCccd[cccd] = true;

      if (studentByCccd[cccd]) {
        // Nếu file Excel có bổ sung Email/SĐT mới cho SV cũ đang thiếu thì cập nhật luôn
        const curStu = studentByCccd[cccd];
        if (!curStu.Email && row.Email) curStu.Email = String(row.Email).trim();
        if (!curStu.Phone && row.Phone) curStu.Phone = normalizePhone_(row.Phone);
        targetStudents.push(curStu);
      } else if (fullName) {
        const newId = generateId_('SV');
        const dob = formatDobString_(row.Dob);
        const gender = String(row.Gender || '').trim();
        const phone = normalizePhone_(row.Phone);
        const email = String(row.Email || '').trim();
        const room = String(row.Room || '').trim();
        newStuRows.push([newId, fullName, "'" + dob, gender, cccd, "'" + phone, email, room, 'Tạo từ Excel đợt hồ sơ', now]);
        const stuObj = {
          StudentId: newId, FullName: fullName, Dob: dob, Gender: gender,
          Cccd: cccd, Phone: phone, Email: email, Room: room
        };
        studentByCccd[cccd] = stuObj;
        targetStudents.push(stuObj);
        toSyncAcc.push({ studentId: newId, fullName: fullName, cccd: cccd });
      }
    });

    if (newStuRows.length > 0) {
      const startStuRow = stuSheet.getLastRow() + 1;
      stuSheet.getRange(startStuRow, 5, newStuRows.length, 1).setNumberFormat('@');
      SpreadsheetApp.flush();
      stuSheet.getRange(startStuRow, 1, newStuRows.length, 10).setValues(newStuRows);
      batchSyncStudentAccounts_(toSyncAcc);
    }
  } else {
    throw new Error('Chế độ tạo hồ sơ không hợp lệ.');
  }

  if (targetStudents.length === 0) {
    throw new Error('Không có sinh viên hợp lệ nào được chọn để tạo hồ sơ.');
  }

  batchSyncStudentAccounts_(targetStudents.map(function (s) {
    return { studentId: s.StudentId, fullName: s.FullName, cccd: normalizeCccd_(s.Cccd) };
  }));

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const batchId = generateId_('DOT');
  const now = formatDateTime_(new Date());
  const cfg = getConfigMap_();
  const baseUrl = getEffectiveWebAppUrl_(cfg);

  ss.getSheetByName(SHEETS.BATCHES).appendRow([
    batchId, batchName, session.username, now, targetStudents.length, 'OPEN',
    '', '', '', '', '', '', note
  ]);

  const autoApplySavedSig = Boolean(payload.autoApplySavedSignature);
  let savedSigStatus = String(payload.savedSigTargetStatus || REG_STATUS.DU_HO_SO).toUpperCase().trim();
  if ([REG_STATUS.DA_GUI, REG_STATUS.DU_HO_SO].indexOf(savedSigStatus) === -1) {
    savedSigStatus = REG_STATUS.DU_HO_SO;
  }
  const savedVault = autoApplySavedSig ? getSavedSignaturesMap_() : { byCccd: {}, byStudentId: {} };

  const hmacSecret = getHmacSecret_();
  let sentMailCount = 0;
  let autoAppliedSigCount = 0;
  const pendingInviteRegIds = [];

  const regRows = targetStudents.map(function (s, idx) {
    const regId = generateId_('HS') + '_' + idx;
    const cleanCccd = normalizeCccd_(s.Cccd);
    const signToken = generateEncryptedSignToken_(regId, s.StudentId, cleanCccd, cfg, hmacSecret);
    let inviteSentAt = '';
    let lastMailType = '';
    const stuEmail = String(s.Email || '').trim();

    let rowStatus = REG_STATUS.CHO_KY;
    let sigFileId = '';
    let sigDataUrl = '';
    let signedAt = '';
    let submittedAt = '';
    let checkedBy = '';
    let checkedAt = '';
    let staffNote = '';

    const savedEntry = autoApplySavedSig ? (savedVault.byCccd[cleanCccd] || savedVault.byStudentId[s.StudentId] || null) : null;
    if (savedEntry && (savedEntry.SignatureFileId || savedEntry.SignatureDataUrl)) {
      const copied = cloneSavedSignatureToRegFolder_(savedEntry, cleanCccd, regId);
      sigFileId = copied.fileId;
      sigDataUrl = copied.dataUrl;
      rowStatus = savedSigStatus;
      signedAt = now;
      submittedAt = now;
      staffNote = 'Tự động áp dụng chữ ký đã lưu (' + (savedEntry.UpdatedAt || 'kho lưu trữ') + ')';
      if (savedSigStatus === REG_STATUS.DU_HO_SO) {
        checkedBy = session.username;
        checkedAt = now;
      }
      autoAppliedSigCount++;
    } else if (sendInviteNow && baseUrl && stuEmail && stuEmail.indexOf('@') > -1) {
      if (deferInviteEmails) {
        pendingInviteRegIds.push(regId);
      } else {
        try {
          sendInviteSignEmail_({
            to: stuEmail,
            fullName: s.FullName,
            dob: formatDobString_(s.Dob),
            cccd: cleanCccd,
            regId: regId,
            batchName: batchName,
            signToken: signToken,
            baseUrl: baseUrl,
            cfg: cfg,
            staffNote: ''
          });
          inviteSentAt = now;
          lastMailType = 'INVITE_SIGN';
          sentMailCount++;
        } catch (e) {}
      }
    }

    return [
      regId,
      batchId,
      s.StudentId,
      s.FullName,
      "'" + formatDobString_(s.Dob),
      s.Gender,
      cleanCccd,
      "'" + normalizePhone_(s.Phone),
      stuEmail,
      rowStatus,
      sigFileId, sigDataUrl, signedAt, submittedAt, '',
      checkedBy, checkedAt, staffNote, '', '', now,
      signToken, inviteSentAt, '', '', lastMailType
    ];
  });

  const regSheet = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const startRegRow = regSheet.getLastRow() + 1;
  regSheet.getRange(startRegRow, 7, regRows.length, 1).setNumberFormat('@');
  SpreadsheetApp.flush();
  regSheet.getRange(startRegRow, 1, regRows.length, 26).setValues(regRows);

  logAction_(
    session,
    'CREATE_BATCH_' + mode,
    batchId,
    batchName + ' (' + targetStudents.length + ' SV, tự gắn ' + autoAppliedSigCount + ' chữ ký lưu, gửi ' + sentMailCount + ' email)'
  );

  let message = 'Đã tạo đợt hồ sơ "' + batchName + '" cho ' + targetStudents.length + ' sinh viên.';
  if (autoAppliedSigCount > 0) {
    message += ' Đã tự động gắn chữ ký lưu sẵn cho ' + autoAppliedSigCount + ' sinh viên.';
  }
  if (sendInviteNow) {
    if (!baseUrl) {
      message += ' (Chưa gửi email tự động do chưa cấu hình URL Web App).';
    } else if (deferInviteEmails && pendingInviteRegIds.length > 0) {
      message += ' Đang gửi ' + pendingInviteRegIds.length + ' email mời ký ở chế độ nền...';
    } else {
      message += ' Đã gửi ' + sentMailCount + ' email mời ký điện tử cho các sinh viên chưa có chữ ký.';
    }
  }

  let latestBatches = null;
  try { latestBatches = apiGetBatches(token).batches; } catch (bErr) {}

  return {
    ok: true,
    batchId: batchId,
    batchName: batchName,
    count: targetStudents.length,
    autoAppliedSigCount: autoAppliedSigCount,
    sentMailCount: sentMailCount,
    pendingInviteRegIds: pendingInviteRegIds,
    batches: latestBatches,
    message: message
  };
}

function apiDeleteBatch(token, batchId) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const bSheet = ss.getSheetByName(SHEETS.BATCHES);
  const bRows = bSheet.getDataRange().getValues();
  let deleted = false;
  for (let i = bRows.length - 1; i >= 1; i--) {
    if (String(bRows[i][0]) === String(batchId)) {
      bSheet.deleteRow(i + 1);
      deleted = true;
      break;
    }
  }
  if (!deleted) throw new Error('Không tìm thấy đợt hồ sơ.');

  const rSheet = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rRows = rSheet.getDataRange().getValues();
  for (let i = rRows.length - 1; i >= 1; i--) {
    if (String(rRows[i][1]) === String(batchId)) {
      rSheet.deleteRow(i + 1);
    }
  }

  logAction_(session, 'DELETE_BATCH', batchId, 'Xóa đợt hồ sơ và toàn bộ phiếu liên quan');
  return { ok: true, message: 'Đã xóa đợt hồ sơ thành công.' };
}

// ============================================================================
// 8. KIỂM TRA XONG, ĐĂNG KÝ XONG & TRẢ HỒ SƠ (KÈM TỰ ĐỘNG BÁO MAIL CHO SV)
// ============================================================================

function apiGetRegistrations(token, filter) {
  requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const f = filter || {};
  let regs = readAllObjects_(SHEETS.REGISTRATIONS);
  const batches = readAllObjects_(SHEETS.BATCHES);
  const batchNameMap = {};
  batches.forEach(function (b) { batchNameMap[b.BatchId] = b.BatchName; });

  if (f.batchId && f.batchId !== 'ALL') {
    regs = regs.filter(function (r) { return r.BatchId === f.batchId; });
  }
  if (f.status && f.status !== 'ALL') {
    regs = regs.filter(function (r) { return r.Status === f.status; });
  }

  const cfg = getConfigMap_();
  const hmacSecret = getHmacSecret_();
  const baseUrl = getEffectiveWebAppUrl_(cfg);
  const sep = baseUrl ? (baseUrl.indexOf('?') === -1 ? '?' : '&') : '';
  const savedVault = getSavedSignaturesMap_();

  const list = regs.map(function (r) {
    const cleanCccd = normalizeCccd_(r.Cccd);
    const sToken = r.SignToken || generateEncryptedSignToken_(r.RegId, r.StudentId, cleanCccd, cfg, hmacSecret);
    const savedEntry = savedVault.byCccd[cleanCccd] || savedVault.byStudentId[r.StudentId] || null;
    const hasSavedSig = Boolean(savedEntry && (savedEntry.SignatureFileId || savedEntry.SignatureDataUrl));
    return {
      RegId: r.RegId,
      BatchId: r.BatchId,
      BatchName: batchNameMap[r.BatchId] || r.BatchId,
      StudentId: r.StudentId,
      FullName: r.FullName,
      Dob: formatDobString_(r.Dob),
      Gender: r.Gender,
      Cccd: cleanCccd,
      Phone: normalizePhone_(r.Phone),
      Email: r.Email,
      Status: r.Status,
      HasSignature: Boolean(r.SignatureFileId || r.SignatureDataUrl),
      SignatureDataUrl: r.SignatureDataUrl || '',
      HasSavedSignature: hasSavedSig,
      SavedSignatureDataUrl: savedEntry ? (savedEntry.SignatureDataUrl || '') : '',
      SavedSignatureAt: savedEntry ? (savedEntry.UpdatedAt || '') : '',
      SignedAt: r.SignedAt,
      SubmittedAt: r.SubmittedAt,
      RecalledAt: r.RecalledAt,
      CheckedBy: r.CheckedBy,
      CheckedAt: r.CheckedAt,
      StaffNote: r.StaffNote,
      PdfUrl: r.PdfUrl,
      UpdatedAt: r.UpdatedAt,
      InviteSentAt: r.InviteSentAt || '',
      RegisteredBy: r.RegisteredBy || '',
      RegisteredAt: r.RegisteredAt || '',
      LastMailType: r.LastMailType || '',
      DirectSignUrl: baseUrl ? (baseUrl + sep + 'mode=direct_sign&signToken=' + encodeURIComponent(sToken)) : ''
    };
  }).reverse();

  return { ok: true, registrations: list };
}

function apiGetSignatureImage(token, regId) {
  requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF, ROLES.STUDENT]);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(regId)) {
      if (rows[i][11]) {
        return { ok: true, dataUrl: String(rows[i][11]) };
      }
      if (rows[i][10]) {
        const blob = DriveApp.getFileById(String(rows[i][10])).getBlob();
        const b64 = Utilities.base64Encode(blob.getBytes());
        return { ok: true, dataUrl: 'data:image/png;base64,' + b64 };
      }
      return { ok: false, message: 'Chưa có chữ ký.' };
    }
  }
  throw new Error('Không tìm thấy hồ sơ.');
}

function apiVerifyRegistration(token, payload) {
  const session = requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const regId = String(payload.regId || '').trim();
  const decision = String(payload.decision || '').toUpperCase();
  const staffNote = String(payload.staffNote || '').trim();

  const allowedDecisions = [
    REG_STATUS.DU_HO_SO,
    REG_STATUS.DA_DANG_KY,
    REG_STATUS.YEU_CAU_BO_SUNG,
    REG_STATUS.DA_GUI
  ];
  if (allowedDecisions.indexOf(decision) === -1) {
    throw new Error('Trạng thái cập nhật không hợp lệ.');
  }
  if (decision === REG_STATUS.YEU_CAU_BO_SUNG && !staffNote) {
    throw new Error('Vui lòng nhập ghi chú yêu cầu làm lại khi trả hồ sơ cho sinh viên.');
  }

  const cfg = getConfigMap_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();
  const batches = readAllObjects_(SHEETS.BATCHES);
  const batchMap = {};
  batches.forEach(function (b) { batchMap[b.BatchId] = b.BatchName; });
  const now = formatDateTime_(new Date());

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === regId) {
      if ((decision === REG_STATUS.DU_HO_SO || decision === REG_STATUS.DA_DANG_KY) && !rows[i][10] && !rows[i][11]) {
        throw new Error('Hồ sơ chưa có chữ ký sinh viên, không thể xác nhận Kiểm tra xong / Đăng ký xong.');
      }

      sh.getRange(i + 1, 10).setValue(decision);
      sh.getRange(i + 1, 21).setValue(now);

      if (decision === REG_STATUS.DA_DANG_KY) {
        if (!rows[i][15]) {
          sh.getRange(i + 1, 16, 1, 2).setValues([[session.username, now]]);
        }
        if (staffNote) sh.getRange(i + 1, 18).setValue(staffNote);
        sh.getRange(i + 1, 24, 1, 2).setValues([[session.username, now]]);
      } else {
        sh.getRange(i + 1, 16, 1, 3).setValues([[session.username, now, staffNote]]);
      }

      // Gửi email thông báo tự động cho sinh viên
      let mailSent = false;
      const email = String(rows[i][8] || '').trim();
      const fullName = String(rows[i][3]);
      const cccd = normalizeCccd_(rows[i][6]);
      const batchName = batchMap[String(rows[i][1])] || String(rows[i][1]);

      if (email && email.indexOf('@') > -1) {
        try {
          if (decision === REG_STATUS.DU_HO_SO && String(cfg.AUTO_EMAIL_ON_CHECKED || 'TRUE').toUpperCase() === 'TRUE') {
            mailSent = sendStatusNotificationEmail_({
              type: 'CHECKED_OK',
              to: email,
              fullName: fullName,
              cccd: cccd,
              regId: regId,
              batchName: batchName,
              timestamp: now,
              staffNote: staffNote,
              pdfUrl: String(rows[i][19] || ''),
              cfg: cfg
            });
            if (mailSent) sh.getRange(i + 1, 26).setValue('CHECKED_OK');
          } else if (decision === REG_STATUS.DA_DANG_KY && String(cfg.AUTO_EMAIL_ON_REGISTERED || 'TRUE').toUpperCase() === 'TRUE') {
            mailSent = sendStatusNotificationEmail_({
              type: 'REGISTERED_OK',
              to: email,
              fullName: fullName,
              cccd: cccd,
              regId: regId,
              batchName: batchName,
              timestamp: now,
              staffNote: staffNote,
              pdfUrl: String(rows[i][19] || ''),
              cfg: cfg
            });
            if (mailSent) sh.getRange(i + 1, 26).setValue('REGISTERED_OK');
          } else if (decision === REG_STATUS.YEU_CAU_BO_SUNG) {
            const baseUrl = getEffectiveWebAppUrl_(cfg);
            if (baseUrl) {
              const newSignToken = generateEncryptedSignToken_(regId, String(rows[i][2]), cccd);
              sendInviteSignEmail_({
                to: email,
                fullName: fullName,
                dob: formatDobString_(rows[i][4]),
                cccd: cccd,
                regId: regId,
                batchName: batchName,
                signToken: newSignToken,
                baseUrl: baseUrl,
                cfg: cfg,
                staffNote: staffNote
              });
              sh.getRange(i + 1, 22, 1, 2).setValues([[newSignToken, now]]);
              sh.getRange(i + 1, 26).setValue('RETURNED');
              mailSent = true;
            }
          }
        } catch (mailErr) {}
      }

      logAction_(session, 'VERIFY_REG', regId, decision + (mailSent ? ' (Đã gửi email SV)' : ''));

      let msg = '';
      if (decision === REG_STATUS.DU_HO_SO) {
        msg = 'Đã xác nhận KIỂM TRA XONG (Đủ hồ sơ)' + (mailSent ? ' và gửi email thông báo cho sinh viên.' : '.');
      } else if (decision === REG_STATUS.DA_DANG_KY) {
        msg = 'Đã xác nhận ĐĂNG KÝ XONG tạm trú' + (mailSent ? ' và gửi email thông báo cho sinh viên.' : '.');
      } else {
        msg = 'Đã trả hồ sơ yêu cầu làm lại' + (mailSent ? ' và gửi email kèm link ký lại cho sinh viên.' : '.');
      }
      return { ok: true, mailSent: mailSent, message: msg };
    }
  }
  throw new Error('Không tìm thấy hồ sơ.');
}

/**
 * QUYỀN ADMIN: Ký điện tử thay cho sinh viên trên hồ sơ Mẫu CT01 (vị trí NGƯỜI KÊ KHAI).
 * Hỗ trợ vẽ chữ ký trực tiếp, tải/dán ảnh chữ ký tách nền, cập nhật SĐT/Email nếu thiếu,
 * chọn trạng thái sau khi ký thay (DA_GUI / DU_HO_SO / DA_DANG_KY), tùy chọn gửi email báo SV và ghi nhận vào Logs.
 */
function apiAdminSignOnBehalf(token, payload) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const p = payload || {};
  const regId = String(p.regId || '').trim();
  const signatureBase64 = String(p.signatureBase64 || '');

  if (!regId) {
    throw new Error('Thiếu mã hồ sơ cần ký thay.');
  }
  if (!signatureBase64 || signatureBase64.indexOf('data:image/png;base64,') !== 0) {
    throw new Error('Dữ liệu chữ ký không hợp lệ (yêu cầu ảnh PNG nền trong suốt).');
  }

  const allowedStatuses = [REG_STATUS.DA_GUI, REG_STATUS.DU_HO_SO, REG_STATUS.DA_DANG_KY];
  let targetStatus = String(p.nextStatus || REG_STATUS.DU_HO_SO).toUpperCase().trim();
  if (allowedStatuses.indexOf(targetStatus) === -1) {
    targetStatus = REG_STATUS.DA_GUI;
  }

  const shouldSendEmail = p.sendEmail !== undefined ? Boolean(p.sendEmail) : true;
  const customNote = String(p.staffNote || '').trim();
  const hasPhoneInput = p.phone !== undefined;
  const hasEmailInput = p.email !== undefined;
  const cleanPhoneInput = hasPhoneInput ? normalizePhone_(p.phone) : '';
  const cleanEmailInput = hasEmailInput ? String(p.email || '').trim() : '';

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === regId) {
      const rowBatchId = String(rows[i][1]);
      const rowStudentId = String(rows[i][2]);
      const fullName = String(rows[i][3]);
      const rowCccd = normalizeCccd_(rows[i][6]);
      const finalPhone = hasPhoneInput ? cleanPhoneInput : normalizePhone_(rows[i][7]);
      const finalEmail = hasEmailInput ? cleanEmailInput : String(rows[i][8] || '').trim();
      const now = formatDateTime_(new Date());

      // Cập nhật SĐT / Email trên hồ sơ và đồng bộ sang bảng Students nếu Admin có chỉnh sửa
      if (hasPhoneInput || hasEmailInput) {
        sh.getRange(i + 1, 8, 1, 2).setValues([["'" + finalPhone, finalEmail]]);
        try {
          const stuSheet = ss.getSheetByName(SHEETS.STUDENTS);
          if (stuSheet) {
            const stuRows = stuSheet.getDataRange().getValues();
            for (let s = 1; s < stuRows.length; s++) {
              if (String(stuRows[s][0]) === rowStudentId || normalizeCccd_(stuRows[s][4]) === rowCccd) {
                stuSheet.getRange(s + 1, 6, 1, 2).setValues([["'" + finalPhone, finalEmail]]);
                stuSheet.getRange(s + 1, 10).setValue(now);
                break;
              }
            }
          }
        } catch (syncStuErr) {}
      }

      // Lưu tệp ảnh chữ ký PNG nền trong suốt vào thư mục ChuKy_SinhVien trên Google Drive
      const b64Body = signatureBase64.split(',')[1];
      const bytes = Utilities.base64Decode(b64Body);
      const blob = Utilities.newBlob(bytes, 'image/png', 'SIG_ADMIN_KY_THAY_' + rowCccd + '_' + regId + '.png');
      const sigFolder = getOrCreateSubFolder_(getRootFolder_(), 'ChuKy_SinhVien');

      const oldFileId = String(rows[i][10] || '').trim();
      if (oldFileId && !isDriveFileSharedWithOtherReg_(rows, i, oldFileId)) {
        try { DriveApp.getFileById(oldFileId).setTrashed(true); } catch (trashErr) {}
      }
      const savedFile = sigFolder.createFile(blob);
      const savedFileId = savedFile.getId();
      const storedDataUrl = signatureBase64.length <= 45000 ? signatureBase64 : '';
      const submittedAt = String(rows[i][13] || '').trim() || now;
      const noteToSave = customNote || ('Admin (' + session.username + ') ký thay hồ sơ');

      let nextChkBy = String(rows[i][15] || '');
      let nextChkAt = String(rows[i][16] || '');
      let nextRegBy = String(rows[i][23] || '');
      let nextRegAt = String(rows[i][24] || '');
      let nextMailType = String(rows[i][25] || '');

      if (targetStatus === REG_STATUS.DU_HO_SO) {
        nextChkBy = session.username;
        nextChkAt = now;
      } else if (targetStatus === REG_STATUS.DA_DANG_KY) {
        nextChkBy = nextChkBy.trim() || session.username;
        nextChkAt = nextChkAt.trim() || now;
        nextRegBy = session.username;
        nextRegAt = now;
      }

      // Tùy chọn gửi email thông báo cho sinh viên
      let mailSent = false;
      if (shouldSendEmail && finalEmail && finalEmail.indexOf('@') > -1) {
        try {
          const cfg = getConfigMap_();
          const batches = readAllObjects_(SHEETS.BATCHES);
          const bFound = batches.find(function (b) { return b.BatchId === rowBatchId; });
          const batchName = bFound ? bFound.BatchName : rowBatchId;

          if (targetStatus === REG_STATUS.DA_GUI) {
            mailSent = sendSignedConfirmationEmail_({
              to: finalEmail,
              fullName: fullName,
              cccd: rowCccd,
              regId: regId,
              batchName: batchName,
              signedAt: now,
              cfg: cfg
            });
            if (mailSent) nextMailType = 'SIGNED_OK';
          } else if (targetStatus === REG_STATUS.DU_HO_SO) {
            mailSent = sendStatusNotificationEmail_({
              type: 'CHECKED_OK',
              to: finalEmail,
              fullName: fullName,
              cccd: rowCccd,
              regId: regId,
              batchName: batchName,
              timestamp: now,
              staffNote: customNote,
              pdfUrl: String(rows[i][19] || ''),
              cfg: cfg
            });
            if (mailSent) nextMailType = 'CHECKED_OK';
          } else if (targetStatus === REG_STATUS.DA_DANG_KY) {
            mailSent = sendStatusNotificationEmail_({
              type: 'REGISTERED_OK',
              to: finalEmail,
              fullName: fullName,
              cccd: rowCccd,
              regId: regId,
              batchName: batchName,
              timestamp: now,
              staffNote: customNote,
              pdfUrl: String(rows[i][19] || ''),
              cfg: cfg
            });
            if (mailSent) nextMailType = 'REGISTERED_OK';
          }
        } catch (mailErr) {}
      }

      // Gộp toàn bộ cập nhật cột J..Z (10..26) vào đúng 1 lệnh setValues duy nhất
      sh.getRange(i + 1, 10, 1, 17).setValues([[
        targetStatus,
        savedFileId,
        storedDataUrl,
        now,
        submittedAt,
        rows[i][14] || '',
        nextChkBy,
        nextChkAt,
        noteToSave,
        rows[i][18] || '',
        rows[i][19] || '',
        now,
        rows[i][21] || '',
        rows[i][22] || '',
        nextRegBy,
        nextRegAt,
        nextMailType
      ]]);

      const saveForFuture = p.saveForFuture !== undefined ? Boolean(p.saveForFuture) : true;
      if (saveForFuture) {
        try {
          upsertStudentSavedSignature_({
            cccd: rowCccd,
            studentId: rowStudentId,
            fullName: fullName,
            signatureBase64: signatureBase64,
            reuseFileId: savedFileId,
            source: 'ADMIN_PROXY',
            updatedBy: session.username
          });
        } catch (saveErr) {}
      }

      logAction_(
        session,
        'ADMIN_SIGN_ON_BEHALF',
        regId,
        'Admin ký thay hồ sơ CT01 cho ' + fullName + ' (' + rowCccd + ') -> ' + targetStatus +
          (saveForFuture ? ' [Đã lưu chữ ký]' : '') + (mailSent ? ' (Đã gửi email SV)' : '')
      );

      const statusTextMap = {};
      statusTextMap[REG_STATUS.DA_GUI] = 'Đã ký gửi - Chờ kiểm tra';
      statusTextMap[REG_STATUS.DU_HO_SO] = 'Đã kiểm tra xong (Đủ hồ sơ)';
      statusTextMap[REG_STATUS.DA_DANG_KY] = 'Đã đăng ký xong';

      return {
        ok: true,
        regId: regId,
        studentId: rowStudentId,
        cccd: rowCccd,
        phone: finalPhone,
        email: finalEmail,
        status: targetStatus,
        signedAt: now,
        submittedAt: submittedAt,
        checkedBy: nextChkBy,
        checkedAt: nextChkAt,
        registeredBy: nextRegBy,
        registeredAt: nextRegAt,
        staffNote: noteToSave,
        lastMailType: nextMailType,
        savedForFuture: saveForFuture,
        mailSent: mailSent,
        signatureDataUrl: storedDataUrl,
        message: 'Admin đã ký thay hồ sơ CT01 cho sinh viên ' + fullName + ' và chuyển sang "' + (statusTextMap[targetStatus] || targetStatus) + '"' +
          (mailSent ? ' (đã gửi email thông báo).' : '.')
      };
    }
  }
  throw new Error('Không tìm thấy hồ sơ cần ký thay.');
}

function apiBatchVerifyRegistrations(token, regIds, decision, staffNote) {
  const session = requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  if (!Array.isArray(regIds) || regIds.length === 0) {
    throw new Error('Chưa chọn hồ sơ nào.');
  }
  const targetDecision = String(decision || '').toUpperCase();
  if ([REG_STATUS.DU_HO_SO, REG_STATUS.DA_DANG_KY].indexOf(targetDecision) === -1) {
    throw new Error('Trạng thái cập nhật hàng loạt không hợp lệ.');
  }

  const cfg = getConfigMap_();
  const autoMailChecked = String(cfg.AUTO_EMAIL_ON_CHECKED || 'TRUE').toUpperCase() === 'TRUE';
  const autoMailRegistered = String(cfg.AUTO_EMAIL_ON_REGISTERED || 'TRUE').toUpperCase() === 'TRUE';

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();
  const batches = readAllObjects_(SHEETS.BATCHES);
  const batchMap = {};
  batches.forEach(function (b) { batchMap[b.BatchId] = b.BatchName; });

  const idSet = {};
  regIds.forEach(function (id) { idSet[String(id)] = true; });
  const now = formatDateTime_(new Date());

  let count = 0;
  let skippedNoSig = 0;
  let mailSentCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const rId = String(rows[i][0]);
    if (!idSet[rId]) continue;

    if (!rows[i][10] && !rows[i][11]) {
      skippedNoSig++;
      continue;
    }

    const prevStatus = String(rows[i][9]);
    sh.getRange(i + 1, 10).setValue(targetDecision);
    sh.getRange(i + 1, 21).setValue(now);

    if (targetDecision === REG_STATUS.DA_DANG_KY) {
      if (!rows[i][15]) sh.getRange(i + 1, 16, 1, 2).setValues([[session.username, now]]);
      sh.getRange(i + 1, 24, 1, 2).setValues([[session.username, now]]);
    } else {
      sh.getRange(i + 1, 16, 1, 3).setValues([[session.username, now, staffNote || '']]);
    }
    count++;

    // Gửi email nếu chuyển trạng thái mới sang Kiểm tra xong hoặc Đăng ký xong
    const email = String(rows[i][8] || '').trim();
    if (email && email.indexOf('@') > -1 && prevStatus !== targetDecision) {
      const shouldSend = (targetDecision === REG_STATUS.DU_HO_SO && autoMailChecked) ||
                         (targetDecision === REG_STATUS.DA_DANG_KY && autoMailRegistered);
      if (shouldSend) {
        try {
          const mailType = targetDecision === REG_STATUS.DA_DANG_KY ? 'REGISTERED_OK' : 'CHECKED_OK';
          const sent = sendStatusNotificationEmail_({
            type: mailType,
            to: email,
            fullName: String(rows[i][3]),
            cccd: normalizeCccd_(rows[i][6]),
            regId: rId,
            batchName: batchMap[String(rows[i][1])] || String(rows[i][1]),
            timestamp: now,
            staffNote: staffNote || '',
            pdfUrl: String(rows[i][19] || ''),
            cfg: cfg
          });
          if (sent) {
            sh.getRange(i + 1, 26).setValue(mailType);
            mailSentCount++;
          }
        } catch (e) {}
      }
    }
  }

  logAction_(session, 'BATCH_VERIFY', targetDecision, 'Cập nhật ' + count + ' hồ sơ, gửi ' + mailSentCount + ' email');
  const statusLabel = targetDecision === REG_STATUS.DA_DANG_KY ? 'ĐĂNG KÝ XONG' : 'KIỂM TRA XONG (Đủ hồ sơ)';
  return {
    ok: true,
    count: count,
    mailSentCount: mailSentCount,
    skippedNoSig: skippedNoSig,
    message: 'Đã chuyển ' + count + ' hồ sơ sang "' + statusLabel + '", tự động gửi ' + mailSentCount + ' email báo sinh viên' +
      (skippedNoSig ? (' (bỏ qua ' + skippedNoSig + ' hồ sơ chưa có chữ ký)') : '') + '.'
  };
}

/**
 * Xác nhận cả đợt hồ sơ đã hoàn tất đăng ký tạm trú (DA_DANG_KY) và gửi email cho toàn bộ sinh viên đủ điều kiện.
 */
function apiMarkBatchRegistered(token, batchId) {
  requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const regs = readAllObjects_(SHEETS.REGISTRATIONS);
  const eligibleIds = regs
    .filter(function (r) {
      return r.BatchId === batchId &&
             (r.Status === REG_STATUS.DU_HO_SO || r.Status === REG_STATUS.DA_GUI) &&
             Boolean(r.SignatureFileId || r.SignatureDataUrl);
    })
    .map(function (r) { return r.RegId; });

  if (eligibleIds.length === 0) {
    throw new Error('Không có hồ sơ đã ký / kiểm tra xong nào trong đợt này để xác nhận Đăng ký xong.');
  }
  return apiBatchVerifyRegistrations(token, eligibleIds, REG_STATUS.DA_DANG_KY, '');
}

// ============================================================================
// 9. CỔNG SINH VIÊN (ĐĂNG NHẬP BẰNG SỐ ĐDCN)
// ============================================================================

function apiGetStudentPortal(token) {
  const session = requireAuth_(token, [ROLES.STUDENT]);
  return buildStudentPortalDataInternal_(session, false);
}

function buildStudentPortalDataInternal_(session, fromFastLogin) {
  syncStudentsCccdColKToColE_({ quiet: true, throttleSec: fromFastLogin ? 120 : 45 });
  const students = readAllObjects_(SHEETS.STUDENTS);
  const student = students.find(function (s) {
    return s.StudentId === session.studentId || normalizeCccd_(s.Cccd) === normalizeCccd_(session.username);
  });
  if (!student) {
    throw new Error('Không tìm thấy dữ liệu sinh viên gắn với tài khoản này.');
  }

  const batches = readAllObjects_(SHEETS.BATCHES);
  const batchMap = {};
  batches.forEach(function (b) { batchMap[b.BatchId] = b; });

  const regs = readAllObjects_(SHEETS.REGISTRATIONS)
    .filter(function (r) {
      return r.StudentId === student.StudentId || normalizeCccd_(r.Cccd) === normalizeCccd_(student.Cccd);
    })
    .map(function (r) {
      const b = batchMap[r.BatchId] || {};
      return {
        RegId: r.RegId,
        BatchId: r.BatchId,
        BatchName: b.BatchName || r.BatchId,
        BatchStatus: b.Status || 'OPEN',
        BatchCreatedAt: b.CreatedAt || '',
        FullName: r.FullName,
        Dob: formatDobString_(r.Dob),
        Gender: r.Gender,
        Cccd: normalizeCccd_(r.Cccd),
        Phone: normalizePhone_(r.Phone),
        Email: r.Email,
        Status: r.Status,
        HasSignature: Boolean(r.SignatureFileId || r.SignatureDataUrl),
        SignatureDataUrl: r.SignatureDataUrl || '',
        SignedAt: r.SignedAt,
        SubmittedAt: r.SubmittedAt,
        RecalledAt: r.RecalledAt,
        CheckedBy: r.CheckedBy,
        CheckedAt: r.CheckedAt,
        RegisteredAt: r.RegisteredAt || '',
        StaffNote: r.StaffNote,
        PdfUrl: '',
        UpdatedAt: r.UpdatedAt
      };
    }).reverse();

  const cleanStuCccd = normalizeCccd_(student.Cccd);
  const savedEntry = findStudentSavedSignature_(cleanStuCccd, student.StudentId);
  const savedDataUrl = savedEntry ? resolveSavedSignatureDataUrl_(savedEntry) : '';

  return {
    ok: true,
    student: {
      StudentId: student.StudentId,
      FullName: student.FullName,
      Dob: formatDobString_(student.Dob),
      Gender: student.Gender,
      Cccd: cleanStuCccd,
      Phone: normalizePhone_(student.Phone),
      Email: student.Email,
      Room: student.Room
    },
    savedSignature: {
      hasSaved: Boolean(savedDataUrl),
      dataUrl: savedDataUrl,
      updatedAt: savedEntry ? (savedEntry.UpdatedAt || '') : '',
      source: savedEntry ? (savedEntry.SavedSource || '') : ''
    },
    registrations: regs,
    config: getPublicConfig_(ROLES.STUDENT)
  };
}

function apiStudentUpdateContact(token, phone, email) {
  const session = requireAuth_(token, [ROLES.STUDENT]);
  const cfg = getConfigMap_();
  if (String(cfg.ALLOW_STUDENT_EDIT_CONTACT).toUpperCase() !== 'TRUE') {
    throw new Error('Quản trị viên hiện không bật quyền tự sửa SĐT/Email. Vui lòng báo Chuyên viên KTX.');
  }

  const cleanPhone = normalizePhone_(phone);
  const cleanEmail = String(email || '').trim();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const now = formatDateTime_(new Date());

  const stuSheet = ss.getSheetByName(SHEETS.STUDENTS);
  const stuRows = stuSheet.getDataRange().getValues();
  let studentId = session.studentId;
  for (let i = 1; i < stuRows.length; i++) {
    if (String(stuRows[i][0]) === studentId || normalizeCccd_(stuRows[i][4]) === normalizeCccd_(session.username)) {
      studentId = String(stuRows[i][0]);
      stuSheet.getRange(i + 1, 6, 1, 2).setValues([["'" + cleanPhone, cleanEmail]]);
      stuSheet.getRange(i + 1, 10).setValue(now);
      break;
    }
  }

  const regSheet = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const regRows = regSheet.getDataRange().getValues();
  for (let i = 1; i < regRows.length; i++) {
    const st = String(regRows[i][9]);
    if (String(regRows[i][2]) === studentId && st !== REG_STATUS.DU_HO_SO && st !== REG_STATUS.DA_DANG_KY) {
      regSheet.getRange(i + 1, 8, 1, 2).setValues([["'" + cleanPhone, cleanEmail]]);
      regSheet.getRange(i + 1, 21).setValue(now);
    }
  }

  logAction_(session, 'STUDENT_UPDATE_CONTACT', studentId, 'SĐT: ' + cleanPhone + ', Email: ' + cleanEmail);
  return { ok: true, message: 'Đã cập nhật số điện thoại và email thành công.' };
}

function apiStudentSubmitSignature(token, regId, signatureBase64, saveForFuture) {
  const session = requireAuth_(token, [ROLES.STUDENT]);
  if (!signatureBase64 || String(signatureBase64).indexOf('data:image/png;base64,') !== 0) {
    throw new Error('Dữ liệu chữ ký không hợp lệ (yêu cầu ảnh PNG nền trong suốt).');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(regId)) {
      const rowStudentId = String(rows[i][2]);
      const rowCccd = normalizeCccd_(rows[i][6]);
      if (rowStudentId !== session.studentId && rowCccd !== normalizeCccd_(session.username)) {
        throw new Error('Bạn không có quyền thao tác trên hồ sơ của sinh viên khác.');
      }
      const currentStatus = String(rows[i][9]);
      if (currentStatus === REG_STATUS.DU_HO_SO || currentStatus === REG_STATUS.DA_DANG_KY) {
        throw new Error('Hồ sơ đã được kiểm tra / đăng ký xong nên không thể gửi đè.');
      }

      const b64Body = String(signatureBase64).split(',')[1];
      const bytes = Utilities.base64Decode(b64Body);
      const blob = Utilities.newBlob(bytes, 'image/png', 'SIG_' + rowCccd + '_' + regId + '.png');
      const sigFolder = getOrCreateSubFolder_(getRootFolder_(), 'ChuKy_SinhVien');

      const oldFileId = String(rows[i][10] || '').trim();
      if (oldFileId && !isDriveFileSharedWithOtherReg_(rows, i, oldFileId)) {
        try { DriveApp.getFileById(oldFileId).setTrashed(true); } catch (e) {}
      }
      const savedFile = sigFolder.createFile(blob);
      const savedFileId = savedFile.getId();
      const now = formatDateTime_(new Date());
      const storedDataUrl = signatureBase64.length <= 45000 ? signatureBase64 : '';

      const cfg = getConfigMap_();
      const stuEmail = String(rows[i][8] || '').trim();
      let mailSent = false;
      let nextMailType = String(rows[i][25] || '');
      if (stuEmail && stuEmail.indexOf('@') > -1 && String(cfg.AUTO_EMAIL_ON_SIGNED || 'TRUE').toUpperCase() === 'TRUE') {
        try {
          const batches = readAllObjects_(SHEETS.BATCHES);
          const bFound = batches.find(function (b) { return b.BatchId === String(rows[i][1]); });
          mailSent = sendSignedConfirmationEmail_({
            to: stuEmail,
            fullName: String(rows[i][3]),
            cccd: rowCccd,
            regId: String(regId),
            batchName: bFound ? bFound.BatchName : String(rows[i][1]),
            signedAt: now,
            cfg: cfg
          });
          if (mailSent) {
            nextMailType = 'SIGNED_OK';
          }
        } catch (mailErr) {}
      }

      // Gộp toàn bộ cập nhật cột J..Z (10..26) vào đúng 1 lệnh setValues duy nhất
      sh.getRange(i + 1, 10, 1, 17).setValues([[
        REG_STATUS.DA_GUI,
        savedFileId,
        storedDataUrl,
        now,
        now,
        rows[i][14] || '',
        rows[i][15] || '',
        rows[i][16] || '',
        '',
        rows[i][18] || '',
        rows[i][19] || '',
        now,
        rows[i][21] || '',
        rows[i][22] || '',
        rows[i][23] || '',
        rows[i][24] || '',
        nextMailType
      ]]);

      const shouldSaveFuture = saveForFuture !== undefined ? Boolean(saveForFuture) : true;
      if (shouldSaveFuture) {
        try {
          upsertStudentSavedSignature_({
            cccd: rowCccd,
            studentId: rowStudentId,
            fullName: String(rows[i][3]),
            signatureBase64: signatureBase64,
            reuseFileId: savedFileId,
            source: 'STUDENT_PORTAL',
            updatedBy: session.username
          });
        } catch (saveVaultErr) {}
      }

      logAction_(
        session,
        'STUDENT_SUBMIT',
        regId,
        'Sinh viên đã ký và gửi hồ sơ' + (shouldSaveFuture ? ' [Đã lưu chữ ký mẫu]' : '') + (mailSent ? ' (Đã gửi mail xác nhận)' : '')
      );
      return {
        ok: true,
        regId: String(regId),
        status: REG_STATUS.DA_GUI,
        signedAt: now,
        submittedAt: now,
        signatureDataUrl: storedDataUrl || signatureBase64,
        mailSent: mailSent,
        savedForFuture: shouldSaveFuture,
        message: 'Đã ký điện tử Mẫu CT01 và gửi hồ sơ thành công!' + (mailSent ? ' Email xác nhận đã được gửi tới bạn.' : '')
      };
    }
  }
  throw new Error('Không tìm thấy hồ sơ.');
}

/**
 * Cho phép Sinh viên tự lưu / cập nhật hoặc xóa chữ ký mẫu cá nhân trong Cổng sinh viên để sử dụng cho các đợt đăng ký về sau.
 */
function apiStudentManageSavedSignature(token, payload) {
  const session = requireAuth_(token, [ROLES.STUDENT]);
  const p = payload || {};
  const action = String(p.action || 'SAVE').toUpperCase().trim();
  const students = readAllObjects_(SHEETS.STUDENTS);
  const student = students.find(function (s) {
    return s.StudentId === session.studentId || normalizeCccd_(s.Cccd) === normalizeCccd_(session.username);
  });
  if (!student) {
    throw new Error('Không tìm thấy thông tin sinh viên gắn với tài khoản này.');
  }
  const cleanCccd = normalizeCccd_(student.Cccd);

  if (action === 'CLEAR') {
    const removed = deleteStudentSavedSignature_(cleanCccd, student.StudentId);
    logAction_(session, 'STUDENT_CLEAR_SAVED_SIG', student.StudentId, 'Sinh viên xóa chữ ký mẫu đã lưu');
    return {
      ok: true,
      removed: removed,
      savedSignature: { hasSaved: false, dataUrl: '', updatedAt: '', source: '' },
      message: 'Đã xóa chữ ký lưu trữ của bạn.'
    };
  }

  const sigB64 = String(p.signatureBase64 || '');
  if (!sigB64 || sigB64.indexOf('data:image/png;base64,') !== 0) {
    throw new Error('Dữ liệu chữ ký không hợp lệ (yêu cầu ảnh PNG nền trong suốt).');
  }
  const saved = upsertStudentSavedSignature_({
    cccd: cleanCccd,
    studentId: student.StudentId,
    fullName: student.FullName,
    signatureBase64: sigB64,
    source: 'STUDENT_VAULT',
    updatedBy: session.username
  });
  logAction_(session, 'STUDENT_SAVE_DEFAULT_SIG', student.StudentId, 'Sinh viên lưu chữ ký mẫu để sử dụng về sau');
  return {
    ok: true,
    savedSignature: {
      hasSaved: true,
      dataUrl: saved.SignatureDataUrl || sigB64,
      updatedAt: saved.UpdatedAt,
      source: saved.SavedSource
    },
    message: 'Đã lưu chữ ký mẫu cá nhân thành công! Các đợt đăng ký tạm trú về sau sẽ tự động nạp sẵn chữ ký này cho bạn.'
  };
}

function apiStudentRecallSubmission(token, regId) {
  const session = requireAuth_(token, [ROLES.STUDENT]);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(regId)) {
      const rowStudentId = String(rows[i][2]);
      const rowCccd = normalizeCccd_(rows[i][6]);
      if (rowStudentId !== session.studentId && rowCccd !== normalizeCccd_(session.username)) {
        throw new Error('Bạn không có quyền thu hồi hồ sơ này.');
      }
      const st = String(rows[i][9]);
      if (st === REG_STATUS.DU_HO_SO || st === REG_STATUS.DA_DANG_KY) {
        throw new Error('Hồ sơ đã được kiểm tra / đăng ký xong nên không thể thu hồi.');
      }
      if (st !== REG_STATUS.DA_GUI) {
        throw new Error('Chỉ được thu hồi hồ sơ đang ở trạng thái Đã gửi (chờ chuyên viên kiểm tra).');
      }

      const now = formatDateTime_(new Date());
      sh.getRange(i + 1, 10).setValue(REG_STATUS.THU_HOI);
      sh.getRange(i + 1, 15).setValue(now);
      sh.getRange(i + 1, 21).setValue(now);

      logAction_(session, 'STUDENT_RECALL', regId, 'Sinh viên thu hồi hồ sơ khi chưa duyệt');
      return { ok: true, message: 'Đã thu hồi hồ sơ thành công. Bạn có thể ký lại và gửi lại.' };
    }
  }
  throw new Error('Không tìm thấy hồ sơ.');
}

// ============================================================================
// 10. XUẤT MẪU CT01 CHUẨN THỂ THỨC NGHỊ ĐỊNH 30/2020/NĐ-CP
//     - Khổ A4 (210x297mm): Lề trên 20mm, dưới 20mm, trái 30mm, phải 15mm
//     - Phông chữ Times New Roman, Unicode, màu đen (#000000)
//     - Quốc hiệu cỡ 12 IN HOA ĐẬM; Tiêu ngữ cỡ 13 đậm kèm đường kẻ ngang nét liền bằng độ dài dòng chữ
//     - Lời văn cỡ 13pt; ngày <10 và tháng 1, 2 thêm số 0 (tháng 3..12 không thêm 0)
//     - Chữ ký Đại diện Ban Quản lý đặt đúng ô Ý KIẾN CỦA CHỦ HỘ, tự động đọc IHDR PNG để vừa khít khung
// ============================================================================

function apiExportBatch(token, payload) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const batchId = String(payload.batchId || '').trim();
  const onlyVerified = Boolean(payload.onlyVerified);
  const signDateStr = String(payload.signDateStr || '').trim();
  const markAsRegistered = Boolean(payload.markAsRegistered);
  const includeIndividualPdfs = payload.includeIndividualPdfs !== undefined
    ? Boolean(payload.includeIndividualPdfs)
    : true;

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const bSheet = ss.getSheetByName(SHEETS.BATCHES);
  const bRows = bSheet.getDataRange().getValues();
  let batchRowIndex = -1;
  let batchName = batchId;

  for (let i = 1; i < bRows.length; i++) {
    if (String(bRows[i][0]) === batchId) {
      batchRowIndex = i + 1;
      batchName = String(bRows[i][1]);
      break;
    }
  }
  if (batchRowIndex === -1) throw new Error('Không tìm thấy đợt hồ sơ.');

  const regSheet = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const regRows = regSheet.getDataRange().getValues();
  const targets = [];

  for (let i = 1; i < regRows.length; i++) {
    if (String(regRows[i][1]) === batchId) {
      const status = String(regRows[i][9]);
      if (onlyVerified && status !== REG_STATUS.DU_HO_SO && status !== REG_STATUS.DA_DANG_KY) continue;
      targets.push({
        rowIndex: i + 1,
        RegId: String(regRows[i][0]),
        FullName: String(regRows[i][3]),
        Dob: formatDobString_(regRows[i][4]),
        Gender: String(regRows[i][5]),
        Cccd: normalizeCccd_(regRows[i][6]),
        Phone: normalizePhone_(regRows[i][7]),
        Email: String(regRows[i][8] || ''),
        Status: status,
        SignatureFileId: String(regRows[i][10] || '').trim(),
        SignatureDataUrl: String(regRows[i][11] || '').trim()
      });
    }
  }

  if (targets.length === 0) {
    throw new Error(onlyVerified
      ? 'Chưa có hồ sơ nào ở trạng thái Kiểm tra xong / Đăng ký xong trong đợt này để xuất.'
      : 'Đợt hồ sơ không có sinh viên nào để xuất.');
  }

  const cfg = getConfigMap_();
  const dateParts = parseSignDatePartsND30_(signDateStr);
  const headSigBlob = getSignatureBlob_(cfg.CHU_KY_CHU_HO_FILE_ID, cfg.CHU_KY_CHU_HO_DATA_URL);
  const solidLineBlob = Utilities.newBlob(Utilities.base64Decode(SOLID_BLACK_LINE_PNG_B64), 'image/png', 'rule.png');

  const rootFolder = getRootFolder_();
  const exportRoot = getOrCreateSubFolder_(rootFolder, 'HoSo_DaXuat');
  const stamp = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyyMMdd_HHmmss');
  const safeBatchSlug = sanitizeFileName_(batchName).substring(0, 40);
  const batchFolder = exportRoot.createFolder(batchId + '_' + safeBatchSlug + '_' + stamp);
  // Phân quyền chia sẻ 1 lần ở thư mục cha để mọi tệp Word/PDF bên trong tự động kế thừa mà không phải gọi setSharing lặp lại N lần
  try {
    batchFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (shareErr) {}

  let pdfSubFolder = null;
  if (includeIndividualPdfs) {
    pdfSubFolder = batchFolder.createFolder('PDF_Tach_Tung_Nguoi');
  }

  const mergedDocName = 'TongHop_CT01_ND30_' + batchId + '_' + safeBatchSlug;
  const mergedDoc = DocumentApp.create(mergedDocName);
  const mergedBody = mergedDoc.getBody();
  applyND30PageSetup_(mergedBody, 0);

  // Tính kích thước PNG chữ ký Chủ hộ đúng 1 lần trước vòng lặp
  __REQ_MEMO__.headSigDims = headSigBlob ? getPngDimensions_(headSigBlob) : null;

  const pdfBlobs = [];
  const individualResults = [];
  const now = formatDateTime_(new Date());
  const autoMailRegistered = String(cfg.AUTO_EMAIL_ON_REGISTERED || 'TRUE').toUpperCase() === 'TRUE';
  let mailRegSent = 0;
  let regRowsMutated = false;

  targets.forEach(function (stu, idx) {
    const stuSigBlob = getSignatureBlob_(stu.SignatureFileId, stu.SignatureDataUrl);

    // 1. Ghi vào file Google Doc tổng hợp (giữ lề trái Word đúng 30mm = 85.04pt, dịch bảng chữ ký -56pt qua XML)
    renderCT01ND30IntoBody_(mergedBody, stu, cfg, dateParts, stuSigBlob, headSigBlob, solidLineBlob, idx > 0, 0);

    let pdfUrl = '';
    if (includeIndividualPdfs && pdfSubFolder) {
      // 2. Tạo Google Doc cá nhân -> xuất PDF chuẩn A4 Nghị định 30 khi người dùng chọn tách lẻ PDF
      const singleDocName = 'CT01_' + stu.Cccd + '_' + sanitizeFileName_(stu.FullName);
      const singleDoc = DocumentApp.create(singleDocName);
      const singleBody = singleDoc.getBody();
      applyND30PageSetup_(singleBody, 56);
      renderCT01ND30IntoBody_(singleBody, stu, cfg, dateParts, stuSigBlob, headSigBlob, solidLineBlob, false, 56);
      singleDoc.saveAndClose();

      const singleFile = DriveApp.getFileById(singleDoc.getId());
      const pdfBlob = singleFile.getAs('application/pdf').setName(singleDocName + '.pdf');
      const savedPdf = pdfSubFolder.createFile(pdfBlob);
      pdfUrl = savedPdf.getUrl();

      pdfBlobs.push(pdfBlob);
      individualResults.push({
        RegId: stu.RegId,
        FullName: stu.FullName,
        Cccd: stu.Cccd,
        PdfUrl: pdfUrl
      });

      const rArr = regRows[stu.rowIndex - 1];
      rArr[18] = savedPdf.getId();
      rArr[19] = pdfUrl;
      regRowsMutated = true;
      try { singleFile.setTrashed(true); } catch (trErr) {}
    }

    // Tùy chọn chuyển luôn sang Đã đăng ký xong & báo mail cho sinh viên
    if (markAsRegistered && stu.Status !== REG_STATUS.DA_DANG_KY) {
      const rArr = regRows[stu.rowIndex - 1];
      rArr[9] = REG_STATUS.DA_DANG_KY;
      rArr[20] = now;
      rArr[23] = session.username;
      rArr[24] = now;
      regRowsMutated = true;
      if (autoMailRegistered && stu.Email && stu.Email.indexOf('@') > -1) {
        try {
          const sent = sendStatusNotificationEmail_({
            type: 'REGISTERED_OK',
            to: stu.Email,
            fullName: stu.FullName,
            cccd: stu.Cccd,
            regId: stu.RegId,
            batchName: batchName,
            timestamp: now,
            staffNote: '',
            pdfUrl: pdfUrl || String(rArr[19] || ''),
            cfg: cfg
          });
          if (sent) {
            rArr[25] = 'REGISTERED_OK';
            mailRegSent++;
          }
        } catch (e) {}
      }
    }
  });

  if (regRowsMutated && regRows.length > 1) {
    // Ghi hàng loạt các cột thay đổi J..Z (10..26) trong đúng 1 lệnh Sheet duy nhất thay vì 4N lệnh lẻ
    const sliceJZ = [];
    for (let r = 1; r < regRows.length; r++) {
      sliceJZ.push(regRows[r].slice(9, 26));
    }
    regSheet.getRange(2, 10, sliceJZ.length, 17).setValues(sliceJZ);
  }

  mergedDoc.saveAndClose();
  const mergedDocId = mergedDoc.getId();
  const mergedDocFile = DriveApp.getFileById(mergedDocId);

  const exportUrl = 'https://docs.google.com/feeds/download/documents/export/Export?id=' + mergedDocId + '&exportFormat=docx';
  const response = UrlFetchApp.fetch(exportUrl, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });

  let wordFile;
  if (response.getResponseCode() === 200) {
    const rawDocxBlob = response.getBlob().setName(mergedDocName + '.docx');
    const docxBlob = patchDocxND30Formatting_(rawDocxBlob, mergedDocName + '.docx');
    wordFile = batchFolder.createFile(docxBlob);
    try { mergedDocFile.setTrashed(true); } catch (e) {}
  } else {
    mergedDocFile.moveTo(batchFolder);
    wordFile = mergedDocFile;
  }

  const wordDownloadUrl = 'https://drive.google.com/uc?export=download&id=' + wordFile.getId();
  let zipFileId = String(bRows[batchRowIndex - 1][8] || '');
  let zipDownloadUrl = String(bRows[batchRowIndex - 1][9] || '');
  let pdfFolderId = String(bRows[batchRowIndex - 1][10] || '');
  let pdfFolderUrl = String(bRows[batchRowIndex - 1][11] || '');

  if (includeIndividualPdfs && pdfBlobs.length > 0 && pdfSubFolder) {
    const zipBlob = Utilities.zip(pdfBlobs, 'PDF_CT01_ND30_' + batchId + '.zip');
    const zipFile = batchFolder.createFile(zipBlob);
    zipFileId = zipFile.getId();
    zipDownloadUrl = 'https://drive.google.com/uc?export=download&id=' + zipFileId;
    pdfFolderId = pdfSubFolder.getId();
    pdfFolderUrl = pdfSubFolder.getUrl();
  }

  bSheet.getRange(batchRowIndex, 6, 1, 7).setValues([[
    'EXPORTED',
    wordFile.getId(),
    wordDownloadUrl,
    zipFileId,
    zipDownloadUrl,
    pdfFolderId,
    pdfFolderUrl
  ]]);

  logAction_(
    session,
    'EXPORT_BATCH_ND30',
    batchId,
    'Xuất ' + targets.length + ' phiếu CT01 chuẩn NĐ30 (' + (includeIndividualPdfs ? 'Word + PDF' : 'Chỉ Word siêu tốc') + ')' +
      (mailRegSent ? (', gửi ' + mailRegSent + ' mail hoàn tất') : '')
  );

  let latestBatches = null;
  try { latestBatches = apiGetBatches(token).batches; } catch (bErr) {}

  return {
    ok: true,
    count: targets.length,
    includeIndividualPdfs: includeIndividualPdfs,
    wordUrl: wordDownloadUrl,
    wordViewUrl: wordFile.getUrl(),
    pdfZipUrl: zipDownloadUrl,
    pdfFolderUrl: pdfFolderUrl,
    batches: latestBatches,
    individuals: individualResults,
    message: 'Xuất thành công ' + targets.length + ' phiếu CT01 chuẩn Nghị định 30/2020/NĐ-CP (' +
      (includeIndividualPdfs ? '1 file Word tổng .docx + 1 ZIP PDF tách từng người' : '1 file Word tổng .docx siêu tốc') + ')' +
      (markAsRegistered ? (' và xác nhận Đăng ký xong (' + mailRegSent + ' email đã gửi).') : '.')
  };
}

/**
 * Định lề trang A4 chuẩn Phụ lục I Nghị định 30/2020/NĐ-CP:
 * - Khổ giấy A4 dọc: 210 mm x 297 mm (595.28 pt x 841.89 pt)
 * - Lề trên: 20 mm (56.69 pt)  [Quy định: 20 - 25 mm]
 * - Lề dưới: 20 mm (56.69 pt)  [Quy định: 20 - 25 mm]
 * - Lề trái: 30 mm (85.04 pt)  [Quy định: 30 - 35 mm]
 * - Lề phải: 15 mm (42.52 pt)  [Quy định: 15 - 20 mm]
 * => Chiều rộng nội dung khả dụng = 467.72 pt (~165 mm)
 */
function applyND30PageSetup_(body, leftShiftReservePt) {
  const shift = Number(leftShiftReservePt || 0);
  body.setPageWidth(595.28);
  body.setPageHeight(841.89);
  body.setMarginTop(56.69);              // 20 mm chuẩn Nghị định 30
  body.setMarginBottom(56.69);           // 20 mm chuẩn Nghị định 30
  body.setMarginLeft(85.04 - shift);     // 30 mm chuẩn Nghị định 30 (khi shift=0 trên file Word)
  body.setMarginRight(42.52);            // 15 mm chuẩn Nghị định 30
}

/**
 * Chèn thuộc tính <w:tblInd w:w="-1120" w:type="dxa"/> (-56 pt) cho bảng chữ ký trong file .docx
 * giúp giữ nguyên lề trang Word chuẩn 3.0 cm theo Nghị định 30 trong khi dịch khung con dấu & chữ ký
 * Chủ hộ sang trái 1cm hoàn toàn không bị cắt viền.
 */
/**
 * Chuẩn hóa hậu kỳ XML OOXML cho file Word (.docx) theo Phụ lục I Nghị định 30/2020/NĐ-CP:
 * 1. Gắn đường kẻ ngang nét liền dưới Tiêu ngữ "Độc lập - Tự do - Hạnh phúc" bằng đối tượng Draw
 *    (<wp:anchor>, không dùng lệnh Underline) có độ dài đúng bằng độ dài dòng chữ (158.25pt = 2009775 EMU),
 *    căn giữa trang và cách chân dấu nặng đúng ~2.5pt, tuyệt đối không làm rớt chữ hay lệch dòng.
 * 2. Chuẩn hóa Line spacing = 1.5 lines (w:line="360" w:lineRule="auto") đồng nhất 100% các Paragraph
 *    trong cả word/document.xml và word/styles.xml, đồng thời ép cỡ 1pt cho các đoạn neo bảng lồng OOXML
 *    để phiếu luôn gọn đẹp trong đúng 1 trang A4.
 * 3. Dịch bảng chữ ký sang trái -56pt (<w:tblInd w:w="-1120" w:type="dxa"/>) giữ nguyên lề trang 30mm.
 */
function patchDocxND30Formatting_(docxBlob, fileName) {
  try {
    const zipInput = docxBlob.copyBlob().setContentType('application/zip');
    const parts = Utilities.unzip(zipInput);
    let modified = false;
    let ruleCounter = 9000;

    function buildTieuNguDrawRuleRun_(nsPrefix) {
      const ns = nsPrefix || '';
      ruleCounter += 1;
      const rid = ruleCounter;
      return (
        '<' + ns + 'r><' + ns + 'drawing>' +
        '<wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
        'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" ' +
        'distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251658240" ' +
        'behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">' +
        '<wp:simplePos x="0" y="0"/>' +
        '<wp:positionH relativeFrom="margin"><wp:align>center</wp:align></wp:positionH>' +
        '<wp:positionV relativeFrom="paragraph"><wp:posOffset>215900</wp:posOffset></wp:positionV>' +
        '<wp:extent cx="2009775" cy="9525"/>' +
        '<wp:effectExtent l="0" t="0" r="0" b="0"/>' +
        '<wp:wrapNone/>' +
        '<wp:docPr id="' + rid + '" name="ND30TieuNguRule_' + rid + '"/>' +
        '<wp:cNvGraphicFramePr/>' +
        '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">' +
        '<wps:wsp><wps:cNvSpPr/><wps:spPr>' +
        '<a:xfrm><a:off x="0" y="0"/><a:ext cx="2009775" cy="9525"/></a:xfrm>' +
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
        '<a:solidFill><a:srgbClr val="000000"/></a:solidFill>' +
        '<a:ln><a:noFill/></a:ln>' +
        '</wps:spPr><wps:bodyPr/></wps:wsp>' +
        '</a:graphicData></a:graphic>' +
        '</wp:anchor></' + ns + 'drawing></' + ns + 'r>'
      );
    }

    const updatedParts = parts.map(function (part) {
      const pName = part.getName();
      if (pName === 'word/document.xml') {
        let xml = part.getDataAsString('UTF-8');

        // 1. Dịch bảng chữ ký sang trái -56pt (-1120 dxa) giữ nguyên lề trang Word 30mm chuẩn NĐ30
        xml = xml.replace(
          /<([a-zA-Z0-9_]+:)?tblPr\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_]+:)?tblPr>/g,
          function (tblPrBlock, nsPrefix) {
            if (!/tblW[^>]*w="10460(?:\.0)?"/.test(tblPrBlock) || tblPrBlock.indexOf('tblInd') !== -1) {
              return tblPrBlock;
            }
            const ns = nsPrefix || '';
            modified = true;
            return tblPrBlock.replace(
              /(<\/(?:[a-zA-Z0-9_]+:)?tblPr>)$/,
              '<' + ns + 'tblInd ' + ns + 'w="-1120" ' + ns + 'type="dxa"/>$1'
            );
          }
        );

        // 2. Chèn đường kẻ ngang nét liền chuẩn NĐ30 (lệnh Draw <wp:anchor>) ngay dưới dòng chữ Tiêu ngữ
        //    và loại bỏ đoạn ảnh phụ (nếu có)
        xml = xml.replace(
          /(<([a-zA-Z0-9_]+:)?p\b[^>]*>(?:(?!<\/(?:[a-zA-Z0-9_]+:)?p>)[\s\S])*?Độc lập\s*-\s*Tự do\s*-\s*Hạnh phúc(?:(?!<\/(?:[a-zA-Z0-9_]+:)?p>)[\s\S])*?)(<\/(?:[a-zA-Z0-9_]+:)?p>)(?:\s*<(?:[a-zA-Z0-9_]+:)?p\b[^>]*>(?:(?!<\/(?:[a-zA-Z0-9_]+:)?p>)[\s\S])*?(?:rule\.png|image1\.png)(?:(?!<\/(?:[a-zA-Z0-9_]+:)?p>)[\s\S])*?<\/(?:[a-zA-Z0-9_]+:)?p>)?/g,
          function (full, openPara, nsPrefix, closePara) {
            if (openPara.indexOf('ND30TieuNguRule_') !== -1) return full;
            modified = true;
            return openPara + buildTieuNguDrawRuleRun_(nsPrefix) + closePara;
          }
        );

        // 3. Thu gọn cỡ chữ 1pt (sz="2") cho các đoạn neo bắt buộc sau bảng lồng trong ô OOXML
        xml = xml.replace(
          /(<\/(?:[a-zA-Z0-9_]+:)?tbl>\s*)(?:<([a-zA-Z0-9_]+:)?p\b[^>/]*\/>|<([a-zA-Z0-9_]+:)?p\b[^>/]*>(?:(?!<\/(?:[a-zA-Z0-9_]+:)?p>)[\s\S])*?<\/(?:[a-zA-Z0-9_]+:)?p>)(\s*<\/(?:[a-zA-Z0-9_]+:)?tc>)/g,
          function (full, afterTbl, nsSelf, nsPair, beforeCloseTc) {
            const ns = nsSelf || nsPair || '';
            modified = true;
            const tinyRPr = '<' + ns + 'rPr><' + ns + 'sz ' + ns + 'val="2"/><' + ns + 'szCs ' + ns + 'val="2"/></' + ns + 'rPr>';
            return afterTbl +
              '<' + ns + 'p><' + ns + 'pPr><' + ns + 'spacing ' + ns + 'before="0" ' + ns + 'after="0" ' + ns + 'line="360" ' + ns + 'lineRule="auto"/>' + tinyRPr + '</' + ns + 'pPr>' +
              '<' + ns + 'r>' + tinyRPr + '<' + ns + 't>\u200B</' + ns + 't></' + ns + 'r></' + ns + 'p>' +
              beforeCloseTc;
          }
        );

        // 4. Chuẩn hóa Line spacing = 1.5 lines (w:line="360" w:lineRule="auto") cho toàn bộ Paragraph
        xml = xml.replace(
          /<([a-zA-Z0-9_]+:)?spacing\b[^>]*\/>/g,
          function (spTag, nsPrefix) {
            const ns = nsPrefix || '';
            const afterMatch = spTag.match(/after="([0-9.]+)"/);
            const beforeMatch = spTag.match(/before="([0-9.]+)"/);
            const afterVal = afterMatch ? Math.min(Math.round( parseFloat(afterMatch[1]) ), 80) : 0;
            const beforeVal = beforeMatch ? Math.min(Math.round( parseFloat(beforeMatch[1]) ), 80) : 0;
            modified = true;
            return '<' + ns + 'spacing ' + ns + 'before="' + beforeVal + '" ' + ns + 'after="' + afterVal + '" ' + ns + 'line="360" ' + ns + 'lineRule="auto"/>';
          }
        );

        if (modified) {
          return Utilities.newBlob(xml, 'application/xml', 'word/document.xml');
        }
      } else if (pName === 'word/styles.xml') {
        let sXml = part.getDataAsString('UTF-8');
        const nextSXml = sXml.replace(
          /<([a-zA-Z0-9_]+:)?spacing\b[^>]*\/>/g,
          function (spTag, nsPrefix) {
            const ns = nsPrefix || '';
            return '<' + ns + 'spacing ' + ns + 'before="0" ' + ns + 'after="0" ' + ns + 'line="360" ' + ns + 'lineRule="auto"/>';
          }
        );
        if (nextSXml !== sXml) {
          modified = true;
          return Utilities.newBlob(nextSXml, 'application/xml', 'word/styles.xml');
        }
      }
      return part;
    });

    if (modified) {
      return Utilities.zip(updatedParts, fileName)
        .setContentType('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    }
  } catch (e) {}
  return docxBlob;
}

function renderCT01ND30IntoBody_(body, stu, cfg, dateParts, stuSigBlob, headSigBlob, solidLineBlob, addPageBreakBefore, leftReservePt) {
  const FONT = 'Times New Roman';
  const COLOR_BLACK = '#000000';
  const LINE_SPACING_15 = 1.5; // Dãn cách dòng 1,5 lines cho toàn bộ văn bản
  const bodyIndent = Number(leftReservePt || 0); // 0 đối với Word .docx; 56 đối với PDF trực tiếp
  const forDirectPdf = bodyIndent > 0;

  if (addPageBreakBefore) {
    body.appendPageBreak();
  }

  function obtainNextPara() {
    const n = body.getNumChildren();
    if (n > 0) {
      const last = body.getChild(n - 1);
      if (last.getType() === DocumentApp.ElementType.PARAGRAPH) {
        const lp = last.asParagraph();
        if (lp.getText() === '' && lp.getNumChildren() === 0) {
          return lp;
        }
      }
    }
    return body.appendParagraph('');
  }

  function shrinkEmptyHelperPara_(p) {
    p.setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(LINE_SPACING_15);
    if (p.getText() === '') {
      p.appendText('\u200B');
    }
    p.editAsText().setFontFamily(FONT).setFontSize(1);
  }

  function addPara(segments, opts) {
    const o = opts || {};
    const p = obtainNextPara();
    p.setAlignment(o.align || DocumentApp.HorizontalAlignment.LEFT);
    p.setSpacingBefore(o.spaceBefore !== undefined ? o.spaceBefore : 0);
    p.setSpacingAfter(o.spaceAfter !== undefined ? o.spaceAfter : 0);
    p.setLineSpacing(o.lineSpacing || LINE_SPACING_15);
    if (bodyIndent > 0) {
      p.setIndentStart(bodyIndent);
      p.setIndentFirstLine(bodyIndent + (o.indentFirstLine || 0));
    } else if (o.indentFirstLine) {
      p.setIndentFirstLine(o.indentFirstLine);
    }

    const list = typeof segments === 'string' ? [{ text: segments }] : (Array.isArray(segments) ? segments : []);
    list.forEach(function (seg) {
      if (!seg || !seg.text) return;
      const t = p.appendText(seg.text);
      t.setFontFamily(FONT);
      t.setForegroundColor(COLOR_BLACK);
      t.setFontSize(seg.size || o.size || 13);
      t.setBold(seg.bold !== undefined ? Boolean(seg.bold) : Boolean(o.bold));
      t.setItalic(seg.italic !== undefined ? Boolean(seg.italic) : Boolean(o.italic));
      t.setUnderline(Boolean(seg.underline));
      t.setTextAlignment(seg.sup ? DocumentApp.TextAlignment.SUPERSCRIPT : DocumentApp.TextAlignment.NORMAL);
    });
    return p;
  }

  function addCccdBoxRow(labelText, labelWidthPt, digitsStr) {
    const clean = String(digitsStr || '').replace(/[^0-9]/g, '');
    const digits = [];
    for (let i = 0; i < 12; i++) {
      digits.push(i < clean.length ? clean.charAt(i) : '');
    }

    const rowCells = bodyIndent > 0 ? [['', '', '']] : [['', '']];
    const outer = body.appendTable(rowCells);
    outer.setBorderWidth(0);
    const boxCellW = 20;
    const rightW = boxCellW * 12 + 6;
    let colOffset = 0;
    if (bodyIndent > 0) {
      outer.setColumnWidth(0, bodyIndent);
      const padCell = outer.getRow(0).getCell(0);
      padCell.setPaddingTop(0).setPaddingBottom(0).setPaddingLeft(0).setPaddingRight(0);
      shrinkEmptyHelperPara_(padCell.getChild(0).asParagraph());
      colOffset = 1;
    }
    outer.setColumnWidth(colOffset, labelWidthPt);
    outer.setColumnWidth(colOffset + 1, rightW);

    const leftCell = outer.getRow(0).getCell(colOffset);
    leftCell.setPaddingTop(0).setPaddingBottom(0).setPaddingLeft(0).setPaddingRight(4);
    leftCell.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
    const lp = leftCell.getChild(0).asParagraph();
    lp.setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(LINE_SPACING_15);
    const lt = lp.appendText(labelText);
    lt.setFontFamily(FONT).setFontSize(13).setForegroundColor(COLOR_BLACK).setTextAlignment(DocumentApp.TextAlignment.NORMAL);

    const rightCell = outer.getRow(0).getCell(colOffset + 1);
    rightCell.setPaddingTop(0).setPaddingBottom(0).setPaddingLeft(0).setPaddingRight(0);
    rightCell.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
    const inner = rightCell.appendTable([digits]);
    inner.setBorderWidth(0.75);
    inner.setBorderColor(COLOR_BLACK);
    for (let c = 0; c < 12; c++) {
      inner.setColumnWidth(c, boxCellW);
      const dc = inner.getRow(0).getCell(c);
      dc.setPaddingTop(0.5).setPaddingBottom(0.5).setPaddingLeft(1).setPaddingRight(1);
      dc.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
      const dp = dc.getChild(0).asParagraph();
      dp.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
      dp.setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(LINE_SPACING_15);
      dp.editAsText().setFontFamily(FONT).setFontSize(12).setForegroundColor(COLOR_BLACK).setBold(Boolean(clean));
    }

    try {
      if (rightCell.getNumChildren() > 1 && rightCell.getChild(0).getType() === DocumentApp.ElementType.PARAGRAPH) {
        rightCell.getChild(0).removeFromParent();
      }
    } catch (e) {}
    for (let k = 0; k < rightCell.getNumChildren(); k++) {
      if (rightCell.getChild(k).getType() === DocumentApp.ElementType.PARAGRAPH) {
        shrinkEmptyHelperPara_(rightCell.getChild(k).asParagraph());
      }
    }
  }

  // 1. Dòng chữ Mẫu CT01
  const mauHeader = String(cfg.MAU_VAN_BAN_HEADER || 'Mẫu CT01 ban hành kèm theo Thông tư số 116/2026/TT-BCA ngày 29 tháng 6 năm 2026 của Bộ trưởng Bộ Công an').trim();
  if (mauHeader) {
    addPara(mauHeader, {
      align: DocumentApp.HorizontalAlignment.CENTER,
      size: 9.5,
      italic: true,
      lineSpacing: LINE_SPACING_15,
      spaceAfter: 3
    });
  }

  // 2. Quốc hiệu & Tiêu ngữ chuẩn Phụ lục I Nghị định 30/2020/NĐ-CP
  addPara('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', {
    align: DocumentApp.HorizontalAlignment.CENTER,
    size: 12,
    bold: true,
    lineSpacing: LINE_SPACING_15,
    spaceAfter: 0
  });
  addPara('Độc lập - Tự do - Hạnh phúc', {
    align: DocumentApp.HorizontalAlignment.CENTER,
    size: 13,
    bold: true,
    lineSpacing: forDirectPdf ? 1.0 : LINE_SPACING_15,
    spaceAfter: forDirectPdf ? 0 : 3
  });

  // Với PDF trực tiếp từ DocumentApp: dùng run chữ 1pt ('\u200B') để loại bỏ hoàn toàn khoảng đệm 11pt
  // giúp đường kẻ nét liền rộng chính xác 211px (158.25pt = đúng độ dài Tiêu ngữ 13pt đậm) nằm sát ~2pt dưới dấu nặng.
  // Với Word (.docx): patchDocxND30Formatting_ gắn trực tiếp đối tượng Draw (<wp:anchor>) chuẩn NĐ30 vào đoạn Tiêu ngữ.
  if (forDirectPdf) {
    const linePara = obtainNextPara();
    linePara.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    linePara.setSpacingBefore(0).setSpacingAfter(4).setLineSpacing(1.0);
    linePara.setIndentStart(bodyIndent);
    linePara.setIndentFirstLine(bodyIndent);
    const zwL = linePara.appendText('\u200B');
    zwL.setFontFamily(FONT).setFontSize(1);
    const lineImg = linePara.appendInlineImage(solidLineBlob);
    lineImg.setWidth(211); // 158.25pt * 4/3 = 211px đúng bằng chiều dài chữ "Độc lập - Tự do - Hạnh phúc"
    lineImg.setHeight(2);  // 1.5pt nét liền
    const zwR = linePara.appendText('\u200B');
    zwR.setFontFamily(FONT).setFontSize(1);
  }

  // 3. Tên tờ khai & Kính gửi
  addPara('TỜ KHAI THAY ĐỔI THÔNG TIN CƯ TRÚ', {
    align: DocumentApp.HorizontalAlignment.CENTER,
    size: 14,
    bold: true,
    lineSpacing: LINE_SPACING_15,
    spaceBefore: 2,
    spaceAfter: 0
  });

  addPara([
    { text: 'Kính gửi', size: 13 },
    { text: '(1)', size: 13, sup: true },
    { text: ': ', size: 13 },
    { text: cfg.CO_QUAN_CONG_AN || 'Công An Phường Khánh Hậu', size: 13, bold: true }
  ], { align: DocumentApp.HorizontalAlignment.CENTER, lineSpacing: LINE_SPACING_15, spaceAfter: 2 });

  // 4. Các mục 1 -> 11 (toàn bộ Line spacing = 1.5 lines)
  addPara([
    { text: '1. Họ, chữ đệm và tên khai sinh: ', size: 13 },
    { text: String(stu.FullName || '').toUpperCase(), size: 13, bold: true }
  ]);

  const dobText = stu.Dob || '....................';
  const pad23 = dobText.length <= 12 ? '                                    ' : '                        ';
  addPara([
    { text: '2. Ngày, tháng, năm sinh: ', size: 13 },
    { text: dobText, size: 13, bold: Boolean(stu.Dob) },
    { text: pad23, size: 13 },
    { text: '3. Giới tính: ', size: 13 },
    { text: stu.Gender || '..........', size: 13, bold: Boolean(stu.Gender) }
  ]);

  addCccdBoxRow('4. Số định danh cá nhân:', 142, stu.Cccd);

  const phoneText = stu.Phone || '....................';
  const emailText = stu.Email || '..............................';
  const pad56 = emailText.length > 28 ? '      ' : (emailText.length > 22 ? '          ' : '                ');
  addPara([
    { text: '5. Số điện thoại liên hệ: ', size: 13 },
    { text: phoneText, size: 13, bold: Boolean(stu.Phone) },
    { text: pad56, size: 13 },
    { text: '6. Email: ' + emailText, size: 13 }
  ]);

  addPara([
    { text: '7. Họ, chữ đệm và tên chủ hộ', size: 13 },
    { text: '(2)', size: 13, sup: true },
    { text: ': ......................      8. Mối quan hệ với chủ hộ: ................', size: 13 }
  ]);

  addCccdBoxRow('9. Số định danh cá nhân của chủ hộ:', 194, cfg.SO_DDCN_CHU_HO || '');

  addPara([
    { text: '10. Nội dung đề nghị', size: 13 },
    { text: '(3)', size: 13, sup: true },
    { text: ': ' + (cfg.NOI_DUNG_DE_NGHI || ''), size: 13 }
  ], {
    align: DocumentApp.HorizontalAlignment.JUSTIFY,
    lineSpacing: LINE_SPACING_15
  });

  addPara('11. Những thành viên trong hộ gia đình cùng thay đổi:', {
    size: 13,
    lineSpacing: LINE_SPACING_15
  });

  const tableData = [
    ['TT', 'Họ, chữ đệm và tên', 'Ngày, tháng, năm sinh', 'Giới tính', 'Số định danh cá nhân', 'Mối quan hệ với chủ hộ'],
    ['1', '', '', '', '', ''],
    ['2', '', '', '', '', ''],
    ['3', '', '', '', '', ''],
    ['4', '', '', '', '', '']
  ];

  let tbl;
  if (bodyIndent > 0) {
    const wrap11 = body.appendTable([['', '']]);
    wrap11.setBorderWidth(0);
    wrap11.setColumnWidth(0, bodyIndent);
    wrap11.setColumnWidth(1, 467);
    const pad11 = wrap11.getRow(0).getCell(0);
    pad11.setPaddingTop(0).setPaddingBottom(0).setPaddingLeft(0).setPaddingRight(0);
    shrinkEmptyHelperPara_(pad11.getChild(0).asParagraph());
    const hostCell = wrap11.getRow(0).getCell(1);
    hostCell.setPaddingTop(0).setPaddingBottom(0).setPaddingLeft(0).setPaddingRight(0);
    tbl = hostCell.appendTable(tableData);
    try {
      if (hostCell.getNumChildren() > 1 && hostCell.getChild(0).getType() === DocumentApp.ElementType.PARAGRAPH) {
        hostCell.getChild(0).removeFromParent();
      }
    } catch (e) {}
    for (let k = 0; k < hostCell.getNumChildren(); k++) {
      if (hostCell.getChild(k).getType() === DocumentApp.ElementType.PARAGRAPH) {
        shrinkEmptyHelperPara_(hostCell.getChild(k).asParagraph());
      }
    }
  } else {
    tbl = body.appendTable(tableData);
  }

  tbl.setBorderWidth(0.75);
  tbl.setBorderColor(COLOR_BLACK);
  const colWidths = [26, 132, 78, 44, 102, 85];
  for (let c = 0; c < colWidths.length; c++) {
    tbl.setColumnWidth(c, colWidths[c]);
  }
  for (let r = 0; r < tbl.getNumRows(); r++) {
    const row = tbl.getRow(r);
    row.setMinimumHeight(r === 0 ? 22 : 16);
    for (let c = 0; c < 6; c++) {
      const cell = row.getCell(c);
      cell.setPaddingTop(1).setPaddingBottom(1).setPaddingLeft(2).setPaddingRight(2);
      cell.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
      const cp = cell.getChild(0).asParagraph();
      cp.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
      cp.setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(LINE_SPACING_15);
      const txt = cp.editAsText();
      txt.setFontFamily(FONT).setFontSize(10.5).setForegroundColor(COLOR_BLACK).setBold(r === 0);
    }
  }

  // =========================================================================
  // 5. KHỐI CHỮ KÝ 2 HÀNG x 4 CỘT (Tổng rộng = 200 + 89 + 90 + 144 = 523 pt = 10460 dxa, dịch trái -56pt)
  // =========================================================================
  const diaDanh = String(cfg.DIA_DANH || 'Tây Ninh').trim();
  const dateLine = diaDanh + ', ngày ' + dateParts.day + ' tháng ' + dateParts.month + ' năm ' + dateParts.year;
  const tenChuHo = String(cfg.TEN_CHU_HO || '').trim();

  const sigTable = body.appendTable([
    ['', '', '', ''],
    ['', '', '', '']
  ]);
  sigTable.setBorderWidth(0);
  sigTable.getRow(0).setMinimumHeight(82);

  const sigWidths = [200, 89, 90, 144];
  for (let c = 0; c < 4; c++) {
    sigTable.setColumnWidth(c, sigWidths[c]);
    for (let r = 0; r < 2; r++) {
      const sc = sigTable.getRow(r).getCell(c);
      sc.setPaddingTop(r === 0 ? 6 : 1).setPaddingBottom(1).setPaddingLeft(0).setPaddingRight(0);
      sc.setVerticalAlignment(DocumentApp.VerticalAlignment.TOP);
    }
  }

  const dateFontSize = dateLine.length > 36 ? 7.5 : 8;

  // Cột 0 Hàng 0: Tiêu đề (thụt +56pt đúng lề 30mm) + Ảnh con dấu & chữ ký Chủ hộ ngay bên dưới
  fillSigCellRich_(sigTable.getRow(0).getCell(0), [
    { indentStart: 56, segs: [{ text: dateLine, size: dateFontSize, italic: true }] },
    { indentStart: 56, segs: [{ text: 'Ý KIẾN CỦA CHỦ HỘ', size: 9.5, bold: true }] }
  ], FONT);
  appendSignatureBelowHeaderPt_(sigTable.getRow(0).getCell(0), headSigBlob, 156, 78, DocumentApp.HorizontalAlignment.LEFT, 4);

  fillSigCellRich_(sigTable.getRow(0).getCell(1), [
    { segs: [{ text: '..., ngày ... tháng ... năm ...', size: 7, italic: true }] },
    { segs: [{ text: 'Ý KIẾN CỦA CHỦ SỞ HỮU CHỖ Ở HỢP PHÁP', size: 8.5, bold: true }, { text: '(5)', size: 8.5, bold: true, sup: true }] },
    { segs: [{ text: '(Ký, ghi rõ họ tên)', size: 8, italic: true }] }
  ], FONT);

  fillSigCellRich_(sigTable.getRow(0).getCell(2), [
    { segs: [{ text: '..., ngày ... tháng ... năm ...', size: 7, italic: true }] },
    { segs: [{ text: 'Ý KIẾN CỦA CHA HOẶC MẸ HOẶC NGƯỜI GIÁM HỘ', size: 8.5, bold: true }, { text: '(6)', size: 8.5, bold: true, sup: true }] },
    { segs: [{ text: '(Ký, ghi rõ họ tên)', size: 8, italic: true }] }
  ], FONT);

  // Cột 3 Hàng 0: Tiêu đề + Ảnh chữ ký Người kê khai ngay bên dưới
  fillSigCellRich_(sigTable.getRow(0).getCell(3), [
    { segs: [{ text: dateLine, size: dateFontSize, italic: true }] },
    { segs: [{ text: 'NGƯỜI KÊ KHAI', size: 9.5, bold: true }, { text: '(7)', size: 9.5, bold: true, sup: true }] },
    { segs: [{ text: '(Ký, ghi rõ họ tên)', size: 8, italic: true }] }
  ], FONT);
  appendSignatureBelowHeaderPt_(sigTable.getRow(0).getCell(3), stuSigBlob, 102, 48, DocumentApp.HorizontalAlignment.CENTER, 2);

  // HÀNG 1: Họ tên Chủ hộ và Họ tên Sinh viên thẳng hàng ngang
  const headNameSize = tenChuHo.length > 22 ? 9.5 : 10.5;
  const stuNameStr = String(stu.FullName || '').trim();
  const stuNameSize = stuNameStr.length > 22 ? 9.5 : 10.5;

  fillSigCellRich_(sigTable.getRow(1).getCell(0), [
    { indentStart: 56, segs: [{ text: tenChuHo, size: headNameSize, bold: true }] }
  ], FONT);

  fillSigCellRich_(sigTable.getRow(1).getCell(1), [
    { align: DocumentApp.HorizontalAlignment.LEFT, segs: [{ text: 'Họ và tên: ...............', size: 8 }] },
    { align: DocumentApp.HorizontalAlignment.LEFT, segs: [{ text: 'Số ĐDCN: ................', size: 8 }] }
  ], FONT);

  fillSigCellRich_(sigTable.getRow(1).getCell(2), [
    { align: DocumentApp.HorizontalAlignment.LEFT, segs: [{ text: 'Họ và tên: ...............', size: 8 }] },
    { align: DocumentApp.HorizontalAlignment.LEFT, segs: [{ text: 'Số ĐDCN: ................', size: 8 }] }
  ], FONT);

  fillSigCellRich_(sigTable.getRow(1).getCell(3), [
    { segs: [{ text: stuNameStr, size: stuNameSize, bold: true }] }
  ], FONT);

  const tailIdx = body.getNumChildren() - 1;
  if (tailIdx >= 0 && body.getChild(tailIdx).getType() === DocumentApp.ElementType.PARAGRAPH) {
    const tailP = body.getChild(tailIdx).asParagraph();
    if (tailP.getText() === '') {
      shrinkEmptyHelperPara_(tailP);
    }
  }
}

function getPngDimensions_(blob) {
  try {
    const bytes = blob.getBytes();
    if (bytes.length >= 24 && (bytes[0] & 0xff) === 0x89 && (bytes[1] & 0xff) === 0x50) {
      const u32 = function (offset) {
        return (((bytes[offset] & 0xff) << 24) >>> 0) +
               ((bytes[offset + 1] & 0xff) << 16) +
               ((bytes[offset + 2] & 0xff) << 8) +
               (bytes[offset + 3] & 0xff);
      };
      const w = u32(16);
      const h = u32(20);
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  } catch (e) {}
  return null;
}

function insertFittedSignaturePt_(cell, sigBlob, maxWidthPt, maxHeightPt, horizAlign) {
  appendSignatureBelowHeaderPt_(cell, sigBlob, maxWidthPt, maxHeightPt, horizAlign, 4);
}

function appendSignatureBelowHeaderPt_(cell, sigBlob, maxWidthPt, maxHeightPt, horizAlign, spaceBeforePt) {
  if (!sigBlob) return;
  const p = cell.appendParagraph('');
  p.setAlignment(horizAlign || DocumentApp.HorizontalAlignment.CENTER);
  p.setIndentStart(0);
  p.setIndentFirstLine(0);
  p.setSpacingBefore(spaceBeforePt !== undefined ? spaceBeforePt : 4);
  p.setSpacingAfter(0);
  p.setLineSpacing(1.5);

  try {
    const inlineImg = p.appendInlineImage(sigBlob);
    const dims = (maxWidthPt === 156 && __REQ_MEMO__.headSigDims) ? __REQ_MEMO__.headSigDims : getPngDimensions_(sigBlob);
    const origW = (dims && dims.width) ? dims.width : (inlineImg.getWidth() || 240);
    const origH = (dims && dims.height) ? dims.height : (inlineImg.getHeight() || 100);
    const maxWidthPx = maxWidthPt * (4 / 3);
    const maxHeightPx = maxHeightPt * (4 / 3);
    const ratio = Math.min(maxWidthPx / origW, maxHeightPx / origH);
    const targetW = Math.max(48, Math.round(origW * ratio));
    const targetH = Math.max(24, Math.round(origH * ratio));
    inlineImg.setWidth(targetW);
    inlineImg.setHeight(targetH);
  } catch (err) {}
}

function fillSigCellRich_(cell, lineDefs, font) {
  lineDefs.forEach(function (ln, idx) {
    const p = idx === 0 ? cell.getChild(0).asParagraph() : cell.appendParagraph('');
    p.setAlignment(ln.align || DocumentApp.HorizontalAlignment.CENTER);
    p.setSpacingBefore(0).setSpacingAfter(0);
    p.setLineSpacing(1.5);
    if (ln.indentStart !== undefined) {
      p.setIndentStart(ln.indentStart);
      p.setIndentFirstLine(ln.indentStart);
    }
    (ln.segs || []).forEach(function (seg) {
      if (!seg.text) return;
      const t = p.appendText(seg.text);
      t.setFontFamily(font);
      t.setForegroundColor('#000000');
      t.setFontSize(seg.size || 9.5);
      t.setBold(Boolean(seg.bold));
      t.setItalic(Boolean(seg.italic));
      t.setTextAlignment(seg.sup ? DocumentApp.TextAlignment.SUPERSCRIPT : DocumentApp.TextAlignment.NORMAL);
    });
  });
}

function getSignatureBlob_(fileId, dataUrl) {
  // Ưu tiên giải mã trực tiếp từ chuỗi Base64 đã có sẵn trong bộ nhớ (0.5ms, không tốn cuộc gọi Google Drive)
  if (dataUrl && dataUrl.indexOf('base64,') > -1) {
    try {
      const bytes = Utilities.base64Decode(dataUrl.split(',')[1]);
      return Utilities.newBlob(bytes, 'image/png', 'signature.png');
    } catch (e) {}
  }
  if (fileId) {
    if (__REQ_MEMO__.sigBlobByFileId[fileId]) {
      return __REQ_MEMO__.sigBlobByFileId[fileId];
    }
    try {
      const b = DriveApp.getFileById(fileId).getBlob();
      __REQ_MEMO__.sigBlobByFileId[fileId] = b;
      return b;
    } catch (e) {}
  }
  return null;
}

// ============================================================================
// 11. CẤU HÌNH HỆ THỐNG, CHỮ KÝ ĐẠI DIỆN BAN QUẢN LÝ & NHẬT KÝ
// ============================================================================

function apiGetConfig(token) {
  requireAuth_(token, [ROLES.ADMIN]);
  const cfg = getConfigMap_();
  if (!cfg.CHU_KY_CHU_HO_DATA_URL && cfg.CHU_KY_CHU_HO_FILE_ID) {
    try {
      const blob = DriveApp.getFileById(cfg.CHU_KY_CHU_HO_FILE_ID).getBlob();
      cfg.CHU_KY_CHU_HO_DATA_URL = 'data:image/png;base64,' + Utilities.base64Encode(blob.getBytes());
    } catch (e) {}
  }
  const urlStatus = inspectWebAppUrlStatus_(cfg);
  cfg.EFFECTIVE_WEB_APP_URL = urlStatus.effectiveUrl;
  cfg.URL_IS_DEV = urlStatus.isDevUrl ? 'TRUE' : 'FALSE';
  if (/\/dev(\?|$)/i.test(String(cfg.WEB_APP_URL || '')) || /\/a\/(macros\/)?/i.test(String(cfg.WEB_APP_URL || ''))) {
    cfg.WEB_APP_URL = urlStatus.isDevUrl ? '' : urlStatus.effectiveUrl;
  }
  delete cfg.SIGN_HMAC_SECRET;
  return {
    ok: true,
    config: cfg,
    urlStatus: urlStatus,
    savedHeadSignatures: listSavedHeadSignatures_()
  };
}

function apiSaveConfig(token, cfgObj) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  delete cfgObj.SIGN_HMAC_SECRET;
  delete cfgObj.EFFECTIVE_WEB_APP_URL;

  if (cfgObj.HEAD_SIGNATURE_BASE64) {
    const b64 = String(cfgObj.HEAD_SIGNATURE_BASE64);
    if (b64.indexOf('data:image/png;base64,') === 0) {
      const bytes = Utilities.base64Decode(b64.split(',')[1]);
      const blob = Utilities.newBlob(bytes, 'image/png', 'ChuKy_DaiDien_BQL_' + Date.now() + '.png');
      const sigFolder = getOrCreateSubFolder_(getRootFolder_(), 'ChuKy_BanQuanLy');
      const saved = sigFolder.createFile(blob);
      cfgObj.CHU_KY_CHU_HO_FILE_ID = saved.getId();
      cfgObj.CHU_KY_CHU_HO_DATA_URL = b64.length <= 45000 ? b64 : '';
      try {
        saveHeadSignatureToVault_({
          tenChuHo: String(cfgObj.TEN_CHU_HO || ''),
          cccdChuHo: String(cfgObj.SO_DDCN_CHU_HO || ''),
          label: String(cfgObj.TEN_CHU_HO || 'Đại diện BQL') + ' (Lưu tự động)',
          signatureBase64: b64,
          existingFileId: saved.getId(),
          updatedBy: session.username
        });
      } catch (vaultErr) {}
    }
    delete cfgObj.HEAD_SIGNATURE_BASE64;
  } else if (cfgObj.CLEAR_HEAD_SIGNATURE) {
    cfgObj.CHU_KY_CHU_HO_FILE_ID = '';
    cfgObj.CHU_KY_CHU_HO_DATA_URL = '';
    delete cfgObj.CLEAR_HEAD_SIGNATURE;
  }

  if (cfgObj.WEB_APP_URL !== undefined) {
    const cleanedUrl = normalizePublicWebAppUrl_(cfgObj.WEB_APP_URL);
    if (/\/dev$/i.test(cleanedUrl)) {
      throw new Error('Không được dùng link đuôi /dev (link test luôn đòi đăng nhập & quyền truy cập Mail). Vui lòng dùng link đuôi /exec từ mục Triển khai > Quản lý các bản triển khai.');
    }
    cfgObj.WEB_APP_URL = cleanedUrl;
  }

  upsertConfigKeysBatch_(cfgObj);

  logAction_(session, 'UPDATE_CONFIG', 'Config', 'Cập nhật cấu hình CT01 chuẩn NĐ30, Đại diện BQL & Email tự động');
  return {
    ok: true,
    config: getPublicConfig_(ROLES.ADMIN),
    savedHeadSignatures: listSavedHeadSignatures_(),
    message: 'Đã lưu cấu hình biểu mẫu, chữ ký Đại diện Ban Quản lý (đã lưu vào kho mẫu để tái sử dụng) & Email tự động thành công.'
  };
}

function upsertConfigKey_(key, value, desc) {
  invalidateConfigMemo_();
  const ss = getActiveSsFast_();
  const sh = ss.getSheetByName(SHEETS.CONFIG);
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) {
      sh.getRange(i + 1, 2).setValue(String(value));
      return;
    }
  }
  sh.appendRow([String(key), String(value), String(desc || '')]);
}

function upsertConfigKeysBatch_(kvObj) {
  invalidateConfigMemo_();
  const keys = Object.keys(kvObj || {});
  if (keys.length === 0) return;
  const ss = getActiveSsFast_();
  const sh = ss.getSheetByName(SHEETS.CONFIG);
  const rows = sh.getDataRange().getValues();
  const rowIndexByKey = {};
  for (let i = 1; i < rows.length; i++) {
    rowIndexByKey[String(rows[i][0])] = i;
  }
  let modifiedExisting = false;
  const toAppend = [];
  keys.forEach(function (k) {
    const valStr = String(kvObj[k]);
    if (rowIndexByKey[k] !== undefined) {
      rows[rowIndexByKey[k]][1] = valStr;
      modifiedExisting = true;
    } else {
      toAppend.push([k, valStr, '']);
    }
  });
  if (modifiedExisting && rows.length > 1) {
    const outVals = [];
    for (let i = 1; i < rows.length; i++) {
      outVals.push([rows[i][1]]);
    }
    sh.getRange(2, 2, outVals.length, 1).setValues(outVals);
  }
  if (toAppend.length > 0) {
    const startR = sh.getLastRow() + 1;
    sh.getRange(startR, 1, toAppend.length, 3).setValues(toAppend);
  }
}

/**
 * Đồng bộ toàn bộ dữ liệu mới nhất từ Google Sheets trong 1 lần gọi (phục vụ nút Đồng bộ & tự động 5 phút/lần).
 */
function apiSyncDashboardData(token, filter) {
  const session = requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF, ROLES.STUDENT]);
  const syncedAt = formatDateTime_(new Date());

  if (session.role === ROLES.STUDENT) {
    const portal = apiGetStudentPortal(token);
    portal.syncedAt = syncedAt;
    return portal;
  }

  // Tự động đồng bộ CCCD sheet Students Cột K -> Cột E (tịnh tiến cùng 1 hàng, bù đủ 12 số) ở mỗi chu kỳ 5 phút & khi bấm nút Đồng bộ
  const cccdSync = syncStudentsCccdColKToColE_({ forceAccountSync: session.role === ROLES.ADMIN, quiet: true });

  let newAccCount = cccdSync.newAccounts || 0;
  if (session.role === ROLES.ADMIN) {
    const allStu = readAllObjects_(SHEETS.STUDENTS);
    newAccCount += batchSyncStudentAccounts_(allStu.map(function (s) {
      return { studentId: s.StudentId, fullName: s.FullName, cccd: normalizeCccd_(s.Cccd) };
    }));
  }

  const batchesRes = apiGetBatches(token);
  const regsRes = apiGetRegistrations(token, filter || {});
  const studentsList = enrichStudentsWithSavedSignatures_(readAllObjects_(SHEETS.STUDENTS));
  const quotaRes = apiGetMailQuota(token);

  return {
    ok: true,
    syncedAt: syncedAt,
    newAccountsSynced: newAccCount,
    cccdSync: cccdSync,
    batches: batchesRes.batches || [],
    registrations: regsRes.registrations || [],
    students: studentsList,
    quota: quotaRes,
    config: getPublicConfig_(session.role)
  };
}

function apiGetLogs(token) {
  requireAuth_(token, [ROLES.ADMIN]);
  const logs = readAllObjects_(SHEETS.LOGS).reverse().slice(0, 150);
  return { ok: true, logs: logs };
}

// ============================================================================
// 11B. KHO LƯU TRỮ & TÁI SỬ DỤNG CHỮ KÝ ĐIỆN TỬ (SINH VIÊN & ĐẠI DIỆN BQL / CHỦ HỘ)
// ============================================================================

function ensureSavedSignaturesSheet_(ssInput) {
  const ss = ssInput || SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEETS.SAVED_SIGNATURES);
  if (!sh) {
    const headers = ['Cccd', 'StudentId', 'FullName', 'SignatureFileId', 'SignatureDataUrl', 'SavedSource', 'UpdatedBy', 'UpdatedAt'];
    sh = ss.insertSheet(SHEETS.SAVED_SIGNATURES);
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold')
      .setBackground('#1e3a8a')
      .setFontColor('#ffffff');
    sh.setFrozenRows(1);
    if (sh.getMaxRows() >= 2) {
      sh.getRange(2, 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    }
  }
  return sh;
}

function getSavedSignaturesMap_(skipAutoBackfill) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureSavedSignaturesSheet_(ss);
  let rows = sh.getLastRow() > 1 ? sh.getDataRange().getValues() : [];

  // Lần đầu nâng cấp: nếu kho chữ ký chưa có bản ghi SV nào nhưng bảng Registrations cũ đã có hồ sơ ký,
  // tự động đồng bộ toàn bộ chữ ký mới nhất của từng sinh viên vào kho lưu trữ để tái sử dụng ngay.
  let hasStudentRows = false;
  for (let i = 1; i < rows.length; i++) {
    const key = String(rows[i][0] || '').trim();
    if (key && key.indexOf(HEAD_VAULT_PREFIX) !== 0) {
      hasStudentRows = true;
      break;
    }
  }
  if (!hasStudentRows && !skipAutoBackfill) {
    try {
      const regSh = ss.getSheetByName(SHEETS.REGISTRATIONS);
      if (regSh && regSh.getLastRow() > 1) {
        syncHistoricalSignaturesToVault_({ quiet: true, skipMapLookup: true });
        rows = sh.getLastRow() > 1 ? sh.getDataRange().getValues() : [];
      }
    } catch (e) {}
  }

  const byCccd = {};
  const byStudentId = {};
  const list = [];

  for (let i = 1; i < rows.length; i++) {
    const rawKey = String(rows[i][0] || '').trim();
    if (!rawKey || rawKey.indexOf(HEAD_VAULT_PREFIX) === 0) continue;
    const cleanCccd = padCccd12_(rawKey);
    const stuId = String(rows[i][1] || '').trim();
    const entry = {
      rowIndex: i + 1,
      Cccd: cleanCccd,
      StudentId: stuId,
      FullName: String(rows[i][2] || '').trim(),
      SignatureFileId: String(rows[i][3] || '').trim(),
      SignatureDataUrl: String(rows[i][4] || ''),
      SavedSource: String(rows[i][5] || ''),
      UpdatedBy: String(rows[i][6] || ''),
      UpdatedAt: String(rows[i][7] || '')
    };
    if (!entry.SignatureFileId && !entry.SignatureDataUrl) continue;
    if (cleanCccd) byCccd[cleanCccd] = entry;
    if (stuId) byStudentId[stuId] = entry;
    list.push(entry);
  }

  return { byCccd: byCccd, byStudentId: byStudentId, list: list };
}

function findStudentSavedSignature_(cccd, studentId) {
  const vault = getSavedSignaturesMap_();
  const cleanCccd = padCccd12_(cccd);
  if (cleanCccd && vault.byCccd[cleanCccd]) return vault.byCccd[cleanCccd];
  if (studentId && vault.byStudentId[String(studentId).trim()]) return vault.byStudentId[String(studentId).trim()];
  return null;
}

function resolveSavedSignatureDataUrl_(entry) {
  if (!entry) return '';
  if (entry.SignatureDataUrl && String(entry.SignatureDataUrl).indexOf('data:image/') === 0) {
    return String(entry.SignatureDataUrl);
  }
  if (entry.SignatureFileId) {
    try {
      const blob = DriveApp.getFileById(String(entry.SignatureFileId)).getBlob();
      return 'data:image/png;base64,' + Utilities.base64Encode(blob.getBytes());
    } catch (e) {}
  }
  return '';
}

function upsertStudentSavedSignature_(opts) {
  const o = opts || {};
  const cleanCccd = padCccd12_(o.cccd);
  const stuId = String(o.studentId || '').trim();
  const fullName = String(o.fullName || '').trim();
  const sigB64 = String(o.signatureBase64 || '');
  const sourceFileId = String(o.existingFileId || '').trim();

  if (!cleanCccd && !stuId) {
    throw new Error('Thiếu Số ĐDCN hoặc Mã sinh viên để lưu chữ ký.');
  }

  let savedVaultFileId = '';
  let storedDataUrl = '';
  const reuseFileId = String(o.reuseFileId || '').trim();

  if (reuseFileId && sigB64 && sigB64.indexOf('data:image/png;base64,') === 0) {
    // Dùng chung tệp chữ ký PNG vừa tải lên Google Drive — loại bỏ hoàn toàn lần upload Drive thứ 2
    savedVaultFileId = reuseFileId;
    storedDataUrl = sigB64.length <= 45000 ? sigB64 : '';
  } else if (sigB64 && sigB64.indexOf('data:image/png;base64,') === 0) {
    const bytes = Utilities.base64Decode(sigB64.split(',')[1]);
    const blob = Utilities.newBlob(bytes, 'image/png', 'SAVED_SIG_' + (cleanCccd || stuId) + '.png');
    const vaultFolder = getOrCreateSubFolder_(getRootFolder_(), 'ChuKy_LuuTru');
    const savedFile = vaultFolder.createFile(blob);
    savedVaultFileId = savedFile.getId();
    storedDataUrl = sigB64.length <= 45000 ? sigB64 : '';
  } else if (sourceFileId) {
    try {
      const srcBlob = DriveApp.getFileById(sourceFileId).getBlob();
      srcBlob.setName('SAVED_SIG_' + (cleanCccd || stuId) + '.png');
      const vaultFolder = getOrCreateSubFolder_(getRootFolder_(), 'ChuKy_LuuTru');
      const copied = vaultFolder.createFile(srcBlob);
      savedVaultFileId = copied.getId();
      const b64 = 'data:image/png;base64,' + Utilities.base64Encode(srcBlob.getBytes());
      storedDataUrl = b64.length <= 45000 ? b64 : '';
    } catch (e) {
      savedVaultFileId = sourceFileId;
    }
  } else {
    throw new Error('Không có dữ liệu ảnh chữ ký hợp lệ để lưu trữ.');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureSavedSignaturesSheet_(ss);
  const rows = sh.getLastRow() > 1 ? sh.getDataRange().getValues() : [];
  const now = formatDateTime_(new Date());
  const sourceLabel = String(o.source || 'MANUAL');
  const updatedBy = String(o.updatedBy || 'system');

  let targetRow = -1;
  let prevVaultFileId = '';
  for (let i = 1; i < rows.length; i++) {
    const rKey = String(rows[i][0] || '').trim();
    if (rKey.indexOf(HEAD_VAULT_PREFIX) === 0) continue;
    const rCccd = padCccd12_(rKey);
    const rStuId = String(rows[i][1] || '').trim();
    if ((cleanCccd && rCccd === cleanCccd) || (stuId && rStuId === stuId)) {
      targetRow = i + 1;
      prevVaultFileId = String(rows[i][3] || '').trim();
      break;
    }
  }

  const rowValues = [
    cleanCccd,
    stuId,
    fullName,
    savedVaultFileId,
    storedDataUrl,
    sourceLabel,
    updatedBy,
    now
  ];

  if (targetRow > 0) {
    // Không xóa prevVaultFileId trên Drive vì các đợt hồ sơ học kỳ trước có thể đang tham chiếu chung ID tệp này
    sh.getRange(targetRow, 1).setNumberFormat('@');
    sh.getRange(targetRow, 1, 1, 8).setValues([rowValues]);
  } else {
    const nextRow = sh.getLastRow() + 1;
    sh.getRange(nextRow, 1).setNumberFormat('@');
    sh.getRange(nextRow, 1, 1, 8).setValues([rowValues]);
  }

  return {
    Cccd: cleanCccd,
    StudentId: stuId,
    FullName: fullName,
    SignatureFileId: savedVaultFileId,
    SignatureDataUrl: storedDataUrl,
    SavedSource: sourceLabel,
    UpdatedBy: updatedBy,
    UpdatedAt: now
  };
}

function deleteStudentSavedSignature_(cccd, studentId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureSavedSignaturesSheet_(ss);
  if (sh.getLastRow() <= 1) return false;
  const rows = sh.getDataRange().getValues();
  const cleanCccd = padCccd12_(cccd);
  const stuId = String(studentId || '').trim();

  for (let i = rows.length - 1; i >= 1; i--) {
    const rKey = String(rows[i][0] || '').trim();
    if (rKey.indexOf(HEAD_VAULT_PREFIX) === 0) continue;
    const rCccd = padCccd12_(rKey);
    const rStuId = String(rows[i][1] || '').trim();
    if ((cleanCccd && rCccd === cleanCccd) || (stuId && rStuId === stuId)) {
      const oldFileId = String(rows[i][3] || '').trim();
      if (oldFileId) {
        try { DriveApp.getFileById(oldFileId).setTrashed(true); } catch (e) {}
      }
      sh.deleteRow(i + 1);
      return true;
    }
  }
  return false;
}

function cloneSavedSignatureToRegFolder_(savedEntry, cleanCccd, regId) {
  if (!savedEntry) return { fileId: '', dataUrl: '' };
  // Tham chiếu trực tiếp SignatureFileId & SignatureDataUrl trong kho lưu trữ (0ms, không nhân bản N tệp PNG trên Drive)
  const rawUrl = savedEntry.SignatureDataUrl || '';
  const dataUrl = (rawUrl && rawUrl.indexOf('data:image/') === 0)
    ? rawUrl
    : resolveSavedSignatureDataUrl_(savedEntry);
  return {
    fileId: savedEntry.SignatureFileId || '',
    dataUrl: (dataUrl && dataUrl.length <= 45000) ? dataUrl : ''
  };
}

/**
 * Quét toàn bộ hồ sơ đã ký trong bảng Registrations để lưu / đồng bộ vào kho SavedSignatures
 * (giúp toàn bộ chữ ký từ các đợt cũ đều được lưu lại để tái sử dụng về sau).
 */
function syncHistoricalSignaturesToVault_(options) {
  const opts = options || {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureSavedSignaturesSheet_(ss);
  const regSh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  if (!regSh || regSh.getLastRow() <= 1) {
    const cur = opts.skipMapLookup ? { list: [] } : getSavedSignaturesMap_(true);
    return { ok: true, newlySynced: 0, totalSaved: cur.list.length };
  }

  const existingVault = getSavedSignaturesMap_(true);
  const regRows = regSh.getDataRange().getValues();
  const latestByCccd = {};

  // Duyệt từ trên xuống dưới (mới hơn ở cuối bảng sẽ ghi đè bản cũ hơn)
  for (let i = 1; i < regRows.length; i++) {
    const sigFileId = String(regRows[i][10] || '').trim();
    const sigDataUrl = String(regRows[i][11] || '');
    if (!sigFileId && !sigDataUrl) continue;
    const cleanCccd = padCccd12_(regRows[i][6]);
    const stuId = String(regRows[i][2] || '').trim();
    const key = cleanCccd || stuId;
    if (!key) continue;
    latestByCccd[key] = {
      cccd: cleanCccd,
      studentId: stuId,
      fullName: String(regRows[i][3] || '').trim(),
      sigFileId: sigFileId,
      sigDataUrl: sigDataUrl
    };
  }

  let newlySynced = 0;
  Object.keys(latestByCccd).forEach(function (k) {
    const item = latestByCccd[k];
    const already = (item.cccd && existingVault.byCccd[item.cccd]) || (item.studentId && existingVault.byStudentId[item.studentId]);
    if (!already) {
      try {
        upsertStudentSavedSignature_({
          cccd: item.cccd,
          studentId: item.studentId,
          fullName: item.fullName,
          signatureBase64: item.sigDataUrl,
          existingFileId: item.sigFileId,
          source: 'SYNC_FROM_HISTORY',
          updatedBy: 'system'
        });
        newlySynced++;
      } catch (e) {}
    }
  });

  const finalVault = getSavedSignaturesMap_(true);
  return {
    ok: true,
    newlySynced: newlySynced,
    totalSaved: finalVault.list.length
  };
}

function apiSyncSavedSignatures(token) {
  const session = requireAuth_(token, [ROLES.ADMIN, ROLES.STAFF]);
  const res = syncHistoricalSignaturesToVault_({ quiet: false });
  const students = enrichStudentsWithSavedSignatures_(readAllObjects_(SHEETS.STUDENTS));
  logAction_(session, 'SYNC_SAVED_SIGNATURES', 'SavedSignatures', 'Đồng bộ kho chữ ký: tổng ' + res.totalSaved + ' chữ ký (mới thêm ' + res.newlySynced + ')');
  return {
    ok: true,
    newlySynced: res.newlySynced,
    totalSaved: res.totalSaved,
    students: students,
    message: 'Đã đồng bộ kho chữ ký lưu trữ! Hiện có ' + res.totalSaved + ' chữ ký sinh viên sẵn sàng tái sử dụng (vừa thu thập thêm ' + res.newlySynced + ' chữ ký từ hồ sơ đã ký).'
  };
}

/**
 * QUYỀN ADMIN: Lưu / cập nhật hoặc xóa chữ ký mẫu của 1 sinh viên trực tiếp tại tab Data sinh viên.
 */
function apiAdminSaveStudentSignatureTemplate(token, payload) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const p = payload || {};
  const action = String(p.action || 'SAVE').toUpperCase().trim();
  const studentId = String(p.studentId || '').trim();
  const cleanCccd = padCccd12_(p.cccd);
  const fullName = String(p.fullName || '').trim();

  if (!cleanCccd && !studentId) {
    throw new Error('Thiếu thông tin sinh viên cần lưu chữ ký.');
  }

  if (action === 'CLEAR') {
    deleteStudentSavedSignature_(cleanCccd, studentId);
    logAction_(session, 'ADMIN_CLEAR_STUDENT_SIG', studentId || cleanCccd, 'Admin xóa chữ ký lưu của ' + fullName);
    return {
      ok: true,
      students: enrichStudentsWithSavedSignatures_(readAllObjects_(SHEETS.STUDENTS)),
      message: 'Đã xóa chữ ký lưu trữ của sinh viên ' + (fullName || cleanCccd) + '.'
    };
  }

  const sigB64 = String(p.signatureBase64 || '');
  if (!sigB64 || sigB64.indexOf('data:image/png;base64,') !== 0) {
    throw new Error('Dữ liệu chữ ký không hợp lệ (yêu cầu ảnh PNG nền trong suốt).');
  }

  upsertStudentSavedSignature_({
    cccd: cleanCccd,
    studentId: studentId,
    fullName: fullName,
    signatureBase64: sigB64,
    source: 'ADMIN_TEMPLATE',
    updatedBy: session.username
  });

  logAction_(session, 'ADMIN_SAVE_STUDENT_SIG', studentId || cleanCccd, 'Admin lưu chữ ký mẫu cho ' + fullName + ' (' + cleanCccd + ')');
  return {
    ok: true,
    students: enrichStudentsWithSavedSignatures_(readAllObjects_(SHEETS.STUDENTS)),
    message: 'Đã lưu chữ ký mẫu của sinh viên ' + fullName + ' để tái sử dụng cho các đợt đăng ký về sau!'
  };
}

/**
 * QUYỀN ADMIN: Áp dụng chữ ký đã lưu trong kho SavedSignatures cho 1 hoặc nhiều hồ sơ đang chọn.
 */
function apiApplySavedSignaturesToRegistrations(token, payload) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const p = payload || {};
  const regIds = Array.isArray(p.regIds) ? p.regIds : [];
  if (regIds.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 1 hồ sơ để áp dụng chữ ký đã lưu.');
  }

  let targetStatus = String(p.nextStatus || REG_STATUS.DU_HO_SO).toUpperCase().trim();
  if ([REG_STATUS.DA_GUI, REG_STATUS.DU_HO_SO, REG_STATUS.DA_DANG_KY].indexOf(targetStatus) === -1) {
    targetStatus = REG_STATUS.DU_HO_SO;
  }
  const shouldSendEmail = Boolean(p.sendEmail);

  const idSet = {};
  regIds.forEach(function (id) { idSet[String(id)] = true; });

  const vault = getSavedSignaturesMap_();
  const cfg = getConfigMap_();
  const batches = readAllObjects_(SHEETS.BATCHES);
  const batchMap = {};
  batches.forEach(function (b) { batchMap[b.BatchId] = b.BatchName; });

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.REGISTRATIONS);
  const rows = sh.getDataRange().getValues();
  const now = formatDateTime_(new Date());

  let appliedCount = 0;
  let missingSavedCount = 0;
  let mailSentCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const rId = String(rows[i][0]);
    if (!idSet[rId]) continue;

    const rStuId = String(rows[i][2] || '').trim();
    const fullName = String(rows[i][3] || '').trim();
    const rCccd = padCccd12_(rows[i][6]);
    const savedEntry = vault.byCccd[rCccd] || vault.byStudentId[rStuId] || null;

    if (!savedEntry || (!savedEntry.SignatureFileId && !savedEntry.SignatureDataUrl)) {
      missingSavedCount++;
      continue;
    }

    const copied = cloneSavedSignatureToRegFolder_(savedEntry, rCccd, rId);
    const oldFileId = String(rows[i][10] || '').trim();
    if (oldFileId && oldFileId !== copied.fileId && oldFileId !== savedEntry.SignatureFileId) {
      try { DriveApp.getFileById(oldFileId).setTrashed(true); } catch (e) {}
    }

    const submittedAt = String(rows[i][13] || '').trim() || now;
    const noteText = 'Áp dụng chữ ký đã lưu (' + (savedEntry.UpdatedAt || 'kho lưu trữ') + ')';

    let nextChkBy = String(rows[i][15] || '');
    let nextChkAt = String(rows[i][16] || '');
    let nextRegBy = String(rows[i][23] || '');
    let nextRegAt = String(rows[i][24] || '');
    if (targetStatus === REG_STATUS.DU_HO_SO) {
      nextChkBy = session.username;
      nextChkAt = now;
    } else if (targetStatus === REG_STATUS.DA_DANG_KY) {
      nextChkBy = nextChkBy.trim() || session.username;
      nextChkAt = nextChkAt.trim() || now;
      nextRegBy = session.username;
      nextRegAt = now;
    }
    sh.getRange(i + 1, 10, 1, 17).setValues([[
      targetStatus, copied.fileId, copied.dataUrl, now, submittedAt,
      rows[i][14] || '', nextChkBy, nextChkAt, noteText,
      rows[i][18] || '', rows[i][19] || '', now,
      rows[i][21] || '', rows[i][22] || '', nextRegBy, nextRegAt, rows[i][25] || ''
    ]]);
    appliedCount++;

    const stuEmail = String(rows[i][8] || '').trim();
    if (shouldSendEmail && stuEmail && stuEmail.indexOf('@') > -1) {
      try {
        const bName = batchMap[String(rows[i][1])] || String(rows[i][1]);
        let sent = false;
        let mailType = '';
        if (targetStatus === REG_STATUS.DA_GUI) {
          sent = sendSignedConfirmationEmail_({
            to: stuEmail, fullName: fullName, cccd: rCccd, regId: rId, batchName: bName, signedAt: now, cfg: cfg
          });
          mailType = 'SIGNED_OK';
        } else {
          mailType = targetStatus === REG_STATUS.DA_DANG_KY ? 'REGISTERED_OK' : 'CHECKED_OK';
          sent = sendStatusNotificationEmail_({
            type: mailType, to: stuEmail, fullName: fullName, cccd: rCccd, regId: rId,
            batchName: bName, timestamp: now, staffNote: '', pdfUrl: String(rows[i][19] || ''), cfg: cfg
          });
        }
        if (sent) {
          sh.getRange(i + 1, 26).setValue(mailType);
          mailSentCount++;
        }
      } catch (mailErr) {}
    }
  }

  if (appliedCount === 0) {
    throw new Error('Các hồ sơ được chọn chưa có chữ ký lưu sẵn trong kho. Vui lòng để sinh viên ký 1 lần hoặc Admin ký thay trước.');
  }

  logAction_(
    session,
    'APPLY_SAVED_SIGNATURES',
    targetStatus,
    'Áp dụng chữ ký đã lưu cho ' + appliedCount + ' hồ sơ (bỏ qua ' + missingSavedCount + ', gửi ' + mailSentCount + ' email)'
  );

  return {
    ok: true,
    appliedCount: appliedCount,
    missingSavedCount: missingSavedCount,
    mailSentCount: mailSentCount,
    message: 'Đã áp dụng chữ ký lưu sẵn cho ' + appliedCount + ' hồ sơ' +
      (missingSavedCount > 0 ? (' (bỏ qua ' + missingSavedCount + ' hồ sơ chưa có chữ ký lưu)') : '') +
      (mailSentCount > 0 ? (', đã gửi ' + mailSentCount + ' email thông báo') : '') + '.'
  };
}

/**
 * Kho lưu trữ các mẫu chữ ký & con dấu Đại diện BQL / Chủ hộ (chỉ ADMIN được phép truy cập,
 * tuyệt đối không bao giờ gửi xuống trình duyệt Sinh viên / Direct Sign).
 */
function listSavedHeadSignatures_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureSavedSignaturesSheet_(ss);
  if (sh.getLastRow() <= 1) return [];
  const rows = sh.getDataRange().getValues();
  const items = [];
  for (let i = 1; i < rows.length; i++) {
    const rawKey = String(rows[i][0] || '').trim();
    if (rawKey.indexOf(HEAD_VAULT_PREFIX) !== 0) continue;
    const id = rawKey.slice(HEAD_VAULT_PREFIX.length);
    const metaRaw = String(rows[i][5] || '');
    let label = metaRaw;
    let cccdChuHo = '';
    if (metaRaw.indexOf('||') > -1) {
      const parts = metaRaw.split('||');
      label = parts[0];
      cccdChuHo = parts[1] || '';
    }
    let dataUrl = String(rows[i][4] || '');
    const fileId = String(rows[i][3] || '').trim();
    if (!dataUrl && fileId) {
      try {
        const blob = DriveApp.getFileById(fileId).getBlob();
        dataUrl = 'data:image/png;base64,' + Utilities.base64Encode(blob.getBytes());
      } catch (e) {}
    }
    items.push({
      id: id,
      tenChuHo: String(rows[i][2] || '').trim(),
      cccdChuHo: cccdChuHo,
      label: label || String(rows[i][2] || 'Mẫu chữ ký BQL'),
      fileId: fileId,
      dataUrl: dataUrl,
      updatedBy: String(rows[i][6] || ''),
      savedAt: String(rows[i][7] || '')
    });
  }
  return items.reverse();
}

function saveHeadSignatureToVault_(opts) {
  const o = opts || {};
  const sigB64 = String(o.signatureBase64 || '');
  if (!sigB64 || sigB64.indexOf('data:image/png;base64,') !== 0) {
    throw new Error('Chưa có ảnh chữ ký Đại diện BQL / Chủ hộ để lưu vào kho.');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureSavedSignaturesSheet_(ss);
  const rows = sh.getLastRow() > 1 ? sh.getDataRange().getValues() : [];

  // Tránh tạo bản sao trùng hệt ảnh chữ ký vừa lưu
  for (let i = rows.length - 1; i >= 1; i--) {
    const k = String(rows[i][0] || '').trim();
    if (k.indexOf(HEAD_VAULT_PREFIX) === 0 && String(rows[i][4] || '') === sigB64 && String(rows[i][2] || '') === String(o.tenChuHo || '').trim()) {
      return k.slice(HEAD_VAULT_PREFIX.length);
    }
  }

  let fileId = String(o.existingFileId || '').trim();
  if (!fileId) {
    const bytes = Utilities.base64Decode(sigB64.split(',')[1]);
    const blob = Utilities.newBlob(bytes, 'image/png', 'Saved_ChuKy_BQL_' + Date.now() + '.png');
    const folder = getOrCreateSubFolder_(getRootFolder_(), 'ChuKy_BanQuanLy');
    fileId = folder.createFile(blob).getId();
  }

  const id = 'BQL_' + Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyMMddHHmmss') + '_' + Math.floor(Math.random() * 900 + 100);
  const now = formatDateTime_(new Date());
  const tenChuHo = String(o.tenChuHo || '').trim();
  const cccdChuHo = String(o.cccdChuHo || '').trim();
  const label = String(o.label || tenChuHo || 'Mẫu chữ ký Chủ hộ').trim();
  const storedDataUrl = sigB64.length <= 45000 ? sigB64 : '';

  const nextRow = sh.getLastRow() + 1;
  sh.getRange(nextRow, 1).setNumberFormat('@');
  sh.getRange(nextRow, 1, 1, 8).setValues([[
    HEAD_VAULT_PREFIX + id,
    HEAD_VAULT_PREFIX,
    tenChuHo,
    fileId,
    storedDataUrl,
    label + '||' + cccdChuHo,
    String(o.updatedBy || 'admin'),
    now
  ]]);
  return id;
}

function apiManageHeadSignatureVault(token, payload) {
  const session = requireAuth_(token, [ROLES.ADMIN]);
  const p = payload || {};
  const action = String(p.action || 'LIST').toUpperCase().trim();

  if (action === 'LIST') {
    return { ok: true, savedHeadSignatures: listSavedHeadSignatures_() };
  }

  if (action === 'SAVE') {
    saveHeadSignatureToVault_({
      tenChuHo: p.tenChuHo,
      cccdChuHo: p.cccdChuHo,
      label: p.label || p.tenChuHo || 'Mẫu chữ ký BQL',
      signatureBase64: p.signatureBase64,
      updatedBy: session.username
    });
    logAction_(session, 'SAVE_HEAD_SIG_VAULT', 'ChuKy_BQL', 'Lưu mẫu chữ ký Chủ hộ vào kho: ' + (p.label || p.tenChuHo || ''));
    return {
      ok: true,
      savedHeadSignatures: listSavedHeadSignatures_(),
      message: 'Đã lưu mẫu chữ ký & con dấu Chủ hộ vào kho lưu trữ để sử dụng về sau!'
    };
  }

  if (action === 'APPLY') {
    const targetId = String(p.id || '').trim();
    const list = listSavedHeadSignatures_();
    const found = list.find(function (x) { return x.id === targetId; });
    if (!found) {
      throw new Error('Không tìm thấy mẫu chữ ký Chủ hộ đã lưu.');
    }
    invalidateConfigMemo_();
    upsertConfigKey_('CHU_KY_CHU_HO_FILE_ID', found.fileId || '', '');
    upsertConfigKey_('CHU_KY_CHU_HO_DATA_URL', (found.dataUrl && found.dataUrl.length <= 45000) ? found.dataUrl : '', '');
    if (found.tenChuHo) upsertConfigKey_('TEN_CHU_HO', found.tenChuHo, '');
    if (found.cccdChuHo !== undefined && found.cccdChuHo !== '') upsertConfigKey_('SO_DDCN_CHU_HO', found.cccdChuHo, '');

    logAction_(session, 'APPLY_HEAD_SIG_VAULT', targetId, 'Áp dụng mẫu chữ ký Chủ hộ đã lưu: ' + found.label);
    return {
      ok: true,
      applied: found,
      config: getPublicConfig_(ROLES.ADMIN),
      savedHeadSignatures: list,
      message: 'Đã nạp & áp dụng mẫu chữ ký Chủ hộ "' + found.label + '" thành công!'
    };
  }

  if (action === 'DELETE') {
    const targetId = String(p.id || '').trim();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ensureSavedSignaturesSheet_(ss);
    const rows = sh.getLastRow() > 1 ? sh.getDataRange().getValues() : [];
    for (let i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][0] || '').trim() === HEAD_VAULT_PREFIX + targetId) {
        sh.deleteRow(i + 1);
        logAction_(session, 'DELETE_HEAD_SIG_VAULT', targetId, 'Xóa mẫu chữ ký Chủ hộ khỏi kho lưu trữ');
        return {
          ok: true,
          savedHeadSignatures: listSavedHeadSignatures_(),
          message: 'Đã xóa mẫu chữ ký khỏi kho lưu trữ.'
        };
      }
    }
    throw new Error('Không tìm thấy mẫu chữ ký cần xóa.');
  }

  throw new Error('Thao tác kho chữ ký không hợp lệ.');
}

// ============================================================================
// 12. HÀM TIỆN ÍCH CHUẨN HÓA (BAO GỒM QUY TẮC NGÀY THÁNG NGHỊ ĐỊNH 30)
// ============================================================================

function readAllObjects_(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(sheetName);
  if (!sh || sh.getLastRow() <= 1) return [];
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(function (h) { return String(h).trim(); });
  const result = [];
  for (let i = 1; i < data.length; i++) {
    const obj = {};
    let hasData = false;
    for (let j = 0; j < headers.length; j++) {
      let v = data[i][j];
      if (v instanceof Date) {
        v = Utilities.formatDate(v, 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');
      } else {
        v = v === null || v === undefined ? '' : String(v);
      }
      if (headers[j] === 'Cccd' && v !== '') {
        v = padCccd12_(v);
      }
      obj[headers[j]] = v;
      if (v !== '') hasData = true;
    }
    if (hasData) result.push(obj);
  }
  return result;
}

function getConfigMap_() {
  if (__REQ_MEMO__.configMap && (Date.now() - __REQ_MEMO__.ts < 1500)) {
    return Object.assign({}, __REQ_MEMO__.configMap);
  }
  const list = readAllObjects_(SHEETS.CONFIG);
  const map = {};
  list.forEach(function (r) { map[r.Key] = r.Value; });
  __REQ_MEMO__.configMap = map;
  __REQ_MEMO__.ts = Date.now();
  return Object.assign({}, map);
}

/**
 * Chỉ trả dữ liệu ảnh chữ ký Chủ hộ (CHU_KY_CHU_HO_DATA_URL) khi người xem là ADMIN hoặc STAFF.
 * Tuyệt đối KHÔNG gửi dữ liệu chữ ký/con dấu Chủ hộ xuống trình duyệt của Sinh viên hoặc Link ký trực tiếp để chống sao chép.
 */
function getPublicConfig_(viewerRole) {
  const map = getConfigMap_();
  const canViewHeadSig = (viewerRole === ROLES.ADMIN || viewerRole === ROLES.STAFF);
  let headSig = '';
  if (canViewHeadSig) {
    headSig = map.CHU_KY_CHU_HO_DATA_URL || '';
    if (!headSig && map.CHU_KY_CHU_HO_FILE_ID) {
      try {
        const cache = CacheService.getScriptCache();
        const cachedHead = cache ? cache.get('HEAD_SIG_DATA_URL_CACHE_V1') : null;
        if (cachedHead) {
          headSig = cachedHead;
        } else {
          const blob = DriveApp.getFileById(map.CHU_KY_CHU_HO_FILE_ID).getBlob();
          headSig = 'data:image/png;base64,' + Utilities.base64Encode(blob.getBytes());
          if (cache && headSig.length <= 95000) {
            cache.put('HEAD_SIG_DATA_URL_CACHE_V1', headSig, 21600);
          }
        }
      } catch (e) {}
    }
  }
  return {
    MAU_VAN_BAN_HEADER: map.MAU_VAN_BAN_HEADER || 'Mẫu CT01 ban hành kèm theo Thông tư số 116/2026/TT-BCA ngày 29 tháng 6 năm 2026 của Bộ trưởng Bộ Công an',
    CO_QUAN_CONG_AN: map.CO_QUAN_CONG_AN || 'Công an phường Khánh Hậu',
    NOI_DUNG_DE_NGHI: map.NOI_DUNG_DE_NGHI || 'Đăng ký tạm trú tại Ký túc xá Phân hiệu Trường Đại học Sư phạm Thành phố Hồ Chí Minh tại Long An, Số 934 Quốc lộ 1, phường Khánh Hậu, tỉnh Tây Ninh.',
    DIA_DANH: map.DIA_DANH || 'Tây Ninh',
    TEN_DON_VI: map.TEN_DON_VI || 'Ký túc xá Phân hiệu Long An - Trường ĐH Sư phạm TP.HCM',
    TEN_CHU_HO: map.TEN_CHU_HO || '',
    CHUC_VU_CHU_HO: map.CHUC_VU_CHU_HO || 'Đại diện Ban Quản lý KTX',
    SO_DDCN_CHU_HO: map.SO_DDCN_CHU_HO || '',
    QUAN_HE_CHU_HO: map.QUAN_HE_CHU_HO || 'Sinh viên nội trú',
    Y_KIEN_CHU_HO: map.Y_KIEN_CHU_HO || 'Đồng ý cho đăng ký tạm trú',
    CHU_KY_CHU_HO_DATA_URL: headSig,
    ALLOW_STUDENT_EDIT_CONTACT: map.ALLOW_STUDENT_EDIT_CONTACT || 'TRUE',
    AUTO_EMAIL_ON_CREATE: map.AUTO_EMAIL_ON_CREATE || 'TRUE',
    AUTO_EMAIL_ON_SIGNED: map.AUTO_EMAIL_ON_SIGNED || 'TRUE',
    AUTO_EMAIL_ON_CHECKED: map.AUTO_EMAIL_ON_CHECKED || 'TRUE',
    AUTO_EMAIL_ON_REGISTERED: map.AUTO_EMAIL_ON_REGISTERED || 'TRUE',
    WEB_APP_URL: getEffectiveWebAppUrl_(map)
  };
}

function getRootFolder_() {
  const cfg = getConfigMap_();
  if (cfg.DRIVE_ROOT_FOLDER_ID) {
    try {
      return DriveApp.getFolderById(cfg.DRIVE_ROOT_FOLDER_ID);
    } catch (e) {}
  }
  const folder = DriveApp.createFolder('KTX_LongAn_TamTru_CT01');
  upsertConfigKey_('DRIVE_ROOT_FOLDER_ID', folder.getId(), 'Thư mục gốc lưu trữ');
  return folder;
}

function getOrCreateSubFolder_(parent, name) {
  if (__REQ_MEMO__.subFolders[name]) {
    return __REQ_MEMO__.subFolders[name];
  }
  let cache = null;
  const cacheKey = 'DRV_SUBFOLDER_V1_' + name;
  try {
    cache = CacheService.getScriptCache();
    const cachedId = cache ? cache.get(cacheKey) : '';
    if (cachedId) {
      const f = DriveApp.getFolderById(cachedId);
      if (f) {
        __REQ_MEMO__.subFolders[name] = f;
        return f;
      }
    }
  } catch (e) {}

  const it = parent.getFoldersByName(name);
  const folder = it.hasNext() ? it.next() : parent.createFolder(name);
  __REQ_MEMO__.subFolders[name] = folder;
  if (cache && folder && typeof folder.getId === 'function') {
    try { cache.put(cacheKey, folder.getId(), 21600); } catch (ce) {}
  }
  return folder;
}

function logAction_(session, action, target, detail) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName(SHEETS.LOGS);
    sh.appendRow([
      formatDateTime_(new Date()),
      session ? session.username : 'SYSTEM',
      session ? session.role : 'SYSTEM',
      action,
      String(target || ''),
      String(detail || '')
    ]);
  } catch (e) {}
}

function generateId_(prefix) {
  const stamp = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyMMddHHmmss');
  const rand = Math.floor(100 + Math.random() * 900);
  return prefix + '_' + stamp + '_' + rand;
}

function formatDateTime_(d) {
  return Utilities.formatDate(d, 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm:ss');
}

function formatDobString_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    return ('0' + m[3]).slice(-2) + '/' + ('0' + m[2]).slice(-2) + '/' + m[1];
  }
  return s;
}

function extractCccdDigits_(val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') {
    if (!isFinite(val)) return '';
    return String(Math.round(Math.abs(val)));
  }
  const s = String(val).trim().replace(/^'+/, '').trim();
  if (!s) return '';
  if (/^[+-]?\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(s)) {
    const num = Number(s.replace(',', '.'));
    if (isFinite(num) && num > 0) {
      return String(Math.round(Math.abs(num)));
    }
  }
  return s.replace(/[^0-9]/g, '');
}

function padCccd12_(val) {
  let digits = extractCccdDigits_(val);
  if (!digits) return '';
  if (digits.length < 12) {
    return '000000000000'.slice(0, 12 - digits.length) + digits;
  }
  while (digits.length > 12 && digits.charAt(0) === '0') {
    digits = digits.slice(1);
  }
  return digits;
}

function normalizeCccd_(val) {
  return padCccd12_(val);
}

function normalizePhone_(val) {
  let s = String(val || '').replace(/[^0-9]/g, '').trim();
  if (s.length === 9 && s.charAt(0) !== '0') s = '0' + s;
  return s;
}

/**
 * Định dạng ngày, tháng, năm chuẩn Phụ lục I Nghị định 30/2020/NĐ-CP:
 * - Ngày nhỏ hơn 10 phải thêm số 0 phía trước (01..09)
 * - Tháng 1 và tháng 2 phải thêm số 0 phía trước (01, 02)
 * - Các tháng từ 3 đến 12 KHÔNG thêm số 0 phía trước (3..12)
 */
function parseSignDatePartsND30_(dateStr) {
  let dayNum, monthNum, yearStr;
  if (dateStr) {
    const m = String(dateStr).match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
      yearStr = m[1];
      monthNum = parseInt(m[2], 10);
      dayNum = parseInt(m[3], 10);
    }
  }
  if (!yearStr) {
    const now = new Date();
    dayNum = parseInt(Utilities.formatDate(now, 'Asia/Ho_Chi_Minh', 'd'), 10);
    monthNum = parseInt(Utilities.formatDate(now, 'Asia/Ho_Chi_Minh', 'M'), 10);
    yearStr = Utilities.formatDate(now, 'Asia/Ho_Chi_Minh', 'yyyy');
  }
  return {
    day: dayNum < 10 ? ('0' + dayNum) : String(dayNum),
    month: (monthNum === 1 || monthNum === 2) ? ('0' + monthNum) : String(monthNum),
    year: String(yearStr)
  };
}

function sanitizeFileName_(name) {
  return String(name || 'KhongTen')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function htmlEsc_(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
