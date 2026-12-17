const STAR_VALUES = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
};

const appState = {
  server: null,
  filter: 'all',
  search: '',
  sort: 'newest',
  drafts: new Map(),
  openComposers: new Set(),
  busyDrafts: new Set(),
  busyReplies: new Set(),
};

const els = {
  businessName: document.getElementById('businessName'),
  statusPill: document.getElementById('statusPill'),
  modelBadge: document.getElementById('modelBadge'),
  lastRunAt: document.getElementById('lastRunAt'),
  googleReviewsLink: document.getElementById('googleReviewsLink'),
  refreshBtn: document.getElementById('refreshBtn'),
  watchToggleBtn: document.getElementById('watchToggleBtn'),
  errorBanner: document.getElementById('errorBanner'),
  statTotal: document.getElementById('statTotal'),
  statLowUnreplied: document.getElementById('statLowUnreplied'),
  statUnreplied: document.getElementById('statUnreplied'),
  statPositiveUnreplied: document.getElementById('statPositiveUnreplied'),
  statReplied: document.getElementById('statReplied'),
  searchInput: document.getElementById('searchInput'),
  sortSelect: document.getElementById('sortSelect'),
  resultsCount: document.getElementById('resultsCount'),
  reviewsList: document.getElementById('reviewsList'),
  logsList: document.getElementById('logsList'),
  lastStatsBadge: document.getElementById('lastStatsBadge'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;
let pollTimer = null;

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('toast-error', isError);
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 3500);
}

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.type) node.type = options.type;
  if (options.placeholder) node.placeholder = options.placeholder;
  if (options.disabled !== undefined) node.disabled = options.disabled;
  if (options.onClick) node.addEventListener('click', options.onClick);
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

function formatDate(iso) {
  if (!iso) return 'Unknown date';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function getStarNumber(starRating) {
  return STAR_VALUES[starRating] ?? 0;
}

function isLowRating(starRating) {
  const n = getStarNumber(starRating);
  return n >= 1 && n <= 3;
}

function isPositiveRating(starRating) {
  const n = getStarNumber(starRating);
  return n >= 4 && n <= 5;
}

function hasReply(review) {
  return Boolean(review.reviewReply && review.reviewReply.comment);
}

function formatStars(starRating) {
  const n = getStarNumber(starRating);
  if (!n) return starRating || '?';
  return `${'★'.repeat(n)}${'☆'.repeat(5 - n)} (${n}/5)`;
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function setFilter(nextFilter) {
  appState.filter = nextFilter;
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('active', tab.dataset.filter === nextFilter);
  }
  renderReviews();
}

function getFilteredReviews() {
  const reviews = appState.server?.reviews || [];
  const query = appState.search.trim().toLowerCase();

  const filtered = reviews.filter((review) => {
    const replied = hasReply(review);
    if (appState.filter === 'low-unreplied' && (!isLowRating(review.starRating) || replied)) {
      return false;
    }
    if (appState.filter === 'unreplied' && replied) {
      return false;
    }
    if (appState.filter === 'positive-unreplied' && (!isPositiveRating(review.starRating) || replied)) {
      return false;
    }
    if (appState.filter === 'replied' && !replied) {
      return false;
    }

    if (query) {
      const reviewer = (review.reviewer?.displayName || '').toLowerCase();
      const comment = (review.comment || '').toLowerCase();
      const reply = (review.reviewReply?.comment || '').toLowerCase();
      if (!reviewer.includes(query) && !comment.includes(query) && !reply.includes(query)) {
        return false;
      }
    }

    return true;
  });

  filtered.sort((a, b) => {
    if (appState.sort === 'oldest') {
      return new Date(a.createTime || 0) - new Date(b.createTime || 0);
    }
    if (appState.sort === 'lowest') {
      return getStarNumber(a.starRating) - getStarNumber(b.starRating)
        || new Date(b.createTime || 0) - new Date(a.createTime || 0);
    }
    if (appState.sort === 'highest') {
      return getStarNumber(b.starRating) - getStarNumber(a.starRating)
        || new Date(b.createTime || 0) - new Date(a.createTime || 0);
    }
    return new Date(b.createTime || 0) - new Date(a.createTime || 0);
  });

  return filtered;
}

async function handleGenerateDraft(review) {
  const reviewName = review.name;
  appState.busyDrafts.add(reviewName);
  appState.openComposers.add(reviewName);
  renderReviews();

  try {
    const data = await apiJson('/api/reviews/draft', {
      method: 'POST',
      body: JSON.stringify({ reviewName }),
    });
    appState.drafts.set(reviewName, data.draft);
    showToast('AI draft generated. Review and click Publish Reply when ready.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    appState.busyDrafts.delete(reviewName);
    renderReviews();
  }
}

async function handlePublishReply(review) {
  const reviewName = review.name;
  const comment = (appState.drafts.get(reviewName) || '').trim();
  if (!comment) {
    showToast('Please enter a reply before publishing.', true);
    return;
  }

  appState.busyReplies.add(reviewName);
  renderReviews();

  try {
    await apiJson('/api/reviews/reply', {
      method: 'PUT',
      body: JSON.stringify({ reviewName, comment }),
    });
    appState.openComposers.delete(reviewName);
    appState.drafts.delete(reviewName);
    showToast('Reply published to Google Business Profile.');
    await fetchState();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    appState.busyReplies.delete(reviewName);
    renderReviews();
  }
}

function renderHeaderAndStats() {
  const s = appState.server;
  if (!s) return;

  els.businessName.textContent = s.businessName || 'GBP Review Dashboard';
  els.modelBadge.textContent = s.geminiModel || '-';
  els.lastRunAt.textContent = s.lastRunAt ? formatDate(s.lastRunAt) : 'Not run yet';
  if (s.directReviewUrl) {
    els.googleReviewsLink.href = s.directReviewUrl;
  }

  if (s.isWatching && s.isJobRunning) {
    els.statusPill.textContent = 'Auto-Watching (Checking & Replying...)';
    els.statusPill.className = 'pill pill-running';
  } else if (s.isWatching) {
    els.statusPill.textContent = 'Auto-Watching Active';
    els.statusPill.className = 'pill pill-watching';
  } else if (s.isRefreshing) {
    els.statusPill.textContent = 'Refreshing Reviews...';
    els.statusPill.className = 'pill pill-running';
  } else {
    els.statusPill.textContent = 'Auto-Watch Stopped';
    els.statusPill.className = 'pill pill-stopped';
  }

  els.refreshBtn.disabled = s.isRefreshing || s.isJobRunning;
  if (s.isWatching) {
    els.watchToggleBtn.textContent = 'Stop Watching';
    els.watchToggleBtn.className = 'btn btn-danger';
  } else {
    els.watchToggleBtn.textContent = 'Start Watching';
    els.watchToggleBtn.className = 'btn btn-success';
  }
  els.watchToggleBtn.disabled = false;

  if (s.lastError) {
    els.errorBanner.textContent = `Last error: ${s.lastError}`;
    els.errorBanner.classList.remove('hidden');
  } else {
    els.errorBanner.classList.add('hidden');
  }

  const summary = s.summary || {};
  els.statTotal.textContent = String(summary.total ?? 0);
  els.statLowUnreplied.textContent = String(summary.lowRatingUnreplied ?? 0);
  els.statUnreplied.textContent = String(summary.unreplied ?? 0);
  els.statPositiveUnreplied.textContent = String(summary.positiveUnreplied ?? 0);
  els.statReplied.textContent = String(summary.replied ?? 0);

  const lowStatCard = els.statLowUnreplied.closest('.stat-card');
  if (lowStatCard) {
    lowStatCard.classList.toggle('has-alerts', (summary.lowRatingUnreplied ?? 0) > 0);
  }

  if (s.lastStats) {
    els.lastStatsBadge.textContent =
      `Last run: ${s.lastStats.replied} replied, ${s.lastStats.lowRatingAlerts} alerts, ${s.lastStats.errors} errors`;
  } else {
    els.lastStatsBadge.textContent = '';
  }
}

function renderReviews() {
  if (!appState.server) return;

  const filtered = getFilteredReviews();
  const total = appState.server.reviews?.length ?? 0;
  els.resultsCount.textContent = `Showing ${filtered.length} of ${total} review(s)`;

  els.reviewsList.replaceChildren();

  if (filtered.length === 0) {
    const emptyMsg = total === 0
      ? 'No reviews cached yet. Click "Refresh Reviews" or wait for the initial check to complete.'
      : 'No reviews match the selected filter and search.';
    els.reviewsList.appendChild(el('div', { className: 'empty-state', text: emptyMsg }));
    return;
  }

  for (const review of filtered) {
    const reviewName = review.name;
    const replied = hasReply(review);
    const lowAlert = isLowRating(review.starRating) && !replied;
    const isDraftBusy = appState.busyDrafts.has(reviewName);
    const isReplyBusy = appState.busyReplies.has(reviewName);
    const composerOpen = appState.openComposers.has(reviewName) || lowAlert;

    const statusBadge = replied
      ? el('span', { className: 'status-badge status-replied', text: 'Replied' })
      : lowAlert
        ? el('span', { className: 'status-badge status-alert', text: 'Manual Reply Needed' })
        : el('span', { className: 'status-badge status-pending', text: 'Unreplied' });

    const header = el('div', { className: 'review-header' }, [
      el('div', { className: 'reviewer-info' }, [
        el('span', {
          className: 'reviewer-name',
          text: review.reviewer?.displayName?.trim() || 'Anonymous',
        }),
        el('span', {
          className: 'review-date',
          text: formatDate(review.createTime || review.updateTime),
        }),
      ]),
      el('div', { className: 'badges-row' }, [
        el('span', {
          className: `star-badge ${isPositiveRating(review.starRating) ? 'stars-high' : 'stars-low'}`,
          text: formatStars(review.starRating),
        }),
        statusBadge,
      ]),
    ]);

    const commentText = review.comment?.trim();
    const commentNode = el('p', {
      className: `review-comment${commentText ? '' : ' empty'}`,
      text: commentText || '(No written comment)',
    });

    const cardChildren = [header, commentNode];

    if (replied) {
      const editBtn = el('button', {
        className: 'btn btn-outline btn-sm',
        type: 'button',
        text: composerOpen ? 'Cancel Edit' : 'Edit Reply',
        onClick: () => {
          if (appState.openComposers.has(reviewName)) {
            appState.openComposers.delete(reviewName);
          } else {
            appState.openComposers.add(reviewName);
            if (!appState.drafts.has(reviewName)) {
              appState.drafts.set(reviewName, review.reviewReply.comment || '');
            }
          }
          renderReviews();
        },
      });

      cardChildren.push(
        el('div', { className: 'existing-reply' }, [
          el('div', { className: 'existing-reply-head' }, [
            el('span', {
              text: `Owner reply • ${formatDate(review.reviewReply.updateTime)}`,
            }),
            editBtn,
          ]),
          el('div', {
            className: 'existing-reply-text',
            text: review.reviewReply.comment,
          }),
        ])
      );
    } else if (!composerOpen) {
      cardChildren.push(
        el('div', { className: 'composer-buttons' }, [
          el('button', {
            className: 'btn btn-secondary btn-sm',
            type: 'button',
            text: 'Reply Manually',
            onClick: () => {
              appState.openComposers.add(reviewName);
              renderReviews();
            },
          }),
          el('button', {
            className: 'btn btn-outline btn-sm',
            type: 'button',
            text: isDraftBusy ? 'Drafting...' : 'Generate AI Draft',
            disabled: isDraftBusy,
            onClick: () => handleGenerateDraft(review),
          }),
        ])
      );
    }

    if (composerOpen) {
      const textarea = el('textarea', {
        className: 'textarea',
        placeholder: lowAlert
          ? 'Write an empathetic manual reply or click "Generate AI Draft"...'
          : 'Write a reply or click "Generate AI Draft"...',
      });
      textarea.value = appState.drafts.get(reviewName) ?? '';
      textarea.addEventListener('input', (e) => {
        appState.drafts.set(reviewName, e.target.value);
      });

      const buttons = [
        el('button', {
          className: 'btn btn-secondary btn-sm',
          type: 'button',
          text: isDraftBusy ? 'Drafting...' : 'Generate AI Draft',
          disabled: isDraftBusy || isReplyBusy,
          onClick: () => handleGenerateDraft(review),
        }),
        el('button', {
          className: 'btn btn-primary btn-sm',
          type: 'button',
          text: isReplyBusy ? 'Publishing...' : replied ? 'Update Reply' : 'Publish Reply',
          disabled: isReplyBusy || isDraftBusy,
          onClick: () => handlePublishReply(review),
        }),
      ];

      if (!lowAlert) {
        buttons.unshift(
          el('button', {
            className: 'btn btn-outline btn-sm',
            type: 'button',
            text: 'Close',
            onClick: () => {
              appState.openComposers.delete(reviewName);
              renderReviews();
            },
          })
        );
      }

      cardChildren.push(
        el('div', { className: 'composer' }, [
          textarea,
          el('div', { className: 'composer-actions' }, [
            el('span', {
              className: 'meta-text',
              text: lowAlert ? '1–3★ reviews are never auto-replied.' : '',
            }),
            el('div', { className: 'composer-buttons' }, buttons),
          ]),
        ])
      );
    }

    els.reviewsList.appendChild(
      el('article', { className: `review-card${lowAlert ? ' is-low-alert' : ''}` }, cardChildren)
    );
  }
}

function renderLogs() {
  const logs = appState.server?.logs || [];
  els.logsList.replaceChildren();

  if (logs.length === 0) {
    els.logsList.appendChild(el('div', { className: 'empty-state', text: 'No logs recorded yet.' }));
    return;
  }

  for (const entry of logs) {
    const children = [
      el('div', { className: 'log-meta' }, [
        el('span', { className: 'log-level', text: entry.level }),
        el('span', { text: formatDate(entry.timestamp) }),
      ]),
      el('div', { className: 'log-msg', text: entry.message }),
    ];

    if (entry.details) {
      const detailText = typeof entry.details === 'string'
        ? entry.details
        : JSON.stringify(entry.details, null, 2);
      children.push(el('pre', { className: 'log-details', text: detailText }));
    }

    els.logsList.appendChild(
      el('div', { className: `log-item log-${entry.level}` }, children)
    );
  }
}

function schedulePollingIfNeeded() {
  clearTimeout(pollTimer);
  const s = appState.server;
  if (!s) return;

  if (s.isJobRunning || s.isRefreshing) {
    pollTimer = setTimeout(() => {
      void fetchState();
    }, 2000);
  } else if (s.isWatching) {
    pollTimer = setTimeout(() => {
      void fetchState();
    }, 15000);
  }
}

async function fetchState() {
  try {
    appState.server = await apiJson('/api/state');
    renderHeaderAndStats();
    renderReviews();
    renderLogs();
    schedulePollingIfNeeded();
  } catch (err) {
    els.errorBanner.textContent = `Unable to reach local server: ${err.message}`;
    els.errorBanner.classList.remove('hidden');
  }
}

els.refreshBtn.addEventListener('click', async () => {
  els.refreshBtn.disabled = true;
  try {
    appState.server = await apiJson('/api/reviews/refresh', { method: 'POST' });
    renderHeaderAndStats();
    renderReviews();
    renderLogs();
    showToast('Reviews refreshed from Google Business Profile.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    renderHeaderAndStats();
  }
});

els.watchToggleBtn.addEventListener('click', async () => {
  const currentlyWatching = Boolean(appState.server?.isWatching);
  els.watchToggleBtn.disabled = true;

  try {
    const endpoint = currentlyWatching ? '/api/watching/stop' : '/api/watching/start';
    const res = await apiJson(endpoint, { method: 'POST' });
    appState.server = res.state;
    renderHeaderAndStats();
    renderLogs();
    schedulePollingIfNeeded();
    showToast(
      currentlyWatching
        ? 'Auto-watching stopped.'
        : 'Auto-watching started! Checking new reviews and staying in auto mode until stopped.'
    );
  } catch (err) {
    showToast(err.message, true);
    renderHeaderAndStats();
  }
});

for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => setFilter(tab.dataset.filter));
}

for (const card of document.querySelectorAll('.stat-card')) {
  card.addEventListener('click', () => setFilter(card.dataset.filter));
}

els.searchInput.addEventListener('input', (e) => {
  appState.search = e.target.value;
  renderReviews();
});

els.sortSelect.addEventListener('change', (e) => {
  appState.sort = e.target.value;
  renderReviews();
});

void fetchState();
