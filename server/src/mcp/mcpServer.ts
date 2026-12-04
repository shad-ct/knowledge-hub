import { Router } from 'express';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const router = Router();
const port = process.env.PORT || '3001';
const baseUrl = (process.env.KNOWLEDGE_HUB_URL || `http://127.0.0.1:${port}`).replace(/\/$/, '');

const tools = [
  {
    name: 'kh_get_context',
    description: 'Get Knowledge Hub overview, statistics, categories, and active topics.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'kh_get_topic_instructions',
    description: 'Get writing instructions and keywords for a topic.',
    inputSchema: {
      type: 'object',
      properties: { topicSlug: { type: 'string', description: 'Topic slug or name.' } },
      required: ['topicSlug'],
    },
  },
  {
    name: 'kh_get_recent_articles',
    description: 'Get recently published articles.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: 'Maximum number of articles.' } },
    },
  },
  {
    name: 'kh_publish_article',
    description: 'Publish an article to Knowledge Hub.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' }, description: { type: 'string' }, content: { type: 'string' },
        contentType: { type: 'string' }, topic: { type: 'string' }, category: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } }, author: { type: 'string' },
        sourceUrl: { type: 'string' }, featuredImage: { type: 'string' },
        references: { type: 'array', items: { type: 'string' } }, status: { type: 'string' },
      },
      required: ['title', 'description', 'content'],
    },
  },
  {
    name: 'kh_publish_batch',
    description: 'Publish multiple articles to Knowledge Hub.',
    inputSchema: {
      type: 'object',
      properties: {
        articles: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' }, description: { type: 'string' }, content: { type: 'string' },
              contentType: { type: 'string' }, topic: { type: 'string' }, category: { type: 'string' },
              tags: { type: 'array', items: { type: 'string' } }, author: { type: 'string' },
              sourceUrl: { type: 'string' }, featuredImage: { type: 'string' },
              references: { type: 'array', items: { type: 'string' } },
            },
            required: ['title', 'description', 'content'],
          },
        },
      },
      required: ['articles'],
    },
  },
  {
    name: 'kh_upsert_topic',
    description: 'Create or update a Knowledge Hub topic and its writing guidance.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' }, description: { type: 'string' }, instructions: { type: 'string' },
        keywords: { type: 'array', items: { type: 'string' } },
        suggestedTags: { type: 'array', items: { type: 'string' } }, priority: { type: 'string' },
      },
      required: ['name', 'description', 'instructions'],
    },
  },
  {
    name: 'kh_update_article',
    description: 'Update an existing article by its ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' },
        content: { type: 'string' }, featuredImage: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        references: { type: 'array', items: { type: 'string' } },
      },
      required: ['id'],
    },
  },
  {
    name: 'kh_add_article_note',
    description: 'Add a curator note to an article.',
    inputSchema: {
      type: 'object',
      properties: {
        articleId: { type: 'string' }, content: { type: 'string' }, author: { type: 'string' },
      },
      required: ['articleId', 'content'],
    },
  },
  {
    name: 'kh_get_article_notes',
    description: 'Get curator notes for an article.',
    inputSchema: {
      type: 'object', properties: { articleId: { type: 'string' } }, required: ['articleId'],
    },
  },
  {
    name: 'kh_search_articles',
    description: 'Search articles by title, description, or content.',
    inputSchema: {
      type: 'object', properties: { query: { type: 'string' } }, required: ['query'],
    },
  },
];

type ToolArgs = Record<string, any>;

async function apiRequest(path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const headers: Record<string, string> = {};
  const apiKey = process.env.API_WRITE_KEY;
  if (apiKey) headers['X-API-Key'] = apiKey;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(typeof payload === 'object' ? JSON.stringify(payload) : String(payload));
  }
  return payload;
}

async function callTool(name: string, args: ToolArgs): Promise<unknown> {
  switch (name) {
    case 'kh_get_context':
      return apiRequest('/api/v1/ai/context');
    case 'kh_get_topic_instructions':
      return apiRequest(`/api/v1/ai/topics/${encodeURIComponent(args.topicSlug)}/instructions`);
    case 'kh_get_recent_articles':
      return apiRequest(`/api/v1/ai/recent-articles?limit=${encodeURIComponent(args.limit || 10)}`);
    case 'kh_publish_article':
      return apiRequest('/api/v1/ai/publish', 'POST', { author: 'MCP Agent', status: 'published', ...args });
    case 'kh_publish_batch': {
      const articles = Array.isArray(args.articles) ? args.articles : [];
      const results = [];
      for (const article of articles) {
        results.push(await apiRequest('/api/v1/ai/publish', 'POST', {
          author: 'MCP Agent', status: 'published', ...article,
        }));
      }
      return { success: true, results };
    }
    case 'kh_upsert_topic':
      return apiRequest('/api/v1/ai/topics', 'POST', args);
    case 'kh_update_article': {
      const { id, ...updates } = args;
      return apiRequest(`/api/v1/ai/articles/${encodeURIComponent(id)}`, 'PATCH', updates);
    }
    case 'kh_add_article_note':
      return apiRequest(`/api/v1/articles/${encodeURIComponent(args.articleId)}/notes`, 'POST', {
        content: args.content, author: args.author || 'Curator',
      });
    case 'kh_get_article_notes':
      return apiRequest(`/api/v1/articles/${encodeURIComponent(args.articleId)}/notes`);
    case 'kh_search_articles':
      return apiRequest(`/api/v1/articles?search=${encodeURIComponent(args.query)}`);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

router.post('/', async (req, res, next) => {
  const server = new Server(
    { name: 'knowledge-hub', version: '3.0.0' },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools as any }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const result = await callTool(params.name, (params.arguments || {}) as ToolArgs);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
      };
    }
  });

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    next(error);
  }
});

router.get('/', (_req, res) => {
  res.status(405).set('Allow', 'POST').json({ error: 'MCP Streamable HTTP accepts POST requests.' });
});

router.delete('/', (_req, res) => {
  res.status(405).set('Allow', 'POST').json({ error: 'MCP sessions are stateless.' });
});

export const createMcpRouter = (): Router => router;
