/**
 * ============================================================================
 * HỆ THỐNG QUẢN LÝ & KÝ ĐIỆN TỬ PHIẾU ĐĂNG KÝ TẠM TRÚ (MẪU CT01)
 * Frontend Application (app.js) — Tương thích GitHub & Cloudflare Pages + Google Apps Script
 *
 * HƯỚNG DẪN KẾT NỐI VỚI GOOGLE APPS SCRIPT KHI ĐƯA LÊN GITHUB / CLOUDFLARE:
 *   1. Mở Google Apps Script chứa file Code.gs -> Chọn Triển khai (Deploy) -> Tùy chọn triển khai mới
 *   2. Chọn loại: Ứng dụng web | Thực thi dưới tư cách: Tôi (Me) | Quyền truy cập: Bất kỳ ai (Anyone)
 *   3. Sao chép URL Web App (có đuôi /exec) và dán thay thế vào hằng số GAS_API_URL ngay dòng dưới đây:
 * ============================================================================
 */
const GAS_API_URL = 'https://script.google.com/macros/s/AKfycbxee-fAsVgnySDvu5-nuPJ-ALCEEeqa0CYFWRHdvbtE01sr-uzRR62dm38_3M5kuFE1mQ/exec';

function isConfiguredGasApiUrl(url) {
  const u = String(url || '').trim();
  return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/i.test(u);
}

function safeGetStorage(key) {
  try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
}
function safeSetStorage(key, val) {
  try { localStorage.setItem(key, val); } catch (e) {}
}
function safeRemoveStorage(key) {
  try { localStorage.removeItem(key); } catch (e) {}
}

// =========================================================================
    // STATE & HẰNG SỐ TRẠNG THÁI
    // =========================================================================
    const IS_GAS_ENV = (typeof google !== 'undefined' && google.script && google.script.run);

    const STATE = {
      token: safeGetStorage('ktx_ct01_token'),
      loginAuthMode: 'GMAIL_OTP',
      otpEmailPending: '',
      otpResendTimerId: null,
      otpCooldownLeft: 0,
      user: null,
      config: {},
      students: [],
      batches: [],
      registrations: [],
      users: [],
      selectedStudentIds: new Set(),
      batchExcelRows: [],
      activeSignReg: null,
      signModalMode: 'STUDENT',
      finalSignatureDataUrl: '',
      uploadedImageObj: null,
      headUploadedImgObj: null,
      pendingHeadSigBase64: '',
      clearHeadSigFlag: false,
      savedHeadSignatures: [],
      studentSavedSig: null,
      showStudentSavedSigPreview: false,
      activeVaultStudent: null,
      activeModalSavedSigUrl: '',
      // Trạng thái màn hình ký trực tiếp qua link mã hóa (không cần đăng nhập)
      directSignToken: '',
      directReg: null,
      directSavedSig: null,
      directSigDataUrl: '',
      directUploadedImg: null,
      pendingLoginRegId: '',
      pendingBootstrap: null,
      showDirectSubmittedSig: false,
      autoSyncTimerId: null,
      isSyncing: false
    };

    const STATUS_META = {
      CHO_KY: { label: 'Chờ sinh viên ký', cls: 'bg-slate-100 text-slate-700' },
      DA_GUI: { label: 'Đã ký gửi - Chờ kiểm tra', cls: 'bg-blue-100 text-blue-800' },
      THU_HOI: { label: 'SV đã thu hồi', cls: 'bg-amber-100 text-amber-800' },
      YEU_CAU_BO_SUNG: { label: 'Trả lại - Chờ ký lại', cls: 'bg-red-100 text-red-700' },
      DU_HO_SO: { label: 'Đã kiểm tra xong', cls: 'bg-sky-100 text-sky-800' },
      DA_DANG_KY: { label: 'Đã đăng ký xong', cls: 'bg-emerald-100 text-emerald-800' }
    };

    const MAIL_TYPE_LABELS = {
      INVITE_SIGN: 'Đã gửi mail mời ký',
      SIGNED_OK: 'Đã gửi mail xác nhận đã ký',
      RETURNED: 'Đã gửi mail yêu cầu ký lại',
      CHECKED_OK: 'Đã gửi mail Kiểm tra xong',
      REGISTERED_OK: 'Đã gửi mail Đăng ký xong'
    };

    // =========================================================================
    // ADAPTER GỌI GOOGLE APPS SCRIPT + BẢN XEM TRƯỚC TƯƠNG TÁC (KHI MỞ NGOÀI GAS)
    // =========================================================================
    function getActiveGasApiEndpoint() {
      const configured = normalizePublicExecUrlClient(GAS_API_URL);
      if (isConfiguredGasApiUrl(configured)) return configured;
      if (typeof window !== 'undefined' && window.CT01_GAS_API_URL) {
        const winUrl = normalizePublicExecUrlClient(window.CT01_GAS_API_URL);
        if (isConfiguredGasApiUrl(winUrl)) return winUrl;
      }
      return '';
    }

    async function runGAS(fnName, ...args) {
      // 1. Khi mở trực tiếp từ HtmlService bên trong Google Apps Script
      if (IS_GAS_ENV) {
        return new Promise((resolve, reject) => {
          google.script.run
            .withSuccessHandler(res => resolve(res))
            .withFailureHandler(err => reject(new Error(err && err.message ? err.message : String(err))))
            [fnName](...args);
        });
      }

      // 2. Khi chạy trên Cloudflare Pages / GitHub Pages kết nối tới Google Apps Script qua doPost(e)
      const apiEndpoint = getActiveGasApiEndpoint();
      if (apiEndpoint) {
        let clientOrigin = '';
        try {
          clientOrigin = (window.location.origin + window.location.pathname).replace(/\/index\.html$/i, '').replace(/\/+$/, '');
        } catch (e) {}

        let resp;
        try {
          resp = await fetch(apiEndpoint, {
            method: 'POST',
            redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: fnName,
              args: args,
              clientOrigin: clientOrigin
            })
          });
        } catch (netErr) {
          throw new Error('Không kết nối được tới máy chủ Google Apps Script. Vui lòng kiểm tra kết nối mạng hoặc đường dẫn GAS_API_URL (/exec).');
        }

        const rawText = await resp.text();
        let packet;
        try {
          packet = JSON.parse(rawText);
        } catch (parseErr) {
          throw new Error('Phản hồi từ Google Apps Script chưa đúng định dạng JSON. Hãy kiểm tra quyền triển khai Web App: Execute as = Me (Tôi), Who has access = Anyone (Bất kỳ ai).');
        }
        if (!packet || packet.ok === false) {
          throw new Error((packet && packet.error) ? packet.error : 'Lỗi xử lý từ máy chủ Apps Script.');
        }
        return packet.data;
      }

      // 3. Chế độ xem trước tương tác (Demo Sandbox khi chưa dán GAS_API_URL)
      return DemoMockServer.call(fnName, args);
    }

    function showLoading(msg = 'Đang xử lý...') {
      document.getElementById('loadingText').textContent = msg;
      document.getElementById('globalLoading').classList.remove('hidden');
    }
    function hideLoading() {
      document.getElementById('globalLoading').classList.add('hidden');
    }

    function toast(msg, type = 'success') {
      const el = document.createElement('div');
      const colors = type === 'error'
        ? 'bg-red-600 text-white'
        : (type === 'warn' ? 'bg-amber-500 text-white' : 'bg-emerald-600 text-white');
      el.className = `${colors} px-4 py-3 rounded-xl shadow-lg text-sm font-medium transition`;
      el.textContent = msg;
      document.getElementById('toastContainer').appendChild(el);
      setTimeout(() => el.remove(), 4600);
    }

    function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
    function closeModal(id) { document.getElementById(id).classList.add('hidden'); }
    function esc(s) {
      return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function cacheStudentSigLocally(cccd, dataUrl) {
      if (!cccd || !dataUrl) return;
      try {
        localStorage.setItem('ktx_ct01_saved_sig_' + padCccd12Client(cccd), dataUrl);
      } catch (e) {}
    }

    function getCachedStudentSigLocally(cccd) {
      if (!cccd) return '';
      try {
        return localStorage.getItem('ktx_ct01_saved_sig_' + padCccd12Client(cccd)) || '';
      } catch (e) {
        return '';
      }
    }

    function clearCachedStudentSigLocally(cccd) {
      if (!cccd) return;
      try {
        localStorage.removeItem('ktx_ct01_saved_sig_' + padCccd12Client(cccd));
      } catch (e) {}
    }

    /**
     * Định dạng ngày tháng năm chuẩn Phụ lục I Nghị định 30/2020/NĐ-CP:
     * - Ngày < 10 ghi thêm số 0 (01..09)
     * - Tháng 1, 2 ghi thêm số 0 (01, 02); các tháng 3..12 không thêm số 0
     */
    function formatNgayThangNamND30(diaDanh, dateObjOrStr) {
      let d = new Date();
      if (typeof dateObjOrStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateObjOrStr)) {
        const parts = dateObjOrStr.split('-');
        d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      } else if (dateObjOrStr instanceof Date) {
        d = dateObjOrStr;
      }
      const day = d.getDate();
      const month = d.getMonth() + 1;
      const year = d.getFullYear();
      const dayStr = day < 10 ? ('0' + day) : String(day);
      const monthStr = (month === 1 || month === 2) ? ('0' + month) : String(month);
      return `${diaDanh || 'Tây Ninh'}, ngày ${dayStr} tháng ${monthStr} năm ${year}`;
    }

    // =========================================================================
    // KHỞI ĐỘNG HỆ THỐNG & BẮT LINK TỪ EMAIL (ĐĂNG NHẬP KÝ / KÝ TRỰC TIẾP MÃ HÓA)
    // =========================================================================
    function getInitialUrlParams() {
      if (window.__INITIAL_PARAMS__ && (window.__INITIAL_PARAMS__.mode || window.__INITIAL_PARAMS__.signToken)) {
        return window.__INITIAL_PARAMS__;
      }
      const sp = new URLSearchParams(window.location.search || '');
      return {
        mode: sp.get('mode') || '',
        signToken: sp.get('signToken') || '',
        regId: sp.get('regId') || '',
        u: sp.get('u') || '',
        email: sp.get('email') || '',
        auth: sp.get('auth') || ''
      };
    }

    window.addEventListener('DOMContentLoaded', async () => {
      initSignaturePad('drawCanvas', 'drawColor', 'drawWidth', (url) => setSignaturePreview(url));
      window.addEventListener('paste', handleSignModalClipboardPaste);
      initSignaturePad('dsDrawCanvas', 'dsDrawColor', 'dsDrawWidth', (url) => setDirectSigPreview(url));
      initSignaturePad('headDrawCanvas', 'headDrawColor', null, (url) => {
        STATE.pendingHeadSigBase64 = url;
        STATE.clearHeadSigFlag = false;
        renderHeadSigPreview(url);
      });

      document.getElementById('exportSignDate').value = new Date().toISOString().slice(0, 10);
      if (!IS_GAS_ENV && !getActiveGasApiEndpoint()) {
        document.getElementById('demoQuickAccess').classList.remove('hidden');
      }

      const initParams = getInitialUrlParams();

      // 1. Nếu sinh viên bấm Ô 2 trong Email: KÝ TRỰC TIẾP MÃ HÓA KHÔNG CẦN ĐĂNG NHẬP
      if (initParams.signToken) {
        await openDirectSignPortalByToken(initParams.signToken);
        return;
      }

      // 2. Nếu sinh viên bấm Ô 1 trong Email: ĐĂNG NHẬP ĐỂ KÝ (hỗ trợ cả CCCD lẫn Gmail OTP 6 số)
      if (initParams.u) {
        document.getElementById('loginUsername').value = initParams.u;
      }
      if (initParams.email) {
        document.getElementById('otpEmailInput').value = initParams.email;
      }
      if (initParams.u && !initParams.email && initParams.auth !== 'otp') {
        switchLoginAuthMode('PASSWORD');
      } else {
        switchLoginAuthMode('GMAIL_OTP');
      }
      if (initParams.regId) {
        STATE.pendingLoginRegId = initParams.regId;
        document.getElementById('loginEmailRedirectHint').classList.remove('hidden');
      }

      // 3. Khôi phục phiên đăng nhập nếu đã có
      if (STATE.token) {
        try {
          showLoading('Đang khôi phục phiên đăng nhập...');
          const res = await runGAS('apiGetSession', STATE.token);
          if (res && res.ok) {
            STATE.user = res.user;
            STATE.config = res.config || {};
            STATE.pendingBootstrap = res.bootstrap || null;
            enterApp();
          } else {
            safeRemoveStorage('ktx_ct01_token');
            STATE.token = '';
          }
        } catch (e) {
          safeRemoveStorage('ktx_ct01_token');
        } finally {
          hideLoading();
        }
      }
    });

    // =========================================================================
    // CỔNG KÝ ĐIỆN TỬ TRỰC TIẾP QUA LINK MÃ HÓA (KHÔNG CẦN ĐĂNG NHẬP)
    // =========================================================================
    async function openDirectSignPortalByToken(signToken) {
      try {
        showLoading('Đang xác thực liên kết ký điện tử mã hóa...');
        const res = await runGAS('apiGetDirectSignContext', signToken);
        STATE.directSignToken = signToken;
        STATE.directReg = res.registration;
        STATE.directSavedSig = res.savedSignature || null;
        STATE.config = res.config || {};

        document.getElementById('loginView').classList.add('hidden');
        document.getElementById('appView').classList.add('hidden');
        document.getElementById('directSignView').classList.remove('hidden');

        renderDirectSignView(res.canSign);
      } catch (err) {
        toast(err.message, 'error');
        document.getElementById('directSignView').classList.add('hidden');
        document.getElementById('loginView').classList.remove('hidden');
      } finally {
        hideLoading();
      }
    }

    function renderDirectSignView(canSign) {
      const r = STATE.directReg;
      const c = STATE.config;
      document.getElementById('directUnitName').textContent = c.TEN_DON_VI || 'Ban Quản lý Ký túc xá';
      document.getElementById('dsBatchName').textContent = r.BatchName;
      document.getElementById('dsMetaLine').textContent = `Mã hồ sơ: ${r.RegId} • Phòng: ${r.Room || '-'}`;

      const meta = STATUS_META[r.Status] || { label: r.Status, cls: 'bg-slate-100' };
      const badge = document.getElementById('dsStatusBadge');
      badge.className = `px-3 py-1 rounded-full text-xs font-semibold ${meta.cls}`;
      badge.textContent = meta.label;

      const noteBox = document.getElementById('dsStaffNoteAlert');
      if (r.StaffNote) {
        noteBox.innerHTML = `<b>Yêu cầu bổ sung từ Ban Quản lý:</b> ${esc(r.StaffNote)}`;
        noteBox.classList.remove('hidden');
      } else {
        noteBox.classList.add('hidden');
      }

      document.getElementById('dsFullName').textContent = r.FullName;
      document.getElementById('dsDobGender').textContent = `${r.Dob} • ${r.Gender}`;
      document.getElementById('dsCccd').textContent = r.Cccd;
      document.getElementById('dsRoomText').textContent = r.Room || '-';

      const allowEdit = String(c.ALLOW_STUDENT_EDIT_CONTACT || 'TRUE').toUpperCase() === 'TRUE';
      const phInput = document.getElementById('dsPhoneInput');
      const emInput = document.getElementById('dsEmailInput');
      phInput.value = r.Phone || '';
      emInput.value = r.Email || '';
      phInput.disabled = !allowEdit || !canSign;
      emInput.disabled = !allowEdit || !canSign;

      document.getElementById('dsPreviewStuFullName').textContent = r.FullName;
      clearDirectCanvas();
      document.getElementById('dsChkConfirm').checked = false;
      document.getElementById('dsChkSaveSigFuture').checked = true;

      // Kiểm tra chữ ký đã lưu trên hệ thống (SavedSignatures) hoặc trên trình duyệt máy này
      const cloudSavedUrl = (STATE.directSavedSig && STATE.directSavedSig.hasSaved && STATE.directSavedSig.dataUrl)
        ? STATE.directSavedSig.dataUrl
        : '';
      const localSavedUrl = getCachedStudentSigLocally(r.Cccd);
      const effectiveSavedUrl = cloudSavedUrl || localSavedUrl;
      const savedBanner = document.getElementById('dsSavedSigBanner');

      if (canSign && effectiveSavedUrl) {
        document.getElementById('dsSavedSigThumb').src = effectiveSavedUrl;
        const savedAtTxt = (STATE.directSavedSig && STATE.directSavedSig.updatedAt)
          ? `Lưu gần nhất lúc ${STATE.directSavedSig.updatedAt} — Đã nạp sẵn vào khung xem trước bên dưới (hoặc bấm Xóa ký lại để đổi chữ ký mới).`
          : 'Đã nạp sẵn chữ ký lưu trên thiết bị của bạn (hoặc bấm Xóa ký lại nếu muốn ký mới).';
        document.getElementById('dsSavedSigMeta').textContent = savedAtTxt;
        savedBanner.classList.remove('hidden');
      } else {
        savedBanner.classList.add('hidden');
      }

      if (r.SignatureDataUrl) {
        setDirectSigPreview(r.SignatureDataUrl);
      } else if (canSign && effectiveSavedUrl) {
        setDirectSigPreview(effectiveSavedUrl);
      }

      document.getElementById('dsSignInteractiveWrap').classList.toggle('hidden', !canSign);
      const lockBox = document.getElementById('dsLockedNotice');
      if (!canSign) {
        STATE.showDirectSubmittedSig = false;
        const hasSig = Boolean(r.SignatureDataUrl);
        lockBox.innerHTML = `
          <div class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="font-bold text-emerald-900 text-sm sm:text-base">
                ✓ Hồ sơ đã được ký điện tử và gửi thành công (${esc(meta.label)})
              </div>
              ${r.SubmittedAt ? `<span class="text-xs text-emerald-700 font-medium">Gửi lúc: ${esc(r.SubmittedAt)}</span>` : ''}
            </div>
            <p class="text-xs text-emerald-800 leading-relaxed">
              Khung ký tên và nút gửi hồ sơ đã được ẩn khóa để tránh ký lặp lại. Hệ thống đã gửi email xác nhận vào hộp thư <b>${esc(r.Email || 'của bạn')}</b> và sẽ tiếp tục báo mail khi hồ sơ được <b>Kiểm tra xong</b> hoặc <b>Đăng ký xong</b>.
            </p>
            <div class="flex flex-wrap items-center gap-2 pt-1">
              ${hasSig ? `
                <button type="button" onclick="toggleDirectSubmittedSig()" id="btnToggleSubmittedSig"
                  class="px-3.5 py-2 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-lg text-xs font-semibold transition">
                  Hiện chữ ký điện tử đã gửi
                </button>
              ` : ''}
              <button type="button" onclick="openDirectCT01Preview()"
                class="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold transition">
                Xem Tờ khai CT01 đã ký
              </button>
            </div>
            ${hasSig ? `
              <div id="dsSubmittedSigCollapse" class="hidden pt-2">
                <div class="inline-flex flex-col items-center bg-white border border-emerald-200 rounded-xl p-3 shadow-sm">
                  <span class="text-[11px] text-slate-500 mb-1">Chữ ký điện tử đã gửi của ${esc(r.FullName)}:</span>
                  <img src="${r.SignatureDataUrl}" class="h-16 max-w-[200px] object-contain checkerboard rounded border p-1" alt="Chữ ký đã gửi" />
                </div>
              </div>
            ` : ''}
          </div>
        `;
        lockBox.classList.remove('hidden');
      } else {
        lockBox.classList.add('hidden');
      }
    }

    function switchDirectSigTab(tab) {
      document.getElementById('dsTabDraw').className = tab === 'DRAW'
        ? 'flex-1 py-2 rounded-lg text-sm font-semibold bg-emerald-700 text-white'
        : 'flex-1 py-2 rounded-lg text-sm font-semibold bg-slate-100 text-slate-700';
      document.getElementById('dsTabUpload').className = tab === 'UPLOAD'
        ? 'flex-1 py-2 rounded-lg text-sm font-semibold bg-emerald-700 text-white'
        : 'flex-1 py-2 rounded-lg text-sm font-semibold bg-slate-100 text-slate-700';
      document.getElementById('dsPanelDraw').classList.toggle('hidden', tab !== 'DRAW');
      document.getElementById('dsPanelUpload').classList.toggle('hidden', tab !== 'UPLOAD');
    }

    function clearDirectCanvas() {
      const c = document.getElementById('dsDrawCanvas');
      c.getContext('2d').clearRect(0, 0, c.width, c.height);
      setDirectSigPreview('');
    }

    function handleDirectSigUpload(e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          STATE.directUploadedImg = img;
          reprocessDirectUploadedSig();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    }

    function reprocessDirectUploadedSig() {
      const threshold = parseInt(document.getElementById('dsBgThreshold').value, 10);
      document.getElementById('dsThresholdVal').textContent = threshold;
      if (!STATE.directUploadedImg) return;
      const inkMode = document.getElementById('dsInkMode').value;
      setDirectSigPreview(processSignatureImage(STATE.directUploadedImg, threshold, inkMode));
    }

    function setDirectSigPreview(dataUrl) {
      STATE.directSigDataUrl = dataUrl || '';
      const rawImg = document.getElementById('dsPreviewRawSig');
      const rawHint = document.getElementById('dsPreviewRawEmpty');
      const img = document.getElementById('dsPreviewStuSig');
      const hint = document.getElementById('dsPreviewStuEmpty');
      if (dataUrl) {
        rawImg.src = dataUrl; rawImg.classList.remove('hidden'); rawHint.classList.add('hidden');
        img.src = dataUrl; img.classList.remove('hidden'); hint.classList.add('hidden');
      } else {
        rawImg.classList.add('hidden'); rawHint.classList.remove('hidden');
        img.classList.add('hidden'); hint.classList.remove('hidden');
      }
    }

    async function submitDirectSignForm() {
      flushSignaturePadNow('dsDrawCanvas');
      if (!STATE.directReg) return;
      if (!STATE.directSigDataUrl) {
        toast('Vui lòng ký tên trực tiếp vào khung trên màn hình trước khi gửi.', 'warn');
        return;
      }
      if (!document.getElementById('dsChkConfirm').checked) {
        toast('Vui lòng tích chọn xác nhận thông tin kê khai là chính xác.', 'warn');
        return;
      }
      try {
        showLoading('Đang mã hóa lưu chữ ký điện tử & gửi tờ khai CT01...');
        const phone = document.getElementById('dsPhoneInput').value.trim();
        const email = document.getElementById('dsEmailInput').value.trim();
        const saveForFuture = document.getElementById('dsChkSaveSigFuture').checked;
        const res = await runGAS('apiSubmitDirectSignature', {
          signToken: STATE.directSignToken,
          signatureBase64: STATE.directSigDataUrl,
          phone,
          email,
          saveForFuture
        });
        if (saveForFuture) {
          cacheStudentSigLocally(STATE.directReg.Cccd, STATE.directSigDataUrl);
          STATE.directSavedSig = { hasSaved: true, dataUrl: STATE.directSigDataUrl, updatedAt: 'Vừa lưu' };
        }
        toast(res.message);
        STATE.directReg.Status = 'DA_GUI';
        STATE.directReg.SignatureDataUrl = STATE.directSigDataUrl;
        STATE.directReg.Phone = phone;
        STATE.directReg.Email = email;
        STATE.directReg.SubmittedAt = res.submittedAt || new Date().toLocaleString('vi-VN');
        // Ẩn ngay khung ký & nút "Ký điện tử & Gửi hồ sơ ngay" sau khi gửi thành công để tránh ký lại!
        renderDirectSignView(false);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    function applySavedSigToDirectSign() {
      if (!STATE.directReg) return;
      const url = (STATE.directSavedSig && STATE.directSavedSig.dataUrl) || getCachedStudentSigLocally(STATE.directReg.Cccd);
      if (!url) {
        toast('Chưa tìm thấy chữ ký lưu sẵn.', 'warn');
        return;
      }
      setDirectSigPreview(url);
      toast('Đã nạp lại chữ ký lưu sẵn vào tờ khai Mẫu CT01!');
    }

    function toggleDirectSubmittedSig() {
      const box = document.getElementById('dsSubmittedSigCollapse');
      const btn = document.getElementById('btnToggleSubmittedSig');
      if (!box || !btn) return;
      STATE.showDirectSubmittedSig = !STATE.showDirectSubmittedSig;
      box.classList.toggle('hidden', !STATE.showDirectSubmittedSig);
      btn.textContent = STATE.showDirectSubmittedSig
        ? 'Ẩn chữ ký điện tử đã gửi'
        : 'Hiện chữ ký điện tử đã gửi';
    }

    function openDirectCT01Preview() {
      if (!STATE.directReg) return;
      const tempReg = Object.assign({}, STATE.directReg, {
        Phone: document.getElementById('dsPhoneInput').value.trim() || STATE.directReg.Phone,
        Email: document.getElementById('dsEmailInput').value.trim() || STATE.directReg.Email,
        SignatureDataUrl: STATE.directSigDataUrl || STATE.directReg.SignatureDataUrl
      });
      renderCT01ModalWithData(tempReg, tempReg.SignatureDataUrl, true);
    }

    function exitDirectSignToLogin() {
      document.getElementById('directSignView').classList.add('hidden');
      document.getElementById('loginView').classList.remove('hidden');
    }

    // =========================================================================
    // ĐĂNG NHẬP & ĐIỀU HƯỚNG CHÍNH
    // =========================================================================
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('loginError');
      errBox.classList.add('hidden');
      const u = document.getElementById('loginUsername').value.trim();
      const p = document.getElementById('loginPassword').value;
      try {
        showLoading('Đang xác thực...');
        const res = await runGAS('apiLogin', u, p);
        if (!res.ok) {
          errBox.textContent = res.message;
          errBox.classList.remove('hidden');
          return;
        }
        STATE.token = res.token;
        STATE.user = res.user;
        STATE.config = res.config || {};
        STATE.pendingBootstrap = res.bootstrap || null;
        safeSetStorage('ktx_ct01_token', res.token);
        enterApp();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      } finally {
        hideLoading();
      }
    });

    // =========================================================================
    // SINH VIÊN ĐĂNG NHẬP BẰNG GMAIL & XÁC THỰC MÃ OTP 6 CHỮ SỐ
    // =========================================================================
    function switchLoginAuthMode(mode) {
      const isOtp = mode === 'GMAIL_OTP';
      STATE.loginAuthMode = isOtp ? 'GMAIL_OTP' : 'PASSWORD';

      document.getElementById('loginForm').classList.toggle('hidden', isOtp);
      document.getElementById('loginOtpPanel').classList.toggle('hidden', !isOtp);

      document.getElementById('tabLoginPasswordBtn').className = !isOtp
        ? 'py-2 px-2.5 rounded-lg font-semibold bg-white text-blue-900 shadow-sm transition'
        : 'py-2 px-2.5 rounded-lg font-semibold text-slate-600 hover:text-slate-900 transition';
      document.getElementById('tabLoginOtpBtn').className = isOtp
        ? 'py-2 px-2.5 rounded-lg font-semibold bg-white text-emerald-800 shadow-sm transition'
        : 'py-2 px-2.5 rounded-lg font-semibold text-slate-600 hover:text-slate-900 transition';

      if (isOtp) {
        const stepVerifyOpen = !document.getElementById('otpStepVerifyWrap').classList.contains('hidden');
        setTimeout(() => {
          const focusTarget = stepVerifyOpen ? document.getElementById('otpDigit0') : document.getElementById('otpEmailInput');
          if (focusTarget) focusTarget.focus();
        }, 40);
      }
    }

    function stopOtpResendTimer() {
      if (STATE.otpResendTimerId) {
        clearInterval(STATE.otpResendTimerId);
        STATE.otpResendTimerId = null;
      }
    }

    function startOtpResendCountdown(seconds = 30) {
      stopOtpResendTimer();
      STATE.otpCooldownLeft = seconds;
      const btn = document.getElementById('btnResendOtp');
      const renderBtn = () => {
        if (!btn) return;
        if (STATE.otpCooldownLeft > 0) {
          btn.disabled = true;
          btn.textContent = `Gửi lại mã OTP (${STATE.otpCooldownLeft}s)`;
        } else {
          btn.disabled = false;
          btn.textContent = 'Gửi lại mã OTP';
        }
      };
      renderBtn();
      STATE.otpResendTimerId = setInterval(() => {
        STATE.otpCooldownLeft = Math.max(0, STATE.otpCooldownLeft - 1);
        renderBtn();
        if (STATE.otpCooldownLeft <= 0) {
          stopOtpResendTimer();
        }
      }, 1000);
    }

    function clearOtpDigitBoxes() {
      for (let i = 0; i < 6; i++) {
        const box = document.getElementById('otpDigit' + i);
        if (box) {
          box.value = '';
          box.classList.remove('filled');
        }
      }
    }

    function collectOtpCodeFromBoxes() {
      let code = '';
      for (let i = 0; i < 6; i++) {
        const box = document.getElementById('otpDigit' + i);
        code += box ? String(box.value || '').replace(/\D/g, '') : '';
      }
      return code;
    }

    function handleOtpDigitInput(idx, ev) {
      const box = ev.target;
      const clean = String(box.value || '').replace(/\D/g, '');
      if (clean.length > 1) {
        // Trường hợp trình duyệt tự động điền cả cụm 6 chữ số vào ô đầu tiên
        fillOtpBoxesFromString(clean);
        return;
      }
      box.value = clean;
      box.classList.toggle('filled', clean.length === 1);
      document.getElementById('otpVerifyError').classList.add('hidden');

      if (clean && idx < 5) {
        const nextBox = document.getElementById('otpDigit' + (idx + 1));
        if (nextBox) nextBox.focus();
      }
    }

    function handleOtpDigitKeydown(idx, ev) {
      const box = ev.target;
      if (ev.key === 'Backspace' && !box.value && idx > 0) {
        const prevBox = document.getElementById('otpDigit' + (idx - 1));
        if (prevBox) {
          prevBox.value = '';
          prevBox.classList.remove('filled');
          prevBox.focus();
        }
      } else if (ev.key === 'ArrowLeft' && idx > 0) {
        document.getElementById('otpDigit' + (idx - 1)).focus();
      } else if (ev.key === 'ArrowRight' && idx < 5) {
        document.getElementById('otpDigit' + (idx + 1)).focus();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        verifyStudentOtpAndLogin();
      }
    }

    function fillOtpBoxesFromString(rawStr) {
      const digits = String(rawStr || '').replace(/\D/g, '').slice(0, 6);
      if (!digits) return;
      for (let i = 0; i < 6; i++) {
        const ch = digits[i] || '';
        const box = document.getElementById('otpDigit' + i);
        if (box) {
          box.value = ch;
          box.classList.toggle('filled', Boolean(ch));
        }
      }
      const focusIdx = Math.min(5, digits.length);
      const target = document.getElementById('otpDigit' + focusIdx);
      if (target) target.focus();
    }

    function handleOtpPaste(ev) {
      const pasted = (ev.clipboardData || window.clipboardData) ? (ev.clipboardData || window.clipboardData).getData('text') : '';
      const digits = String(pasted || '').replace(/\D/g, '');
      if (digits.length > 0) {
        ev.preventDefault();
        fillOtpBoxesFromString(digits);
      }
    }

    function resetOtpLoginStep() {
      stopOtpResendTimer();
      clearOtpDigitBoxes();
      document.getElementById('otpVerifyError').classList.add('hidden');
      document.getElementById('otpRequestError').classList.add('hidden');
      document.getElementById('otpStepVerifyWrap').classList.add('hidden');
      document.getElementById('otpStepEmailWrap').classList.remove('hidden');
      setTimeout(() => document.getElementById('otpEmailInput').focus(), 40);
    }

    async function requestStudentOtpCode(isResend = false) {
      const errEl = isResend ? document.getElementById('otpVerifyError') : document.getElementById('otpRequestError');
      errEl.classList.add('hidden');

      const email = document.getElementById('otpEmailInput').value.trim();
      const optCccd = document.getElementById('otpOptionalCccdInput').value.trim();
      if (!email) {
        errEl.textContent = 'Vui lòng nhập địa chỉ Gmail của sinh viên.';
        errEl.classList.remove('hidden');
        return;
      }

      try {
        showLoading('Đang kiểm tra Gmail sinh viên & gửi mã OTP 6 chữ số...');
        const res = await runGAS('apiRequestStudentEmailOtp', email, optCccd);
        if (res && res.requireCccdDisambiguation) {
          document.getElementById('otpDisambiguateCccdWrap').classList.remove('hidden');
          errEl.textContent = res.message;
          errEl.classList.remove('hidden');
          return;
        }
        STATE.otpEmailPending = email;
        document.getElementById('otpStepEmailWrap').classList.add('hidden');
        document.getElementById('otpStepVerifyWrap').classList.remove('hidden');
        document.getElementById('otpSentGreeting').textContent = `Xin chào ${res.studentName || 'bạn'} — Mã OTP 6 số đã được gửi!`;
        document.getElementById('otpSentSubtext').textContent = `Kiểm tra hộp thư ${res.maskedEmail || email} (kể cả mục Quảng cáo/Spam). Hiệu lực 05 phút.`;

        clearOtpDigitBoxes();
        startOtpResendCountdown(res.cooldownSeconds || 30);
        toast(res.message);
        setTimeout(() => document.getElementById('otpDigit0').focus(), 50);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        hideLoading();
      }
    }

    async function verifyStudentOtpAndLogin() {
      const errEl = document.getElementById('otpVerifyError');
      errEl.classList.add('hidden');
      const email = STATE.otpEmailPending || document.getElementById('otpEmailInput').value.trim();
      const otpCode = collectOtpCodeFromBoxes();
      const optCccd = document.getElementById('otpOptionalCccdInput').value.trim();

      if (otpCode.length !== 6) {
        errEl.textContent = 'Vui lòng nhập đủ 6 chữ số OTP vừa gửi vào Gmail của bạn.';
        errEl.classList.remove('hidden');
        return;
      }

      try {
        showLoading('Đang xác thực mã OTP 6 số...');
        const res = await runGAS('apiVerifyStudentEmailOtp', email, otpCode, optCccd);
        stopOtpResendTimer();
        clearOtpDigitBoxes();
        STATE.token = res.token;
        STATE.user = res.user;
        STATE.config = res.config || {};
        STATE.pendingBootstrap = res.bootstrap || null;
        safeSetStorage('ktx_ct01_token', res.token);
        toast(res.message || 'Đăng nhập bằng Gmail OTP thành công!');
        enterApp();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        hideLoading();
      }
    }

    const AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000; // Tự động 5 phút đồng bộ 1 lần

    function updateLastSyncLabel(timeStr) {
      const el = document.getElementById('lastSyncTimeText');
      if (!el) return;
      const t = timeStr || new Date().toLocaleTimeString('vi-VN', { hour12: false });
      el.textContent = 'Cập nhật lúc: ' + t;
    }

    let __appDialogResolver = null;
    let __appDialogIsPrompt = false;

    function appConfirm(message, title = 'Xác nhận thao tác') {
      return new Promise((resolve) => {
        __appDialogResolver = resolve;
        __appDialogIsPrompt = false;
        document.getElementById('appDialogTitle').textContent = title;
        document.getElementById('appDialogMessage').textContent = message;
        document.getElementById('appDialogInputWrap').classList.add('hidden');
        const modal = document.getElementById('appDialogModal');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
      });
    }

    function appPrompt(message, title = 'Nhập thông tin') {
      return new Promise((resolve) => {
        __appDialogResolver = resolve;
        __appDialogIsPrompt = true;
        document.getElementById('appDialogTitle').textContent = title;
        document.getElementById('appDialogMessage').textContent = message;
        const wrap = document.getElementById('appDialogInputWrap');
        const inp = document.getElementById('appDialogInput');
        wrap.classList.remove('hidden');
        inp.value = '';
        const modal = document.getElementById('appDialogModal');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        setTimeout(() => inp.focus(), 40);
      });
    }

    function resolveAppDialog(accepted) {
      const modal = document.getElementById('appDialogModal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
      const fn = __appDialogResolver;
      __appDialogResolver = null;
      if (!fn) return;
      if (__appDialogIsPrompt) {
        fn(accepted ? document.getElementById('appDialogInput').value : '');
      } else {
        fn(Boolean(accepted));
      }
    }

    function isAnyModalOpen() {
      const modalIds = ['signModal', 'emailPreviewModal', 'returnModal', 'previewModal', 'exportModal', 'congVanListModal', 'studentModal', 'userModal', 'pwdModal', 'appDialogModal'];
      return modalIds.some(id => {
        const el = document.getElementById(id);
        return el && !el.classList.contains('hidden');
      });
    }

    function startAutoSyncTimer() {
      stopAutoSyncTimer();
      updateLastSyncLabel();
      STATE.autoSyncTimerId = setInterval(() => {
        if (STATE.token && STATE.user && !document.hidden) {
          syncAllDataNow(true);
        }
      }, AUTO_SYNC_INTERVAL_MS);
    }

    function stopAutoSyncTimer() {
      if (STATE.autoSyncTimerId) {
        clearInterval(STATE.autoSyncTimerId);
        STATE.autoSyncTimerId = null;
      }
    }

    async function syncAllDataNow(silent = false) {
      if (!STATE.token || !STATE.user || STATE.isSyncing) return;
      // Nếu tự động đồng bộ ngầm mà người dùng đang mở hộp thoại nhập liệu thì hoãn sang chu kỳ kế tiếp để tránh gián đoạn
      if (silent && isAnyModalOpen()) return;

      STATE.isSyncing = true;
      const spinEl = document.getElementById('syncIconSpin');
      if (spinEl) spinEl.classList.add('animate-spin');
      if (!silent) showLoading('Đang đồng bộ dữ liệu mới nhất...');

      try {
        const res = await runGAS('apiSyncDashboardData', STATE.token, { batchId: 'ALL', status: 'ALL' });

        if (res && res.ok) {
          STATE.config = res.config || STATE.config;
          if (STATE.user.role === 'STUDENT') {
            await loadStudentPortal();
          } else {
            STATE.batches = res.batches || STATE.batches;
            STATE.registrations = res.registrations || STATE.registrations;
            STATE.students = res.students || STATE.students;

            const sel = document.getElementById('filterRegBatch');
            if (sel) {
              const cur = sel.value;
              sel.innerHTML = `<option value="ALL">Tất cả đợt hồ sơ</option>` +
                STATE.batches.map(b => `<option value="${b.BatchId}">${esc(b.BatchName)} (${b.Stats.total} SV)</option>`).join('');
              if (cur) sel.value = cur;
            }
            renderBatchesList();
            renderReviewStats();
            renderRegistrationsTable();

            const badge = document.getElementById('stuTotalBadge');
            if (badge) badge.textContent = STATE.students.length + ' sinh viên';
            updateCccdSyncStatusBadge(res.cccdSync, STATE.students);
            renderStudentsTable();
            renderSingleStudentSelect();
            renderMultiStudentPicker();

            if (res.quota && res.quota.remaining >= 0) {
              document.getElementById('mailQuotaBadge').textContent = `Hạn mức Email hôm nay: còn ${res.quota.remaining} lượt`;
            }
          }
          const shortTime = new Date().toLocaleTimeString('vi-VN', { hour12: false });
          updateLastSyncLabel(shortTime);
          if (!silent) {
            const cccdNote = (res.cccdSync && res.cccdSync.updatedColE > 0)
              ? ` • Chuẩn hóa ${res.cccdSync.updatedColE} CCCD Cột K → E đủ 12 số`
              : '';
            const accNote = res.newAccountsSynced ? ` • +${res.newAccountsSynced} TK SV mới` : '';
            toast(`Đã đồng bộ dữ liệu thành công lúc ${shortTime}${cccdNote}${accNote}!`);
            // Đặt lại chu kỳ 5 phút tính từ lần bấm đồng bộ thủ công
            startAutoSyncTimer();
          }
        }
      } catch (err) {
        if (!silent) toast('Lỗi đồng bộ: ' + err.message, 'error');
      } finally {
        STATE.isSyncing = false;
        if (spinEl) spinEl.classList.remove('animate-spin');
        if (!silent) hideLoading();
      }
    }

    async function handleLogout() {
      stopAutoSyncTimer();
      try { await runGAS('apiLogout', STATE.token); } catch (e) {}
      safeRemoveStorage('ktx_ct01_token');
      STATE.token = '';
      STATE.user = null;
      stopOtpResendTimer();
      document.getElementById('otpStepVerifyWrap').classList.add('hidden');
      document.getElementById('otpStepEmailWrap').classList.remove('hidden');
      document.getElementById('appView').classList.add('hidden');
      document.getElementById('loginView').classList.remove('hidden');
      document.getElementById('loginPassword').value = '';
    }

    function enterApp() {
      document.getElementById('directSignView').classList.add('hidden');
      document.getElementById('loginView').classList.add('hidden');
      document.getElementById('appView').classList.remove('hidden');
      document.getElementById('headerUnitName').textContent = STATE.config.TEN_DON_VI || 'Ký túc xá Phân hiệu Long An';
      document.getElementById('headerUserName').textContent = STATE.user.fullName;
      const roleLabel = STATE.user.role === 'ADMIN'
        ? 'Quản trị viên (Toàn quyền)'
        : (STATE.user.role === 'STAFF' ? 'Chuyên viên Quản lý Hồ sơ' : 'Sinh viên');
      document.getElementById('headerUserRole').textContent = roleLabel;

      const nav = document.getElementById('mainNav');
      let tabs = [];
      if (STATE.user.role === 'STUDENT') {
        tabs = [{ id: 'student-portal', label: 'Thông tin & Ký hồ sơ CT01' }];
      } else if (STATE.user.role === 'STAFF') {
        tabs = [
          { id: 'review', label: 'Kiểm tra, Gửi mail & Duyệt hồ sơ' },
          { id: 'batches', label: 'Đợt hồ sơ & Tải phiếu' },
          { id: 'students', label: 'Data sinh viên' }
        ];
      } else {
        tabs = [
          { id: 'review', label: 'Kiểm tra, Ký thay, Gửi mail & Duyệt hồ sơ' },
          { id: 'batches', label: 'Tạo đợt & Xuất Word/PDF NĐ30' },
          { id: 'students', label: 'Data sinh viên' },
          { id: 'users', label: 'Tài khoản & Phân quyền' },
          { id: 'config', label: 'Cấu hình NĐ30, Chữ ký BQL & Email' }
        ];
      }

      nav.innerHTML = tabs.map((t, i) => `
        <button onclick="switchTab('${t.id}')" id="nav-${t.id}"
          class="nav-btn px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-blue-100 hover:bg-white/10 transition ${i === 0 ? 'active' : ''}">
          ${t.label}
        </button>
      `).join('');

      const isAdmin = STATE.user.role === 'ADMIN';
      document.getElementById('createBatchCard').classList.toggle('hidden', !isAdmin);
      document.getElementById('stuAdminActions').classList.toggle('hidden', !isAdmin);
      document.getElementById('btnToolbarAdminSignNext').classList.toggle('hidden', !isAdmin);
      document.getElementById('btnToolbarApplySavedSig').classList.toggle('hidden', !isAdmin);
      document.getElementById('chkAutoInviteOnCreate').checked = String(STATE.config.AUTO_EMAIL_ON_CREATE || 'TRUE').toUpperCase() === 'TRUE';

      switchTab(tabs[0].id);
      startAutoSyncTimer();
    }

    function applyBatchesToUI(batchesList) {
      STATE.batches = batchesList || [];
      const sel = document.getElementById('filterRegBatch');
      if (sel) {
        const cur = sel.value;
        sel.innerHTML = `<option value="ALL">Tất cả đợt hồ sơ</option>` +
          STATE.batches.map(b => `<option value="${b.BatchId}">${esc(b.BatchName)} (${b.Stats.total} SV)</option>`).join('');
        if (cur && (cur === 'ALL' || STATE.batches.some(b => b.BatchId === cur))) sel.value = cur;
      }
      renderBatchesList();
    }

    function switchTab(tabId) {
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      const panel = document.getElementById('tab-' + tabId);
      const btn = document.getElementById('nav-' + tabId);
      if (panel) panel.classList.remove('hidden');
      if (btn) btn.classList.add('active');

      const boot = STATE.pendingBootstrap;
      if (boot) {
        STATE.pendingBootstrap = null;
        if (tabId === 'student-portal' && boot.student) {
          applyStudentPortalPayload(boot);
          return;
        }
        if (tabId === 'review' && Array.isArray(boot.batches) && Array.isArray(boot.registrations)) {
          applyBatchesToUI(boot.batches);
          STATE.registrations = boot.registrations;
          refreshRoomFilterDropdown();
          renderReviewStats();
          renderRegistrationsTable();
          loadMailQuota();
          return;
        }
      }

      if (tabId === 'student-portal') loadStudentPortal(STATE.registrations.length > 0);
      if (tabId === 'review') {
        const silent = STATE.registrations.length > 0;
        Promise.all([loadBatches(), loadRegistrations(silent)]);
        loadMailQuota();
      }
      if (tabId === 'batches') { Promise.all([loadStudents(), loadBatches()]); }
      if (tabId === 'students') loadStudents();
      if (tabId === 'users') loadUsers();
      if (tabId === 'config') { loadConfig(); loadLogs(); }
    }

    // =========================================================================
    // CỔNG SINH VIÊN (4 BƯỚC RÕ RÀNG: KHỞI TẠO -> ĐÃ KÝ -> KIỂM TRA XONG -> ĐĂNG KÝ XONG)
    // =========================================================================
    async function loadStudentPortal(silent = false) {
      try {
        if (!silent) showLoading('Đang tải hồ sơ của bạn...');
        const res = await runGAS('apiGetStudentPortal', STATE.token);
        applyStudentPortalPayload(res);
      } catch (err) {
        if (!silent) toast(err.message, 'error');
      } finally {
        if (!silent) hideLoading();
      }
    }

    function applyStudentPortalPayload(res) {
      if (!res || !res.student) return;
      const s = res.student;
        STATE.config = res.config || STATE.config;
        STATE.studentProfile = s;
        STATE.studentSavedSig = res.savedSignature || { hasSaved: false, dataUrl: '', updatedAt: '' };
        if (!STATE.studentSavedSig.hasSaved) {
          const localUrl = getCachedStudentSigLocally(s.Cccd);
          if (localUrl) {
            STATE.studentSavedSig = { hasSaved: true, dataUrl: localUrl, updatedAt: 'Lưu trên trình duyệt này' };
          }
        }
        renderStudentSavedSigCard();

        document.getElementById('stuProfileCard').innerHTML = `
          <div class="flex justify-between py-1.5 border-b border-slate-100"><span class="text-slate-500">Họ và tên:</span><span class="font-bold text-slate-900">${esc(s.FullName)}</span></div>
          <div class="flex justify-between py-1.5 border-b border-slate-100"><span class="text-slate-500">Ngày sinh:</span><span class="font-medium">${esc(s.Dob)}</span></div>
          <div class="flex justify-between py-1.5 border-b border-slate-100"><span class="text-slate-500">Giới tính:</span><span class="font-medium">${esc(s.Gender)}</span></div>
          <div class="flex justify-between py-1.5 border-b border-slate-100"><span class="text-slate-500">Số ĐDCN (CCCD):</span><span class="font-mono font-semibold text-blue-800">${esc(s.Cccd)}</span></div>
          <div class="flex justify-between py-1.5 border-b border-slate-100"><span class="text-slate-500">Số điện thoại:</span><span class="font-medium">${esc(s.Phone)}</span></div>
          <div class="flex justify-between py-1.5 border-b border-slate-100"><span class="text-slate-500">Email:</span><span class="font-medium">${esc(s.Email || 'Chưa cập nhật')}</span></div>
          <div class="flex justify-between py-1.5"><span class="text-slate-500">Phòng KTX:</span><span class="font-medium">${esc(s.Room || '-')}</span></div>
        `;

        const canEdit = String(STATE.config.ALLOW_STUDENT_EDIT_CONTACT).toUpperCase() === 'TRUE';
        document.getElementById('stuContactEditWrap').classList.toggle('hidden', !canEdit);
        if (canEdit) {
          document.getElementById('stuEditPhone').value = s.Phone || '';
          document.getElementById('stuEditEmail').value = s.Email || '';
        }

        const listEl = document.getElementById('stuRegList');
        if (!res.registrations || res.registrations.length === 0) {
          listEl.innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">Hiện tại bạn chưa có đợt hồ sơ đăng ký tạm trú nào.</div>`;
          return;
        }

        STATE.registrations = res.registrations;
        listEl.innerHTML = res.registrations.map(r => {
          const meta = STATUS_META[r.Status] || { label: r.Status, cls: 'bg-slate-100' };
          const step1 = true;
          const step2 = ['DA_GUI', 'DU_HO_SO', 'DA_DANG_KY'].includes(r.Status);
          const step3 = ['DU_HO_SO', 'DA_DANG_KY'].includes(r.Status);
          const step4 = r.Status === 'DA_DANG_KY';

          const canSign = ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(r.Status);
          const canRecall = r.Status === 'DA_GUI';

          return `
            <div class="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div class="font-bold text-slate-900">${esc(r.BatchName)}</div>
                  <div class="text-xs text-slate-500 mt-0.5">Mã hồ sơ: ${esc(r.RegId)} • Tạo lúc: ${esc(r.BatchCreatedAt)}</div>
                </div>
                <span class="px-3 py-1 rounded-full text-xs font-semibold ${meta.cls}">${meta.label}</span>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-[11px]">
                ${renderStepBox(1, '1. Khởi tạo & Mời ký', step1)}
                ${renderStepBox(2, '2. SV ký điện tử', step2)}
                ${renderStepBox(3, '3. Kiểm tra xong', step3)}
                ${renderStepBox(4, '4. Đăng ký xong', step4)}
              </div>

              ${r.Status === 'YEU_CAU_BO_SUNG' ? `
                <div class="text-xs bg-red-50 border border-red-200 text-red-800 rounded-lg p-3">
                  <div class="font-bold mb-0.5">Ban Quản lý trả hồ sơ & yêu cầu ký/bổ sung lại:</div>
                  <div>${esc(r.StaffNote || 'Vui lòng kiểm tra lại thông tin và ký gửi lại.')}</div>
                </div>
              ` : ''}

              ${r.Status === 'DU_HO_SO' ? `
                <div class="text-xs bg-sky-50 border border-sky-200 text-sky-900 rounded-lg p-2.5">
                  Hồ sơ đã được Ban Quản lý <b>kiểm tra xong (Đủ hồ sơ)</b> và đang thực hiện đăng ký tạm trú với cơ quan Công an.
                </div>
              ` : ''}

              ${r.Status === 'DA_DANG_KY' ? `
                <div class="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg p-2.5">
                  Thủ tục đăng ký tạm trú theo Mẫu CT01 của bạn đã <b>đăng ký xong</b>${r.RegisteredAt ? ` lúc ${esc(r.RegisteredAt)}` : ''}.
                </div>
              ` : ''}

              ${r.SignatureDataUrl ? `
                <div class="bg-slate-50 rounded-lg p-2.5 border border-slate-200 space-y-2">
                  <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <div><b>Chữ ký điện tử đã gửi</b> • Lúc: ${esc(r.SubmittedAt || r.SignedAt || '-')}</div>
                    <button type="button" onclick="togglePortalSig('${r.RegId}')" id="btnPortalSig_${r.RegId}"
                      class="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 rounded text-xs font-semibold text-blue-700">
                      Hiện chữ ký đã gửi
                    </button>
                  </div>
                  <div id="boxPortalSig_${r.RegId}" class="hidden pt-1">
                    <img src="${r.SignatureDataUrl}" class="h-14 w-36 object-contain checkerboard rounded border bg-white p-1" />
                  </div>
                </div>
              ` : ''}

              <div class="flex flex-wrap items-center gap-2 pt-1">
                ${canSign ? `
                  <button onclick="openSignModal('${r.RegId}')" class="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-lg text-sm font-semibold">
                    ${r.Status === 'YEU_CAU_BO_SUNG' ? 'Ký lại & Gửi lại hồ sơ' : 'Kiểm tra & Ký điện tử trên màn hình'}
                  </button>
                ` : ''}
                ${canRecall ? `
                  <button onclick="recallMySubmission('${r.RegId}')" class="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-semibold">
                    Thu hồi để ký lại
                  </button>
                ` : ''}
                <button onclick="openCT01Preview('${r.RegId}')" class="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-sm font-medium">
                  Xem Tờ khai CT01 chuẩn NĐ30
                </button>

              </div>
            </div>
          `;
        }).join('');

      // Nếu sinh viên bấm từ Ô "Đăng nhập để ký" trong Email, tự mở luôn hộp thoại ký
      if (STATE.pendingLoginRegId) {
        const target = STATE.registrations.find(x => x.RegId === STATE.pendingLoginRegId);
        STATE.pendingLoginRegId = '';
        if (target && ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(target.Status)) {
          openSignModal(target.RegId);
        }
      }
    }

    function renderStudentSavedSigCard() {
      const badge = document.getElementById('stuSavedSigBadge');
      const box = document.getElementById('stuSavedSigBox');
      const clearBtn = document.getElementById('btnClearStudentSavedSig');
      if (!badge || !box) return;

      const sv = STATE.studentSavedSig || { hasSaved: false, dataUrl: '', updatedAt: '' };
      if (sv.hasSaved && sv.dataUrl) {
        badge.className = 'text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold';
        badge.textContent = '✓ Đã lưu';
        clearBtn.classList.remove('hidden');
        box.innerHTML = `
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-500">Cập nhật: <b>${esc(sv.updatedAt || 'Gần đây')}</b></span>
            <button type="button" onclick="toggleMySavedSigPreview()" class="text-[11px] font-semibold text-blue-700 hover:underline">
              ${STATE.showStudentSavedSigPreview ? 'Ẩn chữ ký' : 'Xem chữ ký lưu'}
            </button>
          </div>
          ${STATE.showStudentSavedSigPreview ? `
            <div class="h-16 rounded-lg border border-emerald-200 bg-white checkerboard flex items-center justify-center p-1.5">
              <img src="${sv.dataUrl}" class="max-h-12 max-w-full object-contain" alt="Chữ ký mẫu đã lưu" />
            </div>
          ` : `<div class="text-[11px] text-emerald-800">Chữ ký sẽ tự động nạp sẵn cho các đợt đăng ký tạm trú về sau.</div>`}
        `;
      } else {
        badge.className = 'text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold';
        badge.textContent = 'Chưa lưu';
        clearBtn.classList.add('hidden');
        box.innerHTML = `<div class="text-[11px] text-slate-500">Bạn chưa lưu chữ ký mẫu. Khi ký hồ sơ (hoặc bấm nút bên dưới), hệ thống sẽ lưu lại chữ ký để dùng cho các học kỳ sau.</div>`;
      }
    }

    function toggleMySavedSigPreview() {
      STATE.showStudentSavedSigPreview = !STATE.showStudentSavedSigPreview;
      renderStudentSavedSigCard();
    }

    function openStudentSavedSigVaultModal() {
      const s = STATE.studentProfile;
      if (!s) return;
      STATE.activeSignReg = null;
      STATE.activeVaultStudent = s;
      STATE.uploadedImageObj = null;
      document.getElementById('sigFileInput').value = '';
      clearDrawCanvas();
      switchSigTab('DRAW');
      configureSignModalUI('STUDENT_VAULT', {
        RegId: 'CHU_KY_MAU',
        FullName: s.FullName,
        Dob: s.Dob,
        Gender: s.Gender,
        Cccd: s.Cccd,
        Phone: s.Phone,
        Email: s.Email,
        Status: 'CHO_KY'
      });
      document.getElementById('sigPreviewFullName').textContent = s.FullName;
      if (STATE.studentSavedSig && STATE.studentSavedSig.dataUrl) {
        setSignaturePreview(STATE.studentSavedSig.dataUrl);
      }
      openModal('signModal');
    }

    async function clearMySavedSignature() {
      if (!(await appConfirm('Xóa chữ ký mẫu đang lưu? Bạn vẫn có thể ký và lưu lại chữ ký mới bất cứ lúc nào.'))) return;
      try {
        showLoading('Đang xóa chữ ký lưu trữ...');
        const res = await runGAS('apiStudentManageSavedSignature', STATE.token, { action: 'CLEAR' });
        if (STATE.studentProfile) clearCachedStudentSigLocally(STATE.studentProfile.Cccd);
        STATE.studentSavedSig = { hasSaved: false, dataUrl: '', updatedAt: '' };
        renderStudentSavedSigCard();
        toast(res.message);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    function togglePortalSig(regId) {
      const box = document.getElementById('boxPortalSig_' + regId);
      const btn = document.getElementById('btnPortalSig_' + regId);
      if (!box || !btn) return;
      const isHidden = box.classList.toggle('hidden');
      btn.textContent = isHidden ? 'Hiện chữ ký đã gửi' : 'Ẩn chữ ký đã gửi';
    }

    function renderStepBox(num, title, done) {
      return `
        <div class="p-2 rounded-lg border ${done ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold' : 'bg-slate-50 border-slate-200 text-slate-400'}">
          <div class="text-xs font-bold mb-0.5">${done ? '✓' : num}</div>
          <div>${title}</div>
        </div>
      `;
    }

    async function saveStudentContact() {
      try {
        showLoading('Đang lưu liên hệ...');
        const phone = document.getElementById('stuEditPhone').value.trim();
        const email = document.getElementById('stuEditEmail').value.trim();
        const res = await runGAS('apiStudentUpdateContact', STATE.token, phone, email);
        toast(res.message);
        loadStudentPortal();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function recallMySubmission(regId) {
      if (!(await appConfirm('Bạn muốn thu hồi hồ sơ đang chờ kiểm tra để ký lại?'))) return;
      try {
        showLoading('Đang thu hồi hồ sơ...');
        const res = await runGAS('apiStudentRecallSubmission', STATE.token, regId);
        toast(res.message);
        loadStudentPortal();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    // =========================================================================
    // ENGINE TÁCH NỀN & CHUẨN HÓA KÍCH THƯỚC CHỮ KÝ VỪA KHÍT KHUNG
    // =========================================================================
    function processSignatureImage(img, threshold, inkMode) {
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;
      const feather = 28;

      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
        if (a < 10) { d[i + 3] = 0; continue; }
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum >= threshold) {
          d[i + 3] = 0;
        } else {
          let newAlpha = 255;
          if (lum > threshold - feather) {
            newAlpha = Math.round(((threshold - lum) / feather) * 255);
          }
          d[i + 3] = Math.min(a, newAlpha);
          if (inkMode === 'BLUE') {
            d[i] = 11; d[i + 1] = 46; d[i + 2] = 138;
          } else if (inkMode === 'BLACK') {
            d[i] = 17; d[i + 1] = 24; d[i + 2] = 39;
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return trimTransparentCanvas(off);
    }

    /**
     * Cắt sát vùng nét mực và chuẩn hóa tỷ lệ PNG để ảnh chữ ký luôn nằm gọn trong khung Chủ hộ / Người kê khai.
     */
    function trimTransparentCanvas(sourceCanvas) {
      const w = sourceCanvas.width, h = sourceCanvas.height;
      const ctx = sourceCanvas.getContext('2d');
      const data = ctx.getImageData(0, 0, w, h).data;
      let minX = w, minY = h, maxX = -1, maxY = -1;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (data[(y * w + x) * 4 + 3] > 20) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) return '';

      const pad = 6;
      const cw = Math.min(w, maxX - minX + 1 + pad * 2);
      const ch = Math.min(h, maxY - minY + 1 + pad * 2);
      const sx = Math.max(0, minX - pad);
      const sy = Math.max(0, minY - pad);

      const maxOutW = 380;
      const maxOutH = 165;
      const ratio = Math.min(1, maxOutW / cw, maxOutH / ch);
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(cw * ratio));
      out.height = Math.max(1, Math.round(ch * ratio));
      out.getContext('2d').drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    }

    const __sigPadFlushers = {};
    function flushSignaturePadNow(canvasId) {
      if (__sigPadFlushers[canvasId]) __sigPadFlushers[canvasId]();
    }

    function initSignaturePad(canvasId, colorSelectId, widthRangeId, onUpdate) {
      const canvas = document.getElementById(canvasId);
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      let drawing = false;
      let trimTimer = null;

      function getPos(e) {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / (rect.width || 1);
        const scaleY = canvas.height / (rect.height || 1);
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
      }

      const start = (e) => {
        e.preventDefault();
        drawing = true;
        const p = getPos(e);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = colorSelectId ? document.getElementById(colorSelectId).value : '#0b2e8a';
        ctx.lineWidth = widthRangeId ? parseFloat(document.getElementById(widthRangeId).value) : 2.8;
      };
      const move = (e) => {
        if (!drawing) return;
        e.preventDefault();
        const p = getPos(e);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      };
      __sigPadFlushers[canvasId] = () => {
        if (trimTimer) {
          clearTimeout(trimTimer);
          trimTimer = null;
          onUpdate(trimTransparentCanvas(canvas));
        }
      };

      const startClearTimer = () => {
        if (trimTimer) {
          clearTimeout(trimTimer);
          trimTimer = null;
        }
      };
      canvas.addEventListener('mousedown', startClearTimer);
      canvas.addEventListener('touchstart', startClearTimer, { passive: true });

      const end = () => {
        if (!drawing) return;
        drawing = false;
        if (trimTimer) clearTimeout(trimTimer);
        trimTimer = setTimeout(() => {
          trimTimer = null;
          onUpdate(trimTransparentCanvas(canvas));
        }, 75);
      };

      canvas.addEventListener('mousedown', start);
      canvas.addEventListener('mousemove', move);
      window.addEventListener('mouseup', end);
      canvas.addEventListener('touchstart', start, { passive: false });
      canvas.addEventListener('touchmove', move, { passive: false });
      window.addEventListener('touchend', end);
    }

    function clearDrawCanvas() {
      const canvas = document.getElementById('drawCanvas');
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      setSignaturePreview('');
    }

    function switchSigTab(tab) {
      document.getElementById('sigTabDraw').className = tab === 'DRAW'
        ? 'flex-1 py-2 rounded-lg text-sm font-semibold bg-blue-700 text-white'
        : 'flex-1 py-2 rounded-lg text-sm font-semibold bg-slate-100 text-slate-700';
      document.getElementById('sigTabUpload').className = tab === 'UPLOAD'
        ? 'flex-1 py-2 rounded-lg text-sm font-semibold bg-blue-700 text-white'
        : 'flex-1 py-2 rounded-lg text-sm font-semibold bg-slate-100 text-slate-700';
      document.getElementById('sigPanelDraw').classList.toggle('hidden', tab !== 'DRAW');
      document.getElementById('sigPanelUpload').classList.toggle('hidden', tab !== 'UPLOAD');
    }

    function handleSignatureFileUpload(e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          STATE.uploadedImageObj = img;
          reprocessUploadedSignature();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    }

    function reprocessUploadedSignature() {
      const threshold = parseInt(document.getElementById('bgThreshold').value, 10);
      document.getElementById('thresholdVal').textContent = threshold;
      if (!STATE.uploadedImageObj) return;
      const inkMode = document.getElementById('inkMode').value;
      setSignaturePreview(processSignatureImage(STATE.uploadedImageObj, threshold, inkMode));
    }

    function setSignaturePreview(dataUrl) {
      STATE.finalSignatureDataUrl = dataUrl || '';
      const p1 = document.getElementById('sigTransparentPreview');
      const p2 = document.getElementById('sigFormPreview');
      const hint = document.getElementById('sigEmptyHint');
      if (dataUrl) {
        p1.src = dataUrl; p1.classList.remove('hidden');
        p2.src = dataUrl; p2.classList.remove('hidden');
        hint.classList.add('hidden');
      } else {
        p1.classList.add('hidden');
        p2.classList.add('hidden');
        hint.classList.remove('hidden');
      }
    }

    function setupModalSavedSigBanner(savedUrl, savedAtText) {
      STATE.activeModalSavedSigUrl = savedUrl || '';
      const banner = document.getElementById('signSavedSigBanner');
      if (savedUrl) {
        document.getElementById('signSavedSigThumb').src = savedUrl;
        document.getElementById('signSavedSigMeta').textContent = savedAtText
          ? `Lưu lúc ${savedAtText} — Bấm "Dùng chữ ký đã lưu" để nạp ngay hoặc ký mới bên dưới.`
          : 'Đã có chữ ký lưu sẵn — Bấm "Dùng chữ ký đã lưu" để nạp ngay hoặc ký mới bên dưới.';
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    }

    function applySavedSigInSignModal() {
      if (!STATE.activeModalSavedSigUrl) {
        toast('Chưa có chữ ký lưu sẵn cho sinh viên này.', 'warn');
        return;
      }
      setSignaturePreview(STATE.activeModalSavedSigUrl);
      toast('Đã nạp chữ ký đã lưu vào khung Người kê khai!');
    }

    function configureSignModalUI(mode, reg) {
      const isProxy = mode === 'ADMIN_PROXY';
      const isVaultOnly = (mode === 'STUDENT_VAULT' || mode === 'ADMIN_STUDENT_VAULT');
      const isAdminActor = (mode === 'ADMIN_PROXY' || mode === 'ADMIN_STUDENT_VAULT');
      STATE.signModalMode = mode;

      const header = document.getElementById('signModalHeader');
      const title = document.getElementById('signModalTitle');
      const subtitle = document.getElementById('signModalSubtitle');
      const summary = document.getElementById('signStudentSummary');
      const adminPanel = document.getElementById('adminProxyOptionsPanel');
      const sampleBtn = document.getElementById('btnAdminGenSampleSig');
      const saveFutureWrap = document.getElementById('saveSigFutureWrap');
      const chkSaveFuture = document.getElementById('chkSaveSigForFuture');
      const confirmWrap = document.getElementById('signConfirmWrap');
      const confirmText = document.getElementById('signConfirmLabelText');
      const submitBtn = document.getElementById('btnSubmitSignModal');
      const nextBtn = document.getElementById('btnAdminSignAndNext');

      header.className = isAdminActor
        ? 'bg-violet-900 text-white px-5 py-3.5 flex items-center justify-between'
        : (isVaultOnly ? 'bg-emerald-900 text-white px-5 py-3.5 flex items-center justify-between' : 'bg-blue-900 text-white px-5 py-3.5 flex items-center justify-between');

      if (mode === 'ADMIN_PROXY') {
        title.textContent = `✍️ Admin Ký thay Hồ sơ Mẫu CT01 — ${reg.FullName}`;
      } else if (mode === 'ADMIN_STUDENT_VAULT') {
        title.textContent = `💾 Lưu Chữ ký Mẫu dùng về sau — ${reg.FullName}`;
      } else if (mode === 'STUDENT_VAULT') {
        title.textContent = '💾 Tạo / Cập nhật Chữ ký điện tử lưu sẵn của bạn';
      } else {
        title.textContent = 'Kiểm tra thông tin & Ký điện tử Mẫu CT01 trên màn hình';
      }
      subtitle.classList.toggle('hidden', !isAdminActor);

      const meta = STATUS_META[reg.Status] || { label: reg.Status || 'Chữ ký mẫu', cls: 'bg-slate-100 text-slate-700' };
      summary.className = isAdminActor
        ? 'bg-violet-50 border border-violet-200 rounded-xl p-3.5 text-sm grid grid-cols-1 sm:grid-cols-2 gap-1.5'
        : 'bg-blue-50 border border-blue-200 rounded-xl p-3.5 text-sm grid grid-cols-1 sm:grid-cols-2 gap-1.5';
      summary.innerHTML = `
        <div><b>Họ và tên SV:</b> <span class="font-bold text-slate-900">${esc(reg.FullName)}</span></div>
        <div><b>Ngày sinh:</b> ${esc(reg.Dob)} • <b>Giới tính:</b> ${esc(reg.Gender)}</div>
        <div><b>Số ĐDCN (12 số):</b> <span class="font-mono font-bold text-blue-800">${esc(reg.Cccd)}</span></div>
        ${isVaultOnly
          ? `<div><b>Phòng KTX:</b> ${esc(reg.Room || '-')}</div>`
          : `<div><b>Trạng thái hiện tại:</b> <span class="inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${meta.cls}">${meta.label}</span></div>`}
        ${isProxy ? `<div class="sm:col-span-2 text-xs text-slate-600"><b>Đợt hồ sơ:</b> ${esc(reg.BatchName || reg.BatchId || '-')} • <b>Mã hồ sơ:</b> <span class="font-mono">${esc(reg.RegId)}</span></div>` : `
          <div class="sm:col-span-2"><b>SĐT:</b> ${esc(reg.Phone || '-')} • <b>Email:</b> ${esc(reg.Email || '-')}</div>
        `}
      `;

      adminPanel.classList.toggle('hidden', !isProxy);
      sampleBtn.classList.toggle('hidden', !isAdminActor);
      saveFutureWrap.classList.toggle('hidden', !isProxy);
      chkSaveFuture.checked = true;

      if (isProxy) {
        document.getElementById('adminSignPhone').value = reg.Phone || '';
        document.getElementById('adminSignEmail').value = reg.Email || '';
        document.getElementById('adminSignNextStatus').value = reg.Status === 'DA_DANG_KY' ? 'DA_DANG_KY' : 'DU_HO_SO';
        document.getElementById('adminSignNote').value = (reg.StaffNote && reg.Status !== 'YEU_CAU_BO_SUNG')
          ? reg.StaffNote
          : 'Admin ký thay theo ủy quyền của sinh viên';
        document.getElementById('adminSignSendMail').checked = Boolean(reg.Email && reg.Email.includes('@'));

        confirmWrap.className = 'flex items-start gap-2 text-xs text-violet-950 bg-violet-50 border border-violet-200 p-3 rounded-lg cursor-pointer';
        confirmText.textContent = `Xác nhận Quản trị viên (${STATE.user ? STATE.user.username : 'admin'}) ký thay vào mục NGƯỜI KÊ KHAI trên Tờ khai Mẫu CT01 cho sinh viên ${reg.FullName} (${reg.Cccd}).`;
        document.getElementById('chkConfirmInfo').checked = true;

        submitBtn.className = 'px-5 py-2 text-sm bg-violet-700 hover:bg-violet-800 text-white font-semibold rounded-lg shadow-sm';
        submitBtn.textContent = '✍️ Xác nhận Admin Ký thay';

        const otherUnsignedCount = getFilteredRegistrationsForReview().filter(x =>
          x.RegId !== reg.RegId && (!x.HasSignature || ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(x.Status))
        ).length;
        nextBtn.classList.toggle('hidden', otherUnsignedCount === 0);
        if (otherUnsignedCount > 0) {
          nextBtn.textContent = `Lưu & Ký tiếp SV chưa ký (còn ${otherUnsignedCount})`;
        }
      } else if (isVaultOnly) {
        confirmWrap.className = 'flex items-start gap-2 text-xs text-emerald-950 bg-emerald-50 border border-emerald-200 p-3 rounded-lg cursor-pointer';
        confirmText.textContent = mode === 'ADMIN_STUDENT_VAULT'
          ? `Lưu chữ ký mẫu này vào kho lưu trữ của sinh viên ${reg.FullName} (${reg.Cccd}) để tái sử dụng cho các đợt đăng ký tạm trú về sau.`
          : 'Tôi đồng ý lưu chữ ký điện tử này làm chữ ký mẫu cá nhân để sử dụng nhanh cho các đợt đăng ký tạm trú về sau.';
        document.getElementById('chkConfirmInfo').checked = true;

        submitBtn.className = 'px-5 py-2 text-sm bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg shadow-sm';
        submitBtn.textContent = '💾 Lưu chữ ký để dùng về sau';
        nextBtn.classList.add('hidden');
      } else {
        confirmWrap.className = 'flex items-start gap-2 text-xs text-slate-700 bg-amber-50 border border-amber-200 p-3 rounded-lg cursor-pointer';
        confirmText.textContent = 'Tôi xác nhận toàn bộ thông tin cá nhân ở trên là chính xác và đồng ý chèn chữ ký điện tử này vào Tờ khai thay đổi thông tin cư trú (Mẫu CT01).';
        document.getElementById('chkConfirmInfo').checked = false;

        submitBtn.className = 'px-5 py-2 text-sm bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-lg';
        submitBtn.textContent = 'Ký & Gửi hồ sơ tạm trú';
        nextBtn.classList.add('hidden');
      }
    }

    function openSignModal(regId) {
      const reg = STATE.registrations.find(r => r.RegId === regId);
      if (!reg) return;
      STATE.activeSignReg = reg;
      STATE.activeVaultStudent = null;
      STATE.uploadedImageObj = null;
      document.getElementById('sigFileInput').value = '';
      clearDrawCanvas();
      switchSigTab('DRAW');
      configureSignModalUI('STUDENT', reg);
      document.getElementById('sigPreviewFullName').textContent = reg.FullName;

      const savedUrl = (STATE.studentSavedSig && STATE.studentSavedSig.dataUrl) || getCachedStudentSigLocally(reg.Cccd);
      const savedAt = (STATE.studentSavedSig && STATE.studentSavedSig.updatedAt) || '';
      setupModalSavedSigBanner(savedUrl, savedAt);

      if (reg.SignatureDataUrl) {
        setSignaturePreview(reg.SignatureDataUrl);
      } else if (savedUrl) {
        setSignaturePreview(savedUrl);
      }
      openModal('signModal');
    }

    async function openAdminProxySignModal(regId) {
      if (!STATE.user || STATE.user.role !== 'ADMIN') {
        toast('Chỉ Quản trị viên (ADMIN) mới có quyền ký thay hồ sơ CT01.', 'error');
        return;
      }
      const reg = STATE.registrations.find(r => r.RegId === regId);
      if (!reg) return;
      STATE.activeSignReg = reg;
      STATE.activeVaultStudent = null;
      STATE.uploadedImageObj = null;
      document.getElementById('sigFileInput').value = '';
      clearDrawCanvas();
      switchSigTab('DRAW');
      configureSignModalUI('ADMIN_PROXY', reg);
      document.getElementById('sigPreviewFullName').textContent = reg.FullName;

      const stuMatch = (STATE.students || []).find(s => s.StudentId === reg.StudentId || padCccd12Client(s.Cccd) === padCccd12Client(reg.Cccd));
      const savedUrl = reg.SavedSignatureDataUrl || (stuMatch && stuMatch.SavedSignatureDataUrl) || getCachedStudentSigLocally(reg.Cccd);
      const savedAt = reg.SavedSignatureAt || (stuMatch && stuMatch.SavedSignatureAt) || '';
      setupModalSavedSigBanner(savedUrl, savedAt);

      let existingSig = reg.SignatureDataUrl || '';
      if (!existingSig && reg.HasSignature) {
        try {
          showLoading('Đang tải chữ ký hiện có của hồ sơ...');
          const sigRes = await runGAS('apiGetSignatureImage', STATE.token, regId);
          if (sigRes && sigRes.ok && sigRes.dataUrl) {
            existingSig = sigRes.dataUrl;
            reg.SignatureDataUrl = existingSig;
          }
        } catch (e) {} finally {
          hideLoading();
        }
      }
      if (existingSig) {
        setSignaturePreview(existingSig);
      } else if (savedUrl) {
        setSignaturePreview(savedUrl);
      }
      openModal('signModal');
    }

    function openAdminStudentVaultModal(studentId) {
      if (!STATE.user || STATE.user.role !== 'ADMIN') {
        toast('Chỉ Quản trị viên (ADMIN) mới có quyền cập nhật kho chữ ký sinh viên.', 'error');
        return;
      }
      const stu = (STATE.students || []).find(s => s.StudentId === studentId);
      if (!stu) return;
      STATE.activeSignReg = null;
      STATE.activeVaultStudent = stu;
      STATE.uploadedImageObj = null;
      document.getElementById('sigFileInput').value = '';
      clearDrawCanvas();
      switchSigTab('DRAW');
      configureSignModalUI('ADMIN_STUDENT_VAULT', stu);
      document.getElementById('sigPreviewFullName').textContent = stu.FullName;

      const savedUrl = stu.SavedSignatureDataUrl || getCachedStudentSigLocally(stu.Cccd);
      setupModalSavedSigBanner(savedUrl, stu.SavedSignatureAt || '');
      if (savedUrl) setSignaturePreview(savedUrl);
      openModal('signModal');
    }

    function isRegistrationUnsigned(r) {
      if (!r) return false;
      const hasSig = Boolean(r.HasSignature || r.SignatureDataUrl);
      return !hasSig || ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(r.Status);
    }

    function resolveRegistrationRoom(r) {
      if (!r) return '';
      if (r.Room) return String(r.Room).trim();
      const stu = (STATE.students || []).find(s =>
        (r.StudentId && s.StudentId === r.StudentId) ||
        (r.Cccd && padCccd12Client(s.Cccd) === padCccd12Client(r.Cccd))
      );
      return stu && stu.Room ? String(stu.Room).trim() : '';
    }

    function getRegistrationsInSelectedBatch() {
      const batchEl = document.getElementById('filterRegBatch');
      const batchId = batchEl ? batchEl.value : 'ALL';
      return (STATE.registrations || []).filter(r => !batchId || batchId === 'ALL' || r.BatchId === batchId);
    }

    function getFilteredRegistrationsForReview(overrideOpts = null) {
      const opts = overrideOpts || {};
      const batchId = opts.batchId !== undefined ? opts.batchId : (document.getElementById('filterRegBatch') ? document.getElementById('filterRegBatch').value : 'ALL');
      const status = opts.status !== undefined ? opts.status : (document.getElementById('filterRegStatus') ? document.getElementById('filterRegStatus').value : 'ALL');
      const room = opts.room !== undefined ? opts.room : (document.getElementById('filterRegRoom') ? document.getElementById('filterRegRoom').value : 'ALL');
      const qEl = document.getElementById('filterRegSearch');
      const q = opts.q !== undefined ? String(opts.q).trim().toLowerCase() : (qEl ? qEl.value.trim().toLowerCase() : '');

      return (STATE.registrations || []).filter(r => {
        if (batchId && batchId !== 'ALL' && r.BatchId !== batchId) return false;
        if (status && status !== 'ALL') {
          if (status === 'UNSIGNED_ALL') {
            if (!isRegistrationUnsigned(r)) return false;
          } else if (status === 'SIGNED_ALL') {
            if (isRegistrationUnsigned(r)) return false;
          } else if (r.Status !== status) {
            return false;
          }
        }
        const rRoom = resolveRegistrationRoom(r);
        if (room && room !== 'ALL') {
          if (room === '__NO_ROOM__') {
            if (rRoom !== '') return false;
          } else if (rRoom.toLowerCase() !== room.toLowerCase()) {
            return false;
          }
        }
        if (q) {
          const hit =
            (r.FullName || '').toLowerCase().includes(q) ||
            (r.Cccd || '').includes(q) ||
            (r.Phone || '').includes(q) ||
            (r.Email || '').toLowerCase().includes(q) ||
            rRoom.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      });
    }

    function openAdminProxySignFirstUnsigned() {
      if (!STATE.user || STATE.user.role !== 'ADMIN') {
        toast('Chỉ Quản trị viên (ADMIN) mới có quyền ký thay hồ sơ CT01.', 'error');
        return;
      }
      const checkedIds = Array.from(document.querySelectorAll('.reg-chk:checked')).map(c => c.value);
      if (checkedIds.length > 0) {
        openAdminProxySignModal(checkedIds[0]);
        return;
      }
      const list = getFilteredRegistrationsForReview();
      const target = list.find(r => !r.HasSignature || ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(r.Status));
      if (target) {
        openAdminProxySignModal(target.RegId);
      } else if (list.length > 0) {
        toast('Tất cả hồ sơ trong danh sách lọc hiện tại đã có chữ ký. Bạn có thể bấm "✍️ Ký lại" trên từng dòng nếu cần cập nhật chữ ký.', 'warn');
      } else {
        toast('Chưa có hồ sơ nào trong danh sách hiện tại.', 'warn');
      }
    }

    function setAdminSignNotePreset(text) {
      document.getElementById('adminSignNote').value = text;
    }

    function generateAdminSampleSigForActiveReg() {
      const targetPerson = STATE.activeSignReg || STATE.activeVaultStudent;
      if (!targetPerson) return;
      const parts = String(targetPerson.FullName || '').trim().split(/\s+/).filter(Boolean);
      const givenName = parts.length > 0 ? parts[parts.length - 1] : 'KyThay';
      const inkColor = document.getElementById('drawColor').value || '#0b2e8a';

      const canvas = document.getElementById('drawCanvas');
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.strokeStyle = inkColor;
      ctx.fillStyle = inkColor;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Vẽ nét ký đầu + chữ tên nghiêng tự nhiên + nét gạch dưới mềm mại trên drawCanvas
      ctx.beginPath();
      ctx.moveTo(205, 132);
      ctx.bezierCurveTo(222, 68, 258, 58, 252, 118);
      ctx.bezierCurveTo(248, 140, 272, 128, 286, 112);
      ctx.stroke();

      ctx.translate(278, 122);
      ctx.rotate(-0.08);
      ctx.font = 'italic 54px "Times New Roman", Georgia, serif';
      ctx.fillText(givenName, 0, 0);
      const textW = ctx.measureText(givenName).width;
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(225, 146);
      ctx.quadraticCurveTo(295 + textW * 0.5, 126, 315 + textW, 134);
      ctx.stroke();
      ctx.restore();

      setSignaturePreview(trimTransparentCanvas(canvas));
    }

    function handleSignModalClipboardPaste(e) {
      const modal = document.getElementById('signModal');
      if (!modal || modal.classList.contains('hidden')) return;
      const items = (e.clipboardData && e.clipboardData.items) ? e.clipboardData.items : [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          const blob = items[i].getAsFile();
          if (!blob) continue;
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = (ev) => {
            const img = new Image();
            img.onload = () => {
              STATE.uploadedImageObj = img;
              switchSigTab('UPLOAD');
              reprocessUploadedSignature();
              toast('Đã dán ảnh chữ ký từ Clipboard & tự động tách nền!');
            };
            img.src = ev.target.result;
          };
          reader.readAsDataURL(blob);
          break;
        }
      }
    }

    async function submitStudentSignature() {
      return submitSignModal(false);
    }

    async function submitSignModal(openNextAfterSave = false) {
      flushSignaturePadNow('drawCanvas');
      if (!STATE.finalSignatureDataUrl) {
        toast('Vui lòng ký trên màn hình hoặc tải/dán ảnh chữ ký trước khi lưu.', 'warn');
        return;
      }
      if (!document.getElementById('chkConfirmInfo').checked) {
        toast('Vui lòng tích vào ô xác nhận trước khi lưu chữ ký.', 'warn');
        return;
      }

      if (STATE.signModalMode === 'STUDENT_VAULT') {
        try {
          showLoading('Đang lưu chữ ký mẫu cá nhân để sử dụng về sau...');
          const res = await runGAS('apiStudentManageSavedSignature', STATE.token, {
            action: 'SAVE',
            signatureBase64: STATE.finalSignatureDataUrl
          });
          if (STATE.studentProfile) cacheStudentSigLocally(STATE.studentProfile.Cccd, STATE.finalSignatureDataUrl);
          STATE.studentSavedSig = res.savedSignature || { hasSaved: true, dataUrl: STATE.finalSignatureDataUrl, updatedAt: 'Vừa lưu' };
          renderStudentSavedSigCard();
          closeModal('signModal');
          toast(res.message);
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          hideLoading();
        }
        return;
      }

      if (STATE.signModalMode === 'ADMIN_STUDENT_VAULT') {
        const stu = STATE.activeVaultStudent;
        if (!stu) return;
        try {
          showLoading('Đang lưu chữ ký mẫu của sinh viên vào kho lưu trữ...');
          const res = await runGAS('apiAdminSaveStudentSignatureTemplate', STATE.token, {
            action: 'SAVE',
            studentId: stu.StudentId,
            cccd: stu.Cccd,
            fullName: stu.FullName,
            signatureBase64: STATE.finalSignatureDataUrl
          });
          cacheStudentSigLocally(stu.Cccd, STATE.finalSignatureDataUrl);
          if (res.students) {
            STATE.students = res.students.map(s => Object.assign({}, s, { Cccd: padCccd12Client(s.Cccd) }));
            renderStudentsTable();
            renderSingleStudentSelect();
            renderMultiStudentPicker();
          } else {
            await loadStudents();
          }
          closeModal('signModal');
          toast(res.message);
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          hideLoading();
        }
        return;
      }

      if (!STATE.activeSignReg) return;
      const saveForFuture = document.getElementById('chkSaveSigForFuture').checked;

      if (STATE.signModalMode === 'ADMIN_PROXY') {
        const currentRegId = STATE.activeSignReg.RegId;
        const payload = {
          regId: currentRegId,
          signatureBase64: STATE.finalSignatureDataUrl,
          phone: document.getElementById('adminSignPhone').value.trim(),
          email: document.getElementById('adminSignEmail').value.trim(),
          nextStatus: document.getElementById('adminSignNextStatus').value,
          staffNote: document.getElementById('adminSignNote').value.trim(),
          sendEmail: document.getElementById('adminSignSendMail').checked,
          saveForFuture
        };
        try {
          showLoading('Admin đang ký thay hồ sơ Mẫu CT01 & lưu chữ ký...');
          const res = await runGAS('apiAdminSignOnBehalf', STATE.token, payload);
          if (saveForFuture) cacheStudentSigLocally(STATE.activeSignReg.Cccd, STATE.finalSignatureDataUrl);

          // Cập nhật tức thì trên bộ nhớ trình duyệt (0ms) thay vì đợi 4 API tải lại
          const regTarget = STATE.registrations.find(x => x.RegId === currentRegId);
          if (regTarget) {
            regTarget.Status = res.status || payload.nextStatus;
            regTarget.HasSignature = true;
            regTarget.SignatureDataUrl = res.signatureDataUrl || STATE.finalSignatureDataUrl;
            regTarget.SignedAt = res.signedAt || regTarget.SignedAt;
            regTarget.SubmittedAt = res.submittedAt || regTarget.SubmittedAt;
            if (payload.phone) regTarget.Phone = payload.phone;
            if (payload.email) regTarget.Email = payload.email;
            if (res.staffNote !== undefined) regTarget.StaffNote = res.staffNote;
            if (res.lastMailType) regTarget.LastMailType = res.lastMailType;
            if (saveForFuture) {
              regTarget.HasSavedSignature = true;
              regTarget.SavedSignatureDataUrl = STATE.finalSignatureDataUrl;
            }
          }
          const stuTarget = (STATE.students || []).find(s => s.StudentId === STATE.activeSignReg.StudentId || padCccd12Client(s.Cccd) === padCccd12Client(STATE.activeSignReg.Cccd));
          if (stuTarget) {
            if (payload.phone) stuTarget.Phone = payload.phone;
            if (payload.email) stuTarget.Email = payload.email;
            if (saveForFuture) {
              stuTarget.HasSavedSignature = true;
              stuTarget.SavedSignatureDataUrl = STATE.finalSignatureDataUrl;
            }
          }
          renderReviewStats();
          renderRegistrationsTable();
          toast(res.message);

          if (openNextAfterSave) {
            const nextUnsigned = getFilteredRegistrationsForReview().find(x =>
              x.RegId !== currentRegId && (!x.HasSignature || ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(x.Status))
            );
            if (nextUnsigned) {
              openAdminProxySignModal(nextUnsigned.RegId);
              return;
            }
            toast('Đã hoàn tất ký thay toàn bộ hồ sơ chưa ký trong bộ lọc hiện tại!');
          }
          closeModal('signModal');
          loadBatches();
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          hideLoading();
        }
        return;
      }

      try {
        showLoading('Đang lưu chữ ký điện tử và gửi hồ sơ...');
        const signedUrl = STATE.finalSignatureDataUrl;
        const targetRegId = STATE.activeSignReg.RegId;
        const res = await runGAS('apiStudentSubmitSignature', STATE.token, targetRegId, signedUrl, saveForFuture);
        if (saveForFuture) {
          cacheStudentSigLocally(STATE.activeSignReg.Cccd, signedUrl);
          STATE.studentSavedSig = { hasSaved: true, dataUrl: signedUrl, updatedAt: res.signedAt || 'Vừa lưu' };
        }
        const localReg = STATE.registrations.find(x => x.RegId === targetRegId);
        if (localReg) {
          localReg.Status = res.status || 'DA_GUI';
          localReg.HasSignature = true;
          localReg.SignatureDataUrl = res.signatureDataUrl || signedUrl;
          localReg.SignedAt = res.signedAt || new Date().toLocaleString('vi-VN');
          localReg.SubmittedAt = res.submittedAt || localReg.SignedAt;
          applyStudentPortalPayload({
            student: STATE.studentProfile,
            savedSignature: STATE.studentSavedSig,
            registrations: STATE.registrations
          });
        } else {
          loadStudentPortal(true);
        }
        toast(res.message);
        closeModal('signModal');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    // =========================================================================
    // CHỮ KÝ ĐẠI DIỆN BAN QUẢN LÝ TẠI VỊ TRÍ CHỦ HỘ (UPLOAD HOẶC KÝ MÀN HÌNH)
    // =========================================================================
    function switchHeadSigMode(mode) {
      document.getElementById('headModeUploadBtn').className = mode === 'UPLOAD'
        ? 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-700 text-white'
        : 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border text-slate-700';
      document.getElementById('headModeDrawBtn').className = mode === 'DRAW'
        ? 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-700 text-white'
        : 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border text-slate-700';
      document.getElementById('headSigUploadWrap').classList.toggle('hidden', mode !== 'UPLOAD');
      document.getElementById('headSigDrawWrap').classList.toggle('hidden', mode !== 'DRAW');
    }

    function clearHeadDrawCanvas() {
      const c = document.getElementById('headDrawCanvas');
      c.getContext('2d').clearRect(0, 0, c.width, c.height);
    }

    function handleHeadSignatureUpload(e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          STATE.headUploadedImgObj = img;
          STATE.clearHeadSigFlag = false;
          reprocessHeadSignature();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    }

    function reprocessHeadSignature() {
      const threshold = parseInt(document.getElementById('headBgThreshold').value, 10);
      document.getElementById('headThresholdVal').textContent = threshold;
      if (!STATE.headUploadedImgObj) return;
      const inkMode = document.getElementById('headInkMode').value;
      const dataUrl = processSignatureImage(STATE.headUploadedImgObj, threshold, inkMode);
      STATE.pendingHeadSigBase64 = dataUrl;
      renderHeadSigPreview(dataUrl);
    }

    function clearHeadSignature() {
      STATE.headUploadedImgObj = null;
      STATE.pendingHeadSigBase64 = '';
      STATE.clearHeadSigFlag = true;
      document.getElementById('headSigFileInput').value = '';
      clearHeadDrawCanvas();
      renderHeadSigPreview('');
    }

    function renderHeadSigPreview(dataUrl) {
      const img = document.getElementById('headSigPreviewImg');
      const hint = document.getElementById('headSigEmptyHint');
      if (dataUrl) {
        img.src = dataUrl;
        img.classList.remove('hidden');
        hint.classList.add('hidden');
      } else {
        img.classList.add('hidden');
        hint.classList.remove('hidden');
      }
      updateHeadSigPreviewText();
    }

    function updateHeadSigPreviewText() {
      const diaDanh = document.getElementById('cfgDiaDanh').value.trim() || 'Tây Ninh';
      const ten = document.getElementById('cfgTenChuHo').value.trim();
      const cv = document.getElementById('cfgChucVuChuHo').value.trim();
      const yk = document.getElementById('cfgYKienChuHo').value.trim();
      document.getElementById('headSigPreviewDate').textContent = formatNgayThangNamND30(diaDanh, new Date());
      document.getElementById('headSigPreviewRole').textContent = cv ? `(${cv})` : '';
      document.getElementById('headSigPreviewOpinion').textContent = yk || '';
      document.getElementById('headSigPreviewName').textContent = ten;
    }

    // =========================================================================
    // QUẢN LÝ KIỂM TRA, GỬI EMAIL MỜI KÝ 2 Ô & XÁC NHẬN KIỂM TRA XONG / ĐĂNG KÝ XONG
    // =========================================================================
    function normalizePublicExecUrlClient(rawUrl) {
      let u = String(rawUrl || '').trim();
      if (!u) return '';
      u = u.replace(/https:\/\/script\.google\.com\/a\/macros\/[^\/]+\/s\//i, 'https://script.google.com/macros/s/');
      u = u.replace(/https:\/\/script\.google\.com\/a\/[^\/]+\/macros\/s\//i, 'https://script.google.com/macros/s/');
      return u.split('?')[0].split('#')[0].replace(/\/+$/, '');
    }

    async function loadMailQuota() {
      try {
        const res = await runGAS('apiGetMailQuota', STATE.token);
        if (res && res.ok) {
          if (res.remaining >= 0) {
            document.getElementById('mailQuotaBadge').textContent = `Hạn mức Email hôm nay: còn ${res.remaining} lượt`;
          }
          const warnEl = document.getElementById('deployUrlWarningBanner');
          if (res.urlStatus && res.urlStatus.isDevUrl) {
            warnEl.innerHTML = '<b>Cảnh báo đường dẫn triển khai:</b> Hệ thống đang nhận diện link đuôi <code>/dev</code> (chỉ dành cho người sửa code nên sẽ bắt sinh viên đăng nhập & đòi quyền Mail). Hãy vào <b>Triển khai &rarr; Tùy chọn triển khai mới</b> (chọn <b>Thực thi: Tôi</b>, <b>Quyền truy cập: Bất kỳ ai</b>) và dán link đuôi <code>/exec</code> vào tab Cấu hình.';
            warnEl.classList.remove('hidden');
          } else {
            warnEl.classList.add('hidden');
          }
        }
      } catch (e) {}
    }

    function refreshRoomFilterDropdown() {
      const roomSel = document.getElementById('filterRegRoom');
      if (!roomSel) return;
      const curVal = roomSel.value || 'ALL';
      const batchRegs = getRegistrationsInSelectedBatch();
      const roomSet = new Set();
      let hasNoRoom = false;
      batchRegs.forEach(r => {
        const rm = resolveRegistrationRoom(r);
        if (rm) roomSet.add(rm);
        else hasNoRoom = true;
      });
      const sortedRooms = Array.from(roomSet).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
      roomSel.innerHTML = `<option value="ALL">Tất cả phòng KTX</option>` +
        sortedRooms.map(rm => `<option value="${esc(rm)}">Phòng ${esc(rm)}</option>`).join('') +
        (hasNoRoom ? `<option value="__NO_ROOM__">Chưa xếp phòng</option>` : '');
      if (curVal === 'ALL' || curVal === '__NO_ROOM__' || sortedRooms.includes(curVal)) {
        roomSel.value = curVal;
      } else {
        roomSel.value = 'ALL';
      }
    }

    function handleRegBatchFilterChange() {
      refreshRoomFilterDropdown();
      renderReviewStats();
      renderRegistrationsTable();
    }

    function handleRegStatusFilterChange() {
      renderReviewStats();
      renderRegistrationsTable();
    }

    function toggleQuickUnsignedFilter() {
      const statusSel = document.getElementById('filterRegStatus');
      if (!statusSel) return;
      statusSel.value = statusSel.value === 'UNSIGNED_ALL' ? 'ALL' : 'UNSIGNED_ALL';
      renderReviewStats();
      renderRegistrationsTable();
    }

    function filterByStatCard(targetStatus) {
      const statusSel = document.getElementById('filterRegStatus');
      if (!statusSel) return;
      statusSel.value = (statusSel.value === targetStatus && targetStatus !== 'ALL') ? 'ALL' : targetStatus;
      renderReviewStats();
      renderRegistrationsTable();
    }

    function updateUnsignedActionBadges() {
      const unsignedInScope = getFilteredRegistrationsForReview({ status: 'UNSIGNED_ALL' });
      const cnt = unsignedInScope.length;
      const statusSel = document.getElementById('filterRegStatus');
      const isUnsignedMode = statusSel && statusSel.value === 'UNSIGNED_ALL';

      const quickBtn = document.getElementById('btnQuickFilterUnsigned');
      if (quickBtn) {
        quickBtn.textContent = isUnsignedMode
          ? `✕ Đang lọc SV chưa ký (${cnt}) — Bấm hiện tất cả`
          : `🔍 Lọc SV chưa ký (${cnt})`;
        quickBtn.className = isUnsignedMode
          ? 'px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white border border-amber-700 text-xs sm:text-sm font-semibold rounded-lg shadow-sm transition'
          : 'px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs sm:text-sm font-semibold rounded-lg transition';
      }

      const expBtn = document.getElementById('btnExportUnsignedExcel');
      if (expBtn) {
        expBtn.textContent = `📥 Xuất Excel SV chưa ký (${cnt})`;
      }
    }

    async function loadRegistrations(silent = false) {
      try {
        if (!silent) showLoading('Đang tải danh sách hồ sơ...');
        const res = await runGAS('apiGetRegistrations', STATE.token, { batchId: 'ALL', status: 'ALL' });
        STATE.registrations = res.registrations || [];
        refreshRoomFilterDropdown();
        renderReviewStats();
        renderRegistrationsTable();
      } catch (err) {
        if (!silent) toast(err.message, 'error');
      } finally {
        if (!silent) hideLoading();
      }
    }

    function renderReviewStats() {
      const list = getRegistrationsInSelectedBatch();
      const total = list.length;
      const chuaKyAll = list.filter(isRegistrationUnsigned).length;
      const daGui = list.filter(r => r.Status === 'DA_GUI').length;
      const duHoSo = list.filter(r => r.Status === 'DU_HO_SO').length;
      const daDangKy = list.filter(r => r.Status === 'DA_DANG_KY').length;
      const boSung = list.filter(r => r.Status === 'YEU_CAU_BO_SUNG').length;
      const curStatus = document.getElementById('filterRegStatus') ? document.getElementById('filterRegStatus').value : 'ALL';

      document.getElementById('reviewStats').innerHTML = [
        { key: 'ALL', label: 'Tổng hồ sơ', val: total, cls: 'border-slate-200 text-slate-900', ring: 'ring-slate-400' },
        { key: 'UNSIGNED_ALL', label: 'Chưa ký / Chờ ký', val: chuaKyAll, cls: 'border-amber-300 text-amber-700', ring: 'ring-amber-500' },
        { key: 'DA_GUI', label: 'Đã ký - Chờ KT', val: daGui, cls: 'border-blue-200 text-blue-700', ring: 'ring-blue-500' },
        { key: 'DU_HO_SO', label: 'Đã kiểm tra xong', val: duHoSo, cls: 'border-sky-200 text-sky-700', ring: 'ring-sky-500' },
        { key: 'DA_DANG_KY', label: 'Đã đăng ký xong', val: daDangKy, cls: 'border-emerald-200 text-emerald-700', ring: 'ring-emerald-500' },
        { key: 'YEU_CAU_BO_SUNG', label: 'Trả lại / Ký lại', val: boSung, cls: 'border-red-200 text-red-700', ring: 'ring-red-500' }
      ].map(s => `
        <div onclick="filterByStatCard('${s.key}')" title="Bấm để lọc nhanh: ${s.label}"
          class="bg-white rounded-xl border ${s.cls} p-3 shadow-sm cursor-pointer hover:bg-slate-50 transition ${curStatus === s.key ? ('ring-2 ' + s.ring) : ''}">
          <div class="text-xs text-slate-500 flex items-center justify-between">
            <span>${s.label}</span>
            ${curStatus === s.key ? '<span class="text-[10px] font-bold uppercase">● Đang lọc</span>' : ''}
          </div>
          <div class="text-xl sm:text-2xl font-bold mt-0.5">${s.val}</div>
        </div>
      `).join('');
    }

    function renderRegistrationsTable() {
      updateUnsignedActionBadges();
      const filtered = getFilteredRegistrationsForReview();
      const chkAll = document.getElementById('chkAllRegs');
      if (chkAll) chkAll.checked = false;

      const tbody = document.getElementById('regTableBody');
      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400">Không có hồ sơ nào phù hợp với bộ lọc hiện tại.</td></tr>`;
        return;
      }

      tbody.innerHTML = filtered.map(r => {
        const meta = STATUS_META[r.Status] || { label: r.Status, cls: 'bg-slate-100' };
        const mailLabel = MAIL_TYPE_LABELS[r.LastMailType] || '';
        const canSendInvite = r.Status !== 'DU_HO_SO' && r.Status !== 'DA_DANG_KY';
        const roomLabel = resolveRegistrationRoom(r);

        return `
          <tr class="hover:bg-slate-50">
            <td class="p-2.5"><input type="checkbox" class="reg-chk" value="${r.RegId}" /></td>
            <td class="p-2.5">
              <div class="font-semibold text-slate-900">${esc(r.FullName)}</div>
              <div class="text-xs font-mono text-blue-800">${esc(r.Cccd)}</div>
              <div class="text-[11px] text-slate-400">${esc(r.Dob)} • ${esc(r.Gender)}${roomLabel ? ` • <span class="text-slate-600 font-semibold">Phòng ${esc(roomLabel)}</span>` : ''}</div>
            </td>
            <td class="p-2.5 text-xs text-slate-600">
              <div>${r.Email ? `<span class="font-medium text-slate-800">${esc(r.Email)}</span>` : '<span class="text-red-500 italic">Chưa có Email</span>'}</div>
              <div>SĐT: ${esc(r.Phone || '-')}</div>
            </td>
            <td class="p-2.5 text-xs text-slate-600">${esc(r.BatchName)}</td>
            <td class="p-2.5 text-center">
              ${r.SignatureDataUrl
                ? `<img src="${r.SignatureDataUrl}" class="h-10 w-24 mx-auto object-contain checkerboard rounded border" />`
                : (r.HasSignature
                    ? `<span class="text-xs text-emerald-700 font-medium">Đã lưu trên Drive</span>`
                    : (r.HasSavedSignature
                        ? `<span class="inline-block px-2 py-0.5 rounded-full text-[11px] bg-teal-50 text-teal-800 border border-teal-200 font-semibold" title="Sinh viên đã có chữ ký lưu từ đợt trước">💾 Có chữ ký lưu</span>`
                        : `<span class="text-xs text-slate-400">Chưa ký</span>`))}
            </td>
            <td class="p-2.5">
              <span class="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${meta.cls}">${meta.label}</span>
              ${mailLabel ? `<div class="text-[11px] text-indigo-700 mt-1">✉ ${esc(mailLabel)}</div>` : ''}
              ${r.StaffNote ? `<div class="text-[11px] ${r.Status === 'YEU_CAU_BO_SUNG' ? 'text-red-700' : 'text-violet-700'} mt-0.5 max-w-[190px] truncate" title="${esc(r.StaffNote)}">Ghi chú: ${esc(r.StaffNote)}</div>` : ''}
            </td>
            <td class="p-2.5 text-right space-x-1 whitespace-nowrap">
              <button onclick="openCT01Preview('${r.RegId}')" class="px-2 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded font-medium">Xem CT01</button>
              ${(STATE.user && STATE.user.role === 'ADMIN' && (!r.HasSignature || ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(r.Status)) && r.HasSavedSignature)
                ? `<button onclick="applySavedSigOneReg('${r.RegId}')" class="px-2 py-1 text-xs bg-teal-600 hover:bg-teal-700 text-white rounded font-semibold" title="Gắn ngay chữ ký đã lưu của sinh viên này và duyệt Kiểm tra xong">📥 Dùng CK lưu</button>`
                : ''}
              ${(STATE.user && STATE.user.role === 'ADMIN')
                ? ((!r.HasSignature || ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(r.Status))
                    ? `<button onclick="openAdminProxySignModal('${r.RegId}')" class="px-2 py-1 text-xs bg-violet-600 hover:bg-violet-700 text-white rounded font-semibold" title="Admin ký thay hồ sơ Mẫu CT01 cho sinh viên này">✍️ Ký thay</button>`
                    : `<button onclick="openAdminProxySignModal('${r.RegId}')" class="px-2 py-1 text-xs bg-violet-50 hover:bg-violet-100 text-violet-800 border border-violet-200 rounded font-semibold" title="Admin cập nhật / ký thay lại chữ ký Mẫu CT01">✍️ Ký lại</button>`)
                : ''}
              ${canSendInvite ? `
                <button onclick="copyQuickDirectLink('${r.RegId}')" class="px-2 py-1 text-xs bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded font-semibold" title="Sao chép link ký trực tiếp mã hóa (không cần gửi mail)">
                  Link ký
                </button>
                <button onclick="openEmailInviteModal('${r.RegId}')" class="px-2 py-1 text-xs bg-indigo-50 hover:bg-indigo-100 text-indigo-800 rounded font-semibold" title="Gửi mail mời ký gồm 2 ô & xem link ký trực tiếp">
                  Gửi mail ký
                </button>
              ` : ''}
              ${r.HasSignature && r.Status !== 'DU_HO_SO' && r.Status !== 'DA_DANG_KY' ? `
                <button onclick="verifyOneReg('${r.RegId}', 'DU_HO_SO')" class="px-2 py-1 text-xs bg-sky-600 hover:bg-sky-700 text-white rounded font-medium">Kiểm tra xong</button>
              ` : ''}
              ${r.HasSignature && r.Status !== 'DA_DANG_KY' ? `
                <button onclick="verifyOneReg('${r.RegId}', 'DA_DANG_KY')" class="px-2 py-1 text-xs bg-emerald-600 hover:bg-emerald-700 text-white rounded font-medium">Đăng ký xong</button>
              ` : ''}
              ${r.Status !== 'CHO_KY' && r.Status !== 'DA_DANG_KY' ? `
                <button onclick="openReturnModal('${r.RegId}')" class="px-2 py-1 text-xs bg-amber-100 hover:bg-amber-200 text-amber-900 rounded font-medium">Trả lại</button>
              ` : ''}
              ${isRegistrationUnsigned(r) ? `
                <button type="button" onclick="deleteSingleUnsignedReg('${r.RegId}')"
                  class="px-2 py-1 text-xs bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded font-medium"
                  title="Xóa hồ sơ chưa ký này khỏi đợt (VD: sinh viên đã chuyển ra khỏi KTX)">
                  🗑️ Xóa
                </button>
              ` : ''}
            </td>
          </tr>
        `;
      }).join('');
    }

    function toggleAllRegCheckboxes(checked) {
      document.querySelectorAll('.reg-chk').forEach(c => c.checked = checked);
    }

    function openEmailInviteModal(regId) {
      const r = STATE.registrations.find(x => x.RegId === regId);
      if (!r) return;
      const baseUrl = normalizePublicExecUrlClient(STATE.config.WEB_APP_URL || window.location.href.split('?')[0]);
      const sep = baseUrl.includes('?') ? '&' : '?';
      const loginUrl = `${baseUrl}${sep}mode=login&regId=${encodeURIComponent(r.RegId)}&u=${encodeURIComponent(r.Cccd)}`;
      const directUrl = r.DirectSignUrl || `${baseUrl}${sep}mode=direct_sign&signToken=DEMO_${encodeURIComponent(r.RegId)}`;

      document.getElementById('emailPreviewBody').innerHTML = `
        <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1">
          <div><b>Người nhận:</b> ${esc(r.FullName)} &lt;${esc(r.Email || 'Chưa có địa chỉ email')}&gt;</div>
          <div><b>Tiêu đề:</b> [${esc(STATE.config.TEN_DON_VI || 'KTX')}] Mời ký điện tử Tờ khai đăng ký tạm trú (Mẫu CT01) - ${esc(r.FullName)}</div>
        </div>

        <div class="border border-slate-200 rounded-xl overflow-hidden">
          <div class="bg-blue-900 text-white px-4 py-3">
            <div class="text-[11px] uppercase text-blue-200">${esc(STATE.config.TEN_DON_VI || 'Ban Quản lý Ký túc xá')}</div>
            <div class="font-bold text-sm mt-0.5">MỜI KÝ ĐIỆN TỬ TỜ KHAI ĐĂNG KÝ TẠM TRÚ (MẪU CT01)</div>
          </div>
          <div class="p-4 space-y-3 text-xs text-slate-700 leading-relaxed">
            <p>Thân gửi sinh viên <b>${esc(r.FullName)}</b> (Số ĐDCN: <b>${esc(r.Cccd)}</b>), vui lòng chọn 1 trong 2 ô dưới đây để ký điện tử Mẫu CT01 trên màn hình:</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="bg-blue-50 border-2 border-blue-200 rounded-xl p-3.5 text-center space-y-2">
                <div class="text-[11px] font-bold text-blue-700 uppercase">Ô 1 • Cổng tài khoản</div>
                <div class="font-bold text-sm text-blue-950">Đăng nhập để ký</div>
                <p class="text-[11px] text-slate-600">Đăng nhập bằng Số ĐDCN để quản lý toàn bộ hồ sơ, ký gửi hoặc thu hồi.</p>
                <a href="${esc(loginUrl)}" target="_blank" class="inline-block px-4 py-2 bg-blue-700 text-white rounded-lg font-bold text-xs">Đăng nhập để ký</a>
              </div>
              <div class="bg-emerald-50 border-2 border-emerald-300 rounded-xl p-3.5 text-center space-y-2">
                <div class="text-[11px] font-bold text-emerald-700 uppercase">Ô 2 • Mã hóa HMAC-SHA256</div>
                <div class="font-bold text-sm text-emerald-950">Ký trực tiếp không cần đăng nhập</div>
                <p class="text-[11px] text-slate-600">Liên kết mã hóa riêng cho bạn — bấm vào mở ngay màn hình ký điện tử.</p>
                <button type="button" onclick="testDirectSignInApp('${esc(directUrl)}')" class="inline-block px-4 py-2 bg-emerald-600 text-white rounded-lg font-bold text-xs">
                  Bấm vào ký trực tiếp
                </button>
              </div>
            </div>
          </div>
        </div>

        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1">Sao chép nhanh liên kết Ký trực tiếp đã mã hóa (gửi Zalo/SMS nếu cần):</label>
          <div class="flex gap-2">
            <input id="copyDirectUrlInput" type="text" readonly value="${esc(directUrl)}" class="flex-1 px-3 py-1.5 border rounded-lg text-xs font-mono bg-slate-50" />
            <button type="button" onclick="copyDirectSignLink()" class="px-3 py-1.5 bg-slate-800 text-white rounded-lg text-xs font-semibold">Sao chép link</button>
          </div>
        </div>
      `;

      document.getElementById('emailPreviewActions').innerHTML = `
        <button onclick="closeModal('emailPreviewModal')" class="px-4 py-2 text-xs bg-white border rounded-lg">Đóng</button>
        <button onclick="sendSingleInviteEmailNow('${r.RegId}')" class="px-4 py-2 text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg">
          Gửi Email ngay cho ${esc(r.FullName)}
        </button>
      `;
      openModal('emailPreviewModal');
    }

    async function copyQuickDirectLink(regId) {
      try {
        const res = await runGAS('apiGenerateDirectSignLink', STATE.token, regId);
        if (res && res.directSignUrl) {
          await navigator.clipboard.writeText(res.directSignUrl);
          if (res.isDevUrl) {
            toast('Đã chép link nhưng đang là đuôi /dev! Hãy Deploy bản mới (/exec) để sinh viên không bị hỏi quyền Mail.', 'warn');
          } else {
            toast('Đã sao chép liên kết Ký trực tiếp mã hóa (không cần đăng nhập)!');
          }
        }
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    function copyDirectSignLink() {
      const inp = document.getElementById('copyDirectUrlInput');
      inp.select();
      navigator.clipboard.writeText(inp.value).then(() => toast('Đã sao chép liên kết ký trực tiếp mã hóa!'));
    }

    function testDirectSignInApp(url) {
      closeModal('emailPreviewModal');
      try {
        const u = new URL(url, window.location.origin);
        const st = u.searchParams.get('signToken');
        if (st) {
          openDirectSignPortalByToken(st);
          return;
        }
      } catch (e) {}
      window.open(url, '_blank');
    }

    async function sendSingleInviteEmailNow(regId) {
      try {
        showLoading('Đang gửi email mời ký điện tử (2 ô lựa chọn)...');
        const res = await runGAS('apiSendInviteEmails', STATE.token, { regIds: [regId], onlyUnsigned: false });
        toast(res.message);
        closeModal('emailPreviewModal');
        loadRegistrations();
        loadMailQuota();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function sendInviteMailSelected() {
      const ids = Array.from(document.querySelectorAll('.reg-chk:checked')).map(c => c.value);
      if (ids.length === 0) {
        toast('Vui lòng tick chọn ít nhất 1 sinh viên để gửi email mời ký.', 'warn');
        return;
      }
      if (!(await appConfirm(`Gửi email mời ký điện tử Mẫu CT01 (gồm 2 ô: Đăng nhập để ký & Ký trực tiếp mã hóa) cho ${ids.length} sinh viên đã chọn?`))) return;
      try {
        showLoading('Đang gửi email mời ký điện tử hàng loạt...');
        const res = await runGAS('apiSendInviteEmails', STATE.token, { regIds: ids, onlyUnsigned: false });
        toast(res.message);
        loadRegistrations();
        loadMailQuota();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function sendInviteMailForBatch(batchId, batchName) {
      if (!(await appConfirm(`Gửi email mời ký điện tử cho tất cả sinh viên chưa ký trong đợt "${batchName}"?`))) return;
      try {
        showLoading('Đang gửi email mời ký cho cả đợt hồ sơ...');
        const res = await runGAS('apiSendInviteEmails', STATE.token, { batchId, onlyUnsigned: true });
        toast(res.message);
        loadBatches();
        loadMailQuota();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function verifyOneReg(regId, decision) {
      const label = decision === 'DA_DANG_KY' ? 'ĐĂNG KÝ XONG' : 'KIỂM TRA XONG (Đủ hồ sơ)';
      try {
        showLoading(`Đang cập nhật "${label}" & gửi email báo sinh viên...`);
        const res = await runGAS('apiVerifyRegistration', STATE.token, { regId, decision, staffNote: '' });
        toast(res.message);
        loadRegistrations();
        loadMailQuota();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    function openReturnModal(regId) {
      const r = STATE.registrations.find(x => x.RegId === regId);
      if (!r) return;
      document.getElementById('returnRegId').value = regId;
      document.getElementById('returnStudentInfo').innerHTML = `<b>Sinh viên:</b> ${esc(r.FullName)} — <b>CCCD:</b> ${esc(r.Cccd)} — <b>Email:</b> ${esc(r.Email || 'Chưa có')}`;
      document.getElementById('returnReasonInput').value = r.StaffNote || '';
      openModal('returnModal');
    }

    function setReturnPreset(text) {
      document.getElementById('returnReasonInput').value = text;
    }

    async function submitReturnRegistration() {
      const regId = document.getElementById('returnRegId').value;
      const staffNote = document.getElementById('returnReasonInput').value.trim();
      if (!staffNote) {
        toast('Vui lòng nhập lý do cần bổ sung / ký lại.', 'warn');
        return;
      }
      try {
        showLoading('Đang trả hồ sơ & gửi email kèm link ký lại...');
        const res = await runGAS('apiVerifyRegistration', STATE.token, {
          regId,
          decision: 'YEU_CAU_BO_SUNG',
          staffNote
        });
        toast(res.message);
        closeModal('returnModal');
        loadRegistrations();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function applySavedSigOneReg(regId) {
      try {
        showLoading('Đang áp dụng chữ ký đã lưu của sinh viên...');
        const res = await runGAS('apiApplySavedSignaturesToRegistrations', STATE.token, {
          regIds: [regId],
          nextStatus: 'DU_HO_SO',
          sendEmail: false
        });
        toast(res.message);
        loadRegistrations();
        loadBatches();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function batchApplySavedSignaturesSelected() {
      const ids = Array.from(document.querySelectorAll('.reg-chk:checked')).map(c => c.value);
      if (ids.length === 0) {
        toast('Vui lòng tick chọn ít nhất 1 hồ sơ để áp dụng chữ ký đã lưu.', 'warn');
        return;
      }
      if (!(await appConfirm(`Áp dụng chữ ký đã lưu trong kho cho ${ids.length} hồ sơ đã chọn và chuyển sang trạng thái "Đã kiểm tra xong (Đủ hồ sơ)"?`))) return;
      try {
        showLoading('Đang áp dụng chữ ký lưu sẵn hàng loạt...');
        const res = await runGAS('apiApplySavedSignaturesToRegistrations', STATE.token, {
          regIds: ids,
          nextStatus: 'DU_HO_SO',
          sendEmail: false
        });
        toast(res.message);
        loadRegistrations();
        loadBatches();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function batchVerifySelected(decision) {
      const ids = Array.from(document.querySelectorAll('.reg-chk:checked')).map(c => c.value);
      if (ids.length === 0) {
        toast('Vui lòng tick chọn ít nhất 1 hồ sơ.', 'warn');
        return;
      }
      const label = decision === 'DA_DANG_KY' ? 'ĐĂNG KÝ XONG' : 'KIỂM TRA XONG (Đủ hồ sơ)';
      if (!(await appConfirm(`Xác nhận chuyển ${ids.length} hồ sơ đã chọn sang trạng thái "${label}" và tự động gửi email báo cho sinh viên?`))) return;
      try {
        showLoading(`Đang cập nhật hàng loạt "${label}" & gửi email...`);
        const res = await runGAS('apiBatchVerifyRegistrations', STATE.token, ids, decision, '');
        toast(res.message);
        loadRegistrations();
        loadMailQuota();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function markEntireBatchRegistered(batchId, batchName) {
      if (!(await appConfirm(`Xác nhận toàn bộ hồ sơ hợp lệ trong đợt "${batchName}" đã ĐĂNG KÝ XONG và gửi email thông báo cho sinh viên?`))) return;
      try {
        showLoading('Đang xác nhận Đăng ký xong & gửi email hàng loạt...');
        const res = await runGAS('apiMarkBatchRegistered', STATE.token, batchId);
        toast(res.message);
        loadBatches();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    // =========================================================================
    // XEM TRƯỚC & IN MẪU CT01 ĐÚNG THỂ THỨC PHỤ LỤC I NGHỊ ĐỊNH 30/2020/NĐ-CP
    // =========================================================================
    function renderCccdBoxesHtml(cccdStr) {
      const clean = String(cccdStr || '').replace(/[^0-9]/g, '');
      let html = '<span class="cccd-grid">';
      for (let i = 0; i < 12; i++) {
        html += `<span class="cccd-cell">${clean[i] || '&nbsp;'}</span>`;
      }
      html += '</span>';
      return html;
    }

    async function openCT01Preview(regId) {
      const r = STATE.registrations.find(x => x.RegId === regId);
      if (!r) return;
      let sigUrl = r.SignatureDataUrl || '';
      if (!sigUrl && r.HasSignature) {
        try {
          showLoading('Đang tải ảnh chữ ký...');
          const sigRes = await runGAS('apiGetSignatureImage', STATE.token, regId);
          if (sigRes && sigRes.ok) sigUrl = sigRes.dataUrl;
        } catch (e) {} finally { hideLoading(); }
      }
      renderCT01ModalWithData(r, sigUrl, false);
    }

    /**
     * In trực tiếp Tờ khai CT01 trong khung iframe độc lập khổ A4 chuẩn Nghị định 30/2020/NĐ-CP
     * (Loại bỏ hoàn toàn thanh cuộn và giao diện nền của Google Apps Script gây tràn sang 2 trang giấy).
     */
    function printCT01SinglePage() {
      const area = document.getElementById('ct01PrintableArea');
      if (!area) return;
      const frame = document.getElementById('cleanPrintIframe');
      if (!frame || !frame.contentWindow) {
        window.print();
        return;
      }

      const printHtml = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>To_Khai_CT01_Nghi_Dinh_30</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 0mm;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      width: 210mm;
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: 'Times New Roman', Times, serif;
      font-size: 13pt;
      line-height: 1.5;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      width: 210mm;
      /* Lề chuẩn Phụ lục I Nghị định 30/2020/NĐ-CP: Trên 20mm, Phải 15mm, Dưới 20mm, Trái 30mm */
      padding: 20mm 15mm 20mm 30mm;
      page-break-inside: avoid;
      break-inside: avoid;
      page-break-after: avoid;
      break-after: avoid;
      overflow: visible;
    }
    .text-center { text-align: center; }
    .text-left { text-align: left; }
    .italic { font-style: italic; }
    .font-bold, b, strong { font-weight: bold; }
    .uppercase { text-transform: uppercase; }
    .whitespace-nowrap { white-space: nowrap; }
    .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mb-3 { margin-bottom: 8px; }
    .mt-3 { margin-top: 10px; }
    .pt-1 { padding-top: 3px; }
    .px-1 { padding-left: 3px; padding-right: 3px; }
    .px-0\.5 { padding-left: 2px; padding-right: 2px; }
    .p-1 { padding: 3px 4px; }
    .py-0\.5 { padding-top: 1.5px; padding-bottom: 1.5px; }
    .space-y-1 > * + * { margin-top: 4px; }
    .grid { display: grid; }
    .grid-cols-12 { grid-template-columns: repeat(12, minmax(0, 1fr)); }
    .col-span-8 { grid-column: span 8 / span 8; }
    .col-span-6 { grid-column: span 6 / span 6; }
    .col-span-4 { grid-column: span 4 / span 4; }
    .items-baseline { align-items: baseline; }
    .flex { display: flex; }
    .flex-wrap { flex-wrap: wrap; }
    .items-center { align-items: center; }
    .justify-between { justify-content: space-between; }
    .gap-2 { gap: 8px; }
    .overflow-hidden { overflow: hidden; }
    .w-full { width: 100%; }
    .w-8 { width: 28px; }
    .border-collapse { border-collapse: collapse; }
    .border { border-width: 1px; border-style: solid; }
    .border-black { border-color: #000000; }
    .align-top { vertical-align: top; }
    .print\:hidden { display: none !important; }
    .nd30-quoc-hieu { font-size: 12pt; font-weight: bold; text-transform: uppercase; text-align: center; line-height: 1.5; }
    .nd30-tieu-ngu-wrap { text-align: center; line-height: 1.5; margin-top: 0; }
    .nd30-tieu-ngu { display: inline-block; font-size: 13pt; font-weight: bold; line-height: 1.12; border-bottom: 0.75pt solid #000000; padding-bottom: 2px; }
    .nd30-ten-loai { font-size: 14pt; font-weight: bold; text-transform: uppercase; text-align: center; margin-top: 4px; margin-bottom: 0; line-height: 1.5; }
    .cccd-grid { display: inline-flex; border: 1px solid #000; vertical-align: middle; }
    .cccd-cell { width: 21px; height: 22px; line-height: 20px; text-align: center; border-right: 1px solid #000; font-weight: bold; font-size: 12pt; }
    .cccd-cell:last-child { border-right: none; }
    .ct01-head-sig-wrap { width: 100%; margin-top: 10px; display: flex; align-items: flex-start; justify-content: center; overflow: visible; }
    .ct01-head-sig-wrap img { max-width: 215px; max-height: 98px; width: auto; height: auto; object-fit: contain; display: block; transform: translateX(-18mm); }
    .ct01-stu-sig-wrap { width: 100%; margin-top: 6px; display: flex; align-items: flex-start; justify-content: center; overflow: visible; }
    .ct01-stu-sig-wrap img { max-width: 132px; max-height: 58px; width: auto; height: auto; object-fit: contain; display: block; }
    sup { font-size: 72%; line-height: 0; vertical-align: super; }
  </style>
</head>
<body>
  <div class="sheet">${area.innerHTML}</div>
</body>
</html>`;

      const doc = frame.contentWindow.document;
      doc.open();
      doc.write(printHtml);
      doc.close();

      setTimeout(() => {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      }, 220);
    }

    function renderCT01ModalWithData(r, stuSigUrl, isDirectMode) {
      const cfg = STATE.config || {};
      const dateText = formatNgayThangNamND30(cfg.DIA_DANH || 'Tây Ninh', new Date());
      const mauHeader = cfg.MAU_VAN_BAN_HEADER || 'Mẫu CT01 ban hành kèm theo Thông tư số 116/2026/TT-BCA ngày 29 tháng 6 năm 2026 của Bộ trưởng Bộ Công an';
      const isStaffOrAdminViewer = !isDirectMode && STATE.user && (STATE.user.role === 'ADMIN' || STATE.user.role === 'STAFF');
      const tenChuHo = cfg.TEN_CHU_HO || '';
      const cccdChuHo = cfg.SO_DDCN_CHU_HO || '';
      // Chỉ hiển thị ảnh chữ ký & con dấu Chủ hộ cho Admin / Chuyên viên; ẩn hoàn toàn với Sinh viên để chống sao chép
      const headSigUrl = isStaffOrAdminViewer ? (cfg.CHU_KY_CHU_HO_DATA_URL || '') : '';

      document.getElementById('ct01PrintableArea').innerHTML = `
        <div class="text-center italic" style="font-size:9.5pt;margin-bottom:4px;line-height:1.5;">${esc(mauHeader)}</div>
        <div class="nd30-quoc-hieu">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
        <div class="nd30-tieu-ngu-wrap" style="margin-bottom:4px;">
          <span class="nd30-tieu-ngu">Độc lập - Tự do - Hạnh phúc</span>
        </div>

        <div class="nd30-ten-loai" style="margin-top:4px;margin-bottom:0;line-height:1.5;">TỜ KHAI THAY ĐỔI THÔNG TIN CƯ TRÚ</div>
        <div class="text-center" style="margin-bottom:4px;line-height:1.5;">
          Kính gửi<sup>(1)</sup>: <b>${esc(cfg.CO_QUAN_CONG_AN || 'Công An Phường Khánh Hậu')}</b>
        </div>

        <div style="line-height:1.5;">
          <div>1. Họ, chữ đệm và tên khai sinh: <b class="uppercase">${esc(r.FullName)}</b></div>
          <div class="grid grid-cols-12 items-baseline">
            <div class="col-span-8">2. Ngày, tháng, năm sinh: <b>${esc(r.Dob)}</b></div>
            <div class="col-span-4">3. Giới tính: <b>${esc(r.Gender)}</b></div>
          </div>
          <div class="flex flex-wrap items-center gap-2 py-0.5">
            <span>4. Số định danh cá nhân:</span> ${renderCccdBoxesHtml(r.Cccd)}
          </div>
          <div class="grid grid-cols-12 items-baseline">
            <div class="col-span-6 whitespace-nowrap">5. Số điện thoại liên hệ: <b>${esc(r.Phone || '....................')}</b></div>
            <div class="col-span-6 truncate">6. Email: ${esc(r.Email || '..............................')}</div>
          </div>
          <div class="flex items-baseline justify-between whitespace-nowrap overflow-hidden">
            <span>7. Họ, chữ đệm và tên chủ hộ<sup>(2)</sup>: .................</span>
            <span>8. Mối quan hệ với chủ hộ: ..............</span>
          </div>
          <div class="flex flex-wrap items-center gap-2 py-0.5">
            <span>9. Số định danh cá nhân của chủ hộ:</span> ${renderCccdBoxesHtml(cccdChuHo)}
          </div>
          <div style="text-align:justify;">
            10. Nội dung đề nghị<sup>(3)</sup>: ${esc(cfg.NOI_DUNG_DE_NGHI || '')}
          </div>
          <div>11. Những thành viên trong hộ gia đình cùng thay đổi:</div>

          <table class="w-full border-collapse border border-black text-center" style="font-size:10.5pt;">
            <thead>
              <tr>
                <th class="border border-black p-1 w-8">TT</th>
                <th class="border border-black p-1">Họ, chữ đệm và tên</th>
                <th class="border border-black p-1">Ngày, tháng, năm sinh</th>
                <th class="border border-black p-1">Giới tính</th>
                <th class="border border-black p-1">Số định danh cá nhân</th>
                <th class="border border-black p-1">Mối quan hệ với chủ hộ</th>
              </tr>
            </thead>
            <tbody>
              ${[1, 2, 3, 4].map(n => `
                <tr style="height:20px;">
                  <td class="border border-black px-1">${n}</td>
                  <td class="border border-black"></td>
                  <td class="border border-black"></td>
                  <td class="border border-black"></td>
                  <td class="border border-black"></td>
                  <td class="border border-black"></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <!-- Khối chữ ký 2 hàng x 4 cột: nâng chữ ký người khai & chủ hộ lên 1cm, chữ ký chủ hộ qua trái thêm 1cm và tăng x1.25 -->
        <table class="w-full mt-3 text-center border-collapse" style="table-layout:fixed;">
          <colgroup>
            <col style="width:30%;" />
            <col style="width:20%;" />
            <col style="width:20%;" />
            <col style="width:30%;" />
          </colgroup>
          <tr class="align-top" style="height:106px;">
            <td class="px-0.5" style="overflow:visible;">
              <div class="italic whitespace-nowrap" style="font-size:7.5pt;">${esc(dateText)}</div>
              <div class="font-bold" style="font-size:9.5pt;">Ý KIẾN CỦA CHỦ HỘ</div>
              <div class="ct01-head-sig-wrap" oncontextmenu="return false;">
                ${headSigUrl
                  ? `<img src="${headSigUrl}" draggable="false" style="user-select:none;-webkit-user-drag:none;" alt="Con dấu & chữ ký" />`
                  : (isStaffOrAdminViewer
                      ? `<span class="text-[10px] text-slate-400 italic print:hidden mt-3">(Chưa cài chữ ký)</span>`
                      : `<span class="text-[10px] text-slate-400 italic print:hidden mt-3">(BQL ký khi xuất hồ sơ)</span>`)}
              </div>
            </td>
            <td class="px-0.5">
              <div class="italic whitespace-nowrap" style="font-size:7pt;">..., ngày ... tháng ... năm ...</div>
              <div class="font-bold" style="font-size:8.5pt;">Ý KIẾN CỦA CHỦ SỞ HỮU CHỖ Ở HỢP PHÁP<sup>(5)</sup></div>
              <div class="italic" style="font-size:8pt;">(Ký, ghi rõ họ tên)</div>
            </td>
            <td class="px-0.5">
              <div class="italic whitespace-nowrap" style="font-size:7pt;">..., ngày ... tháng ... năm ...</div>
              <div class="font-bold" style="font-size:8.5pt;">Ý KIẾN CỦA CHA HOẶC MẸ HOẶC NGƯỜI GIÁM HỘ<sup>(6)</sup></div>
              <div class="italic" style="font-size:8pt;">(Ký, ghi rõ họ tên)</div>
            </td>
            <td class="px-0.5">
              <div class="italic whitespace-nowrap" style="font-size:7.5pt;">${esc(dateText)}</div>
              <div class="font-bold" style="font-size:9.5pt;">NGƯỜI KÊ KHAI<sup>(7)</sup></div>
              <div class="italic" style="font-size:8pt;">(Ký, ghi rõ họ tên)</div>
              <div class="ct01-stu-sig-wrap">
                ${stuSigUrl ? `<img src="${stuSigUrl}" alt="Chữ ký SV" />` : `<span class="text-[10px] text-slate-400 italic print:hidden mt-3">(Chưa có chữ ký SV)</span>`}
              </div>
            </td>
          </tr>
          <tr class="align-top">
            <td class="font-bold px-1 pt-1" style="font-size:10.5pt;">${esc(tenChuHo)}</td>
            <td class="text-left px-1 pt-1" style="font-size:8pt;"><div>Họ và tên: ...............</div><div>Số ĐDCN: ................</div></td>
            <td class="text-left px-1 pt-1" style="font-size:8pt;"><div>Họ và tên: ...............</div><div>Số ĐDCN: ................</div></td>
            <td class="font-bold px-1 pt-1" style="font-size:10.5pt;">${esc(r.FullName)}</td>
          </tr>
        </table>
      `;

      const act = document.getElementById('previewModalActions');
      const isStaffOrAdmin = !isDirectMode && STATE.user && STATE.user.role !== 'STUDENT';
      const isAdminViewer = !isDirectMode && STATE.user && STATE.user.role === 'ADMIN';
      act.innerHTML = `
        ${isAdminViewer
          ? `<button onclick="closeModal('previewModal'); openAdminProxySignModal('${r.RegId}')" class="px-3.5 py-2 text-xs bg-violet-600 hover:bg-violet-700 text-white rounded-lg font-semibold">✍️ ${r.HasSignature ? 'Admin Ký lại CT01' : 'Admin Ký thay CT01'}</button>` : ''}
        ${(isStaffOrAdmin && r.HasSignature && r.Status !== 'DU_HO_SO' && r.Status !== 'DA_DANG_KY')
          ? `<button onclick="closeModal('previewModal'); verifyOneReg('${r.RegId}', 'DU_HO_SO')" class="px-3.5 py-2 text-xs bg-sky-600 text-white rounded-lg font-semibold">Tích Kiểm tra xong</button>` : ''}
        ${(isStaffOrAdmin && r.HasSignature && r.Status !== 'DA_DANG_KY')
          ? `<button onclick="closeModal('previewModal'); verifyOneReg('${r.RegId}', 'DA_DANG_KY')" class="px-3.5 py-2 text-xs bg-emerald-600 text-white rounded-lg font-semibold">Xác nhận Đăng ký xong</button>` : ''}
        <button onclick="closeModal('previewModal')" class="px-4 py-2 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg font-medium">Đóng</button>
      `;
      openModal('previewModal');
    }

    // =========================================================================
    // TẠO ĐỢT HỒ SƠ & XUẤT WORD/PDF CHUẨN NGHỊ ĐỊNH 30
    // =========================================================================
    function switchCreateMode(mode) {
      document.querySelectorAll('.create-mode-panel').forEach(p => p.classList.add('hidden'));
      document.querySelectorAll('.create-mode-btn').forEach(b => {
        b.className = 'create-mode-btn px-4 py-2 rounded-lg text-sm font-medium bg-slate-100 text-slate-700';
      });
      document.getElementById('createMode-' + mode).classList.remove('hidden');
      document.getElementById('modeBtn-' + mode).className = 'create-mode-btn px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white';
    }

    function renderSingleStudentSelect() {
      const q = document.getElementById('singleStuSearch').value.trim().toLowerCase();
      const list = STATE.students.filter(s =>
        !q || s.FullName.toLowerCase().includes(q) || s.Cccd.includes(q) || (s.Email || '').toLowerCase().includes(q)
      );
      document.getElementById('singleStuSelect').innerHTML = list.map(s =>
        `<option value="${s.StudentId}">${esc(s.FullName)} — CCCD: ${esc(s.Cccd)}${s.HasSavedSignature ? ' [💾 Đã lưu chữ ký]' : ''} — ${esc(s.Email || 'Chưa có email')}</option>`
      ).join('');
    }

    function renderMultiStudentPicker() {
      const q = document.getElementById('multiStuSearch').value.trim().toLowerCase();
      const list = STATE.students.filter(s =>
        !q || s.FullName.toLowerCase().includes(q) || s.Cccd.includes(q) || (s.Room || '').toLowerCase().includes(q)
      );
      document.getElementById('multiStuTableBody').innerHTML = list.map(s => `
        <tr class="hover:bg-slate-50">
          <td class="p-2"><input type="checkbox" class="pick-stu-chk" value="${s.StudentId}" ${STATE.selectedStudentIds.has(s.StudentId) ? 'checked' : ''} onchange="togglePickStudent('${s.StudentId}', this.checked)" /></td>
          <td class="p-2 font-medium">${esc(s.FullName)} ${s.HasSavedSignature ? `<span class="ml-1 px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-semibold">💾 Đã lưu CK</span>` : ''}</td>
          <td class="p-2">${esc(s.Dob)}</td>
          <td class="p-2 font-mono">${esc(s.Cccd)}</td>
          <td class="p-2">${esc(s.Email || '-')}</td>
          <td class="p-2">${esc(s.Room || '-')}</td>
        </tr>
      `).join('');
      document.getElementById('multiSelectedCount').textContent = 'Đã chọn: ' + STATE.selectedStudentIds.size;
    }

    function togglePickStudent(id, checked) {
      if (checked) STATE.selectedStudentIds.add(id);
      else STATE.selectedStudentIds.delete(id);
      document.getElementById('multiSelectedCount').textContent = 'Đã chọn: ' + STATE.selectedStudentIds.size;
    }

    function toggleAllPickStudents(checked) {
      document.querySelectorAll('.pick-stu-chk').forEach(c => {
        c.checked = checked;
        if (checked) STATE.selectedStudentIds.add(c.value);
        else STATE.selectedStudentIds.delete(c.value);
      });
      document.getElementById('multiSelectedCount').textContent = 'Đã chọn: ' + STATE.selectedStudentIds.size;
    }

    function parseExcelFile(file, callback) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const raw = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
          const mapped = raw.map(row => {
            const get = (...keys) => {
              for (const k of Object.keys(row)) {
                const nk = k.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').trim();
                for (const target of keys) {
                  if (nk.includes(target)) return String(row[k] || '').trim();
                }
              }
              return '';
            };
            return {
              FullName: get('ho va ten', 'ho ten', 'fullname', 'ten sinh vien', 'ho, chu dem'),
              Dob: get('ngay sinh', 'dob', 'ngay, thang'),
              Gender: get('gioi tinh', 'gender'),
              Cccd: padCccd12Client(get('dinh danh', 'cccd', 'cmnd', 'so ddcn')),
              Phone: get('dien thoai', 'sdt', 'phone'),
              Email: get('email', 'mail'),
              Room: get('phong', 'room'),
              Note: get('ghi chu', 'note')
            };
          }).filter(r => r.FullName || r.Cccd);
          callback(mapped);
        } catch (err) {
          toast('Không đọc được file Excel: ' + err.message, 'error');
        }
      };
      reader.readAsArrayBuffer(file);
    }

    function handleBatchExcelFile(e) {
      const file = e.target.files[0];
      if (!file) return;
      parseExcelFile(file, (rows) => {
        STATE.batchExcelRows = rows;
        document.getElementById('btnCreateFromExcel').disabled = rows.length === 0;
        const wrap = document.getElementById('batchExcelPreviewWrap');
        wrap.classList.toggle('hidden', rows.length === 0);
        document.getElementById('batchExcelPreviewBody').innerHTML = rows.map((r, i) => `
          <tr>
            <td class="p-2">${i + 1}</td><td class="p-2 font-medium">${esc(r.FullName)}</td>
            <td class="p-2">${esc(r.Dob)}</td><td class="p-2 font-mono">${esc(r.Cccd)}</td>
            <td class="p-2">${esc(r.Phone)}</td><td class="p-2">${esc(r.Email)}</td>
          </tr>
        `).join('');
        toast(`Đã đọc ${rows.length} sinh viên từ file Excel.`);
      });
    }

    async function submitCreateBatch(mode) {
      const batchName = document.getElementById('newBatchName').value.trim();
      const note = document.getElementById('newBatchNote').value.trim();
      const sendInviteEmail = document.getElementById('chkAutoInviteOnCreate').checked;
      const autoApplySavedSignature = document.getElementById('chkAutoApplySavedSigOnCreate').checked;
      const savedSigTargetStatus = document.getElementById('selSavedSigCreateStatus').value;
      const payload = { mode, batchName, note, sendInviteEmail, autoApplySavedSignature, savedSigTargetStatus };

      if (mode === 'SINGLE') {
        const id = document.getElementById('singleStuSelect').value;
        if (!id) { toast('Vui lòng chọn 1 sinh viên.', 'warn'); return; }
        payload.studentIds = [id];
      } else if (mode === 'SELECTED') {
        const ids = Array.from(STATE.selectedStudentIds);
        if (ids.length === 0) { toast('Vui lòng tick chọn ít nhất 1 sinh viên.', 'warn'); return; }
        payload.studentIds = ids;
      } else if (mode === 'EXCEL') {
        if (STATE.batchExcelRows.length === 0) { toast('Vui lòng chọn file Excel hợp lệ.', 'warn'); return; }
        payload.excelRows = STATE.batchExcelRows;
      }

      const estCount = mode === 'SINGLE' ? 1 : (mode === 'SELECTED' ? payload.studentIds.length : payload.excelRows.length);
      if (sendInviteEmail && estCount > 2) {
        payload.deferInviteEmails = true;
      }

      try {
        showLoading(payload.deferInviteEmails ? 'Đang khởi tạo nhanh đợt hồ sơ...' : 'Đang khởi tạo đợt hồ sơ & gửi email mời ký...');
        const res = await runGAS('apiCreateBatch', STATE.token, payload);
        toast(res.message);
        document.getElementById('newBatchName').value = '';
        document.getElementById('newBatchNote').value = '';
        STATE.selectedStudentIds.clear();
        STATE.batchExcelRows = [];
        document.getElementById('batchExcelInput').value = '';
        document.getElementById('batchExcelPreviewWrap').classList.add('hidden');
        document.getElementById('btnCreateFromExcel').disabled = true;
        renderMultiStudentPicker();

        if (Array.isArray(res.batches)) {
          applyBatchesToUI(res.batches);
        } else {
          loadBatches();
        }
        if (mode === 'EXCEL') loadStudents();
        hideLoading();

        // Gửi email mời ký ngầm theo từng lô 15 sinh viên để giao diện mở khóa ngay lập tức
        if (Array.isArray(res.pendingInviteRegIds) && res.pendingInviteRegIds.length > 0) {
          sendPendingInvitesInBackgroundChunks(res.pendingInviteRegIds, res.batchName || batchName || 'đợt mới');
        }
      } catch (err) {
        hideLoading();
        toast(err.message, 'error');
      }
    }

    async function sendPendingInvitesInBackgroundChunks(regIds, batchLabel) {
      const chunkSize = 15;
      let totalSent = 0;
      for (let i = 0; i < regIds.length; i += chunkSize) {
        const chunk = regIds.slice(i, i + chunkSize);
        try {
          const mRes = await runGAS('apiSendInviteEmails', STATE.token, { regIds: chunk, onlyUnsigned: true });
          totalSent += (mRes && typeof mRes.sentCount === 'number') ? mRes.sentCount : chunk.length;
        } catch (err) {
          toast(`Lỗi gửi một phần email mời ký: ${err.message}`, 'warn');
          break;
        }
      }
      if (totalSent > 0) {
        toast(`✉ Đã gửi xong ${totalSent} email mời ký điện tử cho "${batchLabel}"!`);
        loadMailQuota();
      }
    }

    async function loadBatches() {
      try {
        const res = await runGAS('apiGetBatches', STATE.token);
        applyBatchesToUI(res.batches || []);
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    function renderBatchesList() {
      const el = document.getElementById('batchesList');
      if (STATE.batches.length === 0) {
        el.innerHTML = `<div class="text-center text-slate-400 py-8 text-sm">Chưa có đợt hồ sơ nào được tạo.</div>`;
        return;
      }
      const isAdmin = STATE.user.role === 'ADMIN';
      el.innerHTML = STATE.batches.map(b => `
        <div class="border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/60">
          <div class="space-y-1">
            <div class="font-bold text-slate-900">${esc(b.BatchName)}</div>
            <div class="text-xs text-slate-500">Mã đợt: ${esc(b.BatchId)} • Tạo bởi: ${esc(b.CreatedBy)} • ${esc(b.CreatedAt)}</div>
            <div class="flex flex-wrap gap-1.5 text-xs pt-1">
              <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">Tổng: ${b.Stats.total}</span>
              <span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">Chờ ký: ${b.Stats.choKy + b.Stats.thuHoi}</span>
              <span class="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-medium">Đã gửi: ${b.Stats.daGui}</span>
              <span class="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-medium">Kiểm tra xong: ${b.Stats.duHoSo}</span>
              <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium">Đăng ký xong: ${b.Stats.daDangKy || 0}</span>
              <span class="px-2 py-0.5 rounded bg-red-100 text-red-700 font-medium">Trả lại: ${b.Stats.boSung}</span>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="jumpToBatchUnsigned('${b.BatchId}')"
              class="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-xs font-semibold"
              title="Mở danh sách lọc riêng các sinh viên chưa ký tên của đợt này">
              🔍 Lọc chưa ký (${b.Stats.choKy + b.Stats.thuHoi + b.Stats.boSung})
            </button>
            <button type="button" onclick="openCongVanListModal('${b.BatchId}')"
              class="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded-lg text-xs font-semibold shadow-sm"
              title="Xuất danh sách tổng thể các hồ sơ của đợt này theo mẫu Word đính kèm Công văn (.docx / .xlsx), ngày hết hạn tạm trú bỏ trống">
              📋 Xuất DS Công văn (${b.Stats.total})
            </button>
            <button type="button" onclick="exportUnsignedByBatch('${b.BatchId}', '${esc(b.BatchName)}')"
              class="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold shadow-sm"
              title="Xuất ngay danh sách sinh viên chưa ký tên của đợt này ra file Excel (.xlsx)">
              📥 Xuất Excel chưa ký (${b.Stats.choKy + b.Stats.thuHoi + b.Stats.boSung})
            </button>
            <button onclick="sendInviteMailForBatch('${b.BatchId}', '${esc(b.BatchName)}')" class="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 rounded-lg text-xs font-semibold">
              Gửi mail mời ký (SV chưa ký)
            </button>
            <button onclick="markEntireBatchRegistered('${b.BatchId}', '${esc(b.BatchName)}')" class="px-3 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 rounded-lg text-xs font-semibold">
              Xác nhận cả đợt Đăng ký xong
            </button>
            ${b.WordUrl ? `<a href="${esc(b.WordUrl)}" target="_blank" class="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold">Tải Word tổng (.docx)</a>` : ''}
            ${b.PdfZipUrl ? `<a href="${esc(b.PdfZipUrl)}" target="_blank" class="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-semibold">Tải ZIP PDF</a>` : ''}
            ${b.PdfFolderUrl ? `<a href="${esc(b.PdfFolderUrl)}" target="_blank" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-medium">Thư mục PDF</a>` : ''}
            ${isAdmin ? `
              <button onclick="openExportModal('${b.BatchId}', '${esc(b.BatchName)}')" class="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold">
                ${b.WordUrl ? 'Xuất lại Word & PDF NĐ30' : 'Xuất Word & PDF NĐ30'}
              </button>
              <button onclick="deleteBatch('${b.BatchId}')" class="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 rounded-lg text-xs font-medium">Xóa</button>
            ` : ''}
          </div>
        </div>
      `).join('');
    }

    function openExportModal(batchId, batchName) {
      document.getElementById('exportBatchId').value = batchId;
      document.getElementById('exportBatchTitle').textContent = 'Đợt hồ sơ: ' + batchName;
      document.getElementById('exportMarkRegistered').checked = false;
      const incPdfEl = document.getElementById('exportIncludePdfs');
      if (incPdfEl) incPdfEl.checked = false;
      openModal('exportModal');
    }

    async function executeExportBatch() {
      const batchId = document.getElementById('exportBatchId').value;
      const signDateStr = document.getElementById('exportSignDate').value;
      const onlyVerified = document.getElementById('exportOnlyVerified').checked;
      const markAsRegistered = document.getElementById('exportMarkRegistered').checked;
      const incPdfEl = document.getElementById('exportIncludePdfs');
      const includeIndividualPdfs = markAsRegistered || Boolean(incPdfEl && incPdfEl.checked);
      closeModal('exportModal');
      try {
        showLoading(includeIndividualPdfs
          ? 'Đang tạo Word tổng (.docx) & tách PDF chuẩn Nghị định 30/2020/NĐ-CP...'
          : '⚡ Đang xuất siêu tốc File Word tổng (.docx) chuẩn Nghị định 30/2020/NĐ-CP...');
        const res = await runGAS('apiExportBatch', STATE.token, {
          batchId,
          signDateStr,
          onlyVerified,
          markAsRegistered,
          includeIndividualPdfs
        });
        toast(res.message);
        if (Array.isArray(res.batches)) {
          applyBatchesToUI(res.batches);
        } else {
          loadBatches();
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function deleteBatch(batchId) {
      if (!(await appConfirm('Xác nhận xóa đợt hồ sơ này cùng toàn bộ phiếu tạm trú liên quan?'))) return;
      try {
        showLoading('Đang xóa đợt hồ sơ...');
        const res = await runGAS('apiDeleteBatch', STATE.token, batchId);
        toast(res.message);
        loadBatches();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    // =========================================================================
    // DATA SINH VIÊN
    // =========================================================================
    function padCccd12Client(val) {
      if (val === null || val === undefined) return '';
      let s = String(val).trim().replace(/^'+/, '').trim();
      if (!s) return '';
      if (/^[+-]?\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(s)) {
        const n = Number(s.replace(',', '.'));
        if (Number.isFinite(n) && n > 0) s = String(Math.round(Math.abs(n)));
      }
      let digits = s.replace(/[^0-9]/g, '');
      if (!digits) return '';
      if (digits.length < 12) return digits.padStart(12, '0');
      while (digits.length > 12 && digits.startsWith('0')) digits = digits.slice(1);
      return digits;
    }

    function updateCccdSyncStatusBadge(syncStats, studentsList) {
      const badge = document.getElementById('cccdSyncStatusBadge');
      if (!badge) return;
      const list = Array.isArray(studentsList) ? studentsList : (STATE.students || []);
      const valid12 = list.filter(s => String(s.Cccd || '').length === 12).length;
      if (syncStats && typeof syncStats.rowsWithColK === 'number') {
        const updText = syncStats.updatedColE > 0 ? ` • Vừa bù số 0 cho ${syncStats.updatedColE} ô` : '';
        badge.textContent = `Đủ 12 số: ${valid12}/${list.length} SV (Cột K: ${syncStats.rowsWithColK} dòng${updText})`;
      } else {
        badge.textContent = `Đủ 12 số: ${valid12}/${list.length} SV`;
      }
    }

    async function syncStudentsCccdColKNow() {
      try {
        showLoading('Đang đồng bộ CCCD Cột K → Cột E (tịnh tiến cùng hàng, bù đủ 12 số)...');
        const res = await runGAS('apiSyncStudentsCccdColKToColE', STATE.token);
        if (res && res.ok) {
          STATE.students = res.students || STATE.students;
          document.getElementById('stuTotalBadge').textContent = STATE.students.length + ' sinh viên';
          updateCccdSyncStatusBadge(res.stats, STATE.students);
          renderStudentsTable();
          renderSingleStudentSelect();
          renderMultiStudentPicker();
          toast(res.message);
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function loadStudents() {
      try {
        const res = await runGAS('apiGetStudents', STATE.token);
        STATE.students = (res.students || []).map(s => Object.assign({}, s, { Cccd: padCccd12Client(s.Cccd) }));
        document.getElementById('stuTotalBadge').textContent = STATE.students.length + ' sinh viên';
        updateCccdSyncStatusBadge(res.cccdSync, STATE.students);
        renderStudentsTable();
        renderSingleStudentSelect();
        renderMultiStudentPicker();
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    function getFilteredMasterStudents() {
      const q = (document.getElementById('stuSearchInput') ? document.getElementById('stuSearchInput').value : '').trim().toLowerCase();
      const sigMode = document.getElementById('filterStuSigMode') ? document.getElementById('filterStuSigMode').value : 'ALL';
      return (STATE.students || []).filter(s => {
        const hasSig = Boolean(s.HasSavedSignature || s.SavedSignatureDataUrl);
        if (sigMode === 'NO_SIG' && hasSig) return false;
        if (sigMode === 'HAS_SIG' && !hasSig) return false;
        if (q) {
          const hit =
            (s.FullName || '').toLowerCase().includes(q) ||
            (s.Cccd || '').includes(q) ||
            (s.Phone || '').includes(q) ||
            (s.Email || '').toLowerCase().includes(q) ||
            (s.Room || '').toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      });
    }

    function renderStudentsTable() {
      const filtered = getFilteredMasterStudents();
      const totalUnsignedStu = (STATE.students || []).filter(s => !s.HasSavedSignature && !s.SavedSignatureDataUrl).length;
      const badge = document.getElementById('stuTotalBadge');
      if (badge) {
        badge.textContent = `${filtered.length}/${STATE.students.length} SV (chưa lưu CK: ${totalUnsignedStu})`;
      }
      const isAdmin = STATE.user.role === 'ADMIN';
      const tbody = document.getElementById('studentsTableBody');
      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-slate-400">Chưa có dữ liệu sinh viên.</td></tr>`;
        return;
      }
      tbody.innerHTML = filtered.map(s => {
        const cccdStr = padCccd12Client(s.Cccd);
        const is12 = cccdStr.length === 12;
        return `
        <tr class="hover:bg-slate-50">
          <td class="p-2.5 font-semibold text-slate-900">${esc(s.FullName)}</td>
          <td class="p-2.5">${esc(s.Dob)}</td>
          <td class="p-2.5">${esc(s.Gender)}</td>
          <td class="p-2.5 font-mono text-blue-800 font-medium whitespace-nowrap">
            <span>${esc(cccdStr)}</span>
            <span class="ml-1.5 inline-block px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold ${is12 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'}">${is12 ? '12 số' : (cccdStr.length + ' số')}</span>
          </td>
          <td class="p-2.5">${esc(s.Phone)}</td>
          <td class="p-2.5 text-xs text-slate-600">${esc(s.Email || '-')}<br/>Phòng: ${esc(s.Room || '-')}</td>
          <td class="p-2.5 text-center">
            ${s.SavedSignatureDataUrl
              ? `<img src="${s.SavedSignatureDataUrl}" class="h-9 w-20 mx-auto object-contain checkerboard rounded border" title="Đã lưu lúc: ${esc(s.SavedSignatureAt || '')}" />`
              : (s.HasSavedSignature
                  ? `<span class="inline-block px-2 py-0.5 rounded-full text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">✓ Đã lưu</span>`
                  : `<span class="text-xs text-slate-400">Chưa lưu</span>`)}
          </td>
          <td class="p-2.5 text-right whitespace-nowrap space-x-1">
            ${isAdmin ? `
              <button onclick="openAdminStudentVaultModal('${s.StudentId}')" class="px-2 py-1 text-xs bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded font-semibold" title="Tạo / cập nhật chữ ký lưu của sinh viên này">✍️ Chữ ký</button>
              <button onclick="openStudentModal('${s.StudentId}')" class="px-2.5 py-1 text-xs bg-blue-50 hover:bg-blue-100 text-blue-700 rounded font-medium">Sửa</button>
              <button onclick="deleteStudent('${s.StudentId}')" class="px-2.5 py-1 text-xs bg-red-50 hover:bg-red-100 text-red-700 rounded font-medium">Xóa</button>
            ` : '-'}
          </td>
        </tr>
      `;
      }).join('');
    }

    async function syncSavedSignaturesNow() {
      try {
        showLoading('Đang quét các hồ sơ đã ký & đồng bộ vào kho chữ ký lưu trữ...');
        const res = await runGAS('apiSyncSavedSignatures', STATE.token);
        if (res && res.ok) {
          if (res.students) {
            STATE.students = res.students.map(s => Object.assign({}, s, { Cccd: padCccd12Client(s.Cccd) }));
            renderStudentsTable();
            renderSingleStudentSelect();
            renderMultiStudentPicker();
          }
          toast(res.message);
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    function openStudentModal(studentId) {
      const s = studentId ? STATE.students.find(x => x.StudentId === studentId) : null;
      document.getElementById('studentModalTitle').textContent = s ? 'Chỉnh sửa thông tin sinh viên' : 'Thêm sinh viên mới';
      document.getElementById('stuFormId').value = s ? s.StudentId : '';
      document.getElementById('stuFormName').value = s ? s.FullName : '';
      document.getElementById('stuFormDob').value = s ? s.Dob : '';
      document.getElementById('stuFormGender').value = s ? (s.Gender || 'Nam') : 'Nam';
      document.getElementById('stuFormCccd').value = s ? s.Cccd : '';
      document.getElementById('stuFormPhone').value = s ? s.Phone : '';
      document.getElementById('stuFormEmail').value = s ? s.Email : '';
      document.getElementById('stuFormRoom').value = s ? s.Room : '';
      document.getElementById('stuFormNote').value = s ? s.Note : '';
      openModal('studentModal');
    }

    async function saveStudentForm() {
      const payload = {
        StudentId: document.getElementById('stuFormId').value,
        FullName: document.getElementById('stuFormName').value.trim(),
        Dob: document.getElementById('stuFormDob').value.trim(),
        Gender: document.getElementById('stuFormGender').value,
        Cccd: padCccd12Client(document.getElementById('stuFormCccd').value.trim()),
        Phone: document.getElementById('stuFormPhone').value.trim(),
        Email: document.getElementById('stuFormEmail').value.trim(),
        Room: document.getElementById('stuFormRoom').value.trim(),
        Note: document.getElementById('stuFormNote').value.trim()
      };
      try {
        showLoading('Đang lưu sinh viên...');
        const res = await runGAS('apiSaveStudent', STATE.token, payload);
        toast(res.message);
        closeModal('studentModal');
        loadStudents();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function deleteStudent(id) {
      if (!(await appConfirm('Xác nhận xóa sinh viên này khỏi Data?'))) return;
      try {
        showLoading('Đang xóa...');
        const res = await runGAS('apiDeleteStudent', STATE.token, id);
        toast(res.message);
        loadStudents();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    function handleImportStudentsExcel(e) {
      const file = e.target.files[0];
      if (!file) return;
      parseExcelFile(file, async (rows) => {
        if (rows.length === 0) { toast('Không tìm thấy dữ liệu hợp lệ trong file Excel.', 'warn'); return; }
        if (!(await appConfirm(`Import ${rows.length} sinh viên vào hệ thống và tự động tạo tài khoản đăng nhập?`))) return;
        try {
          showLoading('Đang import dữ liệu sinh viên...');
          const res = await runGAS('apiImportStudents', STATE.token, rows);
          toast(res.message);
          loadStudents();
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          hideLoading();
          e.target.value = '';
        }
      });
    }

    function downloadExcelTemplate() {
      const sample = [
        {
          'Họ và tên': 'Nguyễn Hồ Thảo Chi',
          'Ngày sinh': '28/02/2005',
          'Giới tính': 'Nữ',
          'Số định danh cá nhân': '054305000870',
          'Số điện thoại': '0912345678',
          'Email': 'chi.nht@gmail.com',
          'Phòng': 'A101'
        }
      ];
      const ws = XLSX.utils.json_to_sheet(sample);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'DanhSachSinhVien');
      XLSX.writeFile(wb, 'Mau_DanhSach_SinhVien_TamTru_CT01.xlsx');
    }

    function enforceExcelTextColumns(ws, textColIndices) {
      if (!ws || !ws['!ref']) return;
      const range = XLSX.utils.decode_range(ws['!ref']);
      for (let r = range.s.r + 1; r <= range.e.r; r++) {
        textColIndices.forEach(c => {
          const addr = XLSX.utils.encode_cell({ r, c });
          if (ws[addr] && ws[addr].v !== undefined && ws[addr].v !== null) {
            ws[addr].t = 's';
            ws[addr].v = String(ws[addr].v);
            ws[addr].z = '@';
          }
        });
      }
    }

    function makeSafeExcelSlug(text) {
      return String(text || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
        .replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 42) || 'TatCaDot';
    }

    function downloadRegistrationsExcelWorkbook(records, filePrefix, sheetTitle) {
      if (!records || records.length === 0) {
        toast('Không có sinh viên nào trong danh sách cần xuất Excel.', 'warn');
        return;
      }

      // Sắp xếp theo Phòng KTX -> Họ và tên để BQL KTX tiện gửi nhắc nhở theo từng phòng
      const sorted = records.slice().sort((a, b) => {
        const rmA = resolveRegistrationRoom(a) || 'ZZZZ';
        const rmB = resolveRegistrationRoom(b) || 'ZZZZ';
        const cmpRm = rmA.localeCompare(rmB, 'vi', { numeric: true });
        if (cmpRm !== 0) return cmpRm;
        return String(a.FullName || '').localeCompare(String(b.FullName || ''), 'vi');
      });

      const detailRows = sorted.map((r, idx) => {
        const meta = STATUS_META[r.Status] || { label: r.Status || 'Chờ ký' };
        const mailStatus = MAIL_TYPE_LABELS[r.LastMailType] || (r.InviteSentAt ? 'Đã gửi mail mời ký' : 'Chưa gửi mail');
        return {
          'STT': idx + 1,
          'Phòng KTX': resolveRegistrationRoom(r) || 'Chưa xếp phòng',
          'Họ và tên': r.FullName || '',
          'Ngày sinh': r.Dob || '',
          'Giới tính': r.Gender || '',
          'Số định danh cá nhân (CCCD)': padCccd12Client(r.Cccd),
          'Số điện thoại': String(r.Phone || ''),
          'Email sinh viên': r.Email || '',
          'Trạng thái chữ ký': isRegistrationUnsigned(r) ? ('Chưa ký (' + meta.label + ')') : ('Đã ký (' + meta.label + ')'),
          'Trạng thái gửi Mail': mailStatus,
          'Thời gian mời ký': r.InviteSentAt || '',
          'Đợt hồ sơ': r.BatchName || r.BatchId || '',
          'Mã hồ sơ': r.RegId || '',
          'Ghi chú': r.StaffNote || '',
          'Link ký trực tiếp (gửi Zalo/SMS)': r.DirectSignUrl || ''
        };
      });

      const wsDetail = XLSX.utils.json_to_sheet(detailRows);
      // Ép cột CCCD (index 5) và SĐT (index 6) luôn là Text '@' để Excel tuyệt đối không cắt mất số 0 ở đầu
      enforceExcelTextColumns(wsDetail, [5, 6]);
      wsDetail['!cols'] = [
        { wch: 6 },  { wch: 13 }, { wch: 26 }, { wch: 13 }, { wch: 10 },
        { wch: 24 }, { wch: 15 }, { wch: 28 }, { wch: 28 }, { wch: 22 },
        { wch: 20 }, { wch: 34 }, { wch: 18 }, { wch: 26 }, { wch: 48 }
      ];

      // Sheet 2: Thống kê gom nhóm theo Phòng KTX
      const byRoom = {};
      sorted.forEach(r => {
        const rm = resolveRegistrationRoom(r) || 'Chưa xếp phòng';
        if (!byRoom[rm]) byRoom[rm] = [];
        byRoom[rm].push(r);
      });
      const roomSummaryRows = Object.keys(byRoom).map((rm, idx) => ({
        'STT': idx + 1,
        'Phòng KTX': rm,
        'Số lượng SV': byRoom[rm].length,
        'Danh sách sinh viên': byRoom[rm].map(x => `${x.FullName}${x.Phone ? ' (' + x.Phone + ')' : ''}`).join(', ')
      }));
      roomSummaryRows.push({
        'STT': '',
        'Phòng KTX': 'TỔNG CỘNG',
        'Số lượng SV': sorted.length,
        'Danh sách sinh viên': ''
      });
      const wsRoom = XLSX.utils.json_to_sheet(roomSummaryRows);
      wsRoom['!cols'] = [{ wch: 6 }, { wch: 18 }, { wch: 14 }, { wch: 80 }];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, wsDetail, sheetTitle || 'SV_ChuaKy_CT01');
      XLSX.utils.book_append_sheet(wb, wsRoom, 'ThongKe_TheoPhong');

      const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const fileName = `${filePrefix}_${dateTag}.xlsx`;
      XLSX.writeFile(wb, fileName);
      toast(`📊 Đã xuất ${sorted.length} sinh viên ra tệp Excel "${fileName}"!`);
    }

    function exportUnsignedRegistrationsExcel() {
      const checkedIds = Array.from(document.querySelectorAll('.reg-chk:checked')).map(c => c.value);
      let list = [];
      let scopeSlug = 'TatCaDot';

      const batchSel = document.getElementById('filterRegBatch');
      if (batchSel && batchSel.value && batchSel.value !== 'ALL') {
        const foundB = (STATE.batches || []).find(b => b.BatchId === batchSel.value);
        scopeSlug = makeSafeExcelSlug(foundB ? foundB.BatchName : batchSel.value);
      }

      if (checkedIds.length > 0) {
        const idSet = new Set(checkedIds);
        list = (STATE.registrations || []).filter(r => idSet.has(r.RegId) && isRegistrationUnsigned(r));
        if (list.length === 0) {
          toast('Các dòng bạn đang tick chọn đều đã ký tên. Bỏ tick chọn để xuất toàn bộ SV chưa ký theo bộ lọc.', 'warn');
          return;
        }
        scopeSlug += '_DaChon';
      } else {
        list = getFilteredRegistrationsForReview({ status: 'UNSIGNED_ALL' });
      }

      if (list.length === 0) {
        toast('Tuyệt vời! Không còn sinh viên nào chưa ký tên trong phạm vi đang chọn.', 'warn');
        return;
      }
      downloadRegistrationsExcelWorkbook(list, `DanhSach_SV_ChuaKy_CT01_${scopeSlug}`, 'SV_ChuaKy_CT01');
    }

    function exportCurrentFilteredRegistrationsExcel() {
      const list = getFilteredRegistrationsForReview();
      if (list.length === 0) {
        toast('Danh sách đang lọc hiện không có hồ sơ nào để xuất Excel.', 'warn');
        return;
      }
      const statusVal = document.getElementById('filterRegStatus') ? document.getElementById('filterRegStatus').value : 'ALL';
      const batchVal = document.getElementById('filterRegBatch') ? document.getElementById('filterRegBatch').value : 'ALL';
      const foundB = (STATE.batches || []).find(b => b.BatchId === batchVal);
      const slug = makeSafeExcelSlug(foundB ? foundB.BatchName : batchVal) + (statusVal !== 'ALL' ? ('_' + statusVal) : '');
      downloadRegistrationsExcelWorkbook(list, `DanhSach_HoSo_CT01_${slug}`, 'DanhSach_HoSo_CT01');
    }

    function applyLocalDeletedRegistrations(deletedIds, latestBatches) {
      const delSet = new Set((deletedIds || []).map(String));
      STATE.registrations = (STATE.registrations || []).filter(r => !delSet.has(String(r.RegId)));
      if (Array.isArray(latestBatches)) {
        applyBatchesToUI(latestBatches);
      } else {
        // Tự tính lại thống kê từng đợt ngay trên trình duyệt
        (STATE.batches || []).forEach(b => {
          const rs = STATE.registrations.filter(r => r.BatchId === b.BatchId);
          b.Stats = {
            total: rs.length,
            choKy: rs.filter(x => x.Status === 'CHO_KY').length,
            daGui: rs.filter(x => x.Status === 'DA_GUI').length,
            thuHoi: rs.filter(x => x.Status === 'THU_HOI').length,
            boSung: rs.filter(x => x.Status === 'YEU_CAU_BO_SUNG').length,
            duHoSo: rs.filter(x => x.Status === 'DU_HO_SO').length,
            daDangKy: rs.filter(x => x.Status === 'DA_DANG_KY').length
          };
        });
        applyBatchesToUI(STATE.batches);
      }
      refreshRoomFilterDropdown();
      renderReviewStats();
      renderRegistrationsTable();
    }

    async function deleteSingleUnsignedReg(regId) {
      const r = (STATE.registrations || []).find(x => x.RegId === regId);
      if (!r) return;
      if (!isRegistrationUnsigned(r)) {
        toast('Chỉ được xóa các hồ sơ chưa ký tên (hồ sơ đã ký được khóa bảo vệ).', 'warn');
        return;
      }
      const roomTxt = resolveRegistrationRoom(r);
      const ok = await appConfirm(
        `Xác nhận xóa hồ sơ chưa ký của sinh viên "${r.FullName}" (CCCD: ${r.Cccd}${roomTxt ? ', Phòng ' + roomTxt : ''}) khỏi đợt "${r.BatchName}" do đã chuyển ra khỏi KTX?`,
        'Xóa hồ sơ chưa ký khỏi đợt'
      );
      if (!ok) return;

      try {
        showLoading('Đang xóa hồ sơ chưa ký & cập nhật sĩ số đợt...');
        const res = await runGAS('apiDeleteUnsignedRegistrations', STATE.token, {
          regIds: [regId],
          reason: 'Sinh viên đã chuyển ra khỏi KTX'
        });
        applyLocalDeletedRegistrations(res.deletedRegIds || [regId], res.batches);
        toast(res.message);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function deleteSelectedUnsignedRegs() {
      const checkedIds = Array.from(document.querySelectorAll('.reg-chk:checked')).map(c => c.value);
      if (checkedIds.length === 0) {
        toast('Vui lòng tick chọn các hồ sơ sinh viên chưa ký cần xóa (VD: các sinh viên đã chuyển ra khỏi KTX).', 'warn');
        return;
      }
      const idSet = new Set(checkedIds);
      const selectedRegs = (STATE.registrations || []).filter(r => idSet.has(r.RegId));
      const unsignedRegs = selectedRegs.filter(isRegistrationUnsigned);
      const signedCount = selectedRegs.length - unsignedRegs.length;

      if (unsignedRegs.length === 0) {
        toast('Các hồ sơ bạn đang tick chọn đều đã ký hợp lệ nên không thể xóa. Chỉ được xóa hồ sơ chưa ký!', 'warn');
        return;
      }

      const warnSigned = signedCount > 0
        ? ` (Lưu ý: hệ thống sẽ tự động giữ lại ${signedCount} hồ sơ đã ký hợp lệ đang được tick kèm).`
        : '';
      const ok = await appConfirm(
        `Xác nhận xóa ${unsignedRegs.length} hồ sơ chưa ký đã chọn khỏi đợt hồ sơ (do sinh viên đã chuyển ra KTX)? Tổng số sinh viên của đợt sẽ tự động giảm tương ứng.${warnSigned}`,
        'Xóa hàng loạt hồ sơ chưa ký'
      );
      if (!ok) return;

      try {
        showLoading(`Đang xóa ${unsignedRegs.length} hồ sơ chưa ký & cập nhật sĩ số đợt...`);
        const res = await runGAS('apiDeleteUnsignedRegistrations', STATE.token, {
          regIds: unsignedRegs.map(r => r.RegId),
          reason: 'Sinh viên đã chuyển ra khỏi KTX'
        });
        applyLocalDeletedRegistrations(res.deletedRegIds || unsignedRegs.map(r => r.RegId), res.batches);
        toast(res.message);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    // =========================================================================
    // XUẤT DANH SÁCH TỔNG THỂ HỒ SƠ ĐÍNH KÈM CÔNG VĂN (.DOCX CHUẨN OOXML & .XLSX)
    // Khớp 100% biểu mẫu: 01_CONG VAN DE NGHI ĐĂNG KÝ TẠM TRÚ TẠM VĂNG CHO SV
    // Cột 5 ("Thời gian tạm trú" / ngày hết hạn tạm trú) để trống hoàn toàn.
    // =========================================================================
    function buildCongVanSubHeaderText() {
      const num = (document.getElementById('cvDocNumber') ? document.getElementById('cvDocNumber').value : '').trim();
      const sym = (document.getElementById('cvDocSymbol') ? document.getElementById('cvDocSymbol').value : '/ĐHSP-PHLA').trim() || '/ĐHSP-PHLA';
      const day = (document.getElementById('cvDocDay') ? document.getElementById('cvDocDay').value : '').trim();
      const month = (document.getElementById('cvDocMonth') ? document.getElementById('cvDocMonth').value : '').trim();
      const year = (document.getElementById('cvDocYear') ? document.getElementById('cvDocYear').value : '').trim() || String(new Date().getFullYear());

      const numPart = num ? ` ${num}${sym}` : `       ${sym}`;
      const dayPart = day ? ` ${day.padStart(2, '0')} ` : '    ';
      const monthPart = month ? ` ${month.padStart(2, '0')} ` : '     ';
      return `Đính kèm theo công văn số${numPart} ngày${dayPart}tháng${monthPart}năm ${year}`;
    }

    function getCongVanTargetRegistrations() {
      const batchId = document.getElementById('cvBatchSelect') ? document.getElementById('cvBatchSelect').value : 'ALL';
      const scope = document.getElementById('cvScopeSelect') ? document.getElementById('cvScopeSelect').value : 'ALL_IN_BATCH';
      let list = (STATE.registrations || []).slice().reverse(); // Theo đúng thứ tự danh sách gốc từ trên xuống dưới
      if (batchId && batchId !== 'ALL') {
        list = list.filter(r => r.BatchId === batchId);
      }
      if (scope === 'SIGNED_ONLY') {
        list = list.filter(r => !isRegistrationUnsigned(r));
      } else if (scope === 'VERIFIED_ONLY') {
        list = list.filter(r => r.Status === 'DU_HO_SO' || r.Status === 'DA_DANG_KY');
      }
      return list;
    }

    function updateCongVanPreviewSummary() {
      const subEl = document.getElementById('cvSubHeaderPreview');
      if (subEl) subEl.textContent = buildCongVanSubHeaderText();
      const list = getCongVanTargetRegistrations();
      const cntEl = document.getElementById('cvSummaryCountLine');
      if (cntEl) cntEl.textContent = `Danh sách tổng cộng có ${list.length} sinh viên đăng ký.`;
    }

    async function openCongVanListModal(preselectBatchId = '') {
      if (!STATE.batches || STATE.batches.length === 0) {
        await loadBatches();
      }
      if (!STATE.registrations || STATE.registrations.length === 0) {
        await loadRegistrations(false);
      }
      const sel = document.getElementById('cvBatchSelect');
      if (sel) {
        const currentFilterBatch = document.getElementById('filterRegBatch') ? document.getElementById('filterRegBatch').value : 'ALL';
        sel.innerHTML = (STATE.batches || []).map(b =>
          `<option value="${esc(b.BatchId)}">${esc(b.BatchName)} (${b.Stats ? b.Stats.total : 0} hồ sơ)</option>`
        ).join('') + ((STATE.batches || []).length > 1 ? `<option value="ALL">Tất cả các đợt gộp chung (${STATE.registrations.length} hồ sơ)</option>` : '');

        const targetB = preselectBatchId || (currentFilterBatch !== 'ALL' ? currentFilterBatch : ((STATE.batches[0] && STATE.batches[0].BatchId) || 'ALL'));
        if (Array.from(sel.options).some(o => o.value === targetB)) {
          sel.value = targetB;
        }
      }
      const yearInput = document.getElementById('cvDocYear');
      if (yearInput && !yearInput.value) {
        yearInput.value = String(new Date().getFullYear());
      }
      updateCongVanPreviewSummary();
      openModal('congVanListModal');
    }

    function xmlEscDocx(s) {
      return String(s === null || s === undefined ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
    }

    // Bộ đóng gói ZIP chuẩn (Store / CRC32 UTF-8) thuần JavaScript tạo tệp .docx mở trực tiếp trên Microsoft Word
    const __CRC32_TABLE__ = (() => {
      const tbl = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
          c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        tbl[n] = c >>> 0;
      }
      return tbl;
    })();

    function computeCrc32Bytes(u8) {
      let crc = 0xFFFFFFFF;
      for (let i = 0; i < u8.length; i++) {
        crc = (__CRC32_TABLE__[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8)) >>> 0;
      }
      return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    function packStoredZipArchive(entries) {
      const enc = new TextEncoder();
      const localParts = [];
      const centralParts = [];
      let offset = 0;

      entries.forEach(ent => {
        const nameBytes = enc.encode(ent.name);
        const dataBytes = (ent.data instanceof Uint8Array) ? ent.data : enc.encode(String(ent.data));
        const crc = computeCrc32Bytes(dataBytes);
        const size = dataBytes.length;

        const lh = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(lh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
        lv.setUint16(8, 0, true);      // Store (no compression)
        lv.setUint16(10, 0, true);
        lv.setUint16(12, 0x21, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true);
        lv.setUint32(22, size, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        lh.set(nameBytes, 30);

        localParts.push(lh, dataBytes);

        const ch = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, 0, true);
        cv.setUint16(14, 0x21, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        ch.set(nameBytes, 46);
        centralParts.push(ch);

        offset += lh.length + size;
      });

      const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, entries.length, true);
      ev.setUint16(10, entries.length, true);
      ev.setUint32(12, centralSize, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);

      const totalLen = offset + centralSize + 22;
      const out = new Uint8Array(totalLen);
      let pos = 0;
      localParts.forEach(p => { out.set(p, pos); pos += p.length; });
      centralParts.forEach(p => { out.set(p, pos); pos += p.length; });
      out.set(eocd, pos);
      return out;
    }

    function buildCongVanDocxBytes(records, subHeaderText) {
      const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

      const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

      const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

      const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="26"/>
        <w:szCs w:val="26"/>
        <w:color w:val="000000"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>
      <w:sz w:val="26"/>
      <w:szCs w:val="26"/>
      <w:color w:val="000000"/>
    </w:rPr>
  </w:style>
</w:styles>`;

      const rPrNormal = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:color w:val="000000"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>';
      const rPrBold = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:b/><w:bCs/><w:color w:val="000000"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>';
      const rPrItalic = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:i/><w:iCs/><w:color w:val="000000"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>';

      const headerCells = [
        { w: 1776, text: 'Số ĐDCN', ind: '' },
        { w: 3017, text: 'Họ và tên', ind: '' },
        { w: 1401, text: 'Ngày sinh', ind: '' },
        { w: 1099, text: 'Giới Tính', ind: '<w:ind w:left="-67" w:right="-43"/>' },
        { w: 1774, text: 'Thời gian tạm trú', ind: '' }
      ].map(col =>
        `<w:tc><w:tcPr><w:tcW w:w="${col.w}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>` +
        `<w:p><w:pPr>${col.ind}<w:jc w:val="center"/></w:pPr><w:r>${rPrBold}<w:t xml:space="preserve">${xmlEscDocx(col.text)}</w:t></w:r></w:p></w:tc>`
      ).join('');

      const bodyRowsXml = records.map(r => {
        const cccd12 = padCccd12Client(r.Cccd);
        const fullName = String(r.FullName || '').trim();
        const dob = String(r.Dob || '').trim();
        const gender = String(r.Gender || '').trim();
        // Cột 5 "Thời gian tạm trú" (ngày hết hạn tạm trú) để trống hoàn toàn theo yêu cầu
        return `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="300"/><w:jc w:val="center"/></w:trPr>` +
          `<w:tc><w:tcPr><w:tcW w:w="1776" w:type="dxa"/><w:noWrap/><w:vAlign w:val="bottom"/></w:tcPr><w:p><w:r>${rPrNormal}<w:t>${xmlEscDocx(cccd12)}</w:t></w:r></w:p></w:tc>` +
          `<w:tc><w:tcPr><w:tcW w:w="3017" w:type="dxa"/><w:noWrap/><w:vAlign w:val="bottom"/></w:tcPr><w:p><w:r>${rPrNormal}<w:t xml:space="preserve">${xmlEscDocx(fullName)}</w:t></w:r></w:p></w:tc>` +
          `<w:tc><w:tcPr><w:tcW w:w="1401" w:type="dxa"/><w:noWrap/><w:vAlign w:val="bottom"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>${rPrNormal}<w:t>${xmlEscDocx(dob)}</w:t></w:r></w:p></w:tc>` +
          `<w:tc><w:tcPr><w:tcW w:w="1099" w:type="dxa"/><w:noWrap/><w:vAlign w:val="bottom"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>${rPrNormal}<w:t>${xmlEscDocx(gender)}</w:t></w:r></w:p></w:tc>` +
          `<w:tc><w:tcPr><w:tcW w:w="1774" w:type="dxa"/><w:noWrap/><w:vAlign w:val="bottom"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p></w:tc>` +
          `</w:tr>`;
      }).join('');

      const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>${rPrBold}<w:t>DANH SÁCH ĐĂNG KÝ TẠM TRÚ</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>${rPrBold}<w:t>tại Trường Đại học Sư phạm Thành phố Hồ Chí Minh Phân hiệu Long An</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>${rPrItalic}<w:t xml:space="preserve">${xmlEscDocx(subHeaderText)}</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="9067" w:type="dxa"/>
        <w:jc w:val="center"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="0" w:type="dxa"/>
          <w:left w:w="108" w:type="dxa"/>
          <w:bottom w:w="0" w:type="dxa"/>
          <w:right w:w="108" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="1776"/>
        <w:gridCol w:w="3017"/>
        <w:gridCol w:w="1401"/>
        <w:gridCol w:w="1099"/>
        <w:gridCol w:w="1774"/>
      </w:tblGrid>
      <w:tr><w:trPr><w:tblHeader/><w:trHeight w:val="300"/><w:jc w:val="center"/></w:trPr>${headerCells}</w:tr>
      ${bodyRowsXml}
    </w:tbl>
    <w:p/>
    <w:p><w:r>${rPrNormal}<w:t xml:space="preserve">Danh sách tổng cộng có ${records.length} sinh viên đăng ký.</w:t></w:r></w:p>
    <w:sectPr>
      <w:pgSz w:w="11907" w:h="16840" w:code="9"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1418" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

      return packStoredZipArchive([
        { name: '[Content_Types].xml', data: contentTypesXml },
        { name: '_rels/.rels', data: rootRelsXml },
        { name: 'word/_rels/document.xml.rels', data: docRelsXml },
        { name: 'word/styles.xml', data: stylesXml },
        { name: 'word/document.xml', data: documentXml }
      ]);
    }

    function executeExportCongVanList(format = 'DOCX') {
      const list = getCongVanTargetRegistrations();
      if (list.length === 0) {
        toast('Không có hồ sơ nào trong phạm vi đã chọn để xuất danh sách.', 'warn');
        return;
      }

      const batchId = document.getElementById('cvBatchSelect') ? document.getElementById('cvBatchSelect').value : 'ALL';
      const batchObj = (STATE.batches || []).find(b => b.BatchId === batchId);
      const batchSlug = makeSafeExcelSlug(batchObj ? batchObj.BatchName : batchId);
      const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const subHeaderText = buildCongVanSubHeaderText();

      if (format === 'XLSX') {
        const aoa = [
          ['DANH SÁCH ĐĂNG KÝ TẠM TRÚ'],
          ['tại Trường Đại học Sư phạm Thành phố Hồ Chí Minh Phân hiệu Long An'],
          [subHeaderText],
          [],
          ['Số ĐDCN', 'Họ và tên', 'Ngày sinh', 'Giới Tính', 'Thời gian tạm trú']
        ];
        list.forEach(r => {
          aoa.push([
            padCccd12Client(r.Cccd),
            String(r.FullName || '').trim(),
            String(r.Dob || '').trim(),
            String(r.Gender || '').trim(),
            '' // Ngày hết hạn tạm trú bỏ trống
          ]);
        });
        aoa.push([]);
        aoa.push([`Danh sách tổng cộng có ${list.length} sinh viên đăng ký.`]);

        const ws = XLSX.utils.aoa_to_sheet(aoa);
        // Ép cột Số ĐDCN (cột A, từ dòng 6) là Text '@' để không mất số 0 ở đầu
        for (let idx = 0; idx < list.length; idx++) {
          const cellAddr = XLSX.utils.encode_cell({ r: 5 + idx, c: 0 });
          if (ws[cellAddr]) {
            ws[cellAddr].t = 's';
            ws[cellAddr].v = String(ws[cellAddr].v);
            ws[cellAddr].z = '@';
          }
        }
        ws['!cols'] = [{ wch: 18 }, { wch: 28 }, { wch: 14 }, { wch: 11 }, { wch: 18 }];
        ws['!merges'] = [
          { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
          { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } },
          { s: { r: 2, c: 0 }, e: { r: 2, c: 4 } }
        ];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'DanhSach_TamTru');
        const xlsxName = `DanhSach_DangKy_TamTru_${batchSlug}_${dateTag}.xlsx`;
        XLSX.writeFile(wb, xlsxName);
        closeModal('congVanListModal');
        toast(`📊 Đã xuất danh sách tổng thể (${list.length} SV, bỏ trống ngày hết hạn) ra Excel "${xlsxName}"!`);
        return;
      }

      const docxBytes = buildCongVanDocxBytes(list, subHeaderText);
      const blob = new Blob([docxBytes], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      });
      const url = URL.createObjectURL(blob);
      const docxName = `DanhSach_DangKy_TamTru_${batchSlug}_${dateTag}.docx`;
      const a = document.createElement('a');
      a.href = url;
      a.download = docxName;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 400);
      closeModal('congVanListModal');
      toast(`📄 Đã xuất danh sách tổng thể (${list.length} SV, bỏ trống Thời gian tạm trú) ra Word "${docxName}"!`);
    }

    async function jumpToBatchUnsigned(batchId) {
      switchTab('review');
      if (!STATE.registrations || STATE.registrations.length === 0) {
        await loadRegistrations(false);
      }
      const batchSel = document.getElementById('filterRegBatch');
      const statusSel = document.getElementById('filterRegStatus');
      const roomSel = document.getElementById('filterRegRoom');
      if (batchSel) batchSel.value = batchId;
      refreshRoomFilterDropdown();
      if (roomSel) roomSel.value = 'ALL';
      if (statusSel) statusSel.value = 'UNSIGNED_ALL';
      renderReviewStats();
      renderRegistrationsTable();
    }

    async function exportUnsignedByBatch(batchId, batchName) {
      if (!STATE.registrations || STATE.registrations.length === 0) {
        await loadRegistrations(false);
      }
      const list = (STATE.registrations || []).filter(r => r.BatchId === batchId && isRegistrationUnsigned(r));
      if (list.length === 0) {
        toast(`Tất cả sinh viên trong đợt "${batchName}" đều đã có chữ ký!`, 'warn');
        return;
      }
      downloadRegistrationsExcelWorkbook(list, `DanhSach_SV_ChuaKy_CT01_${makeSafeExcelSlug(batchName || batchId)}`, 'SV_ChuaKy_CT01');
    }

    function exportUnsignedMasterStudentsExcel() {
      const unsignedStudents = getFilteredMasterStudents().filter(s => !s.HasSavedSignature && !s.SavedSignatureDataUrl);
      if (unsignedStudents.length === 0) {
        toast('Không có sinh viên nào chưa lưu chữ ký trong danh sách hiện tại.', 'warn');
        return;
      }
      const sorted = unsignedStudents.slice().sort((a, b) => {
        const rmA = String(a.Room || 'ZZZZ');
        const rmB = String(b.Room || 'ZZZZ');
        const cmp = rmA.localeCompare(rmB, 'vi', { numeric: true });
        return cmp !== 0 ? cmp : String(a.FullName || '').localeCompare(String(b.FullName || ''), 'vi');
      });
      const data = sorted.map((s, idx) => ({
        'STT': idx + 1,
        'Phòng KTX': s.Room || 'Chưa xếp phòng',
        'Họ và tên': s.FullName || '',
        'Ngày sinh': s.Dob || '',
        'Giới tính': s.Gender || '',
        'Số định danh cá nhân (CCCD)': padCccd12Client(s.Cccd),
        'Số điện thoại': String(s.Phone || ''),
        'Email': s.Email || '',
        'Trạng thái chữ ký': 'Chưa ký / Chưa lưu chữ ký',
        'Ghi chú': s.Note || ''
      }));
      const ws = XLSX.utils.json_to_sheet(data);
      enforceExcelTextColumns(ws, [5, 6]);
      ws['!cols'] = [
        { wch: 6 }, { wch: 14 }, { wch: 26 }, { wch: 13 }, { wch: 10 },
        { wch: 24 }, { wch: 15 }, { wch: 28 }, { wch: 24 }, { wch: 24 }
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'SV_ChuaCoChuKy');
      const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const fname = `Data_SV_ChuaKy_KTX_LongAn_${dateTag}.xlsx`;
      XLSX.writeFile(wb, fname);
      toast(`📊 Đã xuất ${sorted.length} sinh viên chưa có chữ ký ra tệp "${fname}"!`);
    }

    function exportStudentsExcel() {
      const sourceList = getFilteredMasterStudents();
      const data = sourceList.map((s, idx) => ({
        'STT': idx + 1,
        'Họ và tên': s.FullName,
        'Ngày sinh': s.Dob,
        'Giới tính': s.Gender,
        'Số định danh cá nhân': padCccd12Client(s.Cccd),
        'Số điện thoại': String(s.Phone || ''),
        'Email': s.Email,
        'Phòng': s.Room,
        'Chữ ký lưu': (s.HasSavedSignature || s.SavedSignatureDataUrl) ? 'Đã lưu' : 'Chưa ký',
        'Ghi chú': s.Note
      }));
      const ws = XLSX.utils.json_to_sheet(data);
      enforceExcelTextColumns(ws, [4, 5]);
      ws['!cols'] = [
        { wch: 6 }, { wch: 26 }, { wch: 13 }, { wch: 10 }, { wch: 22 },
        { wch: 15 }, { wch: 28 }, { wch: 12 }, { wch: 14 }, { wch: 24 }
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'DataSinhVien');
      XLSX.writeFile(wb, 'Data_SinhVien_KTX_LongAn.xlsx');
    }

    async function syncAllStudentAccounts() {
      try {
        showLoading('Đang đồng bộ CCCD 12 số & tài khoản sinh viên...');
        const res = await runGAS('apiSyncAllStudentAccounts', STATE.token);
        toast(res.message);
        await loadStudents();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    // =========================================================================
    // QUẢN LÝ TÀI KHOẢN & CẤU HÌNH HỆ THỐNG (ADMIN)
    // =========================================================================
    async function loadUsers() {
      try {
        const res = await runGAS('apiGetUsers', STATE.token);
        STATE.users = res.users || [];
        renderUsersTable();
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    function renderUsersTable() {
      const role = document.getElementById('filterUserRole').value;
      const q = document.getElementById('filterUserSearch').value.trim().toLowerCase();
      const list = STATE.users.filter(u =>
        (role === 'ALL' || u.Role === role) &&
        (!q || u.Username.toLowerCase().includes(q) || u.FullName.toLowerCase().includes(q))
      );
      document.getElementById('usersTableBody').innerHTML = list.map(u => `
        <tr class="hover:bg-slate-50">
          <td class="p-2.5 font-mono font-medium">${esc(u.Username)}</td>
          <td class="p-2.5 font-semibold">${esc(u.FullName)}</td>
          <td class="p-2.5"><span class="px-2 py-0.5 rounded text-xs font-semibold ${u.Role === 'ADMIN' ? 'bg-purple-100 text-purple-800' : (u.Role === 'STAFF' ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-700')}">${u.Role}</span></td>
          <td class="p-2.5"><span class="px-2 py-0.5 rounded text-xs font-semibold ${u.Status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">${u.Status}</span></td>
          <td class="p-2.5 text-xs text-slate-500">${esc(u.LastLogin || '-')}</td>
          <td class="p-2.5 text-right space-x-1 whitespace-nowrap">
            <button onclick="resetUserPwd('${esc(u.Username)}')" class="px-2.5 py-1 text-xs bg-amber-100 hover:bg-amber-200 text-amber-900 rounded">Đặt lại MK</button>
            <button onclick="toggleUserStatus('${esc(u.Username)}')" class="px-2.5 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded">${u.Status === 'ACTIVE' ? 'Khóa' : 'Mở khóa'}</button>
          </td>
        </tr>
      `).join('');
    }

    function openUserModal() {
      document.getElementById('usrFormUsername').value = '';
      document.getElementById('usrFormFullName').value = '';
      document.getElementById('usrFormRole').value = 'STAFF';
      document.getElementById('usrFormPassword').value = '';
      openModal('userModal');
    }

    async function saveUserForm() {
      try {
        showLoading('Đang lưu tài khoản...');
        const res = await runGAS('apiSaveUser', STATE.token, {
          Username: document.getElementById('usrFormUsername').value.trim(),
          FullName: document.getElementById('usrFormFullName').value.trim(),
          Role: document.getElementById('usrFormRole').value,
          Password: document.getElementById('usrFormPassword').value
        });
        toast(res.message);
        closeModal('userModal');
        loadUsers();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function toggleUserStatus(username) {
      try {
        showLoading('Đang cập nhật...');
        const res = await runGAS('apiToggleUserStatus', STATE.token, username);
        toast(res.message);
        loadUsers();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function resetUserPwd(username) {
      const pwd = await appPrompt('Nhập mật khẩu mới cho tài khoản ' + username + ' (tối thiểu 6 ký tự):', 'Đặt lại mật khẩu');
      if (!pwd) return;
      try {
        showLoading('Đang đặt lại mật khẩu...');
        const res = await runGAS('apiResetPassword', STATE.token, username, pwd);
        toast(res.message);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    function openChangePwdModal() {
      document.getElementById('oldPwdInput').value = '';
      document.getElementById('newPwdInput').value = '';
      document.getElementById('confirmPwdInput').value = '';
      openModal('pwdModal');
    }

    async function submitChangePassword() {
      const oldP = document.getElementById('oldPwdInput').value;
      const newP = document.getElementById('newPwdInput').value;
      const cfP = document.getElementById('confirmPwdInput').value;
      if (newP !== cfP) { toast('Mật khẩu nhập lại không khớp.', 'error'); return; }
      try {
        showLoading('Đang đổi mật khẩu...');
        const res = await runGAS('apiChangePassword', STATE.token, oldP, newP);
        toast(res.message);
        closeModal('pwdModal');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function loadConfig() {
      try {
        const res = await runGAS('apiGetConfig', STATE.token);
        const c = res.config || {};
        STATE.pendingHeadSigBase64 = '';
        STATE.clearHeadSigFlag = false;
        document.getElementById('cfgMauHeader').value = c.MAU_VAN_BAN_HEADER || '';
        document.getElementById('cfgCoQuan').value = c.CO_QUAN_CONG_AN || '';
        document.getElementById('cfgDiaDanh').value = c.DIA_DANH || '';
        document.getElementById('cfgNoiDung').value = c.NOI_DUNG_DE_NGHI || '';
        document.getElementById('cfgTenDonVi').value = c.TEN_DON_VI || '';
        document.getElementById('cfgAllowEdit').value = c.ALLOW_STUDENT_EDIT_CONTACT || 'TRUE';
        document.getElementById('cfgTenChuHo').value = c.TEN_CHU_HO || '';
        document.getElementById('cfgChucVuChuHo').value = c.CHUC_VU_CHU_HO || 'Đại diện Ban Quản lý KTX';
        document.getElementById('cfgCccdChuHo').value = c.SO_DDCN_CHU_HO || '';
        document.getElementById('cfgQuanHeChuHo').value = c.QUAN_HE_CHU_HO || 'Sinh viên nội trú';
        document.getElementById('cfgYKienChuHo').value = c.Y_KIEN_CHU_HO || 'Đồng ý cho đăng ký tạm trú';
        const effUrl = normalizePublicExecUrlClient(c.WEB_APP_URL || c.EFFECTIVE_WEB_APP_URL || '');
        document.getElementById('cfgWebAppUrl').value = effUrl;
        const diagEl = document.getElementById('cfgUrlDiagMsg');
        if (res.urlStatus && res.urlStatus.isDevUrl) {
          diagEl.className = 'text-[11px] mt-1 text-red-600 font-semibold';
          diagEl.textContent = 'Đang là link /dev (bắt đăng nhập). Vui lòng thay bằng link đuôi /exec từ mục Triển khai!';
        } else if (effUrl) {
          diagEl.className = 'text-[11px] mt-1 text-emerald-700 font-medium';
          diagEl.textContent = 'Đường dẫn công khai hợp lệ (đã tự động chuẩn hóa chống đòi đăng nhập mail tổ chức).';
        } else {
          diagEl.textContent = '';
        }
        document.getElementById('cfgSignExpDays').value = c.SIGN_TOKEN_EXP_DAYS || '30';
        document.getElementById('cfgAutoMailSigned').value = c.AUTO_EMAIL_ON_SIGNED || 'TRUE';
        document.getElementById('cfgAutoMailChecked').value = c.AUTO_EMAIL_ON_CHECKED || 'TRUE';
        document.getElementById('cfgAutoMailRegistered').value = c.AUTO_EMAIL_ON_REGISTERED || 'TRUE';
        document.getElementById('cfgAutoMailCreate').value = c.AUTO_EMAIL_ON_CREATE || 'TRUE';
        STATE.savedHeadSignatures = res.savedHeadSignatures || [];
        renderHeadSigPreview(c.CHU_KY_CHU_HO_DATA_URL || '');
        renderHeadSigVaultList();
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    function renderHeadSigVaultList() {
      const list = STATE.savedHeadSignatures || [];
      const badge = document.getElementById('headSigVaultCountBadge');
      const wrap = document.getElementById('headSigVaultList');
      if (!badge || !wrap) return;
      badge.textContent = `${list.length} mẫu đã lưu`;

      if (list.length === 0) {
        wrap.innerHTML = `<div class="sm:col-span-2 lg:col-span-3 text-slate-500 italic py-2">Chưa có mẫu chữ ký Chủ hộ nào trong kho. Hãy tải ảnh / ký trực tiếp ở trên rồi bấm "Lưu mẫu chữ ký & con dấu BQL này vào kho dùng về sau".</div>`;
        return;
      }

      wrap.innerHTML = list.map(item => `
        <div class="bg-white border border-indigo-200 rounded-xl p-2.5 flex flex-col justify-between gap-2 shadow-sm">
          <div>
            <div class="font-bold text-slate-900 truncate" title="${esc(item.label)}">${esc(item.label)}</div>
            <div class="text-[11px] text-slate-500">Người ký: <b>${esc(item.tenChuHo || '-')}</b> • ${esc(item.savedAt || '')}</div>
          </div>
          <div class="h-14 rounded-lg border border-slate-200 checkerboard flex items-center justify-center p-1">
            ${item.dataUrl
              ? `<img src="${item.dataUrl}" class="max-h-12 max-w-full object-contain" alt="Mẫu BQL" />`
              : `<span class="text-[11px] text-slate-400">Đã lưu trên Drive</span>`}
          </div>
          <div class="flex items-center justify-end gap-1.5">
            <button type="button" onclick="applyHeadSigFromVault('${esc(item.id)}')"
              class="flex-1 py-1 px-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-[11px] font-semibold">
              Dùng mẫu này
            </button>
            <button type="button" onclick="deleteHeadSigFromVault('${esc(item.id)}')"
              class="py-1 px-2 bg-red-50 hover:bg-red-100 text-red-700 rounded text-[11px] font-medium">
              Xóa
            </button>
          </div>
        </div>
      `).join('');
    }

    async function saveCurrentHeadSigToVault() {
      flushSignaturePadNow('headDrawCanvas');
      const currentDataUrl = STATE.pendingHeadSigBase64 || (document.getElementById('headSigPreviewImg') && !document.getElementById('headSigPreviewImg').classList.contains('hidden') ? document.getElementById('headSigPreviewImg').src : '');
      if (!currentDataUrl || currentDataUrl.indexOf('data:image/') !== 0) {
        toast('Vui lòng tải ảnh hoặc ký chữ ký Đại diện BQL trước khi lưu vào kho.', 'warn');
        return;
      }
      const tenChuHo = document.getElementById('cfgTenChuHo').value.trim();
      const cccdChuHo = document.getElementById('cfgCccdChuHo').value.trim();
      const defaultName = tenChuHo ? `${tenChuHo} - Mẫu con dấu & chữ ký` : 'Mẫu con dấu & chữ ký BQL';
      const customLabel = await appPrompt('Nhập tên gợi nhớ cho mẫu chữ ký & con dấu Chủ hộ này:', defaultName, 'Lưu mẫu chữ ký Chủ hộ');
      if (customLabel === null) return;

      try {
        showLoading('Đang lưu mẫu chữ ký Chủ hộ vào kho lưu trữ...');
        const res = await runGAS('apiManageHeadSignatureVault', STATE.token, {
          action: 'SAVE',
          label: String(customLabel || defaultName).trim(),
          tenChuHo,
          cccdChuHo,
          signatureBase64: currentDataUrl
        });
        STATE.savedHeadSignatures = res.savedHeadSignatures || [];
        renderHeadSigVaultList();
        toast(res.message);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function applyHeadSigFromVault(id) {
      try {
        showLoading('Đang nạp mẫu chữ ký Chủ hộ đã lưu...');
        const res = await runGAS('apiManageHeadSignatureVault', STATE.token, { action: 'APPLY', id });
        if (res && res.ok) {
          STATE.config = res.config || STATE.config;
          STATE.savedHeadSignatures = res.savedHeadSignatures || STATE.savedHeadSignatures;
          STATE.pendingHeadSigBase64 = '';
          STATE.clearHeadSigFlag = false;
          if (res.applied) {
            if (res.applied.tenChuHo) document.getElementById('cfgTenChuHo').value = res.applied.tenChuHo;
            if (res.applied.cccdChuHo) document.getElementById('cfgCccdChuHo').value = res.applied.cccdChuHo;
            renderHeadSigPreview(res.applied.dataUrl || STATE.config.CHU_KY_CHU_HO_DATA_URL || '');
          }
          renderHeadSigVaultList();
          toast(res.message);
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function deleteHeadSigFromVault(id) {
      if (!(await appConfirm('Xóa mẫu chữ ký Chủ hộ này khỏi kho lưu trữ?'))) return;
      try {
        showLoading('Đang xóa mẫu chữ ký khỏi kho...');
        const res = await runGAS('apiManageHeadSignatureVault', STATE.token, { action: 'DELETE', id });
        STATE.savedHeadSignatures = res.savedHeadSignatures || [];
        renderHeadSigVaultList();
        toast(res.message);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function saveSystemConfig() {
      flushSignaturePadNow('headDrawCanvas');
      try {
        showLoading('Đang lưu cấu hình, chữ ký Đại diện BQL & Email...');
        const payload = {
          MAU_VAN_BAN_HEADER: document.getElementById('cfgMauHeader').value.trim(),
          CO_QUAN_CONG_AN: document.getElementById('cfgCoQuan').value.trim(),
          DIA_DANH: document.getElementById('cfgDiaDanh').value.trim(),
          NOI_DUNG_DE_NGHI: document.getElementById('cfgNoiDung').value.trim(),
          TEN_DON_VI: document.getElementById('cfgTenDonVi').value.trim(),
          ALLOW_STUDENT_EDIT_CONTACT: document.getElementById('cfgAllowEdit').value,
          TEN_CHU_HO: document.getElementById('cfgTenChuHo').value.trim(),
          CHUC_VU_CHU_HO: document.getElementById('cfgChucVuChuHo').value.trim(),
          SO_DDCN_CHU_HO: document.getElementById('cfgCccdChuHo').value.trim(),
          QUAN_HE_CHU_HO: document.getElementById('cfgQuanHeChuHo').value.trim(),
          Y_KIEN_CHU_HO: document.getElementById('cfgYKienChuHo').value.trim(),
          WEB_APP_URL: document.getElementById('cfgWebAppUrl').value.trim(),
          SIGN_TOKEN_EXP_DAYS: document.getElementById('cfgSignExpDays').value.trim() || '30',
          AUTO_EMAIL_ON_SIGNED: document.getElementById('cfgAutoMailSigned').value,
          AUTO_EMAIL_ON_CHECKED: document.getElementById('cfgAutoMailChecked').value,
          AUTO_EMAIL_ON_REGISTERED: document.getElementById('cfgAutoMailRegistered').value,
          AUTO_EMAIL_ON_CREATE: document.getElementById('cfgAutoMailCreate').value
        };
        if (STATE.pendingHeadSigBase64) {
          payload.HEAD_SIGNATURE_BASE64 = STATE.pendingHeadSigBase64;
        } else if (STATE.clearHeadSigFlag) {
          payload.CLEAR_HEAD_SIGNATURE = true;
        }
        const res = await runGAS('apiSaveConfig', STATE.token, payload);
        STATE.config = res.config || STATE.config;
        if (res.savedHeadSignatures) {
          STATE.savedHeadSignatures = res.savedHeadSignatures;
          renderHeadSigVaultList();
        }
        STATE.pendingHeadSigBase64 = '';
        STATE.clearHeadSigFlag = false;
        toast(res.message);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        hideLoading();
      }
    }

    async function loadLogs() {
      try {
        const res = await runGAS('apiGetLogs', STATE.token);
        document.getElementById('logsTableBody').innerHTML = (res.logs || []).map(l => `
          <tr>
            <td class="p-2 whitespace-nowrap">${esc(l.Timestamp)}</td>
            <td class="p-2 font-mono">${esc(l.Username)}</td>
            <td class="p-2">${esc(l.Role)}</td>
            <td class="p-2 font-semibold">${esc(l.Action)}</td>
            <td class="p-2">${esc(l.Target)}</td>
            <td class="p-2">${esc(l.Detail)}</td>
          </tr>
        `).join('');
      } catch (err) {}
    }

    // =========================================================================
    // DEMO SANDBOX SERVER (CHỈ CHẠY KHI XEM TRƯỚC TRONG CANVAS NGOÀI APPS SCRIPT)
    // =========================================================================
    function createSampleSignaturePng(textLabel, strokeColor) {
      const c = document.createElement('canvas');
      c.width = 280; c.height = 110;
      const ctx = c.getContext('2d');
      ctx.strokeStyle = strokeColor || '#0b2e8a';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(28, 78);
      ctx.bezierCurveTo(55, 18, 92, 22, 76, 82);
      ctx.bezierCurveTo(68, 96, 118, 35, 145, 58);
      ctx.bezierCurveTo(168, 75, 198, 32, 245, 52);
      ctx.moveTo(48, 86);
      ctx.quadraticCurveTo(145, 70, 252, 78);
      ctx.stroke();
      ctx.font = 'italic 16px Georgia, serif';
      ctx.fillStyle = strokeColor || '#0b2e8a';
      ctx.fillText(textLabel || '', 95, 98);
      return trimTransparentCanvas(c);
    }

    const DemoMockServer = (() => {
      let db = null;
      function init() {
        if (db) return;
        const bqlSig = createSampleSignaturePng('Minh', '#0b2e8a');
        const stuSig = createSampleSignaturePng('Chi', '#0b2e8a');
        db = {
          quota: 98,
          config: {
            MAU_VAN_BAN_HEADER: 'Mẫu CT01 ban hành kèm theo Thông tư số 116/2026/TT-BCA ngày 29 tháng 6 năm 2026 của Bộ trưởng Bộ Công an',
            CO_QUAN_CONG_AN: 'Công an phường Khánh Hậu',
            NOI_DUNG_DE_NGHI: 'Đăng ký tạm trú tại Ký túc xá Phân hiệu Trường Đại học Sư phạm Thành phố Hồ Chí Minh tại Long An, Số 934 Quốc lộ 1, phường Khánh Hậu, tỉnh Tây Ninh.',
            DIA_DANH: 'Tây Ninh',
            TEN_DON_VI: 'Ký túc xá Phân hiệu Long An - Trường ĐH Sư phạm TP.HCM',
            TEN_CHU_HO: 'Hồ Văn Tám',
            CHUC_VU_CHU_HO: '',
            SO_DDCN_CHU_HO: '',
            QUAN_HE_CHU_HO: '',
            Y_KIEN_CHU_HO: '',
            CHU_KY_CHU_HO_DATA_URL: bqlSig,
            ALLOW_STUDENT_EDIT_CONTACT: 'TRUE',
            AUTO_EMAIL_ON_CREATE: 'TRUE',
            AUTO_EMAIL_ON_CHECKED: 'TRUE',
            AUTO_EMAIL_ON_REGISTERED: 'TRUE',
            SIGN_TOKEN_EXP_DAYS: '30',
            WEB_APP_URL: window.location.href.split('?')[0]
          },
          users: [
            { Username: 'admin', pwd: 'Admin@123', FullName: 'Quản trị viên Ban Quản lý KTX', Role: 'ADMIN', StudentId: '', Status: 'ACTIVE', LastLogin: '03/12/2026 07:30:00' },
            { Username: 'chuyenvien', pwd: 'Staff@123', FullName: 'Chuyên viên Quản lý Hồ sơ', Role: 'STAFF', StudentId: '', Status: 'ACTIVE', LastLogin: '03/12/2026 07:35:00' },
            { Username: '054305000870', pwd: '054305000870', FullName: 'Nguyễn Hồ Thảo Chi', Role: 'STUDENT', StudentId: 'SV_001', Status: 'ACTIVE', LastLogin: '' },
            { Username: '080205001568', pwd: '080205001568', FullName: 'Trần Minh Khôi', Role: 'STUDENT', StudentId: 'SV_002', Status: 'ACTIVE', LastLogin: '' }
          ],
          students: [
            { StudentId: 'SV_001', FullName: 'Nguyễn Hồ Thảo Chi', Dob: '28/02/2005', Gender: 'Nữ', Cccd: '', ColK_RawCccd: 54305000870, Phone: '0912345678', Email: 'chi.nht@gmail.com', Room: 'A101', Note: '' },
            { StudentId: 'SV_002', FullName: 'Trần Minh Khôi', Dob: '14/09/2005', Gender: 'Nam', Cccd: '', ColK_RawCccd: 80205001568, Phone: '0987654321', Email: 'khoi.tm@gmail.com', Room: 'B204', Note: '' },
            { StudentId: 'SV_003', FullName: 'Lê Ngọc Phương Anh', Dob: '05/01/2006', Gender: 'Nữ', Cccd: '79306004321', ColK_RawCccd: 79306004321, Phone: '0903112233', Email: 'anh.lnp@gmail.com', Room: 'A102', Note: '' },
            { StudentId: 'SV_004', FullName: 'Phạm Quốc Bảo', Dob: '19/11/2005', Gender: 'Nam', Cccd: '', ColK_RawCccd: 1205009876, Phone: '0938123456', Email: 'bao.pq@gmail.com', Room: 'B105', Note: 'Đồng bộ từ Cột K thiếu 2 số 0 đầu' }
          ],
          batches: [
            { BatchId: 'DOT_261203_101', BatchName: 'Đợt đăng ký tạm trú Học kỳ I năm học 2026 - 2027', CreatedBy: 'admin', CreatedAt: '03/12/2026 07:15:00', Status: 'OPEN', WordUrl: '', PdfZipUrl: '', PdfFolderUrl: '' }
          ],
          registrations: [
            {
              RegId: 'HS_261203_001', BatchId: 'DOT_261203_101', StudentId: 'SV_001',
              FullName: 'Nguyễn Hồ Thảo Chi', Dob: '28/02/2005', Gender: 'Nữ', Cccd: '054305000870',
              Phone: '0912345678', Email: 'chi.nht@gmail.com', Status: 'CHO_KY',
              SignatureDataUrl: '', SignedAt: '', SubmittedAt: '', CheckedBy: '', CheckedAt: '',
              StaffNote: '', PdfUrl: '', InviteSentAt: '03/12/2026 07:15:05', LastMailType: 'INVITE_SIGN',
              SignToken: 'eyJyIjoiSFNfMjYxMjAzXzAwMSIsImMiOiIwNTQzMDUwMDA4NzAifQ.HMAC_DEMO_001'
            },
            {
              RegId: 'HS_261203_002', BatchId: 'DOT_261203_101', StudentId: 'SV_002',
              FullName: 'Trần Minh Khôi', Dob: '14/09/2005', Gender: 'Nam', Cccd: '080205001568',
              Phone: '0987654321', Email: 'khoi.tm@gmail.com', Status: 'DA_GUI',
              SignatureDataUrl: stuSig, SignedAt: '03/12/2026 07:25:00', SubmittedAt: '03/12/2026 07:25:00',
              CheckedBy: '', CheckedAt: '', StaffNote: '', PdfUrl: '', InviteSentAt: '03/12/2026 07:15:05',
              LastMailType: 'INVITE_SIGN', SignToken: 'eyJyIjoiSFNfMjYxMjAzXzAwMiIsImMiOiIwODAyMDUwMDE1NjgifQ.HMAC_DEMO_002'
            },
            {
              RegId: 'HS_261203_003', BatchId: 'DOT_261203_101', StudentId: 'SV_003',
              FullName: 'Lê Ngọc Phương Anh', Dob: '05/01/2006', Gender: 'Nữ', Cccd: '079306004321',
              Phone: '0903112233', Email: 'anh.lnp@gmail.com', Status: 'DU_HO_SO',
              SignatureDataUrl: stuSig, SignedAt: '03/12/2026 07:20:00', SubmittedAt: '03/12/2026 07:20:00',
              CheckedBy: 'chuyenvien', CheckedAt: '03/12/2026 07:35:00', StaffNote: '', PdfUrl: '',
              InviteSentAt: '03/12/2026 07:15:05', LastMailType: 'CHECKED_OK',
              SignToken: 'eyJyIjoiSFNfMjYxMjAzXzAwMyIsImMiOiIwNzkzMDYwMDQzMjEifQ.HMAC_DEMO_003'
            }
          ],
          savedSignatures: {
            '080205001568': { Cccd: '080205001568', StudentId: 'SV_002', FullName: 'Trần Minh Khôi', SignatureDataUrl: stuSig, SavedSource: 'HISTORY', UpdatedAt: '03/12/2026 07:25:00' },
            '079306004321': { Cccd: '079306004321', StudentId: 'SV_003', FullName: 'Lê Ngọc Phương Anh', SignatureDataUrl: stuSig, SavedSource: 'HISTORY', UpdatedAt: '03/12/2026 07:20:00' }
          },
          savedHeadSignatures: [
            { id: 'BQL_DEMO_1', label: 'Hồ Văn Tám - Mẫu con dấu & chữ ký chuẩn', tenChuHo: 'Hồ Văn Tám', cccdChuHo: '', dataUrl: bqlSig, savedAt: '03/12/2026 07:00:00' }
          ],
          sessions: {},
          logs: [
            { Timestamp: '03/12/2026 07:35:00', Username: 'chuyenvien', Role: 'STAFF', Action: 'VERIFY_REG', Target: 'HS_261203_003', Detail: 'DU_HO_SO (Đã gửi email SV)' },
            { Timestamp: '03/12/2026 07:15:05', Username: 'admin', Role: 'ADMIN', Action: 'SEND_INVITE_EMAILS', Target: 'DOT_261203_101', Detail: 'Đã gửi: 3 email mời ký (2 ô lựa chọn)' }
          ]
        };
      }

      function nowStr() {
        return new Date().toLocaleString('vi-VN');
      }

      async function call(fn, args) {
        init();
        await new Promise(r => setTimeout(r, 150));
        if (fn === 'apiRequestStudentEmailOtp') {
          mockSyncColKToColE();
          const emailLower = String(args[0] || '').trim().toLowerCase();
          const st = db.students.find(s => String(s.Email || '').trim().toLowerCase() === emailLower);
          if (!st) {
            throw new Error(`Địa chỉ email "${emailLower}" chưa có trong danh sách sinh viên KTX. (Trong bản Demo, hãy thử: chi.nht@gmail.com)`);
          }
          const demoOtp = '686868';
          db.pendingOtps = db.pendingOtps || {};
          db.pendingOtps[emailLower] = { otp: demoOtp, student: st, exp: Date.now() + 300000, attempts: 0 };
          return {
            ok: true,
            email: emailLower,
            maskedEmail: emailLower,
            studentName: st.FullName,
            expiresInSeconds: 300,
            cooldownSeconds: 15,
            message: `[Chế độ Demo] Đã tạo mã OTP 6 số cho ${st.FullName}: ${demoOtp} (Khi chạy thật trên Cloudflare + Apps Script, mã OTP ngẫu nhiên sẽ gửi thẳng vào Gmail sinh viên).`
          };
        }
        if (fn === 'apiVerifyStudentEmailOtp') {
          const emailLower = String(args[0] || '').trim().toLowerCase();
          const code = String(args[1] || '').replace(/\D/g, '');
          const rec = (db.pendingOtps || {})[emailLower];
          if (!rec) throw new Error('Mã OTP đã hết hạn hoặc chưa được gửi. Vui lòng bấm Gửi lại mã OTP.');
          if (code !== rec.otp) {
            rec.attempts++;
            throw new Error(`Mã xác thực OTP không đúng (Mã Demo là ${rec.otp}).`);
          }
          delete db.pendingOtps[emailLower];
          const token = 'DEMO_OTP_TK_' + Date.now();
          const session = { username: padCccd12Client(rec.student.Cccd), fullName: rec.student.FullName, role: 'STUDENT', studentId: rec.student.StudentId, loginMethod: 'GMAIL_OTP' };
          db.sessions[token] = session;
          db.logs.unshift({ Timestamp: nowStr(), Username: session.username, Role: 'STUDENT', Action: 'LOGIN_GMAIL_OTP', Target: emailLower, Detail: 'Sinh viên xác thực 6 số OTP qua Gmail thành công' });
          return {
            ok: true,
            token,
            user: session,
            config: Object.assign({}, db.config, { CHU_KY_CHU_HO_DATA_URL: '' }),
            message: `Xác thực 6 số OTP thành công! Chào mừng sinh viên ${rec.student.FullName}.`
          };
        }
        if (fn === 'apiLogin') {
          const [u, p] = args;
          const found = db.users.find(x => x.Username.toLowerCase() === String(u).toLowerCase() && x.pwd === p);
          if (!found) return { ok: false, message: 'Sai tên đăng nhập hoặc mật khẩu.' };
          const token = 'DEMO_TK_' + Date.now();
          const session = { username: found.Username, fullName: found.FullName, role: found.Role, studentId: found.StudentId };
          db.sessions[token] = session;
          const safeCfg = Object.assign({}, db.config, {
            CHU_KY_CHU_HO_DATA_URL: (session.role === 'ADMIN' || session.role === 'STAFF') ? db.config.CHU_KY_CHU_HO_DATA_URL : ''
          });
          return { ok: true, token, user: session, config: safeCfg };
        }
        if (fn === 'apiGetSession') {
          const s = db.sessions[args[0]];
          if (!s) return { ok: false };
          const safeCfg = Object.assign({}, db.config, {
            CHU_KY_CHU_HO_DATA_URL: (s.role === 'ADMIN' || s.role === 'STAFF') ? db.config.CHU_KY_CHU_HO_DATA_URL : ''
          });
          return { ok: true, user: s, config: safeCfg };
        }
        if (fn === 'apiLogout') { delete db.sessions[args[0]]; return { ok: true }; }
        if (fn === 'apiGetMailQuota') return { ok: true, remaining: db.quota };
        if (fn === 'apiGetDirectSignContext') {
          const tk = args[0];
          const r = db.registrations.find(x => x.SignToken === tk) || db.registrations[0];
          const b = db.batches.find(x => x.BatchId === r.BatchId) || {};
          const st = db.students.find(x => x.StudentId === r.StudentId) || {};
          const canSign = ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(r.Status);
          const stuSafeCfg = Object.assign({}, db.config, { CHU_KY_CHU_HO_DATA_URL: '' });
          const sv = db.savedSignatures[padCccd12Client(r.Cccd)] || null;
          return {
            ok: true,
            canSign,
            config: stuSafeCfg,
            savedSignature: { hasSaved: Boolean(sv && sv.SignatureDataUrl), dataUrl: sv ? sv.SignatureDataUrl : '', updatedAt: sv ? sv.UpdatedAt : '' },
            registration: Object.assign({}, r, { BatchName: b.BatchName, Room: st.Room })
          };
        }
        if (fn === 'apiSubmitDirectSignature') {
          const p = args[0];
          const r = db.registrations.find(x => x.SignToken === p.signToken) || db.registrations[0];
          if (['DA_GUI', 'DU_HO_SO', 'DA_DANG_KY'].includes(r.Status)) {
            throw new Error('Hồ sơ đã được ký gửi trước đó nên đã khóa ký lại.');
          }
          r.SignatureDataUrl = p.signatureBase64;
          r.Status = 'DA_GUI';
          if (p.phone) r.Phone = p.phone;
          if (p.email) r.Email = p.email;
          r.SubmittedAt = nowStr();
          r.LastMailType = 'SIGNED_OK';
          if (p.saveForFuture !== false) {
            const c12 = padCccd12Client(r.Cccd);
            db.savedSignatures[c12] = { Cccd: c12, StudentId: r.StudentId, FullName: r.FullName, SignatureDataUrl: p.signatureBase64, SavedSource: 'DIRECT_SIGN', UpdatedAt: r.SubmittedAt };
          }
          db.quota = Math.max(0, db.quota - 1);
          db.logs.unshift({ Timestamp: nowStr(), Username: r.Cccd, Role: 'DIRECT_LINK', Action: 'DIRECT_SIGN_SUBMIT', Target: r.RegId, Detail: 'Ký trực tiếp qua link mã hóa (Đã lưu chữ ký dùng về sau)' });
          return { ok: true, submittedAt: r.SubmittedAt, mailSent: true, message: 'Đã ký điện tử Mẫu CT01 và gửi hồ sơ thành công!' };
        }
        if (fn === 'apiGetBatches') {
          const list = db.batches.map(b => {
            const rs = db.registrations.filter(r => r.BatchId === b.BatchId);
            return Object.assign({}, b, {
              Stats: {
                total: rs.length,
                choKy: rs.filter(x => x.Status === 'CHO_KY').length,
                daGui: rs.filter(x => x.Status === 'DA_GUI').length,
                thuHoi: rs.filter(x => x.Status === 'THU_HOI').length,
                boSung: rs.filter(x => x.Status === 'YEU_CAU_BO_SUNG').length,
                duHoSo: rs.filter(x => x.Status === 'DU_HO_SO').length,
                daDangKy: rs.filter(x => x.Status === 'DA_DANG_KY').length
              }
            });
          });
          return { ok: true, batches: list };
        }
        if (fn === 'apiGetRegistrations') {
          const f = args[1] || {};
          let rs = db.registrations.slice();
          if (f.batchId && f.batchId !== 'ALL') rs = rs.filter(x => x.BatchId === f.batchId);
          if (f.status && f.status !== 'ALL') {
            if (f.status === 'UNSIGNED_ALL') {
              rs = rs.filter(x => !x.SignatureDataUrl || ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(x.Status));
            } else if (f.status === 'SIGNED_ALL') {
              rs = rs.filter(x => Boolean(x.SignatureDataUrl) && !['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(x.Status));
            } else {
              rs = rs.filter(x => x.Status === f.status);
            }
          }
          return {
            ok: true,
            registrations: rs.map(r => {
              const b = db.batches.find(x => x.BatchId === r.BatchId) || {};
              const st = db.students.find(s => s.StudentId === r.StudentId || padCccd12Client(s.Cccd) === padCccd12Client(r.Cccd)) || {};
              const base = db.config.WEB_APP_URL || window.location.href.split('?')[0];
              const sep = base.includes('?') ? '&' : '?';
              const sv = db.savedSignatures[padCccd12Client(r.Cccd)] || null;
              return Object.assign({}, r, {
                Room: r.Room || st.Room || '',
                BatchName: b.BatchName || r.BatchId,
                HasSignature: Boolean(r.SignatureDataUrl),
                HasSavedSignature: Boolean(sv && sv.SignatureDataUrl),
                SavedSignatureDataUrl: sv ? sv.SignatureDataUrl : '',
                SavedSignatureAt: sv ? sv.UpdatedAt : '',
                DirectSignUrl: `${base}${sep}mode=direct_sign&signToken=${encodeURIComponent(r.SignToken)}`
              });
            })
          };
        }
        if (fn === 'apiSendInviteEmails') {
          const p = args[1] || {};
          let targets = db.registrations.filter(r => (p.regIds && p.regIds.includes(r.RegId)) || (p.batchId && r.BatchId === p.batchId && r.Status === 'CHO_KY'));
          targets.forEach(r => { r.InviteSentAt = nowStr(); r.LastMailType = 'INVITE_SIGN'; db.quota = Math.max(0, db.quota - 1); });
          db.logs.unshift({ Timestamp: nowStr(), Username: 'admin', Role: 'ADMIN', Action: 'SEND_INVITE_EMAILS', Target: p.batchId || 'SELECTED', Detail: `Đã gửi ${targets.length} email mời ký (2 ô)` });
          return { ok: true, sentCount: targets.length, message: `Đã gửi ${targets.length} email mời ký điện tử Mẫu CT01 (gồm 2 ô: Đăng nhập & Ký trực tiếp mã hóa).` };
        }
        if (fn === 'apiAdminSignOnBehalf') {
          const s = db.sessions[args[0]];
          if (!s || s.role !== 'ADMIN') {
            throw new Error('Bạn không có quyền truy cập chức năng này.');
          }
          const p = args[1] || {};
          const r = db.registrations.find(x => x.RegId === p.regId);
          if (!r) throw new Error('Không tìm thấy hồ sơ cần ký thay.');
          if (!p.signatureBase64 || String(p.signatureBase64).indexOf('data:image/png;base64,') !== 0) {
            throw new Error('Dữ liệu chữ ký không hợp lệ.');
          }
          const nextStatus = ['DA_GUI', 'DU_HO_SO', 'DA_DANG_KY'].includes(p.nextStatus) ? p.nextStatus : 'DU_HO_SO';
          const ts = nowStr();
          if (p.phone !== undefined) r.Phone = p.phone;
          if (p.email !== undefined) r.Email = p.email;
          const stu = db.students.find(st => st.StudentId === r.StudentId || st.Cccd === r.Cccd);
          if (stu) {
            if (p.phone !== undefined) stu.Phone = p.phone;
            if (p.email !== undefined) stu.Email = p.email;
          }
          r.SignatureDataUrl = p.signatureBase64;
          r.Status = nextStatus;
          if (p.saveForFuture !== false) {
            const c12 = padCccd12Client(r.Cccd);
            db.savedSignatures[c12] = { Cccd: c12, StudentId: r.StudentId, FullName: r.FullName, SignatureDataUrl: p.signatureBase64, SavedSource: 'ADMIN_PROXY', UpdatedAt: ts };
          }
          r.SignedAt = ts;
          r.SubmittedAt = r.SubmittedAt || ts;
          r.StaffNote = p.staffNote || `Admin (${s.username}) ký thay hồ sơ`;
          if (nextStatus === 'DU_HO_SO') {
            r.CheckedBy = s.username;
            r.CheckedAt = ts;
          } else if (nextStatus === 'DA_DANG_KY') {
            r.CheckedBy = r.CheckedBy || s.username;
            r.CheckedAt = r.CheckedAt || ts;
            r.RegisteredBy = s.username;
            r.RegisteredAt = ts;
          }
          let mailSent = false;
          if (p.sendEmail && r.Email && r.Email.includes('@')) {
            mailSent = true;
            r.LastMailType = nextStatus === 'DA_DANG_KY' ? 'REGISTERED_OK' : (nextStatus === 'DU_HO_SO' ? 'CHECKED_OK' : 'SIGNED_OK');
            db.quota = Math.max(0, db.quota - 1);
          }
          db.logs.unshift({
            Timestamp: ts,
            Username: s.username,
            Role: 'ADMIN',
            Action: 'ADMIN_SIGN_ON_BEHALF',
            Target: r.RegId,
            Detail: `Admin ký thay hồ sơ CT01 cho ${r.FullName} (${r.Cccd}) -> ${nextStatus}${mailSent ? ' (Đã gửi email SV)' : ''}`
          });
          const statusMap = {
            DA_GUI: 'Đã ký gửi - Chờ kiểm tra',
            DU_HO_SO: 'Đã kiểm tra xong (Đủ hồ sơ)',
            DA_DANG_KY: 'Đã đăng ký xong'
          };
          return {
            ok: true,
            regId: r.RegId,
            status: nextStatus,
            signedAt: ts,
            mailSent,
            signatureDataUrl: r.SignatureDataUrl,
            message: `Admin đã ký thay hồ sơ CT01 cho sinh viên ${r.FullName} và chuyển sang "${statusMap[nextStatus]}"${mailSent ? ' (đã gửi email thông báo).' : '.'}`
          };
        }
        if (fn === 'apiVerifyRegistration') {
          const p = args[1];
          const r = db.registrations.find(x => x.RegId === p.regId);
          r.Status = p.decision;
          r.StaffNote = p.staffNote || '';
          if (p.decision === 'DU_HO_SO') r.LastMailType = 'CHECKED_OK';
          if (p.decision === 'DA_DANG_KY') { r.LastMailType = 'REGISTERED_OK'; r.RegisteredAt = nowStr(); }
          if (p.decision === 'YEU_CAU_BO_SUNG') r.LastMailType = 'RETURNED';
          db.quota = Math.max(0, db.quota - 1);
          db.logs.unshift({ Timestamp: nowStr(), Username: 'admin', Role: 'ADMIN', Action: 'VERIFY_REG', Target: r.RegId, Detail: `${p.decision} (Đã gửi email báo SV)` });
          return {
            ok: true,
            message: p.decision === 'DU_HO_SO'
              ? 'Đã tích KIỂM TRA XONG & gửi email thông báo cho sinh viên.'
              : (p.decision === 'DA_DANG_KY' ? 'Đã xác nhận ĐĂNG KÝ XONG & gửi email thông báo cho sinh viên.' : 'Đã trả hồ sơ & gửi email kèm link ký lại cho sinh viên.')
          };
        }
        if (fn === 'apiBatchVerifyRegistrations') {
          const [, ids, decision] = args;
          let cnt = 0;
          db.registrations.forEach(r => {
            if (ids.includes(r.RegId) && r.SignatureDataUrl) {
              r.Status = decision;
              r.LastMailType = decision === 'DA_DANG_KY' ? 'REGISTERED_OK' : 'CHECKED_OK';
              cnt++;
            }
          });
          return { ok: true, count: cnt, message: `Đã cập nhật ${cnt} hồ sơ và gửi ${cnt} email thông báo cho sinh viên.` };
        }
        if (fn === 'apiMarkBatchRegistered') {
          const batchId = args[1];
          let cnt = 0;
          db.registrations.forEach(r => {
            if (r.BatchId === batchId && r.SignatureDataUrl) {
              r.Status = 'DA_DANG_KY';
              r.LastMailType = 'REGISTERED_OK';
              r.RegisteredAt = nowStr();
              cnt++;
            }
          });
          return { ok: true, count: cnt, message: `Đã xác nhận ĐĂNG KÝ XONG cho ${cnt} hồ sơ và gửi email báo sinh viên.` };
        }
        if (fn === 'apiGetStudentPortal') {
          mockSyncColKToColE();
          const sess = db.sessions[args[0]];
          const s = (sess && db.students.find(x => x.StudentId === sess.studentId || padCccd12Client(x.Cccd) === padCccd12Client(sess.username))) || db.students[0];
          const sv = db.savedSignatures[padCccd12Client(s.Cccd)] || null;
          const regs = db.registrations.filter(r => r.StudentId === s.StudentId).map(r => Object.assign({}, r, {
            BatchName: db.batches[0].BatchName, BatchCreatedAt: db.batches[0].CreatedAt
          }));
          return {
            ok: true,
            student: s,
            savedSignature: { hasSaved: Boolean(sv && sv.SignatureDataUrl), dataUrl: sv ? sv.SignatureDataUrl : '', updatedAt: sv ? sv.UpdatedAt : '' },
            registrations: regs,
            config: Object.assign({}, db.config, { CHU_KY_CHU_HO_DATA_URL: '' })
          };
        }
        if (fn === 'apiStudentSubmitSignature') {
          const [, regId, sig, saveFuture] = args;
          const r = db.registrations.find(x => x.RegId === regId);
          r.SignatureDataUrl = sig; r.Status = 'DA_GUI'; r.SubmittedAt = nowStr(); r.LastMailType = 'SIGNED_OK';
          if (saveFuture !== false) {
            const c12 = padCccd12Client(r.Cccd);
            db.savedSignatures[c12] = { Cccd: c12, StudentId: r.StudentId, FullName: r.FullName, SignatureDataUrl: sig, SavedSource: 'STUDENT_PORTAL', UpdatedAt: r.SubmittedAt };
          }
          return { ok: true, mailSent: true, message: 'Đã ký điện tử Mẫu CT01 và gửi hồ sơ thành công!' };
        }
        if (fn === 'apiStudentManageSavedSignature') {
          mockSyncColKToColE();
          const s = db.students[0];
          const c12 = padCccd12Client(s.Cccd);
          const p = args[1] || {};
          if (p.action === 'CLEAR') {
            delete db.savedSignatures[c12];
            return { ok: true, savedSignature: { hasSaved: false, dataUrl: '', updatedAt: '' }, message: 'Đã xóa chữ ký lưu trữ của bạn.' };
          }
          const ts = nowStr();
          db.savedSignatures[c12] = { Cccd: c12, StudentId: s.StudentId, FullName: s.FullName, SignatureDataUrl: p.signatureBase64, SavedSource: 'STUDENT_VAULT', UpdatedAt: ts };
          return { ok: true, savedSignature: { hasSaved: true, dataUrl: p.signatureBase64, updatedAt: ts }, message: 'Đã lưu chữ ký mẫu cá nhân để sử dụng cho các đợt về sau!' };
        }
        if (fn === 'apiStudentRecallSubmission') {
          const r = db.registrations.find(x => x.RegId === args[1]);
          r.Status = 'THU_HOI';
          return { ok: true, message: 'Đã thu hồi hồ sơ để ký lại.' };
        }
        if (fn === 'apiStudentUpdateContact') {
          db.students[0].Phone = args[1]; db.students[0].Email = args[2];
          return { ok: true, message: 'Đã cập nhật SĐT & Email.' };
        }
        function mockSyncColKToColE() {
          let rowsWithColK = 0, updatedColE = 0, rowsWithColE12 = 0;
          db.students.forEach(st => {
            const rawK = st.ColK_RawCccd !== undefined && st.ColK_RawCccd !== '' ? String(st.ColK_RawCccd) : '';
            const curE = String(st.Cccd || '');
            let nextE = curE;
            if (rawK.replace(/\D/g, '') !== '') {
              rowsWithColK++;
              nextE = padCccd12Client(rawK);
            } else if (curE.replace(/\D/g, '') !== '') {
              nextE = padCccd12Client(curE);
            }
            if (nextE !== curE) {
              st.Cccd = nextE;
              updatedColE++;
            }
            if (String(st.Cccd || '').length === 12) rowsWithColE12++;
          });
          return { ok: true, totalRows: db.students.length, rowsWithColK, rowsWithColE12, updatedColE, newAccounts: 0 };
        }
        if (fn === 'apiSyncStudentsCccdColKToColE') {
          const stats = mockSyncColKToColE();
          return {
            ok: true,
            stats,
            students: db.students,
            message: `Đã đồng bộ Cột K → Cột E (tịnh tiến cùng 1 hàng, chuẩn đủ 12 số): ${stats.rowsWithColK} dòng từ Cột K, cập nhật ${stats.updatedColE} ô Cột E (${stats.rowsWithColE12} sinh viên đạt chuẩn 12 chữ số).`
          };
        }
        function enrichMockStudents() {
          return db.students.map(s => {
            const c12 = padCccd12Client(s.Cccd);
            const sv = db.savedSignatures[c12] || null;
            return Object.assign({}, s, {
              Cccd: c12,
              HasSavedSignature: Boolean(sv && sv.SignatureDataUrl),
              SavedSignatureDataUrl: sv ? sv.SignatureDataUrl : '',
              SavedSignatureAt: sv ? sv.UpdatedAt : ''
            });
          });
        }
        if (fn === 'apiGetStudents') {
          const cccdSync = mockSyncColKToColE();
          return { ok: true, students: enrichMockStudents(), cccdSync };
        }
        if (fn === 'apiSyncSavedSignatures') {
          let newly = 0;
          db.registrations.forEach(r => {
            const c12 = padCccd12Client(r.Cccd);
            if (r.SignatureDataUrl && !db.savedSignatures[c12]) {
              db.savedSignatures[c12] = { Cccd: c12, StudentId: r.StudentId, FullName: r.FullName, SignatureDataUrl: r.SignatureDataUrl, SavedSource: 'HISTORY', UpdatedAt: nowStr() };
              newly++;
            }
          });
          const total = Object.keys(db.savedSignatures).length;
          return { ok: true, newlySynced: newly, totalSaved: total, students: enrichMockStudents(), message: `Đã đồng bộ kho chữ ký lưu trữ! Hiện có ${total} chữ ký sinh viên sẵn sàng tái sử dụng.` };
        }
        if (fn === 'apiAdminSaveStudentSignatureTemplate') {
          const p = args[1] || {};
          const c12 = padCccd12Client(p.cccd);
          if (p.action === 'CLEAR') {
            delete db.savedSignatures[c12];
            return { ok: true, students: enrichMockStudents(), message: 'Đã xóa chữ ký lưu của sinh viên.' };
          }
          db.savedSignatures[c12] = { Cccd: c12, StudentId: p.studentId, FullName: p.fullName, SignatureDataUrl: p.signatureBase64, SavedSource: 'ADMIN_TEMPLATE', UpdatedAt: nowStr() };
          return { ok: true, students: enrichMockStudents(), message: `Đã lưu chữ ký mẫu của sinh viên ${p.fullName} để tái sử dụng về sau!` };
        }
        if (fn === 'apiApplySavedSignaturesToRegistrations') {
          const p = args[1] || {};
          const ids = p.regIds || [];
          let applied = 0, missing = 0;
          db.registrations.forEach(r => {
            if (!ids.includes(r.RegId)) return;
            const sv = db.savedSignatures[padCccd12Client(r.Cccd)];
            if (!sv || !sv.SignatureDataUrl) { missing++; return; }
            r.SignatureDataUrl = sv.SignatureDataUrl;
            r.Status = p.nextStatus || 'DU_HO_SO';
            r.SignedAt = nowStr();
            r.SubmittedAt = r.SubmittedAt || nowStr();
            r.StaffNote = `Áp dụng chữ ký đã lưu (${sv.UpdatedAt || ''})`;
            applied++;
          });
          if (applied === 0) throw new Error('Các hồ sơ được chọn chưa có chữ ký lưu sẵn trong kho.');
          return { ok: true, appliedCount: applied, missingSavedCount: missing, message: `Đã áp dụng chữ ký lưu sẵn cho ${applied} hồ sơ.` };
        }
        if (fn === 'apiSaveStudent') {
          const st = Object.assign({}, args[1], { Cccd: padCccd12Client(args[1].Cccd) });
          st.ColK_RawCccd = st.Cccd;
          if (st.StudentId) {
            const idx = db.students.findIndex(x => x.StudentId === st.StudentId);
            if (idx > -1) db.students[idx] = st;
          } else {
            st.StudentId = 'SV_' + Date.now();
            db.students.push(st);
          }
          return { ok: true, message: `Lưu thông tin sinh viên thành công (CCCD chuẩn 12 số: ${st.Cccd}).` };
        }
        if (fn === 'apiDeleteStudent') {
          db.students = db.students.filter(x => x.StudentId !== args[1]);
          return { ok: true, message: 'Đã xóa sinh viên.' };
        }
        if (fn === 'apiDeleteUnsignedRegistrations') {
          const p = args[1] || {};
          const ids = new Set((p.regIds || []).map(String));
          const deletedRegIds = [];
          let skippedSignedCount = 0;
          db.registrations = db.registrations.filter(r => {
            if (!ids.has(String(r.RegId))) return true;
            const isUnsigned = !r.SignatureDataUrl || ['CHO_KY', 'THU_HOI', 'YEU_CAU_BO_SUNG'].includes(r.Status);
            if (!isUnsigned) {
              skippedSignedCount++;
              return true;
            }
            deletedRegIds.push(r.RegId);
            return false;
          });
          if (deletedRegIds.length === 0) {
            throw new Error('Chỉ được phép xóa các hồ sơ chưa ký tên.');
          }
          const bRes = await call('apiGetBatches', [args[0]]);
          return {
            ok: true,
            deletedCount: deletedRegIds.length,
            deletedRegIds,
            skippedSignedCount,
            batches: bRes.batches,
            message: `Đã xóa ${deletedRegIds.length} hồ sơ chưa ký khỏi đợt (Sinh viên đã chuyển ra khỏi KTX) và cập nhật lại sĩ số đợt!`
          };
        }
        if (fn === 'apiCreateBatch') {
          const p = args[1];
          const bId = 'DOT_' + Date.now().toString().slice(-6);
          const name = p.batchName || 'Đợt đăng ký tạm trú mới';
          db.batches.push({ BatchId: bId, BatchName: name, CreatedBy: 'admin', CreatedAt: nowStr(), Status: 'OPEN' });
          const targets = p.mode === 'EXCEL' ? p.excelRows : db.students.filter(s => (p.studentIds || []).includes(s.StudentId));
          let autoCnt = 0;
          targets.forEach((s, i) => {
            const c12 = padCccd12Client(s.Cccd);
            const sv = p.autoApplySavedSignature ? db.savedSignatures[c12] : null;
            const useSaved = Boolean(sv && sv.SignatureDataUrl);
            if (useSaved) autoCnt++;
            db.registrations.push({
              RegId: 'HS_' + Date.now().toString().slice(-5) + '_' + i,
              BatchId: bId, StudentId: s.StudentId || ('SV_NEW_' + i),
              FullName: s.FullName, Dob: s.Dob, Gender: s.Gender, Cccd: c12, Phone: s.Phone, Email: s.Email,
              Status: useSaved ? (p.savedSigTargetStatus || 'DU_HO_SO') : 'CHO_KY',
              SignatureDataUrl: useSaved ? sv.SignatureDataUrl : '',
              SignedAt: useSaved ? nowStr() : '',
              SubmittedAt: useSaved ? nowStr() : '',
              StaffNote: useSaved ? `Tự động áp dụng chữ ký đã lưu (${sv.UpdatedAt})` : '',
              LastMailType: (!useSaved && p.sendInviteEmail) ? 'INVITE_SIGN' : '',
              SignToken: 'TOKEN_DEMO_' + Date.now() + '_' + i
            });
          });
          return {
            ok: true,
            message: `Đã tạo đợt "${name}" (${targets.length} SV)` +
              (autoCnt > 0 ? `, tự động gắn chữ ký lưu sẵn cho ${autoCnt} SV` : '') +
              (p.sendInviteEmail ? '!' : '.')
          };
        }
        if (fn === 'apiExportBatch') {
          return { ok: true, message: 'Trong môi trường Google Apps Script thật, hệ thống sẽ tạo file Word tổng (.docx) và ZIP PDF trên Google Drive. Tại bản xem trước, bạn có thể bấm "Xem CT01" -> "In / Lưu PDF chuẩn Nghị định 30"!' };
        }
        if (fn === 'apiGetUsers') return { ok: true, users: db.users };
        if (fn === 'apiGetConfig') return { ok: true, config: db.config, savedHeadSignatures: db.savedHeadSignatures };
        if (fn === 'apiSaveConfig') {
          const p = args[1];
          if (p.HEAD_SIGNATURE_BASE64) {
            db.config.CHU_KY_CHU_HO_DATA_URL = p.HEAD_SIGNATURE_BASE64;
            db.savedHeadSignatures.unshift({
              id: 'BQL_' + Date.now(),
              label: (p.TEN_CHU_HO || 'Đại diện BQL') + ' (Lưu tự động)',
              tenChuHo: p.TEN_CHU_HO || '',
              cccdChuHo: p.SO_DDCN_CHU_HO || '',
              dataUrl: p.HEAD_SIGNATURE_BASE64,
              savedAt: nowStr()
            });
          }
          if (p.CLEAR_HEAD_SIGNATURE) db.config.CHU_KY_CHU_HO_DATA_URL = '';
          Object.assign(db.config, p);
          return { ok: true, config: db.config, savedHeadSignatures: db.savedHeadSignatures, message: 'Đã lưu cấu hình, chữ ký Đại diện BQL (đã lưu kho tái sử dụng) & Email tự động!' };
        }
        if (fn === 'apiManageHeadSignatureVault') {
          const p = args[1] || {};
          if (p.action === 'SAVE') {
            db.savedHeadSignatures.unshift({
              id: 'BQL_' + Date.now(),
              label: p.label || p.tenChuHo || 'Mẫu chữ ký BQL',
              tenChuHo: p.tenChuHo || '',
              cccdChuHo: p.cccdChuHo || '',
              dataUrl: p.signatureBase64,
              savedAt: nowStr()
            });
            return { ok: true, savedHeadSignatures: db.savedHeadSignatures, message: 'Đã lưu mẫu chữ ký & con dấu Chủ hộ vào kho lưu trữ để sử dụng về sau!' };
          }
          if (p.action === 'APPLY') {
            const found = db.savedHeadSignatures.find(x => x.id === p.id);
            if (!found) throw new Error('Không tìm thấy mẫu chữ ký.');
            db.config.CHU_KY_CHU_HO_DATA_URL = found.dataUrl;
            if (found.tenChuHo) db.config.TEN_CHU_HO = found.tenChuHo;
            if (found.cccdChuHo) db.config.SO_DDCN_CHU_HO = found.cccdChuHo;
            return { ok: true, applied: found, config: db.config, savedHeadSignatures: db.savedHeadSignatures, message: `Đã nạp mẫu chữ ký Chủ hộ "${found.label}"!` };
          }
          if (p.action === 'DELETE') {
            db.savedHeadSignatures = db.savedHeadSignatures.filter(x => x.id !== p.id);
            return { ok: true, savedHeadSignatures: db.savedHeadSignatures, message: 'Đã xóa mẫu chữ ký khỏi kho lưu trữ.' };
          }
          return { ok: true, savedHeadSignatures: db.savedHeadSignatures };
        }
        if (fn === 'apiGetLogs') return { ok: true, logs: db.logs };
        if (fn === 'apiGenerateDirectSignLink') {
          const r = db.registrations.find(x => x.RegId === args[1]) || db.registrations[0];
          const base = normalizePublicExecUrlClient(db.config.WEB_APP_URL || window.location.href.split('?')[0]);
          const sep = base.includes('?') ? '&' : '?';
          return { ok: true, directSignUrl: `${base}${sep}mode=direct_sign&signToken=${encodeURIComponent(r.SignToken)}`, isDevUrl: false };
        }
        if (fn === 'apiSyncDashboardData') {
          const s = db.sessions[args[0]];
          if (s && s.role === 'STUDENT') {
            const pRes = await call('apiGetStudentPortal', [args[0]]);
            pRes.syncedAt = nowStr();
            return pRes;
          }
          const stuRes = await call('apiGetStudents', [args[0]]);
          const bRes = await call('apiGetBatches', [args[0]]);
          const rRes = await call('apiGetRegistrations', [args[0], args[1] || {}]);
          return {
            ok: true,
            syncedAt: nowStr(),
            newAccountsSynced: 0,
            cccdSync: stuRes.cccdSync,
            batches: bRes.batches,
            registrations: rRes.registrations,
            students: stuRes.students || db.students,
            quota: { remaining: db.quota },
            config: db.config
          };
        }
        if (fn === 'apiSyncAllStudentAccounts') return { ok: true, message: 'Đã đồng bộ tài khoản sinh viên.' };
        return { ok: true, message: 'Thao tác thành công.' };
      }

      function getFirstToken() { init(); return db.registrations[0].SignToken; }
      return { call, getFirstToken };
    })();

    function quickDemoLogin(u, p) {
      switchLoginAuthMode('PASSWORD');
      document.getElementById('loginUsername').value = u;
      document.getElementById('loginPassword').value = p;
      document.getElementById('loginForm').dispatchEvent(new Event('submit'));
    }

    function quickDemoDirectSign() {
      openDirectSignPortalByToken(DemoMockServer.getFirstToken());
    }

    async function quickDemoGmailOtpLogin() {
      switchLoginAuthMode('GMAIL_OTP');
      document.getElementById('otpEmailInput').value = 'chi.nht@gmail.com';
      await requestStudentOtpCode(false);
      fillOtpBoxesFromString('686868');
    }