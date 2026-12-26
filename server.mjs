import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJSON(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  res.end(JSON.stringify(payload));
}

async function readJSONBody(req, maxBytes = 512 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request body too large');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

/**
 * Normalize a user-supplied OpenAI-compatible base URL.
 * Accepts e.g.:
 *   http://localhost:11434/v1
 *   http://192.168.1.50:1234/v1/
 *   https://openrouter.ai/api/v1/chat/completions
 */
export function normalizeOpenAIBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  let clean = trimmed.replace(/\/+$/, '');
  clean = clean.replace(/\/chat\/completions$/i, '');
  clean = clean.replace(/\/models$/i, '');
  return { baseUrl: clean, hostname: parsed.hostname.toLowerCase() };
}

function buildUpstreamHeaders(apiKey, hostname) {
  const headers = {
    'Content-Type': 'application/json',
  };
  const key = String(apiKey || '').trim();
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  if (hostname.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = `http://127.0.0.1:${PORT}`;
    headers['X-Title'] = "After-Hours Hold'em";
  }
  return headers;
}

function getServerFallbackApiKey(hostname) {
  if (hostname.includes('openrouter.ai') && process.env.OPENROUTER_API_KEY) {
    return process.env.OPENROUTER_API_KEY;
  }
  return process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY || '';
}

async function handleAnalystConfig(res) {
  sendJSON(res, 200, {
    defaultBaseUrl: process.env.OPENAI_BASE_URL || '',
    defaultModel: process.env.OPENAI_MODEL || '',
    hasServerApiKey: Boolean(process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY),
  });
}

async function handleAnalystModels(req, res) {
  let body;
  try {
    body = await readJSONBody(req);
  } catch (err) {
    sendJSON(res, 400, { error: err.message || 'Invalid JSON body' });
    return;
  }

  const normalized = normalizeOpenAIBaseUrl(body.baseUrl || process.env.OPENAI_BASE_URL);
  if (!normalized) {
    sendJSON(res, 400, {
      error: 'Invalid Base URL. Use an http:// or https:// OpenAI-compatible URL (e.g. http://localhost:11434/v1).',
    });
    return;
  }

  const effectiveKey = String(body.apiKey || '').trim() || getServerFallbackApiKey(normalized.hostname);
  const headers = buildUpstreamHeaders(effectiveKey, normalized.hostname);
  delete headers['Content-Type'];

  try {
    const upstream = await fetch(`${normalized.baseUrl}/models`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000),
    });

    const text = await upstream.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // Non-JSON upstream error
    }

    if (!upstream.ok) {
      const msg = data?.error?.message || data?.message || text.slice(0, 240) || `HTTP ${upstream.status}`;
      sendJSON(res, upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502, {
        error: `Could not fetch models (${upstream.status}): ${msg}`,
      });
      return;
    }

    const list = Array.isArray(data?.data)
      ? data.data.map((m) => m.id).filter(Boolean)
      : Array.isArray(data?.models)
        ? data.models.map((m) => (typeof m === 'string' ? m : m.id || m.name)).filter(Boolean)
        : [];

    list.sort((a, b) => a.localeCompare(b));
    sendJSON(res, 200, { models: list });
  } catch (err) {
    const reason = err?.cause?.code || err?.name || err?.message || 'Network error';
    sendJSON(res, 502, {
      error: `Failed to reach ${normalized.baseUrl}/models (${reason}). Check that the server is running and reachable on your network.`,
    });
  }
}

async function handleAnalystChat(req, res) {
  let body;
  try {
    body = await readJSONBody(req);
  } catch (err) {
    sendJSON(res, 400, { error: err.message || 'Invalid JSON body' });
    return;
  }

  const normalized = normalizeOpenAIBaseUrl(body.baseUrl || process.env.OPENAI_BASE_URL);
  if (!normalized) {
    sendJSON(res, 400, {
      error: 'Missing or invalid Base URL. Configure an OpenAI-compatible endpoint in Coach Settings.',
    });
    return;
  }

  const model = String(body.model || process.env.OPENAI_MODEL || '').trim();
  if (!model) {
    sendJSON(res, 400, { error: 'Missing model name. Enter or fetch a model in Coach Settings.' });
    return;
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (messages.length === 0) {
    sendJSON(res, 400, { error: 'No messages provided.' });
    return;
  }

  const effectiveKey = String(body.apiKey || '').trim() || getServerFallbackApiKey(normalized.hostname);
  const headers = buildUpstreamHeaders(effectiveKey, normalized.hostname);

  const wantsStream = Boolean(body.stream);
  const payload = {
    model,
    messages,
    temperature: typeof body.temperature === 'number' ? body.temperature : 0.35,
    stream: wantsStream,
  };
  if (typeof body.maxTokens === 'number' && body.maxTokens > 0) {
    payload.max_tokens = Math.round(body.maxTokens);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(new Error('Request timed out')), wantsStream ? 120000 : 60000);
  const onClientClose = () => {
    if (!res.writableEnded) controller.abort(new Error('Client disconnected'));
  };
  req.on('close', onClientClose);

  try {
    const upstream = await fetch(`${normalized.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      const text = await upstream.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        // Non-JSON response
      }
      const msg = data?.error?.message || data?.message || text.slice(0, 300) || `HTTP ${upstream.status}`;
      sendJSON(res, upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502, {
        error: `Provider error (${upstream.status}): ${msg}`,
      });
      return;
    }

    if (wantsStream) {
      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      if (contentType.includes('text/event-stream') && upstream.body) {
        const reader = upstream.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!res.writableEnded) {
            res.write(value);
          }
        }
        if (!res.writableEnded) res.end();
        return;
      }

      // Fallback if an upstream provider ignored stream:true and returned JSON
      const data = await upstream.json().catch(() => null);
      const reply = data?.choices?.[0]?.message?.content || '';
      if (reply) {
        res.write(
          `data: ${JSON.stringify({
            model: data?.model || model,
            choices: [{ delta: { content: reply } }],
          })}\n\n`
        );
      }
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    const text = await upstream.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // Non-JSON response
    }

    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      sendJSON(res, 502, { error: 'Provider returned an empty response.' });
      return;
    }

    sendJSON(res, 200, {
      reply: reply.trim(),
      model: data?.model || model,
      usage: data?.usage || null,
    });
  } catch (err) {
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    const reason = err?.cause?.code || err?.name || err?.message || 'Network error';
    sendJSON(res, 502, {
      error: `Failed to reach ${normalized.baseUrl}/chat/completions (${reason}). Verify the server URL and network access.`,
    });
  } finally {
    clearTimeout(timeoutId);
    req.off('close', onClientClose);
  }
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    try {
      const urlPath = (req.url || '/').split('?')[0];

      // API routes for the AI Poker Analyst proxy
      if (urlPath === '/api/analyst/config' && req.method === 'GET') {
        await handleAnalystConfig(res);
        return;
      }
      if (urlPath === '/api/analyst/models' && req.method === 'POST') {
        await handleAnalystModels(req, res);
        return;
      }
      if (urlPath === '/api/analyst/chat' && req.method === 'POST') {
        await handleAnalystChat(req, res);
        return;
      }

      const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const filePath = path.join(__dirname, safePath);

      if (!filePath.startsWith(__dirname)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const stat = await fs.stat(filePath);
      if (stat.isDirectory()) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const content = await fs.readFile(filePath);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(content);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        res.writeHead(404);
        res.end('Not Found');
      } else {
        res.writeHead(500);
        res.end('Internal Server Error');
      }
    }
  });
}

// Start server only when executed directly (so unit tests can import helpers cleanly)
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const server = createAppServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`After-Hours Hold'em running at http://127.0.0.1:${PORT}`);
  });
}
