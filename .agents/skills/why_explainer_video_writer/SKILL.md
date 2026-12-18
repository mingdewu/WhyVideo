---
name: why_explainer_video_writer
description: Use this skill when the user wants to research, outline, write, revise, fact-check, or produce a Chinese “why” explainer video script (both 3–8 min punchy compact explainers and 9–25 min deep-dive explainers) about history, geography, business, food, culture, tourism, society, or technology.
---

# Why Explainer Video Writer (中文“为什么”强起伏知识视频文案生产 Skill)

## 1. 目标与核心定位

本 Skill 用于将**经过人工收集或审核的资料**，转化为一篇**开局抓人、有高低起伏、信息密度高、敢下清晰判断、零免责车轱辘腔**的中文“为什么”知识视频口播文案，同时支持 **3–8 分钟紧凑爆款短片（≤ 8 分钟自动开启紧凑三幕模式，默认推荐 5 分钟 / 3 章）** 与 **9–25 分钟深度长片（4–6 章）**。短片节拍细则见 [`references/compact-short-playbook.md`](./references/compact-short-playbook.md)。

### 五大核心铁律（根治“平、散、水、免责声明腔”）
1. **反差立靶 + 剥洋葱路线图（拒做剧透论文摘要）**：
   - 开篇前 20–30 秒必须从**看得见的具体物件、双标现象或反差账单**切入（如“国内盒子印保密，美国同款却列清配料表”），把靶子立稳；
   - 紧接着给出**层层剥笋的总路线图**（如“这事得分三层：头一层是牌照，再一层是历史，压轴一层是生意账本，这层才是重点”），让观众一眼看懂全片骨架，同时对压轴底牌产生强烈期待，严禁一上来像念论文摘要一样把数据底牌和免责条款全盘剧透。
2. **三幕抛物线递进，拒绝“123456 平行清单”**：
   - 全片死死围绕标题的“为什么”推进，严禁写成顺序对调也毫无影响的平行分点清单，必须走出**先立后破、有拐点、有对照**的叙事弧线：
     - **第一幕（立基座 / 先给公道）**：它凭什么能成立？最初解决了什么真问题、拿到了什么制度牌照或技术护城河？（先把合理性与情感/逻辑基点立住）
     - **第二幕（大拐弯 / 利益错位与核心冲突 —— 全片高潮）**：设计明确的认知拐点（“故事讲到这儿，就得拐个弯了” / “问题恰恰出在这儿”）——当时代变化、规则被透支或落到现实执行时，表面初衷与真实利益账本裂开了什么口子？爆出了什么风波、双标或反差结果？
     - **第三幕（参照系降维对照 & 本质穿透）**：拉出同行、海外或另一条路线的**硬核参照物做正面对照**（如药企研发费对比酒厂、保密路线对比公开标准路线），把内在动因与外部边界一刀劈透。
3. **以料定长，高密度硬货推进，零常识注水**：
   - **有多少硬料，定多长篇幅**：只有 3–5 个核心事实/研究的轻量题，坚决做成 **3–5 分钟（约 900–1400 字，2–3 章）** 的紧凑短片；只有具备厚重历史纵深 + 多轮现实冲突风波 + 多组参照对比的大题，才允许做 8–20 分钟长片。
   - **常识一句话过**：人人皆知的大白话常识（如“看手机会打断思路，不看手机也可能发呆”）最多一句话带过，严禁扩写成段；每 150–200 字必须推进一个新事件、新人物抉择、新账本数字或新参照对比。
   - **核心数据“一主一呼应”**：同一组统计数字或同一个案例全片只能在主场章节讲透 **1 次**（开篇或结尾最多极简点名呼应 1 次，不重复报长串数字），严禁跨章车轱辘复读。
4. **严谨留在后台，口播敢说人话、有锋芒（格杀免责刷屏）**：
   - 事实核查与证据分级严格留在 `evidence-cards` 阶段，零编造红线寸步不让；
   - 但在面向观众的口播正文中，**严禁每段甚至每三句就挂“可能、也许、未必、不代表所有、不能证明、还需要检验、不能据此推断”这类律师免责补丁**！确需交代样本或早期研究边界时，全章最多用 **1 句干净利落的大白话**点到为止，严禁防御性免责反客为主。
   - 剔除“老铁们是不是很神奇对吧”这类低幼塑料假互动，但**鼓励自然的推进式真设问**（如“凭什么它能不写？”“问题出在哪儿呢？”）以及**生活化参照物降维暴击金句**。
5. **耳治短句与一刀切收尾**：
   - 单句控制在 12–18 字左右，短促有呼吸感；
   - 结尾绝不机械背诵各章提纲，而是**扣回开篇靶子 + 拧紧表象与本质的核心反差 + 一两句有分量的余味金句**干净收束。

---

## 2. 固定执行流程 (Step-by-Step Workflow)

执行本 Skill 时，按照以下 10 个步骤受控推进：

### 阶段一：立项、选题锐化与资料校验（Step 1 - Step 2）
1. **接收输入与选题冲突感自检**：接收题目、目标受众、目标时长（默认推荐 4–5 分钟紧凑模式，大题可设 8–20 分钟）、已审核资料或 URL。
   - **缺资料拦截规则**：如果用户只给出一个标题而没有提供实质资料，**必须先停下来**要求用户提供资料，或先输出《待研究问题清单与建议资料来源》，**严禁直接假装完成历史或事实研究**。
   - **选题锐化提示**：若原题目像“为什么某做法未必有效”这样平淡且无悬念，在立项时主动基于现有资料给出 1–2 个更具**反差账单/双标冲突感**的切入角度供用户确认。
2. **生成 Brief（双向因果 + 以料定长）**：明确核心问题、总因果骨架（`short_answer` 点明内在驱动与外部条件/利益账本）、因果支柱（`causal_pillars`）、目标时长与匹配资料厚度的规划章节数（3–6 分钟短片规划 **2–3 章**；8–25 分钟长片规划 **4–6 章**）。数据结构符合 [`templates/brief.json`](./templates/brief.json)。

### 阶段二：证据提取与分型（Step 3 - Step 4）
3. **提取 Evidence Cards**：调用 [`prompts/01_extract_evidence.md`](./prompts/01_extract_evidence.md) 的规则，将资料拆解为独立的原子证据卡（数据结构见 [`templates/evidence-card.json`](./templates/evidence-card.json)），重点捕捉**反差数据、关键转折事件、利益成本账本与同行参照物**。
   - **单一主张原则**：每张卡片只包含**一个**具体事实主张。
   - **必填字段**：`evidence_id`、`source_url`、`source_type`、`reliability`、`evidence_summary`、`claim_type`。
4. **严格限定 `claim_type`**：每张证据卡必须标明事实属性（`verified_fact`、`disputed_claim`、`legend_or_anecdote`、`author_interpretation`；在工作台半自动流程中也兼容 `unverified_fact` 待核查线索）。

### 阶段三：构建抛物线大纲与人工审核门禁（Step 5 - Step 6）
5. **生成抛物线递进大纲**：调用 [`prompts/02_build_outline.md`](./prompts/02_build_outline.md)，基于已提取的 Evidence Cards 生成结构化大纲（数据结构见 [`templates/outline.json`](./templates/outline.json)）。
   - **单章单问 + 单章单因 + 叙事角色分工**：每一章必须写出 `direct_reason_to_title`（正面回答总标题“为什么”的一环），同时全片章节必须构成**【立基座/先给公道 → 拐个弯揭冲突/算真账 → 参照物对比点破】**的高低起伏弧线，严禁排成平铺直叙的平行清单，严禁把最后一章单独水成免责声明章。
6. **强制人工审核门禁（STOP & REVIEW）**：
   - 在开始写任何章节正文之前，**必须停下来要求用户审核 Brief、Evidence Cards 和 Outline**。
   - **未经用户明确确认，绝对不得开始正文写作。**

### 阶段四：逐章高密度撰写（Step 7 - Step 8）
7. **单章受控推进（带全局主线与节奏位置上下文）**：用户确认大纲后，调用 [`prompts/03_write_chapter.md`](./prompts/03_write_chapter.md)，**一次只写一个章节**（数据结构见 [`templates/chapter.json`](./templates/chapter.json)）。
8. **单章紧凑四步推演（短片快切、长片深挖）**：
   1. **承接缺口与冲突切入**（承接上一章悬念或拐点，直接摆出预期与现实的冲突）
   2. **底层机制与利益账本拆解**（正面回答“为什么”，讲透制度、技术或生意的运转齿轮）
   3. **硬核实证与参照对比**（绑定 `evidence_id`，用具体人物事件、账单数字或同行对比把道理砸实，常识绝不啰嗦，免责绝不刷屏）
   4. **锋利收束与拐点搭桥**（用一句有分量的判断钉住本章结论，顺势抛出下一层更深的矛盾引出下一章，去除“这就是第 X 层原因”的机械报数腔）

### 阶段五：全文脱脂统稿与事实风险扫描（Step 9 - Step 10）
9. **执行全文脱脂统稿（Full Script Editing）**：所有章节完成后，调用 [`prompts/04_edit_full_script.md`](./prompts/04_edit_full_script.md) 对全稿进行整合与清洗（数据结构见 [`templates/final-script.json`](./templates/final-script.json)）：
   - **开篇立靶与路线图检查**：确保开篇反差抓人、总路线图清晰且不重复第 1 章铺垫；
   - **脱脂去水与去免责刷屏**：砍掉跨章复读的同一组数据、大白话常识车轱辘，以及密集的“可能/也许/未必/有待检验”防御性补丁；
   - **一刀切有力收尾**：全片只保留唯一正式结尾，扣回开篇靶子、浓缩核心反差、留下一句硬核结论，严禁逐条背诵提纲，严禁加入新事实。
10. **执行事实风险审核（Fact & Risk Check）**：调用 [`prompts/05_fact_risk_check.md`](./prompts/05_fact_risk_check.md)，对照 [`references/quality-checklist.md`](./references/quality-checklist.md) 与 [`references/forbidden-claims.md`](./references/forbidden-claims.md)，输出结构化的**事实与表述风险清单**供人工拍板。

---

## 3. 真实性与安全红线 (Truthfulness & Safety Rules)

1. **零编造原则**：不得编造具体数字、年代、人名、引语、机构评价、法律条文、统计数据或历史事件。
2. **事实与传说隔离**：不得把 `legend_or_anecdote`（传说/轶事）写成 `verified_fact`（已证实历史）。引用坊间说法时用一句自然口语点明（如“坊间流传好几个版本，大意都差不多”），既真实又有故事感。
3. **无证据强制标记**：任何没有 `evidence_id` 支持的具体事实主张，必须在审核清单中显式标记为 `[需要人工核查]`（注意：最终给观众配音的纯口播稿中不得残留内部制作备注）。
4. **禁用无据绝对化与排外表达**：不使用“全世界只有”“所有外国人”“唯一原因”等无证据绝对化词，不煽动民族或地域对立（详见 [`references/forbidden-claims.md`](./references/forbidden-claims.md)）。**注意：不写无据绝对化 ≠ 每句话加“可能/也许/未必”！陈述已核实事实、账本结构与制度逻辑时，语气必须笃定、干脆。**
5. **严密的时空与程度区分**：明确区分**最早出现**、**最早有文字记录**、**最早规模化生产**、**最为流行/成为代表**四个不同概念。
6. **无资料不硬写 & 防死循环熔断（最多重写两次）**：缺资料先停下索取；任一阶段重写 2 次仍存在证据缺口则输出 `[需要人工决策]`。

---

## 4. 目录文件导航

- **数据结构模板 (`templates/`)**
  - [`templates/brief.json`](./templates/brief.json)：项目立项与范围定义模板
  - [`templates/evidence-card.json`](./templates/evidence-card.json)：单一事实主张证据卡模板
  - [`templates/outline.json`](./templates/outline.json)：自适应章数（短片 2–3 章 / 长片 4–6 章）抛物线大纲模板
  - [`templates/chapter.json`](./templates/chapter.json)：单章紧凑四步旁白文稿模板
  - [`templates/final-script.json`](./templates/final-script.json)：统稿后完整视频脚本与审核报告模板
- **分阶段执行提示词 (`prompts/`)**
  - [`prompts/01_extract_evidence.md`](./prompts/01_extract_evidence.md)：资料转证据卡与“以料定长”评估提示词
  - [`prompts/02_build_outline.md`](./prompts/02_build_outline.md)：证据卡转三幕抛物线大纲提示词
  - [`prompts/03_write_chapter.md`](./prompts/03_write_chapter.md)：单章高密度写作提示词
  - [`prompts/04_edit_full_script.md`](./prompts/04_edit_full_script.md)：全局脱脂去重、去免责腔与金句收尾提示词
  - [`prompts/05_fact_risk_check.md`](./prompts/05_fact_risk_check.md)：事实风险扫描提示词
- **参考规范与检查表 (`references/`)**
  - [`references/style-guide.md`](./references/style-guide.md)：高留存口播叙事、参照对比与断句规范
  - [`references/compact-short-playbook.md`](./references/compact-short-playbook.md)：3–8 分钟紧凑三幕短片秒级节拍表与节奏红线
  - [`references/quality-checklist.md`](./references/quality-checklist.md)：大纲、章节、全文、事实审核四份检查清单
  - [`references/forbidden-claims.md`](./references/forbidden-claims.md)：禁用夸张/排外/无证据表达及安全替换写法
