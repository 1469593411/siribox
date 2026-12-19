// SiriBox 设置面板（开源 MIT，SAIR 风格 UI，无框架无外部资源）
// 入口：http://siri.box或 iOS 设置 > 千问 > 反馈与申诉。
// 配置存持久化键 SiriBoxSettings；最近对话存 SiriBoxHistory（仅本机，最多 10 条）。
(function () {
  var KEY = "SiriBoxSettings";
  var UKEY = "SiriBoxUsage";
  var HKEY = "SiriBoxHistory";
  // 常见模型单价（USD / 百万 token，输入/输出），仅作本地估算，以官方定价为准
  var PRICES = [
    [/gemini-helium|gemini-4-hydrogen/, 1.5, 7.5],
    [/gemini-4-carbon/, 4, 20],
    [/gemini-4-neon/, 3, 15],
    [/gemini-3\.8-flash|gemini-3\.6-flash/, 0.75, 3.75],
    [/flash-lite/, 0.3, 2.5],
    [/gemini.*flash/, 0.75, 3.75],
    [/deepseek/, 0.27, 1.1],
    [/gpt-.*mini|luna/, 0.25, 2],
    [/gpt-/, 1.25, 10],
    [/claude.*sonnet/, 3, 15],
    [/claude.*haiku/, 1, 5]
  ];
  function priceOf(model) {
    for (var i = 0; i < PRICES.length; i++) if (PRICES[i][0].test(model)) return PRICES[i];
    return null;
  }
  function costOf(bucket) { // 按模型 token × 单价估算，未知单价模型不计入
    var cost = 0, unknown = false, models = (bucket && bucket.models) || {};
    Object.keys(models).forEach(function (m) {
      var pr = priceOf(m);
      if (!pr) { unknown = true; return; }
      cost += models[m].p / 1e6 * pr[1] + models[m].c / 1e6 * pr[2];
    });
    return { cost: cost, unknown: unknown };
  }
  function readUsage() {
    var u = {};
    try { u = JSON.parse($persistentStore.read(UKEY) || "{}") || {}; } catch (e) {}
    var d = new Date();
    var day = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
    return { today: (u.days && u.days[day]) || { req: 0, p: 0, c: 0, models: {} }, total: u.total || { req: 0, p: 0, c: 0, models: {} } };
  }
  function fmt(n) { return String(n || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function foldSection(id, title, body, cls) {
    return '<div class="' + (cls || "fold") + '" id="' + id + 'Fold">' +
      '<button type="button" class="fold-head" aria-expanded="false" aria-controls="' + id + 'Body">' +
      '<span class="fold-ico"></span><span class="fold-title">' + title + '</span><span class="fold-hint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="' + id + 'Body">' + body + "</div></div>";
  }
  function usageCard() {
    var u = readUsage();
    function block(title, b) {
      var co = costOf(b);
      return '<div class="stat"><div class="stat-t">' + title + "</div>" +
        '<div class="stat-n">' + fmt(b.req) + '<span> 次请求</span></div>' +
        '<div class="stat-d">输入 ' + fmt(b.p) + " · 输出 " + fmt(b.c) + " tokens</div>" +
        '<div class="stat-d">估算花费 <b>$' + co.cost.toFixed(4) + "</b>" + (co.unknown ? "（含未知单价模型，未计入）" : "") + "</div></div>";
    }
    var models = Object.keys(u.total.models || {}).sort(function (a, b) { return u.total.models[b].req - u.total.models[a].req; });
    var rows = models.map(function (m) {
      var b = u.total.models[m], pr = priceOf(m);
      var cost = pr ? "$" + (b.p / 1e6 * pr[1] + b.c / 1e6 * pr[2]).toFixed(4) : "单价未知";
      return '<div class="urow"><span class="umodel">' + esc(m) + '</span><span>' + fmt(b.req) + " 次 · " + fmt(b.p + b.c) + " tokens · " + cost + "</span></div>";
    }).join("");
    return foldSection("usage", "本地用量统计",
      '<p class="desc">只统计经 SiriBox 的对话，存本机。花费按内置单价表估算，不是官方账单，查不到真实余额。</p>' +
      '<div class="stats">' + block("今日", u.today) + block("累计", u.total) + "</div>" +
      (rows ? '<div class="label">按模型（累计）</div>' + rows : '<p class="desc">暂无记录，问一次 Siri 后这里会出现。</p>') +
      '<div class="row"><button type="button" class="btn" id="usageReset">清零统计</button></div>', "card fold fold-card");
  }
  function readHistory() {
    var list = [];
    try { list = JSON.parse($persistentStore.read(HKEY) || "[]") || []; } catch (e) {}
    if (!Array.isArray(list)) list = Array.isArray(list.items) ? list.items : [];
    return list.filter(function (x) { return x && typeof x === "object"; }).slice(0, 10);
  }
  function historyTime(at) {
    var d = new Date(Number(at) || 0);
    if (isNaN(d.getTime()) || !at) return "时间未知";
    function pad(n) { return ("0" + n).slice(-2); }
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " +
      pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }
  function historyScene(scene) {
    return scene === "writing" ? "写作工具" : scene === "vision" ? "视觉智能" : "Siri 对话";
  }
  function historyCard() {
    var list = readHistory();
    var items = list.map(function (x) {
      return '<div class="history-item">' +
        '<div class="history-meta"><span>' + esc(historyTime(x.at)) + '</span><span>' +
          esc(x.model || "模型未知") + " · " + esc(historyScene(x.scene)) + "</span></div>" +
        '<div class="history-line"><span class="history-role q">问</span>' +
          '<div class="history-text history-q">' + esc(x.q || "[图片]") + "</div></div>" +
        '<div class="history-line"><span class="history-role a">答</span>' +
          '<div class="history-text history-a">' + esc(x.a || "") + "</div></div></div>";
    }).join("");
    return foldSection("history", "最近对话",
      '<p class="desc">仅保存在本机代理工具的持久化存储中，最多最近 10 条，不会额外上传；问题原本仍会发给千问和你配置的模型。只记录 SiriBox 模型成功返回的对话，官方千问直通/回退不记录，图片本身不保存。面板没有单独密码，能打开 siri.box 的人可查看，敏感对话请及时清空。</p>' +
      (items ? '<div class="history-list">' + items + "</div>" :
        '<p class="desc">暂无记录，问一次 Siri 后这里会出现。</p>') +
      '<div class="row"><button type="button" class="btn" id="historyReset">清空聊天记录</button></div>', "card fold fold-card");
  }
  var req = typeof $request !== "undefined" ? $request : {};
  var url = req.url || "";
  var path = url.replace(/^https?:\/\/[^/]+/i, "");
  function isRoute(name) { return path.indexOf("/siri-box/" + name) === 0; }
  var PRESETS = [
    ["gemini", "Gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-helium"],
    ["deepseek", "DeepSeek", "https://api.deepseek.com/v1/chat/completions", "deepseek-flash"],
    ["openai", "OpenAI", "https://api.openai.com/v1/chat/completions", "gpt-6-luna"],
    ["openrouter", "OpenRouter", "https://openrouter.ai/api/v1/chat/completions", "deepseek/deepseek-v4.1-flash-1214"],
    ["moonshot", "Moonshot", "https://api.moonshot.cn/v1/chat/completions", "kimi-k2"],
    ["ollama", "Ollama 本地", "http://127.0.0.1:11434/v1/chat/completions", "llama3.2"],
    ["custom", "自定义 / 中转", "", ""]
  ];
  function read() { try { return JSON.parse($persistentStore.read(KEY) || "{}") || {}; } catch (e) { return {}; } }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function done(status, type, body) {
    $done({ response: { status: status, headers: { "Content-Type": type, "Cache-Control": "no-store" }, body: body } });
  }
  function parseForm(body) {
    var out = {};
    String(body || "").split("&").forEach(function (pair) {
      var i = pair.indexOf("=");
      if (i > 0) { try { out[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, " ")); } catch (e) {} }
    });
    return out;
  }
  function chatUrl(endpoint) {
    var u = String(endpoint || "").trim().replace(/\/+$/, "");
    if (!u) return "";
    if (/\/chat\/completions$/i.test(u)) return u;
    var m = /^https?:\/\/[^/]+(\/.*)?$/i.exec(u);
    if (m && !m[1]) return u + "/v1/chat/completions";
    return u + "/chat/completions";
  }
  function isLocal(u) { return /^https?:\/\/(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u || ""); }
  // 面板防跨站篡改：POST 必须带页面里嵌入的令牌，别的网页拿不到
  var TKEY = "SiriBoxPanelToken";
  function panelToken() {
    var t = "";
    try { t = $persistentStore.read(TKEY) || ""; } catch (e) {}
    if (!t) {
      t = "";
      for (var i = 0; i < 32; i++) t += "0123456789abcdef"[Math.floor(Math.random() * 16)];
      try { $persistentStore.write(t, TKEY); } catch (e) {}
    }
    return t;
  }
  function tokenOk(form) { return form && form._token && form._token === panelToken(); }
  function deny() { return done(403, "application/json", JSON.stringify({ ok: false, msg: "令牌无效，请刷新面板重试" })); }
  // Key 不回显：表单 Key 留空表示沿用已保存的
  function effectiveKey(form) { return (form.key || "").trim() || read().key || ""; }

  if (isRoute("test") && (req.method || "").toUpperCase() === "POST") {
    var f = parseForm(req.body);
    if (!tokenOk(f)) return deny();
    var target = chatUrl(f.endpoint);
    f.key = effectiveKey(f);
    if (!target || !f.model || (!f.key && !isLocal(target))) return done(200, "application/json", JSON.stringify({ ok: false, msg: "endpoint / Key / 模型名都要填" }));
    $httpClient.post({
      url: target, timeout: 20,
      headers: f.key ? { "Content-Type": "application/json", Authorization: "Bearer " + f.key } : { "Content-Type": "application/json" },
      body: JSON.stringify({ model: f.model, messages: [{ role: "user", content: "ping" }], max_tokens: 5 })
    }, function (err, resp, data) {
      if (err) return done(200, "application/json", JSON.stringify({ ok: false, msg: "网络错误：" + err }));
      var status = resp && resp.status;
      if (status >= 200 && status < 300) return done(200, "application/json", JSON.stringify({ ok: true, msg: "连接成功，模型可用" }));
      var detail = "";
      try { detail = (JSON.parse(data).error || {}).message || ""; } catch (e) {}
      done(200, "application/json", JSON.stringify({ ok: false, msg: "HTTP " + status + (detail ? "：" + detail : "") }));
    });
    return;
  }

  if (isRoute("models") && (req.method || "").toUpperCase() === "POST") {
    var mf = parseForm(req.body);
    if (!tokenOk(mf)) return deny();
    var base = String(mf.endpoint || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
    if (/^https?:\/\/[^/]+$/i.test(base)) base += "/v1";
    mf.key = effectiveKey(mf);
    if (!base || (!mf.key && !isLocal(base))) return done(200, "application/json", JSON.stringify({ ok: false, msg: "先填 endpoint 和 Key" }));
    $httpClient.get({
      url: base + "/models", timeout: 20,
      headers: mf.key ? { Authorization: "Bearer " + mf.key } : {}
    }, function (err, resp, data) {
      if (err) return done(200, "application/json", JSON.stringify({ ok: false, msg: "网络错误：" + err }));
      var status = resp && resp.status;
      if (status < 200 || status >= 300) {
        var detail = "";
        try { detail = (JSON.parse(data).error || {}).message || ""; } catch (e) {}
        return done(200, "application/json", JSON.stringify({ ok: false, msg: "HTTP " + status + (detail ? "：" + detail : "") }));
      }
      var ids = [];
      try {
        var j = JSON.parse(data);
        var arr = j.data || j.models || [];
        arr.forEach(function (m) {
          var id = typeof m === "string" ? m : (m.id || m.name || "");
          id = String(id).replace(/^models\//, "");
          if (id) ids.push(id);
        });
      } catch (e) {}
      ids.sort();
      // 默认藏起明显不是对话的模型（嵌入/语音/画图等）
      var chat = ids.filter(function (id) {
        return !/embed|rerank|tts|whisper|audio|image|video|moderation|guard/i.test(id);
      });
      var hidden = ids.length - chat.length;
      done(200, "application/json", JSON.stringify({ ok: true, models: chat.length ? chat : ids,
        msg: "共 " + (chat.length || ids.length) + " 个对话模型，在下拉框里选" + (hidden && chat.length ? "（已藏起 " + hidden + " 个非对话模型）" : "") }));
    });
    return;
  }

  if (isRoute("usage/reset") && (req.method || "").toUpperCase() === "POST") {
    if (!tokenOk(parseForm(req.body))) return deny();
    $persistentStore.write("{}", UKEY);
    return done(200, "application/json", JSON.stringify({ ok: true, msg: "用量统计已清零" }));
  }
  if (isRoute("history/reset") && (req.method || "").toUpperCase() === "POST") {
    if (!tokenOk(parseForm(req.body))) return deny();
    $persistentStore.write("[]", HKEY);
    return done(200, "application/json", JSON.stringify({ ok: true, msg: "聊天记录已清空" }));
  }
  if (isRoute("status")) {
    var st = read();
    var masked = st.key ? st.key.slice(0, 4) + "…" + st.key.slice(-4) : "";
    return done(200, "application/json", JSON.stringify({
      ok: true, provider: st.provider || "", endpoint: st.endpoint || "",
      model: st.model || "", key: masked, configured: !!(st.endpoint && st.model && st.key),
      notify: st.notify || "error", fallback: st.fallback !== false,
      enableChat: st.enableChat !== false, enableCompose: st.enableCompose !== false,
      enableVision: st.enableVision !== false, enableAccount: st.enableAccount !== false
    }));
  }
  if (isRoute("reset") && (req.method || "").toUpperCase() === "POST") {
    if (!tokenOk(parseForm(req.body))) return deny();
    $persistentStore.write("{}", KEY);
    return done(200, "application/json", JSON.stringify({ ok: true, msg: "配置已重置，刷新面板重新填写" }));
  }

  function clampNum(v, def, lo, hi) {
    var n = parseInt(v, 10);
    if (isNaN(n)) n = def;
    return Math.max(lo, Math.min(hi, n));
  }
  function pick(v, list, def) { return list.indexOf(v) >= 0 ? v : def; }
  // 真千问直通触发词：未配置时显示默认两个，清空保存则关闭直通
  function triggerText(v) {
    if (v === undefined) return "问真千问,让真千问";
    return Array.isArray(v) ? v.join(",") : String(v || "");
  }
  function normalizeTriggers(v) {
    var out = [];
    String(v || "").split(/[,，、\n]/).forEach(function (t) {
      t = t.trim();
      if (t && t.length <= 30 && out.indexOf(t) < 0 && out.length < 10) out.push(t);
    });
    return out.join(",");
  }

  if (isRoute("save") && (req.method || "").toUpperCase() === "POST") {
    var s = parseForm(req.body);
    if (!tokenOk(s)) return deny();
    $persistentStore.write(JSON.stringify({
      provider: s.provider || "gemini", endpoint: (s.endpoint || "").trim(),
      key: s.clearKey === "on" ? "" : effectiveKey(s), model: (s.model || "").trim(),
      system: (s.system || "").trim(),
      composePrompt: (s.composePrompt || "").trim(),
      visionPrompt: (s.visionPrompt || "").trim(),
      enableChat: s.enableChat === "on", enableCompose: s.enableCompose === "on",
      enableVision: s.enableVision === "on", enableAccount: s.enableAccount === "on",
      canVision: pick(s.canVision, ["auto", "yes", "no"], "auto"),
      extraHeaders: (s.extraHeaders || "").trim(),
      extraBody: (s.extraBody || "").trim(),
      passthroughTriggers: normalizeTriggers(s.passthroughTriggers),
      notify: pick(s.notify, ["error", "all", "none"], "error"),
      fallback: s.fallback === "on" || s.fallback === "true",
      timeoutSiri: clampNum(s.timeoutSiri, 7, 1, 60),
      timeoutWriting: clampNum(s.timeoutWriting, 15, 1, 60),
      timeoutVision: clampNum(s.timeoutVision, 10, 1, 60),
      reasoningEffort: pick(s.reasoningEffort, ["omit", "minimal", "low", "medium", "high", "xhigh"], "low"),
      maxTokens: clampNum(s.maxTokens, 400, 0, 100000),
      maxTokensParam: pick(s.maxTokensParam, ["auto", "max_tokens", "max_completion_tokens", "none", "omit"], "auto"),
      enableImage: s.enableImage === "on", enableImageEdit: s.enableImageEdit === "on",
      enableSourceCards: s.enableSourceCards === "on",
      imageModel: (s.imageModel || "").trim(),
      timeoutImage: clampNum(s.timeoutImage, 60, 5, 120),
      enableSearch: s.enableSearch === "on",
      searchMode: pick(s.searchMode, ["auto", "gemini", "openai", "off"], "auto")
    }), KEY);
    return done(200, "text/html; charset=utf-8", page("已保存，对 Siri 说「问千问，你是什么模型」验证"));
  }

  function page(msg) {
    var s = read();
    var cur = s.provider || "gemini";
    var chips = PRESETS.map(function (p) {
      var on = cur === p[0];
      var chipLabel = p[0] === "ollama" ? "Ollama" : p[0] === "custom" ? "自定义" : p[1];
      return '<button type="button" class="chip' + (on ? " on" : "") + '" data-v="' + esc(p[0]) +
        '" data-e="' + esc(p[2]) + '" data-m="' + esc(p[3]) + '" aria-pressed="' + (on ? "true" : "false") + '">' +
        '<span class="chip-dot"></span><span class="chip-name">' + esc(chipLabel) + '</span><span class="chip-check">✓</span></button>';
    }).join("");
    var preset = PRESETS.filter(function (p) { return p[0] === cur; })[0] || PRESETS[0];
    var model = s.model || preset[3];
    var passthroughTriggers = triggerText(s.passthroughTriggers);
    var notify = pick(s.notify, ["error", "all", "none"], "error");
    var fallback = s.fallback === undefined ? true : !!s.fallback;
    var timeoutSiri = clampNum(s.timeoutSiri, 7, 1, 60);
    var timeoutWriting = clampNum(s.timeoutWriting, 15, 1, 60);
    var timeoutVision = clampNum(s.timeoutVision, 10, 1, 60);
    var reasoningEffort = pick(s.reasoningEffort, ["omit", "minimal", "low", "medium", "high", "xhigh"], "low");
    var maxTokens = clampNum(s.maxTokens, 400, 0, 100000);
    var maxTokensParam = pick(s.maxTokensParam, ["auto", "max_tokens", "max_completion_tokens", "none", "omit"], "auto");
    var canVision = pick(s.canVision, ["auto", "yes", "no"], "auto");
    var searchMode = pick(s.searchMode, ["auto", "gemini", "openai", "off"], "auto");
    function sw(name, label, desc, val) {
      return '<div class="switch-row"><div class="switch-txt"><div class="t">' + label + '</div>' +
        '<div class="d">' + desc + '</div></div>' +
        '<label class="switch"><input type="checkbox" name="' + name + '" value="on"' + (val !== false ? " checked" : "") +
        '><span class="track"></span></label></div>';
    }
    function opts(list, curVal) {
      return list.map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === curVal ? " selected" : "") + ">" + o[1] + "</option>";
      }).join("");
    }
    var css =
      ":root{--bg:#f2f4f8;--card:#fff;--text:#111827;--sub:#6b7280;--line:#e5e7eb;--field:#f9fafb;--accent:#2563eb;--accent2:#7c3aed}" +
      "@media(prefers-color-scheme:dark){:root{--bg:#0b0f17;--card:#151b28;--text:#f3f4f6;--sub:#9ca3af;--line:#263044;--field:#0f1622}}" +
      "*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}" +
      "body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;background:var(--bg);color:var(--text)}" +
      ".hero{background:linear-gradient(135deg,#1d4ed8,#7c3aed 60%,#db2777);color:#fff;padding:44px 20px 64px}" +
      ".hero-in{max-width:600px;margin:auto;display:flex;gap:16px;align-items:center}" +
      ".logo{width:60px;height:60px;flex:none;border-radius:18px;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.35);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:800}" +
      "h1{margin:0;font-size:28px;letter-spacing:-.5px}.sub{margin:4px 0 0;opacity:.85;font-size:14px;line-height:1.5}" +
      ".wrap{max-width:600px;margin:-44px auto 0;padding:0 16px 44px;position:relative}" +
      ".card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:20px;margin-bottom:14px;box-shadow:0 10px 30px rgba(15,23,42,.08)}" +
      ".card h2{margin:0 0 4px;font-size:17px}.card .desc{margin:0 0 16px;color:var(--sub);font-size:13px;line-height:1.6}" +
      ".label{font-size:13px;font-weight:600;color:var(--sub);margin:16px 0 7px;letter-spacing:.02em}.label:first-of-type{margin-top:0}" +
      "input,textarea,select{width:100%;padding:13px 14px;border:1px solid var(--line);border-radius:12px;font-size:16px;background:var(--field);color:var(--text);outline:none;appearance:none;-webkit-appearance:none}" +
      "input:focus,textarea:focus,select:focus{border-color:var(--accent);box-shadow:0 0 0 3px rgba(37,99,235,.18);background:var(--card)}" +
      ".clear-key label{display:inline-flex;align-items:center;cursor:pointer;padding:8px 0;min-height:36px}" +
      ".clear-key input[type=checkbox]{appearance:auto;-webkit-appearance:checkbox;width:20px;height:20px;flex:none;padding:0;margin:0 8px 0 0;border-radius:5px;accent-color:var(--accent);vertical-align:middle}" +
      "textarea{resize:vertical;font-family:inherit}" +
      ".select-wrap{position:relative}.select-wrap:after{content:'';position:absolute;right:16px;top:50%;width:9px;height:9px;border-right:2px solid var(--sub);border-bottom:2px solid var(--sub);transform:translateY(-70%) rotate(45deg);pointer-events:none}" +
      ".model-row,.key-row{display:flex;gap:10px;align-items:stretch}" +
      ".model-row .combo,.key-row input{flex:1;min-width:0}" +
      ".fetch-btn{flex:none;border:1px solid var(--line);border-radius:12px;padding:0 16px;font-size:15px;font-weight:600;background:var(--field);color:var(--accent);white-space:nowrap}" +
      ".fetch-btn:active{opacity:.75}" +
      ".combo{position:relative}.combo input{padding-right:44px}" +
      ".combo-btn{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:36px;height:36px;border:0;border-radius:10px;background:transparent;color:var(--sub);font-size:16px}" +
      ".combo-btn:after{content:'';display:block;margin:auto;width:9px;height:9px;border-right:2px solid var(--sub);border-bottom:2px solid var(--sub);transform:translateY(-25%) rotate(45deg)}" +
      ".combo-list{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:50;max-height:264px;overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:14px;box-shadow:0 16px 40px rgba(15,23,42,.18);padding:6px;display:none}" +
      ".combo-list.open{display:block}" +
      ".combo-opt{display:flex;align-items:center;gap:8px;padding:11px 12px;border-radius:10px;font-size:15px;word-break:break-all;cursor:pointer}" +
      ".combo-opt .tick{flex:none;width:18px;text-align:center;color:var(--accent);font-weight:800;visibility:hidden}" +
      ".combo-opt.sel{background:linear-gradient(135deg,rgba(37,99,235,.14),rgba(124,58,237,.14));color:var(--accent);font-weight:700}" +
      ".combo-opt.sel .tick{visibility:visible}" +
      ".combo-opt:active{background:var(--field)}" +
      ".combo-empty{padding:11px 12px;color:var(--sub);font-size:14px}" +
      "select{padding-right:40px}" +
      ".chips{display:flex;flex-wrap:wrap;gap:8px}" +
      ".chip{border:1px solid var(--line);padding:9px 15px;border-radius:999px;background:var(--field);color:var(--text);font-size:15px;font-weight:500}" +
      ".chip.on{background:linear-gradient(135deg,var(--accent),var(--accent2));border-color:transparent;color:#fff;font-weight:600}" +
      ".row{display:flex;gap:10px;margin-top:20px}" +
      ".btn{flex:1;border:1px solid var(--line);border-radius:14px;padding:14px 6px;font-size:16px;font-weight:600;background:var(--field);color:var(--text)}" +
      ".btn:active{opacity:.75}.btn.primary{flex:1.3;border:0;color:#fff;background:linear-gradient(135deg,var(--accent),var(--accent2));box-shadow:0 8px 20px rgba(37,99,235,.35)}" +
      ".toast-wrap{position:fixed;top:calc(env(safe-area-inset-top,0px) + 14px);left:50%;transform:translateX(-50%);z-index:9999;width:max-content;max-width:min(92vw,480px);pointer-events:none}" +
      ".toast{pointer-events:auto;cursor:pointer;border-radius:999px;padding:11px 18px;background:rgba(22,101,52,.94);color:#f0fdf4;font-size:15px;font-weight:600;line-height:1.45;text-align:center;box-shadow:0 12px 32px rgba(15,23,42,.28);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);opacity:0;transform:translateY(-12px) scale(.97);transition:opacity .25s ease,transform .25s ease;word-break:break-word}" +
      ".toast.show{opacity:1;transform:translateY(0) scale(1)}" +
      ".toast.err{background:rgba(153,27,27,.95);color:#fef2f2;border-radius:18px}" +
      "@media(prefers-color-scheme:dark){.toast{background:rgba(20,83,45,.95);color:#bbf7d0}.toast.err{background:rgba(127,29,29,.95);color:#fecaca}}" +
      ".hint{color:var(--sub);font-size:13px;line-height:1.7}" +
      ".stats{display:flex;gap:10px}.stat{flex:1;background:var(--field);border:1px solid var(--line);border-radius:14px;padding:14px}" +
      ".stat-t{font-size:13px;font-weight:600;color:var(--sub)}.stat-n{font-size:26px;font-weight:800;margin:4px 0}.stat-n span{font-size:13px;font-weight:500;color:var(--sub)}" +
      ".stat-d{font-size:13px;color:var(--sub);line-height:1.7}" +
      ".urow{display:flex;justify-content:space-between;gap:10px;padding:9px 0;border-top:1px solid var(--line);font-size:13px;color:var(--sub)}" +
      ".umodel{color:var(--text);font-weight:600;word-break:break-all}" +
      ".history-list{display:flex;flex-direction:column;gap:10px}" +
      ".history-item{background:var(--field);border:1px solid var(--line);border-radius:16px;padding:13px 14px}" +
      ".history-meta{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;color:var(--sub);font-size:12px;line-height:1.5;margin-bottom:10px;word-break:break-all}" +
      ".history-line{display:flex;gap:9px;align-items:flex-start;margin-top:8px}" +
      ".history-role{flex:none;width:24px;height:24px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;color:#fff}" +
      ".history-role.q{background:linear-gradient(135deg,var(--accent),var(--accent2))}" +
      ".history-role.a{background:linear-gradient(135deg,#059669,#0ea5e9)}" +
      ".history-text{flex:1;min-width:0;white-space:pre-wrap;word-break:break-word;line-height:1.65;font-size:14px}" +
      ".history-q{font-weight:650;padding-top:1px}" +
      ".history-a{max-height:220px;overflow:auto;padding:9px 11px;border-radius:12px;background:var(--card);border:1px solid var(--line);color:var(--text)}" +
      ".foot{text-align:center;color:var(--sub);font-size:12px;margin-top:6px}" +
      ".note{margin:10px 0 0;color:var(--sub);font-size:13px;line-height:1.7}" +
      ".note b{color:var(--text)}" +
      ".sec{margin:24px 0 4px;font-size:16px;font-weight:700}" +
      ".grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px}" +
      ".grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}" +
      "@media(max-width:420px){.grid2{grid-template-columns:1fr}}" +
      ".switch-group{background:var(--field);border:1px solid var(--line);border-radius:14px;margin-top:10px;overflow:hidden}" +
      ".switch-group .switch-row{background:transparent;border:0;border-radius:0;margin-top:0}" +
      ".switch-group .switch-row + .switch-row{border-top:1px solid var(--line)}" +
      ".switch-row{display:flex;align-items:center;gap:12px;background:var(--field);border:1px solid var(--line);border-radius:14px;padding:11px 14px;margin-top:10px;min-height:56px}" +
      ".switch-txt{flex:1;min-width:0}.switch-txt .t{font-size:15px;font-weight:600;line-height:1.35}.switch-txt .d{margin-top:2px;color:var(--sub);font-size:12px;line-height:1.45}" +
      ".switch{position:relative;flex:none;width:51px;height:31px}" +
      ".switch input{position:absolute;inset:0;opacity:0;width:100%;height:100%;margin:0;padding:0;border:0;background:transparent;cursor:pointer}" +
      ".switch .track{position:absolute;inset:0;border-radius:999px;background:#c7ccd6;transition:background .2s;pointer-events:none}" +
      ".switch .track:after{content:'';position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 2px 6px rgba(15,23,42,.25);transition:transform .2s}" +
      ".switch input:checked + .track{background:linear-gradient(135deg,var(--accent),var(--accent2))}" +
      ".switch input:checked + .track:after{transform:translateX(20px)}" +
      /* 视觉升级：流光渐变 Hero + 毛玻璃卡片 + 入场动画（纯 CSS，无外部资源） */
      "body{background:radial-gradient(900px 500px at 85% -10%,rgba(124,58,237,.18),transparent 60%),radial-gradient(800px 480px at -10% 0%,rgba(37,99,235,.16),transparent 55%),var(--bg);background-attachment:fixed}" +
      ".hero{position:relative;overflow:hidden;background:linear-gradient(120deg,#1d4ed8,#7c3aed 45%,#db2777 80%,#f59e0b 110%);background-size:220% 220%;animation:heroFlow 14s ease infinite}" +
      "@keyframes heroFlow{0%{background-position:0% 40%}50%{background-position:100% 60%}100%{background-position:0% 40%}}" +
      ".hero:before,.hero:after{content:'';position:absolute;border-radius:50%;filter:blur(2px);pointer-events:none}" +
      ".hero:before{width:260px;height:260px;right:-70px;top:-110px;background:radial-gradient(circle,rgba(255,255,255,.35),transparent 65%);animation:orbFloat 9s ease-in-out infinite}" +
      ".hero:after{width:180px;height:180px;left:6%;bottom:-110px;background:radial-gradient(circle,rgba(255,255,255,.25),transparent 65%);animation:orbFloat 12s ease-in-out infinite reverse}" +
      "@keyframes orbFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(16px)}}" +
      ".hero-in{position:relative;z-index:1}" +
      ".logo{background:linear-gradient(145deg,rgba(255,255,255,.32),rgba(255,255,255,.08));box-shadow:0 10px 28px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.5);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);animation:logoPop .7s cubic-bezier(.2,1.4,.4,1) both}" +
      "@keyframes logoPop{from{transform:scale(.7) rotate(-6deg);opacity:0}to{transform:scale(1) rotate(0);opacity:1}}" +
      "h1{text-shadow:0 2px 14px rgba(0,0,0,.25)}" +
      ".card{position:relative;background:linear-gradient(180deg,rgba(255,255,255,.72),rgba(255,255,255,.45)),var(--card);-webkit-backdrop-filter:blur(14px) saturate(1.4);backdrop-filter:blur(14px) saturate(1.4);border-radius:22px;box-shadow:0 14px 38px rgba(15,23,42,.10),inset 0 1px 0 rgba(255,255,255,.6);animation:cardIn .55s ease both}" +
      "@media(prefers-color-scheme:dark){.card{background:linear-gradient(180deg,rgba(255,255,255,.07),rgba(255,255,255,.02)),var(--card);box-shadow:0 14px 38px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.08)}}" +
      ".card:nth-of-type(2){animation-delay:.06s}.card:nth-of-type(3){animation-delay:.12s}.card:nth-of-type(4){animation-delay:.18s}" +
      "@keyframes cardIn{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}" +
      ".card h2{display:flex;align-items:center;gap:9px}" +
      ".card h2:before{content:'';width:9px;height:20px;border-radius:5px;background:linear-gradient(180deg,var(--accent),var(--accent2));box-shadow:0 4px 12px rgba(124,58,237,.45)}" +
      ".sec{display:flex;align-items:center;gap:9px}" +
      ".sec:before{content:'';width:7px;height:16px;border-radius:4px;background:linear-gradient(180deg,#db2777,var(--accent2))}" +
      "input,textarea,select{transition:border-color .18s,box-shadow .18s,background .18s}" +
      "input:focus,textarea:focus,select:focus{box-shadow:0 0 0 3px rgba(37,99,235,.16),0 8px 22px rgba(37,99,235,.14)}" +
      ".chip{transition:transform .15s,box-shadow .15s,background .15s}" +
      ".chip:active{transform:scale(.95)}" +
      ".chip.on{box-shadow:0 8px 20px rgba(124,58,237,.35)}" +
      ".fetch-btn{transition:transform .15s,box-shadow .15s}" +
      ".fetch-btn:active{transform:scale(.96)}" +
      ".btn{transition:transform .15s,box-shadow .15s,opacity .15s}" +
      ".btn:active{transform:scale(.98)}" +
      ".btn.primary{background:linear-gradient(120deg,var(--accent),var(--accent2) 60%,#db2777);background-size:180% 180%;animation:heroFlow 10s ease infinite;box-shadow:0 12px 28px rgba(124,58,237,.38)}" +
      ".switch .track{transition:background .25s,box-shadow .25s}" +
      ".switch .track:after{transition:transform .28s cubic-bezier(.3,1.3,.4,1)}" +
      ".switch input:checked + .track{box-shadow:0 6px 16px rgba(124,58,237,.4)}" +
      ".switch-row{transition:border-color .18s,box-shadow .18s}" +
      ".stat{background:linear-gradient(150deg,rgba(37,99,235,.10),rgba(219,39,119,.08)),var(--field)}" +
      ".stat-n{background:linear-gradient(90deg,var(--accent),var(--accent2));-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}" +
      ".stat-n span{-webkit-text-fill-color:var(--sub)}" +
      ".combo-list{animation:cardIn .22s ease both}" +
      "@media(prefers-reduced-motion:reduce){.hero,.hero:before,.hero:after,.logo,.card,.btn.primary,.combo-list{animation:none}}" +
      ".switch-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px}" +
      ".switch-grid .switch-row{flex-direction:column;align-items:flex-start;gap:10px;margin-top:0;min-height:118px;padding:13px 14px;border-radius:16px;background:linear-gradient(160deg,rgba(37,99,235,.07),rgba(219,39,119,.05)),var(--field)}" +
      ".switch-grid .switch-txt .t{font-size:15px}" +
      ".switch-grid .switch-txt .d{font-size:11.5px;line-height:1.5}" +
      ".switch-grid .switch{margin-top:auto}" +
      ".fold{margin-top:12px;border:1px solid var(--line);border-radius:16px;overflow:hidden;background:linear-gradient(160deg,rgba(37,99,235,.06),rgba(219,39,119,.04)),var(--field);transition:border-color .2s,box-shadow .2s}" +
      ".fold.open{border-color:rgba(124,58,237,.35);box-shadow:0 10px 26px rgba(124,58,237,.10)}" +
      ".fold-head{display:flex;align-items:center;gap:8px;width:100%;margin:0;padding:13px 14px;border:0;border-radius:0;background:transparent;color:var(--text);font-size:15px;font-weight:700;cursor:pointer;text-align:left;font-family:inherit;-webkit-tap-highlight-color:transparent}" +
      ".fold-head .fold-hint{margin-left:auto;font-size:12px;font-weight:500;color:var(--sub)}" +
      ".fold-head .fold-chev{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;flex:none;border-radius:50%;background:rgba(124,58,237,.12);color:var(--accent2);font-size:12px;line-height:1;transition:transform .25s,background .2s}" +
      ".fold.open .fold-chev{transform:rotate(180deg);background:rgba(124,58,237,.2)}" +
      ".fold-body{display:none}" +
      ".fold-body.open{display:block;padding:12px 14px 14px;border-top:1px solid var(--line);animation:foldIn .25s ease both}" +
      "@keyframes foldIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:translateY(0)}}" +
      ".fold-body .label{margin:14px 0 6px;font-size:12.5px}" +
      ".fold-body textarea{padding:11px 12px;border-radius:12px;font-size:15px;line-height:1.55;background:var(--card)}" +
      ".fold-body .note{margin-top:8px;padding:9px 11px;border-radius:10px;background:rgba(124,58,237,.06);font-size:12.5px;line-height:1.6}" +
      ".card.fold{margin-top:0;padding:6px}" +
      ".fold-card .fold-head{font-size:16px;padding:14px}" +
      ".fold-body>.label:first-child{margin-top:2px}" +
      ".fold-body>.switch-row:first-child,.fold-body>.switch-grid:first-child{margin-top:0}" +
      ".fold-body .desc{margin-bottom:12px}" +
      "@media(prefers-reduced-motion:reduce){.fold-body.open{animation:none}.fold-head .fold-chev{transition:none}}" +
      /* ===== UI 重新规划 v3：造型层（功能不变） ===== */
      ":root{--bg:#eef1f7;--radius:22px;--shadow:0 16px 40px rgba(30,41,82,.10)}" +
      "@media(prefers-color-scheme:dark){:root{--bg:#080c14;--shadow:0 16px 40px rgba(0,0,0,.5)}}" +
      "body{font-size:16px;-webkit-font-smoothing:antialiased}" +
      ".hero{padding:52px 20px 78px;border-bottom-left-radius:34px;border-bottom-right-radius:34px}" +
      ".hero-in{gap:18px}" +
      ".logo{width:66px;height:66px;border-radius:20px}" +
      "h1{font-size:30px;font-weight:800}" +
      ".sub{font-size:13.5px;opacity:.9}" +
      ".hero-pill{display:inline-flex;align-items:center;gap:7px;margin-top:12px;padding:6px 12px;border-radius:999px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.35);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);font-size:12.5px;font-weight:600;max-width:100%;word-break:break-all}" +
      ".hero-pill .dot{flex:none;width:8px;height:8px;border-radius:50%;background:#4ade80;box-shadow:0 0 0 4px rgba(74,222,128,.25)}" +
      ".wrap{margin-top:-56px;padding:0 14px 48px}" +
      ".card{border-radius:var(--radius);padding:20px 18px;margin-bottom:12px;box-shadow:var(--shadow)}" +
      ".card.core{border:1px solid rgba(124,58,237,.28);padding:22px 18px}" +
      ".core-head{display:flex;align-items:center;gap:10px}" +
      ".core-head h2{font-size:19px;font-weight:800}" +
      ".core-badge{margin-left:auto;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;color:#fff;background:linear-gradient(135deg,var(--accent),#db2777)}" +
      ".steps{display:flex;align-items:center;gap:8px;margin:14px 0 4px;padding:11px 12px;border-radius:14px;background:linear-gradient(135deg,rgba(37,99,235,.08),rgba(219,39,119,.06));font-size:12.5px;font-weight:600;color:var(--sub)}" +
      ".steps span{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}" +
      ".steps b{display:inline-flex;align-items:center;justify-content:center;width:19px;height:19px;border-radius:50%;color:#fff;font-size:11px;background:linear-gradient(135deg,var(--accent),var(--accent2))}" +
      ".steps i{flex:1;height:1px;background:var(--line)}" +
      ".label{display:flex;align-items:center;gap:7px;font-size:13px;font-weight:700;color:var(--text);margin:18px 0 8px}" +
      ".label em{font-style:normal;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:6px;font-size:11px;font-weight:800;color:var(--accent2);background:rgba(124,58,237,.12)}" +
      "input,textarea,select{border-radius:14px;padding:14px;font-size:15.5px}" +
      ".chips{gap:8px;padding:4px 0 2px}" +
      ".chip{display:inline-flex;align-items:center;gap:7px;padding:10px 14px;font-family:inherit;font-size:14.5px;font-weight:600;line-height:1;border-radius:999px;border:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.65),rgba(255,255,255,0)),var(--field);color:var(--text);cursor:pointer;box-shadow:0 3px 10px rgba(30,41,82,.06);transition:transform .15s,box-shadow .15s,background .15s,color .15s,border-color .15s}" +
      "@media(prefers-color-scheme:dark){.chip{background:linear-gradient(180deg,rgba(255,255,255,.07),rgba(255,255,255,0)),var(--field)}}" +
      ".chip-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 3px rgba(37,99,235,.14)}" +
      ".chip:nth-child(2) .chip-dot{background:#4d6bfe;box-shadow:0 0 0 3px rgba(77,107,254,.15)}" +
      ".chip:nth-child(3) .chip-dot{background:#10a37f;box-shadow:0 0 0 3px rgba(16,163,127,.15)}" +
      ".chip:nth-child(4) .chip-dot{background:#f59e0b;box-shadow:0 0 0 3px rgba(245,158,11,.16)}" +
      ".chip:nth-child(5) .chip-dot{background:#111827;box-shadow:0 0 0 3px rgba(17,24,39,.12)}" +
      "@media(prefers-color-scheme:dark){.chip:nth-child(5) .chip-dot{background:#e5e7eb;box-shadow:0 0 0 3px rgba(229,231,235,.16)}}" +
      ".chip:nth-child(6) .chip-dot{background:#64748b;box-shadow:0 0 0 3px rgba(100,116,139,.15)}" +
      ".chip:nth-child(7) .chip-dot{background:#db2777;box-shadow:0 0 0 3px rgba(219,39,119,.15)}" +
      ".chip-check{flex:none;width:0;overflow:hidden;opacity:0;font-size:12px;font-weight:800;transition:width .15s,opacity .15s}" +
      ".chip.on{transform:translateY(-1px);border-color:transparent;color:#fff;background:linear-gradient(135deg,var(--accent),var(--accent2) 62%,#db2777);box-shadow:0 10px 22px rgba(124,58,237,.35)}" +
      ".chip.on .chip-dot{background:#fff;box-shadow:0 0 0 3px rgba(255,255,255,.28)}" +
      ".chip.on .chip-check{width:13px;opacity:1}" +
      ".chip:active{transform:scale(.96)}" +
      ".chip:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(37,99,235,.25),0 8px 20px rgba(124,58,237,.22)}" +
      ".key-row,.model-row{gap:9px}" +
      ".fetch-btn{border-radius:14px;padding:0 15px;font-size:14.5px;background:linear-gradient(135deg,rgba(37,99,235,.10),rgba(124,58,237,.10));border-color:rgba(124,58,237,.25)}" +
      ".combo input{font-weight:650}" +
      ".combo-list{border-radius:16px;padding:7px}" +
      ".combo-opt{border-radius:11px;padding:12px}" +
      ".note{font-size:12.5px}" +
      ".row{margin-top:22px}" +
      ".btn{border-radius:16px;padding:15px 6px;font-size:16.5px;font-weight:750}" +
      ".fold{border-radius:18px;margin-top:10px;background:var(--card)}" +
      ".fold-head{padding:15px 16px;font-size:15.5px;gap:10px}" +
      ".fold-ico{flex:none;width:9px;height:9px;border-radius:3px;background:linear-gradient(135deg,var(--accent),#db2777);box-shadow:0 3px 8px rgba(124,58,237,.4)}" +
      ".fold-title{font-weight:750}" +
      ".fold.open{border-color:rgba(124,58,237,.4)}" +
      ".fold-body.open{padding:14px 16px 16px}" +
      ".card.fold{padding:2px}" +
      ".switch-row{border-radius:16px;padding:13px 15px}" +
      ".switch-grid .switch-row{border-radius:18px;padding:15px}" +
      ".stat{border-radius:16px;padding:15px}" +
      ".history-item{border-radius:18px;padding:14px 15px}" +
      ".hint{border-radius:var(--radius);line-height:1.75}" +
      ".foot{margin-top:14px;letter-spacing:.04em}" +
      "@media(max-width:380px){.steps{font-size:11.5px;gap:5px}.hero{padding-top:44px}h1{font-size:27px}}" +
      "@media(prefers-reduced-motion:reduce){.chip.on{transform:none}}" +
      /* ===== 模型配置区紧凑化：说明一行、chips 两行、输入框变矮、间距收紧 ===== */
      ".card.core{padding:16px 14px}" +
      ".core-head h2{font-size:17px}" +
      ".steps{margin:10px 0 2px;padding:7px 10px;border-radius:11px;font-size:12px}" +
      ".steps b{width:17px;height:17px}" +
      ".card.core>.label{margin:12px 0 6px;font-size:12.5px}" +
      ".card.core .chips{display:flex;flex-wrap:wrap;gap:6px;padding:0}" +
      ".card.core .chip{flex:1 1 calc(25% - 5px)}" +
      ".card.core .chip{justify-content:center;min-width:0;padding:7px 2px;font-size:12.5px;gap:4px;box-shadow:none}" +
      ".card.core .chip-dot{width:6px;height:6px;box-shadow:none}" +
      ".card.core .chip-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".card.core .chip-check{font-size:11px}.card.core .chip.on .chip-check{width:11px}" +
      ".card.core .chip.on{transform:none;box-shadow:0 5px 14px rgba(124,58,237,.30)}" +
      ".card.core>input,.card.core .key-row input,.card.core .model-row input{padding:10px 12px;min-height:42px;border-radius:11px;font-size:15px}" +
      ".card.core .model-row input{padding-right:38px}" +
      ".card.core .key-row,.card.core .model-row{gap:8px}" +
      ".card.core .fetch-btn{padding:0 12px;border-radius:11px;font-size:14px}" +
      ".card.core .combo-btn{width:32px;height:32px;right:4px}" +
      ".card.core .clear-key{margin:4px 0 0;font-size:12.5px}" +
      ".card.core .clear-key label{padding:3px 0;min-height:26px}" +
      ".card.core .clear-key input[type=checkbox]{width:18px;height:18px;margin-right:7px}" +
      ".card.core .model-note{margin:6px 0 0;font-size:12px;line-height:1.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".card.core .fold{margin-top:10px}" +
      "@media(max-width:380px){.card.core .chip{font-size:12px}.card.core .chip-dot{display:none}}";

    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>SiriBox</title><style>' + css + "</style></head><body>" +
      '<div class="hero"><div class="hero-in"><div class="logo">' + '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true">' + '<path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2z" fill="#fff"/>' + '<circle cx="19" cy="18" r="2" fill="rgba(255,255,255,.85)"/></svg></div><div><h1>Siri 大模型</h1>' +
      '<p class="sub">国行 Siri 换成你自己的模型 · 配置只存本机</p>' +
      '<div class="hero-pill"><span class="dot"></span>' + esc(preset[1]) + ' · ' + esc(model) + '</div></div></div></div>' +
      '<div class="toast-wrap" id="toastWrap" aria-live="polite"></div>' +
      '<div class="wrap">' +
      '<form id="f" method="POST" action="/siri-box/save">' +
      '<input type="hidden" name="_token" id="_token" value="' + panelToken() + '">' +
      '<div class="card core"><div class="core-head"><h2>模型配置</h2><span class="core-badge">核心</span></div>' +
      '<div class="steps"><span><b>1</b>选服务商</span><i></i><span><b>2</b>填 Key 测试</span><i></i><span><b>3</b>选模型保存</span></div>' +
      '<div class="label">服务商预设</div><div class="chips" id="providerChips" role="group" aria-label="服务商预设">' + chips + "</div>" +
      '<input type="hidden" name="provider" id="provider" value="' + esc(cur) + '">' +
      '<div class="label"><em>1</em>接口地址 endpoint</div>' +
      '<input name="endpoint" id="endpoint" value="' + esc(s.endpoint || preset[2]) + '" placeholder="https://.../v1/chat/completions" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<div class="label"><em>2</em>API Key</div>' +
      '<div class="key-row"><input name="key" id="key" type="password" value="" placeholder="' + (s.key ? "已保存（" + esc(s.key.slice(0, 4)) + "…" + esc(s.key.slice(-4)) + "），留空不改" : "sk-... / AIzaSy...") + '" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<button type="button" class="fetch-btn" id="test">测试连接</button></div>' +
      (s.key ? '<p class="note clear-key"><label><input type="checkbox" name="clearKey" value="on">清除已保存的 Key</label></p>' : "") +
      '<div class="label"><em>3</em>模型</div>' +
      '<div class="model-row"><div class="combo" id="modelCombo">' +
      '<input name="model" id="model" value="' + esc(model) + '" placeholder="拉取后选择，或直接输入" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">' +
      '<button type="button" class="combo-btn" id="modelComboBtn" aria-label="展开模型列表"></button>' +
      '<div class="combo-list" id="modelList"></div></div>' +
      '<button type="button" class="fetch-btn" id="models">拉取模型</button></div>' +
      '<p class="note model-note">拉取后点箭头选择，也可直接手动输入。</p>' +
      '<div class="fold" id="promptFold"><button type="button" class="fold-head" id="promptToggle" aria-expanded="false" aria-controls="promptBody"><span class="fold-ico"></span><span class="fold-title">提示词设置（可选）</span><span class="fold-hint" id="promptHint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="promptBody">' +
      '<div class="label">系统提示词（可选）</div>' +
      '<textarea name="system" rows="3" placeholder="你是 Siri，回答简洁口语化，适合语音播报">' + esc(s.system) + "</textarea>" +
      '<p class="note"><b>提示：</b>此提示词仅在 Siri 对话问答中生效；写作工具（改写 / 校对 / 总结）与视觉识别将继续保持专业严谨模式。建议在提示词中加上「避免使用动作括号和繁杂排版」，以确保 Siri 语音自然朗读不尴尬。</p>' +
      '<div class="label">写作工具提示词（可选）</div>' +
      '<textarea name="composePrompt" rows="2" placeholder="留空用内置：直接给成品，信息不够用【】标出">' + esc(s.composePrompt) + "</textarea>" +
      '<div class="label">视觉智能提示词（可选）</div>' +
      '<textarea name="visionPrompt" rows="2" placeholder="留空用内置：说明图里是什么，有文字读出来并翻译">' + esc(s.visionPrompt) + "</textarea>" +
      '</div></div>' +
      '<div class="fold" id="takeoverFold"><button type="button" class="fold-head" aria-expanded="false" aria-controls="takeoverBody"><span class="fold-ico"></span><span class="fold-title">接管开关</span><span class="fold-hint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="takeoverBody">' +
      '<div class="switch-grid">' +
      sw("enableChat", "Siri 对话", "关掉后 Siri 问答原样交给官方千问", s.enableChat) +
      sw("enableCompose", "写作工具「撰写」", "关掉后撰写原样交给官方千问", s.enableCompose) +
      sw("enableVision", "视觉智能", "关掉后相机识图原样交给官方千问", s.enableVision) +
      sw("enableAccount", "设置页账号名", "把千问账号名显示成「模型名 · 余额」（余额仅 DeepSeek）", s.enableAccount) +
      '</div></div></div>' +
      '<div class="fold" id="imageSearchFold"><button type="button" class="fold-head" aria-expanded="false" aria-controls="imageSearchBody"><span class="fold-ico"></span><span class="fold-title">画图与联网搜索</span><span class="fold-hint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="imageSearchBody">' +
      sw("enableImage", "Siri 画图", "说「画一张…」时调用图片生成接口（OpenAI 兼容 images/generations）", s.enableImage === true) +
      sw("enableImageEdit", "Siri 改图", "带照片说「把这张图改成…」，或生成后说「把上一张图改成…」，调用 images/edits", s.enableImageEdit === true) +
      '<div class="label">画图模型</div>' +
      '<input name="imageModel" value="' + esc(s.imageModel || "") + '" placeholder="gpt-image-1（留空用默认）" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<div class="label">画图超时（秒）</div>' +
      '<input name="timeoutImage" type="number" inputmode="numeric" min="5" max="120" value="' + clampNum(s.timeoutImage, 60, 5, 120) + '">' +
      sw("enableSearch", "联网搜索", "回答带来源；Gemini 用原生 grounding，OpenAI 用 Responses web_search，其他接口自动走普通对话", s.enableSearch === true) +
      sw("enableSourceCards", "来源卡片", "联网回答附来源卡片结构（annotations + sources），正文末尾仍保留链接兜底", s.enableSourceCards !== false) +
      '<div class="label">联网搜索方式</div>' +
      '<div class="select-wrap"><select name="searchMode">' + opts([
        ["auto", "auto（按接口自动识别）"],
        ["gemini", "Gemini 原生 grounding"],
        ["openai", "OpenAI Responses web_search"],
        ["off", "off（关闭）"]
      ], searchMode) + "</select></div>" +
      '</div></div>' +
      '<div class="fold" id="behaviorFold"><button type="button" class="fold-head" aria-expanded="false" aria-controls="behaviorBody"><span class="fold-ico"></span><span class="fold-title">行为与回退</span><span class="fold-hint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="behaviorBody">' +
      '<div class="label">模型识图能力</div>' +
      '<div class="select-wrap"><select name="canVision">' + opts([
        ["auto", "auto（自动判断）"],
        ["yes", "能识图"],
        ["no", "不能识图（视觉智能不发上游）"]
      ], canVision) + "</select></div>" +
      '<div class="label">系统通知策略</div>' +
      '<div class="select-wrap"><select name="notify">' + opts([
        ["error", "error（仅报错与官方回退时通知）"],
        ["all", "all（每次对话都通知）"],
        ["none", "none（不通知）"]
      ], notify) + "</select></div>" +
      '<div class="switch-row"><div class="switch-txt"><div class="t">官方千问回退 (Official Fallback)</div>' +
      '<div class="d">上游模型超时或出错时，自动放行官方千问回包保证功能可用</div></div>' +
      '<label class="switch"><input type="checkbox" name="fallback" value="on"' + (fallback ? " checked" : "") + '><span class="track"></span></label></div>' +
      '<div class="label">真千问直通触发词</div>' +
      '<input name="passthroughTriggers" value="' + esc(passthroughTriggers) + '" placeholder="问真千问,让真千问" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<p class="note"><b>想问官方千问时</b>，以触发词开头提问即可，如「问真千问，今天天气怎么样」。触发词会被去掉，问题原样发给官方千问，不走上方配置的模型，也不计入本地用量。多个触发词用逗号分隔，留空关闭直通。</p>' +
      '</div></div>' +
      '<div class="fold" id="timeoutFold"><button type="button" class="fold-head" aria-expanded="false" aria-controls="timeoutBody"><span class="fold-ico"></span><span class="fold-title">场景等待超时设置（秒）</span><span class="fold-hint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="timeoutBody">' +
      '<div class="grid3">' +
      '<div><div class="label">Siri 问答</div><input name="timeoutSiri" type="number" inputmode="numeric" min="1" max="60" value="' + timeoutSiri + '"></div>' +
      '<div><div class="label">写作工具</div><input name="timeoutWriting" type="number" inputmode="numeric" min="1" max="60" value="' + timeoutWriting + '"></div>' +
      '<div><div class="label">视觉相机</div><input name="timeoutVision" type="number" inputmode="numeric" min="1" max="60" value="' + timeoutVision + '"></div>' +
      "</div>" +
      '<p class="note">超过等待时间仍未拿到上游回复时，按上方回退开关处理：开则放行官方千问，关则由 Siri 念出失败原因。Siri 场景等待窗口较短，建议选首字延迟低的模型。</p>' +
      '</div></div>' +
      '<div class="fold" id="advancedFold"><button type="button" class="fold-head" aria-expanded="false" aria-controls="advancedBody"><span class="fold-ico"></span><span class="fold-title">高级生成参数</span><span class="fold-hint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="advancedBody">' +
      '<div class="grid2">' +
      '<div><div class="label">思考强度 (reasoning_effort)</div>' +
      '<div class="select-wrap"><select name="reasoningEffort">' + opts([
        ["omit", "omit（不发送）"],
        ["minimal", "minimal（极低）"],
        ["low", "low（轻度思考 · 默认）"],
        ["medium", "medium（中度思考）"],
        ["high", "high（深度思考）"],
        ["xhigh", "xhigh（最高强度）"]
      ], reasoningEffort) + "</select></div></div>" +
      '<div><div class="label">最大输出 Token (max_tokens)</div>' +
      '<input name="maxTokens" type="number" inputmode="numeric" min="0" max="100000" value="' + maxTokens + '"></div>' +
      "</div>" +
      '<div class="label">Token 上限字段 (max_tokens_param)</div>' +
      '<div class="select-wrap"><select name="maxTokensParam">' + opts([
        ["auto", "auto（自动识别 · 推荐）"],
        ["max_tokens", "max_tokens（传统字段）"],
        ["max_completion_tokens", "max_completion_tokens（新字段）"],
        ["none", "none（不发送上限）"],
        ["omit", "omit（省略该字段）"]
      ], maxTokensParam) + "</select></div>" +
      '<p class="note"><b>提示：</b>auto 会自动为 OpenAI GPT-5 / o1 / o3 / o4 系列改发 max_completion_tokens（并省略固定 temperature），中转别名报 400 时也会自动兼容重试。思考模型（如 OpenAI o / GPT-5 系列、deepseek-flash）的 Token 上限同时包含思考链与正文；若开启思考模式建议调大至 1024~2048，Siri 场景建议设为 none 或 omit 以降低超时风险。最大输出填 0 表示不发送上限。</p>' +
      '</div></div>' +
      '<div class="fold" id="customProviderFold"><button type="button" class="fold-head" aria-expanded="false" aria-controls="customProviderBody"><span class="fold-ico"></span><span class="fold-title">自定义服务商高级选项</span><span class="fold-hint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="customProviderBody">' +
      '<div class="label">额外请求头（一行一个「名称: 值」，可选）</div>' +
      '<textarea name="extraHeaders" rows="2" placeholder="HTTP-Referer: https://example.com" autocapitalize="off" autocorrect="off" spellcheck="false">' + esc(s.extraHeaders) + "</textarea>" +
      '<div class="label">额外请求体参数（JSON 对象，可选）</div>' +
      '<textarea name="extraBody" rows="2" placeholder="{&quot;enable_thinking&quot;: false}" autocapitalize="off" autocorrect="off" spellcheck="false">' + esc(s.extraBody) + "</textarea>" +
      '<p class="note">额外请求体合并进每次对话请求，同名字段以这里为准；写在这里的认证头优先于程序自带的。</p>' +
      '</div></div>' +
      '<div class="row"><button type="submit" class="btn primary">保存配置 ✓</button></div></div></form>' +
      historyCard() +
      usageCard() +
      '<div class="card hint"><b>用法</b>：保存后对 Siri 说「问千问，你是什么模型」走配置模型；说「问真千问，今天天气怎么样」直通官方千问。<br>' +
      "<b>注意</b>：问题会同时发给千问和你配置的模型；Key 只存在本机代理工具里，不用时关掉模块。</div>" +
      '<div class="card fold fold-card" id="maintenanceFold"><button type="button" class="fold-head" aria-expanded="false" aria-controls="maintenanceBody"><span class="fold-ico"></span><span class="fold-title">维护</span><span class="fold-hint">点击展开</span><span class="fold-chev">▾</span></button>' +
      '<div class="fold-body" id="maintenanceBody"><p class="desc">重置会清掉面板保存的全部配置（Key、模型、开关），用量统计和最近对话不受影响；聊天记录请在上方单独清空。</p>' +
      '<div class="row"><button type="button" class="btn" id="configReset">重置配置</button></div></div></div>' +
      '<div class="foot">SiriBox · 开源 MIT · 配置只存本机</div></div>' +
      "<script>" +
      "var providerChips=document.querySelectorAll('#providerChips .chip');" +
      "var modelInput=document.getElementById('model');" +
      "var comboList=document.getElementById('modelList');" +
      "var modelOptions=modelInput.value?[modelInput.value]:[];" +
      "function renderCombo(){" +
      "comboList.innerHTML='';" +
      "if(!modelOptions.length){var e=document.createElement('div');e.className='combo-empty';" +
      "e.textContent='还没有模型列表，先点右侧「拉取模型」';comboList.appendChild(e);return;}" +
      "modelOptions.forEach(function(id){" +
      "var o=document.createElement('div');" +
      "o.className='combo-opt'+(id===modelInput.value?' sel':'');" +
      "var tick=document.createElement('span');tick.className='tick';tick.textContent='✓';" +
      "var lab=document.createElement('span');lab.textContent=id;" +
      "o.appendChild(tick);o.appendChild(lab);" +
      "o.onclick=function(){setModel(id);comboList.classList.remove('open');};" +
      "comboList.appendChild(o);});" +
      "var selEl=comboList.querySelector('.combo-opt.sel');" +
      "if(selEl)selEl.scrollIntoView({block:'nearest'});}" +
      "function setModel(v){modelInput.value=v;" +
      "if(v&&modelOptions.indexOf(v)<0)modelOptions.unshift(v);" +
      "renderCombo();}" +
      "document.getElementById('modelComboBtn').onclick=function(ev){ev.stopPropagation();" +
      "renderCombo();comboList.classList.toggle('open');};" +
      "modelInput.addEventListener('focus',function(){renderCombo();comboList.classList.add('open');});" +
      "modelInput.addEventListener('input',function(){renderCombo();});" +
      "document.addEventListener('click',function(ev){" +
      "if(!document.getElementById('modelCombo').contains(ev.target))comboList.classList.remove('open');});" +
      "renderCombo();" +
      "document.querySelectorAll('.fold-head').forEach(function(head){head.onclick=function(){" +
      "var fold=head.parentNode;var b=fold.querySelector('.fold-body');var open=b.classList.toggle('open');" +
      "fold.classList.toggle('open',open);head.setAttribute('aria-expanded',open?'true':'false');" +
      "var hint=head.querySelector('.fold-hint');if(hint)hint.textContent=open?'点击合上':'点击展开';};});" +
      "providerChips.forEach(function(chip){chip.onclick=function(){" +
      "providerChips.forEach(function(c){var on=c===chip;c.classList.toggle('on',on);c.setAttribute('aria-pressed',on?'true':'false');});" +
      "document.getElementById('provider').value=chip.dataset.v;" +
      "if(chip.dataset.e)document.getElementById('endpoint').value=chip.dataset.e;" +
      "if(chip.dataset.m)setModel(chip.dataset.m);};});" +
      "var toastTimer=null;" +
      "function tipMsg(ok,msg,ms){var wrap=document.getElementById('toastWrap');" +
      "wrap.innerHTML='';var t=document.createElement('div');" +
      "t.className='toast'+(ok?'':' err');t.textContent=msg;" +
      "t.onclick=function(){hideToast();};wrap.appendChild(t);" +
      "requestAnimationFrame(function(){requestAnimationFrame(function(){t.classList.add('show');});});" +
      "clearTimeout(toastTimer);" +
      "var dur=(ms===undefined)?(ok?2600:4200):ms;" +
      "if(dur>0)toastTimer=setTimeout(hideToast,dur);}" +
      "function hideToast(){var t=document.querySelector('#toastWrap .toast');if(!t)return;" +
      "t.classList.remove('show');setTimeout(function(){if(t.parentNode)t.parentNode.removeChild(t);},260);}" +
      "var initialMsg=" + JSON.stringify(msg || "").replace(/</g, "\\u003c") + ";" +
      "if(initialMsg)tipMsg(true,initialMsg,3200);" +
      "document.getElementById('test').onclick=function(){tipMsg(true,'测试中…',0);" +
      "var body=new URLSearchParams(new FormData(document.getElementById('f'))).toString();" +
      "fetch('/siri-box/test',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:body})" +
      ".then(function(r){return r.json()}).then(function(j){tipMsg(j.ok,j.msg);})" +
      ".catch(function(e){tipMsg(false,'测试失败：'+e);});};" +
      "document.getElementById('models').onclick=function(){tipMsg(true,'拉取中…',0);" +
      "var body=new URLSearchParams(new FormData(document.getElementById('f'))).toString();" +
      "fetch('/siri-box/models',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:body})" +
      ".then(function(r){return r.json()}).then(function(j){tipMsg(j.ok,j.msg);" +
      "if(j.ok&&j.models&&j.models.length){modelOptions=j.models.slice();" +
      "if(modelInput.value&&modelOptions.indexOf(modelInput.value)<0)modelOptions.unshift(modelInput.value);" +
      "renderCombo();comboList.classList.add('open');}})" +
      ".catch(function(e){tipMsg(false,'拉取失败：'+e);});};" +
      "document.getElementById('usageReset').onclick=function(){" +
      "if(!confirm('清零全部用量统计？'))return;" +
      "fetch('/siri-box/usage/reset',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'_token='+encodeURIComponent(document.getElementById('_token').value)}).then(function(r){return r.json()})" +
      ".then(function(j){tipMsg(j.ok,j.msg);setTimeout(function(){location.reload();},900);})" +
      ".catch(function(e){tipMsg(false,'清零失败：'+e);});};" +
      "document.getElementById('historyReset').onclick=function(){" +
      "if(!confirm('清空最近 10 条聊天记录？'))return;" +
      "fetch('/siri-box/history/reset',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'_token='+encodeURIComponent(document.getElementById('_token').value)})" +
      ".then(function(r){return r.json()}).then(function(j){tipMsg(j.ok,j.msg);setTimeout(function(){location.reload();},900);})" +
      ".catch(function(e){tipMsg(false,'清空失败：'+e);});};" +
      "document.getElementById('configReset').onclick=function(){" +
      "if(!confirm('重置全部配置？Key 也会清掉。'))return;" +
      "fetch('/siri-box/reset',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'_token='+encodeURIComponent(document.getElementById('_token').value)}).then(function(r){return r.json()})" +
      ".then(function(j){tipMsg(j.ok,j.msg);setTimeout(function(){location.reload();},900);})" +
      ".catch(function(e){tipMsg(false,'重置失败：'+e);});};" +
      "</script></body></html>";
  }
  return done(200, "text/html; charset=utf-8", page(""));
})();
