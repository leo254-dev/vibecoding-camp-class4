/**
 * 🍔 公司內部點餐工具 - 主程式邏輯
 * 包含：Google Identity 認證、Sheets API 資料讀寫、UI 渲染與互動邏輯
 */

// ==========================================
// ⚠️ 系統變數區 (請在此填入您的專屬 API 憑證)
// ==========================================
// 請前往 Google Cloud Console 建立 OAuth 2.0 Web Client ID
const CLIENT_ID = '562713250943-6ajkqf7jjck39d461phec23eo0setbe3.apps.googleusercontent.com';
// 請填寫您的目標 Google Sheet ID (從網址列複製 d/ 與 /edit 之間的字串)
const SPREADSHEET_ID = '1XtRKm01N9hEUjdnaZYohxU7cF6LrEvtM8vVzDUHIrc0';

// 共用變數
let tokenClient;
let accessToken = null;
let currentUser = {
  email: null,
  name: null,
  role: null // '管理員' | '一般成員' | null
};

// 資料狀態
let allUsers = [];
let allMenu = [];
let todayRestaurants = [];
let todayOrders = [];

// ==========================================
// 1. 初始化與事件綁定
// ==========================================
window.onload = () => {
  // 初始化 Google Token Client (GIS)
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    // 要求 Sheets 全部權限以及使用者 Email 權限
    scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email',
    callback: (tokenResponse) => {
      if (tokenResponse && tokenResponse.access_token) {
        accessToken = tokenResponse.access_token;
        handleTokenReceived();
      }
    }
  });

  // 綁定各項按鈕事件
  document.getElementById('custom-auth-btn').addEventListener('click', () => {
    if (CLIENT_ID === 'YOUR_GOOGLE_CLIENT_ID_HERE') {
      alert('系統錯誤：請先於 all.js 設定 CLIENT_ID！');
      return;
    }
    tokenClient.requestAccessToken({ prompt: '' });
  });

  document.getElementById('logout-btn').addEventListener('click', logout);
  document.getElementById('save-config-btn').addEventListener('click', saveTodayConfig);
  document.getElementById('clear-orders-btn').addEventListener('click', handleClearOrders);
  document.getElementById('copy-orders-btn').addEventListener('click', copyOrdersToClipboard);
};

// ==========================================
// 2. 登入與權限驗證流程
// ==========================================

// 獲得 Token 後的進入點
async function handleTokenReceived() {
  showMessage('login-status-msg', '驗證中，載入使用者設定...', false);
  document.getElementById('custom-auth-btn').disabled = true;

  try {
    // 1. 取得使用者 Email
    await fetchUserInfo();

    // 2. 下載 Users 資料表並驗證權限
    await fetchUsersList();

    const isAuthorized = verifyUserPermission();
    if (!isAuthorized) {
      showView('unauthorized-view');
      return;
    }

    // 3. 使用者有權限，載入主程序資料
    document.getElementById('user-greeting').textContent = `嗨, ${currentUser.name}`;

    const roleBadge = document.getElementById('user-role-badge');
    roleBadge.textContent = currentUser.role;
    if (currentUser.role === '管理員') {
      roleBadge.classList.add('admin');
    } else {
      roleBadge.classList.remove('admin');
    }

    await initMainData();
    showView('member-view');

    // 4. 若為管理員，顯示管理員專區
    if (currentUser.role === '管理員') {
      document.getElementById('admin-view').classList.remove('hidden');
    } else {
      document.getElementById('admin-view').classList.add('hidden');
    }

  } catch (err) {
    console.error('登入流程錯誤', err);
    showMessage('login-status-msg', '發生錯誤，請查看控制台', true);
    document.getElementById('custom-auth-btn').disabled = false;
  }
}

// 取得 Google 使用者個人檔案 (僅 Email)
async function fetchUserInfo() {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json();
  if (data.email) {
    currentUser.email = data.email.toLowerCase();
  } else {
    throw new Error('無法取得使用者 Email');
  }
}

// 取得並解析 Users 試算表
async function fetchUsersList() {
  const data = await fetchSheetData('Users!A2:C');
  allUsers = data.values || [];
}

// 檢查使用者是否在名單內
function verifyUserPermission() {
  // allUsers 格式為 [[姓名, Email, 權限], ...]
  const userRow = allUsers.find(row => row[1] && row[1].toLowerCase() === currentUser.email);

  if (userRow) {
    currentUser.name = userRow[0] || currentUser.email;
    currentUser.role = userRow[2] || '一般成員';
    return true;
  }
  return false;
}

function logout() {
  // 撤銷 token 並重置 UI
  if (accessToken) {
    google.accounts.oauth2.revoke(accessToken, () => { console.log('Token revoked.'); });
  }
  accessToken = null;
  currentUser = { email: null, name: null, role: null };
  document.getElementById('custom-auth-btn').disabled = false;
  showMessage('login-status-msg', '', false);
  showView('login-view');
}

// ==========================================
// 3. 資料載入與介面渲染 (登入成功後)
// ==========================================
async function initMainData() {
  // 平行抓取所有需要的資料
  await Promise.all([
    fetchMenuAndConfig(),
    fetchOrders()
  ]);

  renderTodayRestaurantsBanner();
  renderMenuList();
  renderOrdersList();

  if (currentUser.role === '管理員') {
    renderAdminConfigPanel();
  }
}

// 撈取菜單與今日營業餐廳
async function fetchMenuAndConfig() {
  const [menuData, configData] = await Promise.all([
    fetchSheetData('Menu!A2:D'),
    fetchSheetData('TodayConfig!A2:A')
  ]);

  allMenu = menuData.values || [];
  todayRestaurants = (configData.values || []).map(row => row[0]).filter(Boolean);
}

// 撈取今日訂單
async function fetchOrders() {
  const orderDisplay = document.getElementById('orders-list');
  document.getElementById('orders-loading').classList.remove('hidden');
  orderDisplay.innerHTML = '';

  const data = await fetchSheetData('Orders!A2:F');
  todayOrders = data.values || [];

  document.getElementById('orders-loading').classList.add('hidden');
  renderOrdersList();
}


// --- UI 渲染邏輯 ---

function renderTodayRestaurantsBanner() {
  const el = document.getElementById('today-restaurants-list');
  if (todayRestaurants.length === 0) {
    el.textContent = '今日尚未設定開放點餐的餐廳。';
    el.style.color = 'var(--danger-color)';
  } else {
    el.textContent = todayRestaurants.join('、');
    el.style.color = 'inherit';
  }
}

function renderMenuList() {
  const listEl = document.getElementById('menu-list');
  const loadingEl = document.getElementById('menu-loading');
  listEl.innerHTML = '';
  loadingEl.classList.add('hidden');

  if (todayRestaurants.length === 0) {
    listEl.innerHTML = '<p class="status-msg">請等待管理員設定今日營業餐廳。</p>';
    return;
  }

  // Menu 格式: [餐廳名稱, 品名, 單價, 分類]
  const validItems = allMenu.filter(item => todayRestaurants.includes(item[0]));

  if (validItems.length === 0) {
    listEl.innerHTML = '<p class="status-msg">所選餐廳尚無餐點資料。</p>';
    return;
  }

  validItems.forEach((item, index) => {
    const [restaurant, dishName, price] = item;

    const card = document.createElement('div');
    card.className = 'menu-card';
    card.innerHTML = `
            <div class="menu-card-header">
                <span class="item-name">${dishName}</span>
                <span class="item-price">$${price}</span>
            </div>
            <div class="item-restaurant">🏬 ${restaurant}</div>
            <input type="text" id="note-${index}" class="note-input" placeholder="備註 (如: 飯少、去冰)">
            <button class="btn primary-btn order-btn" onclick="submitOrder('${restaurant}', '${dishName}', ${price}, 'note-${index}')">點餐</button>
        `;
    listEl.appendChild(card);
  });
}

function renderOrdersList() {
  const listEl = document.getElementById('orders-list');
  if (todayOrders.length === 0) {
    listEl.innerHTML = '<p style="color: var(--text-muted); font-style: italic;">目前尚無人點餐。</p>';
    return;
  }

  // Format: 姓名 - 餐廳名稱 - 餐點名稱 (備註) - $金額
  const formattedOrders = todayOrders.map(order => {
    // order 格式預期為 Orders表: [點餐時間, 訂購人 Email, 餐廳名稱, 餐點內容, 金額, 備註]
    const orderEmail = order[1];
    const resName = order[2];
    const dish = order[3];
    const price = order[4];
    const note = order[5] ? ` (${order[5]})` : '';

    // 從 Users 中去找對應的名字
    const userRec = allUsers.find(u => u[1].toLowerCase() === orderEmail.toLowerCase());
    const orderName = userRec ? userRec[0] : orderEmail;

    return `${orderName} - ${resName} - ${dish}${note} - $${price}`;
  });

  listEl.innerHTML = formattedOrders.join('\n');
}

function renderAdminConfigPanel() {
  const parent = document.getElementById('restaurant-config-options');
  parent.innerHTML = '';

  // 取得不重複的餐廳清單
  const uniqueRestaurants = [...new Set(allMenu.map(item => item[0]))].filter(Boolean);

  if (uniqueRestaurants.length === 0) {
    parent.innerHTML = '<span>Menu 表格中無餐廳資料。</span>';
    return;
  }

  uniqueRestaurants.forEach(res => {
    const label = document.createElement('label');
    label.className = 'checkbox-label';

    const isChecked = todayRestaurants.includes(res);
    label.innerHTML = `
            <input type="checkbox" value="${res}" ${isChecked ? 'checked' : ''}>
            <span>${res}</span>
        `;
    parent.appendChild(label);
  });
}

// ==========================================
// 4. 寫入與更新邏輯 (Sheets API POST calls)
// ==========================================

// 送出訂單
async function submitOrder(restaurant, dishName, price, noteInputId) {
  const noteEl = document.getElementById(noteInputId);
  let note = noteEl ? noteEl.value.trim() : '';

  const confirmMsg = `確定要點：\n${restaurant} - ${dishName} $${price}\n備註：${note || '無'}`;
  if (!confirm(confirmMsg)) return;

  // 格式: [點餐時間, 訂購人 Email, 餐廳名稱, 餐點內容, 金額, 備註]
  const now = new Date();
  // 輸出格式化為 YYYY/MM/DD HH:mm
  const timeStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  // 傳送寫入 API
  const range = 'Orders!A:F';
  const values = [[timeStr, currentUser.email, restaurant, dishName, price, note]];

  try {
    await appendSheetData(range, values);
    if (noteEl) noteEl.value = ''; // 清空網頁上的備註框
    alert('✅ 點餐成功！');
    // 重新撈取訂單更新 UI
    fetchOrders();
  } catch (err) {
    console.error(err);
    alert('點餐失敗，請檢查權限或重試。');
  }
}

// 儲存今日營業餐廳配置
async function saveTodayConfig() {
  const checkboxes = document.querySelectorAll('#restaurant-config-options input[type="checkbox"]:checked');
  const selected = Array.from(checkboxes).map(cb => cb.value);

  // Google Sheets API 寫入先清空，再 Append (或做 Update)。為簡化操作：先清空 A2:A，再 Append
  const statusMsg = document.getElementById('config-status-msg');
  statusMsg.textContent = '儲存中...';
  statusMsg.className = 'status-msg';

  try {
    // 1. 清空舊有資料 (保留表頭)
    await clearSheetData('TodayConfig!A2:A');

    // 2. 若有選擇餐廳，則寫入
    if (selected.length > 0) {
      const values = selected.map(res => [res]); // 每間餐廳一個 Row
      await appendSheetData('TodayConfig!A:A', values);
    }

    statusMsg.textContent = '✅ 儲存成功！';
    statusMsg.className = 'status-msg status-success';

    // 立即更新前端本地資料並刷新 UI
    todayRestaurants = selected;
    renderTodayRestaurantsBanner();
    renderMenuList();

    // 3秒後消退提示文字
    setTimeout(() => { if (statusMsg.textContent === '✅ 儲存成功！') statusMsg.textContent = ''; }, 3000);

  } catch (err) {
    console.error(err);
    statusMsg.textContent = '❌ 儲存失敗';
    statusMsg.className = 'status-msg status-error';
  }
}

// 負責清空今日訂單
async function handleClearOrders() {
  if (!confirm('【警告】這將會刪除 Orders 表格中所有的訂單紀錄！\n確定請點「確定」繼續。')) return;

  try {
    await clearSheetData('Orders!A2:F');
    alert('✅ 訂單已全數清空！');
    todayOrders = [];
    renderOrdersList();
  } catch (err) {
    console.error(err);
    alert('❌ 清空失敗，控制台可能有詳細錯誤訊息');
  }
}

// 一鍵複製訂單列表
function copyOrdersToClipboard() {
  if (todayOrders.length === 0) {
    alert('目前無訂單可複製！');
    return;
  }
  const orderText = document.getElementById('orders-list').innerText;

  // 計算總金額為輔助
  const totalAmount = todayOrders.reduce((sum, order) => sum + parseInt(order[4] || 0, 10), 0);
  const textToCopy = `【今日點餐清單】\n\n${orderText}\n\n================\n總計金額：$${totalAmount}`;

  navigator.clipboard.writeText(textToCopy).then(() => {
    alert('✅ 訂單列表已成功複製到剪貼簿！');
  }).catch(err => {
    // Fallback fallback 
    console.error('複製失敗', err);
    alert('自動複製失敗，請手動反白訂單區塊複製。');
  });
}


// ==========================================
// 5. 底層 Google Sheets API 封裝
// ==========================================

const API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

// 讀取 Range
async function fetchSheetData(range) {
  const url = `${API_BASE}/${SPREADSHEET_ID}/values/${range}`;
  const response = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error(`[GET] 讀取 ${range} 失敗: ${response.statusText}`);
  }
  return response.json();
}

// 新增資料 (Append)
async function appendSheetData(range, values) {
  // valueInputOption=USER_ENTERED 確保寫入時數值被正確當作數字或時間保存
  const url = `${API_BASE}/${SPREADSHEET_ID}/values/${range}:append?valueInputOption=USER_ENTERED`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      range: range,
      majorDimension: 'ROWS',
      values: values
    })
  });

  if (!response.ok) {
    throw new Error(`[POST] 新增 ${range} 失敗: ${response.statusText}`);
  }
  return response.json();
}

// 清除範圍資料 (Clear)
async function clearSheetData(range) {
  const url = `${API_BASE}/${SPREADSHEET_ID}/values/${range}:clear`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error(`[POST] 清除 ${range} 失敗: ${response.statusText}`);
  }
  return response.json();
}

// ==========================================
// 6. UI Utils 工具函數
// ==========================================

function showView(viewId) {
  // 隱藏登入與主視圖
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('main-view').classList.add('hidden');

  // 主視圖內的子視圖
  document.getElementById('unauthorized-view').classList.add('hidden');
  document.getElementById('member-view').classList.add('hidden');

  if (viewId === 'login-view') {
    document.getElementById('login-view').classList.remove('hidden');
  } else {
    document.getElementById('main-view').classList.remove('hidden');
    if (viewId === 'unauthorized-view') {
      document.getElementById('unauthorized-view').classList.remove('hidden');
    } else if (viewId === 'member-view') {
      document.getElementById('member-view').classList.remove('hidden');
    }
  }
}

function showMessage(elementId, msg, isError = false) {
  const el = document.getElementById(elementId);
  el.textContent = msg;
  el.className = 'status-msg'; // 重置類別
  if (isError) {
    el.classList.add('status-error');
  }
}
