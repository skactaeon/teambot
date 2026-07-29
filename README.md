# teambot — 上班族的 LINE 信件／會議／行程小幫手

每個上班日固定幾個時段，推一則 LINE 訊息給你，內容包含：

- **📧 信件整理** — 你的公司信箱（Outlook/IMAP）未讀信，依客戶分組，每封配一句
  AI 摘要與急迫度標籤（today／soon／fyi），並列出你已回信的確認。
- **🗓️ 今日行程** — 你 **Google 日曆**上的活動（預設）。公司內部使用者可另外串接會議室預約系統（`meeting_project`，選配）。

平常用「回覆 LINE 訊息」下指令：**`王大明不用回`** 之後的報告都不再顯示這位寄件者
的未讀信；**`王大明這次不用回`** 只跳過下一次；**`取消封鎖 王大明`** 解除。

<p align="center"><img src="docs/img/00-line-report.svg" width="380" alt="LINE 報告示意圖"></p>

這個套件**沒有**股票、沒有 PTT、也沒有桌面儀表板；而且**每個人各自 fork、各自的
金鑰、各自的 Firebase 專案**，不和任何其他人的機器人共用，也看不到別人的資料。

> 📌 文件中的圖都是**示意圖**（介面可能隨服務改版微調），圖裡的「王小明 / A1234 /
> example.com.tw」都是虛構範例，請換成你自己的資料。

---

## 事前準備

| # | 需要什麼 | 去哪裡拿 | 花費 |
|---|---|---|---|
| 1 | GitHub 帳號 | <https://github.com/> | 免費 |
| 2 | LINE Messaging API channel | <https://developers.line.biz/>（LINE 帳號登入 → 建 Provider → 建 Messaging API channel） | 免費 |
| 3 | 公司信箱的 IMAP 帳密與主機位址 | 問 IT（例：`mail.example.com.tw`，走 TLS） | — |
| 4 | Anthropic API key（信件 AI 摘要用） | <https://console.anthropic.com/> | 低用量、按量計費；沒有 key 報告照樣寄，只是信件沒有摘要 |
| 5 | 自己的 Firebase 專案（存你的「不用回」名單） | <https://console.firebase.google.com/>（建立專案 → 啟用 Firestore） | 免費 Spark 方案即可 |
| 6 | （公司內選配）會議室系統 project id——只有公司同事需要 | 向已在用的同事索取 | — |

---

## 安裝步驟

### 步驟 1：Fork 這個 repo

登入 GitHub，打開這個 repo，按右上角的 **Fork**，把整份專案複製到你自己的帳號下。
之後所有操作都在**你的 fork** 裡進行。

<img src="docs/img/01-fork.svg" width="720" alt="Fork 按鈕位置">

### 步驟 2：填寫 config.json

把 `config.example.json` 複製一份改名為 `config.json`，逐欄填入你的資料。
這個檔**不會被 commit**（已列在 .gitignore），裡面也**不放任何密碼**——密碼全部
放在步驟 4 的 GitHub Secrets。

<img src="docs/img/02-config.svg" width="720" alt="config.json 範例">

| 欄位 | 意思 |
|---|---|
| `me_id` | 你的工號／登入帳號（用來比對會議室系統裡「與你相關」的會議） |
| `me_name` | 你的姓名（信件與會議裡出現的寫法） |
| `mention_aliases` | 哪些字串代表「這封信在講我」——英文名、縮寫、中文姓名都列進去 |
| `report_title` | 每則 LINE 訊息的第一行，例：`"小明！跟你報告~"` |
| `meeting_project` | **共用**會議室系統的 Firebase project id（唯讀）——**向已在用的同事索取**。沒在用就留 `""`，行程就只剩 Google 日曆 |
| `directives_project` | **你自己**的 Firebase project id（步驟 5 建立的那個）。「不用回」名單存在這裡 |
| `mail_host` | IMAP 主機，例：`mail.example.com.tw` |
| `internal_domain` | 公司信箱網域，例：`example.com.tw`——這個網域的信標為「內部」，不歸入客戶 |
| `internal_label` | 內部信的顯示名稱（預設 `內部`） |
| `group_domains` | 集團／姊妹公司網域（準內部），沒有就 `{}` |
| `customer_map` | 寄件網域 → 客戶簡稱的對照表，例：`{"acme.com": "Acme"}`。決定信件整理的分組與歸檔資料夾 |
| `thread_signals` | `[關鍵字, 客戶名]` 清單——關鍵字出現在信件任何地方（含引文）就歸入該客戶。範例值是虛構的，換成你的 |
| `role_prompt` | 一句話描述你的職務，例：`"在製造業擔任品保"`——AI 用這個視角判斷哪封信急 |
| `sent_folders` | 寄件備份的 IMAP 資料夾名稱（用來做「已回信」確認），預設值涵蓋多數伺服器 |
| `bank_domains`、`ad_domains` | （可選）視為銀行通知／廣告的網域 |
| `report_hours` | 上班日寄報告的時段（當地時間的「小時」清單） |
| `offday_hours` | 週末與國定假日的（較少的）時段 |

### 步驟 3：建立 LINE channel，拿 token 和 userId

到 <https://developers.line.biz/> 建一個 **Messaging API** channel（沒有 Provider
先建一個），然後：

1. **Messaging API 分頁 → Channel access token → 按 Issue**，產生的長字串就是
   之後要填的 `LINE_TOKEN`。
2. **Basic settings 分頁 → Your user ID**（`U` 開頭的字串）就是 `LINE_USER`。
3. 用 Messaging API 分頁的 QR code **把這個機器人加為好友**（不加好友收不到推播）。
4. 建議順手把「自動回應訊息」關掉（LINE Official Account Manager → 回應設定），
   不然每次下指令它都會多回一句罐頭訊息。

<img src="docs/img/04-line-channel.svg" width="720" alt="LINE channel token 與 userId 位置">

### 步驟 4：把祕密放進 GitHub Secrets

在你的 fork：**Settings → Secrets and variables → Actions → New repository secret**，
一個一個加。**這些值永遠不要寫進任何會 commit 的檔案。**

<img src="docs/img/03-secrets.svg" width="720" alt="GitHub Secrets 設定頁">

| Secret 名稱 | 內容 |
|---|---|
| `LINE_TOKEN` | 步驟 3 的 channel access token |
| `LINE_USER` | 步驟 3 的 Your user ID（報告推播給你自己） |
| `MAIL_USER` | 信箱帳號 |
| `MAIL_PW` | 信箱密碼 |
| `MAIL_HOST` | IMAP 主機（和 config 的 `mail_host` 同值；兩邊都有時以 Secret 為準） |
| `ANTHROPIC_API_KEY` | Anthropic API key（信件摘要＋市場整理分析用） |
| `CLAUDE_CODE_OAUTH_TOKEN` | （可選）沒有 `ANTHROPIC_API_KEY` 時，市場整理分析改用這個（見步驟 8） |
| `CONFIG_JSON` | **把你整份 config.json 的內容原樣貼進來**。因為 config.json 不會被 commit，GitHub Actions 執行時是靠這個 Secret 重建它 |
| `GCAL_ICS_URL` | **行程來源（建議必設）**：Google 日曆的「私人 iCal 網址」（日曆設定 → 整合日曆 → .ics 私人網址） |
| `GCAL_OFFICE_ICS_URL` | （可選）第二個日曆的 iCal 網址 |

> ⚠️ 之後每次修改 config.json，記得回來**同步更新 `CONFIG_JSON` 這個 Secret**，
> 不然 Actions 上跑的還是舊設定。

### 步驟 5：建立自己的 Firebase 專案

到 <https://console.firebase.google.com/> **建立一個新專案**（名字自訂，例
`ming-teambot`），左側選單 **Firestore Database → 建立資料庫**（正式模式即可）。
這個專案只存你的「不用回」名單，**一定要是你自己的專案**，不要跟同事共用。

然後在 **Firestore → 規則** 允許那份名單文件被「讀取」（briefing 讀它不帶登入）、
「寫入」維持需驗證（只有你的 Apps Script 能寫）。文件路徑是
`<me_id 小寫>_directives/state`，例（`me_id` 是 A1234 時）：

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /a1234_directives/state {
      allow read: if true;
      allow write: if false;   // 寫入只透過你自己的 Apps Script（走 OAuth）
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

<img src="docs/img/09-firebase.svg" width="720" alt="Firebase 專案與 Firestore 規則">

### 步驟 6：部署 Apps Script（LINE 指令機器人）

「不用回」這些指令是由一個 Google Apps Script 網頁應用接收、寫進你的 Firebase。

1. 打開 <https://script.google.com/> → **新增專案**，把本 repo 的
   `line_webhook.gs` **整份貼進去**。
2. 改最上面兩個常數：`ME_ID`（＝config 的 `me_id`）、`DIR_PROJECT`
   （＝你步驟 5 的 Firebase project id）。
3. **專案設定（齒輪）→ 指令碼屬性**，新增兩筆：`LINE_USER_ID`（你的 userId）、
   `LINE_TOKEN`（channel token）。
4. 依照 `line_webhook.gs` 開頭 `SETUP` 註解，把兩個 OAuth scope 加進資訊清單
   （appsscript.json）。

<img src="docs/img/05-apps-script.svg" width="720" alt="Apps Script 編輯器與指令碼屬性">

5. 右上 **部署 → 新增部署作業 → 類型選「網頁應用程式」**：執行身分＝**我**、
   具有存取權的使用者＝**任何人**，按部署，**複製 `/exec` 結尾的網址**。

<img src="docs/img/06-deploy.svg" width="720" alt="部署為網頁應用程式">

6. 回到 LINE Developers 的 **Messaging API 分頁 → Webhook settings**：貼上
   `/exec` 網址、打開 **Use webhook**、按 **Verify** 應顯示 Success。

<img src="docs/img/07-webhook.svg" width="720" alt="LINE webhook 設定">

> 🔑 三個值必須互相一致：Apps Script 的 `ME_ID` ＝ config 的 `me_id`；
> Apps Script 的 `DIR_PROJECT` ＝ config 的 `directives_project`。
> 它們共同決定名單存在 Firestore 的哪份文件。

### 步驟 7：排程（預設 07:05／09:05／11:05／13:05／15:05／17:05）

GitHub 免費方案的內建 `schedule:` cron **常常延遲甚至被跳過**，所以排程放在
Apps Script（跟步驟 6 同一個專案）。照 `line_webhook.gs` 檔案最下方
「report scheduler」的 SETUP 註解做四步：

1. 建一個 GitHub fine-grained personal access token（只授權你的 fork、
   Actions 讀寫權限）。
2. 指令碼屬性加 `GH_TOKEN`（剛才的 token）與 `GH_REPO`（例 `yourname/teambot`）。
3. 專案時區設 Asia/Taipei。
4. 執行一次 `setupTriggers()`——完成，每天六個時段自動發報。

**想改時段**：改 `line_webhook.gs` 的 `TRIGGER_HOURS` ＋ config.json 的
`report_hours`（兩邊要一致，改完記得更新 `CONFIG_JSON` secret），然後**必須
重跑一次 `setupTriggers()`**——已建立的時間觸發器不會自己跟著程式碼變。

### 步驟 8（選配）：市場整理分析

啟用後，每天**第一個報告時段**（預設 07:05）會多一段「🧭 市場整理分析」——AI
以即時行情＋免費新聞為底、經 web search 查證後寫成的晨報。**預設只有兩節：
台美股大盤、美元匯率**；不設定金鑰的話報告照常寄，只是沒有這段。

**費用（擇一，依你的情況選）**：

| 你的情況 | 做法 | 費用 |
|---|---|---|
| 沒有訂閱 Claude（最常見） | 到 console.anthropic.com 儲值買 credits、建 API key → Secret `ANTHROPIC_API_KEY` | 按量計費，這個功能一天一次約每月 NT$30–100，最低儲值 US$5 就能跑很久 |
| 已訂閱 Claude（Pro/Max） | 本機裝 [Claude Code](https://github.com/anthropics/claude-code) 登入後跑 `claude setup-token` → Secret `CLAUDE_CODE_OAUTH_TOKEN` | 用你已付的訂閱額度，零新增費用 |
| 只為這功能考慮訂閱？ | 不建議——訂閱約 US$20/月起，單為晨報不划算；走上面的 API 按量即可 | — |

兩個金鑰都設時以 `ANTHROPIC_API_KEY` 優先。

**自訂分析內容**：config.json 的 `analysis_topics` 決定要哪幾節、順序如何，
可選值與各節的資料來源如下（來源都是免費公開管道，想換來源改
`briefing.py` 的 `_market_articles()`，每個來源旁都有註解標明）：

| 主題 | 預設 | 資料來源（可改） |
|---|---|---|
| `台美股大盤` | ✅ | Yahoo Finance 行情（台/美指數） |
| `美元匯率` | ✅ | Yahoo 行情＋中央銀行新聞稿 RSS |
| `鋼鐵原料` | — | MoneyDJ 鋼鐵分類新聞＋銅價 |
| `石油能源` | — | OilPrice.com RSS |
| `虛擬貨幣與黃金` | — | Yahoo 行情（BTC/黃金） |
| `陸日韓市場` | — | Yahoo 行情（上證/恒生/日經/KOSPI） |
| `AI動態` | — | web search（附消息來源名稱） |

改完 `analysis_topics` 記得同步更新 `CONFIG_JSON` secret。

**測試**：Actions 分頁 → briefing → Run workflow，`cmd` 填 `marketbrief`，
會只送出這段分析（不影響信件/行程）。本機也可跑
`python briefing.py marketbrief --dry`。

---

## 測試

1. **先測 Actions**：fork 的 **Actions 分頁 → briefing workflow → Run workflow**。
   一分鐘內你的 LINE 應該會收到一則報告。失敗就點進去看紅色那步的 log——最常見
   是 `CONFIG_JSON` 沒設或不是合法 JSON。

   <img src="docs/img/08-run-workflow.svg" width="720" alt="手動觸發 workflow">

2. **測指令機器人**：對機器人傳「`測試不用回`」，它應回覆已封鎖；再傳
   「`取消封鎖 測試`」還原。
3. **本機測（可選）**：`python briefing.py report --dry` 會把報告印在終端機而不
   真的寄出（需要本機有 config.json，並在環境變數設好 MAIL_USER/MAIL_PW 等）。
   加 `--force` 可跳過假日時段的檢查。

## 進階（可不理會）

`briefing.py` 另外提供 `filemail`（把**已讀或已回**的信自動歸檔到各客戶資料夾，
依 `customer_map`）與幾個 `debug*` 子指令。排程 workflow 每次會先跑 `report`
再跑 `filemail --handled-only`；歸檔失敗不會影響報告。

## 隱私

- `config.json` 是你自己的，永遠不會被 commit；Actions 上它由 `CONFIG_JSON`
  Secret 重建。
- 這個套件出廠時**不含任何真實姓名、網域、客戶、憑證**——範例值全是虛構的。
  唯一的共用值是會議室系統的 project id，那本來就是全團隊唯讀共用的。
- 每個人的 fork、Secrets、Firebase 專案彼此獨立：你的「不用回」名單、你的信箱
  內容，別人都碰不到。
