// SiriBox 账号名脚本（开源 MIT）：拦截千问账号信息接口，
// 把设置页显示的账号名换成「模型名 · 余额」（余额目前只支持 DeepSeek，缓存 5 分钟）。
(function () {
  var KEY = "SiriBoxSettings";
  var BKEY = "SiriBoxBalance";
  var req = typeof $request !== "undefined" ? $request : {};
  var finished = false;
  function finish(p) { if (!finished) { finished = true; $done(p); } }
  function read() { try { return JSON.parse($persistentStore.read(KEY) || "{}") || {}; } catch (e) { return {}; } }
  var cfg = read();
  if (cfg.enableAccount === false || !cfg.model) return finish({});
  // id 取请求头 JWT 的 sub，和真实接口一致；取不到就放行原请求
  function jwtSub() {
    var h = req.headers || {}, auth = "";
    for (var k in h) if (k.toLowerCase() === "authorization") auth = String(h[k] || "");
    var m = /Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)/i.exec(auth);
    if (!m) return "";
    try {
      var b64 = m[1].split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var json = decodeURIComponent(escape(atob(b64)));
      return String(JSON.parse(json).sub || "");
    } catch (e) { return ""; }
  }
  var sub = jwtSub();
  if (!sub) return finish({});
  function reply(balance) {
    var name = cfg.model + (balance ? " · " + balance : "");
    finish({ response: { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ id: sub, name: name }) } });
  }
  var isDeepSeek = /api\.deepseek\.com/i.test(cfg.endpoint || "") && cfg.key;
  if (!isDeepSeek) return reply("");
  var cached = null;
  try { cached = JSON.parse($persistentStore.read(BKEY) || "null"); } catch (e) {}
  if (cached && Date.now() - cached.at < 300000) return reply(cached.text || "");
  $httpClient.get({
    url: "https://api.deepseek.com/user/balance", timeout: 5,
    headers: { Authorization: "Bearer " + cfg.key }
  }, function (err, resp, data) {
    var text = cached ? cached.text || "" : "";
    try {
      var j = JSON.parse(data);
      var info = j && j.balance_infos && j.balance_infos[0];
      if (info && info.total_balance != null) {
        text = (info.currency === "CNY" ? "¥" : info.currency + " ") + info.total_balance;
        $persistentStore.write(JSON.stringify({ at: Date.now(), text: text }), BKEY);
      }
    } catch (e) {}
    reply(text);
  });
})();
