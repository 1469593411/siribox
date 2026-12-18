// SiriBox 设置面板（开源 MIT，SAIR 风格 UI，无框架无外部资源）
// 入口：http://siri.box或 iOS 设置 > 千问 > 反馈与申诉。
// 配置存持久化键 SiriBoxSettings。
(function () {
  var KEY = "SiriBoxSettings";
  var UKEY = "SiriBoxUsage";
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
    return '<div class="card"><h2>本地用量统计</h2><p class="desc">只统计经 SiriBox 的对话，存本机。花费按内置单价表估算，不是官方账单，查不到真实余额。</p>' +
      '<div class="stats">' + block("今日", u.today) + block("累计", u.total) + "</div>" +
      (rows ? '<div class="label">按模型（累计）</div>' + rows : '<p class="desc">暂无记录，问一次 Siri 后这里会出现。</p>') +
      '<div class="row"><button type="button" class="btn" id="usageReset">清零统计</button></div></div>';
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
    ["custom", "自定义 / 中转", "", ""]
  ];
  function read() { try { return JSON.parse($persistentStore.read(KEY) || "{}") || {}; } catch (e) { return {}; } }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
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
    return u + "/chat/completions";
  }

  if (isRoute("test") && (req.method || "").toUpperCase() === "POST") {
    var f = parseForm(req.body);
    var target = chatUrl(f.endpoint);
    if (!target || !f.key || !f.model) return done(200, "application/json", JSON.stringify({ ok: false, msg: "endpoint / Key / 模型名都要填" }));
    $httpClient.post({
      url: target, timeout: 20,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + f.key },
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
    var base = String(mf.endpoint || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
    if (!base || !mf.key) return done(200, "application/json", JSON.stringify({ ok: false, msg: "先填 endpoint 和 Key" }));
    $httpClient.get({
      url: base + "/models", timeout: 20,
      headers: { Authorization: "Bearer " + mf.key }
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
      done(200, "application/json", JSON.stringify({ ok: true, models: ids, msg: "共 " + ids.length + " 个模型，在下拉框里选" }));
    });
    return;
  }

  if (isRoute("usage/reset") && (req.method || "").toUpperCase() === "POST") {
    $persistentStore.write("{}", UKEY);
    return done(200, "application/json", JSON.stringify({ ok: true, msg: "用量统计已清零" }));
  }

  if (isRoute("save") && (req.method || "").toUpperCase() === "POST") {
    var s = parseForm(req.body);
    $persistentStore.write(JSON.stringify({
      provider: s.provider || "gemini", endpoint: (s.endpoint || "").trim(),
      key: (s.key || "").trim(), model: (s.model || "").trim(),
      system: (s.system || "").trim()
    }), KEY);
    return done(200, "text/html; charset=utf-8", page("已保存，对 Siri 说「问千问，你是什么模型」验证"));
  }

  function page(msg) {
    var s = read();
    var cur = s.provider || "gemini";
    var chips = PRESETS.map(function (p) {
      return '<button type="button" class="chip' + (cur === p[0] ? " on" : "") + '" data-p="' + p[0] + '" data-e="' + esc(p[2]) + '" data-m="' + esc(p[3]) + '">' + p[1] + "</button>";
    }).join("");
    var preset = PRESETS.filter(function (p) { return p[0] === cur; })[0] || PRESETS[0];
    var model = s.model || preset[3];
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
      "textarea{resize:vertical;font-family:inherit}" +
      ".select-wrap{position:relative}.select-wrap:after{content:'';position:absolute;right:16px;top:50%;width:9px;height:9px;border-right:2px solid var(--sub);border-bottom:2px solid var(--sub);transform:translateY(-70%) rotate(45deg);pointer-events:none}" +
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
      ".foot{text-align:center;color:var(--sub);font-size:12px;margin-top:6px}";
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>SiriBox</title><style>' + css + "</style></head><body>" +
      '<div class="hero"><div class="hero-in"><div class="logo">S</div><div><h1>Siri 大模型</h1>' +
      '<p class="sub">国行 Siri 换成你自己的模型<br>配置只存在本机 · siri.box</p></div></div></div>' +
      '<div class="toast-wrap" id="toastWrap" aria-live="polite"></div>' +
      '<div class="wrap">' +
      '<form id="f" method="POST" action="/siri-box/save">' +
      '<div class="card"><h2>模型配置</h2><p class="desc">选服务商预设自动填接口，再填 Key，拉取模型后在下拉框里选。</p>' +
      '<div class="label">服务商预设</div><div class="chips">' + chips + "</div>" +
      '<input type="hidden" name="provider" id="provider" value="' + esc(cur) + '">' +
      '<div class="label">接口地址 endpoint（OpenAI 兼容）</div>' +
      '<input name="endpoint" id="endpoint" value="' + esc(s.endpoint || preset[2]) + '" placeholder="https://.../v1/chat/completions" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<div class="label">API Key</div>' +
      '<input name="key" id="key" type="password" value="' + esc(s.key) + '" placeholder="sk-... / AIzaSy..." autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<div class="label">模型（下拉选择）</div>' +
      '<div class="select-wrap"><select id="modelSelect">' +
      '<option value="">先点下方「拉取模型」，再在这里选</option>' +
      (model ? '<option value="' + esc(model) + '" selected>' + esc(model) + "</option>" : "") +
      "</select></div>" +
      '<div class="label">模型名（可手动输入）</div>' +
      '<input name="model" id="model" value="' + esc(model) + '" placeholder="gemini-helium" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<div class="label">系统提示词（可选）</div>' +
      '<textarea name="system" rows="2" placeholder="你是 Siri，回答简洁口语化">' + esc(s.system) + "</textarea>" +
      '<div class="row"><button type="button" class="btn" id="models">拉取模型</button>' +
      '<button type="button" class="btn" id="test">测试连接</button>' +
      '<button type="submit" class="btn primary">保存配置</button></div></div></form>' +
      usageCard() +
      '<div class="card hint"><b>用法</b>：保存后对 Siri 说「问千问，你是什么模型」。<br>' +
      "<b>注意</b>：问题会同时发给千问和你配置的模型；Key 只存在本机代理工具里，不用时关掉模块。</div>" +
      '<div class="foot">SiriBox · 开源 MIT · 配置只存本机</div></div>' +
      "<script>" +
      "var chips=document.querySelectorAll('.chip');" +
      "var sel=document.getElementById('modelSelect');var modelInput=document.getElementById('model');" +
      "function setModel(v){modelInput.value=v;var found=false;" +
      "for(var i=0;i<sel.options.length;i++){if(sel.options[i].value===v){sel.selectedIndex=i;found=true;break;}}" +
      "if(!found&&v){var o=document.createElement('option');o.value=v;o.textContent=v;sel.appendChild(o);sel.value=v;}}" +
      "sel.onchange=function(){if(sel.value)modelInput.value=sel.value;};" +
      "modelInput.oninput=function(){for(var i=0;i<sel.options.length;i++){if(sel.options[i].value===modelInput.value){sel.selectedIndex=i;return;}}sel.selectedIndex=0;};" +
      "chips.forEach(function(c){c.onclick=function(){chips.forEach(function(x){x.classList.remove('on')});c.classList.add('on');" +
      "document.getElementById('provider').value=c.dataset.p;" +
      "if(c.dataset.e)document.getElementById('endpoint').value=c.dataset.e;" +
      "if(c.dataset.m)setModel(c.dataset.m);}});" +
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
      "if(j.ok&&j.models&&j.models.length){sel.innerHTML='<option value=\"\">请选择模型（共 '+j.models.length+' 个）</option>';" +
      "j.models.forEach(function(id){var o=document.createElement('option');o.value=id;o.textContent=id;sel.appendChild(o);});" +
      "setModel(modelInput.value);}})" +
      ".catch(function(e){tipMsg(false,'拉取失败：'+e);});};" +
      "document.getElementById('usageReset').onclick=function(){" +
      "if(!confirm('清零全部用量统计？'))return;" +
      "fetch('/siri-box/usage/reset',{method:'POST'}).then(function(r){return r.json()})" +
      ".then(function(j){tipMsg(j.ok,j.msg);setTimeout(function(){location.reload();},900);})" +
      ".catch(function(e){tipMsg(false,'清零失败：'+e);});};" +
      "</script></body></html>";
  }
  return done(200, "text/html; charset=utf-8", page(""));
})();
