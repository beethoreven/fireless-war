/**
 * 願浮沉2:無火戰爭 —— 建立場次檔案的網頁應用程式
 *
 * 後端打 POST 請求過來,帶日期時間與建立者的 email;這支腳本複製範本、把建立者加成編輯者,
 * 回傳新檔案的 spreadsheet_id。
 *
 * 要建成「獨立的」Apps Script 專案,不要從試算表的「擴充功能」開:綁定在試算表上的腳本會跟著試算表
 * 一起被複製,拿到複本的編輯者看得到裡面的程式碼。
 *
 * 同一份程式部署兩次,差別只在「指令碼屬性」:
 *   正式版  放在主帳號
 *   demo    放在 demo 專用的另一個 Google 帳號。demo 對所有 Google 帳號開放,而建立出來的檔案,
 *           擁有者、占用的空間與每日配額都算在執行這支腳本的帳號上。
 *
 * 部署方式(兩個帳號各做一次):
 *   1. 到 https://script.google.com/home/projects/create 建立專案,把這份程式整份貼上。
 *   2. 左側「專案設定」->「指令碼屬性」,新增下面四個屬性(值只存在這裡,不寫進程式碼):
 *        SECRET           呼叫這支腳本的密語,用密碼產生器產生、32 個字元以上,兩份部署各用一個。
 *                         跟後端的環境變數完全一致:正式版是 FIRELESS_WAR__APPS_SCRIPT_SECRET,
 *                         demo 是 FIRELESS_WAR__DEMO_APPS_SCRIPT_SECRET
 *        FOLDER_ID        新檔案要放進的資料夾 ID。兩份部署一定要用不同的資料夾
 *        TEMPLATE_ID      範本試算表的 ID
 *        FILENAME_PREFIX  檔名前綴,後面直接接日期時間。正式版是 FirelessWar_,demo 是 FirelessWar_Demo_,
 *                         要跟後端 config.py 的設定一致,後端才查得到
 *   3. 右上角「部署」->「新增部署作業」,類型選「網頁應用程式」。
 *   4. 執行身分:我。
 *   5. 誰可以存取:所有人。後端從外部用 HTTP 呼叫,沒辦法用 Google 帳號登入驗證,所以用 SECRET 自己
 *      驗證,請求沒帶對就直接拒絕。
 *   6. 部署後會拿到一個結尾是 /exec 的網址,連同 SECRET 存進後端的環境變數。
 */

// 讀「指令碼屬性」裡的設定;沒設定就丟錯,不會用空值繼續跑。
function setting(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (!value) {
    throw new Error("指令碼屬性 " + name + " 還沒設定");
  }
  return value;
}


function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);

    // SECRET 沒設定時 setting() 會丟錯,落到下面的 catch,不會放行。
    if (body.secret !== setting("SECRET")) {
      return jsonResponse({ error: "密語不正確" }, 403);
    }

    // 每份部署只建立自己那一種場次檔。用 mode 指定種類的呼叫一律拒絕,不能照自己的範本建一份給它:
    // demo 的訪客會因此拿到正式版範本的編輯權。
    if (body.mode !== undefined) {
      return jsonResponse({ error: "不支援 mode 參數" }, 400);
    }

    const datetimeStr = body.datetime;
    if (!datetimeStr || !/^\d{4}_\d{2}_\d{2}_\d{2}_\d{2}$/.test(datetimeStr)) {
      return jsonResponse({ error: "datetime 參數格式不正確" }, 400);
    }

    const filename = setting("FILENAME_PREFIX") + datetimeStr;
    const folder = DriveApp.getFolderById(setting("FOLDER_ID"));
    const templateFile = DriveApp.getFileById(setting("TEMPLATE_ID"));

    const newFile = templateFile.makeCopy(filename, folder);

    // demo 的後端靠說明欄認出檔案是替誰建的,查詢時才不會拿到別人的。
    if (body.description) {
      newFile.setDescription(body.description);
    }

    // 加編輯者這步刻意跟「建立檔案」分開包一層 try/catch:
    // 檔案本身已經建立成功了,不該因為 email 格式有誤或其他授權小問題,
    // 就讓整個請求判定失敗、白白浪費一次複製動作。
    // 失敗時只在回應裡帶一個 warning,由後端/前端自行決定要不要提醒使用者。
    let editorWarning = null;
    const editorEmail = body.editor_email;
    if (editorEmail) {
      try {
        newFile.addEditor(editorEmail);
      } catch (editorErr) {
        editorWarning = "檔案已建立,但加入編輯者失敗:" + editorErr.message;
      }
    }

    const result = { spreadsheet_id: newFile.getId() };
    if (editorWarning) {
      result.warning = editorWarning;
    }

    return jsonResponse(result, 200);
  } catch (err) {
    return jsonResponse({ error: "建立場次檔案時發生錯誤:" + err.message }, 500);
  }
}


/**
 * Apps Script 的 Web App 沒辦法自訂 HTTP 狀態碼(ContentService 固定回 200),
 * 這裡用 statusCode 包在回應內容裡,讓後端自己判斷要轉換成什麼狀態碼。
 * (這點跟一般 REST API 不太一樣,是 Apps Script 平台本身的限制)
 */
function jsonResponse(obj, statusCode) {
  obj.statusCode = statusCode;
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


// ---- 以下在編輯器裡手動執行,結果看「執行記錄」 ----

/**
 * 列出資料夾裡每個檔案的編輯者,以及開放「知道連結的人」存取的檔案。不會改任何東西。
 */
function listEditors() {
  const filesByEditor = {};
  const openToLink = [];
  const files = DriveApp.getFolderById(setting("FOLDER_ID")).getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (file.getSharingAccess() !== DriveApp.Access.PRIVATE) {
      openToLink.push(file.getName());
    }
    file.getEditors().forEach(function (user) {
      const email = user.getEmail();
      filesByEditor[email] = (filesByEditor[email] || []).concat(file.getName());
    });
  }
  Object.keys(filesByEditor).sort().forEach(function (email) {
    console.log(email + ":" + filesByEditor[email].length + " 個檔案(" + filesByEditor[email].join("、") + ")");
  });
  console.log("知道連結就能開的檔案:" + (openToLink.join("、") || "沒有"));
}

/**
 * 移除一個人在所有場次檔上的編輯權。從網站的白名單移除主持人,只擋得住網站;他仍然能從雲端硬碟
 * 打開並修改自己建立過的場次檔。
 *   1. 「專案設定」->「指令碼屬性」新增 REVOKE_EMAIL,值是他的 email。
 *   2. 上方的函式選單選 revokeEditor,按「執行」。
 * 做完會自動刪掉 REVOKE_EMAIL。中途逾時就再執行一次,會從剩下的繼續。
 */
function revokeEditor() {
  const email = setting("REVOKE_EMAIL").trim().toLowerCase();
  const files = DriveApp.getFolderById(setting("FOLDER_ID")).getFiles();
  let removed = 0;
  while (files.hasNext()) {
    const file = files.next();
    const isEditor = file.getEditors().some(function (user) {
      return user.getEmail().toLowerCase() === email;
    });
    if (isEditor) {
      file.removeEditor(email);
      removed += 1;
    }
  }
  PropertiesService.getScriptProperties().deleteProperty("REVOKE_EMAIL");
  console.log("已從 " + removed + " 個檔案移除他的編輯權。剩下的編輯者:");
  listEditors();
}

// 超過這個時數的 demo 副本會被 cleanupOldDemoFiles() 丟進垃圾桶
const DEMO_CLEANUP_HOURS = 24;

/**
 * 把建立超過 DEMO_CLEANUP_HOURS 小時的 demo 副本丟進垃圾桶。前綴寫死成 demo 的,所以在正式版的專案
 * 執行也不會刪到場次檔(正式場次檔名是 "FirelessWar_" + 數字,不含 "Demo_")。
 * (選用)要定期清除,就在 demo 帳號的專案「觸發條件」加一個時間驅動的觸發器;沒加的話副本會一直留著。
 */
function cleanupOldDemoFiles() {
  const cutoffMs = DEMO_CLEANUP_HOURS * 60 * 60 * 1000;
  const now = Date.now();
  const files = DriveApp.getFolderById(setting("FOLDER_ID")).getFiles();

  while (files.hasNext()) {
    const file = files.next();
    if (file.getName().indexOf("FirelessWar_Demo_") === 0) {
      if (now - file.getDateCreated().getTime() > cutoffMs) {
        file.setTrashed(true);
      }
    }
  }
}
