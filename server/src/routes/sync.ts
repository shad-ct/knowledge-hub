import { Router } from 'express';
import { Article } from '../models/Article.js';
import { Category } from '../models/Category.js';
import { Tag } from '../models/Tag.js';
import { Topic } from '../models/Topic.js';
import { Bookmark } from '../models/Bookmark.js';
import { ActivityLog } from '../models/ActivityLog.js';
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();

// Mobile snapshot/delta feed. Soft-deleted articles are included as tombstones
// so devices can remove them from their local library.
router.get('/', asyncHandler(async (req, res) => {
  const rawSince = typeof req.query.since === 'string' ? req.query.since : undefined;
  const since = rawSince ? new Date(rawSince) : null;
  if (since && Number.isNaN(since.getTime())) {
    res.status(400).json({ success: false, error: 'since must be an ISO date' });
    return;
  }

  const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit || '500'), 10) || 500));
  const filter = since ? { updatedAt: { $gt: since } } : {};
  // Pin the cursor before reading; updates that race this feed are then safely
  // picked up by the next delta request.
  const syncTime = new Date();
  const [articles, total, categories, topics, tags, bookmarks, deletionLogs] = await Promise.all([
    Article.find(filter)
      .sort({ updatedAt: 1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('categoryId', 'name slug color')
      .populate('topicIds', 'name slug status')
      .populate('tagIds', 'name displayName')
      .lean(),
    Article.countDocuments(filter),
    since ? Category.find({ updatedAt: { $gt: since } }).lean() : Category.find().lean(),
    since ? Topic.find({ updatedAt: { $gt: since } }).lean() : Topic.find().lean(),
    since ? Tag.find({ updatedAt: { $gt: since } }).lean() : Tag.find().lean(),
    Bookmark.find().select('articleId createdAt').lean(),
    since ? ActivityLog.find({
      timestamp: { $gt: since },
      action: { $in: ['article.permanently_deleted', 'topic.deleted', 'category.deleted', 'tag.deleted'] },
    }).select('action entityId').lean() : Promise.resolve([]),
  ]);

  res.json({
    success: true,
    data: {
      articles,
      categories,
      topics,
      tags,
      bookmarks: bookmarks.map((bookmark) => ({ articleId: bookmark.articleId.toString(), createdAt: bookmark.createdAt })),
      removed: {
        articles: deletionLogs.filter((log) => log.action === 'article.permanently_deleted').map((log) => String(log.entityId)),
        topics: deletionLogs.filter((log) => log.action === 'topic.deleted').map((log) => String(log.entityId)),
        categories: deletionLogs.filter((log) => log.action === 'category.deleted').map((log) => String(log.entityId)),
        tags: deletionLogs.filter((log) => log.action === 'tag.deleted').map((log) => String(log.entityId)),
      },
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      serverTime: syncTime.toISOString(),
    },
  });
}));

export default router;
