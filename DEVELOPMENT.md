# PaperDeck 开发文档

面向维护者：架构、AI 流水线、设计决定、本地开发与发布。产品介绍见 [README](README.md)。

| | |
|---|---|
| 平台 | [Anna staging](https://staging.anna.partners) |
| App name / slug | **PaperDeck** / **`paperdeck`**（app_id 345） |
| 一份 8 分钟 / 9 页 deck 的实际花费 | ≈ 5.5 CU（8 次 LLM 调用，约 20 秒） |
| 开发 + 真实测试总花费 | ≈ 205.8 CU，其中 24.5 CU 用于三种模型组合的对比实验（见 [额度账本](docs/credit-ledger.md)） |

## 1. 架构

纯前端 Anna App：所有逻辑都在沙箱 iframe 里运行，只通过宿主 API（`llm`、`storage`、`files`、`upload`）和平台交互，没有 Executa 后端进程。

```
PDF ──pdf.js(浏览器)──▶ PaperDigest ──LLM 流水线──▶ Deck JSON ──▶ 版式引擎 ──┬─▶ HTML 预览
      (0 CU)            章节/图表/表格文字   (只填 JSON)      (校验/核对)    (12 种版式)   └─▶ .pptx / 无备注 .pptx / 演讲稿 .docx
```

- **Deck JSON 是唯一契约**：模型只负责填内容，预览和导出从同一份 JSON、同一套坐标渲染，所以预览即导出。
- **版式引擎**（[src/layouts/](src/layouts/)）：每种版式输出一组以英寸为单位的元素（文本框 / 矩形 / 椭圆 / 箭头 / 图片 / 表格），HTML 和 PPTX 两个渲染器各画一遍。文字适配用确定性的字宽估算（CJK / 拉丁字符分别计宽，宽字体按比例加宽），在字号范围内取最大可容纳字号。
- **主题**（[src/layouts/model.ts](src/layouts/model.ts)）：主题的 `style` 决定封面、章节页、标题区、页脚和装饰；所有装饰都是原生形状。
- **字体**：每个主题有标题 / 正文 / 大号数字三组“西文 + 中文”字体；用户可用 `FONT_CHOICES` 或自定义字体名覆盖（存在 `deck.meta.fonts`）。pptxgenjs 只能写一个字体名，导出时传 `"Latin::EastAsian"`，写完后在 slide XML 里拆成 `<a:latin>` 和 `<a:ea>`（[src/export/pptx.ts](src/export/pptx.ts)）。中文的“斜体”改用楷体。
- **导出**：编辑器的“导出”菜单有三项，都在浏览器里生成、0 CU。`buildPptx(deck, { notes })` 控制是否写演讲者备注；演讲稿由 [src/export/script.ts](src/export/script.ts) 用 JSZip 手写 WordprocessingML（不引入 docx 库，bundle 不变大），每页一节：标题、时长、累计时间、版式、出处和备注；备注为空时列出页面要点。默认主题是 `journal`（`DEFAULT_THEME`）。
- **PDF 解析**（[src/pdf/digest.ts](src/pdf/digest.ts)）：按字号 / 字体识别标题，双栏按列重排阅读顺序，处理 wrapfigure、跨栏表格、“Table 2:”标签与正文分离等情况；图框 = 图题上方（图）或上下方中文字更密的一侧（表）到最近正文行之间的区域。

| 平台能力 | 用途 |
|---|---|
| `llm.stream` | 大纲流式输出（NDJSON，一行一页） |
| `llm.complete` | 逐页内容、总结 + 追问、JSON 修复 |
| `llm.catalog` | 选模型 |
| `storage.*` | deck / 论文文本 / 截图 / 额度统计（单值上限 256 KiB，截图按需降为 JPEG） |
| `files.upload_init → PUT → upload_finalize → files.download` | 导出 .pptx / .docx 到浏览器下载目录（失败时回退到 `upload.inline` 链接，再回退到本地下载） |
| `system_prompt_addendum` + `open_app_view` | 聊天里 #PaperDeck 打开窗口并预填参数 |

### 两个构建目标

同一套源码，用编译期常量 `__WEB__` 区分；Anna 包里不含 web 专属代码，反之亦然。

| | Anna 版 | Web 版 |
|---|---|---|
| 构建 | `npm run build` → `bundle/` | `npm run build:web` → `dist-web/` |
| 模型 | Anna `llm.*` | OpenRouter 或用户自填的 OpenAI 兼容 API，用户自带 Key（[src/host/openrouter.ts](src/host/openrouter.ts)） |
| 存储 | Anna `storage.*` | 浏览器 IndexedDB（[src/host/idb.ts](src/host/idb.ts)） |
| 费用单位 | CU | 美元（OpenRouter 返回的实际值） |
| 案例 | 无 | [src/example/llama-zh.json](src/example/llama-zh.json)，打开时现场解析示例 PDF 并截图 |

- **Key**：默认存 sessionStorage，勾选“记住”才进 localStorage（[src/host/key.ts](src/host/key.ts)）。因为允许自填 API 地址，页面 CSP 不限制连接目标，靠 `script-src 'self'` 防止外来脚本读取 Key。
- **大纲 / 正文的 API**：设置里可选“用同一个”或“分开填”，每份包含地址、Key 和模型。地址留空为 OpenRouter，保存时核对模型 ID；填了其他地址则发一次极小的请求来验证（要求平台允许浏览器跨域调用），且换地址时不会沿用旧 Key。OpenRouter 上强制思考的模型（如 Gemini 3.8 Flash）自动设为低强度并多留输出额度。
- **模型**：没有默认模型，由用户填写，或点“获取模型列表”（请求 `地址/models`）挑选。模型不可用时直接报错，不会换成别的。
- **案例来源**：2026-12-11 用 Anna 真实生成（15 分钟 / 15 页，8.92 CU），再逐页对照论文改正不准确的表述。要换新案例：跑 `tests/e2e/real.mjs`，校订后把 `id` 设为 `example-llama`、清空 `figures` 和 `usage`。`fixtures/` 里是回归测试用的原始输出，不要改。
- **部署**：`.github/workflows/pages.yml`，推到 `main` 后发布到 GitHub Pages（需先在仓库 Settings → Pages 选 GitHub Actions）。

## 2. AI 流水线与省额度

| 步骤 | 调用 | 输入 | maxTokens |
|---|---|---|---|
| 大纲 | 1 × `llm.stream` | 压缩版：标题、摘要、每节前 220 字、图题列表 | 2200 |
| 逐页内容 | 每页 1 × `llm.complete` | 只给这一页引用的 1–2 个章节（≤ 5200 字）+ 该图表内的文字 | 1100 |
| 总结 + 追问 | 1 × `llm.complete` | 摘要、结论、局限、方法、实验各节开头 | 1400 |
| 修复 | 仅在 JSON 不合格时 | 错误信息和坏掉的 JSON | 700 |
| 章节过渡页 | 不调用 LLM | — | — |

1. **按步骤选模型。** 大纲决定整份 deck 的论证顺序，只有一次调用，交给 `gemini-3-flash-preview`；逐页内容和总结用 `qwen3.8-flash`（输入 129 / 输出 405 CU 每百万 tokens）。同一篇论文三种方案对比：全用 qwen 2.76 CU 但漏掉核心论点，全用 gemini 16.24 CU，组合 5.49 CU 且数字核对零警告（[额度账本](docs/credit-ledger.md#模型选择2026-12-08-实测)）。provider 报错时自动退回下一个模型。
2. **关闭 thinking**：推理 tokens 在 Qwen 上计入输出额度。
3. **system prompt 极短**；英文提示词 + 短键名压缩大纲输出。
4. **只传当前页引用的章节**；每一步显式设 `maxTokens`。
5. **不生图、不联网搜索**；解析、截图、校验、排版都在浏览器里完成。
6. **开发时 0 CU**：不在 Anna 里打开时自动启用 mock 宿主；真实返回录成 [fixtures/](fixtures/) 做回归测试。

**幻灯片组织**（[src/pipeline/prompts.ts](src/pipeline/prompts.ts)）：断言式标题；一页一个论点，配论文自己的证据；按汇报类型安排论证顺序；20 分钟以下不插章节页；总结页写该记住的论点并留讨论问题；讲稿告诉讲者看图的哪里。

**忠于原文**：zod 校验版式结构；数字核对（每个数字都要在原文 / 图题 / 表格文字里找到）；引文定位（模型给 ≤15 词原文片段，程序模糊匹配决定页码）。

## 3. 设计

界面按 [unslop](https://github.com/heydamir/unslop)（Damir Sokolovsky，CC BY 4.0）的流程审查和重做过：先列出“AI 味”的来源（紫色强调色、彩色色块卡片、800 字重、字符图标、居中堆叠首页、“话题：副标题”式标题），再定方向——一份学者手里的论文工作稿：纸色背景、墨色文字、细线分隔、衬线标题，出处以等宽页边注 `p.5 §3.1` 出现。4px 间距体系，暖中性色阶加一个墨蓝强调色，Lucide 线条图标，只用一种缓动曲线。

## 4. 本地开发

需要 Node 22+ 和 [uv](https://docs.astral.sh/uv/)。

```bash
npm install
npm run dev          # http://localhost:5173，自动使用 mock 宿主（0 CU）
npm test             # vitest：解析器、JSON 修复、数字/引文核对、版式溢出、主题、字体、pptx 结构、无备注导出、演讲稿 docx
npm run build        # 类型检查 + 打包到 bundle/ + bundle 合规检查
npm run dev:web      # web 版开发服务器
npm run build:web    # web 版打包到 dist-web/
node tests/e2e/web.mjs   # web 版全流程测试（假的 OpenRouter 响应，不花钱）
npm run validate     # anna-app validate --strict

# 在 Anna 本地 harness 里用真实 LLM 跑（会扣额度）
anna-app login --host https://staging.anna.partners
anna-app dev --bundle bundle --storage aps --no-watch --port 5180 --slug paperdeck --llm-app-slug paperdeck-dev
node tests/e2e/real.mjs tmp/run 15 zh                    # 端到端真实测试
MODEL=qwen3.8-flash node tests/e2e/real.mjs tmp/a 8 zh   # 所有步骤只用一个模型

# README 图片（0 CU）
node tests/e2e/shots.mjs                                 # 界面截图（需要上面的 harness 在跑）
npx vite tests/e2e/showcase --port 5191 --config vite.config.ts &
node tests/e2e/showcase/shoot.mjs docs/img               # 主题图集：录制的 deck + 从示例 PDF 截取的原图

# 发布
anna-app apps push && anna-app apps cut <version> && anna-app apps submit-review
```

其他：`tests/e2e/smoke.mjs`（mock 模式全流程）、`tests/e2e/pptx-render.ps1`（用本机 PowerPoint 渲染导出的 .pptx，做兼容性检查）。

## 5. 目录

```
src/
  main.tsx              连接宿主、启动
  host/anna.ts          SDK 薄封装：选模型、记账、存储、导出（mock.ts：离线宿主）
  pdf/                  digest.ts 版面分析；extract.ts pdf.js 适配；browser.ts 截图
  pipeline/             prompts.ts 提示词；run.ts 大纲/逐页/总结/校验/修复；json.ts 容错解析
  checks/               numbers.ts 数字核对；sources.ts 引文定位与页码
  schema/deck.ts        Deck JSON 与 12 种版式的 zod schema
  layouts/              model.ts 元素模型、主题、字体；fit.ts 文字适配；index.ts 版式
  export/pptx.ts        Deck → .pptx（可选不含备注）
  export/script.ts      Deck → 演讲稿 .docx
  store/                app.ts 状态与流程；persist.ts 存储布局与额度预估
  ui/                   App（首页/设置）、Outline、Editor、Appearance、CropModal、SlideView
samples/                示例论文（CC BY 4.0）
fixtures/               staging 上真实生成的 deck
tests/                  vitest 单元测试 + e2e 脚本
docs/                   额度账本、图片
```
