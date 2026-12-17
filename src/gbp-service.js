import { GoogleGenAI } from '@google/genai';
import {
  GBP_API_BASE,
  LOW_RATINGS,
  OAUTH_TOKEN_URL,
  POSITIVE_RATINGS,
} from './config.js';

const MAX_LOG_ENTRIES = 150;
const AUTO_REPLY_DELAY_MS = 250;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sanitizeReplyText(rawText) {
  let cleaned = (rawText || '').trim();
  // Strip wrapping markdown code blocks or surrounding quotes if a model emits them
  cleaned = cleaned.replace(/^```[\w]*\s*/i, '').replace(/\s*```$/i, '').trim();
  cleaned = cleaned.replace(/^["']+|["']+$/g, '').trim();
  cleaned = cleaned.replace(/\s+/g, ' ');
  return cleaned;
}

function buildPositiveReplyPrompt(businessName, review) {
  const reviewerName = review.reviewer?.displayName?.trim() || '';
  const ratingLabel = review.starRating === 'FIVE' ? '5-star' : '4-star';
  const comment = review.comment?.trim() || '';

  return [
    `You are the owner of "${businessName}". Write a warm, soft, appreciative owner reply to a customer's ${ratingLabel} Google review.`,
    'Strict rules:',
    '1. Maximum 2 sentences.',
    '2. Mention the customer\'s first name naturally ONLY if it looks like a real human name (skip usernames with numbers like "Yamuna123", handles, or non-name placeholders).',
    comment
      ? '3. Reference their comment naturally without repeating it word-for-word.'
      : `3. They left only a star rating with no written comment, so thank them warmly for visiting and supporting ${businessName}.`,
    review.starRating === 'FOUR'
      ? '4. Because this is a 4-star review, thank them warmly and express hope that their next visit is even better.'
      : '4. Keep the tone genuine, gracious, and welcoming.',
    '5. Return plain text only — no surrounding quotation marks, no emojis overload, and no markdown.',
    '',
    `Customer display name: ${reviewerName || '(Anonymous)'}`,
    `Star rating: ${review.starRating}`,
    `Customer comment: ${comment || '(No written comment)'}`,
  ].join('\n');
}

function buildLowRatingDraftPrompt(businessName, review) {
  const reviewerName = review.reviewer?.displayName?.trim() || '';
  const comment = review.comment?.trim() || '';

  return [
    `You are the owner of "${businessName}". Draft a calm, empathetic, professional owner reply to a customer's ${review.starRating}-star Google review.`,
    'Strict rules:',
    '1. Maximum 3 sentences.',
    '2. Mention the customer\'s first name naturally ONLY if it looks like a real human name (skip usernames with numbers, handles, or non-name placeholders).',
    '3. Apologize sincerely for their experience, acknowledge their feedback without arguing, and invite them to contact the store directly so you can make things right.',
    '4. Do not invent facts, refund promises, or phone numbers/emails that were not provided.',
    '5. Return plain text only — no surrounding quotation marks, no emojis, and no markdown.',
    '',
    `Customer display name: ${reviewerName || '(Anonymous)'}`,
    `Star rating: ${review.starRating}`,
    `Customer comment: ${comment || '(No written comment)'}`,
  ].join('\n');
}

export function createGbpService(config) {
  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });

  let schedulerTask = null;

  const state = {
    isWatching: false,
    isJobRunning: false,
    isRefreshing: false,
    lastRunAt: null,
    lastFetchedAt: null,
    lastError: null,
    lastStats: null,
    reviews: [],
    logs: [],
  };

  function attachScheduler(task) {
    schedulerTask = task;
  }

  function recordLog(level, message, details) {
    const timestamp = new Date().toISOString();
    const entry = {
      id: `${timestamp}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp,
      level,
      message,
      details: details ?? null,
    };

    state.logs.unshift(entry);
    if (state.logs.length > MAX_LOG_ENTRIES) {
      state.logs.length = MAX_LOG_ENTRIES;
    }
    return timestamp;
  }

  function log(level, message, details) {
    const timestamp = recordLog(level, message, details);
    const prefix = `[${timestamp}] [${level}]`;
    if (details !== undefined) {
      console.log(`${prefix} ${message}`, details);
    } else {
      console.log(`${prefix} ${message}`);
    }
  }

  function logError(message, error) {
    const detail = error instanceof Error ? error.stack || error.message : error;
    const timestamp = recordLog('ERROR', message, error instanceof Error ? error.message : String(error ?? ''));
    console.error(`[${timestamp}] [ERROR] ${message}`, detail ?? '');
  }

  async function refreshAccessToken() {
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: 'refresh_token',
    });

    const response = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const data = await response.json();
    if (!response.ok || !data.access_token) {
      throw new Error(
        `OAuth token refresh failed (${response.status}): ${JSON.stringify(data)}`
      );
    }

    return data.access_token;
  }

  async function fetchAllReviews(accessToken) {
    const allReviews = [];
    let pageToken = null;
    let pageNumber = 0;

    do {
      pageNumber += 1;
      const baseUrl = `${GBP_API_BASE}/${config.accountId}/${config.locationId}/reviews`;
      const url = new URL(baseUrl);
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken);
      }

      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          `Failed to fetch reviews on page ${pageNumber} (${response.status}): ${JSON.stringify(data)}`
        );
      }

      const pageReviews = Array.isArray(data.reviews) ? data.reviews : [];
      allReviews.push(...pageReviews);
      pageToken = data.nextPageToken || null;
    } while (pageToken);

    return allReviews;
  }

  async function generateContentWithRetry(prompt, maxAttempts = 3) {
    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model: config.geminiModel,
          contents: prompt,
          config: {
            temperature: 0.7,
          },
        });
        return response;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isRateLimit = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('503');
        if (!isRateLimit || attempt === maxAttempts) {
          throw err;
        }
        const backoffMs = attempt * 2000;
        log('WARN', `Gemini transient limit hit (attempt ${attempt}/${maxAttempts}), retrying in ${backoffMs}ms...`);
        await sleep(backoffMs);
      }
    }
    throw lastError;
  }

  async function generateReplyDraft(review) {
    const isPositive = POSITIVE_RATINGS.has(review.starRating);
    const prompt = isPositive
      ? buildPositiveReplyPrompt(config.businessName, review)
      : buildLowRatingDraftPrompt(config.businessName, review);

    const response = await generateContentWithRetry(prompt);
    const replyText = sanitizeReplyText(response.text);
    if (!replyText) {
      throw new Error('Gemini returned an empty reply.');
    }

    return replyText;
  }

  async function publishReviewReply(accessToken, reviewName, replyText) {
    const expectedPrefix = `${config.accountId}/${config.locationId}/reviews/`;
    if (
      typeof reviewName !== 'string' ||
      !reviewName.startsWith(expectedPrefix) ||
      reviewName.includes('..') ||
      reviewName.includes('?') ||
      reviewName.includes('#')
    ) {
      throw new Error('Invalid reviewName for configured GBP location.');
    }

    const url = `${GBP_API_BASE}/${reviewName}/reply`;
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ comment: replyText }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        `Failed to publish reply (${response.status}): ${JSON.stringify(data)}`
      );
    }

    return data;
  }

  function updateCachedReviewReply(reviewName, comment, apiResult) {
    const idx = state.reviews.findIndex((r) => r.name === reviewName);
    if (idx === -1) {
      return null;
    }

    const existing = state.reviews[idx];
    const updated = {
      ...existing,
      reviewReply: {
        comment: apiResult?.comment || comment,
        updateTime: apiResult?.updateTime || new Date().toISOString(),
      },
    };
    state.reviews[idx] = updated;
    return updated;
  }

  async function notifyLowRating(review) {
    const reviewerName = review.reviewer?.displayName?.trim() || 'Anonymous';
    const starRating = review.starRating || 'UNKNOWN';
    const comment = review.comment?.trim() || '(No written comment)';

    log('WARN', '[LOW_RATING_ALERT] Action required — manual review reply needed', {
      business: config.businessName,
      reviewName: review.name,
      reviewerName,
      starRating,
      comment,
      reviewUrl: config.directReviewUrl,
    });
  }

  async function refreshReviewsOnly() {
    if (state.isRefreshing) {
      return getPublicState();
    }

    state.isRefreshing = true;
    try {
      log('INFO', `Refreshing reviews from Google Business Profile for "${config.businessName}"...`);
      const accessToken = await refreshAccessToken();
      const reviews = await fetchAllReviews(accessToken);
      state.reviews = reviews;
      state.lastFetchedAt = new Date().toISOString();
      state.lastError = null;
      log('INFO', `Refreshed ${reviews.length} review(s) from Google Business Profile.`);
      return getPublicState();
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      logError('Failed to refresh reviews:', error);
      throw error;
    } finally {
      state.isRefreshing = false;
    }
  }

  async function processReviews() {
    if (!state.isWatching) {
      log('INFO', 'Auto-watching is off; skipping automatic review check.');
      return { skipped: true, stats: state.lastStats };
    }
    if (state.isJobRunning) {
      log('WARN', 'Previous review check is still running; skipping overlapping run.');
      return { skipped: true, stats: state.lastStats };
    }

    state.isJobRunning = true;
    const stats = {
      totalFetched: 0,
      unreplied: 0,
      replied: 0,
      lowRatingAlerts: 0,
      skippedUnknownRating: 0,
      errors: 0,
    };

    try {
      log('INFO', `Starting review check for "${config.businessName}" (${config.locationId})...`);

      const accessToken = await refreshAccessToken();
      const reviews = await fetchAllReviews(accessToken);
      state.reviews = reviews;
      state.lastFetchedAt = new Date().toISOString();
      state.lastError = null;

      stats.totalFetched = reviews.length;

      const unrepliedReviews = reviews.filter(
        (review) => review.reviewReply === null || review.reviewReply === undefined
      );
      stats.unreplied = unrepliedReviews.length;

      log(
        'INFO',
        `Fetched ${stats.totalFetched} review(s); ${stats.unreplied} unreplied.`
      );

      for (const review of unrepliedReviews) {
        if (!state.isWatching) {
          log('INFO', 'Auto-watching stopped; halting remaining auto-replies.');
          break;
        }
        const reviewLabel = review.name || review.reviewId || 'unknown-review';
        try {
          if (POSITIVE_RATINGS.has(review.starRating)) {
            const replyText = await generateReplyDraft(review);
            if (!state.isWatching) {
              log('INFO', 'Auto-watching stopped; halting remaining auto-replies.');
              break;
            }
            const published = await publishReviewReply(accessToken, review.name, replyText);
            updateCachedReviewReply(review.name, replyText, published);
            stats.replied += 1;
            log('INFO', `Replied to ${review.starRating} review ${reviewLabel}`, {
              reviewer: review.reviewer?.displayName || 'Anonymous',
              replyText,
            });
            await sleep(AUTO_REPLY_DELAY_MS);
          } else if (LOW_RATINGS.has(review.starRating)) {
            await notifyLowRating(review);
            stats.lowRatingAlerts += 1;
          } else {
            stats.skippedUnknownRating += 1;
            log('WARN', `Skipping review ${reviewLabel} with unexpected starRating: ${review.starRating}`);
          }
        } catch (reviewError) {
          stats.errors += 1;
          logError(`Failed processing review ${reviewLabel}:`, reviewError);
        }
      }

      state.lastStats = stats;
      state.lastRunAt = new Date().toISOString();
      log('INFO', 'Review check completed.', stats);
      return { skipped: false, stats };
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      logError('Review polling run failed:', error);
      return { skipped: false, error: state.lastError, stats };
    } finally {
      state.isJobRunning = false;
    }
  }

  async function publishManualReply(reviewName, comment) {
    const trimmed = typeof comment === 'string' ? comment.trim() : '';
    if (!trimmed) {
      throw new Error('Reply text cannot be empty.');
    }

    const accessToken = await refreshAccessToken();
    const apiResult = await publishReviewReply(accessToken, reviewName, trimmed);
    const updatedReview = updateCachedReviewReply(reviewName, trimmed, apiResult);

    log('INFO', `Published manual reply to ${reviewName}`, {
      replyText: trimmed,
    });

    return updatedReview;
  }

  function findReviewByName(reviewName) {
    return state.reviews.find((r) => r.name === reviewName) || null;
  }

  function computeSummary() {
    const total = state.reviews.length;
    let unreplied = 0;
    let replied = 0;
    let lowRatingUnreplied = 0;
    let lowRatingTotal = 0;
    let positiveUnreplied = 0;

    for (const review of state.reviews) {
      const hasReply = Boolean(review.reviewReply && review.reviewReply.comment);
      const isLow = LOW_RATINGS.has(review.starRating);
      const isPos = POSITIVE_RATINGS.has(review.starRating);

      if (hasReply) {
        replied += 1;
      } else {
        unreplied += 1;
        if (isLow) lowRatingUnreplied += 1;
        if (isPos) positiveUnreplied += 1;
      }
      if (isLow) {
        lowRatingTotal += 1;
      }
    }

    return {
      total,
      unreplied,
      replied,
      lowRatingUnreplied,
      lowRatingTotal,
      positiveUnreplied,
    };
  }

  function getPublicState() {
    return {
      businessName: config.businessName,
      locationId: config.locationId,
      directReviewUrl: config.directReviewUrl,
      geminiModel: config.geminiModel,
      cronSchedule: config.cronSchedule,
      port: config.port,
      isWatching: state.isWatching,
      isJobRunning: state.isJobRunning,
      isRefreshing: state.isRefreshing,
      lastRunAt: state.lastRunAt,
      lastFetchedAt: state.lastFetchedAt,
      lastError: state.lastError,
      lastStats: state.lastStats,
      summary: computeSummary(),
      reviews: state.reviews,
      logs: state.logs,
    };
  }

  async function startWatching() {
    if (state.isWatching) {
      return getPublicState();
    }
    state.isWatching = true;
    await schedulerTask?.start?.();
    log('INFO', `Auto-watching started (schedule: ${config.cronSchedule}). Running check now and continuing until stopped.`);
    void processReviews();
    return getPublicState();
  }

  async function stopWatching() {
    if (!state.isWatching) {
      return getPublicState();
    }
    state.isWatching = false;
    await schedulerTask?.stop?.();
    log('INFO', 'Auto-watching stopped. Scheduled checks are paused until you click Start Watching.');
    return getPublicState();
  }

  return {
    log,
    logError,
    attachScheduler,
    startWatching,
    stopWatching,
    refreshReviewsOnly,
    processReviews,
    generateReplyDraft,
    publishManualReply,
    findReviewByName,
    getPublicState,
  };
}
