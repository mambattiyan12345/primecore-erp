export type InlineMarkdownToken =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "code"; text: string };

// Safe linear tokenizer for inline markdown (`code`, **bold**, *italic*) with zero HTML parsing.
// Ordering ensures backtick code spans take precedence so underscores/asterisks inside code stay literal,
// and single-asterisk italic requires non-whitespace boundaries so expressions like `2 * 3 * 4` stay literal.
const INLINE_MD_RE =
  /`([^`\n]+)`|\*\*([^*\s](?:(?:(?!\*\*)[^\n])*?[^*\s])?)\*\*|\*([^*\s](?:[^*\n]*?[^*\s])?)\*/g;

export function parseInlineMarkdown(input: string): InlineMarkdownToken[] {
  if (!input) return [];

  const tokens: InlineMarkdownToken[] = [];
  let lastIndex = 0;
  INLINE_MD_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INLINE_MD_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: input.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined) {
      tokens.push({ type: "code", text: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ type: "bold", text: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ type: "italic", text: match[3] });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: "text", text: input.slice(lastIndex) });
  }

  return tokens;
}
