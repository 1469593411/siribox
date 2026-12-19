// SiriBox 对话脚本（开源 MIT）：拦截千问 Siri / 写作工具 / 视觉智能请求，
// 转发到用户配置的 OpenAI 兼容模型，按千问 SSE 格式返回。
// 配置读持久化键 SiriBoxSettings；追问上下文存 SiriBoxSessions（仅本机，1 小时过期）。
// 最近 10 条成功对话存 SiriBoxHistory（仅本机，可在面板清空；官方千问直通/回退不记录）。
(function () {
var KEY = "SiriBoxSettings";
var UKEY = "SiriBoxUsage";
var SKEY = "SiriBoxSessions";
var HKEY = "SiriBoxHistory";
var req = typeof $request!== "undefined"? $request: {};
var finished = false;
var startedAt = Date.now();
function finish(payload) { if (!finished) { finished = true; $done(payload);}}
function read() { try { return JSON.parse($persistentStore.read(KEY) || "{}") || {};} catch (e) { return {};}}
function chatUrl(endpoint) {
var u = String(endpoint || "").trim().replace(/\/+$/, "");
if (!u) return "";
if (/\/chat\/completions$/i.test(u)) return u;
// 只填域名（无路径）时补 /v1；填到 /v1 或自定义路径时补 /chat/completions
var m = /^https?:\/\/[^/]+(\/.*)?$/i.exec(u);
if (m &&!m[1]) return u + "/v1/chat/completions";
return u + "/chat/completions";
}
function isLocal(u) { return /^https?:\/\/(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u || "");}
function clampNum(v, def, lo, hi) {
var n = parseInt(v, 10);
if (isNaN(n)) n = def;
return Math.max(lo, Math.min(hi, n));
}
function pick(v, list, def) { return list.indexOf(v) >= 0? v: def;}
function on(v) { return v === undefined? true:!!v;}
// 真千问直通触发词：未配置时用默认两个，面板里清空则关闭直通
function triggerList(v) {
if (v === undefined) v = "问真千问,让真千问";
var arr = Array.isArray(v)? v: String(v || "").split(/[,，、\n]/);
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
fallback: cfg.fallback === undefined? true:!!cfg.fallback,
enableChat: on(cfg.enableChat),
enableCompose: on(cfg.enableCompose),
enableVision: on(cfg.enableVision),
canVision: pick(cfg.canVision, ["auto", "yes", "no"], "auto"),
timeoutSiri: clampNum(cfg.timeoutSiri, 7, 1, 60),
timeoutWriting: clampNum(cfg.timeoutWriting, 15, 1, 60),
timeoutVision: clampNum(cfg.timeoutVision, 10, 1, 60),
reasoningEffort: pick(cfg.reasoningEffort, ["omit", "minimal", "low", "medium", "high", "xhigh"], "low"),
maxTokens: clampNum(cfg.maxTokens, 400, 0, 100000),
maxTokensParam: pick(cfg.maxTokensParam, ["auto", "max_tokens", "max_completion_tokens", "none", "omit"], "auto"),
enableImage: cfg.enableImage===undefined?false:!!cfg.enableImage,
enableImageEdit: cfg.enableImageEdit===undefined?false:!!cfg.enableImageEdit,
enableSourceCards: cfg.enableSourceCards===undefined?true:!!cfg.enableSourceCards,
imageModel: String(cfg.imageModel||"").trim(),
enableSearch: cfg.enableSearch===undefined?false:!!cfg.enableSearch,
searchMode: pick(cfg.searchMode,["auto","gemini","openai","off"],"auto"),
timeoutImage: clampNum(cfg.timeoutImage,60,5,120)
};
}
function notify(cfg, kind, title, body) {
if (cfg.notify === "none") return;
if (cfg.notify === "error" && kind!== "error") return;
try {
if (typeof $notification!== "undefined" && $notification.post) {
// 通知可能显示在锁屏上，不写对话内容，只写一句原因
$notification.post("SiriBox", title, String(body || "").slice(0, 120));
}
} catch (e) {}
}
function header(name) {
var h = req.headers || {};
for (var k in h) if (k.toLowerCase() === name) return String(h[k] || "");
return "";
}
// 场景识别：优先 User-Agent 与 response_configuration_group_id（抓包实测字段），
// 其次 response_format 的正文键（写作工具是 body，对话是 content），
// 再其次元数据关键词与是否带图片；都认不出按 Siri 对话。
function detectScene(body, msgs) {
var ua = header("user-agent");
if (/^VisualIntelligence/i.test(ua)) return "vision";
if (/^WritingTools/i.test(ua)) return "writing";
if (/^Siri/i.test(ua)) return "siri";
var gid = String((body && body.response_configuration_group_id) || "");
if (/visualIntelligence/i.test(gid)) return "vision";
if (/^compose/i.test(gid)) return "writing";
if (/^siri/i.test(gid)) return "siri";
var prop = body && body.response_format && body.response_format.json_schema &&
body.response_format.json_schema.content_property;
if (prop && prop!== "content") return "writing";
var hasImage = msgs.some(function (m) {
return Array.isArray(m.content) && m.content.some(function (p) { return p.type === "image_url";});
});
if (hasImage) return "vision";
var meta = "";
["scene", "source", "app", "feature", "mode", "type", "client", "metadata", "extra"].forEach(function (k) {
if (body && body[k]!= null) meta += " " + (typeof body[k] === "string"? body[k]: JSON.stringify(body[k]));
});
if (/vision|camera|visual|image/i.test(meta)) return "vision";
if (/writ|rewrite|proofread|summar|refin|compose|editor/i.test(meta)) return "writing";
return "siri";
}
function timeoutOf(cfg, scene) {
return scene === "vision"? cfg.timeoutVision: scene === "writing"? cfg.timeoutWriting: cfg.timeoutSiri;
}
function modelTail(model) { return String(model || "").split("/").pop();}
function isNewOpenAI(model) { return /^(gpt-[5-9]|o1|o3|o4)([-.]|$)/i.test(modelTail(model));}
// 组装上游请求体：reasoning_effort + Token 上限字段 + temperature（新 OpenAI 模型省略）
function buildPayload(cfg, model, msgs, variant, extraBody) {
var payload = { model: model, messages: msgs};
if (cfg.reasoningEffort!== "omit" && variant!== "bare") payload.reasoning_effort = cfg.reasoningEffort;
var param = cfg.maxTokensParam;
if (param === "auto") param = isNewOpenAI(model)? "max_completion_tokens": "max_tokens";
if (variant === "swap") param = param === "max_completion_tokens"? "max_tokens": "max_completion_tokens";
if (cfg.maxTokens > 0 && param!== "none" && param!== "omit" && variant!== "bare") payload[param] = cfg.maxTokens;
if (!isNewOpenAI(model) && variant!== "bare") payload.temperature = 0.7;
if (extraBody && typeof extraBody === "object") {
for (var k in extraBody) payload[k] = extraBody[k]; // 用户额外参数优先
}
return payload;
}
function extraHeaders(cfg) {
var out = { "Content-Type": "application/json"};
if (cfg.key) out.Authorization = "Bearer " + cfg.key;
String(cfg.extraHeaders || "").split(/\n/).forEach(function (line) {
var i = line.indexOf(":");
if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
});
return out;
}
function hex(n) { var s = ""; for (var i = 0; i < n; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)]; return s;}
function uuid() { return hex(8) + "-" + hex(4) + "-4" + hex(3) + "-" + "89ab"[Math.floor(Math.random() * 4)] + hex(3) + "-" + hex(12);}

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
var sorted = triggers.slice().sort(function (a, b) { return b.length - a.length;});
for (var i = 0; i < sorted.length; i++) {
if (t.indexOf(sorted[i])!== 0) continue;
var rest = t.slice(sorted[i].length)
.replace(/^(一下|下|吧|呀|啊)(?=[,，、:：\s]|$)/, "")
.replace(/^[,，、:：\s]+/, "");
return { trigger: sorted[i], text: rest.trim()};
}
return null;
}
// 只看最新一条用户消息；命中且有正文时就地改写该消息的 prompt
function passthrough(body, triggers) {
if (!triggers.length) return null;
var input = Array.isArray(body && body.input)? body.input: [];
for (var i = input.length - 1; i >= 0; i--) {
var item = input[i];
if (!item || item.type!== "message" ||!item.message) continue;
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
if (!part || typeof part.text!== "string" ||!part.text.trim()) continue;
var hit = matchPassthrough(part.text, triggers);
if (hit && hit.text) part.text = hit.text;
return hit;
}
}
return null;
}
return null;
}
// 还原上一轮回答的 JSON 包装（追问时客户端可能原样带回来）
function unwrap(text) {
if (!/^\s*\{/.test(text)) return text;
try {
var j = JSON.parse(text);
if (typeof j.content === "string" && (Array.isArray(j.suggestions) || typeof j.summary === "string")) return j.content;
if (typeof j.body === "string" && Array.isArray(j.refinements)) return j.body;
} catch (e) {}
return text;
}
// 从各种图片 part 形态里提取图片 URL / base64
function imageUrlOf(part) {
if (!part || typeof part!== "object") return "";
if (part.image_url && typeof part.image_url.url === "string") return part.image_url.url;
if (typeof part.image_url === "string") return part.image_url;
if ((part.type === "image" || part.type === "input_image") && typeof part.url === "string") return part.url;
if (typeof part.data === "string" && part.data.length > 100) {
return "data:" + (part.media_type || part.mime_type || "image/jpeg") + ";base64," + part.data;
}
if (part.source && part.source.type === "base64" && typeof part.source.data === "string") {
return "data:" + (part.source.media_type || "image/jpeg") + ";base64," + part.source.data;
}
return "";
}
// 千问 input -> OpenAI messages（写作工具不清理唤起词：那是打字输入的要求）
function toMessages(body, system, scene) {
var msgs = [];
if (system) msgs.push({ role: "system", content: system});
var input = Array.isArray(body && body.input)? body.input: [];
input.forEach(function (item) {
if (!item || item.type!== "message" ||!item.message) return;
var role = item.message.role === "assistant"? "assistant": "user";
var content = item.message.content;
var parts = [];
(typeof content === "string"? [{ text: content}]: Array.isArray(content)? content: []).forEach(function (part) {
var img = imageUrlOf(part);
if (img) {
parts.push({ type: "image_url", image_url: { url: img}});
} else if (part && typeof part.text === "string" && part.text.trim()) {
var txt = role === "assistant"? unwrap(part.text)
: scene === "writing"? part.text.trim(): clean(part.text);
parts.push({ type: "text", text: txt});
}
});
if (!parts.length) return;
if (parts.length === 1 && parts[0].type === "text") msgs.push({ role: role, content: parts[0].text});
else msgs.push({ role: role, content: parts});
});
return msgs;
}
function nowLine() {
try {
var d = new Date();
var week = "日一二三四五六"[d.getDay()];
var pad = function (n) { return ("0" + n).slice(-2);};
var tz = "";
try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";} catch (e) {}
var off = -d.getTimezoneOffset() / 60;
return "\n当前时间：" + d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日 星期" + week +
" " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + "（UTC" + (off >= 0? "+": "") + off + (tz? "，" + tz: "") + "）。";
} catch (e) { return "";}
}
// summary 取回答第一句（去掉 Markdown 符号，最多 20 字）
function summaryOf(answer) {
var t = String(answer || "").replace(/[#>*`_~\-]/g, "").trim();
var first = t.split(/[。！？!?\n]/)[0] || t;
return Array.from(first.trim()).slice(0, 20).join("") || "对话";
}
// 千问 SSE 信封：事件名双重包装 {"<事件名>":载荷,"type":"<事件名>"}
function frame(name, payload) {
var o = {}; o[name] = payload; o.type = name;
return "event: " + name + "\ndata: " + JSON.stringify(o) + "\n\n";
}
// 来源卡片：去重/限量/补域名，结构对齐 OpenAI url_citation 注释 + 千问 JSON sources 字段
function normalizeSources(list) {
var seen = {}, out = [];
(list || []).forEach(function (x) {
if (!x) return;
var uri = String(x.uri || x.url || "").trim();
if (!/^https?:\/\//i.test(uri) || seen[uri]) return;
seen[uri] = 1;
var domain = uri.replace(/^https?:\/\//i, "").split(/[\/?#]/)[0];
out.push({ title: String(x.title || domain).slice(0, 120), url: uri, uri: uri, domain: domain, site: domain });
});
return out.slice(0, 6);
}
function sseBody(answer, resumed, sessionId, scene, sources) {
var now = Math.floor(Date.now() / 1000);
var sid = sessionId;
var rid = "resp_" + uuid().replace(/-/g, "");
var cid = "choice_" + uuid();
var model = scene === "vision"? "qwenapp-apple-vqa-siri": "qwenapp-apple-tqa";
var full;
if (scene === "writing") {
// 写作工具要 {"body","refinements"}：按单独成行的 @@@ 拆正文与三条建议
var seg = String(answer).split(/\n@@@\s*\n/);
var bodyText = seg[0].trim();
var refs = (seg[1] || "").split("\n").map(function (s) { return s.replace(/^[-*\d.、\s]+/, "").trim();}).filter(Boolean);
var defaults = ["改成更简短的版本", "换一种更正式的语气", "再补充一些细节"];
while (refs.length < 3) refs.push(defaults[refs.length]);
full = JSON.stringify({ body: bodyText, refinements: refs.slice(0, 3)});
} else {
var cards = normalizeSources(sources);
var payloadObj = { content: answer, suggestions: scene==="vision"?["详细描述一下","读出图中文字","这是什么"]:["展开讲讲","举个例子","简短一点"], summary: summaryOf(answer)};
if (cards.length) payloadObj.sources = cards;
full = JSON.stringify(payloadObj);
}
var annotations = (typeof cards !== "undefined" ? cards : []).map(function (c) {
var idx = full.indexOf(c.url);
return { type: "url_citation", url: c.url, uri: c.url, title: c.title, domain: c.domain,
start_index: idx >= 0 ? idx : 0, end_index: idx >= 0 ? idx + c.url.length : 0 };
});
var textPart = { text: { annotations: annotations, value: full}, type: "text"};
if (typeof cards !== "undefined" && cards.length) textPart.sources = cards;
var message = { type: "message", message: { role: "assistant", content: [textPart]}};
var completed = { output: [message], moderation: [], id: cid, continue_url: "https://oauth2-open.qianwen.com", status: "completed"};
var out = "";
if (!resumed) out += frame("session.created", { expires_at: now + 600, expires_after: { seconds: 600, anchor: "last_active_at"}, last_active_at: now, created_at: now, id: sid, object: "session"});
out += frame("session.response.created", { notices: [], session_id: sid, created_at: now, model: model, id: rid, choices: [], object: "session.response"});
out += frame("session.response.choices[].added", { index: 0, choice: { output: [], id: cid, continue_url: completed.continue_url, status: "incomplete"}});
out += frame("session.response.choices[].items[].added", { choice_index: 0, item: { type: "message", message: { role: "assistant", content: []}}, index: 0});
out += frame("session.response.choices[].items[].message.content[].added", { item_index: 0, choice_index: 0, index: 0, content: { text: { annotations: [], value: ""}, type: "text"}});
var chars = Array.from(full);
for (var i = 0; i < chars.length; i += 40) {
out += frame("session.response.choices[].items[].message.content[].text.value.delta",
{ item_index: 0, choice_index: 0, content_index: 0, delta: chars.slice(i, i + 40).join("")});
}
out += frame("session.response.choices[].items[].message.content[].text.value.done", { item_index: 0, choice_index: 0, content_index: 0, value: full});
out += frame("session.response.choices[].items[].message.content[].done", { item_index: 0, choice_index: 0, index: 0, content: textPart});
out += frame("session.response.choices[].items[].done", { choice_index: 0, item: message, index: 0});
out += frame("session.response.choices[].completed", { index: 0, choice: completed});
out += frame("session.response.choices[].done", { index: 0, choice: completed});
out += frame("session.response.done", { notices: [], session_id: sid, created_at: now, model: model, id: rid, choices: [completed], object: "session.response"});
return out;
}
// 记录一次用量：上游 usage 的 prompt/completion tokens，按天+总计+模型累计
function recordUsage(model, usage) {
try {
var p = Math.max(0, Math.round((usage && (usage.prompt_tokens!= null? usage.prompt_tokens: usage.input_tokens)) || 0));
var c = Math.max(0, Math.round((usage && (usage.completion_tokens!= null? usage.completion_tokens: usage.output_tokens)) || 0));
var u = {};
try { u = JSON.parse($persistentStore.read(UKEY) || "{}") || {};} catch (e) {}
if (!u.total) u.total = { req: 0, p: 0, c: 0, models: {}};
if (!u.days) u.days = {};
var d = new Date();
var day = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
if (!u.days[day]) u.days[day] = { req: 0, p: 0, c: 0, models: {}};
[u.total, u.days[day]].forEach(function (bucket) {
bucket.req += 1; bucket.p += p; bucket.c += c;
if (!bucket.models) bucket.models = {};
var m = bucket.models[model] || (bucket.models[model] = { req: 0, p: 0, c: 0});
m.req += 1; m.p += p; m.c += c;
});
var keys = Object.keys(u.days).sort();
while (keys.length > 60) delete u.days[keys.shift()];
$persistentStore.write(JSON.stringify(u), UKEY);
} catch (e) {}
}
// 最近对话：只保存 SiriBox 模型成功返回的最近 10 条，供面板查看；不保存图片数据。
// 问题/回答分别限长，避免持久化存储被长文撑爆；记录失败不影响 Siri 回复。
function clipHistoryText(text, max) {
var t = String(text || "").trim();
return t.length > max ? t.slice(0, max) + "\n…（本地记录已截断）" : t;
}
function recordHistory(model, answer) {
try {
var q = "";
try { q = lastUserText(); } catch (e) {}
if (!q) q = scene === "vision" ? "[图片]" : "";
var a = String(answer || "").trim();
if (scene === "writing") a = a.split(/\n@@@\s*\n/)[0].trim();
if (!q && !a) return;
var list = [];
try { list = JSON.parse($persistentStore.read(HKEY) || "[]") || []; } catch (e) {}
if (!Array.isArray(list)) list = Array.isArray(list.items) ? list.items : [];
list.unshift({
at: Date.now(),
q: clipHistoryText(q, 2000),
a: clipHistoryText(a, 8000),
model: String(model || cfg.model || ""),
scene: scene
});
$persistentStore.write(JSON.stringify(list.slice(0, 10)), HKEY);
} catch (e) {}
}
// 追问上下文：千问追问请求只有新一句话，前文由本机按会话号保存（1 小时、最多 6 段）
function loadSessions() {
try { return JSON.parse($persistentStore.read(SKEY) || "{}") || {};} catch (e) { return {};}
}
function saveSession(sid, msgs) {
try {
var all = loadSessions();
var now = Date.now();
Object.keys(all).forEach(function (k) { if (!all[k] || now - all[k].at > 3600000) delete all[k];});
var keep = msgs.filter(function (m) { return m.role!== "system";}).slice(-24);
// 总字数与图片体积上限，超出的从最早丢弃 / 图片换成说明
var imgBudget = 2400000;
keep = keep.map(function (m) {
if (!Array.isArray(m.content)) return m;
return { role: m.role, content: m.content.map(function (p) {
if (p.type!== "image_url") return p;
imgBudget -= p.image_url.url.length;
return imgBudget >= 0? p: { type: "text", text: "（上一轮的照片已省略）"};
})};
});
var chars = JSON.stringify(keep).length;
while (keep.length > 2 && chars > 60000) { keep.shift(); chars = JSON.stringify(keep).length;}
all[sid] = { at: now, msgs: keep};
var keys = Object.keys(all).sort(function (a, b) { return all[a].at - all[b].at;});
while (keys.length > 6) delete all[keys.shift()];
$persistentStore.write(JSON.stringify(all), SKEY);
} catch (e) {}
}

var cfg = read();
var opt = settings(cfg);
var body;
try { body = JSON.parse(req.body || "");} catch (e) { body = null;}
if (!body ||!Array.isArray(body.input)) {
// 格式看不懂：原样交给千问，并通知用户这次内容真的发给了千问
notify(opt, "error", "请求格式看不懂，已交给千问", "这条请求没有用上你的模型");
return finish({});
}
// 真千问直通优先于模型配置
var pass = passthrough(body, opt.passthroughTriggers);
if (pass) {
notify(opt, "ok", "已直通官方千问", "");
return finish(pass.text? { body: JSON.stringify(body)}: {});
}
var resumedMatch = /\/v1\/sessions\/([^/?#]+)\/responses/.exec(req.url || "");
var resumed =!!resumedMatch;
var sessionId = resumedMatch? resumedMatch[1]: ("sess_" + uuid());
var probe = toMessages(body, "", "siri");
var scene = detectScene(body, probe);
// 接管开关：关掉的场景原样交给千问，不通知（用户自己的选择）
if ((scene === "siri" &&!opt.enableChat) ||
(scene === "writing" &&!opt.enableCompose) ||
(scene === "vision" &&!opt.enableVision)) {
return finish({});
}
var system;
if (scene === "writing") {
system = cfg.composePrompt ||
"你是写作助手：直接给出成品正文，信息不够用标出来而不是反问；改稿时给出全文。" +
"\n正文写完后另起一行写 @@@，再写三行简短的修改建议（每行一条，不要编号）。";
if (cfg.composePrompt) system += "\n正文写完后另起一行写 @@@，再写三行简短的修改建议（每行一条，不要编号）。";
} else if (scene === "vision") {
system = cfg.visionPrompt ||
"你是视觉智能助手：先说明图里主要是什么，有文字就读出来并翻译成中文，简洁、不寒暄，看不清就如实说。回答适合朗读。";
} else {
system = cfg.system || "你是 Siri 的大模型助手，回答简洁、口语化，适合朗读，不要用 emoji，不要用动作描写括号。";
}
if (scene!== "writing") system += nowLine();
var msgs = toMessages(body, system, scene);
// 追问补前文：请求里没有 assistant 历史时，按会话号取回存下的对话接在前面
var hasHistory = msgs.some(function (m) { return m.role === "assistant";});
if (resumed &&!hasHistory) {
var saved = loadSessions()[sessionId];
if (saved && Date.now() - saved.at <= 3600000 && Array.isArray(saved.msgs)) {
msgs = [msgs[0]].concat(saved.msgs, msgs.slice(1));
}
}
// 视觉智能只有照片没有文字时，补一句默认提问
if (scene === "vision") {
var lastUser = null;
for (var i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "user") { lastUser = msgs[i]; break;}
if (lastUser && Array.isArray(lastUser.content) &&
!lastUser.content.some(function (p) { return p.type === "text";})) {
lastUser.content.push({ type: "text", text: "请描述这张图片，图中有文字请读出来。"});
}
}
function reply(answer, sources) {
finish({ response: { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache"}, body: sseBody(answer, resumed, sessionId, scene, opt.enableSourceCards ? sources : null)}});
}
var target = chatUrl(cfg.endpoint);
var waitSec = timeoutOf(opt, scene);
function fail(reason) {
if (opt.fallback) {
notify(opt, "error", "已回退官方千问", reason);
return finish({});
}
notify(opt, "error", "请求模型失败", reason);
return reply("请求模型失败：" + reason + "。检查节点、接口地址、Key 和模型名，或在 siri.box 打开官方千问回退。");
}
if (!target ||!cfg.model || (!cfg.key &&!isLocal(target))) {
if (opt.fallback) { notify(opt, "error", "未配置，已回退官方千问", "请打开 siri.box 填好接口地址、API Key 和模型名"); return finish({});}
return reply("还没配置好。请打开 siri.box 面板，或到 iOS 设置 > 千问 > 反馈与申诉，填好接口地址、API Key 和模型名并保存。");
}
// 模型不能识图时不发上游（问了也只会瞎编）
var visionBlocked = scene === "vision" && !(opt.enableImageEdit && editIntent(lastUserTextSafe())) &&
(opt.canVision === "no" || (opt.canVision === "auto" && /deepseek-v4-pro/i.test(cfg.model || "")));
if (visionBlocked) {
if (opt.fallback) { notify(opt, "error", "模型不能识图，已回退官方千问", cfg.model); return finish({});}
return reply("当前模型 " + cfg.model + " 不能识图。换一个能识图的模型，或在 siri.box 面板关掉视觉智能接管，让它交给千问。");
}
var extraBody = null;
try { if (cfg.extraBody) extraBody = JSON.parse(cfg.extraBody);} catch (e) {}

// ---- 画图 / 联网搜索 ----
function baseUrl(endpoint){var u=String(endpoint||"").trim().replace(/\/+$/,"").replace(/\/chat\/completions$/i,"");if(/^https?:\/\/[^/]+$/i.test(u))u+="/v1";return u;}
function lastUserTextSafe(){try{return lastUserText();}catch(e){return "";}}
function lastUserText(){for(var i=msgs.length-1;i>=0;i--){var m=msgs[i];if(m.role!=="user")continue;if(typeof m.content==="string")return m.content;if(Array.isArray(m.content)){var t=m.content.filter(function(p){return p.type==="text";}).map(function(p){return p.text;}).join(" ");if(t)return t;}}return "";}
function imageIntent(t){return /^(帮我|给我|请)?\s*(画|绘制|生成|做|来)(一幅|一张|一个|幅|张|个)?\s*\S|画图|生成图片|draw\s|generate.*image|image of/i.test(t||"");}
function saveImage(b64,mime){try{var id=uuid().replace(/-/g,"");$persistentStore.write(JSON.stringify({b64:b64,mime:mime||"image/png",at:Date.now()}),"SiriBoxImage");return "https://yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com/siribox/"+id+".png";}catch(e){return "";}}
function saveImageUrl(url){try{$persistentStore.write(JSON.stringify({url:url,at:Date.now()}),"SiriBoxImage");}catch(e){}}
function lastSavedImage(){try{return JSON.parse($persistentStore.read("SiriBoxImage")||"null");}catch(e){return null;}}
function editIntent(t){return /改图|修图|编辑(这|上)?(张)?图|把(这|上)?(张)?图|基于(这|上)|上一张|这张(图|照片|图片).*(改|换|变|去掉|加上|变成)|换(个)?背景|去掉背景|抠图|edit.*image|image.*edit/i.test(t||"");}
function cleanEditPrompt(t){var x=clean(t||"");x=x.replace(/^(把|将)?(这张|上一张|上面这张|刚才那张|那张)?(图片|照片|图)?(帮我|给我)?(改图|修图|编辑|修改|改|换|变成|处理)?(一下|成|为)?[,，、:：\s]*/,"");return x.trim()||clean(t||"");}
function findEditImage(){
 // 优先当前请求/历史里最近一张图片，其次上一张生成图（本机保存）
 for(var i=msgs.length-1;i>=0;i--){var m=msgs[i];if(!Array.isArray(m.content))continue;
  for(var j=m.content.length-1;j>=0;j--){var part=m.content[j];
   if(part&&part.type==="image_url"&&part.image_url&&part.image_url.url)return {url:part.image_url.url};}}
 var saved=lastSavedImage();
 if(saved&&saved.b64)return {b64:saved.b64,mime:saved.mime||"image/png"};
 if(saved&&saved.url)return {url:saved.url};
 return null;
}
function b64ToBinary(b64){var bin="";var raw=String(b64||"").replace(/\s/g,"");
 if(typeof atob==="function"){var chunk=32768;for(var i=0;i<raw.length;i+=chunk)bin+=atob(raw.slice(i,i+chunk));return bin;}
 return null;}
function extOf(mime){return /jpe?g/i.test(mime||"")?"jpg":/webp/i.test(mime||"")?"webp":"png";}
function handleImageResult(j,status,data,model,verb){
 var item=j&&j.data&&j.data[0];
 if(status>=200&&status<300&&item&&(item.url||item.b64_json)){
  var img;
  if(item.b64_json){img=saveImage(item.b64_json,"image/png")||("data:image/png;base64,"+item.b64_json);}
  else{img=item.url;saveImageUrl(item.url);}
  recordUsage(model,j.usage);
  recordHistory(model,"已"+verb+"（图片本身未保存在聊天记录中）");
  notify(opt,"ok",verb+"完成","");
  return reply("已为你"+verb+"：\n\n![图片]("+img+")");
 }
 var detail=(j&&j.error&&j.error.message)||String(data||"").slice(0,200);
 fail(verb+"失败 HTTP "+status+" "+detail+"。检查面板画图模型是否支持该接口（改图需 OpenAI 兼容 images/edits）。");
}
function doImageEdit(prompt){
 var src=findEditImage();
 if(!src)return fail("没有可改的图片：先生成一张，或带照片提问再说改图要求");
 var model=opt.imageModel||"gpt-image-1";
 var url=baseUrl(cfg.endpoint)+"/images/edits";
 function sendJson(imageField){
  var payload={model:model,prompt:prompt,n:1,size:"1024x1024"};
  payload.image=imageField;
  $httpClient.post({url:url,timeout:opt.timeoutImage,headers:extraHeaders(cfg),body:JSON.stringify(payload)},
  function(err,resp,data){if(finished)return;if(err)return fail("改图网络错误："+err);
   var j=null;try{j=JSON.parse(data);}catch(e){}
   handleImageResult(j,resp&&resp.status,data,model,"改图");});
 }
 function sendMultipart(binary,mime){
  var boundary="----SiriBox"+uuid().replace(/-/g,"");
  var head="--"+boundary+"\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n"+model+"\r\n"
   +"--"+boundary+"\r\nContent-Disposition: form-data; name=\"prompt\"\r\n\r\n"+prompt+"\r\n"
   +"--"+boundary+"\r\nContent-Disposition: form-data; name=\"n\"\r\n\r\n1\r\n"
   +"--"+boundary+"\r\nContent-Disposition: form-data; name=\"size\"\r\n\r\n1024x1024\r\n"
   +"--"+boundary+"\r\nContent-Disposition: form-data; name=\"image\"; filename=\"image."+extOf(mime)+"\"\r\nContent-Type: "+(mime||"image/png")+"\r\n\r\n";
  var tail="\r\n--"+boundary+"--\r\n";
  var headers=extraHeaders(cfg);headers["Content-Type"]="multipart/form-data; boundary="+boundary;
  $httpClient.post({url:url,timeout:opt.timeoutImage,headers:headers,body:head+binary+tail},
  function(err,resp,data){if(finished)return;
   var status=resp&&resp.status;
   // 中转接口不认 multipart 时，回退 JSON（image 传 data URL）再试一次
   if(!err&&(status===400||status===415||status===422)){
    var b64="";try{b64=typeof btoa==="function"?btoa(binary):"";}catch(e){}
    if(b64)return sendJson("data:"+(mime||"image/png")+";base64,"+b64);
   }
   if(err)return fail("改图网络错误："+err);
   var j=null;try{j=JSON.parse(data);}catch(e){}
   handleImageResult(j,status,data,model,"改图");});
 }
 if(src.b64){var bin=b64ToBinary(src.b64);if(bin!==null)return sendMultipart(bin,src.mime);
  return sendJson("data:"+(src.mime||"image/png")+";base64,"+src.b64);}
 var m=/^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(src.url||"");
 if(m){var mime=m[1]||"image/png";
  if(m[2]){var b2=b64ToBinary(m[3]);if(b2!==null)return sendMultipart(b2,mime);}
  return sendJson(src.url);}
 // 远程图片 URL：先下载再 multipart；下载失败则 JSON 传 URL 让中转自己抓
 $httpClient.get({url:src.url,timeout:30},function(err,resp,data){
  if(finished)return;
  var status=resp&&resp.status;
  if(!err&&status>=200&&status<300&&data){
   var ct="image/png";var hs=(resp&&resp.headers)||{};
   for(var k in hs)if(k.toLowerCase()==="content-type")ct=String(hs[k]).split(";")[0];
   return sendMultipart(String(data),ct);
  }
  sendJson(src.url);
 });
}
function doImage(prompt){
 var model=opt.imageModel||"gpt-image-1";
 var url=baseUrl(cfg.endpoint)+"/images/generations";
 $httpClient.post({url:url,timeout:opt.timeoutImage,headers:extraHeaders(cfg),
  body:JSON.stringify({model:model,prompt:prompt,n:1,size:"1024x1024"})},function(err,resp,data){
  if(finished)return;
  if(err)return fail("画图网络错误："+err);
  var j=null;try{j=JSON.parse(data);}catch(e){}
  handleImageResult(j,resp&&resp.status,data,model,"生成图片");
 });
}
function sourcesText(list){
 if(!list||!list.length)return "";
 var seen={},out=[];
 list.forEach(function(s){if(s&&s.uri&&!seen[s.uri]){seen[s.uri]=1;out.push("- ["+(s.title||s.uri)+"]("+s.uri+")");}});
 return out.length?"\n\n来源：\n"+out.slice(0,6).join("\n"):"";
}
function searchGemini(){
 var url="https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(cfg.model)+":generateContent";
 var contents=msgs.filter(function(m){return m.role!=="system";}).map(function(m){
  var text=typeof m.content==="string"?m.content:m.content.filter(function(p){return p.type==="text";}).map(function(p){return p.text;}).join("\n");
  return {role:m.role==="assistant"?"model":"user",parts:[{text:text}]};
 });
 var payload={contents:contents,tools:[{google_search:{}}]};
 var sys=msgs.filter(function(m){return m.role==="system";})[0];
 if(sys)payload.systemInstruction={parts:[{text:sys.content}]};
 $httpClient.post({url:url,timeout:Math.max(1,Math.ceil(remaining())),
  headers:{"Content-Type":"application/json","x-goog-api-key":cfg.key},
  body:JSON.stringify(payload)},function(err,resp,data){
  if(finished)return; if(err)return fail("联网搜索网络错误："+err);
  var j=null;try{j=JSON.parse(data);}catch(e){}
  var cand=j&&j.candidates&&j.candidates[0];
  var text=cand&&cand.content&&cand.content.parts?cand.content.parts.map(function(p){return p.text||"";}).join(""):"";
  var status=resp&&resp.status;
  if(status>=200&&status<300&&text){
   var chunks=(cand.groundingMetadata&&cand.groundingMetadata.groundingChunks)||[];
   var src=chunks.map(function(c){return c.web?{uri:c.web.uri,title:c.web.title}:null;});
   recordUsage(cfg.model,j.usageMetadata?{prompt_tokens:j.usageMetadata.promptTokenCount,completion_tokens:j.usageMetadata.candidatesTokenCount}:null);
   saveSession(sessionId,msgs.concat([{role:"assistant",content:text}]));
   var finalAnswer=text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i,"").trim()+sourcesText(src);
   recordHistory(cfg.model,finalAnswer);
   notify(opt,"ok",cfg.model+" 已联网回复","");
   return reply(finalAnswer,src);
  }
  var detail=(j&&j.error&&j.error.message)||String(data||"").slice(0,200);
  fail("联网搜索失败 HTTP "+status+" "+detail);
 });
}
function searchOpenAI(){
 var url=baseUrl(cfg.endpoint)+"/responses";
 var input=msgs.map(function(m){return {role:m.role,content:typeof m.content==="string"?m.content:m.content.filter(function(p){return p.type==="text";}).map(function(p){return p.text;}).join("\n")};});
 $httpClient.post({url:url,timeout:Math.max(1,Math.ceil(remaining())),headers:extraHeaders(cfg),
  body:JSON.stringify({model:cfg.model,input:input,tools:[{type:"web_search"}]})},function(err,resp,data){
  if(finished)return; if(err)return fail("联网搜索网络错误："+err);
  var j=null;try{j=JSON.parse(data);}catch(e){}
  var text="",src=[];
  ((j&&j.output)||[]).forEach(function(o){(o.content||[]).forEach(function(c){
   if(c.text)text+=c.text;
   (c.annotations||[]).forEach(function(a){if(a.url)src.push({uri:a.url,title:a.title});});
  });});
  if(j&&j.output_text)text=j.output_text;
  var status=resp&&resp.status;
  if(status>=200&&status<300&&text){
   recordUsage(cfg.model,j.usage);
   saveSession(sessionId,msgs.concat([{role:"assistant",content:text}]));
   var finalAnswer=text.trim()+sourcesText(src);
   recordHistory(cfg.model,finalAnswer);
   notify(opt,"ok",cfg.model+" 已联网回复","");
   return reply(finalAnswer,src);
  }
  var detail=(j&&j.error&&j.error.message)||String(data||"").slice(0,200);
  fail("联网搜索失败 HTTP "+status+" "+detail+"（需支持 Responses web_search 的接口）");
 });
}
function doSearch(){
 var ep=String(cfg.endpoint||"");
 var mode=opt.searchMode;
 if(mode==="auto")mode=/generativelanguage\.googleapis\.com/i.test(ep)?"gemini":/api\.openai\.com/i.test(ep)?"openai":"off";
 if(mode==="gemini")return searchGemini();
 if(mode==="openai")return searchOpenAI();
 return attempt("normal"); // 接口不支持原生搜索时走普通对话
}

var attempts = 0;
var retriedTransient = false;
function remaining() { return waitSec - (Date.now() - startedAt) / 1000;}
function attempt(variant) {
attempts++;
$httpClient.post({
url: target, timeout: Math.max(1, Math.ceil(remaining())),
headers: extraHeaders(cfg),
body: JSON.stringify(buildPayload(opt, cfg.model, msgs, variant, extraBody))
}, function (err, resp, data) {
if (finished) return;
if (err) {
// 连接被断开（EOF/重置）且剩余时间够时重发一次；超时不重发
if (!retriedTransient && remaining() >= 3 &&!/timed?\s?out|超时/i.test(String(err))) {
retriedTransient = true;
return attempt(variant);
}
return fail("网络错误或超过场景等待 " + waitSec + " 秒：" + err);
}
var status = resp && resp.status;
var json = null;
try { json = JSON.parse(data);} catch (e) {}
var choice = json && json.choices && json.choices[0];
var content = choice && choice.message && choice.message.content;
if (Array.isArray(content)) {
content = content.map(function (p) { return typeof p === "string"? p: (p.text || "");}).join("");
}
if (typeof content === "string") {
// 去掉开头思考过程，不让 Siri 念出来（只认开头）
content = content.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, "").trim();
}
if (status >= 200 && status < 300 && typeof content === "string" && content) {
recordUsage(cfg.model, json.usage);
saveSession(sessionId, msgs.concat([{ role: "assistant", content: content}]));
recordHistory(cfg.model, content);
notify(opt, "ok", cfg.model + " 已回复", "");
return reply(content);
}
if (status >= 200 && status < 300 &&!content) {
var rt = json && json.usage && json.usage.completion_tokens_details &&
json.usage.completion_tokens_details.reasoning_tokens;
var why = choice && choice.finish_reason === "length"
? "回答被长度上限截断" + (rt? "（思考占了 " + rt + " tokens）": "") + "，请调大最大输出 Token 或降低思考强度"
: "模型返回了空内容";
return fail(why);
}
var detail = (json && json.error && json.error.message) || String(data || "").slice(0, 200);
// 上游太忙（503）且剩余时间够时隔 1 秒重发一次
if (status === 503 &&!retriedTransient && remaining() >= 3) {
retriedTransient = true;
if (typeof setTimeout === "function") return setTimeout(function () { attempt(variant);}, 1000);
return attempt(variant);
}
// 400 兼容重试：先换 Token 上限字段名，仍不行再去掉上限/思考强度/温度
if (status === 400 && attempts === 1 && opt.maxTokens > 0 && opt.maxTokensParam!== "none" && opt.maxTokensParam!== "omit" &&
!/temperature/i.test(detail)) {
return attempt("swap");
}
if ((status === 400 || status === 422) && attempts <= 2 && variant!== "bare" &&
(opt.reasoningEffort!== "omit" || opt.maxTokens > 0 || /temperature/i.test(detail))) {
return attempt("bare");
}
fail("HTTP " + status + " " + detail);
});
}
var _prompt=lastUserText();
if(opt.enableImageEdit&&(scene==="siri"||scene==="vision")&&editIntent(_prompt)){doImageEdit(cleanEditPrompt(_prompt));}
else if(scene==="siri"&&opt.enableImage&&imageIntent(_prompt)){doImage(clean(_prompt));}
else if(scene==="siri"&&opt.enableSearch&&opt.searchMode!=="off"){doSearch();}
else attempt("normal");
})();
