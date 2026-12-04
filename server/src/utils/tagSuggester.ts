/**
 * Tag Suggester
 *
 * Fallback tag derivation used when a publisher (human or AI agent) submits
 * an article without tags, or without enough of them. Produces tags that
 * are actually related to the article instead of leaving it untagged.
 *
 * Strategy:
 *   1. Always include the resolved topic name and category name as tags
 *      (they are already relevant by definition).
 *   2. Pull keywords out of the title + description with simple frequency
 *      scoring, filtered against a stopword list.
 *   3. Merge with the topic's own `keywords` / `suggestedTags` if a Topic
 *      document is supplied, since a curator already told us what belongs.
 *   4. De-duplicate, normalize, and cap at `maxTags`.
 *
 * This is intentionally simple (no external NLP dependency) so it has zero
 * extra cost or latency on the publish path.
 */

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'of', 'in', 'on', 'at', 'to', 'for',
  'with', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'this', 'that', 'these', 'those', 'it', 'its', 'into', 'about',
  'over', 'under', 'between', 'through', 'during', 'before', 'after',
  'above', 'below', 'up', 'down', 'out', 'off', 'again', 'further', 'then',
  'once', 'here', 'there', 'when', 'where', 'why', 'how', 'all', 'any',
  'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no',
  'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 'can',
  'will', 'just', 'should', 'now', 'we', 'you', 'your', 'our', 'their',
  'what', 'which', 'who', 'whom', 'has', 'have', 'had', 'do', 'does', 'did',
  'article', 'research', 'note', 'study', 'studies', 'overview', 'guide',
]);

function extractKeywords(text: string, limit: number): string[] {
  const freq = new Map<string, number>();
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  for (const word of words) {
    if (word.length < 4 || STOPWORDS.has(word)) continue;
    freq.set(word, (freq.get(word) || 0) + 1);
  }

  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word]) => word);
}

export interface SuggestTagsInput {
  title: string;
  description?: string;
  content?: string;
  topicName?: string | null;
  categoryName?: string | null;
  topicKeywords?: string[];
  topicSuggestedTags?: string[];
  maxTags?: number;
}

/**
 * Derives a set of relevant tags for an article from its own text and the
 * taxonomy it is attached to. Always returns at least one tag when any
 * input text is provided.
 */
export function suggestTagsFromText(input: SuggestTagsInput): string[] {
  const maxTags = input.maxTags ?? 6;
  const tags = new Set<string>();

  if (input.categoryName) {
    tags.add(input.categoryName.trim().toLowerCase());
  }
  if (input.topicName) {
    tags.add(input.topicName.trim().toLowerCase());
  }

  for (const kw of input.topicSuggestedTags || []) {
    if (tags.size >= maxTags) break;
    if (kw) tags.add(kw.trim().toLowerCase());
  }
  for (const kw of input.topicKeywords || []) {
    if (tags.size >= maxTags) break;
    if (kw) tags.add(kw.trim().toLowerCase());
  }

  const remaining = Math.max(0, maxTags - tags.size);
  if (remaining > 0) {
    const sourceText = [input.title, input.description, (input.content || '').slice(0, 800)]
      .filter(Boolean)
      .join(' ');
    for (const kw of extractKeywords(sourceText, remaining + 3)) {
      if (tags.size >= maxTags) break;
      tags.add(kw);
    }
  }

  return Array.from(tags).slice(0, maxTags);
}
