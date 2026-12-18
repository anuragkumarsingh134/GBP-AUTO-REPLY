import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const MAX_JSON_BODY_BYTES = 128 * 1024;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new Error('Request body too large.');
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON request body.');
  }
}

function isValidReviewName(config, reviewName) {
  const expectedPrefix = `${config.accountId}/${config.locationId}/reviews/`;
  return (
    typeof reviewName === 'string' &&
    reviewName.startsWith(expectedPrefix) &&
    !reviewName.includes('..') &&
    !reviewName.includes('?') &&
    !reviewName.includes('#')
  );
}

async function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolvedPath = path.resolve(PUBLIC_DIR, `.${cleanPath}`);

  if (!resolvedPath.startsWith(PUBLIC_DIR + path.sep) && resolvedPath !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const content = await fs.readFile(resolvedPath);
    const ext = path.extname(resolvedPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(content);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
}

export function startServer(config, service, extras = {}) {
  const { analyticsService = null, profileService = null } = extras;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || `localhost:${config.port}`}`);
      const method = req.method || 'GET';

      // --- Reviews & Watching ---
      if (method === 'GET' && url.pathname === '/api/state') {
        sendJson(res, 200, service.getPublicState());
        return;
      }

      if (method === 'POST' && url.pathname === '/api/reviews/refresh') {
        const updatedState = await service.refreshReviewsOnly();
        sendJson(res, 200, updatedState);
        return;
      }

      if (method === 'POST' && url.pathname === '/api/watching/start') {
        const updatedState = await service.startWatching();
        sendJson(res, 200, {
          watching: true,
          state: updatedState,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/watching/stop') {
        const updatedState = await service.stopWatching();
        sendJson(res, 200, {
          watching: false,
          state: updatedState,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/reviews/draft') {
        const body = await readJsonBody(req);
        const reviewName = typeof body.reviewName === 'string' ? body.reviewName.trim() : '';
        if (!reviewName) {
          sendJson(res, 400, { error: 'reviewName is required.' });
          return;
        }

        const review = service.findReviewByName(reviewName);
        if (!review) {
          sendJson(res, 404, { error: 'Review not found in cache. Try refreshing reviews first.' });
          return;
        }

        const draft = await service.generateReplyDraft(review);
        sendJson(res, 200, { draft });
        return;
      }

      if (method === 'PUT' && url.pathname === '/api/reviews/reply') {
        const body = await readJsonBody(req);
        const reviewName = typeof body.reviewName === 'string' ? body.reviewName.trim() : '';
        const comment = typeof body.comment === 'string' ? body.comment.trim() : '';

        if (!reviewName || !comment) {
          sendJson(res, 400, { error: 'Both reviewName and comment are required.' });
          return;
        }

        if (!isValidReviewName(config, reviewName)) {
          sendJson(res, 400, { error: 'Invalid reviewName for configured GBP location.' });
          return;
        }

        const updatedReview = await service.publishManualReply(reviewName, comment);
        sendJson(res, 200, {
          ok: true,
          review: updatedReview,
          summary: service.getPublicState().summary,
        });
        return;
      }

      // --- Feature 5: Settings & 4★ Approval Queue ---
      if (method === 'PUT' && url.pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const settings = await service.updateSettings({
          holdFourStarComplaints: Boolean(body.holdFourStarComplaints),
        });
        sendJson(res, 200, { ok: true, settings });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/approvals/approve') {
        const body = await readJsonBody(req);
        const reviewName = typeof body.reviewName === 'string' ? body.reviewName.trim() : '';
        const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
        if (!reviewName || !comment) {
          sendJson(res, 400, { error: 'Both reviewName and comment are required.' });
          return;
        }
        if (!isValidReviewName(config, reviewName)) {
          sendJson(res, 400, { error: 'Invalid reviewName for configured GBP location.' });
          return;
        }
        const result = await service.approvePendingReply(reviewName, comment);
        sendJson(res, 200, {
          ok: true,
          ...result,
          summary: service.getPublicState().summary,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/approvals/dismiss') {
        const body = await readJsonBody(req);
        const reviewName = typeof body.reviewName === 'string' ? body.reviewName.trim() : '';
        if (!reviewName) {
          sendJson(res, 400, { error: 'reviewName is required.' });
          return;
        }
        if (!isValidReviewName(config, reviewName)) {
          sendJson(res, 400, { error: 'Invalid reviewName for configured GBP location.' });
          return;
        }
        const pendingApprovals = await service.dismissPendingApproval(reviewName);
        sendJson(res, 200, {
          ok: true,
          pendingApprovals,
          summary: service.getPublicState().summary,
        });
        return;
      }

      // --- Feature 4: Analytics ---
      if (method === 'GET' && url.pathname === '/api/analytics/metrics') {
        if (!analyticsService) {
          sendJson(res, 501, { error: 'Analytics service is not configured.' });
          return;
        }
        const days = Number.parseInt(url.searchParams.get('days') || '30', 10);
        const refresh = url.searchParams.get('refresh') === '1';
        const metrics = await analyticsService.getMetrics(days, { refresh });
        sendJson(res, 200, metrics);
        return;
      }

      if (method === 'GET' && url.pathname === '/api/analytics/keywords') {
        if (!analyticsService) {
          sendJson(res, 501, { error: 'Analytics service is not configured.' });
          return;
        }
        const refresh = url.searchParams.get('refresh') === '1';
        const keywords = await analyticsService.getKeywords({ refresh });
        sendJson(res, 200, keywords);
        return;
      }

      if (method === 'POST' && url.pathname === '/api/analytics/refresh') {
        if (!analyticsService) {
          sendJson(res, 501, { error: 'Analytics service is not configured.' });
          return;
        }
        const data = await analyticsService.refreshAll();
        sendJson(res, 200, data);
        return;
      }

      // --- Feature 6: Profile, Special Hours & Health Check ---
      if (method === 'GET' && url.pathname === '/api/profile') {
        if (!profileService) {
          sendJson(res, 501, { error: 'Profile service is not configured.' });
          return;
        }
        const refreshProfile = url.searchParams.get('refresh') === '1';
        const overview = await profileService.getOverview({ refreshProfile });
        sendJson(res, 200, overview);
        return;
      }

      if (method === 'PUT' && url.pathname === '/api/profile/special-hours') {
        if (!profileService) {
          sendJson(res, 501, { error: 'Profile service is not configured.' });
          return;
        }
        const body = await readJsonBody(req);
        if (!Array.isArray(body.specialHourPeriods)) {
          sendJson(res, 400, { error: 'specialHourPeriods must be an array.' });
          return;
        }
        const result = await profileService.updateSpecialHours(body.specialHourPeriods);
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      if (method === 'PUT' && url.pathname === '/api/profile/baseline') {
        if (!profileService) {
          sendJson(res, 501, { error: 'Profile service is not configured.' });
          return;
        }
        const body = await readJsonBody(req);
        await profileService.saveBaseline({
          websiteUri: body.websiteUri,
          primaryPhone: body.primaryPhone,
          primaryCategory: body.primaryCategory,
        });
        const checked = await profileService.runHealthCheck();
        sendJson(res, 200, { ok: true, ...checked });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/profile/health-check') {
        if (!profileService) {
          sendJson(res, 501, { error: 'Profile service is not configured.' });
          return;
        }
        const checked = await profileService.runHealthCheck();
        sendJson(res, 200, { ok: true, ...checked });
        return;
      }

      // --- Static files ---
      if (method === 'GET') {
        await serveStatic(url.pathname, res);
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed.' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unexpected server error.';
      service.logError('HTTP request failed:', error);
      sendJson(res, 500, { error: message });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.off('error', reject);
      const url = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
      service.log('INFO', `Web dashboard listening at ${url}`);
      resolve({
        server,
        url,
        close: () =>
          new Promise((resClose, rejClose) => {
            server.close((err) => (err ? rejClose(err) : resClose()));
          }),
      });
    });
  });
}
