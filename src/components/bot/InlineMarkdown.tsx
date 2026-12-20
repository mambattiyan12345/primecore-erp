"use client";

import React from "react";
import { parseInlineMarkdown } from "@/lib/bot/inline-markdown";

/**
 * Safely renders inline markdown (`**bold**`, `*italic*`, `` `code` ``) as React elements.
 * Never uses `dangerouslySetInnerHTML`, so all text content remains strictly React-escaped.
 */
export function InlineMarkdown({ text }: { text: string }) {
  const tokens = parseInlineMarkdown(text);
  if (tokens.length === 0) return null;

  return (
    <>
      {tokens.map((tok, idx) => {
        if (tok.type === "bold") {
          return (
            <strong key={idx} className="font-semibold text-foreground">
              {tok.text}
            </strong>
          );
        }
        if (tok.type === "italic") {
          return (
            <em key={idx} className="italic">
              {tok.text}
            </em>
          );
        }
        if (tok.type === "code") {
          return (
            <code
              key={idx}
              className="rounded border border-border/60 bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground"
            >
              {tok.text}
            </code>
          );
        }
        return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
      })}
    </>
  );
}
