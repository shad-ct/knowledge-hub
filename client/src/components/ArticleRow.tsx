import { Link } from 'react-router-dom';
import { Bookmark, BookmarkCheck, Check } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { articlesApi, libraryApi } from '../lib/api';
import { cn, formatReadingTime, formatRelativeDate, truncate } from '../lib/utils';
import type { Article, Category, Tag, Topic } from '../types';

interface ArticleRowProps {
  article: Article;
  isBookmarked?: boolean;
}

export default function ArticleRow({ article, isBookmarked = Boolean(article.bookmarkedAt) }: ArticleRowProps) {
  const queryClient = useQueryClient();
  const readMutation = useMutation({
    mutationFn: (isRead: boolean) => articlesApi.setReadStatus(article._id, isRead),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['home'] });
      queryClient.invalidateQueries({ queryKey: ['articles'] });
    },
    onError: () => toast.error('Could not update read status'),
  });
  const bookmarkMutation = useMutation({
    mutationFn: (add: boolean) => add ? libraryApi.add(article._id) : libraryApi.remove(article._id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['home'] });
      queryClient.invalidateQueries({ queryKey: ['library'] });
    },
    onError: () => toast.error('Could not update bookmark'),
  });

  // categoryId/topicIds/tagIds arrive populated as full objects from the API
  // (not bare ids), so we can render them directly without a lookup.
  const category = article.categoryId as Category | null;
  const topics = (article.topicIds as Topic[]) || [];
  const tags = (article.tagIds as Tag[]) || [];
  const visibleTags = tags.slice(0, 3);
  const extraTagCount = Math.max(0, tags.length - visibleTags.length);

  return (
    <div className="group relative flex min-h-20 items-start gap-2 border-b border-border px-1 py-4 pb-12 transition-colors hover:bg-surface sm:gap-3 sm:px-2 md:pb-4">
      <span className="mt-2 flex w-2 flex-shrink-0 justify-center" aria-hidden="true">
        {!article.isRead && <span className="unread-dot" />}
      </span>
      {!article.isRead && <span className="sr-only">Unread</span>}
      <Link to={`/articles/${article._id}`} className="min-w-0 flex-1 focus-visible:outline-none">
        <div className="flex items-start gap-2 md:gap-3 md:pr-10">
          <div className="min-w-0 flex-1">
            <h3 className={cn(
              'text-[17px] font-semibold leading-[1.35] tracking-[-0.01em] transition-colors',
              article.isRead ? 'text-text-faint' : 'text-foreground',
            )}>
              {article.title}
            </h3>
            <p className="mt-1 truncate text-sm text-muted-foreground">{truncate(article.description, 140)}</p>

            {/* Category + topic + tag chips — makes it immediately visible
                whether an article (including one published by an AI agent
                via the MCP server) actually landed with real taxonomy
                attached, instead of this information being invisible. */}
            {(category || topics.length > 0 || tags.length > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {category && (
                  <span
                    className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: `${category.color || '#6366f1'}1a`,
                      color: category.color || '#6366f1',
                    }}
                  >
                    {category.name}
                  </span>
                )}
                {topics.slice(0, 1).map((t) => (
                  <span
                    key={t._id}
                    className="inline-flex items-center rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                  >
                    {t.name}
                  </span>
                ))}
                {visibleTags.map((tag) => (
                  <span
                    key={tag._id}
                    className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] text-text-faint"
                  >
                    #{tag.displayName || tag.name}
                  </span>
                ))}
                {extraTagCount > 0 && (
                  <span className="text-[11px] text-text-faint">+{extraTagCount} more</span>
                )}
              </div>
            )}

            <p className="mt-2 text-xs text-text-faint">
              {article.author} <span aria-hidden="true">·</span> {formatRelativeDate(article.publishedAt || article.createdAt)}
            </p>
          </div>
          <span className="flex-shrink-0 pt-0.5 text-xs tabular-nums text-text-faint">
            {formatReadingTime(article.readingTime).replace(' read', '')}
          </span>
        </div>
      </Link>
      <div className="absolute bottom-1 right-1 z-10 flex items-center gap-1 rounded-md bg-background/95 px-1 shadow-sm lg:bottom-auto lg:right-2 lg:top-1/2 lg:-translate-y-1/2 lg:bg-transparent lg:px-0 lg:opacity-0 lg:shadow-none lg:transition-opacity lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
        <button
          type="button"
          aria-label={article.isRead ? 'Mark unread' : 'Mark read'}
          onClick={() => readMutation.mutate(!article.isRead)}
          className="icon-button min-h-10 min-w-10"
        >
          <Check className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark article'}
          onClick={() => bookmarkMutation.mutate(!isBookmarked)}
          className={cn('icon-button min-h-10 min-w-10', isBookmarked && 'text-primary')}
        >
          {isBookmarked ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}
