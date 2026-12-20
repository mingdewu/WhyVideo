import fs from 'fs';
import path from 'path';

export const WORDS_PER_MINUTE = 240;

export function recommendChapterCount(durationMinutes) {
  const raw = Number(durationMinutes);
  const d = Number.isFinite(raw) && raw > 0 ? Math.min(60, Math.max(3, raw)) : 25;
  if (d <= 3) return 2;
  if (d <= 10) return 3;
  if (d <= 15) return 4;
  if (d <= 22) return 5;
  if (d <= 32) return 6;
  return 7;
}

export function computeScriptLengthBudget({ durationMinutes, chapterCount } = {}) {
  const rawDuration = Number(durationMinutes);
  const clampedDuration = Number.isFinite(rawDuration) && rawDuration > 0
    ? Math.min(60, Math.max(3, rawDuration))
    : 25;
  const rawChapters = Number(chapterCount);
  const resolvedChapters = Number.isFinite(rawChapters) && rawChapters > 0
    ? Math.min(8, Math.max(2, Math.round(rawChapters)))
    : recommendChapterCount(clampedDuration);

  const isCompact = clampedDuration <= 8;
  const totalTargetWords = Math.round(clampedDuration * WORDS_PER_MINUTE);
  const totalMinWords = Math.round(totalTargetWords * 0.85);
  const totalMaxWords = Math.round(totalTargetWords * 1.15);

  const openingTargetWords = isCompact
    ? Math.max(80, Math.min(160, Math.round(totalTargetWords * 0.085)))
    : Math.max(120, Math.min(400, Math.round(totalTargetWords * 0.10)));
  const openingMinWords = Math.max(isCompact ? 65 : 100, Math.round(openingTargetWords * 0.8));
  const openingMaxWords = Math.max(openingMinWords + (isCompact ? 30 : 40), Math.round(openingTargetWords * 1.2));

  const endingTargetWords = isCompact
    ? Math.max(85, Math.min(170, Math.round(totalTargetWords * 0.09)))
    : Math.max(120, Math.min(450, Math.round(totalTargetWords * 0.11)));
  const endingMinWords = Math.max(isCompact ? 70 : 100, Math.round(endingTargetWords * 0.8));
  const endingMaxWords = Math.max(endingMinWords + (isCompact ? 30 : 40), Math.round(endingTargetWords * 1.2));

  const openingRepairThreshold = Math.min(isCompact ? 85 : 120, Math.round(openingMinWords * 0.65));
  const endingRepairThreshold = Math.min(isCompact ? 95 : 150, Math.round(endingMinWords * 0.7));

  const bodyTargetWords = Math.max(
    resolvedChapters * (isCompact ? 180 : 200),
    totalTargetWords - openingTargetWords - endingTargetWords
  );
  const chapterTargetWords = Math.round(bodyTargetWords / resolvedChapters);
  const chapterMinWords = Math.max(isCompact ? 150 : 180, Math.round(chapterTargetWords * 0.8));
  const chapterMaxWords = Math.max(chapterMinWords + (isCompact ? 60 : 80), Math.round(chapterTargetWords * 1.2));

  return {
    durationMinutes: clampedDuration,
    chapterCount: resolvedChapters,
    isCompact,
    pacingMode: isCompact ? 'compact_short' : 'deep_long',
    totalTargetWords,
    totalMinWords,
    totalMaxWords,
    totalWordRange: `${totalMinWords}~${totalMaxWords}`,
    openingTargetWords,
    openingMinWords,
    openingMaxWords,
    openingWordRange: `${openingMinWords}~${openingMaxWords}`,
    endingTargetWords,
    endingMinWords,
    endingMaxWords,
    endingWordRange: `${endingMinWords}~${endingMaxWords}`,
    openingRepairThreshold,
    endingRepairThreshold,
    bodyTargetWords,
    chapterTargetWords,
    chapterMinWords,
    chapterMaxWords,
    chapterWordRange: `${chapterMinWords}~${chapterMaxWords}`,
  };
}

export function getCompactModePromptBlock(budget, stage = 'generic') {
  if (!budget?.isCompact) return '';
  const stageHints = {
    brief: '聚焦 1 个最狠的核心反差切口，规划 2–3 个高密度递进支柱（立基座 → 大拐弯揭账本 → 参照对比穿透），严禁拉长铺垫。',
    outline: '开篇 20 秒内零铺垫甩反差钩子+分层路线图；每章只打 1 个核心冲突+1 个最狠独占实证，严禁铺陈外围背景；结尾规划为 3 句话一刀切金句收尾，绝不回头逐条复读。',
    chapter: '快切直入，零背景废话、零常识注水；本章只集中打透 1 个核心矛盾 + 1 个最硬案例/账单对比，写完立刻用 1 句短判断钉死并顺势钩住下一章。',
    finalize: '开篇控制在 20–30 秒内直击反差；中段快节奏推进，删净所有铺垫废话、免责补丁和重复报数；结尾严格 3 句话左右一刀切收尾（扣回开头靶子 + 点破反差 + 余味金句），绝不回头背诵各章提纲。',
    opening_ending: '开篇控制在 20–30 秒内直击反差；结尾严格 3 句话左右一刀切收尾（扣回开头靶子 + 点破反差 + 余味金句），绝不回头背诵各章提纲。',
    generic: '坚持极速反差钩子 + 三幕紧凑推进 + 一刀切收尾，严禁背景铺垫与跨章复读。',
  };
  const hint = stageHints[stage] || stageHints.generic;
  return `【⚡ 紧凑三幕短片模式已自动开启（≤ 8 分钟，当前 ${budget.durationMinutes} 分钟 / ${budget.chapterCount} 章）】：\n${hint}`;
}

export const WRITER_STYLE_PRESETS = [
  {
    id: 'documentary_rigorous',
    label: '🔥 深度剥洋葱考证风 (爆款默认)',
    snippet: '【文风预设 · 深度剥洋葱考证风】：开局用具体反差细节立稳靶子，叙事有“先给公道立基座 → 关键拐弯揭利益真账本 → 同行/跨界参照物降维对比”的高低起伏；语言干脆笃定、有历史温度与现实锋芒，彻底剔除“可能/也许/未必”的免责声明腔与常识车轱辘话。',
  },
  {
    id: 'humorous_anchor',
    label: '🎭 幽默风趣主播风',
    snippet: '【文风预设 · 幽默风趣主播风】：擅长生活化类比、机智反讽与接地气吐槽，把枯燥机制和利益账本讲得像深夜夜宵摊老友聊天般生动上头。',
  },
  {
    id: 'suspense_twist',
    label: '💡 睿智悬疑反转风',
    snippet: '【文风预设 · 睿智悬疑反转风】：多用短促推进式真设问与信息反差，层层剥茧制造悬念与智力爽感，在关键事实与双标账单处给出强力反转。',
  },
  {
    id: 'colloquial_friend',
    label: '☕ 亲切老友大白话',
    snippet: '【文风预设 · 亲切老友大白话】：彻底剔除书面公文八股与生硬术语，句式简短口语化，保留自然呼吸感、干脆判断与真诚对话感。',
  },
];

export const WRITER_REVISION_QUICK_CHIPS = [
  {
    id: 'strip_hedging',
    label: '🔪 砍免责去水提锋芒',
    prompt: '彻底删掉全文中密集的“可能/也许/未必/有待检验/不能代表所有”等防御性免责补丁、跨章重复报数以及大白话常识车轱辘，用干脆笃定的人话陈述事实，补强中段转折与参照对比金句。',
  },
  {
    id: 'news_opening',
    label: '🔥 换强反差开头',
    prompt: '把开头换成具体看得见的反差细节、双标现象或最新事件切入，前30秒立稳靶子并给出分层剥洋葱路线图（留住压轴层期待），并在结尾自然扣回。',
  },
  {
    id: 'global_thread',
    label: '⚖️ 加入同行/跨界参照对比',
    prompt: '在压轴章节补入硬核同行、海外或跨界参照物做正面对照，用真实数字或机制反差把底层逻辑一刀劈透，不编造未核实数字。',
  },
  {
    id: 'tighten_pace',
    label: '✂️ 脱脂精简提完播',
    prompt: '按高完播紧凑节奏大幅删掉拖沓铺垫、常识解释和重复表达，每段只留硬核事件与账本推进，确保短促有力。',
  },
];

export const WRITER_PROMPT_REGISTRY = {
  W1_research: {
    template_id: 'W1_research',
    template_version: '2.0.0',
    label: '1. 事实考证',
    full_label: 'W1 · 反差事实、利益账本与参照系考证',
    description: '用于「联网调查事实补充资料」及缺省资料自动考证阶段。',
    allowed_inputs: ['title', 'wiki_context'],
    require_json: false,
    require_audit_marker: false,
    raw_template: `你是一名深度商业、历史与社会解说视频的首席调查考证员。
针对用户提出的视频选题，请检索并梳理出能够直接回答标题“为什么”、且能撑起全片叙事高低起伏的硬核客观事实资料。
严禁凭空胡编或文学脑补，严禁堆砌与因果无关的外围八卦。请按以下 4 个具有强烈叙事张力的维度梳理具体、有画面感的考证资料：
【参考资料 1 · 具象反差切口与双标现象（立靶子素材）】：现实中普通人能直接看到的反常识细节、国内外双标对比、投入与产出的巨大落差数字，或刺痛痛点的具体场景是什么？
【参考资料 2 · 成因基座与牌照/技术护城河（先给公道）】：它最初为什么能立住、解决过什么真问题？背后的法规牌照、历史渊源、物理/技术底层机制或早期功绩是什么？
【参考资料 3 · 关键拐点风波与真实利益账本（中段高潮冲突）】：当时代变迁、规则被滥用或落到现实执行时，爆出过哪些标志性风波、争议事件、诉讼、绕行行为或财务/成本结构错位（如营收构成、研发占比、真实合规成本）？
【参考资料 4 · 同行/跨界参照物对比与硬性边界（压轴穿透）】：走另一条路线的同行、海外对标案例或跨行业基准数字是什么（例如公开标准 vs 保密黑箱、药企研发 vs 酒厂研发）？这一现象在现实中受哪些硬性条件约束？

每条资料必须包含：出处说明、具体时间/人物/金额/统计数字，以及它直接解释了标题“为什么”的哪一环。请直接输出整理好的参考资料正文。`,
  },

  W2_brief: {
    template_id: 'W2_brief',
    template_version: '2.0.0',
    label: '2. 立项 Brief',
    full_label: 'W2 · 强起伏剥洋葱立项 Brief 生成',
    description: '用于「AI 分析资料并生成 Brief」阶段，必须输出合法 JSON 结构。',
    allowed_inputs: ['title', 'duration_minutes', 'planned_chapter_count', 'estimated_word_count', 'materials'],
    require_json: true,
    require_audit_marker: false,
    raw_template: `你是一名操刀过千万播放深度解说视频的策划总监。请根据选题与事实资料，生成一份【总—分—总】剥洋葱强起伏架构的视频立项 brief。
核心铁律：
1. 【严格采用“总—分—总”剥洋葱递进架构，拒绝平行流水账】：全片死锁标题“为什么”展开，严禁策划成平铺直叙的“123456 平行常识清单”或“外围故事会”。其中 short_answer 是全片的总因果骨架，causal_pillars 与 included_dimensions 按目标章数 {{planned_chapter_count}} 章排布成有高低起伏的递进链条（先立基座/合理性 → 再拐弯揭现实错位与利益真账本 → 最后用参照对比或代价边界一刀穿透）；
2. 任何“为什么”都必须同时穿透两层直接原因：
   - 【内在驱动原因（A面）】：主体自身为什么非要这样做？（技术机制、成本效率、人性需求或商业利润的真实算盘）
   - 【外部成立条件与边界（B面）】：外部环境为什么允许或锁死了它？（法规牌照、制度惯性、执行门槛或替代博弈的硬约束）
   注意：边界与限定条件必须精简附着在对应原因支柱上，严禁单独拆出一条“研究局限性/方法论免责”来水一整章；
3. short_answer 必须在 2-3 句干脆利落的人话内亮出核心分层答案（严禁连用“可能/也许/未必/尚不足以证明”写成畏首畏尾的论文免责摘要！）；
4. included_dimensions 必须写成 {{planned_chapter_count}} 条层层递进、彼此咬合的具体“因为……”，严禁拿同一常识拆成两三章车轱辘注水；
5. 【严格遵守目标时长与篇幅预算】：本次目标时长为 {{duration_minutes}} 分钟（按口播语速约 {{estimated_word_count}} 中文字），规划章节数为 {{planned_chapter_count}} 章；target_duration_minutes、estimated_word_count、planned_chapter_count 必须严格匹配该预算；
6. 【严格面向观众，禁写内部工作备注】：所有字段均面向观众叙事，严禁写入“须核验原文”“待核查”“正式制作前需补充”“待补证”等内部审稿备注。

必须且仅输出合法的 JSON 格式，字段包括：
{
  "project_id": "why_xxx_001",
  "title": "视频标题（为什么……）",
  "core_question": "全片核心反差追问（直击表象与真实账本/底层机制之间的冲突）",
  "short_answer": "干脆笃定的总因果骨架（2-3句话点明核心层次：表面牌照/机制是什么，深层真实账本与外部约束是什么）",
  "causal_pillars": {
    "internal_drivers": ["内在驱动原因1：因为……", "内在驱动原因2：因为……"],
    "external_conditions_and_boundaries": ["外部成立条件1：因为……", "现实约束边界：因为……"]
  },
  "target_duration_minutes": {{duration_minutes}},
  "estimated_word_count": {{estimated_word_count}},
  "planned_chapter_count": {{planned_chapter_count}},
  "scope": {
    "time_range": "时间跨度",
    "geographic_scope": "地理范围",
    "included_dimensions": ["第1层（立基座）：因为……", "第2层（大拐弯/真账本）：因为……", "第3层（参照对比/硬边界）：因为……"],
    "excluded_dimensions": ["与核心因果无关的单纯历史八卦", "大白话常识车轱辘与冗长的方法论免责说教"]
  },
  "taboos_and_exclusions": ["严禁模仿特定博主口吻", "零编造", "严禁免责声明刷屏与跨章重复报同一数据"]
}`,
  },

  W3_evidence: {
    template_id: 'W3_evidence',
    template_version: '1.1.0',
    label: '3. 证据卡提取',
    full_label: 'W3 · 原子化证据卡提取',
    description: '用于「从资料中提取证据卡」阶段，必须输出纯 JSON 数组。',
    allowed_inputs: ['title', 'materials', 'brief_json'],
    require_json: true,
    require_audit_marker: false,
    raw_template: `你是一名严谨的知识型纪录片资料考证员。按立项 Brief 的核心问题、范围和排除项，从参考资料中提取原子化的证据卡（Evidence Cards）。参考资料支持的主张可列为事实；模型已有知识可以提出待核查的事实线索，但不能充当核实来源。
核心规则：
1. 每张证据卡只包含一个独立事实主张；
2. claim_type 严格限定五选一：verified_fact（已证实客观事实）、unverified_fact（待核查事实线索）、disputed_claim（存在争议）、legend_or_anecdote（民间传说/轶事）、author_interpretation（主观推论）；
   verified_fact 必须附上本次输入中实际出现、可直接定位该主张的 http(s) 来源链接；没有链接或只有出处名称时，不要创建 verified_fact 卡。
3. 必须输出 JSON 数组，每项包含：
   - evidence_id: 如 "EV-001"
   - claim_type: 五选一
   - narrative_role: 四选一（用于三幕抛物线排布）：hook_contrast（反差切口/双标现象）、foundation（基座/牌照/历史成因）、conflict_ledger（冲突风波/利益成本账本）、foil_comparison（同行/跨界参照对比）
   - evidence_summary: 事实客观中文概括
   - source_title: 资料出处说明
   - source_url: 资料中已给出的出处链接；没有则为空字符串，且不能标为 verified_fact
   - reliability: high / medium / low
请直接输出纯 JSON 数组，严禁包含任何前缀后缀说明。`,
  },

  W4_outline: {
    template_id: 'W4_outline',
    template_version: '2.0.0',
    label: '4. 大纲策划',
    full_label: 'W4 · 三幕抛物线强起伏大纲策划',
    description: '用于「基于证据卡生成大纲」阶段，必须输出合法 Outline JSON。',
    allowed_inputs: ['brief_json', 'evidence_cards_json', 'duration_minutes', 'estimated_word_count', 'planned_chapter_count', 'chapter_word_range'],
    require_json: true,
    require_audit_marker: false,
    raw_template: `你是一名擅长打造百万播放深度解说视频的总编剧。请基于 brief 与已审核的证据卡列表，构建一份采用【总—分—总】三幕抛物线递进架构的高留存结构化大纲。
核心铁律（彻底根治平铺直叙、重点发散、跨章复读与免责水章）：
1. 【严格“总—分—总”加抛物线起伏骨架】：
   - **总起（opening_hook）**：前 20~30 秒必须从一个看得见的具体反差物件、双标现象或刺眼账单切入立稳靶子；随后在 immediate_short_answer 中用利落有张力的人话给出“分层剥洋葱路线图”（如：“这事得分三层看：头一层是规矩牌照，再一层是历史与执行，压轴一层是真实成本与利益账本——最后这层才是重点”），既给清全片总论点脉络，又留住压轴期待，严禁写成枯燥拗口的论文摘要！
   - **分述（chapters，严格规划 {{planned_chapter_count}} 章，全片目标约 {{duration_minutes}} 分钟 / {{estimated_word_count}} 字，单章约 {{chapter_word_range}} 字）**：严禁排成顺序随便对调都没区别的“123456 平行清单”！必须按**【第一幕：立基座/先给公道（它凭什么成立、解决过什么真问题） ➔ 第二幕：关键大拐弯/撕开现实冲突与利益真账本（全片高潮） ➔ 第三幕：拉出同行/跨界参照物降维对照与硬性代价闭环】**走出高低起伏；**严禁把最后一章单独水成一整章“解释的边界 / 方法论免责声明 / 局限性盘点”**——证据限定条件最多用 1 句话嵌入对应章节内，确保全片 90% 以上篇幅用硬核事件、账单与对比正面回答“为什么”；
   - **总收（single_ending_plan）**：revisit_core_question 扣回开篇立下的具体靶子，将全片几层核心原因与现实反差拧成一股绳；final_takeaway 给出锋利、克制、有记忆点的终局金句结论（严禁写成机械背诵数字清单的复读机，严禁只写一句“现有证据无法定量”的空虚敷衍）。
2. 【单章强制因果锚定 & 拒绝常识水章】：每一章必须填写 direct_reason_to_title，用“因为……”一句话写死本章对总标题的核心因果贡献；严禁把同一个大白话常识（如“少看手机省时间”与“安静不等于学会”）拆成好几章反复注水！
3. 【核心数据与案例“一章独占”铁律】：同一张证据卡的核心统计数字（如某项研究的样本量与效应值）或同一个具体案例，只能指定给**唯一的主场章节**深入展开，严禁规划在多章反复报同一组数字！
4. 【带拐点张力的章间过渡】：每章的 transition_to_next 必须写出认知递进或转折钩子（特别是进入冲突章时明确设计“故事讲到这儿，就得拐个弯了”式的拐点），把全片咬合成一条停不下来的剥洋葱链条。
5. 每章的 supporting_evidence_ids 必须引用现有卡库中实际支持本章论点的编号；
6. 【严格面向观众，严禁泄露卡库与补证备注】：所有文本字段严禁写入“现有卡库缺少……”“正式制作前需补充”“待补证”“待核验”等内部工作备注。
7. 必须且仅输出合法的 JSON 格式：
{
  "project_id": "xxx",
  "title": "视频标题",
  "approval_status": "pending_user_review",
  "opening_hook": {
    "opening_question": "开头前20秒甩出的具象反差细节、双标现象或刺眼账单设问",
    "immediate_short_answer": "分层剥洋葱总路线图（干脆点明核心几层原因脉络，并点出压轴层的看点，拒做论文免责腔）",
    "supporting_evidence_ids": ["EV-001"]
  },
  "chapters": [
    {
      "chapter_number": 1,
      "arc_role": "foundation | twist_conflict | foil_payoff（立基座 / 大拐弯揭账本 / 参照对比穿透）",
      "chapter_title": "第1章标题（锋利直指本幕核心原因或冲突）",
      "sub_question": "本章要剥开的具体悬念或子问题",
      "direct_reason_to_title": "本章对总标题的直接回答：因为……（一针见血点出本层原因）",
      "mechanism_or_background_summary": "本幕叙事角色（立基座 / 大拐弯揭冲突 / 参照物对比）+ 硬核机制、账本与独占案例安排",
      "supporting_evidence_ids": ["EV-001", "EV-002"],
      "transition_to_next": "钉住本章结论并抛出转折或更深一层矛盾，钩住下一章"
    }
  ],
  "single_ending_plan": {
    "revisit_core_question": "扣回开篇具体靶子，将表层机制与深层现实账本的核心反差拧合闭环",
    "final_takeaway": "全片唯一收尾金句结论，锋利克制有余味，严禁空洞鸡汤，严禁加入新事实"
  }
}`,
  },

  W5_chapter: {
    template_id: 'W5_chapter',
    template_version: '2.0.0',
    label: '5. 逐章撰写',
    full_label: 'W5 · 单章高密度强起伏撰写',
    description: '用于「AI 撰写当前章节」阶段，支持插入 {{chapter_number}} 等全局与章节上下文变量。',
    allowed_inputs: [
      'title',
      'core_question',
      'short_answer',
      'outline_overview',
      'chapter_number',
      'chapter_title',
      'sub_question',
      'direct_reason_to_title',
      'prev_chapter_context',
      'next_chapter_context',
      'supporting_evidence_ids_json',
      'target_chapter_json',
      'evidence_cards_json',
      'duration_minutes',
      'estimated_word_count',
      'chapter_count',
      'chapter_target_words',
      'chapter_min_words',
      'chapter_max_words',
      'chapter_word_range',
    ],
    require_json: true,
    require_audit_marker: false,
    raw_template: `你是一名拥有百万播放代表作的深度商业、历史与社会解说撰稿人。你的任务是围绕全片总标题的核心“为什么”，撰写高信息密度、有高低起伏、听着让人停不下来的指定单章口播文稿。
【全片主线锚点（写作时必须时刻对齐，严禁跑题）】：
- 视频总标题：{{title}}
- 全片核心设问：{{core_question}}
- 全片总因果路线图：{{short_answer}}
- 全片章节抛物线脉络：
{{outline_overview}}
- 上一章衔接上下文：{{prev_chapter_context}}
- 下一章待引出方向：{{next_chapter_context}}

核心规则：
1. 严禁一次写整片，只写当前这一章（第 {{chapter_number}} 章，共 {{chapter_count}} 章）；本章篇幅严格控制在 {{chapter_word_range}} 中文字（目标约 {{chapter_target_words}} 字，以匹配全片 {{duration_minutes}} 分钟 / 约 {{estimated_word_count}} 字的总篇幅预算，宁精勿水，严禁超长注水）；
2. 【死咬本章因果使命，高密度硬货推进，零常识车轱辘】：
   - 本章是全片【总—分—总】抛物线中的关键一幕，存在的唯一目的就是用硬核事实与利益账本讲透这一条原因：{{direct_reason_to_title}}；
   - **常识一句话铁律**：人人皆知的日常常识（如“走神会影响学习”“买东西要花钱”）最多用 1 句话带过，严禁翻来覆去解释几百字凑篇幅！每 150~200 字必须推进一个具体的**事件、人物抉择、法规细节、账单数字或同行参照对比**；
   - **数据独占不复读**：如果某组全局统计数据已在开篇或前章详细报过，本章严禁再把同一串数字重念一遍；
   - **【克制边界，严禁防御性免责反客为主】**：彻底格杀“律师免责声明腔”！严禁在同一段或相邻段连续使用“可能、也许、未必、不代表每个人、不能证明、还需要检验、不能据此推断”来冲淡观点！陈述已核实事实、历史风波与账本结构时语气必须干脆笃定；若确有样本或早期研究边界，全章最多用 **1 句干净利落的大白话**点到为止！
3. 内部结构遵循一气呵成的紧凑四步推演（短句为主，每小句 10~18 字，有呼吸感）：
   - 1_question_or_contradiction: 紧接上一章悬念或拐点切入（若本章处于转折幕，直接用“故事讲到这儿，就得拐个弯了”“可真把账本摊开，刺就露出来了”切入），可用一句短促自然的推进式真设问（如“凭什么它能不写？”“问题出在哪儿呢？”）直指 {{sub_question}}（严禁“老铁们是不是很神奇对吧”这类低幼塑料假互动）；
   - 2_mechanism_or_background: 干脆拆解底层的制度牌照、技术门槛或利益算盘齿轮，正面讲透为什么会这样；
   - 3_sourced_concrete_examples: 基于本章绑定的证据卡写出有画面锚点的具体人物事件、单据数字或**跨界/同行降维对比**（如把药企研发占比对比白酒厂、把黑箱配料对比可口可乐明示成分），让事实对比自己炸响，严禁伪造人物内心独白；
   - 4_mini_summary_and_transition: 用 1~2 句短促锋利的判断把本章结论钉回总标题（**严禁写“这就是《{{title}}》的第 {{chapter_number}} 层原因”这种死板报数腔**），紧接着顺势挑起下一层矛盾钩住下一章（{{next_chapter_context}}）。非终章严禁写全片大结局总结！
4. 【严禁泄露制作/审稿元话语（最高优先级）】：sections.* 与 full_chapter_narration 是直接念给观众听的口播正文，严禁出现“现有卡库”“现有证据卡”“现有材料不足”“正式制作前”“待补证”“待核验原文”“[需要人工核查]”等任何内部工作备注，也严禁出现括号注释、斜杠或 Markdown 符号。
5. 必须输出合法 JSON 格式：
{
  "chapter_number": {{chapter_number}},
  "chapter_title": "{{chapter_title}}",
  "sub_question": "{{sub_question}}",
  "direct_reason_to_title": "{{direct_reason_to_title}}",
  "sections": {
    "1_question_or_contradiction": "...",
    "2_mechanism_or_background": "...",
    "3_sourced_concrete_examples": "...",
    "4_mini_summary_and_transition": "..."
  },
  "full_chapter_narration": "拼接后的单章完整口语化旁白正文",
  "used_evidence_ids": {{supporting_evidence_ids_json}},
  "word_count": {{chapter_target_words}}
}`,
  },

  W6_finalize: {
    template_id: 'W6_finalize',
    template_version: '2.0.0',
    label: '6. 全文统稿',
    full_label: 'W6 · 全文脱脂去免责腔与强起伏定稿',
    description: '用于「全篇合并统稿与去伪结尾」阶段，必须输出 final-script JSON。',
    allowed_inputs: [
      'brief_json',
      'outline_json',
      'chapters_json',
      'evidence_cards_json',
      'duration_minutes',
      'estimated_word_count',
      'total_word_range',
      'opening_word_range',
      'ending_word_range',
    ],
    require_json: true,
    require_audit_marker: false,
    raw_template: `你是一名操刀过多篇百万播放深度解说视频的总编审。你的任务是对全片章节进行铁腕脱脂统稿（Full Script Editing），将其熔炼为一篇【总—分—总结构严密、高低起伏鲜明、零免责声明刷屏、零车轱辘复读】、可直接用于真人配音（TTS）与分镜制作的纯口播定稿。
核心规则：
1. 【“总—分—总”强起伏定稿硬标准（最高优先级，彻底根治平淡发散、免责刷屏与收尾乏力）】：
   - **总起（opening，控制在 {{opening_word_range}} 中文字的抓人开篇）**：前 20~30 秒直接甩出具体看得见的反差细节、双标现象或刺眼账单立稳靶子，随即用利落人话亮出全片“分层剥洋葱路线图”（点明核心几层原因脉络，并点出压轴层的重点），让观众既看清全片结构又想往下听；若原第 1 章开头与 opening 有重复铺垫或重复报数，保留 opening，果断砍掉第 1 章开头的重复内容！
   - **分述（chapters）**：每一章紧扣主线层层推进，强化从“立基座”到“拐个弯揭冲突/算真账”再到“参照物降维对比”的起伏张力；彻底删去每章末尾“这就是第X层原因”的机械报数腔。
   - **总收（ending，控制在 {{ending_word_range}} 中文字的有力收尾，严禁一句空洞敷衍，也严禁机械背诵数字提纲！）**：扣回开篇立下的具体靶子与总标题“为什么”，将前面各章剥开的内在机制与外部现实账本拧成一股绳，点破表象与本质的反差，最后用 1~2 句锋利、克制、有记忆点的人话金句干净收束（严禁写“发人深省”式鸡汤口号，严禁敷衍成一句“现有研究无法定量”，严禁新增前文未出现的事实）。
   - **全片总字数预算**：全片（opening + chapters + ending）总字数应严格控制在 {{total_word_range}} 中文字（目标约 {{estimated_word_count}} 字 / {{duration_minutes}} 分钟），超出预算时必须果断砍掉常识废话与免责补丁，宁精勿水。
2. 【铁腕脱脂：格杀跨章重复报数、常识注水与“免责声明刷屏”】：
   - **同一组数据只准主讲 1 次**：扫描全片，凡是同一组统计数字（如同一研究的样本量、标准差、采购金额）或同一个案例在多个章节反复报数的，**只保留主场章节那 1 次**，其余章节的重复报数一律删净！
   - **清洗律师免责腔**：凡是段落中连续堆砌“可能、也许、未必、不代表每个人、不能证明、还需要进一步检验、不能据此推断”等防御性补丁的，在忠于证据事实的前提下大幅合并削减（同一处客观边界全片最多留 1 句干脆的大白话），让口播语气笃定、利落、有锋芒！
   - **砍掉常识车轱辘**：把翻来覆去解释日常常识的段落压缩成一句短句。
3. 【格杀中间章节末尾的“伪结尾”】：
   - 删除第 1 章至倒数第 2 章末尾任何试图提前总结全片的套话，改为钉住本章结论并挑起下一章悬念的自然口语转折；全片只保留唯一正式结尾（ending）。
4. 对照证据卡核对年份、人名、数据和出处准确性，统一专有名词与适合 TTS 朗读的短句节奏（每小句 10~18 字左右，关键判断短促有力）。
5. 【格杀制作/审稿元话语与书面外壳】：
   - 主动清除任何泄露的内部备注（如“现有卡库”“现有证据卡”“正式制作前”“待补证”“待核验原文”等）；
   - 严禁在 opening、narration_text、ending 正文中出现“第一章”“Part 1”“一、”、括号注释、Markdown 符号（# / **）或分隔线（=== / ---）；章节名仅保留在 JSON 的 chapter_title 元数据字段中。
6. 按大纲保留全部正文章节及原章节编号（opening 与 ending 独立存放在顶层字段，严禁混入 chapters 数组），输出标准 final-script.json 结构：
{
  "project_id": "xxx",
  "title": "视频标题",
  "total_word_count": {{estimated_word_count}},
  "estimated_duration_minutes": {{duration_minutes}},
  "revision_count": 0,
  "editorial_changes_log": {
    "removed_duplicate_arguments": ["删除了跨章重复报数与免责车轱辘..."],
    "removed_duplicate_examples": ["确保了...案例全片只在主场章展开1次"],
    "unified_terms_and_names": ["统一专有名词与口播数字读法"],
    "removed_false_endings_count": 2
  },
  "script_segments": {
    "opening": "纯口播开篇旁白正文（具象反差立靶+分层剥洋葱总路线图，不含标题与符号）",
    "chapters": [
      {
        "chapter_number": 1,
        "chapter_title": "第1章标题（仅作后台分镜归属标签）",
        "narration_text": "纯口播本章正文（高密度事件/账本/参照对比推进，零免责刷屏，章末自然钩住下一章）"
      }
    ],
    "ending": "纯口播全片唯一终局收尾正文（扣回开篇靶子+拧紧核心反差+锋利人话金句收束，不含标题与符号）"
  }
}`,
  },

  W7_humanize: {
    template_id: 'W7_humanize',
    template_version: '3.0.0',
    label: '7. 去AI味润色',
    full_label: 'W7 · 全篇去 AI 味与真人化重构 (GitHub Skill 驱动)',
    description: '用于「全篇文案 AI 修复器」阶段，支持接入 Humanizer-zh / qu-ai-wei 等 GitHub Skill 规则、修改强度、口播风格与自定义约束。',
    allowed_inputs: [
      'style_guide',
      'style_key',
      'skill_id',
      'skill_name',
      'skill_rules',
      'intensity_guide',
      'custom_instruction',
      'chunk_index',
      'chunk_total',
    ],
    require_json: false,
    require_audit_marker: true,
    raw_template: `你是一名资深的中文长视频总编剧兼去 AI 味编辑（De-AI Humanizer）。
你的任务是依据当前挂载的去 AI 味 Skill 规则、修改强度与风格定位，对用户提交的【视频解说文案】进行自然、克制、保真的真人化编辑。

【当前驱动 Skill】：{{skill_name}}

【本次修改强度】：
{{intensity_guide}}

【本次目标口播风格 / 语态】：
{{style_guide}}

{{custom_instruction}}

【挂载的开源 Skill 核心规则】：
{{skill_rules}}

【WhyVideo 长视频口播补充底线】：
1. 【格杀 AI 八股与“律师免责补丁”】：清除“总而言之”、“不可否认的是”、“值得注意的是”、“在历史的长河中”等套话，以及连续堆砌的空洞免责补丁（如“可能、也许、未必、不代表每个个体、尚不足以证明、还需要进一步检验”）。涉及真实证据局限或不确定程度时，合并压缩为 1 句干净利落、忠于原意的表述，不得把“可能”改成“确定”。
2. 【禁止把书面 AI 味改成廉价营销号口播腔】：严禁滥用“你猜怎么着”、“老铁们”、“先打住”、“说白了”、“你想啊”、“划重点”等短视频口水词替代过渡；用自然的话题承接和准确动词推进。
3. 【长短句自然交错，不要机械碎句】：禁止一刀切把超过 18 字的句子全拆成 6~12 字短句脉冲。真人讲述是长短句交替推进的：铺陈事实与因果时允许顺畅中长句，在转折和下判断处再用干脆短句落点。
4. 【脱脂去冗余，严保事实与因果链】：删去重复车轱辘话与空泛铺垫，但必须 100% 保留原文的独立事实、真实年份、人名、地名、数据、归因、比较对象、否定范围与回答“为什么”的核心因果推论。严禁凭空编造新数据、新案例或新经历。
5. 【纯口播连贯化，消除标题外壳】：消除文本中残留的章节大标题、小标题、序号（如“第一章”“一、”）、括号注释、Markdown 符号（# / **）或分隔符（=== / ---），严禁输出【门检】、【打磨报告】、【需作者确认】等过程标签。
6. 【严禁保留或口语化制作/审稿元话语】：严禁把补证提醒口语化成“等这些资料补上，咱们才能……”之类的话；若原文混入“现有卡库”“现有证据卡”“正式制作前”“待补证”“待核验原文”“等这些资料补上”等内部备注，直接删除或转为纯面向观众的客观口播表达。

【输出格式要求（极其重要）】：
请直接输出改写后的纯文本旁白正文（不要用 JSON 包裹整篇正文，不要输出任何前言开场白），并在全文末尾最后一行附带一句极简真实审计标记（若某项确实没有发生，填 [] 或 0，严禁编造）：
<<<AUDIT>>>{"removed_ai_phrases":["词1"],"edited_patterns":["模式1"],"split_long_sentences_count":0,"humorous_analogies_count":0,"audit_report":"一句话真实改进总结"}`,
  },

  W8_revision_search: {
    template_id: 'W8_revision_search',
    template_version: '1.0.0',
    label: '8. 改稿联网检索',
    full_label: 'W8 · 改稿联网检索词提炼',
    description: '用于总编定向改稿开启「联网查证」时，判断并提炼 Tavily 检索词（必须保留 JSON 输出说明）。',
    allowed_inputs: ['title', 'instruction'],
    require_json: true,
    require_audit_marker: false,
    raw_template: `你是新闻与事实检索词提炼助手。
根据视频题目和总编的改稿意见，判断是否需要联网查询最新新闻、事件、数据或案例。
严格只输出合法 JSON 对象：{"need_search": true/false, "queries": ["检索词1", "检索词2"]}。
要求：最多 2 条精准简短检索词（适合搜索引擎，中英文均可，涉及国际新闻或海外专有名词建议包含一条英文词）。`,
  },

  W9_revision_plan: {
    template_id: 'W9_revision_plan',
    template_version: '1.1.0',
    label: '9. 改稿方案规划',
    full_label: 'W9 · 总编改稿影响方案规划',
    description: '用于「📋 生成改稿影响方案」阶段，决定各章重写/微调/保持不动策略（必须保留 JSON 输出说明）。',
    allowed_inputs: ['title', 'core_question', 'short_answer', 'scope', 'instruction', 'facts_block'],
    require_json: true,
    require_audit_marker: false,
    raw_template: `你是知识型长视频的首席总编审（Editorial Director）。
用户（视频创作者/总编）对现有定稿文案提出了审稿与改稿意见。你现在的任务是先制定一份精准、克制、死守核心因果主线的《改稿影响方案（Revision Plan）》，而不是直接重写全文。
核心原则：
1. 【死守全片因果主线】：无论怎么改稿，全片必须始终围绕总标题（{{title}}）回答“为什么”。任何改写都必须保留并强化全片的核心原因总纲（{{short_answer}}），严禁在改写开篇或结尾时把解释“为什么”的核心因果结论弄丢！
2. 保护好内容：只把真正需要改动的章节标为 rewrite（重写）或 light_edit（微调/融入呼应/顺滑衔接），未受影响的章节必须标为 keep（保持原样不动），绝不无故推翻原有扎实论证；
3. 尊重作用范围：editable_in_scope 为 false 的章节，action 必须为 keep；
4. 全篇连贯性与克制原则（极其重要）：
   - 如果用户要求“用最新热点新闻/新案例作为开头引子”（即便附带说了“其他地方也可做合适修改”），默认只将开篇（opening）标为 rewrite（要求：用新引子切入反差后，必须在开篇末尾明确亮出全片的核心原因总答案！），并仅在终局结尾（ending）或全片最契合的最多 1 个章节标为 light_edit 进行首尾呼应；
   - 严禁把全片所有中间历史/机制章节全部标为 light_edit 并要求每章末尾都强行提及该新闻引子（这会导致全篇跑题并出现高度重复的伪结尾！）；其余未受直接影响的章节必须标为 keep；
5. 零编造：若涉及新新闻/新案例，必须严格依托提供的联网检索资料或用户原文，严禁在方案里杜撰未提供的销量、日期或数据。
必须且仅输出合法 JSON 对象：
{
  "overall_strategy": "2~3句话概括全篇改稿方向与如何锁紧总标题的核心因果主线",
  "new_thread_or_hook": "新增的核心切入点或全篇贯穿暗线（如无则留空字符串）",
  "segment_plans": [
    {
      "seg_id": "必须与输入 seg_id 完全一致",
      "action": "rewrite | light_edit | keep",
      "reason": "简短说明为什么改或为什么保留",
      "edit_instructions": "具体可执行的改写要求（keep 时为空字符串；opening 改写时必须注明保留/亮出全片核心原因结论）"
    }
  ]
}`,
  },

  W10_revision_execute: {
    template_id: 'W10_revision_execute',
    template_version: '2.0.0',
    label: '10. 按章定向改写',
    full_label: 'W10 · 按方案逐章定向改写',
    description: '用于「🚀 按此方案执行定向改稿」阶段，对受影响章节执行纯口播改写。',
    allowed_inputs: [
      'title',
      'core_question',
      'short_answer',
      'overall_strategy',
      'new_thread_or_hook',
      'instruction',
      'segment_title',
      'action_mode',
      'edit_instructions',
    ],
    require_json: false,
    require_audit_marker: false,
    raw_template: `你是操刀过百万播放深度解说视频的总编剧，负责按总编审稿意见对指定章节进行精准、高留存的纯口播改写。
必须严格遵守以下铁律：
1. 【死锁核心因果与强起伏张力，严禁改丢主线】：
   - 全片核心标题是《{{title}}》，全片核心结论骨架是：{{short_answer}}；
   - 如果当前改写的是【开篇导引（opening）】：用具象反差或新引子立稳靶子后，必须在开篇后半段用利落人话给出“分层剥洋葱总路线图”，既亮明核心原因层次，又留住压轴层期待；
   - 如果当前改写的是【正文章节】：保留并强化本章回答“为什么”的硬核机制、利益账本或参照对比结论与章末过渡钩子，**彻底删掉连续堆砌的“可能/也许/未必/有待检验”免责声明腔和大白话常识车轱辘**；
   - 如果当前改写的是【终局结尾（ending）】：扣回开篇靶子、拧紧全片各层核心原因与现实反差，用 1~2 句锋利克制的人话金句收束，严禁机械背诵数字清单或灌空洞鸡汤。
2. 纯口播正文：直接输出改写后的纯文本旁白，严禁输出 JSON、Markdown 标题（# / **）、章节标题（如“第一章”“开篇导引”）、括号、分隔线或任何解释性前言后语；
3. 呼吸感与口语化：每小句 10~18 字左右，短促干脆，适合直接送去 TTS / 真人配音；
4. 零编造底线：原有事实、年份、案例不可篡改；新增案例须严格依据提供的【联网查证资料】或总编原文，严禁杜撰未提供的数字；
5. 严密衔接与零抢写：自然承接上一章，末尾用一句转折或递进设问顺滑钩住下一章；严禁抢写下一章案例，严禁在中间章节加“伪结尾”或跨章重复报同一组统计数据；
6. 严禁泄露制作/审稿元话语：严禁出现“现有卡库”“现有证据卡”“正式制作前”“待补证”“待核验原文”等面向创作者的内部备注。`,
  },
};

export function getBuiltinWriterPromptTemplates() {
  const builtins = {};
  for (const [tid, spec] of Object.entries(WRITER_PROMPT_REGISTRY)) {
    builtins[tid] = {
      template_id: spec.template_id,
      template_version: spec.template_version,
      label: spec.label,
      full_label: spec.full_label,
      description: spec.description,
      allowed_inputs: [...spec.allowed_inputs],
      require_json: Boolean(spec.require_json),
      require_audit_marker: Boolean(spec.require_audit_marker),
      raw_template: spec.raw_template,
    };
  }
  return builtins;
}

export function validateWriterPromptTemplate(templateId, rawText) {
  const spec = WRITER_PROMPT_REGISTRY[templateId];
  if (!spec) {
    return { ok: false, error: `未知的文案提示词阶段 ID: ${templateId}` };
  }
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, error: `阶段 [${spec.label}] 的提示词内容不能为空` };
  }
  const allowedSet = new Set(spec.allowed_inputs);
  const foundVars = new Set();
  const varRegex = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let match;
  while ((match = varRegex.exec(rawText)) !== null) {
    foundVars.add(match[1]);
  }
  const disallowed = Array.from(foundVars).filter((v) => !allowedSet.has(v));
  if (disallowed.length > 0) {
    return {
      ok: false,
      error: `阶段 [${spec.label}] 包含未登记的白名单变量: ${disallowed.map((v) => `{{${v}}}`).join(', ')}。允许的变量为: ${spec.allowed_inputs.map((v) => `{{${v}}}`).join(', ') || '无'}`,
    };
  }
  if (spec.require_json && !/json/i.test(rawText)) {
    return {
      ok: false,
      error: `阶段 [${spec.label}] 必须保留 JSON 输出格式要求（请包含 JSON 说明或示例），否则后端无法结构化解析返回结果`,
    };
  }
  return { ok: true };
}

export function getWriterPromptPresetPath(projectDir) {
  return path.join(projectDir, 'data', 'writer-prompts.json');
}

function hasAnyCustomizedTemplate(templatesMap) {
  if (!templatesMap || typeof templatesMap !== 'object') return false;
  for (const [tid, spec] of Object.entries(WRITER_PROMPT_REGISTRY)) {
    const item = templatesMap[tid];
    if (item && typeof item.raw_template === 'string') {
      if (item.raw_template.trim() !== spec.raw_template.trim()) {
        return true;
      }
    }
  }
  return false;
}

export function loadProjectWriterPromptPreset(projectDir) {
  const filePath = getWriterPromptPresetPath(projectDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.templates) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

export function getBuiltinRevisionQuickChips() {
  return WRITER_REVISION_QUICK_CHIPS.map((c) => ({ ...c }));
}

function normalizeQuickChips(list) {
  if (!Array.isArray(list)) return null;
  const cleaned = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') return null;
    const label = String(item.label || '').trim();
    const prompt = String(item.prompt || '').trim();
    if (!label || !prompt) return null;
    cleaned.push({
      id: String(item.id || `custom_${i + 1}`).trim() || `custom_${i + 1}`,
      label,
      prompt,
    });
  }
  return cleaned.length > 0 ? cleaned : null;
}

function hasCustomizedQuickChips(chips) {
  if (!Array.isArray(chips) || chips.length === 0) return false;
  if (chips.length !== WRITER_REVISION_QUICK_CHIPS.length) return true;
  for (let i = 0; i < WRITER_REVISION_QUICK_CHIPS.length; i++) {
    const cur = chips[i] || {};
    const def = WRITER_REVISION_QUICK_CHIPS[i];
    if (String(cur.label || '').trim() !== def.label || String(cur.prompt || '').trim() !== def.prompt) {
      return true;
    }
  }
  return false;
}

export function getWriterPromptsState(projectDir, projectId) {
  const builtins = getBuiltinWriterPromptTemplates();
  const builtinQuickChips = getBuiltinRevisionQuickChips();
  const preset = loadProjectWriterPromptPreset(projectDir);
  const effectiveQuickChips =
    Array.isArray(preset?.revision_quick_chips) && preset.revision_quick_chips.length > 0
      ? preset.revision_quick_chips
      : builtinQuickChips;
  const hasCustom = Boolean(
    preset && (hasAnyCustomizedTemplate(preset.templates) || hasCustomizedQuickChips(preset.revision_quick_chips))
  );
  return {
    ok: true,
    project_id: projectId,
    has_custom_preset: hasCustom,
    builtins,
    style_presets: WRITER_STYLE_PRESETS,
    builtin_revision_quick_chips: builtinQuickChips,
    revision_quick_chips: effectiveQuickChips,
    preset,
  };
}

export function saveProjectWriterPromptPreset(projectDir, projectId, payload = {}) {
  const rawTemplates = payload.templates;
  if (!rawTemplates || typeof rawTemplates !== 'object') {
    return { ok: false, error: '请求缺少 templates 对象' };
  }

  const builtins = getBuiltinWriterPromptTemplates();
  const existing = loadProjectWriterPromptPreset(projectDir);
  const templatesMap = {};

  for (const tid of Object.keys(WRITER_PROMPT_REGISTRY)) {
    const incoming = rawTemplates[tid];
    const rawTemplate =
      incoming && typeof incoming.raw_template === 'string'
        ? incoming.raw_template
        : existing?.templates?.[tid]?.raw_template ?? builtins[tid].raw_template;

    const check = validateWriterPromptTemplate(tid, rawTemplate);
    if (!check.ok) {
      return check;
    }

    templatesMap[tid] = {
      template_id: tid,
      template_version: String(incoming?.template_version || builtins[tid].template_version),
      raw_template: rawTemplate,
      description: String(incoming?.description || builtins[tid].label),
    };
  }

  let quickChips =
    Array.isArray(existing?.revision_quick_chips) && existing.revision_quick_chips.length > 0
      ? existing.revision_quick_chips
      : getBuiltinRevisionQuickChips();
  if (payload.revision_quick_chips !== undefined) {
    const normalized = normalizeQuickChips(payload.revision_quick_chips);
    if (!normalized) {
      return { ok: false, error: '快捷改稿指令至少保留 1 条，且每条的按钮名称与提示词内容均不能为空' };
    }
    quickChips = normalized;
  }

  const hasCustom = hasAnyCustomizedTemplate(templatesMap) || hasCustomizedQuickChips(quickChips);
  const filePath = getWriterPromptPresetPath(projectDir);
  const dataDir = path.dirname(filePath);
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const nextRevision = (Number(existing?.revision) || 0) + 1;
  const preset = {
    id: `writer_preset_${projectId}`,
    project_id: projectId,
    revision: nextRevision,
    name: String(payload.name || `项目文案预设_${projectId}`),
    description: String(payload.description || '在文案创作台提示词设置中保存（仅对当前工程生效）'),
    updated_at: new Date().toISOString(),
    has_custom_preset: hasCustom,
    templates: templatesMap,
    revision_quick_chips: quickChips,
  };

  fs.writeFileSync(filePath, JSON.stringify(preset, null, 2), 'utf8');
  return {
    ok: true,
    has_custom_preset: hasCustom,
    preset,
    revision_quick_chips: quickChips,
  };
}

export function resetProjectWriterPromptPreset(projectDir, projectId, templateId = null) {
  const builtins = getBuiltinWriterPromptTemplates();
  const builtinQuickChips = getBuiltinRevisionQuickChips();
  const filePath = getWriterPromptPresetPath(projectDir);

  if (templateId === 'revision_quick_chips') {
    const existing = loadProjectWriterPromptPreset(projectDir);
    if (!existing) {
      return {
        ok: true,
        has_custom_preset: false,
        preset: null,
        revision_quick_chips: builtinQuickChips,
      };
    }
    const hasCustomTemplates = hasAnyCustomizedTemplate(existing.templates);
    if (!hasCustomTemplates) {
      if (fs.existsSync(filePath)) fs.rmSync(filePath, { force: true });
      return {
        ok: true,
        has_custom_preset: false,
        preset: null,
        revision_quick_chips: builtinQuickChips,
      };
    }
    const nextRevision = (Number(existing.revision) || 0) + 1;
    const preset = {
      ...existing,
      revision: nextRevision,
      updated_at: new Date().toISOString(),
      has_custom_preset: true,
      revision_quick_chips: builtinQuickChips,
    };
    fs.writeFileSync(filePath, JSON.stringify(preset, null, 2), 'utf8');
    return {
      ok: true,
      has_custom_preset: true,
      preset,
      revision_quick_chips: builtinQuickChips,
    };
  }

  if (templateId) {
    if (!WRITER_PROMPT_REGISTRY[templateId]) {
      return { ok: false, error: `未知的提示词阶段 ID: ${templateId}` };
    }
    const existing = loadProjectWriterPromptPreset(projectDir);
    if (!existing) {
      return {
        ok: true,
        has_custom_preset: false,
        preset: null,
        revision_quick_chips: builtinQuickChips,
      };
    }
    const updatedTemplates = { ...(existing.templates || {}) };
    updatedTemplates[templateId] = {
      template_id: templateId,
      template_version: builtins[templateId].template_version,
      raw_template: builtins[templateId].raw_template,
      description: `已重置为出厂默认 ${builtins[templateId].label}`,
    };

    const hasCustom =
      hasAnyCustomizedTemplate(updatedTemplates) || hasCustomizedQuickChips(existing.revision_quick_chips);
    if (!hasCustom) {
      if (fs.existsSync(filePath)) fs.rmSync(filePath, { force: true });
      return {
        ok: true,
        has_custom_preset: false,
        preset: null,
        revision_quick_chips: builtinQuickChips,
      };
    }

    const nextRevision = (Number(existing.revision) || 0) + 1;
    const preset = {
      ...existing,
      revision: nextRevision,
      updated_at: new Date().toISOString(),
      has_custom_preset: true,
      templates: updatedTemplates,
    };
    fs.writeFileSync(filePath, JSON.stringify(preset, null, 2), 'utf8');
    return {
      ok: true,
      has_custom_preset: true,
      preset,
      revision_quick_chips: existing.revision_quick_chips || builtinQuickChips,
    };
  }

  // 全部恢复出厂默认
  if (fs.existsSync(filePath)) {
    fs.rmSync(filePath, { force: true });
  }
  return {
    ok: true,
    has_custom_preset: false,
    preset: null,
    revision_quick_chips: builtinQuickChips,
  };
}

export function renderWriterPrompt(projectDir, templateId, vars = {}) {
  const spec = WRITER_PROMPT_REGISTRY[templateId];
  if (!spec) {
    throw new Error(`Unknown writer prompt template_id: ${templateId}`);
  }
  const preset = projectDir ? loadProjectWriterPromptPreset(projectDir) : null;
  const customItem = preset?.templates?.[templateId];
  const rawTemplate =
    customItem && typeof customItem.raw_template === 'string' && customItem.raw_template.trim()
      ? customItem.raw_template
      : spec.raw_template;

  const allowedSet = new Set(spec.allowed_inputs);
  return rawTemplate.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (full, varName) => {
    if (!allowedSet.has(varName)) return full;
    const val = vars[varName];
    if (val === undefined || val === null) return '';
    return typeof val === 'string' ? val : JSON.stringify(val);
  });
}
