# What changed, and how to apply it

This bundle mirrors `shad-ct/knowledge-hub`'s folder structure. Copy each
file over the matching path in your repo (overwriting it), then commit.

## Files in this bundle

```
AI_MCP_GUIDE.md                        REWRITTEN — full guide for Gemini/any MCP client
.env.example                           updated — documents the new MCP endpoint & its optional key
server/package.json                    added @modelcontextprotocol/sdk dependency
server/src/index.ts                    mounts the new remote MCP router at /mcp, widens CORS headers
server/src/mcp/mcpServer.ts            NEW — the remote (Streamable HTTP) MCP server itself
server/src/utils/tagSuggester.ts       NEW — derives real tags from an article's own text
server/src/routes/ai.ts                fixed — category always resolves, tags auto-suggested, /ai/taxonomy added
server/src/routes/tags.ts              added full CRUD (create + rename) for tags
server/src/routes/library.ts           fixed — category/topic filters actually match now (were broken/no-ops)
client/src/lib/api.ts                  library filters + tag CRUD added
client/src/components/ArticleRow.tsx   shows category + tag chips on every article row
client/src/pages/Library.tsx           REWRITTEN — filters now hit the server, not just the current page
```

## Why each change was needed

### 1. MCP wasn't reachable by Gemini at all
The existing `knowledge-hub-mcp.js` only speaks **stdio** — it has to be
spawned as a local subprocess, which is how Claude Desktop-style configs
work. Gemini's "Connect to MCP server" box wants a plain **HTTPS URL** it
calls directly. `server/src/mcp/mcpServer.ts` adds that: a Streamable HTTP
MCP server mounted at `/mcp` on your existing Express app. Nothing new to
deploy or run — once you redeploy the server, `https://<your-domain>/mcp`
works as the connection URL. The old `knowledge-hub-mcp.js` is untouched
and still works for stdio-based clients.

### 2. "No passwords, open CRUD"
This was already the REST API's default (`REQUIRE_API_KEY` unset).
The new MCP endpoint carries the same default: every tool (including the
full create/read/update/delete set on articles, topics, categories, and
tags) works with zero credentials. An optional `KNOWLEDGE_HUB_MCP_KEY` env
var exists only if you ever want to lock this one endpoint down later.

### 3. AI-published articles were missing real categories/tags
Root cause: the publish tool's schema made `category`/`tags` optional with
no guidance, never showed the calling agent what already existed, and the
server saved whatever (or nothing) was sent — including fully blank.
Fixed in three places:
- `kh_get_taxonomy` (new tool) lets an agent see existing categories,
  topics (with curated keywords), and tags *before* publishing.
- `server/src/routes/ai.ts` and `mcpServer.ts` now always resolve a real
  category (`Uncategorized` instead of `null` when none is given).
- `server/src/utils/tagSuggester.ts` (new) derives real tags from the
  article's own title/description/content when none are supplied, so
  nothing is published untagged. The publish response reports
  `appliedCategory` / `appliedTags` so you can verify what landed.

### 4. The Library (bookmarks) section was broken
`server/src/routes/library.ts` accepted `category` and `topic` query
params but:
- filtered on `categoryId.slug`, which can never match because
  `categoryId` is a plain ObjectId reference, not an embedded document —
  so category filtering silently returned nothing.
- never applied the `topic` param to the query at all.

The frontend (`Library.tsx`) compensated by filtering client-side, but
only across whatever single page of bookmarks the server had already
returned — so filters looked like they "mostly didn't work" and totals/
pagination were wrong under any filter. Both ends are fixed: the backend
resolves category/topic to real ObjectIds and applies them in the DB
query; the frontend now sends them as real query params and trusts the
server's pagination.

### 5. Tags/category were invisible in the UI
`ArticleRow.tsx` (used by both the Library page and the main Articles
catalog) never rendered an article's category or tags at all — so even a
correctly-tagged article looked identical to an untagged one. It now shows
a category badge, the primary topic, and up to 3 tag chips per row.

## Apply steps

1. Copy every file above into the matching path in your clone of the repo.
2. `cd server && npm install` (pulls in `@modelcontextprotocol/sdk`).
3. `npm run build` (root `build` script, or `build:server` / `build:client`
   individually).
4. Redeploy (Railway will pick this up automatically on push).
5. Confirm `/health` now reports an `mcp` block, and `/mcp` responds to a
   POST with a JSON-RPC `tools/list` request.
6. Point Gemini's "Connect to MCP server" box at
   `https://<your-domain>/mcp` — see `AI_MCP_GUIDE.md` for the full
   walkthrough.
