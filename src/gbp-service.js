import { GoogleGenAI } from '@google/genai';
import {
  GBP_API_BASE,
  LOW_RATINGS,
  OAUTH_TOKEN_URL,
  POSITIVE_RATINGS,
} from './config.js';
import { createDataStore } from './data-store.js';

const MAX_LOG_ENTRIES = 150;
const AUTO_REPLY_DELAY_MS = 250;

const TONE_STYLES = [
  'grateful & concise — brief, warm appreciation with zero fluff',
  'enthusiastic & friendly — upbeat, joyful energy from the store team',
  'appreciative & specific — warmly highlight the exact product or service detail they praised',
  'warm & welcoming — personal boutique-owner touch inviting them back again soon',
  'gracious & attentive — thoughtful thanks celebrating their style and visit',
];

const COMPLAINT_FALLBACK_PATTERN =
  /\b(expensive|pricey|costly|overpriced|high price|stock|out of stock|limited|size|sizing|fitting|fit|wait|waiting|slow|rude|staff|service|issue|problem|improve|improvement|less|missing|disappoint|could be|needs|crowd|parking|exchange|return)\b/i;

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

function buildPositiveReplyPrompt(businessName, review, options = {}) {
  const reviewerName = review.reviewer?.displayName?.trim() || '';
  const ratingLabel = review.starRating === 'FIVE' ? '5-star' : '4-star';
  const comment = review.comment?.trim() || '';
  const toneStyle = options.toneStyle || TONE_STYLES[0];
  const recentReplies = Array.isArray(options.recentReplies) ? options.recentReplies.slice(0, 5) : [];

  const lines = [
    `You are the owner of "${businessName}". Write a natural, warm owner reply to a customer's ${ratingLabel} Google review.`,
    `Tone style for this reply: ${toneStyle}.`,
    'Strict rules:',
    '1. Maximum 2 sentences (3 sentences max ONLY if addressing a specific 4-star suggestion).',
    '2. ANTI-REPETITION: Do NOT start with generic overused openers like "Thank you so much for...", "Thank you for...", or "Thanks so much for...". Use a fresh, varied opening.',
    '3. Mention the customer\'s first name naturally ONLY if it looks like a real human name (skip usernames with numbers like "Yamuna123", handles, or non-name placeholders).',
    comment
      ? '4. Naturally reference concrete details from their review (such as kurtis, leggings, fabric quality, pricing, collection, sizing, or staff) without keyword stuffing or sounding robotic.'
      : `4. They left only a star rating with no written comment, so appreciate their visit and support for ${businessName} warmly with a fresh opening.`,
    comment
      ? '5. LANGUAGE MATCHING: Detect the language and script of the customer\'s review (English, Telugu, Hindi, or Romanized Hinglish/Telugish) and reply in that exact matching language and style.'
      : '5. Reply in natural, warm English.',
    review.starRating === 'FOUR'
      ? '6. Because this is a 4-star review, stay gracious, acknowledge any suggestion constructively if present, and express hope that their next visit is even better.'
      : '6. Keep the tone genuine, human, and welcoming.',
    '7. Return plain text only — no surrounding quotation marks, no emoji overload, and no markdown.',
  ];

  if (recentReplies.length > 0) {
    lines.push(
      '',
      'Do NOT reuse similar openings, sentence structures, or phrasing from these recent replies:'
    );
    recentReplies.forEach((prev, idx) => {
      lines.push(`- Recent ${idx + 1}: ${prev}`);
    });
  }

  lines.push(
    '',
    `Customer display name: ${reviewerName || '(Anonymous)'}`,
    `Star rating: ${review.starRating}`,
    `Customer comment: ${comment || '(No written comment)'}`
  );

  return lines.join('\n');
}

function buildLowRatingDraftPrompt(businessName, review) {
  const reviewerName = review.reviewer?.displayName?.trim() || '';
  const comment = review.comment?.trim() || '';

  return [
    `You are the owner of "${businessName}". Draft a calm, empathetic, professional owner reply to a customer's ${review.starRating}-star Google review.`,
    'Strict rules:',
    '1. Maximum 3 sentences.',
    '2. Mention the customer\'s first name naturally ONLY if it looks like a real human name (skip usernames with numbers, handles, or non-name placeholders).',
    '3. Apologize sincerely for their experience, acknowledge their feedback without arguing, and invite them to contact or visit the store directly so you can make things right.',
    comment
      ? '4. Match the language/style of the customer\'s review (English, Telugu, Hindi, or natural Hinglish/Telugish).'
      : '4. Write in natural, calm English.',
    '5. Do not invent facts, refund promises, or phone numbers/emails that were not provided.',
    '6. Return plain text only — no surrounding quotation marks, no emojis, and no markdown.',
    '',
    `Customer display name: ${reviewerName || '(Anonymous)'}`,
    `Star rating: ${review.starRating}`,
    `Customer comment: ${comment || '(No written comment)'}`,
  ].join('\n');
}

function buildComplaintDetectionPrompt(businessName, review) {
  const comment = review.comment?.trim() || '';
  return [
    `Analyze this 4-star Google review for "${businessName}" (a clothing/apparel store).`,
    'Determine if the written review contains any complaint, dissatisfaction, negative remark, or constructive criticism/suggestion (e.g., high prices, limited stock, sizing issues, waiting time, service/staff issue, quality concern).',
    'Purely positive praise (e.g., "Good collection and nice staff") is NOT a complaint.',
    'Respond strictly with valid JSON only: {"hasComplaint": boolean, "reason": "short 3-8 word summary or empty string"}',
    '',
    `Review text: ${comment}`,
  ].join('\n');
}

function parseJsonObjectSafe(rawText) {
  const trimmed = (rawText || '').trim();
  const stripped = trimmed
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(stripped);
  } catch {
    const match = stripped.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

export function createGbpService(config, providedStore = null) {
  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
  const dataStore = providedStore || createDataStore(config.dataDir);

  let schedulerTask = null;
  let toneIndex = 0;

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
    settings: { holdFourStarComplaints: true },
    pendingApprovals: [],
    recentRepliesCount: 0,
  };

  async function initPersistence() {
    await dataStore.ensureDir();
    state.settings = await dataStore.getSettings();
    state.pendingApprovals = await dataStore.getPendingApprovals();
    const recent = await dataStore.getRecentReplies();
    state.recentRepliesCount = recent.length;
  }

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

  async function generateContentWithRetry(prompt, extraConfig = {}, maxAttempts = 3) {
    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model: config.geminiModel,
          contents: prompt,
          config: {
            temperature: 0.75,
            ...extraConfig,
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

  async function detectFourStarComplaint(review) {
    const comment = review.comment?.trim() || '';
    if (!comment) {
      return { hasComplaint: false, reason: '' };
    }

    try {
      const prompt = buildComplaintDetectionPrompt(config.businessName, review);
      const response = await generateContentWithRetry(prompt, { temperature: 0.1 });
      const parsed = parseJsonObjectSafe(response.text);
      if (parsed && typeof parsed.hasComplaint === 'boolean') {
        return {
          hasComplaint: parsed.hasComplaint,
          reason: typeof parsed.reason === 'string' ? parsed.reason.trim() : '',
        };
      }
    } catch (err) {
      log('WARN', `Gemini complaint check fallback triggered for ${review.name}: ${err.message}`);
    }

    const matched = comment.match(COMPLAINT_FALLBACK_PATTERN);
    return {
      hasComplaint: Boolean(matched),
      reason: matched ? `Mentions "${matched[0]}"` : '',
    };
  }

  async function generateReplyDraft(review) {
    const isPositive = POSITIVE_RATINGS.has(review.starRating);
    const recentReplies = await dataStore.getRecentReplies();
    const toneStyle = TONE_STYLES[toneIndex % TONE_STYLES.length];
    toneIndex = (toneIndex + 1) % TONE_STYLES.length;

    const prompt = isPositive
      ? buildPositiveReplyPrompt(config.businessName, review, { toneStyle, recentReplies })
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

  async function recordPublishedReply(replyText) {
    const updated = await dataStore.addRecentReply(replyText);
    state.recentRepliesCount = updated.length;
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
      pendingApprovals: 0,
      lowRatingAlerts: 0,
      skippedUnknownRating: 0,
      errors: 0,
    };

    try {
      log('INFO', `Starting review check for "${config.businessName}" (${config.locationId})...`);

      const settings = await dataStore.getSettings();
      state.settings = settings;
      let approvals = await dataStore.getPendingApprovals();
      state.pendingApprovals = approvals;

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
            const existingApproval = approvals.find((item) => item.reviewName === review.name);
            if (existingApproval && (existingApproval.status === 'pending' || existingApproval.status === 'dismissed')) {
              log('INFO', `Skipping ${reviewLabel} (already ${existingApproval.status} in approval queue).`);
              continue;
            }

            if (
              settings.holdFourStarComplaints &&
              review.starRating === 'FOUR' &&
              Boolean(review.comment?.trim())
            ) {
              const complaintCheck = await detectFourStarComplaint(review);
              if (complaintCheck.hasComplaint) {
                const draftReply = await generateReplyDraft(review);
                const entry = {
                  reviewName: review.name,
                  reviewerName: review.reviewer?.displayName?.trim() || 'Anonymous',
                  starRating: review.starRating,
                  comment: review.comment.trim(),
                  createTime: review.createTime || review.updateTime || null,
                  draftReply,
                  flagReason: complaintCheck.reason || 'Written feedback/suggestion detected',
                  flaggedAt: new Date().toISOString(),
                  status: 'pending',
                };
                approvals = [entry, ...approvals.filter((item) => item.reviewName !== review.name)];
                await dataStore.savePendingApprovals(approvals);
                state.pendingApprovals = approvals;
                stats.pendingApprovals += 1;
                log('WARN', `[PENDING_APPROVAL] Held 4-star review ${reviewLabel} for approval`, {
                  reviewer: entry.reviewerName,
                  reason: entry.flagReason,
                });
                continue;
              }
            }

            const replyText = await generateReplyDraft(review);
            if (!state.isWatching) {
              log('INFO', 'Auto-watching stopped; halting remaining auto-replies.');
              break;
            }
            const published = await publishReviewReply(accessToken, review.name, replyText);
            updateCachedReviewReply(review.name, replyText, published);
            await recordPublishedReply(replyText);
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
    await recordPublishedReply(trimmed);

    // Clear from pending approvals if it was queued
    const approvals = await dataStore.getPendingApprovals();
    const filtered = approvals.filter((item) => item.reviewName !== reviewName);
    if (filtered.length !== approvals.length) {
      await dataStore.savePendingApprovals(filtered);
      state.pendingApprovals = filtered;
    }

    log('INFO', `Published manual reply to ${reviewName}`, {
      replyText: trimmed,
    });

    return updatedReview;
  }

  async function approvePendingReply(reviewName, comment) {
    const updatedReview = await publishManualReply(reviewName, comment);
    return {
      review: updatedReview,
      pendingApprovals: getActivePendingApprovals(),
    };
  }

  async function dismissPendingApproval(reviewName) {
    const approvals = await dataStore.getPendingApprovals();
    const existingIdx = approvals.findIndex((item) => item.reviewName === reviewName);
    if (existingIdx === -1) {
      throw new Error('Pending approval item not found.');
    }

    approvals[existingIdx] = {
      ...approvals[existingIdx],
      status: 'dismissed',
      dismissedAt: new Date().toISOString(),
    };
    await dataStore.savePendingApprovals(approvals);
    state.pendingApprovals = approvals;
    log('INFO', `Dismissed 4-star pending approval for ${reviewName}`);
    return getActivePendingApprovals();
  }

  async function updateSettings(partial) {
    const next = await dataStore.saveSettings(partial);
    state.settings = next;
    log('INFO', 'Updated auto-reply settings.', next);
    return next;
  }

  function getActivePendingApprovals() {
    return state.pendingApprovals.filter((item) => item.status === 'pending');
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
      pendingApprovals: getActivePendingApprovals().length,
    };
  }

  function getPublicState() {
    return {
      businessName: config.businessName,
      locationId: config.locationId,
      directReviewUrl: config.directReviewUrl,
      geminiModel: config.geminiModel,
      cronSchedule: config.cronSchedule,
      healthCronSchedule: config.healthCronSchedule,
      port: config.port,
      isWatching: state.isWatching,
      isJobRunning: state.isJobRunning,
      isRefreshing: state.isRefreshing,
      lastRunAt: state.lastRunAt,
      lastFetchedAt: state.lastFetchedAt,
      lastError: state.lastError,
      lastStats: state.lastStats,
      settings: state.settings,
      pendingApprovals: getActivePendingApprovals(),
      recentRepliesCount: state.recentRepliesCount,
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
    initPersistence,
    log,
    logError,
    refreshAccessToken,
    attachScheduler,
    startWatching,
    stopWatching,
    refreshReviewsOnly,
    processReviews,
    generateReplyDraft,
    publishManualReply,
    approvePendingReply,
    dismissPendingApproval,
    updateSettings,
    findReviewByName,
    getPublicState,
    detectFourStarComplaint,
  };
}
