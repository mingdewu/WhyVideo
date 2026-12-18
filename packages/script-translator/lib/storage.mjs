import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, PROJECTS_ROOT } from '../../qc-tools/project-paths.mjs';
import { readSharedServices } from '../../qc-tools/ui-server/lib/shared-services.mjs';

const VALID_PROJECT_ID_RE = /^[a-zA-Z0-9_-]+$/;
const VALID_LANGS = new Set(['en', 'ja']);

export function assertValidProjectId(projectId) {
  if (!projectId || !VALID_PROJECT_ID_RE.test(projectId)) {
    throw new Error('工程 ID 无效，只能包含字母、数字、下划线和连字符');
  }
  return projectId;
}

export function assertValidLang(lang) {
  if (!VALID_LANGS.has(lang)) {
    throw new Error(`不支持的目标语言: ${lang}（仅支持 en / ja）`);
  }
  return lang;
}

function getProjectDataDir(projectId, projectsRoot = PROJECTS_ROOT) {
  assertValidProjectId(projectId);
  return path.join(projectsRoot, projectId, 'data');
}

function getFinalScriptPath(projectId, projectsRoot = PROJECTS_ROOT) {
  return path.join(getProjectDataDir(projectId, projectsRoot), 'final-script.json');
}

function getReadingScriptsDir(projectId, projectsRoot = PROJECTS_ROOT) {
  return path.join(getProjectDataDir(projectId, projectsRoot), 'reading-scripts');
}

function getTranslationPath(projectId, lang, projectsRoot = PROJECTS_ROOT) {
  assertValidLang(lang);
  return path.join(getReadingScriptsDir(projectId, projectsRoot), `${lang}.json`);
}

function atomicWriteJson(filePath, data, mode) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  const options = mode !== undefined ? { mode } : undefined;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), options);
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function extractArticleSections(rawObj, fallbackTitle = '') {
  if (!rawObj || typeof rawObj !== 'object') return [];
  const sections = [];
  const segs = rawObj.script_segments || rawObj.segments || null;

  if (segs && typeof segs === 'object') {
    const opening = typeof segs.opening === 'string' ? segs.opening.trim() : '';
    if (opening) {
      sections.push({
        id: 'opening',
        label: '开篇',
        title: '',
        zhText: opening,
      });
    }

    const chapters = Array.isArray(segs.chapters) ? segs.chapters : [];
    chapters.forEach((ch, idx) => {
      const num = ch?.chapter_number ?? idx + 1;
      const chTitle = String(ch?.chapter_title || ch?.title || '').trim();
      const text = String(ch?.narration_text || ch?.text || ch?.content || '').trim();
      if (!text && !chTitle) return;
      sections.push({
        id: `chapter_${num}`,
        label: `第${num}章`,
        title: chTitle,
        zhText: text,
      });
    });

    const ending = typeof segs.ending === 'string' ? segs.ending.trim() : '';
    if (ending) {
      sections.push({
        id: 'ending',
        label: '结尾',
        title: '',
        zhText: ending,
      });
    }
    if (sections.length > 0) return sections;
  }

  // Fallback for alternative JSON shapes
  const fullText = String(rawObj.narration_text || rawObj.text || rawObj.content || '').trim();
  if (fullText) {
    sections.push({
      id: 'opening',
      label: '正文',
      title: fallbackTitle,
      zhText: fullText,
    });
  }
  return sections;
}

export function listFinalizedArticles(projectsRoot = PROJECTS_ROOT) {
  if (!fs.existsSync(projectsRoot)) return [];
  const entries = fs.readdirSync(projectsRoot, { withFileTypes: true });
  const articles = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const projectId = entry.name;
    if (!VALID_PROJECT_ID_RE.test(projectId)) continue;

    const finalPath = getFinalScriptPath(projectId, projectsRoot);
    const stat = fs.statSync(finalPath, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size === 0) continue;

    let rawObj = null;
    let plainFallback = '';
    try {
      const rawText = fs.readFileSync(finalPath, 'utf8').trim();
      if (!rawText) continue;
      if (rawText.startsWith('{') || rawText.startsWith('[')) {
        rawObj = JSON.parse(rawText);
      } else {
        plainFallback = rawText;
      }
    } catch {
      continue;
    }

    const title = String(rawObj?.title || projectId).trim();
    const sections = rawObj
      ? extractArticleSections(rawObj, title)
      : [{ id: 'opening', label: '正文', title: '', zhText: plainFallback }];

    if (sections.length === 0) continue;

    const totalWordCount =
      Number(rawObj?.total_word_count) ||
      sections.reduce((acc, s) => acc + s.zhText.replace(/\s+/g, '').length, 0);
    const estimatedDurationMinutes = Number(rawObj?.estimated_duration_minutes) || null;
    const chapterCount = sections.filter((s) => s.id.startsWith('chapter_')).length;

    const enDoc = readJsonSafe(getTranslationPath(projectId, 'en', projectsRoot));
    const jaDoc = readJsonSafe(getTranslationPath(projectId, 'ja', projectsRoot));

    articles.push({
      projectId,
      title,
      totalWordCount,
      estimatedDurationMinutes,
      chapterCount,
      sectionCount: sections.length,
      updatedAt: new Date(stat.mtimeMs).toISOString(),
      mtimeMs: stat.mtimeMs,
      translations: {
        en: {
          exists: Boolean(enDoc?.sections?.some((s) => s.translatedText?.trim())),
          updatedAt: enDoc?.updatedAt || null,
          model: enDoc?.model || null,
        },
        ja: {
          exists: Boolean(jaDoc?.sections?.some((s) => s.translatedText?.trim())),
          updatedAt: jaDoc?.updatedAt || null,
          model: jaDoc?.model || null,
        },
      },
    });
  }

  articles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return articles.map(({ mtimeMs, ...rest }) => rest);
}

export function loadArticleSource(projectId, projectsRoot = PROJECTS_ROOT) {
  assertValidProjectId(projectId);
  const finalPath = getFinalScriptPath(projectId, projectsRoot);
  if (!fs.existsSync(finalPath)) {
    throw new Error(`未找到文章 ${projectId} 的第五步定稿 (final-script.json)`);
  }
  const rawText = fs.readFileSync(finalPath, 'utf8').trim();
  if (!rawText) {
    throw new Error(`文章 ${projectId} 的定稿文件为空`);
  }

  let rawObj = null;
  let sections = [];
  if (rawText.startsWith('{') || rawText.startsWith('[')) {
    rawObj = JSON.parse(rawText);
    sections = extractArticleSections(rawObj, rawObj.title || projectId);
  } else {
    sections = [{ id: 'opening', label: '正文', title: '', zhText: rawText }];
  }

  const title = String(rawObj?.title || projectId).trim();
  const totalWordCount =
    Number(rawObj?.total_word_count) ||
    sections.reduce((acc, s) => acc + s.zhText.replace(/\s+/g, '').length, 0);

  return {
    projectId,
    title,
    totalWordCount,
    estimatedDurationMinutes: Number(rawObj?.estimated_duration_minutes) || null,
    sections,
  };
}

export function getTranslatorConfigPath() {
  const authDir = process.env.WHYVIDEO_AUTH_DIR || path.join(ROOT_DIR, '.whyvideo-auth');
  return path.join(authDir, 'script-translator-config.json');
}

export function readTranslatorConfig() {
  const saved = readJsonSafe(getTranslatorConfigPath()) || {};
  return {
    baseUrl: typeof saved.baseUrl === 'string' ? saved.baseUrl.trim() : '',
    apiKey: typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '',
    model: typeof saved.model === 'string' ? saved.model.trim() : '',
    enModel: typeof saved.enModel === 'string' ? saved.enModel.trim() : '',
    jaModel: typeof saved.jaModel === 'string' ? saved.jaModel.trim() : '',
  };
}

function cleanModelId(val) {
  return String(val || '').trim().replace(/^~+/, '');
}

export function resolveEffectiveConfig(lang = 'en', overrideModel = '') {
  const own = readTranslatorConfig();
  let shared = {};
  try {
    shared = readSharedServices() || {};
  } catch {
    shared = {};
  }

  const rawBaseUrl = own.baseUrl || shared.baseUrl || process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';
  const baseUrl = String(rawBaseUrl).trim().replace(/\/+$/, '');
  const ownKey = own.apiKey;
  const sharedKey = String(shared.apiKey || process.env.OPENROUTER_API_KEY || '').trim();
  const apiKey = ownKey || sharedKey;

  const langModel = lang === 'ja' ? own.jaModel : own.enModel;
  const model = cleanModelId(
    overrideModel ||
    langModel ||
    own.model ||
    cleanModelId(shared.writerModel) ||
    cleanModelId(shared.translateModel) ||
    cleanModelId(shared.textModel) ||
    'anthropic/claude-sonnet-4'
  );

  return {
    baseUrl,
    apiKey,
    model,
    usingSharedKey: Boolean(!ownKey && sharedKey),
  };
}

export function publicTranslatorConfig() {
  const own = readTranslatorConfig();
  const effective = resolveEffectiveConfig('en');
  let shared = {};
  try {
    shared = readSharedServices() || {};
  } catch {
    shared = {};
  }
  return {
    baseUrl: own.baseUrl || effective.baseUrl,
    model: own.model || effective.model,
    enModel: own.enModel || '',
    jaModel: own.jaModel || '',
    apiKeyConfigured: Boolean(effective.apiKey),
    apiKeyMasked: effective.apiKey ? '••••••••••••••••' : '',
    hasCustomApiKey: Boolean(own.apiKey),
    usingSharedKey: effective.usingSharedKey,
    sharedSummary: {
      apiKeyConfigured: Boolean(String(shared.apiKey || '').trim()),
      baseUrl: String(shared.baseUrl || '').trim(),
      writerModel: cleanModelId(shared.writerModel),
      textModel: cleanModelId(shared.textModel),
    },
  };
}

export function syncFromWhyVideoSharedConfig() {
  let shared = {};
  try {
    shared = readSharedServices() || {};
  } catch {
    shared = {};
  }
  const current = readTranslatorConfig();
  const baseUrl = String(shared.baseUrl || 'https://openrouter.ai/api/v1').trim().replace(/\/+$/, '');
  const syncedModel =
    cleanModelId(shared.writerModel) ||
    cleanModelId(shared.translateModel) ||
    cleanModelId(shared.textModel) ||
    current.model ||
    'anthropic/claude-sonnet-4';

  const next = {
    ...current,
    baseUrl,
    apiKey: '', // Inherit WhyVideo's shared key dynamically without duplicating secrets
    model: syncedModel,
  };

  const filePath = getTranslatorConfigPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  atomicWriteJson(filePath, next, 0o600);
  return publicTranslatorConfig();
}

export function saveTranslatorConfig(patch = {}) {
  const current = readTranslatorConfig();
  const next = { ...current };

  for (const field of ['baseUrl', 'model', 'enModel', 'jaModel']) {
    if (typeof patch[field] === 'string') {
      next[field] = patch[field].trim();
    }
  }

  if (typeof patch.apiKey === 'string') {
    const val = patch.apiKey.trim();
    if (patch.clearApiKey === true) {
      next.apiKey = '';
    } else if (val && !/^•+$/.test(val)) {
      next.apiKey = val;
    }
  } else if (patch.clearApiKey === true) {
    next.apiKey = '';
  }

  if (next.baseUrl) {
    const parsed = new URL(next.baseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('API Base URL 必须以 http:// 或 https:// 开头');
    }
    next.baseUrl = next.baseUrl.replace(/\/+$/, '');
  }

  const filePath = getTranslatorConfigPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  atomicWriteJson(filePath, next, 0o600);
  return publicTranslatorConfig();
}

export function readTranslation(projectId, lang, projectsRoot = PROJECTS_ROOT) {
  const filePath = getTranslationPath(projectId, lang, projectsRoot);
  return readJsonSafe(filePath);
}

export function saveTranslation(projectId, lang, doc, projectsRoot = PROJECTS_ROOT) {
  assertValidLang(lang);
  const filePath = getTranslationPath(projectId, lang, projectsRoot);
  const payload = {
    projectId,
    lang,
    sourceTitle: doc.sourceTitle || '',
    translatedTitle: doc.translatedTitle || '',
    model: doc.model || '',
    updatedAt: new Date().toISOString(),
    sections: Array.isArray(doc.sections) ? doc.sections : [],
  };
  atomicWriteJson(filePath, payload);
  return payload;
}

export function formatExport(article, translation, format = 'txt') {
  const lang = translation?.lang === 'ja' ? 'ja' : 'en';
  const title = (translation?.translatedTitle || article.title || article.projectId).trim();
  const translatedById = new Map(
    (translation?.sections || []).map((s) => [s.id, s])
  );

  if (format === 'bilingual') {
    const splitParas = (txt) => String(txt || '').trim().split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    const lines = [`# ${article.title}`, `## ${title}`, ''];
    for (const src of article.sections) {
      const tr = translatedById.get(src.id);
      const heading = tr?.translatedTitle
        ? `${src.label}${src.title ? `：${src.title}` : ''} / ${tr.translatedTitle}`
        : `${src.label}${src.title ? `：${src.title}` : ''}`;
      lines.push(`### ${heading}`, '');

      const zhParas = splitParas(src.zhText);
      const trParas = splitParas(tr?.translatedText);
      const count = Math.max(zhParas.length, trParas.length, 1);
      const targetLabel = lang === 'ja' ? '日本語' : 'English';

      for (let i = 0; i < count; i++) {
        lines.push(`**P${i + 1} · 中文**`, '', zhParas[i] || '（空）', '');
        lines.push(`**P${i + 1} · ${targetLabel}**`, '', trParas[i] || '（尚未翻译）', '');
      }
      lines.push('---', '');
    }
    return lines.join('\n').trim() + '\n';
  }

  if (format === 'md') {
    const lines = [`# ${title}`, ''];
    for (const src of article.sections) {
      const tr = translatedById.get(src.id);
      const secHeading = (tr?.translatedTitle || src.title || src.label).trim();
      if (secHeading && src.id !== 'opening' && src.id !== 'ending') {
        lines.push(`## ${secHeading}`, '');
      }
      const body = (tr?.translatedText || '').trim();
      if (body) lines.push(body, '');
    }
    return lines.join('\n').trim() + '\n';
  }

  // Default: 'txt' - clean reading script
  const blocks = [title];
  for (const src of article.sections) {
    const tr = translatedById.get(src.id);
    const body = (tr?.translatedText || '').trim();
    if (body) blocks.push(body);
  }
  return blocks.join('\n\n') + '\n';
}
