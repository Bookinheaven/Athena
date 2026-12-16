/**
 * Converts TipTap HTML note content to searchable plain text while skipping
 * embedded base64 / data URI image payloads so search never scans or matches
 * image binary encodings.
 */
export function extractPlainTextFromNoteHtml(html = "") {
  if (!html || typeof html !== "string") return "";

  const withoutDataUris = html.replace(
    /\bsrc\s*=\s*(?:"data:[^"]*"|'data:[^']*'|data:[^\s>]*)/gi,
    ""
  );

  return withoutDataUris
    .replace(/<[^>]*>?/gm, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Incrementally maintains a Map<noteId, { title, content, preview, titleLower, searchLower }>
 * keyed on each note's actual title & HTML content strings so edits invalidate
 * immediately without stripping unchanged notes on keystrokes or selection changes.
 */
export function buildNoteSearchIndex(notes = [], cacheRef) {
  const prevCache = cacheRef?.current instanceof Map ? cacheRef.current : new Map();
  const nextCache = new Map();

  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    if (!note) continue;
    const rawId = note._id || note.id;
    const key = rawId ? String(rawId) : `idx-${i}`;
    const title = typeof note.title === "string" ? note.title : "";
    const content = typeof note.content === "string" ? note.content : "";

    const existing = prevCache.get(key);
    if (existing && existing.title === title && existing.content === content) {
      nextCache.set(key, existing);
      continue;
    }

    const preview = extractPlainTextFromNoteHtml(content);
    nextCache.set(key, {
      title,
      content,
      preview,
      titleLower: title.toLowerCase(),
      searchLower: preview.toLowerCase(),
    });
  }

  if (cacheRef) {
    cacheRef.current = nextCache;
  }
  return nextCache;
}
