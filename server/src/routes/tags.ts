import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { Tag } from '../models/Tag.js';
import { Article } from '../models/Article.js';
import { asyncHandler, createError } from '../middleware/errorHandler.js';
import { apiKeyMiddleware } from '../middleware/apiKey.js';
import { validate } from '../middleware/validate.js';
import { logActivity } from '../utils/activityLogger.js';

const router = Router();

const TagSchema = z.object({
  name: z.string().min(1).max(50),
});

function normalize(raw: string): { name: string; displayName: string } {
  const displayName = raw.trim();
  const name = displayName.toLowerCase().replace(/^#/, '');
  return { name, displayName };
}

router.delete(
  '/',
  apiKeyMiddleware,
  asyncHandler(async (_req: Request, res: Response) => {
    const result = await Tag.deleteMany({});
    res.json({ success: true, deletedCount: result.deletedCount });
  }),
);

// GET /tags
router.get(
  '/',
  asyncHandler(async (_req: Request, res: Response) => {
    const tags = await Tag.find().sort({ name: 1 }).lean();
    const tagsWithCounts = await Promise.all(
      tags.map(async (tag) => {
        const count = await Article.countDocuments({ tagIds: tag._id, deletedAt: null });
        return { ...tag, articleCount: count };
      })
    );
    res.json({ success: true, data: tagsWithCounts });
  })
);

// POST /tags — create a tag directly (full CRUD parity with categories/topics).
// Idempotent: creating a tag that already exists (by normalized name) returns
// the existing tag instead of erroring, which keeps AI-agent calls simple.
router.post(
  '/',
  apiKeyMiddleware,
  validate(TagSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { name, displayName } = normalize(req.body.name);
    if (!name) throw createError('Tag name is required', 400);

    let tag = await Tag.findOne({ name });
    const isNew = !tag;
    if (!tag) {
      tag = await Tag.create({ name, displayName });

      await logActivity({
        action: 'tag.created',
        entityType: 'tag',
        entityId: tag._id,
        entityTitle: tag.displayName,
        actor: req.body.author || 'user',
      });
    }

    res.status(isNew ? 201 : 200).json({ success: true, data: tag });
  }),
);

// GET /tags/:name — get tag + its articles
router.get(
  '/:name',
  asyncHandler(async (req: Request, res: Response) => {
    const normalizedName = req.params.name.toLowerCase().replace(/^#/, '');
    const tag = await Tag.findOne({ name: normalizedName });
    if (!tag) throw createError('Tag not found', 404);

    const articles = await Article.find({ tagIds: tag._id, deletedAt: null })
      .sort({ publishedAt: -1 })
      .populate('categoryId', 'name slug color')
      .populate('tagIds', 'name displayName')
      .lean();

    res.json({ success: true, data: { tag, articles } });
  })
);

// PATCH /tags/:id — rename a tag's display name (its normalized name stays
// stable so existing article references keep matching).
router.patch(
  '/:id',
  apiKeyMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const displayName = (req.body.displayName || req.body.name || '').trim();
    if (!displayName) throw createError('displayName is required', 400);

    const tag = await Tag.findByIdAndUpdate(
      req.params.id,
      { $set: { displayName } },
      { new: true }
    );
    if (!tag) throw createError('Tag not found', 404);

    await logActivity({
      action: 'tag.updated',
      entityType: 'tag',
      entityId: tag._id,
      entityTitle: tag.displayName,
      actor: req.body.author || 'user',
    });

    res.json({ success: true, data: tag });
  }),
);

router.delete(
  '/:id',
  apiKeyMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const tag = await Tag.findByIdAndDelete(req.params.id);
    if (!tag) throw createError('Tag not found', 404);

    await Article.updateMany({ tagIds: tag._id }, { $pull: { tagIds: tag._id } });

    await logActivity({
      action: 'tag.deleted',
      entityType: 'tag',
      entityId: tag._id,
      entityTitle: tag.displayName,
      actor: 'user',
    });

    res.json({ success: true, message: 'Tag deleted' });
  }),
);

export default router;
