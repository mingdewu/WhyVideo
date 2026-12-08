import { PROJECTS_ROOT } from '../../qc-tools/project-paths.mjs';
import {
  assertValidLang,
  assertValidProjectId,
  loadArticleSource,
  readTranslation,
  resolveEffectiveConfig,
  saveTranslation,
} from './storage.mjs';

export const DEFAULT_MODEL_PRESETS = [
  { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4 (Anthropic)' },
  { id: 'anthropic/claude-3.7-sonnet', name: 'Claude 3.7 Sonnet (Anthropic)' },
  { id: 'google/gemini-2.5-pro', name: 'Gemini 2.5 Pro (Google)' },
  { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash (Google)' },
  { id: 'openai/gpt-4.1', name: 'GPT-4.1 (OpenAI)' },
  { id: 'openai/gpt-4o', name: 'GPT-4o (OpenAI)' },
  { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat (DeepSeek)' },
];

const PRIORITY_MODEL_PREFIXES = [
  'anthropic/',
  'openai/',
  'google/',
  'deepseek/',
  'qwen/',
  'meta-llama/',
  'x-ai/',
  'mistralai/',
];

function modelRank(id) {
  const idx = PRIORITY_MODEL_PREFIXES.findIndex((p) => String(id || '').startsWith(p));
  return idx === -1 ? 99 : idx;
}

const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
let modelsCache = { key: '', expiresAt: 0, models: null };

export async function fetchOpenRouterModels({ baseUrl, apiKey, force = false } = {}) {
  const effective = resolveEffectiveConfig('en');
  const targetBase = String(baseUrl || effective.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
  const rawKey = String(apiKey || '').trim();
  const targetKey = (rawKey && !/^•+$/.test(rawKey)) ? rawKey : effective.apiKey;
  const cacheKey = `${targetBase}:${targetKey ? 'auth' : 'anon'}`;

  if (!force && modelsCache.models && modelsCache.key === cacheKey && Date.now() < modelsCache.expiresAt) {
    return { models: modelsCache.models, source: 'openrouter' };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const headers = {
      Accept: 'application/json',
      'HTTP-Referer': 'http://localhost:4201',
      'X-Title': 'WhyVideo Script Translator',
    };
    if (targetKey) headers.Authorization = `Bearer ${targetKey}`;
    const res = await fetch(`${targetBase}/models`, { headers, signal: ctrl.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : []);
    if (!list.length) {
      return { models: DEFAULT_MODEL_PRESETS, source: 'presets' };
    }
    const normalized = list
      .filter((m) => m && typeof m.id === 'string')
      .map((m) => ({
        id: m.id,
        name: String(m.name || m.id),
      }))
      .sort((a, b) => modelRank(a.id) - modelRank(b.id) || a.id.localeCompare(b.id));

    modelsCache = {
      key: cacheKey,
      expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
      models: normalized,
    };
    return { models: normalized, source: 'openrouter' };
  } catch {
    return { models: DEFAULT_MODEL_PRESETS, source: 'presets' };
  } finally {
    clearTimeout(timer);
  }
}

export async function testOpenRouterConnection({ baseUrl, apiKey, model } = {}) {
  const effective = resolveEffectiveConfig('en');
  const cleanBase = String(baseUrl || effective.baseUrl || 'https://openrouter.ai/api/v1').trim().replace(/\/+$/, '');
  const rawKey = String(apiKey || '').trim();
  const resolvedKey = (rawKey && !/^•+$/.test(rawKey)) ? rawKey : effective.apiKey;
  const targetModel = String(model || effective.model || 'anthropic/claude-sonnet-4').trim().replace(/^~+/, '');

  if (!resolvedKey) {
    return { ok: false, error: '未检测到有效的 OpenRouter API Key' };
  }

  const startTime = Date.now();
  try {
    const res = await fetch(`${cleanBase}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resolvedKey}`,
        'HTTP-Referer': 'http://localhost:4201',
        'X-Title': 'WhyVideo Script Translator',
      },
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: 'user', content: 'Say "OK" in 1 word' }],
        max_tokens: 5,
      }),
    });

    const latencyMs = Date.now() - startTime;
    if (!res.ok) {
      const errText = await res.text();
      return {
        ok: false,
        latencyMs,
        error: `OpenRouter 响应异常 (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      };
    }

    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content?.trim() || 'OK';
    return {
      ok: true,
      latencyMs,
      model: targetModel,
      reply,
      message: `OpenRouter 连接成功！模型 ${targetModel} 响应正常（耗时 ${latencyMs}ms）`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startTime,
      error: `连接失败: ${err?.message || err}`,
    };
  }
}

export async function callOpenRouterChat({
  baseUrl,
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  maxTokens = 4096,
  temperature = 0.4,
  signal,
}) {
  if (!apiKey) {
    throw new Error('未配置 OpenRouter API Key，请在右上角「引擎设置」中填写，或在 WhyVideo 主配置中设置。');
  }
  const url = `${String(baseUrl || 'https://openrouter.ai/api/v1').replace(/\/+$/, '')}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': 'http://localhost:4201',
      'X-Title': 'WhyVideo Script Translator',
    },
    body: JSON.stringify({
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
    signal,
  });

  const rawText = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const errMsg = parsed?.error?.message || parsed?.message || rawText.slice(0, 240) || `HTTP ${res.status}`;
    throw new Error(`模型调用失败 (${res.status}): ${errMsg}`);
  }

  const content = parsed?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('模型返回内容为空，请重试或切换其他模型。');
  }
  return content.trim();
}

export function buildSectionPrompts({
  lang,
  articleTitle,
  sectionLabel,
  sectionTitle,
  zhText,
  previousTail = '',
  instruction = '',
}) {
  const safeLang = assertValidLang(lang);
  const hasSectionTitle = Boolean(sectionTitle && sectionTitle.trim());

  const systemPrompt =
    safeLang === 'en'
      ? [
          'You are an experienced bilingual YouTube explainer scriptwriter and translator.',
          'Translate the Chinese narration script into natural, idiomatic, native-level spoken English suitable for an on-camera YouTube presenter.',
          'Requirements:',
          '1. Stay 100% faithful to all facts, numbers, research findings, caveats, and logical arguments in the Chinese original. Do NOT omit, summarize, or invent anything.',
          '2. Use natural, fluent native spoken phrasing—avoid stiff literal "translationese", but do NOT oversimplify or dumb down the vocabulary or tone. Aim for an engaging, articulate YouTube explainer voice (think Veritasium / Wendover / Vox conversational clarity).',
          '3. Preserve the paragraph breaks 1:1 so each paragraph aligns cleanly with the Chinese original for B-roll editing.',
          '4. Output ONLY the translated text. No preamble, no notes, no pronunciation guides, no markdown fences.',
        ].join('\n')
      : [
          'あなたはYouTube解説チャンネル向けの熟練した日英中バイリンガル台本ライター兼翻訳者です。',
          '中国語のナレーション原稿を、カメラの前で自然に話すネイティブ水準の「です・ます」調の日本語スクリプトに翻訳・リライトしてください。',
          '要件：',
          '1. 原文の事実関係、数値、研究結果、留保条件、論理構成を過不足なく100%忠実に維持すること。省略・要約・勝手な創作は厳禁です。',
          '2. 直訳調の硬い日本語を避け、YouTubeの解説動画として自然で聞き取りやすく、知的な語り口にすること。不自然に幼稚化・簡略化せず、標準的なネイティブの自然な表現を使ってください。',
          '3. 後のB-roll編集で中国語原文と1対1で対応させられるよう、段落構成（改行・空行）をそのまま維持すること。',
          '4. 翻訳結果のみを出力すること。前置き、解説、ふりがな（ルビ）、注釈、コードブロックは一切出力しないでください。',
        ].join('\n');

  const paraCount = zhText.trim().split(/\n\s*\n/).filter(Boolean).length;
  const userParts = [
    `Article Title (ZH): ${articleTitle}`,
    `Current Section: ${sectionLabel}${hasSectionTitle ? ` (${sectionTitle})` : ''}`,
    `Paragraph Count Requirement: The Chinese narration has exactly ${paraCount} paragraph(s) separated by blank lines. Output exactly ${paraCount} paragraph(s) separated by blank lines in the same order.`,
  ];

  if (previousTail && previousTail.trim()) {
    userParts.push(`Previous Section Ending (for tone & terminology continuity only, do NOT re-translate):\n${previousTail.trim()}`);
  }

  if (instruction && instruction.trim()) {
    userParts.push(`Additional User Direction: ${instruction.trim()}`);
  }

  if (hasSectionTitle) {
    userParts.push(
      'Output Format:',
      'TITLE: <translated section heading>',
      '---',
      '<translated narration body preserving paragraph breaks>',
      '',
      `Section Heading (ZH): ${sectionTitle}`,
      'Narration Body (ZH):',
      zhText.trim()
    );
  } else {
    userParts.push('Narration Body (ZH):', zhText.trim());
  }

  return {
    systemPrompt,
    userPrompt: userParts.join('\n\n'),
  };
}

function parseSectionOutput(rawOutput, hasSectionTitle) {
  const cleaned = String(rawOutput || '').trim();
  if (!hasSectionTitle) {
    return { translatedTitle: '', translatedText: cleaned };
  }
  const match = cleaned.match(/^TITLE:\s*(.+?)\r?\n+---+\r?\n+([\s\S]+)$/i);
  if (match) {
    return {
      translatedTitle: match[1].trim(),
      translatedText: match[2].trim(),
    };
  }
  const lines = cleaned.split(/\r?\n/);
  if (lines[0]?.toUpperCase().startsWith('TITLE:')) {
    const t = lines[0].replace(/^TITLE:\s*/i, '').trim();
    const rest = lines.slice(1).join('\n').replace(/^---+\s*/, '').trim();
    return { translatedTitle: t, translatedText: rest || cleaned };
  }
  return { translatedTitle: '', translatedText: cleaned };
}

export async function translateArticleTitle({ articleTitle, lang, config, signal }) {
  const safeLang = assertValidLang(lang);
  const systemPrompt =
    safeLang === 'en'
      ? 'Translate this Chinese YouTube video title into a natural, compelling native English YouTube title. Output ONLY the translated title, nothing else.'
      : 'この中国語のYouTube動画タイトルを、自然で魅力的なネイティブの日本語YouTubeタイトルに翻訳してください。翻訳されたタイトルのみを出力してください。';
  return await callOpenRouterChat({
    ...config,
    systemPrompt,
    userPrompt: articleTitle,
    maxTokens: 200,
    temperature: 0.3,
    signal,
  });
}

function mergeDocSections(article, existingDoc) {
  const existingMap = new Map(
    (existingDoc?.sections || []).map((s) => [s.id, s])
  );
  return article.sections.map((src) => {
    const prev = existingMap.get(src.id);
    return {
      id: src.id,
      label: src.label,
      zhTitle: src.title,
      zhText: src.zhText,
      translatedTitle: prev?.translatedTitle || '',
      translatedText: prev?.translatedText || '',
    };
  });
}

export async function translateSingleSection({
  projectId,
  lang,
  sectionId,
  instruction = '',
  modelOverride = '',
  projectsRoot = PROJECTS_ROOT,
  signal,
}) {
  assertValidProjectId(projectId);
  assertValidLang(lang);
  const article = loadArticleSource(projectId, projectsRoot);
  const targetIdx = article.sections.findIndex((s) => s.id === sectionId);
  if (targetIdx === -1) {
    throw new Error(`未找到分段: ${sectionId}`);
  }

  const config = resolveEffectiveConfig(lang, modelOverride);
  const existingDoc = readTranslation(projectId, lang, projectsRoot);
  const mergedSections = mergeDocSections(article, existingDoc);

  let translatedTitle = existingDoc?.translatedTitle || '';
  if (!translatedTitle) {
    translatedTitle = await translateArticleTitle({
      articleTitle: article.title,
      lang,
      config,
      signal,
    });
  }

  const prevTranslated = targetIdx > 0 ? mergedSections[targetIdx - 1]?.translatedText || '' : '';
  const previousTail = prevTranslated ? prevTranslated.slice(-400) : '';
  const srcSection = article.sections[targetIdx];

  const { systemPrompt, userPrompt } = buildSectionPrompts({
    lang,
    articleTitle: article.title,
    sectionLabel: srcSection.label,
    sectionTitle: srcSection.title,
    zhText: srcSection.zhText,
    previousTail,
    instruction,
  });

  const rawOutput = await callOpenRouterChat({
    ...config,
    systemPrompt,
    userPrompt,
    maxTokens: 4096,
    signal,
  });

  const parsed = parseSectionOutput(rawOutput, Boolean(srcSection.title));
  mergedSections[targetIdx] = {
    ...mergedSections[targetIdx],
    translatedTitle: parsed.translatedTitle || mergedSections[targetIdx].translatedTitle,
    translatedText: parsed.translatedText,
  };

  const saved = saveTranslation(
    projectId,
    lang,
    {
      sourceTitle: article.title,
      translatedTitle,
      model: config.model,
      sections: mergedSections,
    },
    projectsRoot
  );

  return {
    section: mergedSections[targetIdx],
    translation: saved,
  };
}

// Background job manager for full-article translation
const translationJobs = new Map();
const translationControllers = new Map();

function jobKey(projectId, lang) {
  return `${projectId}:${lang}`;
}

export function getTranslationJob(projectId, lang) {
  return translationJobs.get(jobKey(projectId, lang)) || null;
}

export function cancelTranslationJob(projectId, lang) {
  const key = jobKey(projectId, lang);
  const ctrl = translationControllers.get(key);
  const job = translationJobs.get(key);
  if (ctrl) {
    ctrl.abort();
    return true;
  }
  if (job && job.status === 'running') {
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    return true;
  }
  return false;
}

export function startFullTranslationJob({
  projectId,
  lang,
  modelOverride = '',
  projectsRoot = PROJECTS_ROOT,
}) {
  assertValidProjectId(projectId);
  assertValidLang(lang);
  const key = jobKey(projectId, lang);
  const existing = translationJobs.get(key);
  if (existing && existing.status === 'running') {
    return existing;
  }

  const article = loadArticleSource(projectId, projectsRoot);
  const config = resolveEffectiveConfig(lang, modelOverride);
  if (!config.apiKey) {
    throw new Error('未配置 OpenRouter API Key，请先在右上角「引擎设置」中配置。');
  }

  const controller = new AbortController();
  translationControllers.set(key, controller);

  const job = {
    projectId,
    lang,
    model: config.model,
    status: 'running',
    totalSections: article.sections.length,
    completedSections: 0,
    currentLabel: '准备翻译...',
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  translationJobs.set(key, job);

  (async () => {
    try {
      const existingDoc = readTranslation(projectId, lang, projectsRoot);
      const mergedSections = mergeDocSections(article, existingDoc);

      job.currentLabel = '正在翻译标题...';
      const translatedTitle = await translateArticleTitle({
        articleTitle: article.title,
        lang,
        config,
        signal: controller.signal,
      });

      let previousTail = '';
      for (let i = 0; i < article.sections.length; i++) {
        if (controller.signal.aborted) {
          throw new Error('已取消翻译');
        }
        const src = article.sections[i];
        job.currentLabel = `正在翻译 ${src.label} (${i + 1}/${article.sections.length})...`;

        const { systemPrompt, userPrompt } = buildSectionPrompts({
          lang,
          articleTitle: article.title,
          sectionLabel: src.label,
          sectionTitle: src.title,
          zhText: src.zhText,
          previousTail,
        });

        const rawOutput = await callOpenRouterChat({
          ...config,
          systemPrompt,
          userPrompt,
          maxTokens: 4096,
          signal: controller.signal,
        });

        const parsed = parseSectionOutput(rawOutput, Boolean(src.title));
        mergedSections[i] = {
          ...mergedSections[i],
          translatedTitle: parsed.translatedTitle || src.title,
          translatedText: parsed.translatedText,
        };
        previousTail = parsed.translatedText.slice(-400);

        saveTranslation(
          projectId,
          lang,
          {
            sourceTitle: article.title,
            translatedTitle,
            model: config.model,
            sections: mergedSections,
          },
          projectsRoot
        );

        job.completedSections = i + 1;
      }

      job.status = 'completed';
      job.currentLabel = '翻译完成';
      job.finishedAt = new Date().toISOString();
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        job.status = 'cancelled';
        job.currentLabel = '已取消';
        job.error = null;
      } else {
        job.status = 'error';
        job.currentLabel = '翻译失败';
        job.error = String(err?.message || err);
      }
      job.finishedAt = new Date().toISOString();
    } finally {
      translationControllers.delete(key);
    }
  })();

  return job;
}
