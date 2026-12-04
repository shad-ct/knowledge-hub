# Knowledge Hub — MCP Guide

This document explains how to connect **any** MCP client — Google Gemini,
Claude.ai, Claude Desktop, or your own agent — to Knowledge Hub, what every
tool does, and how to make an AI agent actually tag and categorize articles
correctly instead of publishing them blank.

There are **two** ways to talk to Knowledge Hub over MCP. Almost everyone
wants the first one.

## Current production instance

- Web app: <https://adel.tharavad.xyz/>
- Remote MCP endpoint: <https://adel.tharavad.xyz/mcp>
- REST API base: <https://adel.tharavad.xyz/api/v1>
- Health check: <https://adel.tharavad.xyz/health>

The production frontend and API share this host. Its data is stored in
MongoDB Atlas. Do not put database credentials or other secrets in this
guide or in agent prompts.

| | Remote (HTTP) | Local (stdio) |
|---|---|---|
| Works with | Gemini, Claude.ai custom connectors, any "paste a URL" MCP client | Claude Desktop, Cursor, other clients that *run* a local process |
| You need to run anything yourself | No | Yes — Node.js installed locally |
| Setup | Paste a URL | Add a JSON block to a config file |
| Endpoint | `POST https://adel.tharavad.xyz/mcp` | `node knowledge-hub-mcp.js` (repo root) |

Both expose the **same tools** and talk to the same Knowledge Hub data.
This guide focuses on the remote one since that's what Gemini needs; the
local stdio script (`knowledge-hub-mcp.js`) still works unchanged for
clients that require it — see [Local (stdio) setup](#local-stdio-setup) at
the end.

---

## 1. Connect Gemini to Knowledge Hub

Gemini's "Connect to MCP server" dialog (Settings → Connected apps → Custom
connections) asks for exactly one thing: an **MCP server URL**. Use:

```
https://adel.tharavad.xyz/mcp
```

For local development, the MCP endpoint is `http://localhost:3001/mcp`.

Steps:

1. Deploy or run the Knowledge Hub server (this repo's `server/`). It
   already serves the MCP endpoint at `/mcp` — there is nothing extra to
   start.
2. In Gemini, open **Connect to MCP server** and paste the URL above.
3. Gemini will show a warning that it hasn't reviewed this custom
   connection — that's expected for any self-hosted MCP server, including
   this one. Confirm you trust it (it's your own deployment) and connect.
4. **No API key, username, or password is needed.** Every tool below works
   with zero authentication by default — see [Authentication](#authentication-optional)
   if you ever want to lock it down.
5. Once connected, ask Gemini to use a Knowledge Hub tool, e.g. *"Check
   Knowledge Hub's taxonomy, then publish an article about transformer
   attention mechanisms."* Gemini will call the tools itself.

That's it — no server to run, no process to keep alive on your machine.
The connector talks straight to your deployed backend over HTTPS.

---

## 2. Authentication (optional)

By default **every** tool is open — full create/read/update/delete on
articles, topics, categories, and tags, with no key required. This matches
the REST API's own default (`REQUIRE_API_KEY` unset / `false`).

If you ever want to require a shared secret for the MCP endpoint
specifically (without touching the rest of the site), set this on the
server:

```
KNOWLEDGE_HUB_MCP_KEY=some-long-random-string
```

Callers then need to send it as either:
- `X-API-Key: some-long-random-string`, or
- `Authorization: Bearer some-long-random-string`

Leave `KNOWLEDGE_HUB_MCP_KEY` unset (the default) for fully open CRUD —
most MCP clients, including Gemini's custom connector flow, don't support
adding custom auth headers anyway, so open access is what makes this
actually usable with them.

---

## 3. Why tagging used to go wrong — and the fix

Earlier versions of the publish tool happily accepted an article with no
`category` and no `tags` at all, and saved it exactly like that — invisible
to every category/tag filter in the UI, and indistinguishable from a
properly-organized article except by opening it. That's the bug behind
"the AI keeps adding articles without real tags/categories."

Three things fix it now:

1. **`kh_get_taxonomy`** — call this *before* publishing. It returns every
   existing category, every active topic (with its own `keywords` and
   `suggestedTags`), and every existing tag. An agent should reuse one of
   these whenever it fits, instead of inventing a new one-off category or
   tag per article.
2. **A category is never left blank.** If you don't pass one, the article
   is filed under `Uncategorized` rather than `null` — so it still shows up
   correctly in the category filter instead of disappearing from it.
3. **Tags are never left blank either.** If you don't pass `tags`, the
   server derives real ones itself from the article's own title,
   description, and content (plus the resolved topic's keywords), via
   `server/src/utils/tagSuggester.ts`. The publish response tells you
   exactly what was applied:

```json
{
  "id": "...",
  "title": "Attention Is All You Need, Revisited",
  "appliedCategory": "Machine Learning",
  "appliedTags": ["transformers", "attention", "deep-learning"],
  "tagsWereAutoSuggested": true
}
```

**Best practice for an agent publishing to Knowledge Hub:**

```
1. Call kh_get_taxonomy.
2. Pick an existing category and topic that fit the article, when one does.
3. Pick 2-5 existing tags that actually describe the subject, falling back
   to new ones only when nothing existing fits.
4. Call kh_publish_article with those category/topic/tags set explicitly.
5. Read appliedCategory / appliedTags in the response to confirm.
```

The auto-suggestion fallback exists so nothing is ever published
completely untagged — but an agent that explicitly passes relevant tags
will always do better than the generic keyword fallback.

---

## 4. Tool reference

All tools are available on both the remote (HTTP) and local (stdio)
servers.

### Discovery / read tools

| Tool | What it does |
|---|---|
| `kh_get_taxonomy` | **Call this before publishing.** Lists every category, active topic (with keywords/suggestedTags), and tag. |
| `kh_get_context` | Platform overview: stats, active topics, categories, recent articles. |
| `kh_get_topic_instructions` | Full writing instructions/guidelines/keywords for one topic (by slug or name). |
| `kh_get_recent_articles` | Recently published articles — use this to avoid duplicating existing content. |
| `kh_search_articles` | Full-text search across title/description/content. |

### Categories (full CRUD)

| Tool | What it does |
|---|---|
| `kh_list_categories` | List all categories with article counts. |
| `kh_create_category` | Create a category (idempotent by name/slug). |
| `kh_update_category` | Rename/redescribe/recolor a category by id or slug. |
| `kh_delete_category` | Delete a category by id or slug. |

### Topics (full CRUD)

| Tool | What it does |
|---|---|
| `kh_list_topics` | List topics, optionally filtered by status. |
| `kh_upsert_topic` | Create or update a topic (matched by name/slug) — name, description, instructions, keywords, suggestedTags, priority, status. |
| `kh_delete_topic` | Delete a topic by id or slug. |

### Tags (full CRUD)

| Tool | What it does |
|---|---|
| `kh_list_tags` | List all tags with article counts. |
| `kh_create_tag` | Create a tag directly (idempotent by normalized name). |
| `kh_update_tag` | Rename a tag's display name by id. |
| `kh_delete_tag` | Delete a tag by id (removed from every article that used it). |

### Articles (full CRUD)

| Tool | What it does |
|---|---|
| `kh_publish_article` | Publish a single article. See the field list below. |
| `kh_publish_batch` | Publish an array of articles in one call. |
| `kh_update_article` | Update any field of an existing article by id (title, description, content, category, tags, references, featuredImage, status). |
| `kh_delete_article` | Soft-delete an article by id (recoverable from the Trash page in the UI). |
| `kh_add_article_note` | Add a curator note/comment to an article. |
| `kh_get_article_notes` | List notes on an article. |

### `kh_publish_article` fields

| Field | Required | Notes |
|---|---|---|
| `title` | ✅ | |
| `description` | ✅ | 1–2 sentence summary. |
| `content` | ✅ | GitHub-flavored Markdown; KaTeX math with `$...$` / `$$...$$`. |
| `contentType` | | `article` (default), `research-note`, `observation`, `tutorial`, `explanation`, `experiment`, `reference`, `other`. |
| `topic` | | Prefer an existing one from `kh_get_taxonomy`; auto-created if new. |
| `category` | | Prefer an existing one; defaults to `Uncategorized` if omitted. |
| `tags` | | Prefer 2–5 existing/relevant tags; auto-derived from content if omitted. |
| `author` | | Defaults to `Gemini`. |
| `sourceUrl` | | Primary source/paper URL. |
| `featuredImage` | | Public HTTPS image URL. |
| `references` | | Array of citation/source URLs. |
| `status` | | `published` (default) or `draft`. |
| `allowDuplicate` | | Set `true` to force a new article even if the title/slug already exists (default: idempotent upsert). |

---

## 5. Local (stdio) setup

For MCP clients that spawn a local process (Claude Desktop, some IDE
plugins), use the stdio script at the repo root instead of the HTTP
endpoint. It talks to the same backend over the REST API — you still need
a deployed (or locally running) Knowledge Hub server; this script is just
a different transport.

```json
{
  "mcpServers": {
    "knowledge-hub": {
      "command": "node",
      "args": ["/absolute/path/to/knowledge-hub/knowledge-hub-mcp.js"],
      "env": {
        "KNOWLEDGE_HUB_URL": "https://adel.tharavad.xyz",
        "KNOWLEDGE_HUB_API_KEY": ""
      }
    }
  }
}
```

Leave `KNOWLEDGE_HUB_API_KEY` empty unless you've set `REQUIRE_API_KEY=true`
and an `API_WRITE_KEY` on the server.

---

## 6. Troubleshooting

- **Gemini shows "couldn't connect"** — double-check the URL ends in
  `/mcp` (not `/mcp/` with a trailing slash issue, and not `/api/v1/...`),
  and that the server is actually reachable over HTTPS from the public
  internet (a `localhost` URL only works for local-only MCP clients).
- **Tools list is empty** — confirm the server logs show
  `🔌 MCP (remote, HTTP): http://localhost:<port>/mcp` on startup; if not,
  the `/mcp` router failed to mount — check the server process' logs for a
  startup error (usually a missing `@modelcontextprotocol/sdk` dependency —
  make sure `server/package.json` includes it and `npm install` has been
  run inside `server/`).
- **"Unauthorized" errors** — you've set `KNOWLEDGE_HUB_MCP_KEY` on the
  server; either unset it for open access, or have your client send it via
  `X-API-Key` / `Authorization: Bearer`.
- **Articles come back without tags/category** — make sure you're on this
  version of `server/src/routes/ai.ts` / `server/src/mcp/mcpServer.ts`
  (both now resolve a category and derive tags automatically); and check
  `appliedCategory` / `appliedTags` in the publish response.
