// Public landing page + live bot status server. Uses only Node built-ins:
// serves ./public statically and exposes GET /api/status for the dashboard.

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg', '.txt', '.webmanifest']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': [
    "default-src 'self'",
    "img-src 'self' data: https:",
    "style-src 'self'",
    "script-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
};

const fileCache = new Map();

function resolveStaticPath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (!decoded || decoded.includes('\0')) return null;
  if (decoded === '/') decoded = '/index.html';
  if (decoded === '/favicon.ico') decoded = '/favicon.svg';

  const relative = decoded.replace(/^\/+/, '');
  if (!relative) return null;
  const parts = relative.split('/');
  if (parts.some((part) => !part || part === '..' || part.startsWith('.'))) return null;

  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return null;
  return filePath;
}

function loadStaticFile(filePath) {
  let stats;
  try {
    stats = fs.statSync(filePath);
  } catch {
    return null;
  }
  if (!stats.isFile()) return null;

  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) return cached;

  const ext = path.extname(filePath).toLowerCase();
  const body = fs.readFileSync(filePath);
  const entry = {
    mtimeMs: stats.mtimeMs,
    size: stats.size,
    ext,
    body,
    gzip: COMPRESSIBLE.has(ext) ? zlib.gzipSync(body) : null,
    etag: `"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`,
  };
  fileCache.set(filePath, entry);
  return entry;
}

function sendJson(res, statusCode, data, method = 'GET') {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(method === 'HEAD' ? undefined : body);
}

function sendText(res, statusCode, text, method = 'GET', extraHeaders = {}) {
  const body = Buffer.from(text);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(method === 'HEAD' ? undefined : body);
}

function safeStatus(getStatus) {
  try {
    const status = typeof getStatus === 'function' ? getStatus() : null;
    if (status && typeof status === 'object') return status;
  } catch (error) {
    console.warn('Web status provider failed:', error?.message || error);
  }
  return { online: false, updatedAt: new Date().toISOString() };
}

function sendStatic(res, req, filePath) {
  const method = req.method || 'GET';
  const entry = loadStaticFile(filePath);
  if (!entry) return sendText(res, 404, 'Not Found', method);

  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': MIME_TYPES[entry.ext] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=300',
    ETag: entry.etag,
  };

  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch && ifNoneMatch === entry.etag) {
    res.writeHead(304, headers);
    res.end();
    return undefined;
  }

  const acceptsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  if (acceptsGzip && entry.gzip) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
    headers['Content-Length'] = entry.gzip.length;
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : entry.gzip);
    return undefined;
  }

  headers['Content-Length'] = entry.body.length;
  res.writeHead(200, headers);
  res.end(method === 'HEAD' ? undefined : entry.body);
  return undefined;
}

function createWebServer({ getStatus } = {}) {
  return http.createServer((req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      sendText(res, 405, 'Method Not Allowed', method, { Allow: 'GET, HEAD' });
      return;
    }

    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      sendText(res, 400, 'Bad Request', method);
      return;
    }

    if (pathname === '/api/status') {
      sendJson(res, 200, safeStatus(getStatus), method);
      return;
    }
    if (pathname === '/api/health') {
      sendJson(res, 200, { ok: true, time: new Date().toISOString() }, method);
      return;
    }
    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'Not found' }, method);
      return;
    }

    const filePath = resolveStaticPath(pathname);
    if (!filePath) {
      sendText(res, 404, 'Not Found', method);
      return;
    }
    sendStatic(res, req, filePath);
  });
}

async function startWebServer({
  getStatus,
  port = 3000,
  host = '0.0.0.0',
  quiet = false,
} = {}) {
  const server = createWebServer({ getStatus });
  const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;

  const started = await new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    server.once('error', (error) => {
      console.warn(`Could not start the web page on ${host}:${port}: ${error.message}`);
      finish(null);
    });

    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = address && typeof address === 'object' ? address.port : port;
      if (!quiet) {
        console.log(`Web page listening on http://${displayHost}:${actualPort}`);
      }
      finish(server);
    });
  });

  if (started) {
    server.on('error', (error) => {
      console.warn('Web server error:', error?.message || error);
    });
  }
  return started;
}

module.exports = {
  PUBLIC_DIR,
  createWebServer,
  startWebServer,
};
