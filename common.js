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
const ALLKEYS = ["rungay", "puurung", "huling", "ngiyaw", "babuy", "qowlit", "qsurux", "mirit", "rudux", "qbhni"];
var KEYS = ALLKEYS.slice();          // 目前主題的單字（遊戲選主題後會換掉）
const THEMES = [{"id": "animals", "name": "動物路線", "icon": "🐾", "area": "山林區", "zone": "NW", "desc": "山林裡的 10 種動物", "models": true, "words": ["rungay", "puurung", "huling", "ngiyaw", "babuy", "qowlit", "qsurux", "mirit", "rudux", "qbhni"]}, {"id": "plants", "name": "植物路線", "icon": "🌿", "area": "溪谷花田", "zone": "NE", "desc": "", "models": false, "words": []}, {"id": "daily", "name": "日常用語", "icon": "💬", "area": "部落家屋", "zone": "SW", "desc": "", "models": false, "words": []}, {"id": "numbers", "name": "數字路線", "icon": "🔢", "area": "部落市集", "zone": "SE", "desc": "", "models": false, "words": []}];
const svgOf = (k, cls = "") => `<svg class="${cls}" viewBox="-45 -40 90 80"><g>${A[k].svg}</g></svg>`;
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
