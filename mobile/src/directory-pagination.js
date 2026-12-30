// Pure helpers for the Mobile directory pagination. Kept free of React and
// React Native imports so Node tests can run the logic directly.

export const DIRECTORY_PAGE_SIZE = 60;

export function buildDirectoryQuery(filters, search, offset) {
  const params = new URLSearchParams();
  Object.entries(filters || {}).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const text = String(search || '').trim();
  if (text) params.set('q', text);
  params.set('limit', String(DIRECTORY_PAGE_SIZE));
  params.set('offset', String(offset));
  return params.toString();
}

export function appendUniqueResults(existing, page) {
  const seen = new Set((existing || []).map((item) => item.id));
  return [...(existing || []), ...(page || []).filter((item) => !seen.has(item.id))];
}

export function nextPageState(offset, pageLength, total) {
  const nextOffset = offset + pageLength;
  const nextTotal = Number(total || 0);
  return { offset: nextOffset, total: nextTotal, hasMore: nextOffset < nextTotal };
}

// Request gate for stale-response protection and the debounce guard.
export function createDirectoryGate() {
  let requestId = 0;
  let reloadPending = false;
  return {
    beginRequest() {
      requestId += 1;
      return requestId;
    },
    isCurrent(id) {
      return id === requestId;
    },
    currentRequest() {
      return requestId;
    },
    setReloadPending(value) {
      reloadPending = Boolean(value);
    },
    isReloadPending() {
      return reloadPending;
    }
  };
}

export function shouldLoadMore({ loadingMore, hasMore, refreshing, loading, reloadPending } = {}) {
  return !(loadingMore || !hasMore || refreshing || loading || reloadPending);
}
