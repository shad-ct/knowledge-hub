import { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Search,
  BookmarkX,
  Filter,
  X,
  ChevronLeft,
  ChevronRight,
  LayoutList,
  LayoutGrid,
} from 'lucide-react';
import { libraryApi, categoriesApi, topicsApi, tagsApi } from '../lib/api';
import { cn } from '../lib/utils';
import ArticleRow from '../components/ArticleRow';
import type { Category, Topic, Tag } from '../types';

type SortOption = 'bookmarkedAt' | 'title' | 'createdAt' | 'publishedAt';
type ReadFilter = 'all' | 'read' | 'unread';

const LIMIT = 20;

/**
 * Library (bookmarks) page.
 *
 * Previously every filter here (category/topic/tag/read-status) was
 * applied client-side, AFTER the server had already returned just one
 * paginated page of bookmarks — so filtering only ever looked inside the
 * 20 items on screen, and the backend's own category/topic query params
 * either silently matched nothing (category) or were ignored entirely
 * (topic). See server/src/routes/library.ts for the matching backend fix.
 *
 * Now every filter is sent to the server and reflected in the URL, so the
 * result set, its count, and pagination are all correct no matter how
 * many bookmarks exist.
 */
export default function LibraryPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [sortBy, setSortBy] = useState<SortOption>((searchParams.get('sortBy') as SortOption) || 'bookmarkedAt');
  const [page, setPage] = useState(Number(searchParams.get('page')) || 1);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>(
    () => (localStorage.getItem('kh_view_mode') as 'list' | 'grid') || 'list'
  );
  const [selectedCategory, setSelectedCategory] = useState(searchParams.get('category') || '');
  const [selectedTopic, setSelectedTopic] = useState(searchParams.get('topic') || '');
  const [selectedTag, setSelectedTag] = useState(searchParams.get('tag') || '');
  const [readFilter, setReadFilter] = useState<ReadFilter>((searchParams.get('isRead') as ReadFilter) || 'all');
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Keep the URL in sync so filters survive a refresh / are shareable.
  useEffect(() => {
    const params: Record<string, string> = {};
    if (debouncedSearch) params.search = debouncedSearch;
    if (selectedCategory) params.category = selectedCategory;
    if (selectedTopic) params.topic = selectedTopic;
    if (selectedTag) params.tag = selectedTag;
    if (readFilter !== 'all') params.isRead = readFilter;
    if (sortBy !== 'bookmarkedAt') params.sortBy = sortBy;
    if (page > 1) params.page = String(page);
    setSearchParams(params, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, selectedCategory, selectedTopic, selectedTag, readFilter, sortBy, page]);

  const queryParams = useMemo(
    () => ({
      page,
      limit: LIMIT,
      search: debouncedSearch || undefined,
      category: selectedCategory || undefined,
      topic: selectedTopic || undefined,
      tag: selectedTag || undefined,
      isRead: readFilter === 'all' ? undefined : readFilter === 'read',
      sortBy,
    }),
    [page, debouncedSearch, selectedCategory, selectedTopic, selectedTag, readFilter, sortBy]
  );

  const { data, isLoading, isError } = useQuery({
    queryKey: ['library', queryParams],
    queryFn: () => libraryApi.list(queryParams),
  });

  const { data: categoriesData } = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list() });
  const { data: topicsData } = useQuery({ queryKey: ['topics'], queryFn: () => topicsApi.list() });
  const { data: tagsData } = useQuery({ queryKey: ['tags'], queryFn: () => tagsApi.list() });

  const removeMutation = useMutation({
    mutationFn: (articleId: string) => libraryApi.remove(articleId),
    onSuccess: () => {
      toast.success('Removed from library');
      queryClient.invalidateQueries({ queryKey: ['library'] });
      queryClient.invalidateQueries({ queryKey: ['articles'] });
    },
    onError: () => toast.error('Failed to remove from library'),
  });

  const articles = data?.data ?? [];
  const pagination = data?.pagination;
  const hasFilters = Boolean(selectedCategory || selectedTopic || selectedTag || readFilter !== 'all' || debouncedSearch);

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setSelectedCategory('');
    setSelectedTopic('');
    setSelectedTag('');
    setReadFilter('all');
    setPage(1);
  };

  const categories: Category[] = categoriesData?.data ?? [];
  const topics: Topic[] = topicsData?.data ?? [];
  const tags: Tag[] = tagsData?.data ?? [];

  const toggleViewMode = (mode: 'list' | 'grid') => {
    setViewMode(mode);
    localStorage.setItem('kh_view_mode', mode);
  };

  return (
    <div className="flex h-full min-h-0">
      {/* Sidebar */}
      {sidebarOpen && (
        <aside className="w-56 flex-shrink-0 overflow-y-auto border-r border-border bg-card/50 p-4 space-y-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Filters</p>
            {hasFilters && (
              <button onClick={clearFilters} className="text-xs font-medium text-primary hover:underline">
                Clear all
              </button>
            )}
          </div>

          {/* Read Status */}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Read Status</p>
            <div className="space-y-1">
              {(['all', 'unread', 'read'] as ReadFilter[]).map((s) => (
                <button
                  key={s}
                  onClick={() => { setReadFilter(s); setPage(1); }}
                  className={cn(
                    'w-full rounded px-2 py-1 text-left text-sm transition-colors',
                    readFilter === s
                      ? 'bg-primary/15 font-medium text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {/* Category */}
          {categories.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Category</p>
              <div className="space-y-1">
                <button
                  onClick={() => { setSelectedCategory(''); setPage(1); }}
                  className={cn(
                    'w-full rounded px-2 py-1 text-left text-sm transition-colors',
                    !selectedCategory
                      ? 'bg-primary/15 font-medium text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  All Categories
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat._id}
                    onClick={() => { setSelectedCategory(cat.slug); setPage(1); }}
                    className={cn(
                      'flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm transition-colors',
                      selectedCategory === cat.slug
                        ? 'bg-primary/15 font-medium text-primary'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                    )}
                  >
                    <span className="truncate">{cat.name}</span>
                    {cat.articleCount !== undefined && (
                      <span className="text-xs text-text-faint">{cat.articleCount}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Topic */}
          {topics.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Topic</p>
              <div className="space-y-1">
                <button
                  onClick={() => { setSelectedTopic(''); setPage(1); }}
                  className={cn(
                    'w-full rounded px-2 py-1 text-left text-sm transition-colors',
                    !selectedTopic
                      ? 'bg-primary/15 font-medium text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  All Topics
                </button>
                {topics.map((t) => (
                  <button
                    key={t._id}
                    onClick={() => { setSelectedTopic(t.slug); setPage(1); }}
                    className={cn(
                      'w-full truncate rounded px-2 py-1 text-left text-sm transition-colors',
                      selectedTopic === t.slug
                        ? 'bg-primary/15 font-medium text-primary'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                    )}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tags */}
          {tags.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Tags</p>
              <div className="flex flex-wrap gap-1">
                <button
                  onClick={() => { setSelectedTag(''); setPage(1); }}
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-xs transition-colors',
                    !selectedTag ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:bg-accent'
                  )}
                >
                  All
                </button>
                {tags.slice(0, 30).map((tag) => (
                  <button
                    key={tag._id}
                    onClick={() => { setSelectedTag(tag.name); setPage(1); }}
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-xs transition-colors',
                      selectedTag === tag.name
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border text-muted-foreground hover:bg-accent'
                    )}
                  >
                    #{tag.displayName || tag.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Toolbar */}
        <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className={cn('icon-button', sidebarOpen && 'bg-accent')}
            aria-label="Toggle filters"
            title="Toggle filters"
          >
            <Filter className="h-4 w-4" />
          </button>

          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search your library..."
              className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-3 text-sm outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => { setSortBy(e.target.value as SortOption); setPage(1); }}
            className="rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none"
          >
            <option value="bookmarkedAt">Date bookmarked</option>
            <option value="publishedAt">Date published</option>
            <option value="createdAt">Date added</option>
            <option value="title">Title</option>
          </select>

          <div className="flex items-center overflow-hidden rounded-md border border-border">
            <button
              onClick={() => toggleViewMode('list')}
              className={cn('p-1.5', viewMode === 'list' ? 'bg-accent' : 'hover:bg-accent/50')}
              aria-label="List view"
            >
              <LayoutList className="h-4 w-4" />
            </button>
            <button
              onClick={() => toggleViewMode('grid')}
              className={cn('p-1.5', viewMode === 'grid' ? 'bg-accent' : 'hover:bg-accent/50')}
              aria-label="Grid view"
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>

          {pagination && (
            <span className="ml-auto text-sm text-muted-foreground">
              {pagination.total} bookmark{pagination.total === 1 ? '' : 's'}
            </span>
          )}
        </div>

        {/* Active filter chips */}
        {hasFilters && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
            {debouncedSearch && (
              <FilterChip label={`Search: "${debouncedSearch}"`} onClear={() => { setSearch(''); setDebouncedSearch(''); }} />
            )}
            {selectedCategory && (
              <FilterChip
                label={`Category: ${categories.find((c) => c.slug === selectedCategory)?.name || selectedCategory}`}
                onClear={() => setSelectedCategory('')}
              />
            )}
            {selectedTopic && (
              <FilterChip
                label={`Topic: ${topics.find((t) => t.slug === selectedTopic)?.name || selectedTopic}`}
                onClear={() => setSelectedTopic('')}
              />
            )}
            {selectedTag && <FilterChip label={`Tag: #${selectedTag}`} onClear={() => setSelectedTag('')} />}
            {readFilter !== 'all' && (
              <FilterChip label={readFilter === 'read' ? 'Read only' : 'Unread only'} onClear={() => setReadFilter('all')} />
            )}
          </div>
        )}

        {/* Results */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {isLoading ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading your library…</div>
          ) : isError ? (
            <div className="flex h-full items-center justify-center text-sm text-destructive">Could not load your library.</div>
          ) : articles.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
              <BookmarkX className="h-10 w-10 text-text-faint" />
              <p className="font-medium text-foreground">
                {hasFilters ? 'No bookmarks match these filters' : 'Your library is empty'}
              </p>
              <p className="max-w-sm text-sm">
                {hasFilters
                  ? 'Try clearing a filter — it applies across your whole library now, not just the current page.'
                  : 'Bookmark an article from its page or from any article list to save it here.'}
              </p>
              {hasFilters && (
                <button onClick={clearFilters} className="mt-2 text-sm font-medium text-primary hover:underline">
                  Clear filters
                </button>
              )}
            </div>
          ) : viewMode === 'list' ? (
            <div className="px-2">
              {articles.map((article) => (
                <div key={article._id} className="group/row relative">
                  <ArticleRow article={article} isBookmarked />
                  <button
                    onClick={() => removeMutation.mutate(article._id)}
                    className="absolute right-2 top-2 rounded p-1 text-text-faint opacity-0 transition-opacity hover:bg-accent hover:text-destructive group-hover/row:opacity-0"
                    aria-label="Remove from library"
                    title="Remove from library"
                  >
                    <BookmarkX className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
              {articles.map((article) => (
                <div key={article._id} className="rounded-lg border border-border">
                  <ArticleRow article={article} isBookmarked />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Pagination */}
        {pagination && pagination.pages > 1 && (
          <div className="flex flex-shrink-0 items-center justify-center gap-3 border-t border-border px-4 py-3">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="icon-button disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm text-muted-foreground">
              Page {pagination.page} of {pagination.pages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
              disabled={page >= pagination.pages}
              className="icon-button disabled:opacity-40"
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-xs text-foreground">
      {label}
      <button onClick={onClear} aria-label={`Clear ${label}`} className="rounded-full hover:text-destructive">
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
