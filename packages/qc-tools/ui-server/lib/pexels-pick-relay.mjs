import crypto from 'node:crypto';
import { readBody } from './config.mjs';

const SESSION_TTL_MS = 10 * 60 * 1000;
const sessions = new Map();
let latestToken = null;

export function isLoopbackAddress(remoteAddress) {
  const addr = String(remoteAddress || '').trim();
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function getLiveSession(token = latestToken) {
  for (const [key, session] of sessions) {
    if (Date.now() - session.createdAt > SESSION_TTL_MS) sessions.delete(key);
  }
  return sessions.get(token);
}

export function startPexelsPickSession({ projectId = '', rowIdx = 0 } = {}) {
  const token = crypto.randomBytes(16).toString('hex');
  const idx = Number.isInteger(Number(rowIdx)) ? Number(rowIdx) : 0;
  getLiveSession();
  latestToken = token;
  sessions.set(token, {
    token,
    projectId: String(projectId || ''),
    rowIdx: idx,
    createdAt: Date.now(),
    extensionSeenAt: 0,
    picked: null,
  });
  return { ok: true, token, rowIdx: idx };
}

export function getPexelsPickStatus(token, consume = false) {
  const session = getLiveSession(token);
  if (!session || !token || session.token !== String(token)) {
    return { ok: true, active: false, extensionConnected: false, picked: null };
  }
  const picked = session.picked || null;
  if (consume && picked) {
    session.picked = null;
  }
  return {
    ok: true,
    active: true,
    extensionConnected: Boolean(session.extensionSeenAt),
    picked,
  };
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...corsHeaders(),
  });
  res.end(JSON.stringify(payload));
}

export async function handlePexelsExtensionBridge(req, res, url, pathname) {
  if (pathname !== '/api/pexels-pick/active' && pathname !== '/api/pexels-pick/submit') {
    return false;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/pexels-pick/active') {
    const queryToken = String(url?.searchParams?.get('token') || '').trim();
    if (!queryToken && !isLoopbackAddress(req.socket?.remoteAddress)) {
      sendJson(res, 403, { ok: false, error: '仅允许本机浏览器扩展无令牌访问' });
      return true;
    }
    const session = queryToken ? getLiveSession(queryToken) : getLiveSession();
    if (!session || (queryToken && session.token !== queryToken)) {
      sendJson(res, 200, { ok: true, active: false });
      return true;
    }
    session.extensionSeenAt = Date.now();
    sendJson(res, 200, {
      ok: true,
      active: true,
      token: session.token,
      rowIdx: session.rowIdx,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/pexels-pick/submit') {
    let body = {};
    try {
      body = await readBody(req);
    } catch {
      sendJson(res, 400, { ok: false, error: '请求体格式无效' });
      return true;
    }
    const token = String(body.token || '').trim();
    const session = getLiveSession(token);
    if (!session || !token || token !== session.token) {
      sendJson(res, 404, { ok: false, error: '选片会话已过期或不存在' });
      return true;
    }
    const rawUrl = String(body.url || body.pageUrl || '').trim();
    let validUrl = '';
    try {
      const parsed = new URL(rawUrl);
      if (['http:', 'https:'].includes(parsed.protocol)) {
        validUrl = parsed.toString();
      }
    } catch {}
    if (!validUrl) {
      sendJson(res, 400, { ok: false, error: '无效的视频链接' });
      return true;
    }
    session.extensionSeenAt = Date.now();
    session.picked = {
      url: validUrl,
      pageUrl: String(body.pageUrl || '').trim(),
      durationSec: Number.isFinite(Number(body.durationSec)) ? Number(body.durationSec) : null,
      currentTimeSec: Number.isFinite(body.currentTimeSec) && body.currentTimeSec >= 0 ? body.currentTimeSec : null,
      pickedAt: Date.now(),
    };
    sendJson(res, 200, { ok: true });
    return true;
  }

  sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  return true;
}
