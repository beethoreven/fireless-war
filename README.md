# fireless-war

## 中文

「願浮沉2:無火戰爭」專案總覽 repo,透過 git submodule 把各子系統掛在一起,方便一次 `clone` 齊全部程式碼。這個 repo 本身**不會被部署**——各子系統各自從自己的 repo 部署(見下表)。後端放在好幾個專案共用的 repo 裡、前端 repo 只有程式,所以整個系統的[專案報告](#專案報告)與[上線 SOP](#上線-sop)都寫在這裡。

### 子系統

| 子系統 | Repo | 部署 |
|---|---|---|
| 後端 API | [`router-backend`](https://github.com/beethoreven/router-backend) 的 `apps/fireless_war/`(好幾個專案共用的後端) | Render(`https://router-backend-3hl2.onrender.com/fireless-war`) |
| 前端網站 | [`fireless-war-web`](https://github.com/fireless-war/fireless-war-web) | GitHub Pages(從 repo 根目錄) |
| 建檔腳本 | 本 repo 的 [`apps_script/session_files.gs`](apps_script/session_files.gs) | Google Apps Script(貼進編輯器後部署成 Web App;正式版與 demo 各一份) |
| 端對端測試 | [`fireless-war-playwright`](https://github.com/beethoreven/fireless-war-playwright) | 不部署;正式頁、demo 頁與後端 API 的測試,只在本機執行 |

### 使用方式

**第一次拿到全部程式碼:**

```bash
git clone --recurse-submodules https://github.com/beethoreven/fireless-war.git
```

**已經 clone 過,只是要把子模組抓齊:**

```bash
git submodule update --init --recursive
```

**更新某個子模組到它自己 repo 的最新版本:**

```bash
cd fireless-war-web   # 或 router-backend
git pull origin main
cd ..
git add fireless-war-web
git commit -m "Update fireless-war-web submodule pointer"
```

最後這個 `git add` + `commit` 不能省略——沒做的話,子模組本機檔案雖然是新的,但這個 wrapper repo 記錄的「該指向哪個 commit」還是舊的,別人 `clone` 這個 repo 還是會抓到舊版本。

### 專案報告

#### 這是什麼

「願浮沉2:無火戰爭」是一個 MMP(謀殺之謎,又稱劇本殺)的 game master 輔助網站。遊戲的核心資料(五位角色的事業等級、金錢、積分等)存在 Google Sheet 裡,主持人透過網頁輸入場次的日期時間,系統會讀取(或協助建立)對應的 Sheet 檔案,並把裡面的數字整理成長條圖、總覽數據,取代主持人自己在 Sheet 裡人工核對的過程。

#### 系統架構

```
fireless-war/              ← 本 repo,本身不部署
├── apps_script/           ← Google Apps Script:建立場次檔案、試算表裡的附註
├── fireless-war-web/      ← 前端,部署到 GitHub Pages(純靜態 HTML/CSS/JS)
└── router-backend/        ← 好幾個專案共用的後端,部署到 Render;
                             本專案在 apps/fireless_war/,掛在 /fireless-war
```

資料源頭是 Google Sheets:每場遊戲一份獨立檔案,複製自共用的 Template。後端用 Service Account 身分唯讀存取;建立新檔案則交給 Apps Script。前端完全是 vanilla JavaScript,沒有框架或建置流程。

資料流程:主持人登入 → 輸入日期時間 → `GET /record` 查詢場次檔案 → 找不到就詢問是否 `POST /record` 建立 → 進入介紹頁 → `GET /round` 一次讀完該回合所有資料 → 前端畫出長條圖與共同數據 → 之後每次切換回合都重新呼叫 `GET /round`。

#### 後端:讀取與限流

Flask,跑在 router-backend 這個共用服務裡:整個服務是一支 gunicorn(1 個 worker、16 個 threads),依網址前綴把請求分給各專案,本專案在 `/fireless-war`。

**一個請求只打一次 Sheets API。** Google Sheets API 的配額是每個 Service Account 每分鐘 60 次讀取,而且所有場次共用同一個 Service Account。所以一個回合需要的所有儲存格,合併成單次 `values_batch_get` 讀回來。

**限流是全站共用的計數,不分 IP、不分主持人。** 要保護的是共用的東西:Service Account 的配額、執行 Apps Script 的 Google 帳號、共用服務的 16 條 thread。

| 端點 | 限制 |
|---|---|
| `GET /round` | 全站每分鐘 30 次 |
| `GET /record` | 全站每分鐘 10 次 |
| `POST /record` | 全站每分鐘 3 次、每小時 20 次 |
| `GET /auth/status` | 每個帳號每分鐘 10 次 |
| `GET /demo-record` | 全站每小時 30 次,每個帳號 10 次 |
| `POST /demo-record` | 全站每小時 10 次,每個帳號 3 次 |
| `GET /demo-round` | 全站每分鐘 10 次,每個帳號 6 次 |

- 先驗證身分,再扣額度,然後才開始做事。沒登入的請求走不到扣額度這一步,用不掉主持人的額度;額度在動作開始前就扣好,同時送來的請求不會一起通過。
- 時間是滑動的:任何連續一分鐘、一小時內都不會超過上限,不能在重置的前後各用一次。
- `/auth/status` 與 demo 對所有 Google 帳號開放,所以另外限制每個帳號。只有全站共用的上限的話,一個帳號就能讓其他人都用不了。
- 同時在等 Google 回應的請求最多 6 個,其中 demo 最多 2 個,超過的立刻回 `429`。服務是好幾個專案共用的,不能讓 16 條 thread 都卡在這裡。
- 計數存在行程記憶體裡(服務只有 1 個 worker,不會各算各的),服務重啟或休眠後醒來會歸零。這是刻意接受的:限流擋的是短時間內灌爆共用額度,不是硬性的累計上限。

**對外呼叫一律有逾時。** Google API 15 秒、Service Account 憑證更新 10 秒、Apps Script 30 秒。服務是好幾個專案共用的,一個卡住的外部呼叫不能一直佔著 thread。前端也不會一直等:後端 90 秒沒有回應就說明原因,可以再試。

#### 建立場次檔案:為什麼交給 Apps Script

Service Account 沒有自己的 Drive 儲存額度,不能擁有新建立的檔案,所以後端沒辦法自己複製 Template。做法是一支部署成 Web App 的 Google Apps Script([`apps_script/session_files.gs`](apps_script/session_files.gs)):它以擁有者的 Google 帳號執行,用 Drive 原生的複製動作建立新檔案(公式、格式完整保留),再把建立者加成編輯者。

- 它是獨立的專案,不綁在試算表上。綁定的腳本會跟著試算表一起被複製,場次檔的編輯者就看得到裡面的程式碼;綁在範本上的只有儲存格附註的功能([`template_notes.gs`](apps_script/template_notes.gs))。
- Web App 必須設成「所有人」都能存取才能讓後端呼叫,所以用一組共用密語自己驗證,沒帶對就拒絕。
- 密語和檔案、資料夾 ID 不寫在程式碼裡,存在 Apps Script 專案的「指令碼屬性」;沒設定時腳本直接報錯,不會放行。
- 同一個場次只會有一份檔案。同名的檔案有兩份的話,主持人改的可能是這一份,網站讀的卻是另一份。所以建立之前先查一次,已經有了就用原本那一份;兩個人同時建立同一個場次時,後到的等前一個做完,拿到同一份。Drive 的檔名搜尋要過幾秒才找得到新檔案,這段時間靠後端記得的檔案 ID。
- Service Account 只需要場次資料夾的「檢視者」權限。金鑰外洩時,最壞是資料夾裡的試算表被讀走,不會被修改或刪除。

#### 登入與授權

**驗證在後端。** 前端用 Google Identity Services(GIS)取得 ID Token,每次呼叫 API 都放在 `Authorization: Bearer` 標頭;後端驗證簽章、有效期限與 audience(確認是發給本專案的 OAuth Client ID),拿到 Google 保證過的 email 再比對白名單。

**刻意不做自己的登入 session,也不在瀏覽器保存憑證。** 每個請求都重新驗證 Google 的 ID Token;重新整理後靠 GIS 的靜默登入恢復(初始化時開啟 `auto_select`,再呼叫 `prompt()`)。代價是瀏覽器裡同時登入多個 Google 帳號時,要手動選一次帳號。換來的是:主持人被移出白名單後,下一個請求就失效,不會有舊分頁拿著還沒過期的憑證繼續用。

**主持人白名單放在環境變數。** 這份清單是真實的個人資料,不進版本控制。沒設定時視為空清單,也就是沒有人被授權——設定壞掉時關閉存取,而不是開放給所有人。白名單只管網站;主持人在 Drive 上仍是自己建立過的場次檔的編輯者,移除主持人時要另外執行 `session_files.gs` 裡的 `revokeEditor` 收回。

**「憑證無效」和「暫時驗證不了」是兩種回應。** 憑證無效或過期回 `401`,連不上 Google 之類的暫時性故障回 `503`。前端只有收到 `401` 才登出;遇到網路失敗或 `503` 會保留憑證、鎖住讀取按鈕,並自動重試(間隔從 5 秒逐步拉長到 60 秒)。如果暫時性故障也登出,使用者在第二頁之後看不到登入列,就沒有入口可以回來。

#### 其他安全措施

- **CORS**:只允許 `FIRELESS_WAR__ALLOWED_ORIGINS` 列出的確切來源。
- **SRI**:Chart.js 與 chartjs-plugin-datalabels 的 CDN 檔都釘了版本並附上雜湊;Google 登入的腳本內容會隨時變動,刻意不加。
- **CSP**:兩個頁面都宣告來源白名單——腳本只能來自本站、兩支釘了版本的 CDN 檔與 Google 登入,連線只能到後端與 Google 登入。
- **防嵌入**:頁面被別的網站用 iframe 嵌入時,整頁不顯示、程式也不執行。GitHub Pages 不能設回應標頭,所以由頁面自己判斷。
- **錯誤回應**:統一回 `{"error", "code"}`,不把套件內部的錯誤原文回給前端。主持人看到的說明寫得出是哪一個分頁的哪一格、檔案是不是不見了,或是 Google 暫時連不上;demo 的失敗訊息一律是固定文字。請求內容上限 16 KB。
- **輸入檢查**:日期時間與試算表 ID 只接受固定格式,不合格的在送到 Google 之前就拒絕。

#### 前端

Vanilla JavaScript,`Chart.js` + `chartjs-plugin-datalabels` 畫長條圖,主字型是 Google Fonts 的 Noto Sans TC。

**三頁式流程。**
1. **第一頁**:輸入日期時間,查詢場次檔案是否存在。找到就進第二頁;找不到則詢問是否建立新場次,建立後停在第一頁,再按一次讀取進第二頁。
2. **第二頁**:開場介紹畫面,純粹的轉場頁,不呼叫 API——按下「正式開始!」才去抓資料。
3. **第三頁**:長條圖總覽——五位角色各自的事業等級、持有金錢與積分、共同數據面板(合法/非法事業加總、風頭事業指標、崩壞警示),底部是 15 個回合的水平滾輪切換器。

**資料視覺化邏輯。** 每位角色的五項事業(正當事業/闇金/色情/毒品/軍火)畫成長條圖,Y 軸固定 0–25。三個全域轉換開關(`oniwara_out`/`mike_out`/`kouno_single`)會改變顯示邏輯,例如 `oniwara_out` 開啟時,鬼原響介的事業「洗白」,顯示名稱與計入合法/非法事業的方式都會改變。共同數據面板比較合法與非法事業的差距,超過門檻就顯示崩壞警示;`Global_Param!B10` 開啟時,另外顯示「風頭事業」(非法事業四類中加總最高者,同分時毒品優先於金融、軍火、色情)。

**Keep-alive。** Render 免費方案閒置約 15 分鐘會休眠,喚醒要數十秒。只要分頁開著,前端一載入就打一次共用服務的 `/health`,之後每 5 分鐘一次,主持人使用期間後端就不會休眠。前端只需要請求送到、不讀回應,所以用 `no-cors`。

**英文 Demo(`/demo/`)。** 公開展示用的英文版,流程與正式版相同,差別只有:任何 Google 帳號登入即可使用(不檢查白名單)、複製的是 `FirelessWar_Demo` 而不是正式 Template、角色換成通用名稱。因為對所有人開放:

- demo 的檔案放在另一個 Google 帳號,有自己的資料夾與 Apps Script。訪客是自己那份副本的編輯者,改得了內容也改得了檔名,而副本的擁有者與占用的空間都算在執行 Apps Script 的帳號上,所以跟正式場次完全分開。demo 的資料夾、網址或密語沒設定,或跟正式版填成一樣時,demo 會關閉,正式版不受影響。
- 每個人只查得到自己的副本。建立時後端在檔案的說明欄寫入用密語算出來的記號,查詢時比對;不同的人選同一個日期時間,各有各的場次檔。
- 限流比主持人嚴,而且每個帳號另有上限(見上表)。
- `/demo-round` 只讀 demo 場次檔(檔名是 `FirelessWar_Demo_` 加日期時間),其他試算表一律拒絕,也不會退回正式設定的試算表——否則任何 Google 帳號都能透過 demo 讀到 Service Account 讀得到的其他試算表。
- 訪客的編輯權不會自動移除,這是刻意保留的:擁有者想看到有誰試用過(檔案的說明欄寫著是替誰建的)。`session_files.gs` 裡有清除舊 demo 副本的函式,加上時間觸發器就會定期清掉。

#### 檔案結構

```
apps_script/
  ├── session_files.gs    建立場次檔案的 Apps Script,獨立的專案(部署步驟寫在檔案開頭)
  └── template_notes.gs   綁在範本試算表上的儲存格附註

fireless-war-web/
  ├── index.html、script.js、style.css    正式版
  └── demo/                               英文 demo(同樣三個檔案)

router-backend/apps/fireless_war/
  ├── app.py              建立 Flask app、CORS、檢查設定
  ├── routes.py           所有路由與各自的上限
  ├── rate_limits.py      限流與同時處理數的計數
  ├── auth.py             ID Token 驗證與白名單
  ├── config.py           讀取 FIRELESS_WAR__ 設定、常數
  ├── google_access.py    Sheet / Drive / Apps Script 存取層
  ├── parse_data.py       業務邏輯:欄位代表什麼、回合資料解析與計算
  └── record_data.py      場次檔案查詢與建立
router-backend/tests/fireless_war/        測試(Google 一律以假物件取代,不會真的連線)
```

#### 已知限制

- `oniwara_out`/`mike_out`/`kouno_single` 三個轉換開關、以及「城市經濟崩壞」這個最嚴重等級的警示,只用合成資料驗證過邏輯,還沒在真實遊戲中觸發過。
- 建檔腳本超過 30 秒才做完時,網站會先說建立失敗,但檔案可能已經建好了;再按一次讀取就找得到。
- 重新整理後能不能自動恢復登入,由 Google 決定;被拒絕時要再按一次登入。

### 上線 SOP

三個部分的設定互相引用——前端的網址要填進後端與 Google 登入的設定,後端的網址要填進前端,Apps Script 的網址與密語要填進後端——所以步驟集中寫在這裡,請照順序做。

#### 1. Google Cloud:Service Account 與登入用的 Client ID

1. 到 [Google Cloud Console](https://console.cloud.google.com/) 建立一個專案。
2. 「API 和服務」→「程式庫」,啟用 **Google Sheets API** 與 **Google Drive API**。
3. 「IAM 與管理」→「服務帳戶」→ 建立服務帳戶(不用給任何專案角色)。建好後進「金鑰」→「新增金鑰」→ JSON,下載金鑰檔。記下服務帳戶的 email。
4. 「API 和服務」→「憑證」→「建立憑證」→「OAuth 用戶端 ID」,類型選「網頁應用程式」。「已授權的 JavaScript 來源」填前端的來源(例如 `https://<帳號>.github.io`,只有網域、不含路徑)。記下 Client ID。

#### 2. Google Drive:資料夾與範本

正式版與 demo 用兩個不同的 Google 帳號,這一步與下一步在兩個帳號各做一次。

1. 建一個資料夾,把範本試算表放進去:正式版的帳號放 Template,demo 的帳號放 `FirelessWar_Demo`。
2. 把**這個資料夾**分享給第 1 步的服務帳戶 email,角色選「檢視者」。不需要更高的權限,也不用分享其他東西給它。
3. 打開範本試算表 →「擴充功能」→「Apps Script」,把 [`apps_script/template_notes.gs`](apps_script/template_notes.gs) 整份貼進去存檔。這裡只放附註功能,不要放下一步的建檔腳本。
4. 記下兩個 ID(網址裡 `/folders/` 或 `/d/` 後面那一段):資料夾、範本試算表。

#### 3. Apps Script:建檔腳本

1. 到 [Apps Script](https://script.google.com/home/projects/create) 建立一個獨立的專案(不要從試算表的「擴充功能」開),把 [`apps_script/session_files.gs`](apps_script/session_files.gs) 整份貼進去。
2. 照檔案開頭的部署步驟做:先在「指令碼屬性」設好 `SECRET`(自己用密碼產生器產生一串長的隨機字串,兩個帳號各用一個)、`FOLDER_ID`、`TEMPLATE_ID`、`FILENAME_PREFIX`(正式版填 `FirelessWar_`,demo 填 `FirelessWar_Demo_`),再部署成網頁應用程式。
3. 記下部署後拿到的網址(結尾是 `/exec`)。

#### 4. 後端:router-backend 上的環境變數

服務本身怎麼部署到 Render,見 [`router-backend` 的 README](https://github.com/beethoreven/router-backend)。本專案需要的環境變數如下,全部設在 Render 該服務的 Environment,不進任何 repo:

| 變數 | 必填 | 說明 |
|---|---|---|
| `FIRELESS_WAR__GOOGLE_CLIENT_ID` | 是 | 第 1 步的 OAuth Client ID,必須跟前端用的相同 |
| `FIRELESS_WAR__PERMITTED_USERS` | 是 | 主持人白名單:Google 帳號的 email,逗號分隔 |
| `FIRELESS_WAR__SERVICE_ACCOUNT_JSON` | 是 | 第 1 步金鑰檔的完整 JSON 內容 |
| `FIRELESS_WAR__DRIVE_FOLDER_ID` | 是 | 正式版帳號在第 2 步的資料夾 ID |
| `FIRELESS_WAR__APPS_SCRIPT_URL` | 是 | 正式版帳號在第 3 步的 `/exec` 網址 |
| `FIRELESS_WAR__APPS_SCRIPT_SECRET` | 是 | 跟正式版帳號的指令碼屬性 `SECRET` 完全相同 |
| `FIRELESS_WAR__ALLOWED_ORIGINS` | 是 | 前端的來源,跟第 1 步填的一樣(逗號分隔,不含路徑) |
| `FIRELESS_WAR__DEMO_DRIVE_FOLDER_ID` | demo 用 | demo 帳號在第 2 步的資料夾 ID |
| `FIRELESS_WAR__DEMO_APPS_SCRIPT_URL` | demo 用 | demo 帳號在第 3 步的 `/exec` 網址 |
| `FIRELESS_WAR__DEMO_APPS_SCRIPT_SECRET` | demo 用 | 跟 demo 帳號的指令碼屬性 `SECRET` 完全相同 |

必填的少了任何一個,本專案的每個請求都回 `503`;共用服務裡的其他專案不受影響。demo 用的三個少了,或跟正式版填成一樣,只有 demo 會關閉。

#### 5. 前端:填入後端網址與 Client ID

在 `fireless-war-web` 裡改四個檔案,正式版與 demo 各一組:

1. `script.js` 與 `demo/script.js`:`SERVICE_BASE` 改成後端服務的網址(不含 `/fireless-war`),`GOOGLE_CLIENT_ID` 改成第 1 步的 Client ID。
2. `index.html` 與 `demo/index.html`:CSP 的 `connect-src` 裡的後端網址改成同一個。沒改的話,瀏覽器會擋下所有 API 呼叫。
3. push 到 GitHub 後,到 repo 的 Settings → Pages,Source 選「Deploy from a branch」,分支選 `main`、資料夾選 `/ (root)`。免費方案要求 repo 是 Public。

#### 6. 確認

1. 檢查後端設定是否齊全,回 `{"ok": true}` 才算完成,否則會列出缺了哪些變數:

   ```bash
   curl https://<後端網址>/fireless-war/ready
   ```

2. 打開前端網站,用白名單裡的帳號登入,輸入一個日期時間並建立新場次,確認 Drive 資料夾裡出現新檔案、網站能畫出圖表。
3. 打開 `/demo/`,用任何 Google 帳號走一次同樣的流程。

登入按鈕沒出現或登入失敗,先檢查三個地方填的前端來源是否一致:OAuth 的授權來源、`FIRELESS_WAR__ALLOWED_ORIGINS`、實際的網址。

---

## English

The project-overview repo for *Dreaming of a damp squib 2 - Fireless War*, wiring its subsystems together via git submodules so the whole codebase can be pulled with a single `clone`. This repo itself is **not deployed** — each subsystem deploys from its own repo (see the table below). The backend lives in a repo shared by several projects and the frontend repo holds only code, so the system's [Project Report](#project-report) and [Setup Guide](#setup-guide) are both written here.

### Subsystems

| Subsystem | Repo | Deployment |
|---|---|---|
| Backend API | `apps/fireless_war/` in [`router-backend`](https://github.com/beethoreven/router-backend) (a backend shared by several projects) | Render (`https://router-backend-3hl2.onrender.com/fireless-war`) |
| Frontend site | [`fireless-war-web`](https://github.com/fireless-war/fireless-war-web) | GitHub Pages (from the repo root) |
| File-creation script | [`apps_script/session_files.gs`](apps_script/session_files.gs) in this repo | Google Apps Script (pasted into the editor, deployed as a Web App; one each for production and the demo) |
| End-to-end tests | [`fireless-war-playwright`](https://github.com/beethoreven/fireless-war-playwright) | Not deployed; tests for the production page, the demo page and the backend API, run locally only |

### Usage

**First time cloning everything:**

```bash
git clone --recurse-submodules https://github.com/beethoreven/fireless-war.git
```

**Already cloned, just need to fetch the submodules:**

```bash
git submodule update --init --recursive
```

**Updating a submodule to the latest version of its own repo:**

```bash
cd fireless-war-web   # or router-backend
git pull origin main
cd ..
git add fireless-war-web
git commit -m "Update fireless-war-web submodule pointer"
```

That final `git add` + `commit` cannot be skipped — without it, the submodule's local files are new, but the commit this wrapper repo records for it is still the old one, so anyone cloning this repo still gets the old version.

### Project Report

#### What This Is

*Dreaming of a damp squib 2 - Fireless War* is a game-master companion site for a murder-mystery party game. The game's core data (five characters' business levels, money, points and so on) lives in a Google Sheet. The game master enters a session's date and time on the web page; the system reads (or helps create) the matching Sheet file and turns its numbers into bar charts and summary figures, replacing manual cross-checking inside the Sheet.

#### System Architecture

```
fireless-war/              ← this repo, not deployed itself
├── apps_script/           ← Google Apps Script: creates session files; cell notes in the spreadsheets
├── fireless-war-web/      ← frontend, deployed to GitHub Pages (static HTML/CSS/JS)
└── router-backend/        ← backend shared by several projects, deployed to Render;
                             this project is apps/fireless_war/, mounted at /fireless-war
```

The data source is Google Sheets: one independent file per game session, copied from a shared Template. The backend reads them as a Service Account, read-only; creating new files is left to Apps Script. The frontend is plain vanilla JavaScript with no framework or build step.

Data flow: the GM signs in → enters a date and time → `GET /record` looks up the session file → if none is found, the page asks whether to `POST /record` to create one → intro page → `GET /round` reads all of that round's data in one go → the frontend draws the bar charts and shared figures → every round switch afterwards calls `GET /round` again.

#### Backend: Reads and Rate Limits

Flask, running inside the shared router-backend service: the whole service is one gunicorn process (1 worker, 16 threads) that hands requests to each project by URL prefix; this project is at `/fireless-war`.

**One request makes one Sheets API call.** Google's Sheets API quota is 60 reads per minute per Service Account, and every session shares the same Service Account. So all the cells a round needs are read back in a single `values_batch_get` call.

**Rate limits are site-wide counters, not per IP and not per GM.** What they protect is shared: the Service Account's quota, the Google accounts the Apps Scripts run as, and the shared service's 16 threads.

| Endpoint | Limit |
|---|---|
| `GET /round` | 30 per minute site-wide |
| `GET /record` | 10 per minute site-wide |
| `POST /record` | 3 per minute and 20 per hour site-wide |
| `GET /auth/status` | 10 per minute per account |
| `GET /demo-record` | 30 per hour site-wide, 10 per account |
| `POST /demo-record` | 10 per hour site-wide, 3 per account |
| `GET /demo-round` | 10 per minute site-wide, 6 per account |

- A request is authenticated first, then counted, and only then does any work. Unsigned requests never reach the count, so they cannot use up the GMs' budget; and because the count is taken before the work starts, requests sent at the same moment cannot all slip through.
- Windows slide: the limit holds over any consecutive minute or hour, so it cannot be used once just before a reset and again just after.
- `/auth/status` and the demo are open to every Google account, so they are also limited per account. With only a site-wide limit, one account could lock everyone else out.
- At most 6 requests wait on Google at the same time, at most 2 of them the demo's; any more get a `429` right away. The service is shared by several projects, so its 16 threads must not all be stuck here.
- Counters live in process memory (the service runs a single worker, so they are never split) and reset when the service restarts or wakes from sleep. This is accepted on purpose: the limits stop a burst from exhausting the shared quota; they are not a hard cumulative cap.

**Every outside call has a timeout.** Google APIs 15 s, Service Account token refresh 10 s, Apps Script 30 s. The service is shared by several projects, so a stuck outside call must not hold a thread indefinitely. The frontend doesn't wait forever either: after 90 s without an answer it says so and lets the user try again.

#### Creating Session Files: Why It Is Left to Apps Script

A Service Account has no Drive storage quota of its own and cannot own newly created files, so the backend cannot copy the Template itself. Instead there is a Google Apps Script deployed as a Web App ([`apps_script/session_files.gs`](apps_script/session_files.gs)): it runs as the owner's Google account, creates the new file with Drive's native copy (formulas and formatting fully preserved), then adds the creator as an editor.

- It is a standalone project, not bound to a spreadsheet. A bound script is copied along with its spreadsheet, and a session file's editors can read its code; the only thing bound to the templates is the cell-note feature ([`template_notes.gs`](apps_script/template_notes.gs)).
- The Web App has to be open to "Anyone" for the backend to call it, so it checks a shared secret itself and refuses requests without the right one.
- The secret and the file and folder IDs are not in the code; they live in the Apps Script project's Script Properties. When one is missing the script fails outright instead of letting the request through.
- A session only ever has one file. With two files of the same name, the GM could be editing one while the site reads the other. So the backend looks before it creates and returns the file that is already there; when two people create the same session at once, the second waits for the first and gets the same file. Drive's file-name search takes a few seconds to find a new file, so until then the backend uses the file ID it remembers.
- The Service Account only needs "Viewer" access to the session folder. If its key leaks, the worst case is that the spreadsheets in that folder are read; they cannot be modified or deleted.

#### Sign-in and Authorization

**Verification happens in the backend.** The frontend gets an ID Token from Google Identity Services (GIS) and sends it in the `Authorization: Bearer` header on every API call; the backend checks its signature, expiry and audience (that it was issued for this project's OAuth Client ID), takes the email Google vouches for, and compares it against the whitelist.

**Deliberately no session of its own, and no credential kept in the browser.** Every request re-verifies Google's ID Token; after a refresh the page relies on GIS's silent sign-in to restore it (`auto_select` is enabled at initialization, then `prompt()` is called). The cost: with several Google accounts signed in to the browser, the user has to pick one by hand. The gain: once a GM is removed from the whitelist, their next request fails — no old tab keeps working on a credential that has not expired yet.

**The GM whitelist lives in an environment variable.** The list is real personal data and stays out of version control. When unset it is an empty list, so nobody is authorized — a broken configuration closes access instead of opening it to everyone. The whitelist only covers the website: in Drive a GM is still an editor of every session file they created, so removing a GM also means running `revokeEditor` in `session_files.gs`.

**"Invalid credential" and "cannot verify right now" are two different answers.** An invalid or expired credential gets `401`; a temporary failure such as not reaching Google gets `503`. The frontend signs the user out only on `401`; on a network failure or `503` it keeps the credential, locks the load button and retries automatically (the interval grows from 5 s up to 60 s). If temporary failures signed the user out too, they would have no way back: the sign-in bar is hidden from the second page onwards.

#### Other Security Measures

- **CORS**: only the exact origins listed in `FIRELESS_WAR__ALLOWED_ORIGINS` are allowed.
- **SRI**: the Chart.js and chartjs-plugin-datalabels CDN files are pinned to a version and carry a hash; Google's sign-in script changes at any time, so it deliberately has none.
- **CSP**: both pages declare a source whitelist — scripts only from this site, the two pinned CDN files and Google sign-in; connections only to the backend and Google sign-in.
- **Framing**: when another site embeds the page in an iframe, the page shows nothing and its code does not run. GitHub Pages cannot set response headers, so the page checks this itself.
- **Error responses**: always `{"error", "code"}`, never the raw text of a library's internal error. What a GM sees names the tab and cell, says the file is gone, or says Google can't be reached for now; the demo's failure messages are always fixed text. Request bodies are capped at 16 KB.
- **Input checks**: the date-time and the spreadsheet ID are accepted only in a fixed format; anything else is refused before it reaches Google.

#### Frontend

Vanilla JavaScript, `Chart.js` + `chartjs-plugin-datalabels` for the bar charts, and Noto Sans TC from Google Fonts as the main typeface.

**Three-page flow.**
1. **Page one**: enter a date and time; the page looks up whether the session file exists. If found, go to page two; if not, the page asks whether to create a new session, stays on page one after creating it, and a second press of the load button moves on to page two.
2. **Page two**: the opening intro screen, purely a transition with no API calls — data is fetched only once the start button is pressed.
3. **Page three**: the bar-chart overview — each of the five characters' business levels, money and points, a shared panel (legal/illegal business totals, the leading-business indicator, collapse warnings), and at the bottom a horizontal wheel picker for the 15 rounds.

**Data visualization logic.** Each character's five businesses (legitimate / loan-sharking / sex trade / drugs / arms) are drawn as a bar chart with a fixed Y axis of 0–25. Three global switches (`oniwara_out`/`mike_out`/`kouno_single`) change the display logic; for example, with `oniwara_out` on, Oniwara Kyosuke's businesses are "laundered", changing both their display names and how they count toward legal/illegal totals. The shared panel compares legal against illegal business and shows a collapse warning past a threshold; when `Global_Param!B10` is on, it also shows the "leading business" (the highest total among the four illegal categories; ties go to drugs, then finance, arms, sex trade).

**Keep-alive.** Render's free tier sleeps after about 15 minutes idle, and waking takes tens of seconds. As long as a tab is open, the frontend calls the shared service's `/health` once on load and every 5 minutes after, so the backend does not sleep while a GM is using it. The frontend only needs the request to arrive and never reads the response, so it uses `no-cors`.

**English demo (`/demo/`).** An English version for public showcase. The flow is the same as production; the only differences are that any Google account can use it (no whitelist check), it copies `FirelessWar_Demo` instead of the real Template, and the characters have generic names. Because it is open to everyone:

- The demo's files live in a separate Google account, with its own folder and Apps Script. A visitor is an editor of their own copy, so they can change its contents and its name, and the copy's owner and storage are those of the account the Apps Script runs as; keeping them apart keeps the demo away from real sessions entirely. When the demo's folder, URL or secret is missing, or the same as production's, the demo closes and production is unaffected.
- Each visitor can only find their own copy. On creation the backend writes a mark computed with the secret into the file's description, and lookups compare it; people who pick the same date and time each get their own session file.
- Its rate limits are stricter than the GMs', with a limit per account on top (see the table above).
- `/demo-round` reads demo session files only (a spreadsheet named `FirelessWar_Demo_` plus a date-time), refuses every other spreadsheet, and never falls back to the configured production spreadsheet — otherwise any Google account could use the demo to read other spreadsheets the Service Account can read.
- A visitor's edit access is not removed automatically. This is kept on purpose: the owner wants to see who has tried it (each file's description says who it was made for). `session_files.gs` has a function that clears old demo copies; adding a time-driven trigger makes it run periodically.

#### File Structure

```
apps_script/
  ├── session_files.gs    the Apps Script that creates session files, a standalone project (deployment steps at the top)
  └── template_notes.gs   the cell notes bound to the template spreadsheets

fireless-war-web/
  ├── index.html, script.js, style.css    production
  └── demo/                               English demo (the same three files)

router-backend/apps/fireless_war/
  ├── app.py              builds the Flask app, CORS, settings check
  ├── routes.py           every route and its limits
  ├── rate_limits.py      counts requests and how many run at once
  ├── auth.py             ID Token verification and the whitelist
  ├── config.py           reads the FIRELESS_WAR__ settings; constants
  ├── google_access.py    Sheet / Drive / Apps Script access layer
  ├── parse_data.py       business logic: what each column means, round parsing and calculation
  └── record_data.py      session file lookup and creation
router-backend/tests/fireless_war/        tests (Google is always replaced by fakes; nothing connects)
```

#### Known Limitations

- The three switches `oniwara_out`/`mike_out`/`kouno_single` and the most severe "city economy collapse" warning have only been checked against synthetic data; none has been triggered in a real game yet.
- When the file-creation script needs more than 30 s, the site reports a failure although the file may exist by then; pressing load again finds it.
- Whether sign-in is restored automatically after a refresh is up to Google; when it declines, the user has to press sign-in again.

### Setup Guide

The three parts' settings refer to each other — the frontend's address goes into the backend's and Google sign-in's settings, the backend's address goes into the frontend, and the Apps Script's URL and secret go into the backend — so the steps are gathered here. Follow them in order.

#### 1. Google Cloud: the Service Account and the sign-in Client ID

1. Create a project in the [Google Cloud Console](https://console.cloud.google.com/).
2. Under "APIs & Services" → "Library", enable the **Google Sheets API** and the **Google Drive API**.
3. Under "IAM & Admin" → "Service Accounts", create a service account (it needs no project role). Then open "Keys" → "Add key" → JSON and download the key file. Note the service account's email.
4. Under "APIs & Services" → "Credentials" → "Create credentials" → "OAuth client ID", choose "Web application". In "Authorized JavaScript origins" enter the frontend's origin (for example `https://<account>.github.io` — the domain only, no path). Note the Client ID.

#### 2. Google Drive: the folder and the templates

Production and the demo use two different Google accounts; do this step and the next one once in each.

1. Create a folder and put the template spreadsheet in it: the Template in the production account, `FirelessWar_Demo` in the demo account.
2. Share **this folder** with the service account email from step 1, with the "Viewer" role. It needs nothing higher, and nothing else has to be shared with it.
3. Open the template spreadsheet → "Extensions" → "Apps Script", paste in the whole of [`apps_script/template_notes.gs`](apps_script/template_notes.gs) and save. Only the notes go here, never the file-creation script from the next step.
4. Note two IDs (the part after `/folders/` or `/d/` in the URL): the folder and the template spreadsheet.

#### 3. Apps Script: the file-creation script

1. Create a standalone project in [Apps Script](https://script.google.com/home/projects/create) (not from a spreadsheet's "Extensions" menu) and paste in the whole of [`apps_script/session_files.gs`](apps_script/session_files.gs).
2. Follow the deployment steps at the top of the file: first set `SECRET` (a long random string from a password generator, a different one in each account), `FOLDER_ID`, `TEMPLATE_ID` and `FILENAME_PREFIX` (`FirelessWar_` for production, `FirelessWar_Demo_` for the demo) in Script Properties, then deploy as a web app.
3. Note the URL the deployment gives you (it ends in `/exec`).

#### 4. Backend: environment variables on router-backend

For deploying the service itself to Render, see the [`router-backend` README](https://github.com/beethoreven/router-backend). This project needs the variables below, all set in that service's Environment on Render and never in any repo:

| Variable | Required | Description |
|---|---|---|
| `FIRELESS_WAR__GOOGLE_CLIENT_ID` | Yes | The OAuth Client ID from step 1; must match the one the frontend uses |
| `FIRELESS_WAR__PERMITTED_USERS` | Yes | The GM whitelist: Google account emails, comma-separated |
| `FIRELESS_WAR__SERVICE_ACCOUNT_JSON` | Yes | The full JSON contents of the key file from step 1 |
| `FIRELESS_WAR__DRIVE_FOLDER_ID` | Yes | The production account's folder ID from step 2 |
| `FIRELESS_WAR__APPS_SCRIPT_URL` | Yes | The production account's `/exec` URL from step 3 |
| `FIRELESS_WAR__APPS_SCRIPT_SECRET` | Yes | Exactly the same as the production account's `SECRET` script property |
| `FIRELESS_WAR__ALLOWED_ORIGINS` | Yes | The frontend's origin, the same as entered in step 1 (comma-separated, no path) |
| `FIRELESS_WAR__DEMO_DRIVE_FOLDER_ID` | For the demo | The demo account's folder ID from step 2 |
| `FIRELESS_WAR__DEMO_APPS_SCRIPT_URL` | For the demo | The demo account's `/exec` URL from step 3 |
| `FIRELESS_WAR__DEMO_APPS_SCRIPT_SECRET` | For the demo | Exactly the same as the demo account's `SECRET` script property |

If any required one is missing, every request to this project gets `503`; the other projects in the shared service are unaffected. If one of the demo's three is missing, or the same as production's, only the demo closes.

#### 5. Frontend: fill in the backend address and the Client ID

Change four files in `fireless-war-web`, one set each for production and the demo:

1. `script.js` and `demo/script.js`: set `SERVICE_BASE` to the backend service's address (without `/fireless-war`) and `GOOGLE_CLIENT_ID` to the Client ID from step 1.
2. `index.html` and `demo/index.html`: change the backend address in the CSP's `connect-src` to the same one. Otherwise the browser blocks every API call.
3. After pushing to GitHub, open the repo's Settings → Pages, set Source to "Deploy from a branch", and choose the `main` branch and the `/ (root)` folder. The free plan requires the repo to be Public.

#### 6. Check

1. Check that the backend's settings are complete. It is done only when the answer is `{"ok": true}`; otherwise it lists the missing variables:

   ```bash
   curl https://<backend address>/fireless-war/ready
   ```

2. Open the frontend site, sign in with a whitelisted account, enter a date and time and create a new session; confirm a new file appears in the Drive folder and the site draws its charts.
3. Open `/demo/` and go through the same flow with any Google account.

If the sign-in button does not appear or sign-in fails, first check that the frontend origin is the same in all three places: the OAuth authorized origins, `FIRELESS_WAR__ALLOWED_ORIGINS`, and the actual address.
