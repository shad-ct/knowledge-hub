import { Router, Request, Response } from 'express';
import { Bookmark } from '../models/Bookmark.js';
import { Article } from '../models/Article.js';
import { Category } from '../models/Category.js';
import { Topic } from '../models/Topic.js';
import { Tag } from '../models/Tag.js';
import { asyncHandler, createError } from '../middleware/errorHandler.js';
import { logActivity } from '../utils/activityLogger.js';
import { Types } from 'mongoose';

const router = Router();

/**
 * Resolves a category by slug or name to its ObjectId. The previous
 * implementation filtered on `categoryId.slug`, which can never match
 * because `categoryId` is a plain ObjectId reference, not an embedded
 * document — so category filtering on the Library page silently returned
 * nothing. This mirrors the working resolution used by /api/v1/articles.
 */
async function resolveCategoryId(categorySlugOrName: string): Promise<Types.ObjectId | null> {
  const cat = await Category.findOne({
    $or: [{ slug: categorySlugOrName }, { name: new RegExp(`^${categorySlugOrName}$`, 'i') }],
  });
  return cat ? (cat._id as Types.ObjectId) : null;
}

/**
 * Resolves a topic by slug or name to its ObjectId. The previous
 * implementation accepted a `topic` query param but never applied it to
 * the filter at all, so topic filtering on the Library page did nothing.
 */
async function resolveTopicId(topicSlugOrName: string): Promise<Types.ObjectId | null> {
  const top = await Topic.findOne({
    $or: [{ slug: topicSlugOrName }, { name: new RegExp(`^${topicSlugOrName}$`, 'i') }],
  });
  return top ? (top._id as Types.ObjectId) : null;
}

// GET /library
router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const {
      page = '1',
      limit = '20',
      search,
      category,
      topic,
      tag,
      isRead,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const skip = (pageNum - 1) * limitNum;

    const sortDir = sortOrder === 'asc' ? 1 : -1;
    const bookmarks = await Bookmark.find().lean();

    const articleIds = bookmarks.map((b) => b.articleId);
    const bookmarkMap = new Map(bookmarks.map((b) => [b.articleId.toString(), b.createdAt]));

    const filter: Record<string, unknown> = { _id: { $in: articleIds }, deletedAt: null };

    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { title: regex },
        { description: regex },
        { author: regex },
        { content: regex },
      ];
    }
    if (category) {
      const categoryId = await resolveCategoryId(category);
      // An unresolvable category must still produce zero results, rather
      // than silently falling back to "match everything".
      filter.categoryId = categoryId || new Types.ObjectId();
    }
    if (topic) {
      const topicId = await resolveTopicId(topic);
      filter.topicIds = topicId || new Types.ObjectId();
    }
    if (tag) {
      const t = await Tag.findOne({ name: tag.toLowerCase().replace(/^#/, '') });
      filter.tagIds = t ? t._id : new Types.ObjectId();
    }
    if (isRead !== undefined) {
      filter.isRead = isRead === 'true';
    }

    // Bookmark-driven sort fields (createdAt here is the bookmark's own
    // createdAt — i.e. "date bookmarked") are applied to the matched
    // articles AFTER the article filter is known, since a bookmark's own
    // timestamp isn't a field on the Article collection.
    const articleSortField = ['title', 'publishedAt', 'createdAt', 'updatedAt'].includes(sortBy)
      ? sortBy
      : 'createdAt';

    const [articles, total] = await Promise.all([
      sortBy === 'bookmarkedAt'
        ? Article.find(filter)
            .populate('categoryId', 'name slug color')
            .populate('topicIds', 'name slug')
            .populate('tagIds', 'name displayName')
            .lean()
        : Article.find(filter)
            .sort({ [articleSortField]: sortDir })
            .skip(skip)
            .limit(limitNum)
            .populate('categoryId', 'name slug color')
            .populate('topicIds', 'name slug')
            .populate('tagIds', 'name displayName')
            .lean(),
      Article.countDocuments(filter),
    ]);

    let articlesWithBookmarkDate = articles.map((a) => ({
      ...a,
      bookmarkedAt: bookmarkMap.get(a._id.toString()),
    }));

    // "Date bookmarked" sort needs the bookmark timestamp, which only
    // exists after the join above, so it is sorted/paginated in-memory
    // over the full filtered set (bookmark counts are small enough that
    // this stays fast; everything else is paginated at the DB level).
    if (sortBy === 'bookmarkedAt') {
      articlesWithBookmarkDate.sort((a, b) => {
        const aTime = a.bookmarkedAt ? new Date(a.bookmarkedAt).getTime() : 0;
        const bTime = b.bookmarkedAt ? new Date(b.bookmarkedAt).getTime() : 0;
        return sortDir === 1 ? aTime - bTime : bTime - aTime;
      });
      articlesWithBookmarkDate = articlesWithBookmarkDate.slice(skip, skip + limitNum);
    }

    res.json({
      success: true,
      data: articlesWithBookmarkDate,
      pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) },
    });
  })
);

// POST /library/:articleId
router.post(
  '/:articleId',
  asyncHandler(async (req: Request, res: Response) => {
    const article = await Article.findOne({ _id: req.params.articleId, deletedAt: null });
    if (!article) throw createError('Article not found', 404);

    const existing = await Bookmark.findOne({ articleId: req.params.articleId });
    if (existing) {
      res.json({ success: true, message: 'Already bookmarked' });
      return;
    }

    await Bookmark.create({ articleId: req.params.articleId });

    await logActivity({
      action: 'article.bookmarked',
      entityType: 'article',
      entityId: article._id as Types.ObjectId,
      entityTitle: article.title,
      actor: 'user',
    });

    res.status(201).json({ success: true, message: 'Bookmarked' });
  })
);

// DELETE /library/:articleId
router.delete(
  '/:articleId',
  asyncHandler(async (req: Request, res: Response) => {
    const bookmark = await Bookmark.findOneAndDelete({ articleId: req.params.articleId });
    if (!bookmark) throw createError('Bookmark not found', 404);

    const article = await Article.findById(req.params.articleId);

    await logActivity({
      action: 'article.unbookmarked',
      entityType: 'article',
      entityId: req.params.articleId,
      entityTitle: article?.title,
      actor: 'user',
    });

    res.json({ success: true, message: 'Bookmark removed' });
  })
);

// GET /library/check/:articleId — check if article is bookmarked
router.get(
  '/check/:articleId',
  asyncHandler(async (req: Request, res: Response) => {
    const bookmark = await Bookmark.findOne({ articleId: req.params.articleId });
    res.json({ success: true, data: { isBookmarked: !!bookmark } });
  })
);

export default router;
