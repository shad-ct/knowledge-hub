import { Router, Request, Response } from 'express';
import { Article } from '../models/Article.js';
import { Topic, ITopic } from '../models/Topic.js';
import { Category } from '../models/Category.js';
import { Tag } from '../models/Tag.js';
import { asyncHandler, createError } from '../middleware/errorHandler.js';
import { apiKeyMiddleware } from '../middleware/apiKey.js';
import { generateSlug, ensureUniqueSlug } from '../utils/slug.js';
import { calculateReadingTime } from '../utils/readingTime.js';
import { logActivity } from '../utils/activityLogger.js';
import { resolveOrCreateTags } from '../utils/tagResolver.js';
import { suggestTagsFromText } from '../utils/tagSuggester.js';
import { renderPublishUiHtml } from '../views/publishUi.js';
import { Types } from 'mongoose';
import slugify from 'slugify';

const router = Router();

const PRODUCTION_DOMAIN =
  process.env.PUBLIC_DOMAIN ||
  'https://knowledge-hub-production-b1d6.up.railway.app';

// Fallback category used whenever a publisher (human or AI agent) omits one.
// Writing to "Uncategorized" instead of leaving categoryId null keeps the
// Library/Articles category filters usable for every article.
const DEFAULT_CATEGORY_NAME = 'Uncategorized';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getFullUrl(req: Request, path: string): string {
  const origin = req.headers.host
    ? `${req.protocol || 'https'}://${req.headers.host}`
    : PRODUCTION_DOMAIN;
  return `${origin}${path}`;
}

/**
 * Auto-resolves or creates a Topic in MongoDB. Returns the full document
 * (not just the id) so callers can read its keywords/suggestedTags for
 * tag-suggestion purposes.
 */
async function resolveOrCreateTopicDoc(topicName?: string): Promise<ITopic | null> {
  if (!topicName || typeof topicName !== 'string' || !topicName.trim()) {
    return null;
  }
  const cleanName = topicName.trim();
  const slug = slugify(cleanName, { lower: true, strict: true }) || 'topic';

  let topic = await Topic.findOne({
    $or: [
      { slug },
      { name: new RegExp(`^${cleanName}$`, 'i') },
    ],
  });

  if (!topic) {
    topic = await Topic.create({
      name: cleanName,
      slug,
      description: `Comprehensive research and explorations in ${cleanName}.`,
      instructions: `Write scientifically rigorous, high-quality articles, observations, and research notes on ${cleanName}. Include mathematical formulations, citations, and practical insights.`,
      keywords: [cleanName.toLowerCase()],
      suggestedTags: [slug],
      priority: 'high',
      status: 'active',
    });

    await logActivity({
      action: 'topic.created',
      entityType: 'topic',
      entityId: topic._id as Types.ObjectId,
      entityTitle: topic.name,
      actor: 'AI Agent Auto-Resolution',
    });
  }

  return topic;
}

/**
 * Auto-resolves or creates a Category in MongoDB. When `categoryName` is
 * empty, resolves/creates the shared "Uncategorized" fallback category so
 * every article always has a category to filter and browse by.
 */
async function resolveOrCreateCategory(categoryName?: string): Promise<Types.ObjectId | null> {
  const cleanName = (categoryName && categoryName.trim()) || DEFAULT_CATEGORY_NAME;
  const slug = slugify(cleanName, { lower: true, strict: true }) || 'general';

  let category = await Category.findOne({
    $or: [
      { slug },
      { name: new RegExp(`^${cleanName}$`, 'i') },
    ],
  });

  if (!category) {
    category = await Category.create({
      name: cleanName,
      slug,
      description:
        cleanName === DEFAULT_CATEGORY_NAME
          ? 'Articles published without a specific category.'
          : `Articles and research related to ${cleanName}.`,
      color: cleanName === DEFAULT_CATEGORY_NAME ? '#94a3b8' : '#6366f1',
    });

    await logActivity({
      action: 'category.created',
      entityType: 'category',
      entityId: category._id as Types.ObjectId,
      entityTitle: category.name,
      actor: 'AI Agent Auto-Resolution',
    });
  }

  return category._id as Types.ObjectId;
}

/**
 * Normalizes tags from array or comma-separated string.
 */
function normalizeTagsInput(tags: unknown): string[] {
  if (Array.isArray(tags)) {
    return tags.map((t) => String(t).trim()).filter(Boolean);
  }
  if (typeof tags === 'string') {
    return tags.split(',').map((t) => t.trim()).filter(Boolean);
  }
  return [];
}

/** Extract a displayable URL or citation from string or structured MCP input. */
function normalizeReferenceItem(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';

  const item = value as Record<string, unknown>;
  for (const key of ['url', 'href', 'uri', 'citation', 'text', 'title', 'label']) {
    const candidate = item[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

/**
 * Normalizes references from an array of strings/objects or newline-separated
 * text. Unknown object shapes are omitted rather than persisted as
 * "[object Object]".
 */
function normalizeReferencesInput(references: unknown): string[] {
  if (Array.isArray(references)) {
    return references.map(normalizeReferenceItem).filter(Boolean);
  }
  if (typeof references === 'string') {
    return references
      .split(/[\n\r]+/)
      .map((r) => r.trim())
      .filter(Boolean);
  }
  return [];
}

/** Normalize optional URL-like fields without making outbound requests. */
function normalizeUrlInput(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;

  const item = value as Record<string, unknown>;
  for (const key of ['url', 'href', 'uri']) {
    const candidate = item[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

function normalizePublishedAt(value: unknown, status: string): Date | undefined {
  if (value === undefined || value === null || value === '') {
    return status === 'published' ? new Date() : undefined;
  }
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    throw createError('publishedAt must be a valid date', 400);
  }
  return parsed;
}

/**
 * Core article publish/upsert engine.
 * Handles auto-resolution of topic/category, tag resolution with a
 * real-keyword fallback when no tags are supplied, idempotency, and
 * activity logging.
 */
async function publishSingleArticle(rawItem: Record<string, any>, req: Request) {
  const title = (rawItem.title || '').trim();
  if (!title) throw createError('Article title is required', 400);

  const description = (rawItem.description || title).trim();
  const content = (rawItem.content || '').trim();
  if (!content) throw createError('Article content is required', 400);

  const contentType = rawItem.contentType || 'article';
  const author = rawItem.author || 'Gemini';
  const status = rawItem.status === 'draft' ? 'draft' : 'published';
  const publishedAt = normalizePublishedAt(rawItem.publishedAt, status);
  const allowDuplicate = Boolean(rawItem.allowDuplicate);

  // Auto-resolve topic (full doc, so we can read its keywords/suggestedTags)
  // and category (always resolves to something — never left blank).
  const topicDoc = await resolveOrCreateTopicDoc(rawItem.topic);
  const topicId = topicDoc ? (topicDoc._id as Types.ObjectId) : null;
  const categoryId = await resolveOrCreateCategory(rawItem.category);
  const topicIds = topicId ? [topicId] : [];

  // Resolve category name for tag suggestion / response payload.
  const categoryDoc = await Category.findById(categoryId).select('name').lean();

  // Resolve tags. If the caller (human or AI agent) supplied none, derive
  // real, relevant tags from the article's own title/description/content
  // and from the topic's curated keywords/suggestedTags instead of
  // publishing an untagged article.
  let rawTags = normalizeTagsInput(rawItem.tags);
  let tagsWereAutoSuggested = false;
  if (rawTags.length === 0) {
    rawTags = suggestTagsFromText({
      title,
      description,
      content,
      topicName: topicDoc?.name,
      categoryName: categoryDoc?.name,
      topicKeywords: topicDoc?.keywords,
      topicSuggestedTags: topicDoc?.suggestedTags,
    });
    tagsWereAutoSuggested = rawTags.length > 0;
  }
  const tagIds = await resolveOrCreateTags(rawTags);

  const references = normalizeReferencesInput(rawItem.references);
  const sourceUrl = normalizeUrlInput(rawItem.sourceUrl);
  const featuredImage = normalizeUrlInput(rawItem.featuredImage);

  const baseSlug = generateSlug(title);
  const readingTime = calculateReadingTime(content);

  // Check for existing article by slug or title for idempotent upsert
  let article = null;
  if (!allowDuplicate) {
    article = await Article.findOne({
      deletedAt: null,
      $or: [{ slug: baseSlug }, { title }],
    });
  }

  const isUpdate = Boolean(article);

  if (article) {
    // Idempotent update
    article.title = title;
    article.description = description;
    article.content = content;
    article.contentType = contentType;
    if (categoryId) article.categoryId = categoryId;
    if (topicIds.length > 0) article.topicIds = topicIds;
    if (tagIds.length > 0) article.tagIds = tagIds;
    article.author = author;
    if (sourceUrl !== undefined) article.sourceUrl = sourceUrl;
    if (references.length > 0) article.references = references;
    if (featuredImage !== undefined) article.featuredImage = featuredImage;
    article.status = status;
    article.readingTime = readingTime;
    article.publishedAt = publishedAt;
    article.updatedAt = new Date();
    await article.save();

    await logActivity({
      action: 'article.updated',
      entityType: 'article',
      entityId: article._id as Types.ObjectId,
      entityTitle: article.title,
      actor: author,
      metadata: {
        topic: rawItem.topic,
        category: categoryDoc?.name,
        tags: rawTags,
        tagsWereAutoSuggested,
        contentType,
        isIdempotentUpdate: true,
      },
    });
  } else {
    // Create new article with guaranteed unique slug
    const uniqueSlug = await ensureUniqueSlug(baseSlug);
    article = await Article.create({
      title,
      slug: uniqueSlug,
      description,
      content,
      contentType,
      categoryId,
      topicIds,
      tagIds,
      author,
      sourceUrl,
      references,
      featuredImage,
      status,
      readingTime,
      publishedAt,
    });

    await logActivity({
      action: 'article.published_by_ai',
      entityType: 'article',
      entityId: article._id as Types.ObjectId,
      entityTitle: article.title,
      actor: author,
      metadata: {
        topic: rawItem.topic,
        category: categoryDoc?.name,
        tags: rawTags,
        tagsWereAutoSuggested,
        contentType,
      },
    });
  }

  const articlePath = `/articles/${article.slug}`;
  const fullArticleUrl = getFullUrl(req, articlePath);
  const fullApiUrl = getFullUrl(req, `/api/v1/articles/${article._id}`);

  return {
    id: article._id,
    title: article.title,
    slug: article.slug,
    url: articlePath,
    fullUrl: fullArticleUrl,
    apiUrl: fullApiUrl,
    isUpdate,
    appliedCategory: categoryDoc?.name || DEFAULT_CATEGORY_NAME,
    appliedTags: rawTags,
    tagsWereAutoSuggested,
  };
}

// ─── Endpoints ────────────────────────────────────────────────────────────────

// GET /ai/publish-ui — Flat, agent-friendly quick publish page
router.get(['/publish-ui', '/publish_ui'], (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(renderPublishUiHtml());
});

// GET /ai/context — Full platform context for AI agents
router.get(
  '/context',
  asyncHandler(async (req: Request, res: Response) => {
    const [activeTopics, categories, totalArticles, recentArticles] = await Promise.all([
      Topic.find({ status: 'active' }).sort({ priority: -1 }).lean(),
      Category.find().sort({ name: 1 }).lean(),
      Article.countDocuments({ deletedAt: null, status: 'published' }),
      Article.find({ deletedAt: null, status: 'published' })
        .sort({ publishedAt: -1 })
        .limit(5)
        .select('title slug author publishedAt contentType')
        .lean(),
    ]);

    res.json({
      success: true,
      data: {
        platform: 'Knowledge Hub',
        description: 'An AI-powered knowledge repository. External AI agents can publish articles with zero authentication.',
        mcpEndpoint: getFullUrl(req, '/mcp'),
        publishEndpoint: '/api/v1/ai/publish',
        batchPublishEndpoint: '/api/v1/ai/publish/batch',
        taxonomyEndpoint: '/api/v1/ai/taxonomy',
        publishUiUrl: getFullUrl(req, '/ai/publish-ui'),
        totalArticles,
        activeTopics: activeTopics.map((t) => ({
          id: t._id,
          name: t.name,
          slug: t.slug,
          description: t.description,
          priority: t.priority,
          instructionsUrl: `/api/v1/ai/topics/${t.slug}/instructions`,
        })),
        categories: categories.map((c) => ({ id: c._id, name: c.name, slug: c.slug })),
        recentArticles: recentArticles.map((a) => ({
          ...a,
          url: `/articles/${a.slug}`,
          fullUrl: getFullUrl(req, `/articles/${a.slug}`),
        })),
        contentTypes: [
          'article', 'research-note', 'observation', 'tutorial',
          'explanation', 'experiment', 'reference', 'other',
        ],
      },
    });
  })
);

// GET /ai/taxonomy — Existing categories, topics (with keywords/suggestedTags)
// and tags. AI agents and the MCP server's kh_get_taxonomy tool call this
// BEFORE publishing so they reuse real, existing tags/categories instead of
// inventing new ones or leaving them blank.
router.get(
  '/taxonomy',
  asyncHandler(async (_req: Request, res: Response) => {
    const [categories, topics, tags] = await Promise.all([
      Category.find().sort({ name: 1 }).select('name slug description').lean(),
      Topic.find({ status: 'active' })
        .sort({ priority: -1, name: 1 })
        .select('name slug description keywords suggestedTags priority')
        .lean(),
      Tag.find().sort({ name: 1 }).select('name displayName').lean(),
    ]);

    res.json({
      success: true,
      data: {
        guidance:
          'Always prefer an existing category/topic/tag name from this list over inventing a new one, unless the article genuinely introduces a new subject area. When publishing, pass the category and at least 2-5 relevant tags that describe what the article is actually about.',
        categories: categories.map((c) => ({ name: c.name, slug: c.slug, description: c.description })),
        topics: topics.map((t) => ({
          name: t.name,
          slug: t.slug,
          description: t.description,
          keywords: t.keywords,
          suggestedTags: t.suggestedTags,
        })),
        tags: tags.map((t) => ({ name: t.name, displayName: t.displayName })),
      },
    });
  })
);

// GET /ai/topics — List active research topics
router.get(
  '/topics',
  asyncHandler(async (_req: Request, res: Response) => {
    const topics = await Topic.find({ status: 'active' })
      .sort({ priority: -1, name: 1 })
      .select('name slug description instructions keywords suggestedTags priority status')
      .lean();

    res.json({ success: true, data: topics });
  })
);

// POST /ai/topics — Create or update research topic
router.post(
  '/topics',
  apiKeyMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const { name, description, instructions, keywords, suggestedTags, priority, status } = req.body;
    if (!name || !instructions) {
      throw createError('Topic name and instructions are required', 400);
    }

    const cleanName = name.trim();
    const slug = slugify(cleanName, { lower: true, strict: true }) || 'topic';

    let topic = await Topic.findOne({
      $or: [{ slug }, { name: new RegExp(`^${cleanName}$`, 'i') }],
    });

    const isNew = !topic;

    if (topic) {
      if (description) topic.description = description;
      if (instructions) topic.instructions = instructions;
      if (keywords) topic.keywords = normalizeTagsInput(keywords);
      if (suggestedTags) topic.suggestedTags = normalizeTagsInput(suggestedTags);
      if (priority) topic.priority = priority;
      if (status) topic.status = status;
      await topic.save();
    } else {
      topic = await Topic.create({
        name: cleanName,
        slug,
        description: description || `Research topic for ${cleanName}`,
        instructions,
        keywords: normalizeTagsInput(keywords),
        suggestedTags: normalizeTagsInput(suggestedTags),
        priority: priority || 'high',
        status: status || 'active',
      });
    }

    await logActivity({
      action: isNew ? 'topic.created' : 'topic.updated',
      entityType: 'topic',
      entityId: topic._id as Types.ObjectId,
      entityTitle: topic.name,
      actor: req.body.author || 'AI Agent',
    });

    res.status(isNew ? 201 : 200).json({
      success: true,
      message: isNew ? 'Topic created successfully' : 'Topic updated successfully',
      data: topic,
    });
  })
);

// GET /ai/topics/:slug/instructions — Get topic guidelines
router.get(
  '/topics/:slug/instructions',
  asyncHandler(async (req: Request, res: Response) => {
    const param = req.params.slug;
    const isId = param.match(/^[0-9a-f]{24}$/);

    const topic = await Topic.findOne({
      $or: [
        ...(isId ? [{ _id: param }] : []),
        { slug: param },
        { name: new RegExp(`^${param}$`, 'i') },
      ],
    });

    if (!topic) throw createError(`Topic "${param}" not found`, 404);

    res.json({
      success: true,
      data: {
        id: topic._id,
        name: topic.name,
        slug: topic.slug,
        description: topic.description,
        instructions: topic.instructions,
        keywords: topic.keywords,
        suggestedTags: topic.suggestedTags,
        priority: topic.priority,
        status: topic.status,
      },
    });
  })
);

// POST /ai/publish — Main flexible publishing endpoint (Single, Batch, or Form)
router.post(
  '/publish',
  apiKeyMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const body = req.body;

    // Case 1: Batch array at root [...]
    if (Array.isArray(body)) {
      const results = [];
      for (const item of body) {
        results.push(await publishSingleArticle(item, req));
      }
      res.status(200).json({
        success: true,
        count: results.length,
        results,
        data: results,
      });
      return;
    }

    // Case 2: Batch object wrapper { articles: [...] }
    if (body.articles && Array.isArray(body.articles)) {
      const results = [];
      for (const item of body.articles) {
        results.push(await publishSingleArticle(item, req));
      }
      res.status(200).json({
        success: true,
        count: results.length,
        results,
        data: results,
      });
      return;
    }

    // Case 3: Single article object
    const result = await publishSingleArticle(body, req);

    res.status(result.isUpdate ? 200 : 201).json({
      success: true,
      message: result.isUpdate ? 'Article updated successfully (idempotent)' : 'Article published successfully',
      data: result,
    });
  })
);

// POST /ai/publish/batch — Dedicated Batch endpoint
router.post(
  '/publish/batch',
  apiKeyMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const body = req.body;
    const articles = Array.isArray(body) ? body : body.articles;

    if (!articles || !Array.isArray(articles)) {
      throw createError('Request body must be an array of articles or contain an "articles" array field', 400);
    }

    const results = [];
    for (const item of articles) {
      results.push(await publishSingleArticle(item, req));
    }

    res.status(200).json({
      success: true,
      count: results.length,
      results,
      data: results,
    });
  })
);

// POST /ai/publish-form — Zero-JS Form fallback handler
router.post(
  '/publish-form',
  apiKeyMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const result = await publishSingleArticle(req.body, req);

    // If client requested JSON, respond with JSON
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      res.status(201).json({ success: true, data: result });
      return;
    }

    // Otherwise redirect to the published article or send a confirmation HTML page
    res.redirect(result.url);
  })
);

// PATCH /ai/articles/:id — Update existing article
router.patch(
  '/articles/:id',
  apiKeyMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const article = await Article.findOne({ _id: req.params.id, deletedAt: null });
    if (!article) throw createError('Article not found', 404);

    const data = req.body;
    if (data.content) data.readingTime = calculateReadingTime(data.content);
    if (data.tags) {
      const normalized = normalizeTagsInput(data.tags);
      data.tagIds = await resolveOrCreateTags(normalized);
      delete data.tags;
    }
    if (data.references) {
      data.references = normalizeReferencesInput(data.references);
    }
    data.updatedAt = new Date();

    const updated = await Article.findByIdAndUpdate(
      req.params.id,
      { $set: data },
      { new: true }
    );

    await logActivity({
      action: 'article.updated',
      entityType: 'article',
      entityId: article._id as Types.ObjectId,
      entityTitle: updated?.title || article.title,
      actor: data.author || article.author,
    });

    res.json({
      success: true,
      data: {
        id: updated?._id,
        title: updated?.title,
        slug: updated?.slug,
        url: `/articles/${updated?.slug}`,
        fullUrl: getFullUrl(req, `/articles/${updated?.slug}`),
      },
    });
  })
);

// GET /ai/recent-articles — Fetch recent articles
router.get(
  '/recent-articles',
  asyncHandler(async (req: Request, res: Response) => {
    const limit = Math.min(50, Math.max(1, parseInt((req.query.limit as string) || '10', 10)));
    const articles = await Article.find({ deletedAt: null, status: 'published' })
      .sort({ publishedAt: -1 })
      .limit(limit)
      .select('title slug description author publishedAt contentType categoryId')
      .populate('categoryId', 'name slug')
      .lean();

    res.json({
      success: true,
      data: articles.map((a) => ({
        id: a._id,
        title: a.title,
        slug: a.slug,
        description: a.description,
        author: a.author,
        contentType: a.contentType,
        category: (a.categoryId as any)?.name || 'General',
        publishedAt: a.publishedAt,
        url: `/articles/${a.slug}`,
        fullUrl: getFullUrl(req, `/articles/${a.slug}`),
      })),
    });
  })
);

export default router;
