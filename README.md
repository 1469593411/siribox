# SiriBox 大模型

把国行 iPhone 的 Siri（千问扩展）换成你自己的大模型：Gemini、DeepSeek、OpenAI、OpenRouter 或任何 OpenAI 兼容接口。不用越狱、不用改系统文件、不用自建服务器，只需要一个支持 MITM 脚本的代理工具（Shadowrocket / Surge / Loon）和你自己的 API Key。

面板带服务商预设、拉取模型列表（下拉选择与手动编辑合并的 combobox，选中项高亮）、测试连接、最近对话（本机保存最近 10 条成功问答，可清空）、本地用量统计（今日/累计请求数、token、估算花费）、接管开关（Siri 对话 / 写作工具 / 视觉智能 / 设置页账号名）、三份场景提示词、通知策略、官方回退、场景超时与高级生成参数。脚本无框架、无外部资源，老版本 Shadowrocket（2.2.88）也能跑。

## 原理

国行 Apple 智能里，Siri 的问题会发给千问服务器（`prod-yabuli.qianwen.com`）。代理工具开启 MITM 后能解密这条 HTTPS 流量，脚本把问题截下来：

1. **拦截**：模块声明千问域名走 MITM，脚本看到明文请求；
2. **转发**：脚本提取问题、去掉「问千问」唤起词，带上你的 Key 发给你配置的模型接口（原请求同时放行给千问，拿到会话骨架）；
3. **替换**：模型回答回来，脚本按千问的 SSE 格式改写响应塞回去，Siri 以为还是千问在答。

设置面板借用假域名 `siri.box`（解析到保留段假 IP，请求被脚本本地拦截返回设置页，不去真实网站），也可以从 iOS 设置 > 千问 > 反馈与申诉 打开。

## 安装

前提：iPhone 已启用国行 Apple 智能（千问扩展）；准备好任一 OpenAI 兼容服务的 API Key。

### Shadowrocket（小火箭）

1. 关掉其他同样拦截千问的模块（如 Siri.LLM、SAIR），避免冲突，只留一个。
2. 配置 > 模块 > 右上角 +，URL 导入：
   `https://raw.githubusercontent.com/1469593411/siribox/main/SiriBox.sgmodule`
3. 开启 HTTPS 解密，生成证书并安装，到 iOS 设置 > 通用 > 关于本机 > 证书信任设置，打开完全信任。
4. 确保千问域名走 DIRECT（直连），不要走代理节点；`raw.githubusercontent.com` 建议走代理，保证脚本能拉取更新。
5. 启用模块并保持代理运行，Safari 打开 http://siri.box（http，不是 https）进面板。

### Surge

模块格式与 Shadowrocket 通用：Surge 里以 URL 安装同一个 `.sgmodule`，开启 MITM 并信任证书，面板同样打开 http://siri.box 或走「反馈与申诉」入口。（未真机实测，欢迎反馈。）

### Loon

导入插件 `SiriBox.loon.plugin`（URL 同上目录），开启 Mitm 并信任证书。Loon 下假域名面板可能不生效，面板请走 iOS 设置 > 千问 > 反馈与申诉。（未真机实测。）

## 配置

面板里选服务商预设自动填接口地址，再填 Key，点「拉取模型」从下拉框选模型，测试连接通过后保存。对 Siri 说「问千问，你是什么模型」验证，回答不再自称千问即成功。

| 服务商 | endpoint 示例 | 模型名示例 |
|---|---|---|
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | `gemini-helium` |
| DeepSeek | `https://api.deepseek.com/v1/chat/completions` | `deepseek-flash` |
| OpenAI | `https://api.openai.com/v1/chat/completions` | 以账号开通为准 |
| OpenRouter | `https://openrouter.ai/api/v1/chat/completions` | `deepseek/deepseek-v4.1-flash-1214` |
| 自定义/中转 | 任意 OpenAI 兼容 `.../v1/chat/completions` | 以服务商为准 |

endpoint 填完整 `.../chat/completions` 或只填 `.../v1` 都可以。Key 只填本身，不要加 `Bearer ` 前缀。系统提示词可选，默认要求回答简洁口语化、适合朗读。

## Fork 后改哪几处

想自己托管、改名或二次分发，fork 本仓库后改这几处即可：

1. **脚本地址**：`SiriBox.sgmodule` 和 `SiriBox.loon.plugin` 里共 6 条 `script-path`，把 `1469593411/siribox` 换成你的仓库（`用户名/仓库名`），文件名如改名同步改。
2. **模块元信息**：两个模块文件头部的 `#!name` / `#!author` / `#!version` 改成你的。
3. **面板域名**（可选）：默认 `siri.box`，想换就在 `.sgmodule` 的 `[General]`、`[Host]`、`[Rule]`、`[MITM]` 和面板脚本 pattern 里同步替换，并给一个没被其他模块占用的 198.18.x.x 假 IP。
4. **持久化键**（可选）：`SiriBox.panel.js` / `SiriBox.request.js` 顶部的 `SiriBoxSettings` / `SiriBoxUsage` / `SiriBoxHistory`，改名要两处一起改；不改也能和原版共存同一份配置。

## 安全风险（用前必读）

- **对话双发**：问题同时发给千问和你配置的模型，两边都能看到。敏感内容别用 Siri 问。
- **最近对话**：SiriBox 模型成功返回的最近 10 条问题、回答、时间、模型和场景会保存在本机代理工具的持久化存储中，不会额外上传；官方千问直通/回退不记录，图片本身不保存。面板没有单独密码，能打开 `siri.box` 的人可查看，敏感对话请在面板及时清空。
- **Key 明文存储**：Key 存在代理工具的持久化存储里（本机）；面板不再回显完整 Key（只显示头尾，留空保存表示不改）。脚本只把 Key 发给你配置的接口，不发给作者或第三方，但请用可限额、可随时吊销的专用 Key。
- **面板令牌**：面板的保存/测试/重置等操作必须带页面内嵌令牌，别的网页拿不到令牌、无法跨站篡改配置。模块未启用时 `siri.box` 是真实域名，切勿在那时填 Key。
- **MITM 证书**：需完全信任代理工具的根证书，证书泄露可解密该设备 HTTPS，请妥善保管。
- **脚本自动更新**：模块按 URL 拉取脚本，仓库更新会自动生效。介意的话 fork 后锁定到你审查过的 commit 地址。
- endpoint 只填 https（本机 Ollama 除外），避免 Key 明文传输。

## FAQ

**问 Siri 跳百度搜索？**
问题没走千问通道。检查 Apple 智能与 Siri 里千问扩展是否开启、设备语言与 Siri 语言是否一致，问法用「问千问，……」。

**面板打不开 / 空白？**
确认模块已启用、代理运行中、证书完全信任；用 http://siri.box 不要 https；或改走「反馈与申诉」入口。老版本 Shadowrocket 若面板脚本超时，先更新模块到最新版。

**Siri 还是千问在回答？**
上游超时或报错时千问会接管。检查 Key/模型名、节点能否访问接口域名，换更快的模型（如 flash-lite 类）试试；面板「测试连接」能先验证接口本身。

**用量统计准吗？**
本地按上游返回的 usage 累计，token 数是真的；花费按内置单价表估算，不是官方账单，也查不到真实余额（各家普遍不提供余额接口）。

**支持写作工具 / 画图 / 视觉智能吗？**
支持 Siri 对话、写作工具「撰写」（返回正文 + 三条修改建议）和视觉智能识图（需模型能识图），每一项可在面板单独开关，关掉的原样交给千问。追问会带上本机保存的前文（1 小时过期）。设置页账号名可显示为「模型名 · 余额」（余额仅 DeepSeek）。画图/改图/联网搜索见下节；回复一次性返回、非真流式，长回答可能等较久。

**和 SAIR / siri-llm 有什么区别？**
原理相同（MITM 拦截千问换模型），面板设计参考了 SAIR 的风格，代码为独立实现，体积更小、针对老版本 Shadowrocket 做了轻量化，并带本地用量统计。

## 实测情况

Shadowrocket 2.2.88 + iOS 27.3：基础对话与面板已真机实测通过。画图/改图/来源卡片渲染、Surge/Loon/QX/Stash 尚未真机实测。

## 从旧版本迁移

早期版本的用户：删掉旧模块，重新导入 https://raw.githubusercontent.com/1469593411/siribox/main/SiriBox.sgmodule，面板地址改为 http://siri.box，配置（Key/模型）需在面板重新填一次保存，用量统计从零开始。

## 许可证

MIT，见 [LICENSE](LICENSE)。使用本项目产生的 API 费用与账号风险自负；请遵守你所用模型服务商与 Apple 的条款。


## 画图与联网搜索（v2.2）

- **画图**：面板开启「Siri 画图」并填画图模型（如 `gpt-image-1`）后，对 Siri 说「画一张…」会调用同一接口的 OpenAI 兼容 `images/generations`。返回图片 URL 时直接以 Markdown 图片返回；返回 base64 时存本机（仅最近一张），经 OSS 假地址拦截脚本 `SiriBox.image.js` 返回。需接口支持图片生成，Gemini 官方 OpenAI 兼容接口不一定支持。
- **联网搜索**：面板开启后，Gemini 接口走原生 `google_search` grounding，OpenAI 官方接口走 Responses `web_search`，回答末尾附来源链接；其他中转接口自动走普通对话（不报错）。搜索方式可手动指定。
- **改图**：面板开启「Siri 改图」后，带照片说「把这张图改成…」或生成图片后说「把上一张图改成…」，调用同一接口的 OpenAI 兼容 `images/edits`（multipart 上传原图；中转不认 multipart 时自动回退 JSON 传 data URL）。改好的图同样存本机最近一张，可连续改。
- **来源卡片**：联网搜索回答除正文末尾来源链接外，还按千问 SSE 结构附 `url_citation` annotations 与 JSON `sources` 字段（标题/域名/链接），供客户端渲染来源卡片；面板可关。
- 未真机实测：千问客户端对 Markdown 图片/来源卡片（annotations/sources）的渲染、OSS 拦截返回二进制图片、以及 multipart 改图请求体在 Shadowrocket 2.2.88 的实际效果（脚本引擎对二进制 body 的编码需真机确认）。

追问建议气泡已内置（展开讲讲/举个例子/简短一点，视觉场景不同）；写作校对/改写/总结走写作工具 body/refinements 格式。Quantumult X / Stash 配置文件已附（未真机实测）。
