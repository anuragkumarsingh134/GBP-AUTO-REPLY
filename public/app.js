const STAR_VALUES = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
};

const SVG_NS = 'http://www.w3.org/2000/svg';

const appState = {
  section: 'reviews',
  server: null,
  filter: 'all',
  search: '',
  sort: 'newest',
  drafts: new Map(),
  approvalDrafts: new Map(),
  openComposers: new Set(),
  busyDrafts: new Set(),
  busyReplies: new Set(),
  busyApprovals: new Set(),
  analyticsDays: 30,
  analyticsMetrics: null,
  analyticsKeywords: null,
  analyticsLoading: false,
  profileOverview: null,
  specialHoursDraft: [],
  profileLoaded: false,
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
  navApprovalBadge: document.getElementById('navApprovalBadge'),
  sectionReviews: document.getElementById('sectionReviews'),
  sectionAnalytics: document.getElementById('sectionAnalytics'),
  sectionSettings: document.getElementById('sectionSettings'),
  statTotal: document.getElementById('statTotal'),
  statPendingApproval: document.getElementById('statPendingApproval'),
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
  analyticsMeta: document.getElementById('analyticsMeta'),
  refreshAnalyticsBtn: document.getElementById('refreshAnalyticsBtn'),
  analyticsApiNotice: document.getElementById('analyticsApiNotice'),
  kpiImpressions: document.getElementById('kpiImpressions'),
  kpiImpressionsDelta: document.getElementById('kpiImpressionsDelta'),
  kpiCalls: document.getElementById('kpiCalls'),
  kpiCallsDelta: document.getElementById('kpiCallsDelta'),
  kpiWebsite: document.getElementById('kpiWebsite'),
  kpiWebsiteDelta: document.getElementById('kpiWebsiteDelta'),
  kpiDirections: document.getElementById('kpiDirections'),
  kpiDirectionsDelta: document.getElementById('kpiDirectionsDelta'),
  trendChartContainer: document.getElementById('trendChartContainer'),
  keywordsMonthBadge: document.getElementById('keywordsMonthBadge'),
  keywordsTableBody: document.getElementById('keywordsTableBody'),
  profileApiNotice: document.getElementById('profileApiNotice'),
  holdFourStarToggle: document.getElementById('holdFourStarToggle'),
  antiRepetitionInfo: document.getElementById('antiRepetitionInfo'),
  healthStatusBadge: document.getElementById('healthStatusBadge'),
  healthMeta: document.getElementById('healthMeta'),
  baselineForm: document.getElementById('baselineForm'),
  baselineWebsite: document.getElementById('baselineWebsite'),
  baselinePhone: document.getElementById('baselinePhone'),
  baselineCategory: document.getElementById('baselineCategory'),
  saveBaselineBtn: document.getElementById('saveBaselineBtn'),
  runHealthCheckBtn: document.getElementById('runHealthCheckBtn'),
  healthDiffTableBody: document.getElementById('healthDiffTableBody'),
  refreshProfileBtn: document.getElementById('refreshProfileBtn'),
  removeExpiredHoursBtn: document.getElementById('removeExpiredHoursBtn'),
  saveSpecialHoursBtn: document.getElementById('saveSpecialHoursBtn'),
  addSpecialHourForm: document.getElementById('addSpecialHourForm'),
  shStartDate: document.getElementById('shStartDate'),
  shEndDate: document.getElementById('shEndDate'),
  shClosed: document.getElementById('shClosed'),
  shOpenTime: document.getElementById('shOpenTime'),
  shCloseTime: document.getElementById('shCloseTime'),
  specialHoursTableBody: document.getElementById('specialHoursTableBody'),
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
  if (options.href) node.href = options.href;
  if (options.target) node.target = options.target;
  if (options.rel) node.rel = options.rel;
  if (options.colSpan) node.colSpan = options.colSpan;
  if (options.onClick) node.addEventListener('click', options.onClick);
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function formatDate(iso) {
  if (!iso) return 'Unknown date';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString();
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

function createStarBadge(starRating) {
  const n = getStarNumber(starRating);
  const badge = el('span', {
    className: `star-badge ${isPositiveRating(starRating) ? 'stars-high' : 'stars-low'}`,
  });

  if (!n) {
    badge.textContent = starRating || '?';
    return badge;
  }

  badge.appendChild(el('span', { className: 'star-glyphs', text: '★'.repeat(n) }));
  badge.appendChild(el('span', { className: 'star-num', text: `${n}/5` }));
  return badge;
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

function renderApiDisabledNotice(container, info, apiTitle) {
  container.replaceChildren();
  if (!info?.apiDisabled && !info?.error) {
    container.classList.add('hidden');
    return;
  }

  container.classList.remove('hidden');
  if (info.apiDisabled) {
    container.appendChild(
      el('strong', { text: `${apiTitle} is not enabled yet in Google Cloud project ${info.projectId || '984859794381'}. ` })
    );
    container.appendChild(
      el('span', { text: `Enable ${info.service || apiTitle} in Google Cloud Console, wait 1–2 minutes, and refresh. ` })
    );
    if (info.activationUrl) {
      container.appendChild(
        el('a', {
          href: info.activationUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Open Google Cloud API Activation Page',
        })
      );
    }
  } else {
    container.textContent = info.error;
  }
}

function switchSection(section) {
  appState.section = section;
  for (const btn of document.querySelectorAll('.nav-tab')) {
    btn.classList.toggle('active', btn.dataset.section === section);
  }
  els.sectionReviews.classList.toggle('hidden', section !== 'reviews');
  els.sectionAnalytics.classList.toggle('hidden', section !== 'analytics');
  els.sectionSettings.classList.toggle('hidden', section !== 'settings');

  if (section === 'analytics' && !appState.analyticsMetrics && !appState.analyticsLoading) {
    void loadAnalytics({ refresh: false });
  }
  if (section === 'settings' && !appState.profileLoaded) {
    void loadProfileOverview({ refreshProfile: true });
  }
}

function setFilter(nextFilter) {
  appState.filter = nextFilter;
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('active', tab.dataset.filter === nextFilter);
  }
  renderReviews();
}

function getPendingApprovalMap() {
  const map = new Map();
  const list = appState.server?.pendingApprovals || [];
  for (const item of list) {
    map.set(item.reviewName, item);
  }
  return map;
}

function getFilteredReviews() {
  const reviews = appState.server?.reviews || [];
  const pendingMap = getPendingApprovalMap();
  const query = appState.search.trim().toLowerCase();

  const filtered = reviews.filter((review) => {
    const replied = hasReply(review);
    const isPending = pendingMap.has(review.name);

    if (appState.filter === 'pending-approval' && !isPending) {
      return false;
    }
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
    appState.approvalDrafts.delete(reviewName);
    showToast('Reply published to Google Business Profile.');
    await fetchState();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    appState.busyReplies.delete(reviewName);
    renderReviews();
  }
}

async function handleApprovePending(item) {
  const reviewName = item.reviewName;
  const comment = (appState.approvalDrafts.get(reviewName) ?? item.draftReply ?? '').trim();
  if (!comment) {
    showToast('Please enter a reply before approving.', true);
    return;
  }

  appState.busyApprovals.add(reviewName);
  renderReviews();

  try {
    await apiJson('/api/approvals/approve', {
      method: 'POST',
      body: JSON.stringify({ reviewName, comment }),
    });
    appState.approvalDrafts.delete(reviewName);
    showToast('Approved and published reply to Google Business Profile.');
    await fetchState();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    appState.busyApprovals.delete(reviewName);
    renderReviews();
  }
}

async function handleDismissPending(item) {
  const reviewName = item.reviewName;
  appState.busyApprovals.add(reviewName);
  renderReviews();

  try {
    await apiJson('/api/approvals/dismiss', {
      method: 'POST',
      body: JSON.stringify({ reviewName }),
    });
    appState.approvalDrafts.delete(reviewName);
    showToast('Dismissed from pending approval queue.');
    await fetchState();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    appState.busyApprovals.delete(reviewName);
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
  const pendingCount = summary.pendingApprovals ?? 0;

  els.statTotal.textContent = String(summary.total ?? 0);
  els.statPendingApproval.textContent = String(pendingCount);
  els.statLowUnreplied.textContent = String(summary.lowRatingUnreplied ?? 0);
  els.statUnreplied.textContent = String(summary.unreplied ?? 0);
  els.statPositiveUnreplied.textContent = String(summary.positiveUnreplied ?? 0);
  els.statReplied.textContent = String(summary.replied ?? 0);

  if (pendingCount > 0) {
    els.navApprovalBadge.textContent = String(pendingCount);
    els.navApprovalBadge.classList.remove('hidden');
  } else {
    els.navApprovalBadge.classList.add('hidden');
  }

  const approvalCard = els.statPendingApproval.closest('.stat-card');
  if (approvalCard) {
    approvalCard.classList.toggle('has-approvals', pendingCount > 0);
  }

  const lowStatCard = els.statLowUnreplied.closest('.stat-card');
  if (lowStatCard) {
    lowStatCard.classList.toggle('has-alerts', (summary.lowRatingUnreplied ?? 0) > 0);
  }

  if (s.lastStats) {
    els.lastStatsBadge.textContent =
      `Last run: ${s.lastStats.replied} replied, ${s.lastStats.pendingApprovals || 0} held, ${s.lastStats.lowRatingAlerts} alerts`;
  } else {
    els.lastStatsBadge.textContent = '';
  }

  if (s.settings) {
    els.holdFourStarToggle.checked = s.settings.holdFourStarComplaints !== false;
  }
  els.antiRepetitionInfo.textContent =
    `Anti-repetition memory: tracking ${s.recentRepliesCount ?? 0} recent reply example(s) in ./data/recent-replies.json across 5 rotating tone styles.`;
}

function renderReviews() {
  if (!appState.server) return;

  const pendingMap = getPendingApprovalMap();
  const filtered = getFilteredReviews();
  const total = appState.server.reviews?.length ?? 0;
  els.resultsCount.textContent = `Showing ${filtered.length} of ${total} review(s)`;

  els.reviewsList.replaceChildren();

  if (filtered.length === 0) {
    const emptyMsg = total === 0
      ? 'No reviews cached yet. Click "Refresh Reviews" or wait for the initial fetch to complete.'
      : 'No reviews match the selected filter and search.';
    els.reviewsList.appendChild(el('div', { className: 'empty-state', text: emptyMsg }));
    return;
  }

  for (const review of filtered) {
    const reviewName = review.name;
    const replied = hasReply(review);
    const pendingItem = !replied ? pendingMap.get(reviewName) : null;
    const lowAlert = isLowRating(review.starRating) && !replied;
    const isDraftBusy = appState.busyDrafts.has(reviewName);
    const isReplyBusy = appState.busyReplies.has(reviewName);
    const isApprovalBusy = appState.busyApprovals.has(reviewName);
    const composerOpen = appState.openComposers.has(reviewName) || lowAlert;

    const statusBadge = replied
      ? el('span', { className: 'status-badge status-replied', text: 'Replied' })
      : pendingItem
        ? el('span', { className: 'status-badge status-alert', text: 'Pending Approval (4★)' })
        : lowAlert
          ? el('span', { className: 'status-badge status-danger', text: 'Manual Reply Needed' })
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
        createStarBadge(review.starRating),
        statusBadge,
      ]),
    ]);

    const commentText = review.comment?.trim();
    const commentNode = el('p', {
      className: `review-comment${commentText ? '' : ' empty'}`,
      text: commentText || '(No written comment)',
    });

    const cardChildren = [header, commentNode];

    if (pendingItem) {
      cardChildren.push(
        el('div', {
          className: 'flag-reason',
          text: `Held for approval: ${pendingItem.flagReason || 'Written feedback detected'}`,
        })
      );

      const approvalTextarea = el('textarea', {
        className: 'textarea',
        placeholder: 'Edit the drafted reply before publishing...',
      });
      approvalTextarea.value = appState.approvalDrafts.get(reviewName) ?? pendingItem.draftReply ?? '';
      approvalTextarea.addEventListener('input', (e) => {
        appState.approvalDrafts.set(reviewName, e.target.value);
      });

      cardChildren.push(
        el('div', { className: 'composer' }, [
          approvalTextarea,
          el('div', { className: 'composer-actions' }, [
            el('span', { className: 'meta-text', text: 'Approve & Post to publish, or Dismiss to skip auto-reply.' }),
            el('div', { className: 'composer-buttons' }, [
              el('button', {
                className: 'btn btn-outline btn-sm',
                type: 'button',
                text: isApprovalBusy ? 'Working...' : 'Dismiss',
                disabled: isApprovalBusy,
                onClick: () => handleDismissPending(pendingItem),
              }),
              el('button', {
                className: 'btn btn-primary btn-sm',
                type: 'button',
                text: isApprovalBusy ? 'Posting...' : 'Approve & Post',
                disabled: isApprovalBusy,
                onClick: () => handleApprovePending(pendingItem),
              }),
            ]),
          ]),
        ])
      );
    } else if (replied) {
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

    if (!pendingItem && composerOpen) {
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

    const cardClass = [
      'review-card',
      lowAlert ? 'is-low-alert' : '',
      pendingItem ? 'is-pending-approval' : '',
    ].filter(Boolean).join(' ');

    els.reviewsList.appendChild(el('article', { className: cardClass }, cardChildren));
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

// --- ANALYTICS TAB ---
function renderDeltaBadge(node, kpi) {
  if (!kpi) {
    node.textContent = '-';
    node.className = 'delta-badge';
    return;
  }
  if (kpi.deltaPct === null) {
    node.textContent = kpi.current > 0 ? 'New vs 0 prev' : '0% vs prev';
    node.className = `delta-badge ${kpi.current > 0 ? 'delta-up' : ''}`;
    return;
  }
  const sign = kpi.deltaPct > 0 ? '+' : '';
  node.textContent = `${sign}${kpi.deltaPct}% vs prev ${appState.analyticsDays}d`;
  node.className = `delta-badge ${kpi.deltaPct > 0 ? 'delta-up' : kpi.deltaPct < 0 ? 'delta-down' : ''}`;
}

function renderTrendChart(series) {
  els.trendChartContainer.replaceChildren();
  if (!Array.isArray(series) || series.length === 0) {
    els.trendChartContainer.appendChild(
      el('div', { className: 'empty-state', text: 'No daily trend data available yet.' })
    );
    return;
  }

  const width = 640;
  const height = 240;
  const pad = { top: 18, right: 16, bottom: 28, left: 38 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  let maxVal = 1;
  for (const row of series) {
    maxVal = Math.max(maxVal, row.calls || 0, row.websiteClicks || 0, row.directions || 0);
  }

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'chart-svg',
    role: 'img',
    'aria-label': 'Daily calls, website clicks, and direction requests chart',
  });

  // Grid lines & Y labels
  const steps = 4;
  for (let i = 0; i <= steps; i += 1) {
    const yVal = Math.round((maxVal * (steps - i)) / steps);
    const y = pad.top + (plotH * i) / steps;
    svg.appendChild(svgEl('line', {
      x1: pad.left,
      y1: y,
      x2: width - pad.right,
      y2: y,
      stroke: 'rgba(255, 255, 255, 0.06)',
      'stroke-width': 1,
    }));
    const label = svgEl('text', {
      x: pad.left - 8,
      y: y + 4,
      'text-anchor': 'end',
      'font-size': 10,
      'font-family': 'JetBrains Mono, monospace',
      fill: '#71717A',
    });
    label.textContent = String(yVal);
    svg.appendChild(label);
  }

  const xFor = (idx) =>
    series.length === 1
      ? pad.left + plotW / 2
      : pad.left + (idx / (series.length - 1)) * plotW;
  const yFor = (val) => pad.top + plotH - (val / maxVal) * plotH;

  const linesSpec = [
    { key: 'calls', color: '#60A5FA', label: 'Calls' },
    { key: 'websiteClicks', color: '#22C55E', label: 'Website' },
    { key: 'directions', color: '#F59E0B', label: 'Directions' },
  ];

  for (const spec of linesSpec) {
    const pts = series.map((r, i) => `${xFor(i).toFixed(1)},${yFor(r[spec.key] || 0).toFixed(1)}`).join(' ');
    svg.appendChild(svgEl('polyline', {
      fill: 'none',
      stroke: spec.color,
      'stroke-width': 2,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
      points: pts,
    }));
  }

  // X-axis first, middle, last date labels
  const labelIndices = series.length <= 2
    ? series.map((_, i) => i)
    : [0, Math.floor((series.length - 1) / 2), series.length - 1];

  for (const idx of labelIndices) {
    const textNode = svgEl('text', {
      x: xFor(idx),
      y: height - 6,
      'text-anchor': idx === 0 ? 'start' : idx === series.length - 1 ? 'end' : 'middle',
      'font-size': 10,
      'font-family': 'JetBrains Mono, monospace',
      fill: '#71717A',
    });
    textNode.textContent = series[idx].date;
    svg.appendChild(textNode);
  }

  // Hover crosshair & dark tooltip
  const hoverLine = svgEl('line', {
    x1: 0,
    y1: pad.top,
    x2: 0,
    y2: pad.top + plotH,
    stroke: 'rgba(255, 255, 255, 0.2)',
    'stroke-width': 1,
    'stroke-dasharray': '3 3',
    visibility: 'hidden',
  });
  svg.appendChild(hoverLine);

  const hoverDots = linesSpec.map((spec) => {
    const dot = svgEl('circle', {
      r: 3.5,
      fill: spec.color,
      stroke: '#111113',
      'stroke-width': 1.5,
      visibility: 'hidden',
    });
    svg.appendChild(dot);
    return { ...spec, dot };
  });

  const tooltip = el('div', { className: 'chart-tooltip hidden' });
  els.trendChartContainer.appendChild(svg);
  els.trendChartContainer.appendChild(tooltip);

  const hitRect = svgEl('rect', {
    x: pad.left,
    y: pad.top,
    width: plotW,
    height: plotH,
    fill: 'transparent',
    style: 'cursor: crosshair;',
  });
  svg.appendChild(hitRect);

  hitRect.addEventListener('mousemove', (e) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * width;
    const ratio = Math.max(0, Math.min(1, (svgX - pad.left) / plotW));
    const idx = series.length === 1 ? 0 : Math.round(ratio * (series.length - 1));
    const row = series[idx];
    if (!row) return;

    const cx = xFor(idx);
    hoverLine.setAttribute('x1', cx);
    hoverLine.setAttribute('x2', cx);
    hoverLine.setAttribute('visibility', 'visible');

    for (const item of hoverDots) {
      item.dot.setAttribute('cx', cx);
      item.dot.setAttribute('cy', yFor(row[item.key] || 0));
      item.dot.setAttribute('visibility', 'visible');
    }

    tooltip.replaceChildren(
      el('div', { className: 'chart-tooltip-date', text: row.date }),
      ...linesSpec.map((spec) =>
        el('div', { className: 'chart-tooltip-row' }, [
          el('span', { text: spec.label }),
          el('strong', { text: formatNumber(row[spec.key] || 0) }),
        ])
      )
    );
    tooltip.classList.remove('hidden');

    const containerRect = els.trendChartContainer.getBoundingClientRect();
    const relX = e.clientX - containerRect.left;
    const placeLeft = relX > containerRect.width * 0.65;
    tooltip.style.left = placeLeft ? `${Math.max(8, relX - 160)}px` : `${relX + 14}px`;
    tooltip.style.top = '12px';
  });

  hitRect.addEventListener('mouseleave', () => {
    hoverLine.setAttribute('visibility', 'hidden');
    for (const item of hoverDots) {
      item.dot.setAttribute('visibility', 'hidden');
    }
    tooltip.classList.add('hidden');
  });
}

function renderAnalytics() {
  const m = appState.analyticsMetrics;
  const k = appState.analyticsKeywords;

  const noticeInfo = m?.apiDisabled
    ? m
    : k?.apiDisabled
      ? k
      : (m?.error || k?.error)
        ? { error: m?.error || k?.error }
        : null;
  renderApiDisabledNotice(
    els.analyticsApiNotice,
    noticeInfo,
    'Business Profile Performance API'
  );

  if (m?.fetchedAt) {
    els.analyticsMeta.textContent = `Updated ${formatDate(m.fetchedAt)} (${m.rangeStart || ''} to ${m.rangeEnd || ''})`;
  }

  const kpis = m?.kpis;
  els.kpiImpressions.textContent = kpis ? formatNumber(kpis.totalImpressions.current) : '-';
  renderDeltaBadge(els.kpiImpressionsDelta, kpis?.totalImpressions);

  els.kpiCalls.textContent = kpis ? formatNumber(kpis.calls.current) : '-';
  renderDeltaBadge(els.kpiCallsDelta, kpis?.calls);

  els.kpiWebsite.textContent = kpis ? formatNumber(kpis.websiteClicks.current) : '-';
  renderDeltaBadge(els.kpiWebsiteDelta, kpis?.websiteClicks);

  els.kpiDirections.textContent = kpis ? formatNumber(kpis.directions.current) : '-';
  renderDeltaBadge(els.kpiDirectionsDelta, kpis?.directions);

  renderTrendChart(m?.series || []);

  els.keywordsTableBody.replaceChildren();
  els.keywordsMonthBadge.textContent = k?.month ? `Month: ${k.month}` : '-';

  const rows = k?.keywords || [];
  if (rows.length === 0) {
    els.keywordsTableBody.appendChild(
      el('tr', {}, [el('td', { colSpan: 4, className: 'empty-cell', text: 'No search keyword data available.' })])
    );
    return;
  }

  rows.forEach((row, idx) => {
    const impressionLabel = row.isThreshold
      ? `< ${formatNumber(row.impressions)}`
      : formatNumber(row.impressions);
    const noteCell = row.isThreshold
      ? el('td', {}, [el('span', { className: 'badge-threshold', text: 'Threshold reported' })])
      : el('td', { className: 'meta-text', text: 'Exact' });

    els.keywordsTableBody.appendChild(
      el('tr', {}, [
        el('td', { text: String(idx + 1) }),
        el('td', { text: row.keyword }),
        el('td', { className: 'num', text: impressionLabel }),
        noteCell,
      ])
    );
  });
}

async function loadAnalytics({ refresh = false } = {}) {
  appState.analyticsLoading = true;
  els.refreshAnalyticsBtn.disabled = true;
  try {
    if (refresh) {
      const res = await apiJson('/api/analytics/refresh', { method: 'POST' });
      appState.analyticsMetrics = appState.analyticsDays === 90 ? res.metrics90 : res.metrics30;
      appState.analyticsKeywords = res.keywords;
      showToast('Analytics refreshed from Google Business Profile.');
    } else {
      const [metrics, keywords] = await Promise.all([
        apiJson(`/api/analytics/metrics?days=${appState.analyticsDays}`),
        apiJson('/api/analytics/keywords'),
      ]);
      appState.analyticsMetrics = metrics;
      appState.analyticsKeywords = keywords;
    }
    renderAnalytics();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    appState.analyticsLoading = false;
    els.refreshAnalyticsBtn.disabled = false;
  }
}

// --- SETTINGS & PROFILE TAB ---
function renderProfileOverview() {
  const overview = appState.profileOverview;
  if (!overview) return;

  renderApiDisabledNotice(
    els.profileApiNotice,
    overview.apiDisabled ? overview : overview.error ? { error: overview.error } : null,
    'My Business Business Information API'
  );

  const baseline = overview.baseline || {};
  els.baselineWebsite.value = baseline.websiteUri || '';
  els.baselinePhone.value = baseline.primaryPhone || '';
  els.baselineCategory.value = baseline.primaryCategory || '';

  const health = overview.health || {};
  if (health.status === 'match') {
    els.healthStatusBadge.textContent = 'Matches Baseline';
    els.healthStatusBadge.className = 'pill pill-watching';
  } else if (health.status === 'mismatch') {
    els.healthStatusBadge.textContent = `Change Detected (${health.diffs?.length || 0})`;
    els.healthStatusBadge.className = 'pill pill-running';
  } else if (health.status === 'error') {
    els.healthStatusBadge.textContent = 'Check Error';
    els.healthStatusBadge.className = 'pill pill-running';
  } else {
    els.healthStatusBadge.textContent = 'Baseline Unconfigured';
    els.healthStatusBadge.className = 'pill pill-stopped';
  }

  els.healthMeta.textContent = health.checkedAt
    ? `Last checked: ${formatDate(health.checkedAt)}`
    : 'Not checked yet. Save your baseline and click Run Health Check.';

  const live = overview.profile || health.liveProfile;
  const diffMap = new Map((health.diffs || []).map((d) => [d.field, d]));
  const rows = [
    { field: 'websiteUri', label: 'Website URL', expected: baseline.websiteUri, live: live?.websiteUri },
    { field: 'primaryPhone', label: 'Primary Phone', expected: baseline.primaryPhone, live: live?.primaryPhone },
    { field: 'primaryCategory', label: 'Primary Category', expected: baseline.primaryCategory, live: live?.primaryCategory },
  ];

  els.healthDiffTableBody.replaceChildren();
  for (const r of rows) {
    const mismatch = diffMap.get(r.field);
    const statusCell = !r.expected
      ? el('span', { className: 'meta-text', text: 'Not baselined' })
      : !live
        ? el('span', { className: 'meta-text', text: 'Unavailable' })
        : mismatch
          ? el('span', { className: 'badge-mismatch', text: 'Changed' })
          : el('span', { className: 'badge-match', text: 'Match' });

    els.healthDiffTableBody.appendChild(
      el('tr', {}, [
        el('td', { text: r.label }),
        el('td', { text: r.expected || '(Not set)' }),
        el('td', { text: r.live ?? '(Not fetched)' }),
        el('td', {}, [statusCell]),
      ])
    );
  }

  renderSpecialHoursTable();
}

function renderSpecialHoursTable() {
  els.specialHoursTableBody.replaceChildren();
  const list = appState.specialHoursDraft;

  if (!Array.isArray(list) || list.length === 0) {
    els.specialHoursTableBody.appendChild(
      el('tr', {}, [el('td', { colSpan: 5, className: 'empty-cell', text: 'No special hours configured.' })])
    );
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  list.forEach((item, idx) => {
    const startStr = item.startDateStr || '';
    const endStr = item.endDateStr || startStr;
    const isExpired = Boolean(endStr && endStr < today);
    const hoursLabel = item.closed
      ? 'Closed all day'
      : `${item.openTimeStr || '--:--'} – ${item.closeTimeStr || '--:--'}`;

    const stateNode = isExpired
      ? el('span', { className: 'badge-mismatch', text: 'Expired' })
      : el('span', { className: 'badge-match', text: 'Upcoming / Active' });

    els.specialHoursTableBody.appendChild(
      el('tr', { className: isExpired ? 'row-expired' : '' }, [
        el('td', { text: startStr }),
        el('td', { text: endStr }),
        el('td', { text: hoursLabel }),
        el('td', {}, [stateNode]),
        el('td', {}, [
          el('button', {
            className: 'btn btn-outline btn-sm',
            type: 'button',
            text: 'Remove',
            onClick: () => {
              appState.specialHoursDraft.splice(idx, 1);
              renderSpecialHoursTable();
            },
          }),
        ]),
      ])
    );
  });
}

async function loadProfileOverview({ refreshProfile = false } = {}) {
  try {
    const overview = await apiJson(`/api/profile${refreshProfile ? '?refresh=1' : ''}`);
    appState.profileOverview = overview;
    appState.specialHoursDraft = Array.isArray(overview.profile?.specialHours)
      ? structuredClone(overview.profile.specialHours)
      : [];
    appState.profileLoaded = true;
    renderProfileOverview();
  } catch (err) {
    showToast(err.message, true);
  }
}

// --- POLLING & INITIAL LOAD ---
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

// --- EVENT LISTENERS ---
for (const btn of document.querySelectorAll('.nav-tab')) {
  btn.addEventListener('click', () => switchSection(btn.dataset.section));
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

for (const seg of document.querySelectorAll('.seg-btn')) {
  seg.addEventListener('click', () => {
    const nextDays = Number(seg.dataset.days) === 90 ? 90 : 30;
    appState.analyticsDays = nextDays;
    for (const b of document.querySelectorAll('.seg-btn')) {
      b.classList.toggle('active', Number(b.dataset.days) === nextDays);
    }
    void loadAnalytics({ refresh: false });
  });
}

els.refreshAnalyticsBtn.addEventListener('click', () => {
  void loadAnalytics({ refresh: true });
});

els.holdFourStarToggle.addEventListener('change', async (e) => {
  const holdFourStarComplaints = Boolean(e.target.checked);
  try {
    const res = await apiJson('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ holdFourStarComplaints }),
    });
    if (appState.server) {
      appState.server.settings = res.settings;
    }
    showToast(`4★ complaint approval hold ${holdFourStarComplaints ? 'enabled' : 'disabled'}.`);
  } catch (err) {
    showToast(err.message, true);
  }
});

els.baselineForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.saveBaselineBtn.disabled = true;
  try {
    const res = await apiJson('/api/profile/baseline', {
      method: 'PUT',
      body: JSON.stringify({
        websiteUri: els.baselineWebsite.value,
        primaryPhone: els.baselinePhone.value,
        primaryCategory: els.baselineCategory.value,
      }),
    });
    appState.profileOverview = {
      ...appState.profileOverview,
      baseline: res.baseline,
      health: res.health,
      profile: res.profile || appState.profileOverview?.profile,
      apiDisabled: Boolean(res.health?.apiDisabled),
      service: res.health?.service,
      projectId: res.health?.projectId,
      activationUrl: res.health?.activationUrl,
      error: res.health?.error || null,
    };
    renderProfileOverview();
    showToast('Baseline saved and profile health checked.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    els.saveBaselineBtn.disabled = false;
  }
});

els.runHealthCheckBtn.addEventListener('click', async () => {
  els.runHealthCheckBtn.disabled = true;
  try {
    const res = await apiJson('/api/profile/health-check', { method: 'POST' });
    appState.profileOverview = {
      ...appState.profileOverview,
      baseline: res.baseline,
      health: res.health,
      profile: res.profile || appState.profileOverview?.profile,
      apiDisabled: Boolean(res.health?.apiDisabled),
      service: res.health?.service,
      projectId: res.health?.projectId,
      activationUrl: res.health?.activationUrl,
      error: res.health?.error || null,
    };
    if (res.profile?.specialHours) {
      appState.specialHoursDraft = structuredClone(res.profile.specialHours);
    }
    renderProfileOverview();
    showToast('Profile health check completed.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    els.runHealthCheckBtn.disabled = false;
  }
});

els.refreshProfileBtn.addEventListener('click', () => {
  void loadProfileOverview({ refreshProfile: true });
});

els.shClosed.addEventListener('change', (e) => {
  const closed = Boolean(e.target.checked);
  els.shOpenTime.disabled = closed;
  els.shCloseTime.disabled = closed;
});

els.addSpecialHourForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const startDateStr = els.shStartDate.value;
  const endDateStr = els.shEndDate.value || startDateStr;
  const closed = Boolean(els.shClosed.checked);
  const openTimeStr = els.shOpenTime.value;
  const closeTimeStr = els.shCloseTime.value;

  if (!startDateStr) {
    showToast('Please select a start date.', true);
    return;
  }
  if (!closed && (!openTimeStr || !closeTimeStr)) {
    showToast('Please enter open and close times (or mark Closed all day).', true);
    return;
  }

  appState.specialHoursDraft.push({
    startDateStr,
    endDateStr,
    closed,
    openTimeStr: closed ? '' : openTimeStr,
    closeTimeStr: closed ? '' : closeTimeStr,
  });
  appState.specialHoursDraft.sort((a, b) => a.startDateStr.localeCompare(b.startDateStr));
  els.addSpecialHourForm.reset();
  els.shOpenTime.value = '10:00';
  els.shCloseTime.value = '21:30';
  els.shOpenTime.disabled = false;
  els.shCloseTime.disabled = false;
  renderSpecialHoursTable();
  showToast('Added date locally. Click "Save Special Hours to Google" to publish.');
});

els.removeExpiredHoursBtn.addEventListener('click', () => {
  const today = new Date().toISOString().slice(0, 10);
  const before = appState.specialHoursDraft.length;
  appState.specialHoursDraft = appState.specialHoursDraft.filter((item) => {
    const endStr = item.endDateStr || item.startDateStr || '';
    return !endStr || endStr >= today;
  });
  const removed = before - appState.specialHoursDraft.length;
  renderSpecialHoursTable();
  showToast(
    removed > 0
      ? `Removed ${removed} expired date(s) locally. Click "Save Special Hours to Google" to publish.`
      : 'No expired dates found.'
  );
});

els.saveSpecialHoursBtn.addEventListener('click', async () => {
  els.saveSpecialHoursBtn.disabled = true;
  try {
    const payload = appState.specialHoursDraft.map((item) => ({
      startDate: item.startDateStr,
      endDate: item.endDateStr || item.startDateStr,
      closed: Boolean(item.closed),
      openTime: item.closed ? undefined : item.openTimeStr,
      closeTime: item.closed ? undefined : item.closeTimeStr,
    }));

    const res = await apiJson('/api/profile/special-hours', {
      method: 'PUT',
      body: JSON.stringify({ specialHourPeriods: payload }),
    });

    if (res.specialHours) {
      appState.specialHoursDraft = res.specialHours;
      renderSpecialHoursTable();
    }
    showToast('Special hours saved to Google Business Profile.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    els.saveSpecialHoursBtn.disabled = false;
  }
});

void fetchState();
