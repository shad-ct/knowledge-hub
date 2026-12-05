import axios, { type AxiosAdapter, type AxiosResponse } from 'axios';
import type { Article } from '../types';

const DB_NAME = 'knowledge-hub-offline';
const DB_VERSION = 1;
const RESPONSE_STORE = 'responses';
const DATA_STORE = 'data';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(RESPONSE_STORE);
      request.result.createObjectStore(DATA_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function read<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(store, 'readonly').objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error);
  });
}

async function write(store: string, key: IDBValidKey, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function remove(store: string, key: IDBValidKey): Promise<void> {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
}

export const offlineStore = {
  read: <T>(key: string) => read<T>(DATA_STORE, key),
  write: (key: string, value: unknown) => write(DATA_STORE, key, value),
  remove: (key: string) => remove(DATA_STORE, key),
};

async function makeOfflineResponse(url: string, params: Record<string, unknown> = {}) {
  const snapshot = await offlineSnapshot();
  if (!snapshot) return undefined;
  const path = url.replace(/^\//, '').split('?')[0];
  const query = { ...Object.fromEntries(new URLSearchParams(url.split('?')[1] || '')), ...params };
  const data = snapshot.articles as Array<Article & { bookmarkedAt?: string }>;
  const articleMatch = path.match(/^articles\/([^/]+)$/);
  if (articleMatch && !['home', 'stats', 'trash'].includes(articleMatch[1])) {
    const article = data.find((item) => item._id === articleMatch[1] || item.slug === articleMatch[1]);
    return article ? { success: true, data: article } : undefined;
  }
  if (path === 'categories' || path === 'topics' || path === 'tags') {
    return { success: true, data: snapshot[path] };
  }
  if (path === 'articles/home') {
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const yesterdayStart = start - 86400000;
    const published = data.filter((item) => item.status === 'published');
    return { success: true, data: {
      today: published.filter((item) => new Date(item.publishedAt || item.createdAt).getTime() >= start),
      yesterdayUnread: published.filter((item) => !item.isRead && new Date(item.publishedAt || item.createdAt).getTime() >= yesterdayStart && new Date(item.publishedAt || item.createdAt).getTime() < start),
      olderUnreadCount: published.filter((item) => !item.isRead && new Date(item.publishedAt || item.createdAt).getTime() < yesterdayStart).length,
    } };
  }
  if (path === 'articles' || path === 'library' || path === 'articles/trash') {
    let rows = data.filter((item) => path === 'articles/trash' ? Boolean(item.deletedAt) : !item.deletedAt);
    if (path === 'library') rows = rows.filter((item) => item.status === 'published' && item.bookmarkedAt);
    if (query.status) rows = rows.filter((item) => item.status === query.status);
    if (query.contentType) rows = rows.filter((item) => item.contentType === query.contentType);
    if (query.author) rows = rows.filter((item) => item.author.toLowerCase().includes(String(query.author).toLowerCase()));
    if (query.search) {
      const search = String(query.search).toLowerCase();
      rows = rows.filter((item) => `${item.title} ${item.description} ${item.content}`.toLowerCase().includes(search));
    }
    if (query.isRead !== undefined) rows = rows.filter((item) => item.isRead === (query.isRead === true || query.isRead === 'true'));
    if (query.category) rows = rows.filter((item) => item.categoryId?.name === query.category || item.categoryId?._id === query.category);
    if (query.topic) rows = rows.filter((item) => item.topicIds?.some((topic) => topic.name === query.topic || topic._id === query.topic));
    if (query.tag) rows = rows.filter((item) => item.tagIds?.some((tag) => tag.name === query.tag || tag.displayName === query.tag));
    if (query.dateFrom) rows = rows.filter((item) => new Date(item.publishedAt || item.createdAt) >= new Date(String(query.dateFrom)));
    if (query.dateTo) rows = rows.filter((item) => new Date(item.publishedAt || item.createdAt) <= new Date(String(query.dateTo)));
    const sortBy = String(query.sortBy || 'publishedAt');
    const direction = query.sortOrder === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title) * direction;
      return (new Date((a as Article)[sortBy as keyof Article] as string || a.createdAt).getTime()
        - new Date((b as Article)[sortBy as keyof Article] as string || b.createdAt).getTime()) * direction;
    });
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Number(query.limit) || 20);
    return { success: true, data: rows.slice((page - 1) * limit, page * limit), pagination: {
      page, limit, total: rows.length, pages: Math.ceil(rows.length / limit),
    } };
  }
  return undefined;
}

export function cachedGetAdapter(): AxiosAdapter {
  const networkAdapter = axios.getAdapter(axios.defaults.adapter);
  return async (config) => {
    const key = `${config.baseURL || ''}${config.url || ''}?${new URLSearchParams(config.params as Record<string, string> || {}).toString()}`;
    try {
      const response = await networkAdapter(config);
      if (config.method?.toLowerCase() === 'get') void write(RESPONSE_STORE, key, response.data);
      return response;
    } catch (error) {
      if (config.method?.toLowerCase() !== 'get') throw error;
      const data = await read<unknown>(RESPONSE_STORE, key);
      const fallback = data === undefined
        ? await makeOfflineResponse(config.url || '', config.params as Record<string, unknown> || {})
        : data;
      if (fallback === undefined) throw error;
      return { data: fallback, status: 200, statusText: 'Offline cache', headers: {}, config, request: {} } as AxiosResponse;
    }
  };
}

export interface SyncSnapshot {
  articles: Array<Article & { bookmarkedAt?: string }>;
  categories: unknown[];
  topics: unknown[];
  tags: unknown[];
  bookmarks: Array<{ articleId: string; createdAt: string }>;
}

async function syncWithActivityFeed(
  apiBase: string,
  apiKey: string | undefined,
  cursor: string | undefined,
  snapshot: SyncSnapshot,
): Promise<{ updated: number; lastSync: string }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers['X-API-Key'] = apiKey;
  const request = async (path: string, params: Record<string, string> = {}) => {
    const query = new URLSearchParams(params);
    const response = await fetch(`${apiBase}/${path}${query.size ? `?${query}` : ''}`, { headers });
    if (!response.ok) throw new Error(`Offline-library sync failed (${response.status})`);
    return response.json();
  };
  const serverTime = new Date().toISOString();
  let changed = 0;

  const collect = async <T,>(path: string): Promise<T[]> => {
    const values: T[] = [];
    let page = 1;
    let pages = 1;
    do {
      const result = await request(path, { page: String(page), limit: '100' });
      values.push(...result.data as T[]);
      pages = result.pagination?.pages || 1;
      page += 1;
    } while (page <= pages);
    return values;
  };

  if (!cursor) {
    snapshot.articles = await collect<Article & { bookmarkedAt?: string }>('articles');
    snapshot.articles.push(...await collect<Article & { bookmarkedAt?: string }>('articles/trash'));
    snapshot.categories = await request('categories').then((result) => result.data);
    snapshot.topics = await request('topics').then((result) => result.data);
    snapshot.tags = await request('tags').then((result) => result.data);
    snapshot.bookmarks = (await collect<{ _id: string; bookmarkedAt?: string }>('library'))
      .filter((article) => article.bookmarkedAt)
      .map((article) => ({ articleId: article._id, createdAt: article.bookmarkedAt! }));
    changed = snapshot.articles.length;
  } else {
    const activities: Array<{ action: string; entityType: string; entityId?: string; timestamp: string }> = [];
    let page = 1;
    let pages = 1;
    do {
      const result = await request('activity', { page: String(page), limit: '200', dateFrom: cursor });
      activities.push(...result.data);
      pages = result.pagination?.pages || 1;
      page += 1;
    } while (page <= pages);

    const articleIds = new Set<string>();
    let refreshCatalogs = false;
    for (const activity of activities) {
      if (!activity.entityId) continue;
      if (activity.entityType === 'article') {
        if (activity.action === 'article.permanently_deleted') {
          snapshot.articles = snapshot.articles.filter((article) => article._id !== activity.entityId);
        } else if (activity.action === 'article.bookmarked') {
          snapshot.bookmarks = snapshot.bookmarks.filter((bookmark) => bookmark.articleId !== activity.entityId);
          snapshot.bookmarks.push({ articleId: activity.entityId, createdAt: activity.timestamp });
        } else if (activity.action === 'article.unbookmarked') {
          snapshot.bookmarks = snapshot.bookmarks.filter((bookmark) => bookmark.articleId !== activity.entityId);
        } else {
          articleIds.add(activity.entityId);
        }
      } else if (['topic', 'category', 'tag'].includes(activity.entityType)) {
        refreshCatalogs = true;
      }
    }

    for (const id of articleIds) {
      const result = await request(`articles/${encodeURIComponent(id)}`).catch(() => undefined);
      if (!result?.data) {
        snapshot.articles = snapshot.articles.filter((article) => article._id !== id);
        continue;
      }
      const index = snapshot.articles.findIndex((article) => article._id === id);
      if (index >= 0) snapshot.articles[index] = result.data;
      else snapshot.articles.push(result.data);
      changed += 1;
    }
    if (refreshCatalogs) {
      [snapshot.categories, snapshot.topics, snapshot.tags] = await Promise.all([
        request('categories').then((result) => result.data),
        request('topics').then((result) => result.data),
        request('tags').then((result) => result.data),
      ]);
    }
  }

  const bookmarkDates = new Map(snapshot.bookmarks.map((bookmark) => [bookmark.articleId, bookmark.createdAt]));
  for (const article of snapshot.articles) article.bookmarkedAt = bookmarkDates.get(article._id);
  await write(DATA_STORE, 'snapshot', snapshot);
  await write(DATA_STORE, 'lastSync', serverTime);
  return { updated: changed, lastSync: serverTime };
}

export async function syncOfflineLibrary(apiBase: string, apiKey?: string): Promise<{ updated: number; lastSync: string }> {
  const cursor = await read<string>(DATA_STORE, 'lastSync');
  const snapshot = (await read<SyncSnapshot>(DATA_STORE, 'snapshot')) || {
    articles: [], categories: [], topics: [], tags: [], bookmarks: [],
  };
  const pageSize = 500;
  let page = 1;
  let serverTime = new Date().toISOString();
  let changedCount = 0;

  do {
    const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
    if (cursor) params.set('since', cursor);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) headers['X-API-Key'] = apiKey;
    const response = await fetch(`${apiBase}/sync?${params}`, { headers });
    if (response.status === 404 && page === 1) {
      return syncWithActivityFeed(apiBase, apiKey, cursor, snapshot);
    }
    if (!response.ok) throw new Error(`Sync failed (${response.status})`);
    const result = await response.json();
    const delta = result.data as SyncSnapshot & {
      pagination: { pages: number };
      serverTime: string;
      removed: { articles: string[]; categories: string[]; topics: string[]; tags: string[] };
    };
    serverTime = delta.serverTime;
    for (const article of delta.articles) {
      const index = snapshot.articles.findIndex((item) => item._id === article._id);
      if (index >= 0) snapshot.articles[index] = article;
      else snapshot.articles.push(article);
      changedCount += 1;
    }
    for (const key of ['categories', 'topics', 'tags'] as const) {
      const entities = snapshot[key] as Array<{ _id: string }>;
      const removed = new Set(delta.removed[key]);
      snapshot[key] = entities.filter((entity) => !removed.has(entity._id)) as never;
      for (const entity of delta[key] as Array<{ _id: string }>) {
        const current = snapshot[key] as Array<{ _id: string }>;
        const index = current.findIndex((item) => item._id === entity._id);
        if (index >= 0) current[index] = entity;
        else current.push(entity);
      }
    }
    if (delta.removed.articles.length) {
      const removed = new Set(delta.removed.articles);
      snapshot.articles = snapshot.articles.filter((article) => !removed.has(article._id));
    }
    snapshot.bookmarks = delta.bookmarks;
    page += 1;
    if (page > delta.pagination.pages) break;
  } while (true);

  const bookmarkDates = new Map(snapshot.bookmarks.map((bookmark) => [bookmark.articleId, bookmark.createdAt]));
  for (const article of snapshot.articles) article.bookmarkedAt = bookmarkDates.get(article._id);
  await write(DATA_STORE, 'snapshot', snapshot);
  await write(DATA_STORE, 'lastSync', serverTime);
  return { updated: changedCount, lastSync: serverTime };
}

export async function offlineSnapshot() {
  return read<SyncSnapshot>(DATA_STORE, 'snapshot');
}

export async function getLastSync() {
  return read<string>(DATA_STORE, 'lastSync');
}
