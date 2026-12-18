// SiriBox 对话脚本（开源 MIT）：拦截千问 Siri 请求，转发到用户配置的 OpenAI 兼容模型，
// 按千问 SSE 格式返回。配置读持久化键 SiriBoxSettings。
(function () {
  var KEY = "SiriBoxSettings";
  var UKEY = "SiriBoxUsage";
  var req = typeof $request !== "undefined" ? $request : {};
  var finished = false;
  function finish(payload) { if (!finished) { finished = true; $done(payload); } }
  function read() { try { return JSON.parse($persistentStore.read(KEY) || "{}") || {}; } catch (e) { return {}; } }
  function chatUrl(endpoint) {
    var u = String(endpoint || "").trim().replace(/\/+$/, "");
    if (!u) return "";
    return /\/chat\/completions$/i.test(u) ? u : u + "/chat/completions";
  }
  function clampNum(v, def, lo, hi) {
    var n = parseInt(v, 10);
    if (isNaN(n)) n = def;
    return Math.max(lo, Math.min(hi, n));
  }
  function pick(v, list, def) { return list.indexOf(v) >= 0 ? v : def; }
  // 真千问直通触发词：未配置时用默认两个，面板里清空则关闭直通
  function triggerList(v) {
    if (v === undefined) v = "问真千问,让真千问";
    var arr = Array.isArray(v) ? v : String(v || "").split(/[,，、\n]/);
    var out = [];
    arr.forEach(function (t) {
      t = String(t || "").trim();
      if (t && t.length <= 30 && out.indexOf(t) < 0 && out.length < 10) out.push(t);
    });
    return out;
  }
  // 归一化面板配置，旧版配置缺字段时用默认值
  function settings(cfg) {
    return {
      passthroughTriggers: triggerList(cfg.passthroughTriggers),
      notify: pick(cfg.notify, ["error", "all", "none"], "error"),
      fallback: cfg.fallback === undefined ? true : !!cfg.fallback,
      timeoutSiri: clampNum(cfg.timeoutSiri, 7, 1, 60),
      timeoutWriting: clampNum(cfg.timeoutWriting, 15, 1, 60),
      timeoutVision: clampNum(cfg.timeoutVision, 10, 1, 60),
      reasoningEffort: pick(cfg.reasoningEffort, ["omit", "minimal", "low", "medium", "high", "xhigh"], "low"),
      maxTokens: clampNum(cfg.maxTokens, 400, 0, 100000),
      maxTokensParam: pick(cfg.maxTokensParam, ["auto", "max_tokens", "max_completion_tokens", "none", "omit"], "auto")
    };
  }
  function notify(cfg, kind, title, body) {
    // kind: "error" | "ok"；error 策略只报错误/回退，all 全报，none 不报
    if (cfg.notify === "none") return;
    if (cfg.notify === "error" && kind !== "error") return;
    try {
      if (typeof $notification !== "undefined" && $notification.post) {
        $notification.post("SiriBox", title, String(body || "").slice(0, 200));
      }
    } catch (e) {}
  }
  // 场景识别：带图片 -> 视觉；元数据/结构提示写作 -> 写作工具；其余 Siri 问答
  function detectScene(body, msgs) {
    var hasImage = msgs.some(function (m) {
      return Array.isArray(m.content) && m.content.some(function (p) { return p.type === "image_url"; });
    });
    if (hasImage) return "vision";
    var meta = "";
    ["scene", "source", "app", "feature", "mode", "type", "client", "metadata", "extra"].forEach(function (k) {
      if (body && body[k] != null) meta += " " + (typeof body[k] === "string" ? body[k] : JSON.stringify(body[k]));
    });
    if (/vision|camera|visual|image/i.test(meta)) return "vision";
    if (/writ|rewrite|proofread|summar|refin|compose|editor/i.test(meta)) return "writing";
    return "siri";
  }
  function timeoutOf(cfg, scene) {
    return scene === "vision" ? cfg.timeoutVision : scene === "writing" ? cfg.timeoutWriting : cfg.timeoutSiri;
  }
  // 组装上游请求体：reasoning_effort + Token 上限字段（auto 按模型识别）
  function buildPayload(cfg, model, msgs, variant) {
    var payload = { model: model, messages: msgs };
    if (cfg.reasoningEffort !== "omit" && variant !== "bare") payload.reasoning_effort = cfg.reasoningEffort;
    var param = cfg.maxTokensParam;
    if (param === "auto") {
      param = /(^|\/)(gpt-5|o1|o3|o4)([-.]|$)/i.test(model) ? "max_completion_tokens" : "max_tokens";
    }
    if (variant === "swap") param = param === "max_completion_tokens" ? "max_tokens" : "max_completion_tokens";
    if (cfg.maxTokens > 0 && param !== "none" && param !== "omit" && variant !== "bare") payload[param] = cfg.maxTokens;
    return payload;
  }
  function hex(n) { var s = ""; for (var i = 0; i < n; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)]; return s; }
  function uuid() { return hex(8) + "-" + hex(4) + "-4" + hex(3) + "-" + "89ab"[Math.floor(Math.random() * 4)] + hex(3) + "-" + hex(12); }

  // 去掉唤起词：「嘿 Siri」「问千问」「让千问」等，只处理开头
  function clean(text) {
    var t = String(text || "").replace(/^\s*(嘿|hey|hi)\s*siri[,，、\s]*/i, "");
    t = t.replace(/^(帮我|帮忙|麻烦|请|替我|给我|你)?(去|来)?(问问|问一下|问下|问|请教|询问|告诉|让|叫|请|用|找|跟|对)\s*(通义千问|千问|Qwen)(大模型)?(一下|下|吧|呀|啊)?[,，、:：\s]*(帮我|给我|替我|来|去)?\s*/i, "");
    t = t.replace(/^(通义千问|千问|Qwen)(大模型)?([,，、:：]\s*|(帮我|帮忙|给我|替我)\s*[,，、:：]?\s*)/i, "");
    return t.trim() || String(text || "").trim();
  }
  // 真千问直通：prompt 以触发词开头时命中，返回去掉触发词后的问题
  function matchPassthrough(text, triggers) {
    var t = String(text || "")
      .replace(/^\s*(嘿|hey|hi)\s*siri[,，、\s]*/i, "")
      .replace(/^[\s,，、:：]+/, "");
    var sorted = triggers.slice().sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < sorted.length; i++) {
      if (t.indexOf(sorted[i]) !== 0) continue;
      var rest = t.slice(sorted[i].length)
        .replace(/^(一下|下|吧|呀|啊)(?=[,，、:：\s]|$)/, "")
        .replace(/^[,，、:：\s]+/, "");
      return { trigger: sorted[i], text: rest.trim() };
    }
    return null;
  }
  // 只看最新一条用户消息；命中且有正文时就地改写该消息的 prompt
  function passthrough(body, triggers) {
    if (!triggers.length) return null;
    var input = Array.isArray(body && body.input) ? body.input : [];
    for (var i = input.length - 1; i >= 0; i--) {
      var item = input[i];
      if (!item || item.type !== "message" || !item.message) continue;
      if (item.message.role === "assistant") continue;
      var content = item.message.content;
      if (typeof content === "string") {
        var m = matchPassthrough(content, triggers);
        if (m && m.text) item.message.content = m.text;
        return m;
      }
      if (Array.isArray(content)) {
        for (var j = 0; j < content.length; j++) {
          var part = content[j];
          if (!part || typeof part.text !== "string" || !part.text.trim()) continue;
          var hit = matchPassthrough(part.text, triggers);
          if (hit && hit.text) part.text = hit.text;
          return hit;
        }
      }
      return null;
    }
    return null;
  }
  function unwrap(text) {
    if (!/^\s*\{/.test(text)) return text;
    try {
      var j = JSON.parse(text);
      if (typeof j.content === "string" && (Array.isArray(j.suggestions) || typeof j.summary === "string")) return j.content;
      if (typeof j.body === "string" && Array.isArray(j.refinements)) return j.body;
    } catch (e) {}
    return text;
  }
  // 千问 input -> OpenAI messages
  function toMessages(body, system) {
    var msgs = [];
    if (system) msgs.push({ role: "system", content: system });
    var input = Array.isArray(body && body.input) ? body.input : [];
    input.forEach(function (item) {
      if (!item || item.type !== "message" || !item.message) return;
      var role = item.message.role === "assistant" ? "assistant" : "user";
      var content = item.message.content;
      var parts = [];
      (typeof content === "string" ? [{ text: content }] : Array.isArray(content) ? content : []).forEach(function (part) {
        if (part && part.type === "image_url" && part.image_url && typeof part.image_url.url === "string") {
          parts.push({ type: "image_url", image_url: { url: part.image_url.url } });
        } else if (part && typeof part.text === "string" && part.text.trim()) {
          parts.push({ type: "text", text: role === "assistant" ? unwrap(part.text) : clean(part.text) });
        }
      });
      if (!parts.length) return;
      if (parts.length === 1 && parts[0].type === "text") msgs.push({ role: role, content: parts[0].text });
      else msgs.push({ role: role, content: parts });
    });
    return msgs;
  }
  function summaryOf(msgs) {
    for (var i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role !== "user") continue;
      var c = msgs[i].content;
      var t = typeof c === "string" ? c : (c.filter(function (p) { return p.type === "text"; })[0] || {}).text || "";
      if (t) return Array.from(t.split("\n")[0]).slice(0, 20).join("");
    }
    return "对话";
  }
  // 千问 SSE 信封：事件名双重包装 {"<事件名>":载荷,"type":"<事件名>"}
  function frame(name, payload) {
    var o = {}; o[name] = payload; o.type = name;
    return "event: " + name + "\ndata: " + JSON.stringify(o) + "\n\n";
  }
  function sseBody(answer, summary, resumed, sessionId) {
    var now = Math.floor(Date.now() / 1000);
    var sid = sessionId || ("sess_" + uuid());
    var rid = "resp_" + uuid().replace(/-/g, "");
    var cid = "choice_" + uuid();
    var model = "qwenapp-apple-tqa";
    var full = JSON.stringify({ content: answer, suggestions: ["", "", ""], summary: summary });
    var textPart = { text: { annotations: [], value: full }, type: "text" };
    var message = { type: "message", message: { role: "assistant", content: [textPart] } };
    var completed = { output: [message], moderation: [], id: cid, continue_url: "https://oauth2-open.qianwen.com", status: "completed" };
    var out = "";
    if (!resumed) out += frame("session.created", { expires_at: now + 600, expires_after: { seconds: 600, anchor: "last_active_at" }, last_active_at: now, created_at: now, id: sid, object: "session" });
    out += frame("session.response.created", { notices: [], session_id: sid, created_at: now, model: model, id: rid, choices: [], object: "session.response" });
    out += frame("session.response.choices[].added", { index: 0, choice: { output: [], id: cid, continue_url: completed.continue_url, status: "incomplete" } });
    out += frame("session.response.choices[].items[].added", { choice_index: 0, item: { type: "message", message: { role: "assistant", content: [] } }, index: 0 });
    out += frame("session.response.choices[].items[].message.content[].added", { item_index: 0, choice_index: 0, index: 0, content: { text: { annotations: [], value: "" }, type: "text" } });
    var chars = Array.from(full);
    for (var i = 0; i < chars.length; i += 40) {
      out += frame("session.response.choices[].items[].message.content[].text.value.delta",
        { item_index: 0, choice_index: 0, content_index: 0, delta: chars.slice(i, i + 40).join("") });
    }
    out += frame("session.response.choices[].items[].message.content[].text.value.done", { item_index: 0, choice_index: 0, content_index: 0, value: full });
    out += frame("session.response.choices[].items[].message.content[].done", { item_index: 0, choice_index: 0, index: 0, content: textPart });
    out += frame("session.response.choices[].items[].done", { choice_index: 0, item: message, index: 0 });
    out += frame("session.response.choices[].completed", { index: 0, choice: completed });
    out += frame("session.response.choices[].done", { index: 0, choice: completed });
    out += frame("session.response.done", { notices: [], session_id: sid, created_at: now, model: model, id: rid, choices: [completed], object: "session.response" });
    return out;
  }
  // 记录一次用量：上游 usage 的 prompt/completion tokens，按天+总计+模型累计
  function recordUsage(model, usage) {
    try {
      var p = Math.max(0, Math.round((usage && (usage.prompt_tokens != null ? usage.prompt_tokens : usage.input_tokens)) || 0));
      var c = Math.max(0, Math.round((usage && (usage.completion_tokens != null ? usage.completion_tokens : usage.output_tokens)) || 0));
      var u = {};
      try { u = JSON.parse($persistentStore.read(UKEY) || "{}") || {}; } catch (e) {}
      if (!u.total) u.total = { req: 0, p: 0, c: 0, models: {} };
      if (!u.days) u.days = {};
      var d = new Date();
      var day = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
      if (!u.days[day]) u.days[day] = { req: 0, p: 0, c: 0, models: {} };
      [u.total, u.days[day]].forEach(function (bucket) {
        bucket.req += 1; bucket.p += p; bucket.c += c;
        if (!bucket.models) bucket.models = {};
        var m = bucket.models[model] || (bucket.models[model] = { req: 0, p: 0, c: 0 });
        m.req += 1; m.p += p; m.c += c;
      });
      var keys = Object.keys(u.days).sort(); // 只留最近 60 天，防无限膨胀
      while (keys.length > 60) delete u.days[keys.shift()];
      $persistentStore.write(JSON.stringify(u), UKEY);
    } catch (e) {}
  }
  function reply(answer, summary, resumed, sessionId) {
    finish({ response: { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" }, body: sseBody(answer, summary, resumed, sessionId) } });
  }

  var body;
  try { body = JSON.parse(req.body || ""); } catch (e) { return finish({}); } // 不是 Siri 格式，放行给千问
  if (!body || !Array.isArray(body.input)) return finish({});
  var cfg = read();
  var opt = settings(cfg);
  // 真千问直通优先于模型配置：命中触发词就去掉触发词、放行原请求给官方千问，
  // 不走配置模型、不计用量；只说了触发词没正文时原样放行
  var pass = passthrough(body, opt.passthroughTriggers);
  if (pass) {
    notify(opt, "ok", "已直通官方千问", pass.text || pass.trigger);
    return finish(pass.text ? { body: JSON.stringify(body) } : {});
  }
  var resumedMatch = /\/v1\/sessions\/([^/?#]+)\/responses/.exec(req.url || "");
  var resumed = !!resumedMatch, sessionId = resumedMatch ? resumedMatch[1] : "";
  // 先不带系统提示词组消息以判断场景；自定义提示词仅 Siri 对话生效，
  // 写作/视觉用专业严谨默认提示词
  var probe = toMessages(body, "");
  var scene = detectScene(body, probe);
  var system = scene === "siri"
    ? (cfg.system || "你是 Siri 的大模型助手，回答简洁、口语化，适合朗读。")
    : "你是专业严谨的助手，准确、条理清晰地完成改写、校对、总结或图片理解任务。";
  var msgs = toMessages(body, system);
  var summary = summaryOf(msgs);
  var target = chatUrl(cfg.endpoint);
  var waitSec = timeoutOf(opt, scene);
  function fail(reason) {
    if (opt.fallback) {
      notify(opt, "error", "已回退官方千问", reason);
      return finish({}); // 放行原请求给官方千问
    }
    notify(opt, "error", "请求模型失败", reason);
    return reply("请求模型失败：" + reason + "。检查节点、接口地址、Key 和模型名，或在 siri.box 打开官方千问回退。", summary, resumed, sessionId);
  }
  if (!target || !cfg.key || !cfg.model) {
    if (opt.fallback) { notify(opt, "error", "未配置，已回退官方千问", "请打开 siri.box 填好接口地址、API Key 和模型名"); return finish({}); }
    return reply("还没配置好。请打开 siri.box 面板，或到 iOS 设置 > 千问 > 反馈与申诉，填好接口地址、API Key 和模型名并保存。", summary, resumed, sessionId);
  }
  var attempts = 0;
  function attempt(variant) {
    attempts++;
    $httpClient.post({
      url: target, timeout: waitSec,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.key },
      body: JSON.stringify(buildPayload(opt, cfg.model, msgs, variant))
    }, function (err, resp, data) {
      if (finished) return;
      if (err) return fail("网络错误或超过场景等待 " + waitSec + " 秒：" + err);
      var status = resp && resp.status;
      var json = null;
      try { json = JSON.parse(data); } catch (e) {}
      var content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
      if (status >= 200 && status < 300 && typeof content === "string" && content) {
        recordUsage(cfg.model, json.usage); // 无 usage 字段时只记请求次数，token 记 0
        notify(opt, "ok", cfg.model + " 已回复", summary + "：" + content.slice(0, 40));
        return reply(content, summary, resumed, sessionId);
      }
      var detail = (json && json.error && json.error.message) || String(data || "").slice(0, 200);
      // 400 兼容重试一次：先换 Token 上限字段名，仍不行再去掉上限与思考强度
      if (status === 400 && attempts === 1 && opt.maxTokens > 0 && opt.maxTokensParam !== "none" && opt.maxTokensParam !== "omit") {
        return attempt("swap");
      }
      if (status === 400 && attempts <= 2 && (opt.reasoningEffort !== "omit" || opt.maxTokens > 0) && variant !== "bare") {
        return attempt("bare");
      }
      fail("HTTP " + status + " " + detail);
    });
  }
  attempt("normal");
})();
