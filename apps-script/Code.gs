/* ======================================================================
   太魯閣族語學習島｜學習規則（後端 Code.gs 與本機示範版共用同一份）
   ----------------------------------------------------------------------
   一筆學習紀錄（event）的欄位：
     id 紀錄ID｜ts 時間(ISO)｜date 日期 YYYY-MM-DD（臺北時間）
     seat 座號｜name 姓名｜mode 個人/小組｜group 小組名稱
     activity 活動代碼｜skill 技能｜word 單字ID｜qid 題目ID｜session 場次ID
     first 首次答對(true/false/null)｜final 最後答對｜attempts 嘗試次數
     hint 使用提示｜valid 有效作答｜test 測試帳號｜wrong 誤選的單字ID｜note 備註
   ====================================================================== */
var LEARN = (function () {
  // 活動代碼 → 中文名稱、技能、是否算「有效作答」
  var ACT = {
    quiz_pic:  { label: "看圖選字",   skill: "看圖辨字", valid: true },
    quiz_word: { label: "看字選圖",   skill: "讀字辨義", valid: true },
    listen:    { label: "聽音選圖",   skill: "聽音辨義", valid: true },
    spell:     { label: "拼字",       skill: "拼字",     valid: true },
    order:     { label: "任務1排序",  skill: "讀字辨義", valid: true },
    review:    { label: "今天要複習", skill: "",         valid: true },   // 技能看題型
    speak:     { label: "口說（教師確認）", skill: "口說", valid: false }, // 只記錄，不算掌握度
    memory:    { label: "翻牌配對",   skill: "配對",     valid: false },
    card:      { label: "看單字卡",   skill: "",         valid: false },
    audio:     { label: "播放發音",   skill: "",         valid: false },
    plant_use: { label: "植物用途偵探", skill: "文化探索", valid: false },
    legacy:    { label: "舊版作答",   skill: "",         valid: true }
  };
  var STATE = {
    new:      { label: "還沒練", icon: "○", desc: "還沒有任何有效作答（看單字卡、聽發音不算）" },
    learning: { label: "練習中", icon: "✎", desc: "已經作答過，但還沒達到熟練標準；答錯後訂正也算練習中" },
    review:   { label: "待複習", icon: "↻", desc: "還沒訂正的錯題、到期要複習，或曾經熟練後又答錯" },
    mastered: { label: "已熟練", icon: "★", desc: "至少三次有效作答、跨兩個日期，最近三次都第一次就答對且沒用提示" }
  };
  // 規則參數（之後可以調整）
  var RULE = { minAnswers: 3, minDates: 2, recent: 3, reviewDays: [1, 3], roundSize: 5 };

  function addDays(dateStr, n) {
    var p = dateStr.split("-"), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
    return d.getUTCFullYear() + "-" + ("0" + (d.getUTCMonth() + 1)).slice(-2) + "-" + ("0" + d.getUTCDate()).slice(-2);
  }
  function isAnswer(e) {   // 個人模式、有效、而且有作答結果
    return e && e.mode === "個人" && e.valid === true && (e.first === true || e.first === false) && !!e.word;
  }
  function clean(e) { return e.first === true && !e.hint; }
  function dedup(events) {
    var seen = {}, out = [];
    for (var i = 0; i < events.length; i++) { var e = events[i]; if (!e || !e.id || seen[e.id]) continue; seen[e.id] = 1; out.push(e); }
    return out;
  }
  function byTime(a, b) { return a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0; }

  /* 一個學生、一個單字的狀態 */
  function wordState(answers, today) {
    answers = answers.slice().sort(byTime);
    var n = answers.length, dates = {}, everMastered = false, unresolved = false, sched = [];
    for (var i = 0; i < n; i++) {
      var a = answers[i]; dates[a.date] = 1;
      // 複習排程
      if (a.first === false) {
        if (a.final === true) { unresolved = false; sched = RULE.reviewDays.map(function (d) { return addDays(a.date, d); }); }
        else { unresolved = true; sched = []; }
      } else {
        if (unresolved) { unresolved = false; sched = RULE.reviewDays.map(function (d) { return addDays(a.date, d); }); }
        else if (a.hint) {           // 看提示才答對：到期的那次改成明天再複習
          var due = sched.filter(function (d) { return d <= a.date; });
          if (due.length) { sched = sched.filter(function (d) { return d > a.date; }); sched.unshift(addDays(a.date, 1)); }
        } else { sched = sched.filter(function (d) { return d > a.date; }); }
      }
      // 這個時間點是否達到熟練
      var upto = answers.slice(0, i + 1), last = upto.slice(-RULE.recent), ds = {};
      upto.forEach(function (x) { ds[x.date] = 1; });
      if (upto.length >= RULE.minAnswers && Object.keys(ds).length >= RULE.minDates && last.length === RULE.recent && last.every(clean)) everMastered = true;
    }
    var lastK = answers.slice(-RULE.recent);
    var masteredNow = n >= RULE.minAnswers && Object.keys(dates).length >= RULE.minDates && lastK.length === RULE.recent && lastK.every(clean);
    var dueDates = sched.filter(function (d) { return d <= today; });
    var dueNow = unresolved || dueDates.length > 0;
    var state = n === 0 ? "new" : masteredNow ? "mastered" : (everMastered || dueNow) ? "review" : "learning";
    var reason = state === "review" ? (unresolved ? "還沒訂正" : everMastered && !dueNow ? "熟練後又答錯" : "到期複習") : "";
    var skills = {};
    answers.forEach(function (a) { var s = a.skill || "其他"; skills[s] = skills[s] || { n: 0, first: 0 }; skills[s].n++; if (clean(a)) skills[s].first++; });
    var next = sched.filter(function (d) { return d > today; })[0] || "";
    return {
      state: state, reason: reason, answers: n, dates: Object.keys(dates).length,
      firstCorrect: answers.filter(clean).length, hints: answers.filter(function (a) { return a.hint; }).length,
      unresolved: unresolved, dueSince: dueDates[0] || (unresolved ? (answers[n - 1] || {}).date : ""), nextReview: next,
      lastDate: n ? answers[n - 1].date : "", skills: skills, everMastered: everMastered
    };
  }

  /* 一個學生全部單字的進度 */
  function progress(events, words, today) {
    events = dedup(events);
    var byWord = {}, seen = {};
    events.forEach(function (e) {
      if (isAnswer(e)) (byWord[e.word] = byWord[e.word] || []).push(e);
      else if (e.word && (e.activity === "card" || e.activity === "audio")) seen[e.word] = (seen[e.word] || 0) + 1;
    });
    var list = words.map(function (w) { var s = wordState(byWord[w] || [], today); s.word = w; s.seen = seen[w] || 0; return s; });
    // 今天要複習：先放還沒訂正的，再放到期的（越早到期越前面）
    var due = list.filter(function (s) { return s.state === "review"; }).sort(function (a, b) {
      if (a.unresolved !== b.unresolved) return a.unresolved ? -1 : 1;
      return (a.dueSince || "9") < (b.dueSince || "9") ? -1 : 1;
    });
    // 今天推薦練習：待複習 → 練習中（答對比例低的優先）→ 還沒練
    var learning = list.filter(function (s) { return s.state === "learning"; }).sort(function (a, b) { return (a.firstCorrect / a.answers) - (b.firstCorrect / b.answers); });
    var fresh = list.filter(function (s) { return s.state === "new"; });
    var rec = due.concat(learning, fresh).slice(0, RULE.roundSize).map(function (s) { return s.word; });
    var count = { new: 0, learning: 0, review: 0, mastered: 0 };
    list.forEach(function (s) { count[s.state]++; });
    return { today: today, words: list, due: due.map(function (s) { return s.word; }), reviewRound: due.slice(0, RULE.roundSize).map(function (s) { return s.word; }), recommend: rec, count: count };
  }

  /* 教師統計：events＝全部紀錄（已去重、含舊資料），roster＝名單（含 test 旗標），opt＝篩選條件 */
  function classStats(events, roster, words, today, opt) {
    opt = opt || {};
    events = dedup(events);
    var from = opt.from || "", to = opt.to || "9999-99-99", acts = opt.activity ? [opt.activity] : null;
    var inRange = function (e) { return e.date >= from && e.date <= to && (!acts || acts.indexOf(e.activity) >= 0); };
    var students = roster.filter(function (r) { return !r.test; });
    var testSeats = {}; roster.forEach(function (r) { if (r.test) testSeats[r.seat] = 1; });
    var formal = events.filter(function (e) { return !e.test && !testSeats[e.seat]; });
    var personal = formal.filter(function (e) { return e.mode === "個人" && e.seat; });
    var groupEv = formal.filter(function (e) { return e.mode === "小組"; });
    var pIn = personal.filter(inRange), gIn = groupEv.filter(inRange);
    var ans = pIn.filter(isAnswer);
    var rate = function (list) { return list.length ? list.filter(clean).length / list.length : null; };

    // 每位學生（未開始的也列出）
    var stu = students.map(function (r) {
      var mine = personal.filter(function (e) { return e.seat === r.seat; });
      var minIn = mine.filter(inRange), myAns = minIn.filter(isAnswer);
      var prog = progress(mine, words, today);
      return {
        seat: r.seat, name: r.name, events: minIn.length, answers: myAns.length, firstRate: rate(myAns),
        hints: myAns.filter(function (a) { return a.hint; }).length,
        count: prog.count, due: prog.due, lastDate: mine.length ? mine.map(function (e) { return e.date; }).sort().pop() : "",
        words: prog.words.map(function (w) { return { word: w.word, state: w.state, reason: w.reason, answers: w.answers, firstCorrect: w.firstCorrect, hints: w.hints, nextReview: w.nextReview, unresolved: w.unresolved }; }),
        started: minIn.length > 0
      };
    });
    // 每個單字
    var wordStats = words.map(function (w) {
      var a = ans.filter(function (e) { return e.word === w; });
      var wrong = {};
      a.forEach(function (e) { if (e.wrong) wrong[e.wrong] = (wrong[e.wrong] || 0) + 1; });
      var who = {}; a.forEach(function (e) { who[e.seat] = 1; });
      var states = { new: 0, learning: 0, review: 0, mastered: 0 };
      stu.forEach(function (s) { var p = progress(personal.filter(function (e) { return e.seat === s.seat; }), [w], today); states[p.words[0].state]++; });
      return {
        word: w, students: Object.keys(who).length, answers: a.length, firstRate: rate(a),
        hintRate: a.length ? a.filter(function (e) { return e.hint; }).length / a.length : null,
        errors: Object.keys(wrong).map(function (k) { return [k, wrong[k]]; }).sort(function (x, y) { return y[1] - x[1]; }).slice(0, 3),
        states: states
      };
    });
    // 小組（另外統計，不算進個人）
    var groups = {};
    gIn.forEach(function (e) {
      var k = (e.group || "未命名小組") + "｜" + e.date;
      var g = groups[k] = groups[k] || { group: e.group || "未命名小組", date: e.date, answers: 0, first: 0, speakOk: 0, speak: 0 };
      if (e.valid && (e.first === true || e.first === false)) { g.answers++; if (clean(e)) g.first++; }
      if (e.activity === "speak") { g.speak++; if (e.first) g.speakOk++; }
    });
    var practiced = stu.filter(function (s) { return s.started; });
    return {
      overview: {
        roster: students.length, practiced: practiced.length, notStarted: students.length - practiced.length,
        notStartedList: stu.filter(function (s) { return !s.started; }).map(function (s) { return s.seat + " " + s.name; }),
        answers: ans.length, firstRate: rate(ans), dueStudents: stu.filter(function (s) { return s.due.length > 0; }).length
      },
      students: stu, words: wordStats,
      groups: Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) { return a.date < b.date ? 1 : -1; }),
      records: pIn.concat(gIn).sort(byTime).reverse(),
      excluded: { test: events.filter(function (e) { return e.test || testSeats[e.seat]; }).length }
    };
  }

  /* 舊版「作答紀錄」一列 → 新格式（讀得到舊資料） */
  function fromLegacy(row, idx, dateOf, tz) {
    var qtype = String(row[5] || ""), word = String(row[4] || "");
    if (!word || word.indexOf(",") >= 0 || word.indexOf("翻牌") === 0) return null;
    var act = qtype.indexOf("看圖") === 0 ? "quiz_pic" : qtype.indexOf("看字") === 0 ? "quiz_word" : qtype.indexOf("任務3") === 0 ? "listen" : qtype.indexOf("任務2") === 0 ? "spell" : "legacy";
    var ok = row[6] === "答對";
    var ts = row[0] instanceof Date ? row[0].toISOString() : new Date(row[0]).toISOString();
    return {
      id: "legacy-" + idx, ts: ts, date: dateOf(row[0]), seat: String(row[1]).replace(/^'/, "").padStart(2, "0"), name: String(row[2]),
      mode: String(row[3] || "個人").indexOf("小組") >= 0 ? "小組" : "個人", group: "", activity: act, skill: (ACT[act] || {}).skill || "",
      word: word, qid: "", session: "legacy", first: ok, final: ok || qtype.indexOf("再試") >= 0, attempts: qtype.indexOf("再試") >= 0 ? 2 : 1,
      hint: qtype.indexOf("提示") >= 0, valid: true, test: false, wrong: "", note: "舊資料轉換"
    };
  }

  /* 送來的一筆紀錄 → 檢查、補上伺服器決定的欄位（不信任前端的姓名、日期、有效與否） */
  function normalize(e, who, now, dateOf, wordsOk) {
    if (!e || typeof e !== "object") return { error: "格式錯誤" };
    var id = String(e.id || ""); if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return { error: "紀錄ID格式錯誤" };
    var act = ACT[e.activity] ? e.activity : null; if (!act || act === "legacy") return { error: "未知的活動" };
    var word = e.word ? String(e.word) : "";
    if (word && wordsOk && !wordsOk[word]) return { error: "未知的單字" };
    var mode = who ? "個人" : "小組";
    var first = e.first === true ? true : e.first === false ? false : null;
    var skill = act === "review" ? (["看圖辨字", "讀字辨義", "聽音辨義", "拼字"].indexOf(e.skill) >= 0 ? e.skill : "看圖辨字") : ACT[act].skill;
    return { ok: {
      id: id, ts: now.toISOString(), date: dateOf(now), seat: who ? who.seat : "", name: who ? who.name : "",
      mode: mode, group: who ? "" : String(e.group || "").slice(0, 20), activity: act, skill: skill, word: word,
      qid: String(e.qid || "").slice(0, 60), session: String(e.session || "").slice(0, 40),
      first: first, final: e.final === true ? true : e.final === false ? false : first,
      attempts: Math.max(1, Math.min(20, parseInt(e.attempts, 10) || 1)), hint: e.hint === true,
      valid: ACT[act].valid && first !== null && !!word, test: !!(who && who.test),
      wrong: e.wrong && (!wordsOk || wordsOk[e.wrong]) ? String(e.wrong) : "", note: String(e.note || "").slice(0, 60)
    } };
  }

  var COLS = ["紀錄ID", "時間", "日期", "座號", "姓名", "模式", "小組", "活動", "技能", "單字ID", "題目ID", "場次ID", "首次答對", "最後答對", "嘗試次數", "使用提示", "有效作答", "測試帳號", "誤選", "備註"];
  var KEYS = ["id", "ts", "date", "seat", "name", "mode", "group", "activity", "skill", "word", "qid", "session", "first", "final", "attempts", "hint", "valid", "test", "wrong", "note"];
  function toRow(e) { return KEYS.map(function (k) { var v = e[k]; return v === null || v === undefined ? "" : v; }); }
  function fromRow(r) {
    var e = {}; KEYS.forEach(function (k, i) { e[k] = r[i]; });
    ["first", "final"].forEach(function (k) { e[k] = e[k] === true || e[k] === "TRUE" ? true : e[k] === false || e[k] === "FALSE" ? false : null; });
    ["hint", "valid", "test"].forEach(function (k) { e[k] = e[k] === true || e[k] === "TRUE"; });
    e.seat = String(e.seat || "").replace(/^'/, ""); if (e.seat) e.seat = e.seat.padStart(2, "0");
    e.id = String(e.id); e.date = String(e.date).slice(0, 10); e.ts = e.ts instanceof Date ? e.ts.toISOString() : String(e.ts); e.attempts = +e.attempts || 1;
    return e;
  }
  return { ACT: ACT, STATE: STATE, RULE: RULE, addDays: addDays, isAnswer: isAnswer, clean: clean, dedup: dedup, wordState: wordState,
    progress: progress, classStats: classStats, fromLegacy: fromLegacy, normalize: normalize, COLS: COLS, KEYS: KEYS, toRow: toRow, fromRow: fromRow };
})();
if (typeof module !== "undefined") module.exports = LEARN;

/**
 * 太魯閣族語學習島｜資料庫（Google 試算表 + 雲端硬碟）
 * 雲端位置：我的雲端硬碟 / 族語闖關 / 太魯閣族語學習島資料庫（錄音檔在 族語闖關 / 錄音）
 * 使用方式：
 *   1. 在試算表選「擴充功能 → Apps Script」，把這整份貼上並儲存。
 *   2. 上方選單選函式「setup」，按「執行」，依畫面授權。
 *   3. 「部署 → 新增部署作業 → 網頁應用程式」
 *      執行身分：我　／　誰可以存取：所有人
 *   4. 把部署後的網址（…/exec）貼到網站的 config.js。
 */

const SHEET = { roster: '學生名單', words: '單字錄音', ans: '作答紀錄', game: '闖關紀錄', ev: '學習紀錄' };
const TZ = 'Asia/Taipei';
const dateOf = d => Utilities.formatDate(new Date(d), TZ, 'yyyy-MM-dd');
const WORDS = [
  ['rungay', '猴子'], ['puurung', '貓頭鷹'], ['huling', '狗'], ['ngiyaw', '貓'], ['babuy', '豬'],
  ['qowlit', '老鼠'], ['qsurux', '魚'], ['mirit', '羊'], ['rudux', '雞'], ['qbhni', '鳥'],
  ["masu", "小米"],
  ["bunga", "地瓜"],
  ["sari", "芋頭"],
  ["sqmu", "玉米"],
  ["payay", "稻穀"],
  ["sungut", "樹豆"],
  ["djima", "竹子"],
  ["lxi djima", "竹筍"],
  ["mqrig", "山胡椒（馬告）"],
  ["brayaw", "姑婆芋"],
  ["sruhing", "山蘇"],
  ["rmala", "過貓"],
  ["usik", "辣椒"],
  ["baun", "南瓜"],
  ["lmbay", "山藥"],
  ["blbul", "香蕉"],
  ["sibus", "甘蔗"],
  ["qulit", "檜木"],
  ["phpah snegil", "山櫻花"],
  ["bowxi", "野百合"],
  ["embiyax su", "你好"],
  ["mhuway su balay", "謝謝"],
  ["swayay ta han", "再見"],
  ["iya qsiqa", "不客氣"],
  ["ini huya", "沒關係"],
  ["tama", "爸爸"],
  ["bubu", "媽媽"],
  ["baki", "爺爺"],
  ["payi", "奶奶"],
  ["mtgsa", "老師"],
  ["lupung", "朋友"],
  ["sapah", "家"],
  ["ptasan", "學校"],
  ["ekan", "吃"],
  ["mtaqi", "睡覺"],
  ["tluung", "坐下"]
];
const TEST_SEAT = '00'; // 老師測試帳號，不列入統計

/* ---------- 第一次安裝 ---------- */
function setup() {
  const ss = SpreadsheetApp.getActive();
  const make = (name, head, rows) => {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#e8dcc0');
      sh.setFrozenRows(1);
      if (rows && rows.length) {
        sh.getRange(2, 1, rows.length, head.length).setNumberFormat('@').setValues(rows);
      }
    }
    return sh;
  };
  const roster = [['00', '朱老師', '0000']];
  for (let i = 1; i <= 8; i++) {
    const s = String(i).padStart(2, '0');
    roster.push([s, '學生' + i, String(i % 10).repeat(4)]);
  }
  const rs = make(SHEET.roster, ['座號', '姓名', 'PIN'], roster);
  rs.getRange('A:C').setNumberFormat('@');
  const ws = make(SHEET.words, ['族語', '中文', '音檔ID', '更新時間'], WORDS.map(w => [w[0], w[1], '', '']));
  const known = new Set(wordRows().map(w => w.key));
  const missing = WORDS.filter(w => !known.has(w[0])).map(w => [w[0], w[1], '', '']);
  if (missing.length) ws.getRange(ws.getLastRow() + 1, 1, missing.length, 4).setValues(missing);
  make(SHEET.ans, ['時間', '座號', '姓名', '模式', '單字', '題型', '結果']);
  make(SHEET.game, ['時間', '座號', '姓名', '星星', '答題數', '答對數', '用時(秒)']);
  evSheet();

  // 錄音檔放在試算表所在資料夾（族語闖關）裡的「錄音」子資料夾
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('FOLDER_ID')) {
    const parents = DriveApp.getFileById(ss.getId()).getParents();
    const home = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
    const found = home.getFoldersByName('錄音');
    const folder = found.hasNext() ? found.next() : home.createFolder('錄音');
    props.setProperty('FOLDER_ID', folder.getId());
  }
  if (!props.getProperty('TEACHER_PW')) props.setProperty('TEACHER_PW', 'truku1234');
  const def = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);
  Logger.log('安裝完成！老師後台密碼：' + props.getProperty('TEACHER_PW') + '（可在「專案設定 → 指令碼屬性」修改 TEACHER_PW）');
}

/* ---------- 入口 ---------- */
function doGet() { return out({ ok: true, msg: '太魯閣族語學習島 API 運作中' }); }

function doPost(e) {
  try {
    const q = JSON.parse(e.postData.contents);
    const fn = ACTIONS[q.action];
    if (!fn) throw new Error('未知的動作：' + q.action);
    return out(Object.assign({ ok: true }, fn(q) || {}));
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- 工具 ---------- */
const sh = name => SpreadsheetApp.getActive().getSheetByName(name);
const seatOf = v => String(v).trim().padStart(2, '0');
function mask(name) {
  name = String(name).trim();
  if (name.length <= 1) return name;
  if (name.length === 2) return name[0] + 'O';
  return name[0] + 'O'.repeat(name.length - 2) + name[name.length - 1];
}
function rosterRows() {
  return sh(SHEET.roster).getDataRange().getValues().slice(1)
    .filter(r => String(r[0]).trim() !== '' && String(r[1]).trim() !== '')
    .map(r => ({ seat: seatOf(r[0]), name: String(r[1]).trim(), pin: String(r[2]).trim() }));
}
function student(q) {
  const s = rosterRows().find(r => r.seat === seatOf(q.seat));
  if (!s || s.pin !== String(q.pin)) throw new Error('座號或 PIN 不正確');
  return s;
}
function teacher(q) {
  const pw = PropertiesService.getScriptProperties().getProperty('TEACHER_PW');
  if (!pw || String(q.pw) !== pw) throw new Error('老師密碼不正確');
}
function append(name, row) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { sh(name).appendRow(row); } finally { lock.releaseLock(); }
}
function wordRows() {
  const v = sh(SHEET.words).getDataRange().getValues();
  return v.slice(1).map((r, i) => ({ row: i + 2, key: String(r[0]).trim(), fileId: String(r[2]).trim(), updated: r[3] }));
}

/* ---------- 動作 ---------- */
const ACTIONS = {
  ping: () => ({ msg: 'pong' }),

  roster: () => ({ roster: rosterRows().map(r => ({ seat: r.seat, name: mask(r.name) })) }),

  login: q => { const s = student(q); return { seat: s.seat, name: mask(s.name), token: makeToken(s.seat) }; },

  audio: () => {
    const map = {};
    wordRows().forEach(w => {
      if (!w.fileId) return;
      try { map[w.key] = Utilities.base64Encode(DriveApp.getFileById(w.fileId).getBlob().getBytes()); } catch (e) {}
    });
    return { audio: map };
  },

  logAnswer: q => {
    const s = student(q);
    append(SHEET.ans, [new Date(), "'" + s.seat, s.name, q.mode || '個人', q.word || '', q.qtype || '', q.correct ? '答對' : '答錯']);
    return {};
  },

  logGame: q => {
    const s = student(q);
    append(SHEET.game, [new Date(), "'" + s.seat, s.name, Number(q.stars) || 0, Number(q.total) || 0, Number(q.right) || 0, Number(q.secs) || 0]);
    return {};
  },

  teacherLogin: q => { teacher(q); return {}; },

  saveAudio: q => {
    teacher(q);
    let w = wordRows().find(r => r.key === q.key);
    if (!w) { // 新主題的單字：自動加到「單字錄音」分頁
      if (!/^[a-z'’ -]{1,40}$/i.test(String(q.key))) throw new Error('單字格式不正確');
      append(SHEET.words, [String(q.key), String(q.zh || ''), '', '']);
      w = wordRows().find(r => r.key === q.key);
    }
    const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
    const blob = Utilities.newBlob(Utilities.base64Decode(q.b64), 'audio/wav', q.key + '.wav');
    const file = folder.createFile(blob);
    if (w.fileId) { try { DriveApp.getFileById(w.fileId).setTrashed(true); } catch (e) {} }
    sh(SHEET.words).getRange(w.row, 3, 1, 2).setValues([[file.getId(), new Date()]]);
    return {};
  },

  deleteAudio: q => {
    teacher(q);
    const w = wordRows().find(r => r.key === q.key);
    if (w && w.fileId) {
      try { DriveApp.getFileById(w.fileId).setTrashed(true); } catch (e) {}
      sh(SHEET.words).getRange(w.row, 3, 1, 2).setValues([['', '']]);
    }
    return {};
  },

  stats: q => {
    teacher(q);
    const roster = rosterRows();
    const ans = sh(SHEET.ans).getDataRange().getValues().slice(1);
    const games = sh(SHEET.game).getDataRange().getValues().slice(1);
    const students = roster.filter(r => r.seat !== TEST_SEAT).map(r => {
      const a = ans.filter(x => seatOf(x[1]) === r.seat);
      const g = games.filter(x => seatOf(x[1]) === r.seat);
      const wrong = {};
      a.filter(x => x[6] === '答錯').forEach(x => { wrong[x[4]] = (wrong[x[4]] || 0) + 1; });
      const last = g.length ? g[g.length - 1][0] : (a.length ? a[a.length - 1][0] : '');
      return {
        seat: r.seat, name: r.name, games: g.length,
        best: g.reduce((m, x) => Math.max(m, Number(x[3]) || 0), 0),
        total: a.length, right: a.filter(x => x[6] === '答對').length,
        wrong: Object.entries(wrong).sort((x, y) => y[1] - x[1]).slice(0, 3),
        last: last ? Utilities.formatDate(new Date(last), Session.getScriptTimeZone(), 'M/d HH:mm') : ''
      };
    });
    const wv = sh(SHEET.words).getDataRange().getValues().slice(1).filter(r => String(r[0]).trim());
    const words = wv.map(r => {
      const k = String(r[0]).trim();
      const a = ans.filter(x => x[4] === k && seatOf(x[1]) !== TEST_SEAT);
      return { key: k, zh: String(r[1]), total: a.length, right: a.filter(x => x[6] === '答對').length };
    });
    const hasAudio = {};
    wordRows().forEach(w => { hasAudio[w.key] = !!w.fileId; });
    return { students: students, words: words, hasAudio: hasAudio };
  }
};

/* ======================================================================
   學習紀錄 v2（單字掌握度、錯題複習、教師統計）
   ====================================================================== */
function evSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SHEET.ev);
  if (!sh) {
    sh = ss.insertSheet(SHEET.ev);
    sh.getRange(1, 1, 1, LEARN.COLS.length).setValues([LEARN.COLS]).setFontWeight('bold').setBackground('#e8dcc0');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@'); sh.getRange('C:D').setNumberFormat('@');
  }
  return sh;
}
/* 學生登入權杖：座號＋到期時間＋簽章（後端驗證，不相信前端送來的座號姓名） */
function tokenSecret() {
  const props = PropertiesService.getScriptProperties();
  let k = props.getProperty('TOKEN_SECRET');
  if (!k) { k = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('TOKEN_SECRET', k); }
  return k;
}
function sign(text) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, tokenSecret())).replace(/=+$/, ''); }
function makeToken(seat) { const exp = Date.now() + 12 * 3600 * 1000; const body = seat + '.' + exp; return body + '.' + sign(body); }
function whoFromToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('auth:登入已失效，請重新登入');
  const body = parts[0] + '.' + parts[1];
  if (sign(body) !== parts[2] || Number(parts[1]) < Date.now()) throw new Error('auth:登入已失效，請重新登入');
  const s = rosterRows().find(r => r.seat === seatOf(parts[0]));
  if (!s) throw new Error('auth:找不到這位學生');
  return { seat: s.seat, name: s.name, test: s.seat === TEST_SEAT };
}
function wordIds() { return Array.from(new Set(WORDS.map(w => w[0]).concat(wordRows().map(w => w.key)).filter(Boolean))); }
function readEvents(seat) {
  const sh = evSheet(), last = sh.getLastRow();
  const rows = last > 1 ? sh.getRange(2, 1, last - 1, LEARN.COLS.length).getValues() : [];
  let ev = rows.filter(r => r[0] !== '').map(LEARN.fromRow);
  const legacy = sh.getParent().getSheetByName(SHEET.ans);
  if (legacy && legacy.getLastRow() > 1) {
    legacy.getRange(2, 1, legacy.getLastRow() - 1, 7).getValues().forEach((r, i) => {
      const e = LEARN.fromLegacy(r, i + 2, dateOf); if (e) { e.test = e.seat === TEST_SEAT; ev.push(e); }
    });
  }
  if (seat) ev = ev.filter(e => e.seat === seat && e.mode === '個人');
  return LEARN.dedup(ev);
}
Object.assign(ACTIONS, {
  logEvents: q => {
    const who = q.token ? whoFromToken(q.token) : null;
    const list = Array.isArray(q.events) ? q.events.slice(0, 200) : [];
    const ok = {}; wordIds().forEach(w => ok[w] = 1);
    const now = new Date(), res = { accepted: [], duplicate: [], rejected: [] }, rows = [];
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      const sh = evSheet(), last = sh.getLastRow();
      const seen = {}; if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(r => seen[String(r[0])] = 1);
      list.forEach(e => {
        if (!who && !String(e && e.group || '').trim()) { res.rejected.push({ id: e && e.id, reason: '沒有登入的紀錄只能是小組紀錄' }); return; }
        const n = LEARN.normalize(e, who, now, dateOf, ok);
        if (n.error) { res.rejected.push({ id: e && e.id, reason: n.error }); return; }
        if (seen[n.ok.id]) { res.duplicate.push(n.ok.id); return; }
        seen[n.ok.id] = 1; rows.push(LEARN.toRow(n.ok)); res.accepted.push(n.ok.id);
      });
      if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, LEARN.COLS.length).setValues(rows);
    } finally { lock.releaseLock(); }
    return res;
  },
  myProgress: q => {
    const who = whoFromToken(q.token);
    const p = LEARN.progress(readEvents(who.seat), wordIds(), dateOf(new Date()));
    return { progress: p };
  },
  teacherStats: q => {
    teacher(q);
    const roster = rosterRows().map(r => ({ seat: r.seat, name: r.name, test: r.seat === TEST_SEAT }));
    const st = LEARN.classStats(readEvents(), roster, wordIds(), dateOf(new Date()), { from: q.from || '', to: q.to || '', activity: q.activity || '' });
    st.records = st.records.slice(0, 3000);
    st.today = dateOf(new Date());
    return { stats: st };
  }
});
