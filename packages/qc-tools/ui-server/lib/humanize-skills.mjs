import fs from 'fs';
import path from 'path';
import { rootDir } from './config.mjs';

export const DEFAULT_HUMANIZE_SKILL_ID = 'humanizer_zh';
export const DEFAULT_HUMANIZE_STYLE_ID = 'preserve_original';
export const DEFAULT_HUMANIZE_INTENSITY_ID = 'balanced';

const VOICEOVER_ADAPTATION_NOTE = [
  '【WhyVideo 长视频口播纯文本适配说明（高于上述文件中的 Markdown/标题保留约定）】：',
  '- 当前输出将直接用于中文长视频旁白配音（TTS / 真人录播）与字幕切镜，不是排版文档。',
  '- 必须消除章节标题、编号（如“第一章”“一、”）、括号注释、Markdown 标记（# / **）及分隔符（=== / ---）。',
  '- 统一使用中文全角标点；按长短句自然交替打磨听感呼吸节奏，不要机械一刀切碎句。',
  '- 严禁在正文输出任何编辑过程说明、门检标签、打磨报告、自评分或待确认清单；仅在文末最后一行按要求附带 <<<AUDIT>>> 标记。',
].join('\n');

const ENGLISH_TO_CHINESE_BRIDGE_NOTE = [
  '【跨语言应用说明】：',
  '- 上述英文 Skill 规则用于指导简体中文长视频解说文案的去 AI 味编辑。',
  '- 请将其对应的核心原则（砍空话铺垫、去假对比、去三段式堆砌、去意义拔高、去结构装腔、保留真实信息与确定程度）直接映射到中文表达，最终严格输出自然地道的简体中文旁白正文，不要夹杂英文解释。',
].join('\n');

export const HUMANIZE_SKILL_PRESETS = [
  {
    id: 'humanizer_zh',
    label: 'Humanizer-zh (op7418)',
    short_label: 'Humanizer-zh',
    badge: '25k★ · 31项中文规则 · 推荐',
    description: '基于 blader/humanizer v3.0 汉化重构的 31 项中文 AI 痕迹检查点（A–F 组），强调克制保真、不乱编数据、不盲目套黑名单。',
    source_repo: 'op7418/Humanizer-zh',
    source_url: 'https://github.com/op7418/Humanizer-zh',
    license: 'MIT',
    local_path: '.agents/skills/humanizer-zh/SKILL.md',
  },
  {
    id: 'shuorenhua',
    label: '说人话 (shuorenhua)',
    short_label: '说人话',
    badge: '3.1k★ · 保留口气',
    description: '改掉稿子里的 AI 味并留下作者原本的口气，避免把有温度的中文润色成冷冰冰的标准公文或模板腔。',
    source_repo: 'MrGeDiao/shuorenhua',
    source_url: 'https://github.com/MrGeDiao/shuorenhua',
    license: 'MIT',
    local_path: '.agents/skills/shuorenhua/SKILL.md',
    secondary_path: '.agents/skills/shuorenhua/references/editing-guide.md',
  },
  {
    id: 'qu_ai_wei',
    label: '去AI味深度重构 (qu-ai-wei)',
    short_label: 'qu-ai-wei',
    badge: '1.1k★ · 结构重写',
    description: '专注简体中文深度重写，包含信息账本核对、八大模式族（pattern-catalog.md）与读者认知顺序重组，适合结构发僵或车轱辘话较多的文稿。',
    source_repo: 'LifelongLazyLearner/qu-ai-wei',
    source_url: 'https://github.com/LifelongLazyLearner/qu-ai-wei',
    license: 'MIT',
    local_path: '.agents/skills/qu-ai-wei/SKILL.md',
    catalog_path: '.agents/skills/qu-ai-wei/references/pattern-catalog.md',
  },
  {
    id: 'remove_ai_flavor',
    label: '中文句式壳清理 (remove-ai-flavor)',
    short_label: '句式壳清理',
    badge: '轻量 · 专治套壳',
    description: '轻量精准打击中文 AI 写作高频模板句式壳，如“不是A而是B”“先A再B”“本质上”及假互动结尾。',
    source_repo: 'meikis/remove-ai-flavor-writing-skill',
    source_url: 'https://github.com/meikis/remove-ai-flavor-writing-skill',
    license: 'MIT',
    local_path: '.agents/skills/remove-ai-flavor/SKILL.md',
  },
  {
    id: 'blader_humanizer',
    label: 'Humanizer 原版 (blader)',
    short_label: 'Humanizer原版',
    badge: '82k★ · 鼻祖标杆',
    description: 'GitHub 去 AI 味 Skill 鼻祖（基于 Wikipedia Signs of AI writing），按读者视角重写，直击铺垫、机械节奏与权威借壳。',
    source_repo: 'blader/humanizer',
    source_url: 'https://github.com/blader/humanizer',
    license: 'MIT',
    local_path: '.agents/skills/humanizer/SKILL.md',
  },
  {
    id: 'stop_slop',
    label: 'Stop-Slop (hardikpandya)',
    short_label: 'Stop-Slop',
    badge: '19.7k★ · 极简去水词',
    description: '极简凌厉的去 AI 废话规则库（含 structures.md 与 phrases.md），专砍拐弯抹角的填充词和结构性装腔。',
    source_repo: 'hardikpandya/stop-slop',
    source_url: 'https://github.com/hardikpandya/stop-slop',
    license: 'MIT',
    local_path: '.agents/skills/stop-slop/SKILL.md',
    structures_path: '.agents/skills/stop-slop/references/structures.md',
    phrases_path: '.agents/skills/stop-slop/references/phrases.md',
  },
  {
    id: 'hybrid_video',
    label: '多 Skill 融合 · 长视频口播精修',
    short_label: '多Skill融合',
    badge: '口播增强',
    description: '融合 Humanizer-zh 31 条规则、qu-ai-wei 仲裁与结构重组、remove-ai-flavor 中文句式壳清单，专为长视频旁白优化。',
    source_repo: 'Humanizer-zh + qu-ai-wei + remove-ai-flavor',
    source_url: 'https://github.com/op7418/Humanizer-zh',
    license: 'MIT',
    local_path: '.agents/skills/humanizer-zh/SKILL.md',
    secondary_path: '.agents/skills/qu-ai-wei/SKILL.md',
    tertiary_path: '.agents/skills/remove-ai-flavor/SKILL.md',
  },
  {
    id: 'classic_whyvideo',
    label: 'WhyVideo 经典原版 (W7)',
    short_label: '经典原版',
    badge: '极速省Token',
    description: '不附加外部 GitHub Skill 长规则，仅使用精简版 W7 口播改稿模板，响应最快、最节省 Token。',
    source_repo: 'WhyVideo 内置',
    source_url: '',
    license: '内置',
    local_path: '',
  },
];

export const HUMANIZE_STYLE_PRESETS = [
  {
    id: 'preserve_original',
    label: '🎯 保留原声 · 纯去AI味 (推荐)',
    short_label: '保留原声',
    guide: '【保留原声 · 纯去 AI 味】：不强行套用夸张主播人设，优先从原稿中识别最自然、最像真人的句子校准语气与语域。只清除 AI 套话、假对比、翻译腔、空泛拔高、免责堆砌与冗余铺垫；原本通顺自然的句子尽量保持原味。',
  },
  {
    id: 'documentary',
    label: '🎬 冷静纪录片考证风',
    short_label: '纪录片考证',
    guide: '【冷静纪录片考证风】：克制、笃定、有画面感与事实分量。靠扎实时间线、数据反差与清晰因果链推进叙事，避免情绪煽动与营销号感叹。用语干脆平实，适合历史、地理、社会、制度类长视频。',
  },
  {
    id: 'deep_explainer',
    label: '🧠 硬核深度拆解风',
    short_label: '硬核拆解',
    guide: '【硬核深度拆解风】：逻辑锋利、信息密度高、下判断干脆利落。把底层机制、账本和约束条件讲透，少绕弯子、少说常识废话。允许在转折处使用少量克制的追问推进思路，严禁夸张灌水与说教升华。',
  },
  {
    id: 'storyteller',
    label: '📖 沉浸故事讲述风',
    short_label: '故事讲述',
    guide: '【沉浸故事讲述风】：顺着具体人物、场景、冲突与事件演进推进讲述，把抽象概念落回到真实处境与细节里。适当留白与停顿，让事实自己说话；不刻意煽情、不替观众总结大道理，也不虚构原文没有的情节。',
  },
  {
    id: 'humorous',
    label: '🎭 幽默风趣主播风',
    short_label: '幽默风趣',
    guide: '【幽默风趣主播风】：适度使用机智类比、克制反讽与接地气吐槽，把枯燥机制讲得生动好懂。严禁滥用“你猜怎么着”“老铁们”“先打住”“说白了”等廉价营销号口播套话，也不要为了凑笑点破坏事实严谨性或编造段子。',
  },
  {
    id: 'suspense',
    label: '💡 睿智悬疑反转风',
    short_label: '悬疑反转',
    guide: '【睿智悬疑反转风】：冷峻克制、推理张力强。靠反常识疑点、证据层层逼近与事实底牌制造反转感，严禁滥用破折号制造假悬念，也不要使用松散闲聊口吻或插科打诨。',
  },
  {
    id: 'colloquial',
    label: '☕ 亲切老友大白话',
    short_label: '亲切大白话',
    guide: '【亲切老友大白话】：彻底去掉公文八股、生硬书面语和翻译腔，用朴实自然、家常坦诚的口语把道理讲明白。保持长短句自然交替，不要机械把每句话拆成碎短句，也不要刷屏“你想啊/说白了/其实很简单”等重复口头禅。',
  },
];

export const HUMANIZE_INTENSITY_PRESETS = [
  {
    id: 'light',
    label: '🪶 轻度去痕 (保原稿)',
    short_label: '轻度去痕',
    guide: '【修改强度 · 轻度去痕】：只清理明确的 AI 套话、翻译腔、空泛铺垫、标题外壳与冗余免责堆砌。尽可能保留原句序、段落结构与原有节奏；已经通顺自然的句子原样保留，不要为了展示改稿量而强行改写。',
  },
  {
    id: 'balanced',
    label: '⚖️ 标准去AI味 (推荐)',
    short_label: '标准去AI味',
    guide: '【修改强度 · 标准去 AI 味】：按所选 Skill 规则逐段清理 AI 痕迹、假对比、公式化三段式与重复信息，顺滑调整语序与长短句呼吸感，让整篇像真人一口气讲出来。必须 100% 保留原文全部独立事实、数据、归因、限定范围与因果推论。',
  },
  {
    id: 'deep',
    label: '🔥 深度结构重构',
    short_label: '深度重构',
    guide: '【修改强度 · 深度结构重构】：允许打破原句式与局部段序，按观众听觉认知顺序重新组织段落推进，大幅压缩车轱辘话与常识注水，彻底剥除模板腔骨架。但严禁篡改、删漏或臆造任何原有事实、年份、数字、人物归因、条件边界与确定程度。',
  },
];

function stripYamlFrontmatter(raw) {
  return String(raw || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '').trim();
}

function readSkillFile(relPath) {
  if (!relPath) return '';
  const absPath = path.join(rootDir, relPath);
  if (!fs.existsSync(absPath)) return '';
  try {
    return fs.readFileSync(absPath, 'utf8');
  } catch (e) {
    return '';
  }
}

function extractMarkdownSection(markdown, headingTitle) {
  const escaped = headingTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startRegex = new RegExp(`^##\\s+${escaped}\\s*$`, 'm');
  const startMatch = startRegex.exec(markdown);
  if (!startMatch) return '';
  const rest = markdown.slice(startMatch.index);
  const nextHeadingMatch = /\n##\s+/.exec(rest.slice(startMatch[0].length));
  if (!nextHeadingMatch) return rest.trim();
  return rest.slice(0, startMatch[0].length + nextHeadingMatch.index).trim();
}

function stripTrailingSection(markdown, headingTitle) {
  const escaped = headingTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`\\n##\\s+${escaped}\\s*[\\s\\S]*$`);
  return String(markdown || '').replace(regex, '').trim();
}

function clipText(text, maxChars) {
  const clean = String(text || '').trim();
  if (!clean || clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars).trim()}\n…（已按长度精简）`;
}

function compactQuAiWeiPatternCatalog(rawCatalog, maxChars = 3800) {
  if (!rawCatalog) return '';
  const lines = String(rawCatalog).split(/\r?\n/);
  const compactLines = ['## 简体中文 AI 痕迹模式目录（精简摘要）'];
  let totalLen = compactLines[0].length;
  let inSources = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+(?:来源与引用边界|旧编号迁移)/.test(trimmed)) {
      inSources = true;
      continue;
    }
    if (inSources) continue;
    if (/^##\s+\d+\./.test(trimmed)) {
      const next = `\n${trimmed}`;
      if (totalLen + next.length > maxChars) break;
      compactLines.push(next);
      totalLen += next.length;
    } else if (/^###\s+/.test(trimmed)) {
      const cleanTitle = trimmed.replace(/（\[[^\]]+\]\([^)]+\)）/g, '').replace(/；\s*$/g, '').trim();
      if (totalLen + cleanTitle.length + 1 > maxChars) break;
      compactLines.push(cleanTitle);
      totalLen += cleanTitle.length + 1;
    } else if (/^-\s*(?:骨架|动作)：/.test(trimmed)) {
      const clipped = trimmed.length > 140 ? `${trimmed.slice(0, 140)}…` : trimmed;
      if (totalLen + clipped.length + 1 > maxChars) break;
      compactLines.push(clipped);
      totalLen += clipped.length + 1;
    }
  }
  return compactLines.join('\n').trim();
}

export function resolveHumanizeSkill(skillId) {
  return HUMANIZE_SKILL_PRESETS.find((s) => s.id === skillId)
    || HUMANIZE_SKILL_PRESETS.find((s) => s.id === DEFAULT_HUMANIZE_SKILL_ID)
    || HUMANIZE_SKILL_PRESETS[0];
}

export function resolveHumanizeStyle(styleId) {
  return HUMANIZE_STYLE_PRESETS.find((s) => s.id === styleId)
    || HUMANIZE_STYLE_PRESETS.find((s) => s.id === DEFAULT_HUMANIZE_STYLE_ID)
    || HUMANIZE_STYLE_PRESETS[0];
}

export function resolveHumanizeIntensity(intensityId) {
  return HUMANIZE_INTENSITY_PRESETS.find((s) => s.id === intensityId)
    || HUMANIZE_INTENSITY_PRESETS.find((s) => s.id === DEFAULT_HUMANIZE_INTENSITY_ID)
    || HUMANIZE_INTENSITY_PRESETS[0];
}

export function loadHumanizeSkillGuide(skillId) {
  const preset = resolveHumanizeSkill(skillId);

  if (preset.id === 'classic_whyvideo') {
    return { ...preset, loaded: true, rulesText: '', rule_chars: 0 };
  }

  if (preset.id === 'humanizer_zh') {
    const body = stripTrailingSection(stripYamlFrontmatter(readSkillFile(preset.local_path)), '来源');
    if (!body) return { ...preset, loaded: false, rulesText: '', rule_chars: 0 };
    const rulesText = `${body}\n\n${VOICEOVER_ADAPTATION_NOTE}`;
    return { ...preset, loaded: true, rulesText, rule_chars: rulesText.length };
  }

  if (preset.id === 'shuorenhua') {
    const mainBody = stripTrailingSection(stripYamlFrontmatter(readSkillFile(preset.local_path)), '交付');
    if (!mainBody) return { ...preset, loaded: false, rulesText: '', rule_chars: 0 };
    const refGuide = stripYamlFrontmatter(readSkillFile(preset.secondary_path));
    const embeddedHeader = [
      '【运行模式强制声明：内嵌纯口播模式】',
      '- 只输出改写后的纯文本旁白正文与文末最后一行 <<<AUDIT>>> 审计标记，严禁输出改写说明、评分或过程报告。',
    ].join('\n');
    const budgetForRef = Math.max(0, 11500 - embeddedHeader.length - mainBody.length - VOICEOVER_ADAPTATION_NOTE.length);
    const rulesText = [
      embeddedHeader,
      mainBody,
      budgetForRef > 500 && refGuide ? `## 补充编辑指南\n${clipText(refGuide, budgetForRef)}` : '',
      VOICEOVER_ADAPTATION_NOTE,
    ].filter(Boolean).join('\n\n');
    return { ...preset, loaded: true, rulesText, rule_chars: rulesText.length };
  }

  if (preset.id === 'qu_ai_wei') {
    const skillBody = stripYamlFrontmatter(readSkillFile(preset.local_path));
    if (!skillBody) return { ...preset, loaded: false, rulesText: '', rule_chars: 0 };
    const coreSkill = stripTrailingSection(skillBody, '按需参考');
    const compactCatalog = compactQuAiWeiPatternCatalog(readSkillFile(preset.catalog_path), 3800);
    const embeddedHeader = [
      '【运行模式强制声明：内嵌模式（embedded mode）】',
      '- 本次调用是系统内嵌改稿步骤，只输出最终纯口播正文与文末最后一行 <<<AUDIT>>> 审计标记。',
      '- 严禁输出【门检】、【打磨报告】、【需作者确认】、“终稿”标签或任何分析过程文字。',
      '- 严禁因“未授权结构重写”或“原稿有声口”而拒绝编辑，用户点击修复按钮即视为已授权按当前强度编辑。',
    ].join('\n');
    const rulesText = [embeddedHeader, coreSkill, compactCatalog, VOICEOVER_ADAPTATION_NOTE].filter(Boolean).join('\n\n');
    return { ...preset, loaded: true, rulesText, rule_chars: rulesText.length };
  }

  if (preset.id === 'remove_ai_flavor') {
    const rawBody = stripYamlFrontmatter(readSkillFile(preset.local_path));
    if (!rawBody) return { ...preset, loaded: false, rulesText: '', rule_chars: 0 };
    const trimmed = stripTrailingSection(stripTrailingSection(rawBody, 'Star'), 'Optional Local Audit');
    const rulesText = `${trimmed}\n\n${VOICEOVER_ADAPTATION_NOTE}`;
    return { ...preset, loaded: true, rulesText, rule_chars: rulesText.length };
  }

  if (preset.id === 'blader_humanizer') {
    const body = stripTrailingSection(stripYamlFrontmatter(readSkillFile(preset.local_path)), 'Sources');
    if (!body) return { ...preset, loaded: false, rulesText: '', rule_chars: 0 };
    const rulesText = [
      ENGLISH_TO_CHINESE_BRIDGE_NOTE,
      clipText(body, 11500),
      VOICEOVER_ADAPTATION_NOTE,
    ].join('\n\n');
    return { ...preset, loaded: true, rulesText, rule_chars: rulesText.length };
  }

  if (preset.id === 'stop_slop') {
    const mainBody = stripTrailingSection(stripYamlFrontmatter(readSkillFile(preset.local_path)), 'License');
    if (!mainBody) return { ...preset, loaded: false, rulesText: '', rule_chars: 0 };
    const structures = stripYamlFrontmatter(readSkillFile(preset.structures_path));
    const phrases = stripYamlFrontmatter(readSkillFile(preset.phrases_path));
    const rulesText = [
      ENGLISH_TO_CHINESE_BRIDGE_NOTE,
      mainBody,
      structures ? `## Reference: Structures\n${clipText(structures, 4500)}` : '',
      phrases ? `## Reference: Phrases\n${clipText(phrases, 3000)}` : '',
      VOICEOVER_ADAPTATION_NOTE,
    ].filter(Boolean).join('\n\n');
    return { ...preset, loaded: true, rulesText, rule_chars: rulesText.length };
  }

  if (preset.id === 'hybrid_video') {
    const humanizerBody = stripTrailingSection(stripYamlFrontmatter(readSkillFile(preset.local_path)), '来源');
    const quBody = stripYamlFrontmatter(readSkillFile(preset.secondary_path));
    const quArbitration = extractMarkdownSection(quBody, '仲裁顺序');
    const quRewrite = extractMarkdownSection(quBody, '执行完整重写');
    const flavorBody = stripYamlFrontmatter(readSkillFile(preset.tertiary_path));
    const flavorHighPriority = extractMarkdownSection(flavorBody, 'High-Priority AI Flavor');

    if (!humanizerBody && !quRewrite && !flavorHighPriority) {
      return { ...preset, loaded: false, rulesText: '', rule_chars: 0 };
    }

    const hybridSections = [
      '【运行模式声明】：融合 op7418/Humanizer-zh（31项去痕规则）、LifelongLazyLearner/qu-ai-wei（内嵌模式仲裁与结构重组）与 meikis/remove-ai-flavor-writing-skill（高频中文句式壳清单）。严禁输出【门检】、【打磨报告】、【需作者确认】等过程标签。',
      humanizerBody,
      quArbitration,
      clipText(quRewrite, 3000),
      clipText(flavorHighPriority, 2600),
      VOICEOVER_ADAPTATION_NOTE,
    ].filter(Boolean);
    const rulesText = hybridSections.join('\n\n');
    return { ...preset, loaded: true, rulesText, rule_chars: rulesText.length };
  }

  return { ...preset, loaded: false, rulesText: '', rule_chars: 0 };
}

export function getHumanizeOptionsPayload() {
  const skills = HUMANIZE_SKILL_PRESETS.map((preset) => {
    const loadedGuide = loadHumanizeSkillGuide(preset.id);
    return {
      id: preset.id,
      label: preset.label,
      short_label: preset.short_label,
      badge: preset.badge,
      description: preset.description,
      source_repo: preset.source_repo,
      source_url: preset.source_url,
      license: preset.license,
      local_path: preset.local_path,
      loaded: loadedGuide.loaded,
      rule_chars: loadedGuide.rule_chars,
    };
  });

  return {
    defaults: {
      skillId: DEFAULT_HUMANIZE_SKILL_ID,
      styleId: DEFAULT_HUMANIZE_STYLE_ID,
      intensityId: DEFAULT_HUMANIZE_INTENSITY_ID,
    },
    skills,
    styles: HUMANIZE_STYLE_PRESETS.map((s) => ({
      id: s.id,
      label: s.label,
      short_label: s.short_label,
      description: s.guide,
    })),
    intensities: HUMANIZE_INTENSITY_PRESETS.map((it) => ({
      id: it.id,
      label: it.label,
      short_label: it.short_label,
      description: it.guide,
    })),
  };
}

export function buildTwoPassAuditPrompts({
  skillName,
  styleGuide,
  intensityGuide,
  originalChunk,
  pass1Text,
  customInstruction = '',
}) {
  const extraRule = String(customInstruction || '').trim()
    ? `\n【用户补充约束 / 参考语感】：\n${String(customInstruction).trim()}\n`
    : '';

  const sys = [
    '你是一名苛刻的中文长视频总编审与去 AI 味终审专家，正在执行第二轮「去 AI 自检精修」（借鉴 blader/humanizer 双轮自检机制）。',
    `当前驱动引擎：${skillName || 'Humanizer-zh'}`,
    intensityGuide || '',
    styleGuide || '',
    extraRule,
    '【第二轮必查清单（逐条对着初稿挑刺并直接改好）】：',
    '1. 【残留的中文 AI 句式壳】：是否还有假对比（“不是A，而是B”“与其说A，不如说B”）、本质拔高（“真正重要的是”“本质上”“核心在于”）、空泛三段式排比、段末/文末强行升华鸡汤？',
    '2. 【廉价营销号口播套话】：初稿是否把书面 AI 味改成了“你猜怎么着”“老铁们”“先打住”“说白了”“你想啊”这类重复刷屏的短视频口水词？如有，改为干净克制的自然衔接。',
    '3. 【机械碎句与破折号滥用】：是否把原本连贯的句子切成了机关枪式的全短句？是否频繁使用破折号制造假悬念？恢复长短句自然交错。',
    '4. 【事实与确定程度保真核对】：对照【原稿】，核查是否有数字、年份、人名、因果关系、否定范围、时间锚点或限定语气（可能/据称/尚未验证/仅限）被改歪、遗漏或凭空脑补；若有，以【原稿】为准修正。',
    '5. 【纯口播与零元话语】：清除任何章节标题、序号、括号、Markdown 符号、分隔符、【门检】/【打磨报告】包装，以及“正式制作前”“待补证”“待核验原文”“等这些资料补上”等内部工作备注。',
    '',
    '【输出格式（极其重要）】：',
    '直接输出第二轮精修后的最终纯文本旁白正文（不要输出“问题清单”或前言后语），仅在最后一行附带极简审计标记：',
    '<<<AUDIT>>>{"removed_ai_phrases":["二轮清除的残留词"],"edited_patterns":["命中的句式问题"],"split_long_sentences_count":0,"humorous_analogies_count":0,"audit_report":"一句话真实精修总结"}',
    '注意：如果没有清除具体词或没有新增比喻，数组留空 []、数字填 0，严禁编造审计数字。',
  ].filter(Boolean).join('\n');

  const user = [
    '请对照【原稿】检查【第一轮改写初稿】中仍显 AI 味或事实/语气走样的地方，直接给出更自然、更像真人讲出来的最终旁白正文：',
    '',
    '<<<ORIGINAL_SCRIPT>>>',
    originalChunk,
    '<<<END_ORIGINAL_SCRIPT>>>',
    '',
    '<<<PASS1_DRAFT>>>',
    pass1Text,
    '<<<END_PASS1_DRAFT>>>',
  ].join('\n');

  return { sys, user };
}
