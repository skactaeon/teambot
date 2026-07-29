/**
 * line_webhook.gs — reply to your briefing bot in LINE to steer the next report.
 *
 * Recognised phrases (reply to the bot with exactly this shape):
 *   "<name>不用回"        e.g. "Kenneth不用回"   -> that sender's unread mail
 *                                                    stops appearing in the
 *                                                    📧 信件整理 section forever
 *                                                    (until you unblock them).
 *   "<name>這次不用回"     e.g. "Kenneth這次不用回" -> hide it from the NEXT report
 *                                                    only; new mail still shows.
 *   "取消封鎖 <name>"      e.g. "取消封鎖 Kenneth" -> undo a 不用回 block.
 *
 * These are stored in YOUR OWN Firestore project (DIR_PROJECT below), in a doc
 * named after your id, e.g. `a1234_directives/state`. briefing.py reads that same
 * doc (read-only, unauthenticated) when building each report. Nobody else's
 * script writes to it and it never touches the shared room-booking collections.
 *
 * Access control: doPost(e) can't see LINE's X-Line-Signature header (Apps Script
 * web apps don't expose request headers), so the real guard is the userId check
 * in handleEvent_ — only messages from YOUR own LINE userId are acted on;
 * anything else (including a stray probe hitting this URL) is silently ignored.
 *
 * SETUP (one time):
 *  1. Edit the two lines under CONFIG below: set ME_ID to your id (must match
 *     "me_id" in config.json) and DIR_PROJECT to your own Firebase project id
 *     (must match "directives_project" in config.json).
 *  2. Project Settings -> Script Properties, add:
 *       LINE_USER_ID = your own LINE userId (same value as the LINE_USER secret
 *                      used by briefing.py)
 *       LINE_TOKEN   = your LINE channel access token (same value as the
 *                      LINE_TOKEN secret used by briefing.py)
 *  3. Project Settings -> "Show appsscript.json manifest" -> edit it, add:
 *       "oauthScopes": ["https://www.googleapis.com/auth/script.external_request",
 *                       "https://www.googleapis.com/auth/datastore"]
 *  4. Deploy -> New deployment -> type "Web app" -> Execute as: Me,
 *     Who has access: Anyone. Copy the resulting /exec URL.
 *  5. LINE Developers console -> Messaging API channel -> Messaging API tab ->
 *     Webhook URL: paste that /exec URL -> Verify -> turn "Use webhook" ON.
 *  6. Send the bot a test message, e.g. "測試不用回", and check it replies.
 */

// ------------------------------------------------------------------- CONFIG
var ME_ID = 'A1234';                          // your id — must match config.json "me_id"
var DIR_PROJECT = 'your-firebase-project-id'; // must match config.json "directives_project"

// Derived: same doc-id rule briefing.py uses, so both sides read/write one doc.
var DIR_DOC = ME_ID.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_directives';
var DIR_FS = 'https://firestore.googleapis.com/v1/projects/' + DIR_PROJECT +
             '/databases/(default)/documents/' + DIR_DOC + '/state';

// NOTE: Apps Script web apps don't expose incoming HTTP headers to doPost(e),
// so LINE's X-Line-Signature can't be checked here. The real access control is
// the userId check in handleEvent_ — only events whose source userId matches
// your own LINE_USER_ID are acted on; everything else is silently ignored.
function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    var events = body.events || [];
    events.forEach(handleEvent_);
  } catch (err) {
    console.error('doPost failed: ' + err);
  }
  return ContentService.createTextOutput('ok');
}

function handleEvent_(ev) {
  var myId = PropertiesService.getScriptProperties().getProperty('LINE_USER_ID');
  if (myId && ev.source && ev.source.userId !== myId) return;   // ignore anyone but you
  if (ev.type !== 'message' || ev.message.type !== 'text') return;

  // A pasted block of commands arrives as ONE message with newlines. Every rule
  // below is anchored ^...$ with no /m, so such a message would match nothing and
  // fail silently — run each line on its own instead.
  var replies = String(ev.message.text || '').split('\n')
    .map(function (line) { return line.trim(); })
    .filter(function (line) { return line; })
    .map(handleText_)
    .filter(function (r) { return r; });

  if (replies.length && ev.replyToken) replyLine_(ev.replyToken, replies.join('\n'));
}

// Runs ONE command line. Returns a reply string, or null when unrecognised.
function handleText_(text) {
  var reply = null;
  var m;
  if ((m = /^(.+?)(?:的)?(?:信件?|mail)?這(?:次|封|一封)不用回$/.exec(text))) {
    var whoOnce = m[1].trim();
    addToArray_('dismissedOnce', whoOnce);
    reply = '好，「' + whoOnce + '」這次的未讀信下次報告不會顯示，之後若有新信仍會正常顯示。';
  } else if ((m = /^(.+?)(?:的)?(?:信件?|mail)?不用回$/.exec(text))) {
    var who = m[1].trim();
    addToArray_('dismissed', who);
    reply = '好，「' + who + '」的未讀信之後每次報告都不會再顯示（永久封鎖），要取消請說「取消封鎖 ' + who + '」。';
  } else if ((m = /^(?:取消封鎖|解除封鎖)\s*(.+)$/.exec(text))) {
    var unblock = m[1].trim();
    removeFromArray_('dismissed', unblock);
    removeFromArray_('dismissedOnce', unblock);
    reply = '好，「' + unblock + '」已取消封鎖，下次報告會恢復正常顯示。';
  }
  return reply;
}

function getDirectiveDoc_() {
  var resp = UrlFetchApp.fetch(DIR_FS, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() === 404) return { fields: {} };
  return JSON.parse(resp.getContentText());
}

function addToArray_(field, value) {
  var doc = getDirectiveDoc_();
  var cur = (doc.fields[field] && doc.fields[field].arrayValue.values) || [];
  var vals = cur.map(function (v) { return v.stringValue; });
  if (vals.indexOf(value) === -1) vals.push(value);
  writeArray_(field, vals);
}

function removeFromArray_(field, value) {
  var doc = getDirectiveDoc_();
  var cur = (doc.fields[field] && doc.fields[field].arrayValue.values) || [];
  var vals = cur.map(function (v) { return v.stringValue; }).filter(function (v) { return v !== value; });
  writeArray_(field, vals);
}

function writeArray_(field, vals) {
  var resp = UrlFetchApp.fetch(DIR_FS + '?updateMask.fieldPaths=' + field, {
    method: 'patch',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    contentType: 'application/json',
    payload: JSON.stringify({ fields: makeFields_(field, vals) }),
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() >= 300) {
    console.error('Firestore write failed: ' + resp.getResponseCode() + ' ' + resp.getContentText());
  }
}

function makeFields_(field, vals) {
  var out = {};
  out[field] = { arrayValue: { values: vals.map(function (v) { return { stringValue: v }; }) } };
  return out;
}

function replyLine_(replyToken, text) {
  var token = PropertiesService.getScriptProperties().getProperty('LINE_TOKEN');
  if (!token) { console.error('No LINE_TOKEN script property set; cannot reply.'); return; }
  UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post',
    headers: { Authorization: 'Bearer ' + token },
    contentType: 'application/json',
    payload: JSON.stringify({ replyToken: replyToken, messages: [{ type: 'text', text: text }] }),
    muteHttpExceptions: true
  });
}

// ================= report scheduler (fires GitHub Actions) ===================
// GitHub's built-in cron is unreliable on free runners, so a time-driven
// trigger HERE calls the workflow_dispatch API at each report slot instead.
//
// SETUP (one time, after the webhook steps above):
//  A. Create a GitHub fine-grained personal access token:
//       GitHub -> Settings -> Developer settings -> Personal access tokens ->
//       Fine-grained tokens -> Generate. Repository access: only your fork.
//       Permissions -> Actions: Read and write. Copy the github_pat_... value.
//  B. Project Settings -> Script Properties, add TWO more properties:
//       GH_TOKEN = <the token from step A>
//       GH_REPO  = <your fork, e.g. yourname/teambot>
//  C. Project Settings -> Time zone -> Asia/Taipei.
//  D. Run setupTriggers() once (function picker at the top). Done: the report
//     now fires daily near 07:05 / 09:05 / 11:05 / 13:05 / 15:05 / 17:05.
//
// CHANGING THE SCHEDULE: edit TRIGGER_HOURS below AND "report_hours" in
// config.json (then update the CONFIG_JSON secret) so the two sides agree —
// and ALWAYS re-run setupTriggers() afterwards: deployed time triggers do NOT
// follow code edits by themselves.
var GH_WORKFLOW = 'briefing.yml';
var TRIGGER_HOURS = [7, 9, 11, 13, 15, 17];   // Taipei hours; fires near :05

function triggerBriefing() {
  var p = PropertiesService.getScriptProperties();
  var token = p.getProperty('GH_TOKEN'), repo = p.getProperty('GH_REPO');
  if (!token || !repo) throw new Error('Set script properties GH_TOKEN and GH_REPO first (see SETUP above).');
  var url = 'https://api.github.com/repos/' + repo + '/actions/workflows/' + GH_WORKFLOW + '/dispatches';
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json',
               'X-GitHub-Api-Version': '2022-11-28' },
    payload: JSON.stringify({ ref: 'main' }),
    muteHttpExceptions: true
  });
  console.log('dispatch -> HTTP ' + resp.getResponseCode());  // 204 = accepted
  // a one-time "X這次不用回" should only suppress THIS report — clear it a few
  // minutes later, after the workflow has had time to read it
  ScriptApp.newTrigger('clearDismissedOnce_').timeBased().after(5 * 60 * 1000).create();
}

function clearDismissedOnce_() {
  writeArray_('dismissedOnce', []);
  // spent one-off triggers pile up toward Apps Script's 20-trigger cap
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'clearDismissedOnce_') ScriptApp.deleteTrigger(t);
  });
}

function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'triggerBriefing') ScriptApp.deleteTrigger(t);
  });
  TRIGGER_HOURS.forEach(function (h) {
    ScriptApp.newTrigger('triggerBriefing').timeBased().atHour(h).nearMinute(5)
      .everyDays(1).inTimezone('Asia/Taipei').create();
  });
  console.log('Created ' + TRIGGER_HOURS.length + ' daily triggers near :05 (Asia/Taipei).');
}
