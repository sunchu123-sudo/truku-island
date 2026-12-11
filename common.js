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

/* 太魯閣族語學習島｜共用程式（資料、連線、錄音、播放） */
const A = {"rungay": {"zh": "猴子", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<circle cx=\"-27\" cy=\"0\" r=\"11\" fill=\"#a0673a\"/><circle cx=\"27\" cy=\"0\" r=\"11\" fill=\"#a0673a\"/>\n<circle cx=\"-27\" cy=\"0\" r=\"5\" fill=\"#f2c9a0\" stroke=\"none\"/><circle cx=\"27\" cy=\"0\" r=\"5\" fill=\"#f2c9a0\" stroke=\"none\"/>\n<circle cx=\"0\" cy=\"0\" r=\"26\" fill=\"#a0673a\"/>\n<path d=\"M-17,-4 C-17,-18 -3,-16 0,-8 C3,-16 17,-18 17,-4 C20,10 12,20 0,20 C-12,20 -20,10 -17,-4Z\" fill=\"#f2c9a0\"/>\n</g><circle cx=\"-7\" cy=\"-4\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"7\" cy=\"-4\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"-6\" cy=\"-5\" r=\"1\" fill=\"#fff\"/><circle cx=\"8\" cy=\"-5\" r=\"1\" fill=\"#fff\"/><path d=\"M-6,9 Q0,14 6,9\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-2\" cy=\"4\" r=\"1.2\" fill=\"#6b4423\"/><circle cx=\"2\" cy=\"4\" r=\"1.2\" fill=\"#6b4423\"/>"}, "puurung": {"zh": "貓頭鷹", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<path d=\"M-22,-18 L-14,-30 L-8,-20 L8,-20 L14,-30 L22,-18 C30,0 26,30 0,32 C-26,30 -30,0 -22,-18Z\" fill=\"#9b7348\"/>\n<path d=\"M-14,10 Q0,4 14,10 Q12,26 0,28 Q-12,26 -14,10Z\" fill=\"#e8d2a8\"/>\n<circle cx=\"-10\" cy=\"-8\" r=\"10\" fill=\"#fff6d8\"/><circle cx=\"10\" cy=\"-8\" r=\"10\" fill=\"#fff6d8\"/>\n<path d=\"M-4,0 L0,7 L4,0Z\" fill=\"#f0a830\"/>\n</g><circle cx=\"-10\" cy=\"-8\" r=\"5\" fill=\"#2b1d12\"/><circle cx=\"10\" cy=\"-8\" r=\"5\" fill=\"#2b1d12\"/>\n<circle cx=\"-8.5\" cy=\"-9.5\" r=\"1.6\" fill=\"#fff\"/><circle cx=\"11.5\" cy=\"-9.5\" r=\"1.6\" fill=\"#fff\"/>\n<path d=\"M-8,15 l2,3 l2,-3 M2,15 l2,3 l2,-3 M-3,21 l2,3 l2,-3\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"1.6\"/>"}, "huling": {"zh": "狗", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<circle cx=\"0\" cy=\"2\" r=\"24\" fill=\"#e2b276\"/>\n<path d=\"M-20,-14 C-36,-12 -36,14 -26,18 C-20,10 -18,0 -16,-8Z\" fill=\"#8a5a32\"/>\n<path d=\"M20,-14 C36,-12 36,14 26,18 C20,10 18,0 16,-8Z\" fill=\"#8a5a32\"/>\n<ellipse cx=\"0\" cy=\"12\" rx=\"12\" ry=\"9\" fill=\"#f6e2c2\"/>\n<path d=\"M-3,22 Q0,30 3,22Z\" fill=\"#e86a6a\" stroke-width=\"1.8\"/>\n</g><circle cx=\"-9\" cy=\"-3\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"9\" cy=\"-3\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"-8\" cy=\"-4\" r=\"1\" fill=\"#fff\"/><circle cx=\"10\" cy=\"-4\" r=\"1\" fill=\"#fff\"/><ellipse cx=\"0\" cy=\"8\" rx=\"4.5\" ry=\"3.2\" fill=\"#2b1d12\"/>\n<path d=\"M-5,15 Q0,19 5,15\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>"}, "ngiyaw": {"zh": "貓", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<path d=\"M-22,-6 L-20,-30 L-6,-20 Z\" fill=\"#f0a24a\"/><path d=\"M22,-6 L20,-30 L6,-20Z\" fill=\"#f0a24a\"/>\n<circle cx=\"0\" cy=\"2\" r=\"24\" fill=\"#f0a24a\"/>\n<path d=\"M-8,-20 l3,8 M0,-22 l0,9 M8,-20 l-3,8\" fill=\"none\"/>\n<ellipse cx=\"0\" cy=\"12\" rx=\"10\" ry=\"7\" fill=\"#fbe6c6\"/>\n</g><circle cx=\"-9\" cy=\"-1\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"9\" cy=\"-1\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"-8\" cy=\"-2\" r=\"1\" fill=\"#fff\"/><circle cx=\"10\" cy=\"-2\" r=\"1\" fill=\"#fff\"/><path d=\"M-3,7 L3,7 L0,10Z\" fill=\"#e8737a\"/>\n<path d=\"M0,10 Q-4,14 -7,12 M0,10 Q4,14 7,12\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M-12,9 L-30,5 M-12,13 L-30,15 M12,9 L30,5 M12,13 L30,15\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"1.6\"/>"}, "babuy": {"zh": "豬", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<path d=\"M-20,-12 L-24,-30 L-8,-22Z\" fill=\"#f4a8b2\"/><path d=\"M20,-12 L24,-30 L8,-22Z\" fill=\"#f4a8b2\"/>\n<circle cx=\"0\" cy=\"2\" r=\"25\" fill=\"#f8bcc4\"/>\n<ellipse cx=\"0\" cy=\"10\" rx=\"12\" ry=\"8.5\" fill=\"#f08e9c\"/>\n</g><ellipse cx=\"-4\" cy=\"10\" rx=\"2.2\" ry=\"3.2\" fill=\"#8a3a48\"/><ellipse cx=\"4\" cy=\"10\" rx=\"2.2\" ry=\"3.2\" fill=\"#8a3a48\"/>\n<circle cx=\"-10\" cy=\"-6\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"10\" cy=\"-6\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"-9\" cy=\"-7\" r=\"1\" fill=\"#fff\"/><circle cx=\"11\" cy=\"-7\" r=\"1\" fill=\"#fff\"/><circle cx=\"-16\" cy=\"6\" r=\"4\" fill=\"#f58aa0\" opacity=\".6\"/><circle cx=\"16\" cy=\"6\" r=\"4\" fill=\"#f58aa0\" opacity=\".6\"/>"}, "qowlit": {"zh": "老鼠", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<circle cx=\"-20\" cy=\"-16\" r=\"14\" fill=\"#a8a29a\"/><circle cx=\"20\" cy=\"-16\" r=\"14\" fill=\"#a8a29a\"/>\n<circle cx=\"-20\" cy=\"-16\" r=\"8\" fill=\"#f2b8bc\" stroke=\"none\"/><circle cx=\"20\" cy=\"-16\" r=\"8\" fill=\"#f2b8bc\" stroke=\"none\"/>\n<path d=\"M-20,0 C-20,-20 20,-20 20,0 C20,14 6,26 0,28 C-6,26 -20,14 -20,0Z\" fill=\"#c4bdb3\"/>\n</g><circle cx=\"-8\" cy=\"-2\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"8\" cy=\"-2\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"-7\" cy=\"-3\" r=\"1\" fill=\"#fff\"/><circle cx=\"9\" cy=\"-3\" r=\"1\" fill=\"#fff\"/><circle cx=\"0\" cy=\"22\" r=\"3.5\" fill=\"#e8737a\"/>\n<path d=\"M-6,16 L-28,12 M-6,19 L-28,22 M6,16 L28,12 M6,19 L28,22\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"1.5\"/>"}, "qsurux": {"zh": "魚", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<path d=\"M22,0 L40,-16 L38,0 L40,16Z\" fill=\"#4a9cc4\"/>\n<path d=\"M-32,0 C-20,-24 14,-24 26,0 C14,24 -20,24 -32,0Z\" fill=\"#7cc4e0\"/>\n<path d=\"M-6,-17 Q4,-30 14,-14\" fill=\"#4a9cc4\"/>\n<path d=\"M-14,-12 Q-8,0 -14,12\" fill=\"none\"/>\n<path d=\"M-2,-6 q4,4 0,8 M6,-8 q4,5 0,10 M14,-5 q3,4 0,7\" fill=\"none\" stroke-width=\"1.8\"/>\n</g><circle cx=\"-22\" cy=\"-3\" r=\"3.3\" fill=\"#2b1d12\"/><circle cx=\"-21\" cy=\"-4\" r=\"1\" fill=\"#fff\"/>"}, "mirit": {"zh": "羊", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<path d=\"M-10,-18 C-20,-34 -36,-30 -32,-16\" fill=\"none\" stroke-width=\"5\" stroke=\"#8a6a44\"/>\n<path d=\"M10,-18 C20,-34 36,-30 32,-16\" fill=\"none\" stroke-width=\"5\" stroke=\"#8a6a44\"/>\n<ellipse cx=\"-24\" cy=\"-6\" rx=\"11\" ry=\"5\" fill=\"#f4efe4\" transform=\"rotate(20 -24 -6)\"/>\n<ellipse cx=\"24\" cy=\"-6\" rx=\"11\" ry=\"5\" fill=\"#f4efe4\" transform=\"rotate(-20 24 -6)\"/>\n<path d=\"M-16,-14 C-16,-26 16,-26 16,-14 C18,4 12,20 0,22 C-12,20 -18,4 -16,-14Z\" fill=\"#fbf8f0\"/>\n<path d=\"M-5,21 L0,34 L5,21Z\" fill=\"#f4efe4\"/>\n<ellipse cx=\"0\" cy=\"12\" rx=\"7\" ry=\"5\" fill=\"#f2d6cc\"/>\n</g><circle cx=\"-7\" cy=\"-6\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"7\" cy=\"-6\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"-6\" cy=\"-7\" r=\"1\" fill=\"#fff\"/><circle cx=\"8\" cy=\"-7\" r=\"1\" fill=\"#fff\"/><circle cx=\"-2.5\" cy=\"12\" r=\"1.3\" fill=\"#6b4423\"/><circle cx=\"2.5\" cy=\"12\" r=\"1.3\" fill=\"#6b4423\"/>"}, "rudux": {"zh": "雞", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<path d=\"M-6,-28 q4,-8 8,0 q4,-8 8,0 q5,-4 4,6 L-6,-20Z\" fill=\"#e8463c\"/>\n<path d=\"M-18,6 C-22,-14 -10,-26 2,-24 C16,-22 18,-8 14,0 C26,-2 32,8 26,18 C18,30 -14,30 -18,6Z\" fill=\"#fffaf0\"/>\n<path d=\"M-4,12 Q6,6 14,14 Q6,22 -4,12Z\" fill=\"#f2ead8\"/>\n<path d=\"M-20,-10 L-30,-6 L-20,-3Z\" fill=\"#f0a830\"/>\n<path d=\"M-19,-2 q-3,6 1,8 q3,-3 -1,-8Z\" fill=\"#e8463c\" stroke-width=\"1.8\"/>\n<path d=\"M-4,28 l0,8 M6,28 l0,8 M-7,36 l6,0 M3,36 l6,0\" fill=\"none\" stroke=\"#e09030\" stroke-width=\"2.4\"/>\n</g><circle cx=\"-10\" cy=\"-12\" r=\"3\" fill=\"#2b1d12\"/><circle cx=\"-9\" cy=\"-13\" r=\"1\" fill=\"#fff\"/>"}, "qbhni": {"zh": "鳥", "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\">\n<path d=\"M20,4 L38,-4 L34,8 L38,16Z\" fill=\"#3c7cb8\"/>\n<path d=\"M-24,2 C-24,-22 14,-24 22,2 C24,20 -6,26 -16,18 C-22,14 -24,8 -24,2Z\" fill=\"#6aaee0\"/>\n<path d=\"M-18,10 C-12,24 10,22 14,10 C4,16 -8,16 -18,10Z\" fill=\"#fde6a8\"/>\n<path d=\"M-4,-2 C6,-6 16,0 18,8 C8,10 0,6 -4,-2Z\" fill=\"#3c7cb8\"/>\n<path d=\"M-24,-4 L-34,0 L-24,4Z\" fill=\"#f0a830\"/>\n<path d=\"M-8,22 l-2,8 M2,22 l2,8\" fill=\"none\" stroke=\"#e09030\"/>\n</g><circle cx=\"-14\" cy=\"-6\" r=\"3.2\" fill=\"#2b1d12\"/><circle cx=\"-13\" cy=\"-7\" r=\"1\" fill=\"#fff\"/>"}};
const ANIMALKEYS = ["rungay", "puurung", "huling", "ngiyaw", "babuy", "qowlit", "qsurux", "mirit", "rudux", "qbhni"];
// 植物名稱與用途依使用者提供的「太魯閣族常用植物 20 種」清單。
const PLANTS = {
  "masu": {
    "zh": "小米",
    "note": "傳統主食，也用在祭儀與釀酒",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-13 30 Q-19 -1 -12 -28 M3 31 Q10 2 6 -29 M17 30 Q24 4 22 -23\" fill=\"none\" stroke=\"#718947\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><ellipse cx=\"-15\" cy=\"-25\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -25)\"/><ellipse cx=\"-9\" cy=\"-24\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 -9 -24)\"/><ellipse cx=\"-15\" cy=\"-20\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -20)\"/><ellipse cx=\"-9\" cy=\"-19\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 -9 -19)\"/><ellipse cx=\"-15\" cy=\"-15\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -15)\"/><ellipse cx=\"-9\" cy=\"-14\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 -9 -14)\"/><ellipse cx=\"-15\" cy=\"-10\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -10)\"/><ellipse cx=\"-9\" cy=\"-9\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 -9 -9)\"/><ellipse cx=\"-15\" cy=\"-5\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -5)\"/><ellipse cx=\"-9\" cy=\"-4\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 -9 -4)\"/><ellipse cx=\"3\" cy=\"-27\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -27)\"/><ellipse cx=\"9\" cy=\"-26\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 9 -26)\"/><ellipse cx=\"3\" cy=\"-22\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -22)\"/><ellipse cx=\"9\" cy=\"-21\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 9 -21)\"/><ellipse cx=\"3\" cy=\"-17\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -17)\"/><ellipse cx=\"9\" cy=\"-16\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 9 -16)\"/><ellipse cx=\"3\" cy=\"-12\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -12)\"/><ellipse cx=\"9\" cy=\"-11\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 9 -11)\"/><ellipse cx=\"3\" cy=\"-7\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -7)\"/><ellipse cx=\"9\" cy=\"-6\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 9 -6)\"/><ellipse cx=\"19\" cy=\"-21\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -21)\"/><ellipse cx=\"25\" cy=\"-20\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 25 -20)\"/><ellipse cx=\"19\" cy=\"-16\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -16)\"/><ellipse cx=\"25\" cy=\"-15\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 25 -15)\"/><ellipse cx=\"19\" cy=\"-11\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -11)\"/><ellipse cx=\"25\" cy=\"-10\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 25 -10)\"/><ellipse cx=\"19\" cy=\"-6\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -6)\"/><ellipse cx=\"25\" cy=\"-5\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 25 -5)\"/><ellipse cx=\"19\" cy=\"-1\" rx=\"3.5\" ry=\"3.8\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -1)\"/><ellipse cx=\"25\" cy=\"0\" rx=\"3.5\" ry=\"3.8\" fill=\"#edce78\" transform=\"rotate(35 25 0)\"/><g transform=\"translate(-14 25) rotate(-42) scale(0.65)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(13 27) rotate(50) scale(0.65)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g>",
    "photo": "assets/plants/masu.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Japanese_Foxtail_millet_02.jpg",
    "photoArtist": "STRONGlk7",
    "photoLicense": "CC BY-SA 3.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/3.0"
  },
  "bunga": {
    "zh": "地瓜",
    "note": "山田常見的主食作物",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><g transform=\"translate(10 -2) rotate(35) scale(0.8)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><path d=\"M-23 6 Q-26 -10 -9 -10 Q8 -9 20 7 Q32 16 25 25 Q10 37 -8 26 Q-24 22 -23 6Z\" fill=\"#ba728d\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-14 6 l5 2 M-2 17 l5 2 M12 22 l4 -1\" fill=\"none\" stroke=\"#8c6249\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>",
    "photo": "assets/plants/bunga.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Ipomoea_batatas_-_Tubers.jpg",
    "photoArtist": "Filo gèn'",
    "photoLicense": "CC BY-SA 4.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  "sari": {
    "zh": "芋頭",
    "note": "主食作物，莖葉也可以煮",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M0 7 L5 -20\" fill=\"none\" stroke=\"#658d49\" stroke-width=\"4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(5 -12) rotate(20) scale(0.65)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><path d=\"M-17 6 Q-18 -6 -3 -7 Q15 -8 19 10 Q24 31 0 32 Q-22 30 -17 6Z\" fill=\"#b5a095\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-13 8 Q0 13 16 8 M-15 17 Q0 22 18 17 M-9 25 Q0 28 11 25\" fill=\"none\" stroke=\"#7a6156\" stroke-width=\"1.7\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>",
    "photo": "assets/plants/sari.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:(MHNT)_Colocasia_esculenta_-_Les_Martels,_Giroussens_Tarn.jpg",
    "photoArtist": "Didier Descouens",
    "photoLicense": "CC BY-SA 4.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  "sqmu": {
    "zh": "玉米",
    "note": "傳統硬質玉米，曬乾掛在屋簷下保存",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><ellipse cx=\"0\" cy=\"0\" rx=\"13\" ry=\"29\" fill=\"#f2c956\" transform=\"rotate(0 0 0)\"/><ellipse cx=\"-7\" cy=\"-18\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 -7 -18)\"/><ellipse cx=\"-7\" cy=\"-10\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 -7 -10)\"/><ellipse cx=\"-7\" cy=\"-2\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 -7 -2)\"/><ellipse cx=\"-7\" cy=\"6\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 -7 6)\"/><ellipse cx=\"-7\" cy=\"14\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 -7 14)\"/><ellipse cx=\"-7\" cy=\"22\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 -7 22)\"/><ellipse cx=\"0\" cy=\"-18\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 0 -18)\"/><ellipse cx=\"0\" cy=\"-10\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 0 -10)\"/><ellipse cx=\"0\" cy=\"-2\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 0 -2)\"/><ellipse cx=\"0\" cy=\"6\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 0 6)\"/><ellipse cx=\"0\" cy=\"14\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 0 14)\"/><ellipse cx=\"0\" cy=\"22\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 0 22)\"/><ellipse cx=\"7\" cy=\"-18\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 7 -18)\"/><ellipse cx=\"7\" cy=\"-10\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 7 -10)\"/><ellipse cx=\"7\" cy=\"-2\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 7 -2)\"/><ellipse cx=\"7\" cy=\"6\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 7 6)\"/><ellipse cx=\"7\" cy=\"14\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 7 14)\"/><ellipse cx=\"7\" cy=\"22\" rx=\"2.5\" ry=\"3.2\" fill=\"#ffe399\" transform=\"rotate(0 7 22)\"/><path d=\"M0 32 Q-31 19 -22 -9 Q-6 0 0 32Z\" fill=\"#70aa52\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 32 Q30 12 23 -16 Q7 -5 0 32Z\" fill=\"#8bbe62\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>",
    "photo": "assets/plants/sqmu.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Starr-110621-6258-Zea_mays-cv_Sugar_Dots_ear-Hawea_Pl_Olinda-Maui_(25097268155).jpg",
    "photoArtist": "Forest and Kim Starr",
    "photoLicense": "CC BY 3.0 us",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by/3.0/us/deed.en"
  },
  "payay": {
    "zh": "稻穀",
    "note": "水稻與旱稻，去殼後是白米",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-13 30 Q-19 -1 -12 -28 M3 31 Q10 2 6 -29 M17 30 Q24 4 22 -23\" fill=\"none\" stroke=\"#718947\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><ellipse cx=\"-15\" cy=\"-25\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -25)\"/><ellipse cx=\"-9\" cy=\"-24\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 -9 -24)\"/><ellipse cx=\"-15\" cy=\"-20\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -20)\"/><ellipse cx=\"-9\" cy=\"-19\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 -9 -19)\"/><ellipse cx=\"-15\" cy=\"-15\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -15)\"/><ellipse cx=\"-9\" cy=\"-14\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 -9 -14)\"/><ellipse cx=\"-15\" cy=\"-10\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -10)\"/><ellipse cx=\"-9\" cy=\"-9\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 -9 -9)\"/><ellipse cx=\"-15\" cy=\"-5\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 -15 -5)\"/><ellipse cx=\"-9\" cy=\"-4\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 -9 -4)\"/><ellipse cx=\"3\" cy=\"-27\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -27)\"/><ellipse cx=\"9\" cy=\"-26\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 9 -26)\"/><ellipse cx=\"3\" cy=\"-22\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -22)\"/><ellipse cx=\"9\" cy=\"-21\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 9 -21)\"/><ellipse cx=\"3\" cy=\"-17\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -17)\"/><ellipse cx=\"9\" cy=\"-16\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 9 -16)\"/><ellipse cx=\"3\" cy=\"-12\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -12)\"/><ellipse cx=\"9\" cy=\"-11\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 9 -11)\"/><ellipse cx=\"3\" cy=\"-7\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 3 -7)\"/><ellipse cx=\"9\" cy=\"-6\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 9 -6)\"/><ellipse cx=\"19\" cy=\"-21\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -21)\"/><ellipse cx=\"25\" cy=\"-20\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 25 -20)\"/><ellipse cx=\"19\" cy=\"-16\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -16)\"/><ellipse cx=\"25\" cy=\"-15\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 25 -15)\"/><ellipse cx=\"19\" cy=\"-11\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -11)\"/><ellipse cx=\"25\" cy=\"-10\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 25 -10)\"/><ellipse cx=\"19\" cy=\"-6\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -6)\"/><ellipse cx=\"25\" cy=\"-5\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 25 -5)\"/><ellipse cx=\"19\" cy=\"-1\" rx=\"2.5\" ry=\"4.5\" fill=\"#e6bf5d\" transform=\"rotate(-35 19 -1)\"/><ellipse cx=\"25\" cy=\"0\" rx=\"2.5\" ry=\"4.5\" fill=\"#edce78\" transform=\"rotate(35 25 0)\"/><g transform=\"translate(-14 25) rotate(-42) scale(0.65)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(13 27) rotate(50) scale(0.65)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g>",
    "photo": "assets/plants/payay.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Rice_panicle_in_Bangladesh.jpg",
    "photoArtist": "Sajib5467",
    "photoLicense": "CC0",
    "photoLicenseUrl": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"
  },
  "sungut": {
    "zh": "樹豆",
    "note": "常和小米、地瓜一起種的豆類",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-27 -18 Q-4 -30 26 -9 Q22 19 -5 12 Q-24 7 -27 -18Z\" fill=\"#7aaa58\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><ellipse cx=\"-15\" cy=\"-13\" rx=\"5\" ry=\"6\" fill=\"#d3b17c\" transform=\"rotate(-20 -15 -13)\"/><ellipse cx=\"-4\" cy=\"-12\" rx=\"5\" ry=\"6\" fill=\"#d3b17c\" transform=\"rotate(-20 -4 -12)\"/><ellipse cx=\"7\" cy=\"-8\" rx=\"5\" ry=\"6\" fill=\"#d3b17c\" transform=\"rotate(-20 7 -8)\"/><ellipse cx=\"16\" cy=\"-3\" rx=\"5\" ry=\"6\" fill=\"#d3b17c\" transform=\"rotate(-20 16 -3)\"/><ellipse cx=\"-16\" cy=\"26\" rx=\"6\" ry=\"5\" fill=\"#b98b61\" transform=\"rotate(20 -16 26)\"/><ellipse cx=\"0\" cy=\"26\" rx=\"6\" ry=\"5\" fill=\"#b98b61\" transform=\"rotate(20 0 26)\"/><ellipse cx=\"16\" cy=\"26\" rx=\"6\" ry=\"5\" fill=\"#b98b61\" transform=\"rotate(20 16 26)\"/></g>",
    "photo": "assets/plants/sungut.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Starr-090602-8777-Cajanus_cajan-leaves_and_pods-Wailuku-Maui_(24594387329).jpg",
    "photoArtist": "Forest and Kim Starr",
    "photoLicense": "CC BY 3.0 us",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by/3.0/us/deed.en"
  },
  "djima": {
    "zh": "竹子",
    "note": "蓋家屋、做器具與竹筒",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-20 32 V-29 H-12 V32Z\" fill=\"#81b463\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-21 -14 H-11 M-21 3 H-11 M-21 20 H-11\" fill=\"none\" stroke=\"#426d42\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-4 32 V-29 H4 V32Z\" fill=\"#81b463\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-5 -14 H5 M-5 3 H5 M-5 20 H5\" fill=\"none\" stroke=\"#426d42\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M12 32 V-29 H20 V32Z\" fill=\"#81b463\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M11 -14 H21 M11 3 H21 M11 20 H21\" fill=\"none\" stroke=\"#426d42\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(-12 -12) rotate(-65) scale(0.48)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(4 -20) rotate(65) scale(0.5)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(19 10) rotate(60) scale(0.45)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g>",
    "photo": "assets/plants/djima.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Bamboo_culms_with_carved_writing_in_the_Sipri_Bamboo_Grove,_Ulsan.jpg",
    "photoArtist": "Lin Xiangru",
    "photoLicense": "CC BY-SA 4.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  "lxi djima": {
    "zh": "竹筍",
    "note": "春夏採的野菜",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-23 29 Q-17 0 0 -31 Q20 0 24 29Z\" fill=\"#d9b879\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-23 29 L2 12 L24 29 M-15 12 L1 -2 L17 12 M-7 -6 L0 -19 L9 -5\" fill=\"none\" stroke=\"#8a6243\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(0 -21) rotate(20) scale(0.4)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g>",
    "photo": "assets/plants/lxi-djima.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Big_Bamboo_Shoot_(Joi_Ito).jpg",
    "photoArtist": "Joi Ito",
    "photoLicense": "CC BY 2.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by/2.0"
  },
  "mqrig": {
    "zh": "山胡椒（馬告）",
    "note": "果實有檸檬香，當香料煮湯",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-8 31 Q-4 2 13 -24 M-2 10 L-23 -10\" fill=\"none\" stroke=\"#806246\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(6 -7) rotate(60) scale(0.75)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(-9 5) rotate(-55) scale(0.68)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><ellipse cx=\"9\" cy=\"-20\" rx=\"4\" ry=\"4\" fill=\"#546f42\" transform=\"rotate(0 9 -20)\"/><ellipse cx=\"17\" cy=\"-23\" rx=\"4\" ry=\"4\" fill=\"#546f42\" transform=\"rotate(0 17 -23)\"/><ellipse cx=\"21\" cy=\"-16\" rx=\"4\" ry=\"4\" fill=\"#546f42\" transform=\"rotate(0 21 -16)\"/><ellipse cx=\"12\" cy=\"-12\" rx=\"4\" ry=\"4\" fill=\"#546f42\" transform=\"rotate(0 12 -12)\"/><ellipse cx=\"-24\" cy=\"-14\" rx=\"4\" ry=\"4\" fill=\"#546f42\" transform=\"rotate(0 -24 -14)\"/><ellipse cx=\"-17\" cy=\"-15\" rx=\"4\" ry=\"4\" fill=\"#546f42\" transform=\"rotate(0 -17 -15)\"/><ellipse cx=\"-21\" cy=\"-6\" rx=\"4\" ry=\"4\" fill=\"#546f42\" transform=\"rotate(0 -21 -6)\"/></g>",
    "photo": "assets/plants/mqrig.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Litseacubebaflowers.jpg",
    "photoArtist": "LiChieh Pan  / Flickr user: plj.johnny ( https://www.flickr.com/photos/plj/ )",
    "photoLicense": "CC BY 2.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by/2.0"
  },
  "brayaw": {
    "zh": "姑婆芋",
    "note": "大葉子用來包東西、當蓋子（不可以吃）",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-10 32 L0 -9 M17 32 L17 -4\" fill=\"none\" stroke=\"#6b9750\" stroke-width=\"4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 -10 C-22 -36 -40 -15 -28 4 Q-19 23 0 25 Q22 7 24 -9 C27 -29 10 -31 0 -10Z\" fill=\"#689f5b\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 25 V-10 M0 2 L-17 -8 M0 10 L15 -3\" fill=\"none\" stroke=\"#426f42\" stroke-width=\"1.7\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(18 15) rotate(40) scale(0.7)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g>",
    "warning": "姑婆芋有毒，不可食用。",
    "photo": "assets/plants/brayaw.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Alocasia_odora_Gujarat.jpg",
    "photoArtist": "Nizil Shah",
    "photoLicense": "CC BY-SA 4.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  "sruhing": {
    "zh": "山蘇",
    "note": "嫩葉是常吃的野菜",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><g transform=\"translate(-12 0) rotate(-30 0 30)\"><path d=\"M0 31 Q-5 7 0 -25\" fill=\"none\" stroke=\"#477d43\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(0 19) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 19) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -10) rotate(0) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g><g transform=\"translate(0 0) rotate(0 0 30)\"><path d=\"M0 31 Q-5 7 0 -25\" fill=\"none\" stroke=\"#477d43\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(0 19) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 19) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -10) rotate(0) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g><g transform=\"translate(13 0) rotate(32 0 30)\"><path d=\"M0 31 Q-5 7 0 -25\" fill=\"none\" stroke=\"#477d43\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(0 19) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 19) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(-60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(60) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -10) rotate(0) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g></g>",
    "photo": "assets/plants/sruhing.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Asplenium_antiquum_3zz.jpg",
    "photoArtist": "Photo by David J. Stang",
    "photoLicense": "CC BY-SA 4.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  "rmala": {
    "zh": "過貓",
    "note": "捲曲的嫩芽可以炒來吃",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><g transform=\"translate(-12 0) rotate(-30 0 30)\"><path d=\"M0 31 Q-5 7 0 -25\" fill=\"none\" stroke=\"#477d43\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(0 19) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 19) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><path d=\"M0 -13 C-14 -31 12 -36 10 -21 Q7 -12 0 -20\" fill=\"none\" stroke=\"#65a34e\" stroke-width=\"5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 0) rotate(0 0 30)\"><path d=\"M0 31 Q-5 7 0 -25\" fill=\"none\" stroke=\"#477d43\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(0 19) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 19) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><path d=\"M0 -13 C-14 -31 12 -36 10 -21 Q7 -12 0 -20\" fill=\"none\" stroke=\"#65a34e\" stroke-width=\"5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(13 0) rotate(32 0 30)\"><path d=\"M0 31 Q-5 7 0 -25\" fill=\"none\" stroke=\"#477d43\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(0 19) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 19) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 10) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 1) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(-60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 -8) rotate(60) scale(0.38)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><path d=\"M0 -13 C-14 -31 12 -36 10 -21 Q7 -12 0 -20\" fill=\"none\" stroke=\"#65a34e\" stroke-width=\"5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g>",
    "photo": "assets/plants/rmala.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Starr_030807-8009_Diplazium_esculentum.jpg",
    "photoArtist": "Forest & Kim Starr",
    "photoLicense": "CC BY 3.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by/3.0"
  },
  "usik": {
    "zh": "辣椒",
    "note": "調味用，常配野菜和肉",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-20 -12 Q-4 -28 16 -13 Q30 6 10 20 Q-1 30 -22 29 Q4 13 -7 2 Q-18 4 -20 -12Z\" fill=\"#db5546\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-20 -12 Q-16 -20 -7 -17 L-1 -11 L-12 -7Z\" fill=\"#62934c\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-10 -16 Q-13 -27 -4 -30\" fill=\"none\" stroke=\"#638c47\" stroke-width=\"4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M13 -5 Q20 3 12 10\" fill=\"none\" stroke=\"#f49b79\" stroke-width=\"3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>",
    "photo": "assets/plants/usik.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:%27Red_chilli.jpg",
    "photoArtist": "Arivumathi",
    "photoLicense": "CC0",
    "photoLicenseUrl": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"
  },
  "baun": {
    "zh": "南瓜",
    "note": "瓜果和嫩葉都可以煮",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-1 -14 Q-5 -27 6 -27\" fill=\"none\" stroke=\"#638348\" stroke-width=\"6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><ellipse cx=\"0\" cy=\"9\" rx=\"30\" ry=\"23\" fill=\"#e69b47\" transform=\"rotate(0 0 9)\"/><ellipse cx=\"-11\" cy=\"9\" rx=\"12\" ry=\"23\" fill=\"#f0ad52\" transform=\"rotate(0 -11 9)\"/><ellipse cx=\"11\" cy=\"9\" rx=\"12\" ry=\"23\" fill=\"#f0ad52\" transform=\"rotate(0 11 9)\"/><ellipse cx=\"0\" cy=\"9\" rx=\"10\" ry=\"23\" fill=\"#f6bc66\" transform=\"rotate(0 0 9)\"/><g transform=\"translate(4 -13) rotate(70) scale(0.55)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g>",
    "photo": "assets/plants/baun.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Cucurbita_moschata_Butternut_2012_G2.jpg",
    "photoArtist": "George Chernilevsky",
    "photoLicense": "Public domain",
    "photoLicenseUrl": ""
  },
  "lmbay": {
    "zh": "山藥",
    "note": "地下的塊根可以吃",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><g transform=\"translate(10 -2) rotate(35) scale(0.8)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><path d=\"M-19 -22 Q-7 -30 -5 -17 L5 6 Q10 14 24 20 Q30 29 14 31 Q-4 26 -10 10Z\" fill=\"#b49975\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-14 6 l5 2 M-2 17 l5 2 M12 22 l4 -1\" fill=\"none\" stroke=\"#8c6249\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>",
    "photo": "assets/plants/lmbay.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Roots_of_chinese_yam_(Dioscorea_polystachya).jpg",
    "photoArtist": "Maor X",
    "photoLicense": "CC BY-SA 4.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  "blbul": {
    "zh": "香蕉",
    "note": "部落常見的水果",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-15 -21 Q-9 -31 -1 -21 L0 -14 Q5 12 26 9 Q24 30 2 29 Q-21 25 -24 0Z\" fill=\"#f2ca55\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-7 -16 Q-9 12 16 22 M-15 -16 Q-20 12 3 25\" fill=\"none\" stroke=\"#b28a37\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-16 -22 L-15 -29 L-8 -30 L-3 -22Z\" fill=\"#81934b\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>",
    "photo": "assets/plants/blbul.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Banana_bunch_in_a_banana_farm_at_Chinawal.jpg",
    "photoArtist": "abhiriksh",
    "photoLicense": "CC BY-SA 3.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/3.0"
  },
  "sibus": {
    "zh": "甘蔗",
    "note": "甜甜的莖可以咬著吃",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><g transform=\"rotate(-12 -12 0)\"><path d=\"M-16 -27 H-8 V31 H-16Z\" fill=\"#bf9eab\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-17 -13 H-7 M-17 4 H-7 M-17 20 H-7\" fill=\"none\" stroke=\"#68734d\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"rotate(8 4 0)\"><path d=\"M0 -27 H8 V31 H0Z\" fill=\"#b8b96f\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-1 -13 H9 M-1 4 H9 M-1 20 H9\" fill=\"none\" stroke=\"#68734d\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"rotate(16 18 0)\"><path d=\"M14 -27 H22 V31 H14Z\" fill=\"#b7a2aa\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M13 -13 H23 M13 4 H23 M13 20 H23\" fill=\"none\" stroke=\"#68734d\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(4 -20) rotate(60) scale(0.6)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g></g>",
    "photo": "assets/plants/sibus.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Sugar_Cane_closeup.jpg",
    "photoArtist": "Claremaier",
    "photoLicense": "CC BY-SA 4.0",
    "photoLicenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  "qulit": {
    "zh": "檜木",
    "note": "高山上的大樹，可以做木琴",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-5 33 V-8 H5 V33Z\" fill=\"#9a734d\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 -34 L-16 -12 H-9 L-26 5 H-16 L-32 22 Q0 30 32 22 L16 5 H26 L9 -12 H16Z\" fill=\"#609267\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 -20 V21 M-10 8 L0 13 L11 6\" fill=\"none\" stroke=\"#416f50\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>",
    "photo": "assets/plants/qulit.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Chamaecyparis_formosensis.jpg",
    "photoArtist": "peellden (Peellden)",
    "photoLicense": "CC BY-SA 3.0",
    "photoLicenseUrl": "http://creativecommons.org/licenses/by-sa/3.0/"
  },
  "phpah snegil": {
    "zh": "山櫻花",
    "note": "春天開粉紅色的花",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M-5 32 L-2 -12 M-3 7 L-25 -10 M-2 -1 L22 -20\" fill=\"none\" stroke=\"#876043\" stroke-width=\"5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(-22 -13) rotate(0)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ef9ab3\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-22 -13) rotate(72)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ef9ab3\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-22 -13) rotate(144)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ef9ab3\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-22 -13) rotate(216)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ef9ab3\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-22 -13) rotate(288)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ef9ab3\" transform=\"rotate(0 0 -4.95)\"/></g><ellipse cx=\"-22\" cy=\"-13\" rx=\"2.16\" ry=\"2.16\" fill=\"#f2c255\" transform=\"rotate(0 -22 -13)\"/><g transform=\"translate(-5 -22) rotate(0)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-5 -22) rotate(72)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-5 -22) rotate(144)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-5 -22) rotate(216)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-5 -22) rotate(288)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><ellipse cx=\"-5\" cy=\"-22\" rx=\"2.16\" ry=\"2.16\" fill=\"#f2c255\" transform=\"rotate(0 -5 -22)\"/><g transform=\"translate(17 -21) rotate(0)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(17 -21) rotate(72)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(17 -21) rotate(144)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(17 -21) rotate(216)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(17 -21) rotate(288)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><ellipse cx=\"17\" cy=\"-21\" rx=\"2.16\" ry=\"2.16\" fill=\"#f2c255\" transform=\"rotate(0 17 -21)\"/><g transform=\"translate(24 -2) rotate(0)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(24 -2) rotate(72)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(24 -2) rotate(144)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(24 -2) rotate(216)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(24 -2) rotate(288)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#f4b4c7\" transform=\"rotate(0 0 -4.95)\"/></g><ellipse cx=\"24\" cy=\"-2\" rx=\"2.16\" ry=\"2.16\" fill=\"#f2c255\" transform=\"rotate(0 24 -2)\"/><g transform=\"translate(-3 3) rotate(0)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-3 3) rotate(72)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-3 3) rotate(144)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-3 3) rotate(216)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><g transform=\"translate(-3 3) rotate(288)\"><ellipse cx=\"0\" cy=\"-4.95\" rx=\"3.96\" ry=\"5.76\" fill=\"#ee93ac\" transform=\"rotate(0 0 -4.95)\"/></g><ellipse cx=\"-3\" cy=\"3\" rx=\"2.16\" ry=\"2.16\" fill=\"#f2c255\" transform=\"rotate(0 -3 3)\"/></g>",
    "photo": "assets/plants/phpah-snegil.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Prunus_campanulata_01.jpg",
    "photoArtist": "Gió Đông (thảo luận)",
    "photoLicense": "Public domain",
    "photoLicenseUrl": ""
  },
  "bowxi": {
    "zh": "野百合",
    "note": "山坡上的白色大花",
    "svg": "<g stroke=\"#6b4423\" stroke-width=\"2.1\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M0 33 V-5\" fill=\"none\" stroke=\"#63944d\" stroke-width=\"4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><g transform=\"translate(0 29) rotate(-60) scale(0.65)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"translate(0 19) rotate(60) scale(0.58)\"><path d=\"M0 0 Q-20 -12 0 -30 Q20 -12 0 0Z\" fill=\"#6baf60\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0 0 V-23\" fill=\"none\" stroke=\"#3f7845\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"rotate(0 0 -9)\"><path d=\"M0 -9 Q-14 -19 -9 -33 Q5 -30 0 -9Z\" fill=\"#fffaf0\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"rotate(60 0 -9)\"><path d=\"M0 -9 Q-14 -19 -9 -33 Q5 -30 0 -9Z\" fill=\"#fffaf0\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"rotate(120 0 -9)\"><path d=\"M0 -9 Q-14 -19 -9 -33 Q5 -30 0 -9Z\" fill=\"#fffaf0\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"rotate(180 0 -9)\"><path d=\"M0 -9 Q-14 -19 -9 -33 Q5 -30 0 -9Z\" fill=\"#fffaf0\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"rotate(240 0 -9)\"><path d=\"M0 -9 Q-14 -19 -9 -33 Q5 -30 0 -9Z\" fill=\"#fffaf0\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><g transform=\"rotate(300 0 -9)\"><path d=\"M0 -9 Q-14 -19 -9 -33 Q5 -30 0 -9Z\" fill=\"#fffaf0\" stroke=\"#6b4423\" stroke-width=\"2.3\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><path d=\"M0 -9 L-5 -14\" fill=\"none\" stroke=\"#b99b45\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><ellipse cx=\"-5\" cy=\"-14\" rx=\"2\" ry=\"2.5\" fill=\"#bc7a38\" transform=\"rotate(0 -5 -14)\"/><path d=\"M0 -9 L3 -17\" fill=\"none\" stroke=\"#b99b45\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><ellipse cx=\"3\" cy=\"-17\" rx=\"2\" ry=\"2.5\" fill=\"#bc7a38\" transform=\"rotate(0 3 -17)\"/><path d=\"M0 -9 L7 -9\" fill=\"none\" stroke=\"#b99b45\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><ellipse cx=\"7\" cy=\"-9\" rx=\"2\" ry=\"2.5\" fill=\"#bc7a38\" transform=\"rotate(0 7 -9)\"/></g>",
    "photo": "assets/plants/bowxi.jpg",
    "photoSource": "https://commons.wikimedia.org/wiki/File:Lilium_formosanum_sphl.jpg",
    "photoArtist": "Sphl",
    "photoLicense": "CC BY-SA 3.0",
    "photoLicenseUrl": "http://creativecommons.org/licenses/by-sa/3.0/"
  }
};
Object.assign(A, PLANTS);
/* 日常用語：16 個招呼語、稱謂、地點與動作（拼法見 source） */
const DAILY = {"embiyax su": {"zh": "你好", "svg": "<path d=\"M-30,0 C-32,-26 16,-30 14,-2 C6,-14 -16,-16 -30,0Z\" fill=\"#3b2a1e\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-8\" cy=\"4\" r=\"22\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-15.7\" cy=\"2.24\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"-0.3000000000000007\" cy=\"2.24\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"-14.899999999999999\" cy=\"1.4400000000000002\" r=\".8\" fill=\"#fff\"/><circle cx=\"0.49999999999999933\" cy=\"1.4400000000000002\" r=\".8\" fill=\"#fff\"/><path d=\"M-14.6,11.04 Q-8,16.32 -1.4000000000000004,11.04\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-21.2\" cy=\"9.5\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"5.199999999999999\" cy=\"9.5\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><g transform=\"translate(24,-6) rotate(15) scale(1.1)\"><path d=\"M-7,10 C-9,2 -9,-4 -8,-10 C-7.5,-13 -4.5,-13 -4,-10 L-3.5,-4 L-3,-15 C-2.6,-18 0.6,-18 1,-15 L1.4,-5 L2.4,-14 C2.8,-17 6,-17 6,-13.5 L5.6,-4 L7.6,-10 C8.4,-12.6 11.4,-11.8 10.8,-9 L8,4 C7,9 3,12 -1,12 Z\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>", "note": "打招呼；也可以在稱呼後面加上 embiyax su", "source": "門諾醫院《Kari健康談》太魯閣族語節目"}, "mhuway su balay": {"zh": "謝謝", "svg": "<path d=\"M0,-26 C-6,-36 -22,-32 -18,-18 C-15,-10 -6,-6 0,0 C6,-6 15,-10 18,-18 C22,-32 6,-36 0,-26Z\" fill=\"#f06b7a\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M-2,34 C-14,26 -16,14 -10,4 C-7,-1 -3,0 -2,6 Z\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M2,34 C14,26 16,14 10,4 C7,-1 3,0 2,6 Z\" fill=\"#e9b98a\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M-26,-6 l-6,-3 M-28,4 h-7 M26,-6 l6,-3 M28,4 h7\" stroke=\"#f2b84b\" stroke-width=\"2.6\" stroke-linecap=\"round\"/>", "note": "向別人道謝", "source": "ILRDF 2022 學習詞表 34-35"}, "swayay ta han": {"zh": "再見", "svg": "<rect x=\"12\" y=\"-30\" width=\"26\" height=\"46\" rx=\"3\" fill=\"#c98b4f\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"32\" cy=\"-6\" r=\"2.4\" fill=\"#f6d36b\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M-36,34 Q0,24 26,16 L38,16\" fill=\"none\" stroke=\"#d8c39a\" stroke-width=\"6\" stroke-linecap=\"round\"/><g transform=\"translate(-12,-2) rotate(-20) scale(1.5)\"><path d=\"M-7,10 C-9,2 -9,-4 -8,-10 C-7.5,-13 -4.5,-13 -4,-10 L-3.5,-4 L-3,-15 C-2.6,-18 0.6,-18 1,-15 L1.4,-5 L2.4,-14 C2.8,-17 6,-17 6,-13.5 L5.6,-4 L7.6,-10 C8.4,-12.6 11.4,-11.8 10.8,-9 L8,4 C7,9 3,12 -1,12 Z\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g><path d=\"M4,-22 q5,5 0,10 M10,-26 q8,9 0,18\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2.2\" stroke-linecap=\"round\"/>", "note": "道別時說", "source": "ILRDF 2022 學習詞表 30-07"}, "iya qsiqa": {"zh": "不客氣", "svg": "<circle cx=\"-14\" cy=\"-14\" r=\"14\" fill=\"#f8d55a\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-19\" cy=\"-17\" r=\"2\" fill=\"#2b1d12\"/><circle cx=\"-9\" cy=\"-17\" r=\"2\" fill=\"#2b1d12\"/><circle cx=\"-18.2\" cy=\"-17.8\" r=\".8\" fill=\"#fff\"/><circle cx=\"-8.2\" cy=\"-17.8\" r=\".8\" fill=\"#fff\"/><path d=\"M-19,-10 Q-14,-6.0 -9,-10\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<g transform=\"translate(14,10)\"><path d=\"M-14,24 L-14,-2 L-6,-2 C-2,-8 0,-16 2,-24 C3,-29 10,-28 9,-21 L7,-8 L18,-8 C23,-8 25,-3 23,1 C25,4 24,8 21,9 C23,12 21,16 18,16 C19,20 16,24 12,24 Z\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<rect x=\"-24\" y=\"-4\" width=\"10\" height=\"30\" rx=\"2\" fill=\"#5b8fd1\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></g>", "note": "別人道謝時回答", "source": "ILRDF 2022 學習詞表 34-36"}, "ini huya": {"zh": "沒關係", "svg": "<path d=\"M0,-12 C-10,-32 -40,-28 -36,-4 C-33,12 -14,22 0,34 C14,22 33,12 36,-4 C40,-28 10,-32 0,-12Z\" fill=\"#f48a98\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<g transform=\"rotate(-30)\"><rect x=\"-22\" y=\"-4\" width=\"44\" height=\"16\" rx=\"8\" fill=\"#f3d9b5\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"-7\" y=\"-2\" width=\"14\" height=\"12\" rx=\"2\" fill=\"#e6c49a\" stroke=\"none\"/>\n<circle cx=\"-3\" cy=\"2\" r=\".9\" fill=\"#6b4423\"/><circle cx=\"3\" cy=\"2\" r=\".9\" fill=\"#6b4423\"/><circle cx=\"-3\" cy=\"7\" r=\".9\" fill=\"#6b4423\"/><circle cx=\"3\" cy=\"7\" r=\".9\" fill=\"#6b4423\"/></g>\n<circle cx=\"-14\" cy=\"-8\" r=\"2.4\" fill=\"#2b1d12\"/><circle cx=\"14\" cy=\"-8\" r=\"2.4\" fill=\"#2b1d12\"/><circle cx=\"-13.2\" cy=\"-8.8\" r=\".8\" fill=\"#fff\"/><circle cx=\"14.8\" cy=\"-8.8\" r=\".8\" fill=\"#fff\"/><path d=\"M-5,0 Q0,4.0 5,0\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>", "note": "別人道歉時回答", "source": "ILRDF 2022 學習詞表 34-38"}, "tama": {"zh": "爸爸", "svg": "<path d=\"M-30,40 C-28,24 -16,20 0,20 C16,20 28,24 30,40Z\" fill=\"#4f86c6\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-24,-2 C-26,-28 26,-28 24,-2 C18,-16 -18,-16 -24,-2Z\" fill=\"#2f2219\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"0\" cy=\"-4\" r=\"22\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-7.699999999999999\" cy=\"-5.76\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"7.699999999999999\" cy=\"-5.76\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"-6.8999999999999995\" cy=\"-6.56\" r=\".8\" fill=\"#fff\"/><circle cx=\"8.5\" cy=\"-6.56\" r=\".8\" fill=\"#fff\"/><path d=\"M-6.6,3.04 Q0,8.32 6.6,3.04\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-13.2\" cy=\"1.5\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"13.2\" cy=\"1.5\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><path d=\"M-22,-8 C-24,-30 24,-30 22,-8 C16,-18 -14,-20 -22,-8Z\" fill=\"#2f2219\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-7,6 Q0,3 7,6\" fill=\"none\" stroke=\"#2f2219\" stroke-width=\"3\" stroke-linecap=\"round\"/>", "note": "親屬稱謂", "source": "ILRDF 2022 學習詞表 04-01"}, "bubu": {"zh": "媽媽", "svg": "<path d=\"M-30,40 C-28,24 -16,20 0,20 C16,20 28,24 30,40Z\" fill=\"#e0607a\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-26,24 C-34,-6 -26,-30 0,-30 C26,-30 34,-6 26,24 L16,22 C20,4 18,-12 0,-14 C-18,-12 -20,4 -16,22Z\" fill=\"#4a2e1e\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"0\" cy=\"-4\" r=\"21\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-7.35\" cy=\"-5.68\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"7.35\" cy=\"-5.68\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"-6.55\" cy=\"-6.4799999999999995\" r=\".8\" fill=\"#fff\"/><circle cx=\"8.15\" cy=\"-6.4799999999999995\" r=\".8\" fill=\"#fff\"/><path d=\"M-6.3,2.7199999999999998 Q0,7.76 6.3,2.7199999999999998\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-12.6\" cy=\"1.25\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"12.6\" cy=\"1.25\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><path d=\"M-20,-14 C-12,-24 10,-24 20,-12 C8,-16 -6,-18 -20,-14Z\" fill=\"#4a2e1e\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>", "note": "親屬稱謂", "source": "ILRDF 2022 學習詞表 04-02"}, "baki": {"zh": "爺爺", "svg": "<path d=\"M-30,40 C-28,24 -16,20 0,20 C16,20 28,24 30,40Z\" fill=\"#7aa35a\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-24,0 C-30,-12 -24,-20 -18,-16 M24,0 C30,-12 24,-20 18,-16\" fill=\"#e8e8e2\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"0\" cy=\"-4\" r=\"22\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-7.699999999999999\" cy=\"-5.76\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"7.699999999999999\" cy=\"-5.76\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"-6.8999999999999995\" cy=\"-6.56\" r=\".8\" fill=\"#fff\"/><circle cx=\"8.5\" cy=\"-6.56\" r=\".8\" fill=\"#fff\"/><path d=\"M-6.6,3.04 Q0,8.32 6.6,3.04\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-13.2\" cy=\"1.5\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"13.2\" cy=\"1.5\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><path d=\"M-16,4 C-14,22 14,22 16,4 C10,12 -10,12 -16,4Z\" fill=\"#f2f2ee\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-7.699999999999999\" cy=\"-6\" r=\"5\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"7.699999999999999\" cy=\"-6\" r=\"5\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-2.6999999999999993,-6 H2.6999999999999993\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>", "note": "親屬稱謂", "source": "門諾醫院《Kari健康談》太魯閣族語節目"}, "payi": {"zh": "奶奶", "svg": "<path d=\"M-30,40 C-28,24 -16,20 0,20 C16,20 28,24 30,40Z\" fill=\"#b36aa8\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"0\" cy=\"-30\" r=\"9\" fill=\"#d9d9d2\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-24,2 C-28,-26 28,-26 24,2 C18,-14 -18,-14 -24,2Z\" fill=\"#d9d9d2\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"0\" cy=\"-4\" r=\"22\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-7.699999999999999\" cy=\"-5.76\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"7.699999999999999\" cy=\"-5.76\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"-6.8999999999999995\" cy=\"-6.56\" r=\".8\" fill=\"#fff\"/><circle cx=\"8.5\" cy=\"-6.56\" r=\".8\" fill=\"#fff\"/><path d=\"M-6.6,3.04 Q0,8.32 6.6,3.04\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-13.2\" cy=\"1.5\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"13.2\" cy=\"1.5\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"-7.699999999999999\" cy=\"-6\" r=\"5\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"7.699999999999999\" cy=\"-6\" r=\"5\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-2.6999999999999993,-6 H2.6999999999999993\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>", "note": "親屬稱謂", "source": "門諾醫院《Kari健康談》太魯閣族語節目"}, "mtgsa": {"zh": "老師", "svg": "<rect x=\"-40\" y=\"-34\" width=\"50\" height=\"36\" rx=\"3\" fill=\"#3f6f52\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-34,-24 h20 M-34,-16 h30 M-34,-8 h14\" stroke=\"#eef5e6\" stroke-width=\"2.2\" stroke-linecap=\"round\"/>\n<path d=\"M2,40 C3,26 10,20 22,20 C34,20 40,26 40,40Z\" fill=\"#e8a33a\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M8,26 L-12,-10\" stroke=\"#6b4423\" stroke-width=\"3\" stroke-linecap=\"round\"/><path d=\"M5,4 C2,-18 42,-18 39,4 C34,-6 10,-6 5,4Z\" fill=\"#3b2a1e\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"22\" cy=\"2\" r=\"15\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"16.75\" cy=\"0.8\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"27.25\" cy=\"0.8\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"17.55\" cy=\"0.0\" r=\".8\" fill=\"#fff\"/><circle cx=\"28.05\" cy=\"0.0\" r=\".8\" fill=\"#fff\"/><path d=\"M17.5,6.8 Q22,10.4 26.5,6.8\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"13.0\" cy=\"5.75\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"31.0\" cy=\"5.75\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/>", "note": "學校裡的人", "source": "ILRDF 2022 學習詞表 05-11"}, "lupung": {"zh": "朋友", "svg": "<path d=\"M-40,40 C-38,26 -30,22 -20,22 C-10,22 -4,26 -2,40Z\" fill=\"#f2b84b\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-36,4 C-38,-16 -2,-16 -4,4 C-8,-6 -30,-6 -36,4Z\" fill=\"#3b2a1e\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-20\" cy=\"4\" r=\"15\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-25.25\" cy=\"2.8\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"-14.75\" cy=\"2.8\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"-24.45\" cy=\"1.9999999999999998\" r=\".8\" fill=\"#fff\"/><circle cx=\"-13.95\" cy=\"1.9999999999999998\" r=\".8\" fill=\"#fff\"/><path d=\"M-24.5,8.8 Q-20,12.4 -15.5,8.8\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-29.0\" cy=\"7.75\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"-11.0\" cy=\"7.75\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><path d=\"M2,40 C4,26 10,22 20,22 C30,22 38,26 40,40Z\" fill=\"#6aa7d8\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M4,10 C0,-18 40,-18 36,10 L32,8 C32,-4 8,-4 8,8Z\" fill=\"#5a3a26\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"20\" cy=\"4\" r=\"15\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"14.75\" cy=\"2.8\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"25.25\" cy=\"2.8\" r=\"2.6\" fill=\"#2b1d12\"/><circle cx=\"15.55\" cy=\"1.9999999999999998\" r=\".8\" fill=\"#fff\"/><circle cx=\"26.05\" cy=\"1.9999999999999998\" r=\".8\" fill=\"#fff\"/><path d=\"M15.5,8.8 Q20,12.4 24.5,8.8\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"11.0\" cy=\"7.75\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><circle cx=\"29.0\" cy=\"7.75\" r=\"3\" fill=\"#f2919a\" opacity=\".55\"/><path d=\"M-6,32 C-2,28 2,28 6,32\" fill=\"none\" stroke=\"#e9b98a\" stroke-width=\"6\" stroke-linecap=\"round\"/><path d=\"M0,-30 C-4,-36 -12,-33 -9,-27 L0,-20 L9,-27 C12,-33 4,-36 0,-30Z\" fill=\"#f06b7a\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>", "note": "一起玩的同伴", "source": "ILRDF 2022 學習詞表 05-04"}, "sapah": {"zh": "家", "svg": "<rect x=\"-28\" y=\"-4\" width=\"56\" height=\"40\" fill=\"#f3d9a8\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-36,-2 L0,-34 L36,-2Z\" fill=\"#c45a3a\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<rect x=\"-8\" y=\"12\" width=\"16\" height=\"24\" fill=\"#9a6a3c\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"-24\" y=\"4\" width=\"12\" height=\"12\" fill=\"#bfe3f2\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"12\" y=\"4\" width=\"12\" height=\"12\" fill=\"#bfe3f2\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<rect x=\"16\" y=\"-30\" width=\"8\" height=\"14\" fill=\"#9a6a3c\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>", "note": "住的地方", "source": "ILRDF 2022 學習詞表 12-01"}, "ptasan": {"zh": "學校", "svg": "<rect x=\"-38\" y=\"-6\" width=\"76\" height=\"42\" fill=\"#f7e6c4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-42,-4 L0,-22 L42,-4Z\" fill=\"#d9534f\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M0,-22 V-40\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0,-40 L14,-36 L0,-32Z\" fill=\"#4f9a4a\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<circle cx=\"0\" cy=\"-8\" r=\"5\" fill=\"#fff\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M0,-11 V-8 H2\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"1.4\"/>\n<rect x=\"-32\" y=\"4\" width=\"11\" height=\"10\" fill=\"#bfe3f2\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"-17\" y=\"4\" width=\"11\" height=\"10\" fill=\"#bfe3f2\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"6\" y=\"4\" width=\"11\" height=\"10\" fill=\"#bfe3f2\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"21\" y=\"4\" width=\"11\" height=\"10\" fill=\"#bfe3f2\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<rect x=\"-6\" y=\"16\" width=\"12\" height=\"20\" fill=\"#9a6a3c\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>", "note": "上學的地方", "source": "ILRDF 2022 學習詞表 12-04"}, "ekan": {"zh": "吃", "svg": "<path d=\"M-30,2 H30 C30,22 16,32 0,32 C-16,32 -30,22 -30,2Z\" fill=\"#5b8fd1\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M-26,2 C-24,-14 24,-14 26,2Z\" fill=\"#fffaf0\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><ellipse cx=\"-14\" cy=\"-4\" rx=\"2.6\" ry=\"1.6\" fill=\"#eadfca\"/><ellipse cx=\"-4\" cy=\"-8\" rx=\"2.6\" ry=\"1.6\" fill=\"#eadfca\"/><ellipse cx=\"6\" cy=\"-5\" rx=\"2.6\" ry=\"1.6\" fill=\"#eadfca\"/><ellipse cx=\"14\" cy=\"-2\" rx=\"2.6\" ry=\"1.6\" fill=\"#eadfca\"/><ellipse cx=\"-8\" cy=\"-1\" rx=\"2.6\" ry=\"1.6\" fill=\"#eadfca\"/><ellipse cx=\"2\" cy=\"-2\" rx=\"2.6\" ry=\"1.6\" fill=\"#eadfca\"/>\n<path d=\"M10,-34 L30,-6 M18,-36 L34,-10\" stroke=\"#b5793f\" stroke-width=\"3.4\" stroke-linecap=\"round\"/>\n<path d=\"M-12,-22 q-3,-5 0,-10 M-2,-24 q-3,-5 0,-10\" fill=\"none\" stroke=\"#bbb\" stroke-width=\"2\" stroke-linecap=\"round\"/>", "note": "動作：吃東西", "source": "ILRDF 2022 學習詞表 27-01"}, "mtaqi": {"zh": "睡覺", "svg": "<rect x=\"-38\" y=\"10\" width=\"76\" height=\"20\" rx=\"4\" fill=\"#9fb8e0\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"-38\" y=\"28\" width=\"6\" height=\"10\" fill=\"#9a6a3c\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"32\" y=\"28\" width=\"6\" height=\"10\" fill=\"#9a6a3c\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<ellipse cx=\"-24\" cy=\"6\" rx=\"12\" ry=\"7\" fill=\"#fff\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><circle cx=\"-20\" cy=\"-2\" r=\"11\" fill=\"#f6cfa4\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M-26,-3 q2,2 4,0 M-17,-3 q2,2 4,0\" fill=\"none\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M-14,10 C0,-2 30,0 38,10Z\" fill=\"#6c8fd0\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M4,-30 C-6,-24 -4,-8 8,-6 C0,-12 0,-24 4,-30Z\" fill=\"#f7d65e\" stroke=\"#6b4423\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<text x=\"16\" y=\"-18\" font-family=\"Comic Sans MS,sans-serif\" font-weight=\"700\" font-size=\"12\" fill=\"#6b4423\">z</text><text x=\"24\" y=\"-26\" font-family=\"Comic Sans MS,sans-serif\" font-weight=\"700\" font-size=\"9\" fill=\"#6b4423\">z</text>", "note": "動作：睡覺", "source": "ILRDF 2022 學習詞表 30-09"}, "tluung": {"zh": "坐下", "svg": "<path d=\"M-4,-28 V8 H26 V38 M-4,8 V38 M26,8 V-2\" fill=\"none\" stroke=\"#9a6a3c\" stroke-width=\"5\" stroke-linecap=\"round\"/>\n<rect x=\"-8\" y=\"2\" width=\"38\" height=\"8\" rx=\"2\" fill=\"#c98b4f\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><rect x=\"-8\" y=\"-34\" width=\"8\" height=\"40\" rx=\"2\" fill=\"#c98b4f\" stroke=\"#6b4423\" stroke-width=\"2.6\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n<path d=\"M-28,-30 V-4\" stroke=\"#4f9a4a\" stroke-width=\"5\" stroke-linecap=\"round\"/><path d=\"M-36,-12 L-28,-2 L-20,-12\" fill=\"none\" stroke=\"#4f9a4a\" stroke-width=\"5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>", "note": "動作：坐下", "source": "ILRDF 2022 學習詞表 26-03"}};
Object.assign(A, DAILY);
const ALLKEYS = ANIMALKEYS.concat(Object.keys(PLANTS), Object.keys(DAILY));
var KEYS = ANIMALKEYS.slice();          // 目前主題的單字（遊戲選主題後會換掉）
const THEMES = [{"id": "animals", "name": "動物路線", "icon": "🐾", "area": "山林區", "zone": "NW", "desc": "山林裡的 10 種動物", "models": true, "words": ["rungay", "puurung", "huling", "ngiyaw", "babuy", "qowlit", "qsurux", "mirit", "rudux", "qbhni"]}, {"id": "plants", "name": "植物路線", "icon": "🌿", "area": "溪谷花田", "zone": "NE", "desc": "20 種真實植物照片・族語尋寶・聽音探索・用途偵探", "models": false, "words": ["masu", "bunga", "sari", "sqmu", "payay", "sungut", "djima", "lxi djima", "mqrig", "brayaw", "sruhing", "rmala", "usik", "baun", "lmbay", "blbul", "sibus", "qulit", "phpah snegil", "bowxi"]}, {"id": "daily", "name": "日常用語", "icon": "💬", "area": "部落家屋", "zone": "SW", "desc": "招呼語、家人、學校和動作 16 個", "models": false, "noun": "詞語", "words": ["embiyax su", "mhuway su balay", "swayay ta han", "iya qsiqa", "ini huya", "tama", "bubu", "baki", "payi", "mtgsa", "lupung", "sapah", "ptasan", "ekan", "mtaqi", "tluung"]}, {"id": "numbers", "name": "數字路線", "icon": "🔢", "area": "部落市集", "zone": "SE", "desc": "", "models": false, "words": []}];
const svgOf = (k, cls = "") => A[k].photo ? `<img class="plant-photo ${cls}" src="${A[k].photo}" alt="${esc(A[k].zh)}" loading="lazy" decoding="async">` : `<svg class="${cls}" viewBox="-45 -40 90 80"><g>${A[k].svg}</g></svg>`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ONLINE = !!(window.API_URL && /^https:\/\/script\.google\.com\//.test(window.API_URL));

/* ---------- 本機模式（沒有填 API 網址時：資料只存在這台裝置） ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem("truku_" + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("truku_" + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
};
/* 示範模式可以用網址 ?today=2026-12-20 模擬日期（測試跨日複習用），正式資料庫一律用伺服器時間 */
function demoDateOf(d) { const x = new Date(new Date(d).getTime() + 8 * 3600e3); return x.toISOString().slice(0, 10); }
function demoToday() { let t = null; try { t = new URLSearchParams(location.search).get("today") || sessionStorage.getItem("truku_today"); if (t) sessionStorage.setItem("truku_today", t); } catch (e) {} return /^\d{4}-\d{2}-\d{2}$/.test(t || "") ? t : demoDateOf(new Date()); }
const DEMO_ROSTER = [["00", "朱老師", "0000"], ...[1, 2, 3, 4, 5, 6, 7, 8].map(i => [String(i).padStart(2, "0"), "學生" + i, String(i).repeat(4)])];
function maskName(n) { n = String(n); if (n.length <= 1) return n; if (n.length === 2) return n[0] + "O"; return n[0] + "O".repeat(n.length - 2) + n[n.length - 1]; }
const LocalAPI = {
  ping: () => ({ msg: "local" }),
  roster: () => ({ roster: DEMO_ROSTER.map(r => ({ seat: r[0], name: maskName(r[1]) })) }),
  _stu(q) { const r = DEMO_ROSTER.find(x => x[0] === q.seat); if (!r || r[2] !== String(q.pin)) throw new Error("座號或 PIN 不正確"); return r; },
  login(q) { const r = this._stu(q); return { seat: r[0], name: maskName(r[1]), token: "demo." + r[0] + "." + btoa(r[2]) }; },
  _who(token) { const p = String(token || "").split("."); const r = DEMO_ROSTER.find(x => x[0] === p[1]); if (p[0] !== "demo" || !r || btoa(r[2]) !== p[2]) throw new Error("auth:登入已失效，請重新登入"); return { seat: r[0], name: r[1], test: r[0] === "00" }; },
  _today() { return demoToday(); },
  _now() { const t = demoToday(); const d = new Date(); return new Date(t + "T" + d.toISOString().slice(11)); },
  logEvents(q) {
    const who = q.token ? this._who(q.token) : null, ok = {}; ALLKEYS.forEach(w => ok[w] = 1);
    const all = LS.get("ev", []), seen = {}; all.forEach(e => seen[e.id] = 1);
    const res = { accepted: [], duplicate: [], rejected: [] }, now = this._now();
    (q.events || []).slice(0, 200).forEach(e => {
      if (!who && !String(e && e.group || "").trim()) { res.rejected.push({ id: e && e.id, reason: "沒有登入的紀錄只能是小組紀錄" }); return; }
      const n = LEARN.normalize(e, who, now, d => demoDateOf(d), ok);
      if (n.error) { res.rejected.push({ id: e && e.id, reason: n.error }); return; }
      if (seen[n.ok.id]) { res.duplicate.push(n.ok.id); return; }
      seen[n.ok.id] = 1; all.push(n.ok); res.accepted.push(n.ok.id);
    });
    LS.set("ev", all.slice(-20000)); return res;
  },
  myProgress(q) { const who = this._who(q.token); return { progress: LEARN.progress(LS.get("ev", []).filter(e => e.seat === who.seat && e.mode === "個人"), ALLKEYS, this._today()) }; },
  teacherStats(q) { this.teacherLogin(q);
    const roster = DEMO_ROSTER.map(r => ({ seat: r[0], name: r[1], test: r[0] === "00" }));
    const st = LEARN.classStats(LS.get("ev", []), roster, ALLKEYS, this._today(), { from: q.from || "", to: q.to || "", activity: q.activity || "" });
    st.today = this._today(); return { stats: st }; },
  audio: () => ({ audio: LS.get("audio", {}) }),
  logAnswer(q) { const r = this._stu(q); const a = LS.get("ans", []); a.push([Date.now(), r[0], r[1], q.mode, q.word, q.qtype, q.correct ? "答對" : "答錯"]); LS.set("ans", a.slice(-3000)); return {}; },
  logGame(q) { const r = this._stu(q); const g = LS.get("game", []); g.push([Date.now(), r[0], r[1], q.stars, q.total, q.right, q.secs]); LS.set("game", g); return {}; },
  teacherLogin(q) { if (q.pw !== "truku1234") throw new Error("老師密碼不正確"); return {}; },
  saveAudio(q) { this.teacherLogin(q); const m = LS.get("audio", {}); m[q.key] = q.b64; if (!LS.set("audio", m)) throw new Error("這台裝置的儲存空間不足"); return {}; },
  deleteAudio(q) { this.teacherLogin(q); const m = LS.get("audio", {}); delete m[q.key]; LS.set("audio", m); return {}; },
  stats(q) {
    this.teacherLogin(q);
    const ans = LS.get("ans", []), games = LS.get("game", []), au = LS.get("audio", {});
    const fmt = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
    const students = DEMO_ROSTER.filter(r => r[0] !== "00").map(r => {
      const a = ans.filter(x => x[1] === r[0]), g = games.filter(x => x[1] === r[0]);
      const wrong = {}; a.filter(x => x[6] === "答錯").forEach(x => wrong[x[4]] = (wrong[x[4]] || 0) + 1);
      const last = g.length ? g[g.length - 1][0] : (a.length ? a[a.length - 1][0] : 0);
      return { seat: r[0], name: r[1], games: g.length, best: g.reduce((m, x) => Math.max(m, +x[3] || 0), 0), total: a.length,
        right: a.filter(x => x[6] === "答對").length, wrong: Object.entries(wrong).sort((x, y) => y[1] - x[1]).slice(0, 3), last: last ? fmt(last) : "" };
    });
    const words = ALLKEYS.map(k => { const a = ans.filter(x => x[4] === k && x[1] !== "00"); return { key: k, zh: A[k].zh, total: a.length, right: a.filter(x => x[6] === "答對").length }; });
    const hasAudio = {}; ALLKEYS.forEach(k => hasAudio[k] = !!au[k]);
    return { students, words, hasAudio };
  }
};

async function api(action, data = {}) {
  if (!ONLINE) { await sleep(60); return Object.assign({ ok: true }, LocalAPI[action](data)); }
  const r = await fetch(window.API_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(Object.assign({ action }, data)) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "連線錯誤");
  return j;
}

/* ---------- 播放（iPad 需要第一次點擊後才能出聲） ---------- */
const AUDIO = {};          // key -> base64 wav
const player = new Audio();
let unlocked = false;
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAIlYAAESsAAACABAAZGF0YQAAAAA=";
document.addEventListener("pointerup", () => {
  if (unlocked) return; unlocked = true;
  try { player.src = SILENT; const p = player.play(); if (p) p.catch(() => {}); } catch (e) {}
}, { capture: true });
function hasAudio(k) { return !!AUDIO[k]; }
function play(k) {
  if (!AUDIO[k]) return false;
  try { player.pause(); player.src = "data:audio/wav;base64," + AUDIO[k]; const p = player.play(); if (p) p.catch(() => {}); } catch (e) { return false; }
  return true;
}
function playUrl(url) { try { player.pause(); player.src = url; const p = player.play(); if (p) p.catch(() => {}); } catch (e) {} }
async function playSeq(keys, gap = 1300) { for (const k of keys) { play(k); await sleep(gap); } }
var AUDIO_STATE = "loading";   // loading（載入中）／ready（載入完成，可能 0 個）／error（載入失敗）
async function loadAudio() {
  AUDIO_STATE = "loading";
  try { const r = await api("audio"); Object.keys(AUDIO).forEach(k => delete AUDIO[k]); Object.assign(AUDIO, r.audio || {}); AUDIO_STATE = "ready"; return Object.keys(AUDIO).length; }
  catch (e) { AUDIO_STATE = "error"; return -1; }
}

/* ---------- 錄音 → 轉成 WAV（電腦、iPad 都能播放） ---------- */
function makeRecorder() {
  let rec = null, stream = null, chunks = [];
  return {
    get recording() { return !!(rec && rec.state === "recording"); },
    async start() {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      chunks = [];
      const types = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"];
      const mt = window.MediaRecorder && MediaRecorder.isTypeSupported ? types.find(t => MediaRecorder.isTypeSupported(t)) : "";
      rec = new MediaRecorder(stream, mt ? { mimeType: mt } : undefined);
      rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.start();
    },
    stop() {
      return new Promise(res => {
        if (!rec) return res(null);
        rec.onstop = () => { stream.getTracks().forEach(t => t.stop()); res(new Blob(chunks, { type: rec.mimeType || "audio/mp4" })); };
        rec.stop();
      });
    }
  };
}
async function blobToWavB64(blob) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  const buf = await blob.arrayBuffer();
  const audio = await new Promise((res, rej) => ac.decodeAudioData(buf, res, rej));
  try { ac.close(); } catch (e) {}
  const rate = 22050, len = Math.max(1, Math.ceil(audio.duration * rate));
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const off = new OAC(1, len, rate);
  const src = off.createBufferSource(); src.buffer = audio; src.connect(off.destination); src.start(0);
  const r = await off.startRendering();
  let d = r.getChannelData(0);
  // 去掉頭尾安靜的部分，並把音量調到適中
  let peak = 0; for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const th = Math.max(0.02, peak * 0.06);
  let s = 0, e = d.length - 1;
  while (s < e && Math.abs(d[s]) < th) s++;
  while (e > s && Math.abs(d[e]) < th) e--;
  s = Math.max(0, s - rate * 0.15 | 0); e = Math.min(d.length - 1, e + (rate * 0.25 | 0));
  d = d.slice(s, e + 1);
  const gain = peak > 0 ? Math.min(4, 0.9 / peak) : 1;
  const out = new DataView(new ArrayBuffer(44 + d.length * 2));
  const W = (o, str) => { for (let i = 0; i < str.length; i++) out.setUint8(o + i, str.charCodeAt(i)); };
  W(0, "RIFF"); out.setUint32(4, 36 + d.length * 2, true); W(8, "WAVE"); W(12, "fmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  W(36, "data"); out.setUint32(40, d.length * 2, true);
  for (let i = 0; i < d.length; i++) { const v = Math.max(-1, Math.min(1, d[i] * gain)); out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
  const bytes = new Uint8Array(out.buffer); let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { b64: btoa(bin), secs: d.length / rate };
}


/* ---------- 學習紀錄佇列：先存在這台裝置，再送到資料庫；重送也不會重複計算（每筆都有紀錄ID） ---------- */
const Rec = (() => {
  const uid = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  let user = null, session = uid(), busy = false, timer = null;
  const q = () => LS.get("outbox", []), save = list => LS.set("outbox", list.slice(-2000));
  async function flush() {
    if (busy) return; busy = true;
    try {
      let list = q();
      const groups = [["", list.filter(e => !e._seat)]];
      if (user) groups.unshift([user.token, list.filter(e => e._seat === user.seat)]);
      for (const [token, evs] of groups) {
        for (let i = 0; i < evs.length; i += 100) {
          const chunk = evs.slice(i, i + 100);
          try {
            const r = await api("logEvents", Object.assign({ events: chunk.map(e => { const c = Object.assign({}, e); delete c._seat; return c; }) }, token ? { token } : {}));
            const done = {}; (r.accepted || []).concat(r.duplicate || []).forEach(id => done[id] = 1); (r.rejected || []).forEach(x => done[x.id] = 1);
            list = q().filter(e => !done[e.id]); save(list);
          } catch (err) { if (/auth/.test(err.message)) user = null; break; }
        }
      }
    } finally { busy = false; }
  }
  return {
    setUser(u) { user = u; session = uid(); flush(); },
    clearUser() { user = null; },
    get user() { return user; },
    newSession() { session = uid(); },
    add(e) {   // e: activity, word, first, final, attempts, hint, wrong, qid, skill, group, note
      const ev = Object.assign({ id: uid(), session, _seat: e.group ? "" : (user ? user.seat : "") }, e);
      if (!user && !ev.group) return;          // 沒登入也不是小組 → 不記錄
      const list = q(); list.push(ev); save(list);
      clearTimeout(timer); timer = setTimeout(flush, 600);
    },
    flush, pending: () => q().length
  };
})();
