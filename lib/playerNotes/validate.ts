import {
  ABOUT_MAX_URLS,
  aboutTextByteLength,
  type AboutTextValidationResult,
} from '../aboutText.js';

export const PLAYER_NOTE_MAX_BYTES = 2000;

const HTML_TAG_RE = /<[a-z]/i;
const DISALLOWED_CONTROL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const MARKDOWN_LINK_URL_RE = /\[[^\]]*\]\(([^)]+)\)/g;

function countUrls(text: string): number {
  const urls = new Set<string>();
  const httpMatches = text.match(/https?:\/\/[^\s)]+/gi) ?? [];
  for (const match of httpMatches) {
    urls.add(match);
  }
  for (const match of text.matchAll(MARKDOWN_LINK_URL_RE)) {
    const target = match[1]?.trim();
    if (target && /^https?:\/\//i.test(target)) {
      urls.add(target);
    }
  }
  return urls.size;
}

export function validatePrivateMarkdownNote(value: unknown): AboutTextValidationResult {
  if (typeof value !== 'string') {
    return { ok: false, message: 'Note must be a string.' };
  }

  if (DISALLOWED_CONTROL_RE.test(value)) {
    return { ok: false, message: 'Note contains disallowed control characters.' };
  }

  if (HTML_TAG_RE.test(value)) {
    return { ok: false, message: 'HTML is not allowed. Use Markdown instead.' };
  }

  if (aboutTextByteLength(value) > PLAYER_NOTE_MAX_BYTES) {
    return {
      ok: false,
      message: `Note exceeds the ${PLAYER_NOTE_MAX_BYTES} byte limit.`,
    };
  }

  if (countUrls(value) > ABOUT_MAX_URLS) {
    return { ok: false, message: `Note may contain at most ${ABOUT_MAX_URLS} links.` };
  }

  return { ok: true, text: value };
}