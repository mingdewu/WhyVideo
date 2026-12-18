import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROJECTS_ROOT } from '../qc-tools/project-paths.mjs';
import {
  assertValidLang,
  assertValidProjectId,
  formatExport,
  listFinalizedArticles,
  loadArticleSource,
  publicTranslatorConfig,
  readTranslation,
  readTranslatorConfig,
  resolveEffectiveConfig,
  saveTranslation,
  saveTranslatorConfig,
  syncFromWhyVideoSharedConfig,
} from './lib/storage.mjs';
import {
  DEFAULT_MODEL_PRESETS,
  cancelTranslationJob,
  fetchOpenRouterModels,
  getTranslationJob,
  startFullTranslationJob,
  testOpenRouterConnection,
  translateSingleSection,
} from './lib/translator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('JSON 格式无效'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, filePath) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

export function createTranslatorServer({ projectsRoot = PROJECTS_ROOT } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      // Static UI
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }
      if (req.method === 'GET' && pathname.startsWith('/assets/')) {
        const rel = pathname.slice('/assets/'.length);
        const resolved = path.resolve(PUBLIC_DIR, rel);
        if (!resolved.startsWith(PUBLIC_DIR + path.sep)) {
          res.writeHead(403);
          return res.end('Forbidden');
        }
        return serveStaticFile(res, resolved);
      }

      // Articles
      if (req.method === 'GET' && pathname === '/api/articles') {
        const articles = listFinalizedArticles(projectsRoot);
        return sendJson(res, 200, { articles });
      }

      const articleMatch = pathname.match(/^\/api\/articles\/([^/]+)$/);
      if (req.method === 'GET' && articleMatch) {
        const projectId = assertValidProjectId(decodeURIComponent(articleMatch[1]));
        const article = loadArticleSource(projectId, projectsRoot);
        return sendJson(res, 200, {
          article,
          translations: {
            en: readTranslation(projectId, 'en', projectsRoot),
            ja: readTranslation(projectId, 'ja', projectsRoot),
          },
        });
      }

      const saveTranslationMatch = pathname.match(/^\/api\/articles\/([^/]+)\/translations\/([^/]+)$/);
      if (req.method === 'PUT' && saveTranslationMatch) {
        const projectId = assertValidProjectId(decodeURIComponent(saveTranslationMatch[1]));
        const lang = assertValidLang(decodeURIComponent(saveTranslationMatch[2]));
        const body = await readJsonBody(req);
        const article = loadArticleSource(projectId, projectsRoot);
        const existing = readTranslation(projectId, lang, projectsRoot);
        const incomingMap = new Map(
          (Array.isArray(body.sections) ? body.sections : []).map((s) => [s.id, s])
        );
        const existingMap = new Map(
          (existing?.sections || []).map((s) => [s.id, s])
        );
        const mergedSections = article.sections.map((src) => {
          const inc = incomingMap.get(src.id);
          const prev = existingMap.get(src.id);
          return {
            id: src.id,
            label: src.label,
            zhTitle: src.title,
            zhText: src.zhText,
            translatedTitle: typeof inc?.translatedTitle === 'string'
              ? inc.translatedTitle
              : (prev?.translatedTitle || ''),
            translatedText: typeof inc?.translatedText === 'string'
              ? inc.translatedText
              : (prev?.translatedText || ''),
          };
        });
        const saved = saveTranslation(
          projectId,
          lang,
          {
            sourceTitle: article.title,
            translatedTitle: typeof body.translatedTitle === 'string'
              ? body.translatedTitle
              : (existing?.translatedTitle || ''),
            model: existing?.model || resolveEffectiveConfig(lang).model,
            sections: mergedSections,
          },
          projectsRoot
        );
        return sendJson(res, 200, { translation: saved });
      }

      const exportMatch = pathname.match(/^\/api\/articles\/([^/]+)\/export$/);
      if (req.method === 'GET' && exportMatch) {
        const projectId = assertValidProjectId(decodeURIComponent(exportMatch[1]));
        const lang = assertValidLang(url.searchParams.get('lang') || 'en');
        const format = url.searchParams.get('format') || 'txt';
        if (!['txt', 'md', 'bilingual'].includes(format)) {
          return sendJson(res, 400, { error: '不支持的导出格式' });
        }
        const article = loadArticleSource(projectId, projectsRoot);
        const translation = readTranslation(projectId, lang, projectsRoot);
        if (!translation) {
          return sendJson(res, 404, { error: '该语言尚未生成翻译稿' });
        }
        const content = formatExport(article, translation, format);
        const ext = format === 'txt' ? 'txt' : 'md';
        const suffix = format === 'bilingual' ? `${lang}_bilingual` : lang;
        const filename = `${projectId}_${suffix}.${ext}`;
        const mime = ext === 'md' ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8';
        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        });
        return res.end(content);
      }

      // Settings & Models
      if (req.method === 'GET' && pathname === '/api/settings') {
        return sendJson(res, 200, {
          config: publicTranslatorConfig(),
          presets: DEFAULT_MODEL_PRESETS,
        });
      }

      if (req.method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const config = saveTranslatorConfig(body);
        return sendJson(res, 200, { config });
      }

      if (req.method === 'POST' && pathname === '/api/settings/sync-whyvideo') {
        const config = syncFromWhyVideoSharedConfig();
        return sendJson(res, 200, { config });
      }

      if (req.method === 'POST' && pathname === '/api/test-openrouter') {
        const body = await readJsonBody(req);
        const result = await testOpenRouterConnection({
          baseUrl: body.baseUrl,
          apiKey: body.apiKey,
          model: body.model,
        });
        return sendJson(res, 200, result);
      }

      if (req.method === 'GET' && pathname === '/api/models') {
        const own = readTranslatorConfig();
        const effective = resolveEffectiveConfig('en');
        const force = url.searchParams.get('force') === '1';
        const result = await fetchOpenRouterModels({
          baseUrl: own.baseUrl || effective.baseUrl,
          apiKey: own.apiKey || effective.apiKey,
          force,
        });
        return sendJson(res, 200, result);
      }

      // Translation Jobs & Section Translation
      if (req.method === 'POST' && pathname === '/api/translate/start') {
        const body = await readJsonBody(req);
        const projectId = assertValidProjectId(body.projectId);
        const lang = assertValidLang(body.lang || 'en');
        const modelOverride = typeof body.model === 'string' ? body.model.trim() : '';
        const job = startFullTranslationJob({
          projectId,
          lang,
          modelOverride,
          projectsRoot,
        });
        return sendJson(res, 200, { job });
      }

      if (req.method === 'GET' && pathname === '/api/translate/status') {
        const projectId = assertValidProjectId(url.searchParams.get('projectId'));
        const lang = assertValidLang(url.searchParams.get('lang') || 'en');
        const job = getTranslationJob(projectId, lang);
        const translation = readTranslation(projectId, lang, projectsRoot);
        return sendJson(res, 200, { job, translation });
      }

      if (req.method === 'POST' && pathname === '/api/translate/cancel') {
        const body = await readJsonBody(req);
        const projectId = assertValidProjectId(body.projectId);
        const lang = assertValidLang(body.lang || 'en');
        const cancelled = cancelTranslationJob(projectId, lang);
        return sendJson(res, 200, { cancelled });
      }

      if (req.method === 'POST' && pathname === '/api/translate/section') {
        const body = await readJsonBody(req);
        const projectId = assertValidProjectId(body.projectId);
        const lang = assertValidLang(body.lang || 'en');
        const sectionId = String(body.sectionId || '').trim();
        if (!sectionId) return sendJson(res, 400, { error: '缺少 sectionId' });
        const result = await translateSingleSection({
          projectId,
          lang,
          sectionId,
          instruction: typeof body.instruction === 'string' ? body.instruction : '',
          modelOverride: typeof body.model === 'string' ? body.model.trim() : '',
          projectsRoot,
        });
        return sendJson(res, 200, result);
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: '接口不存在' });
      }

      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      const status = err?.message?.includes('无效') || err?.message?.includes('不支持') ? 400 : 500;
      sendJson(res, status, { error: String(err?.message || err) });
    }
  });
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const port = Number(process.env.TRANSLATOR_PORT || 4201);
  const server = createTranslatorServer({ projectsRoot: PROJECTS_ROOT });
  server.listen(port, '0.0.0.0', () => {
    console.log('\n=============================================================');
    console.log('🌐 WhyVideo 多语言口播读稿翻译工作台已启动');
    console.log(`👉 请在浏览器中打开：http://localhost:${port}`);
    console.log('=============================================================\n');
  });
}
