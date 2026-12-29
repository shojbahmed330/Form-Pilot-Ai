import type { ReactNode } from "react";

type Block =
  | { type: "paragraph"; text: string }
  | { type: "bullet"; text: string }
  | { type: "ordered"; text: string; marker: string }
  | { type: "code"; lines: string[] };

function trimTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = "";
  while (url.length > 0 && /[.,;:!?)\]]$/.test(url)) {
    trailing = `${url.slice(-1)}${trailing}`;
    url = url.slice(0, -1);
  }
  return { url, trailing };
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s<>"']+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = null;
  let tokenIndex = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${tokenIndex}`;
    tokenIndex += 1;
    if (token.startsWith("**")) {
      parts.push(
        <strong key={key} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`")) {
      parts.push(
        <code
          key={key}
          className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      const { url, trailing } = trimTrailingPunctuation(token);
      if (url.length > 0) {
        parts.push(
          <a
            key={key}
            href={url}
            target="_blank"
            rel="noreferrer noopener"
            className="break-all font-medium text-blue-700 underline decoration-blue-300 underline-offset-2 transition hover:text-blue-800"
          >
            {url}
          </a>,
        );
      }
      if (trailing.length > 0) parts.push(trailing);
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let codeLines: string[] | null = null;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (codeLines === null) {
        codeLines = [];
      } else {
        blocks.push({ type: "code", lines: codeLines });
        codeLines = null;
      }
      continue;
    }
    if (codeLines !== null) {
      codeLines.push(line);
      continue;
    }
    if (line.trim().length === 0) {
      blocks.push({ type: "paragraph", text: "" });
      continue;
    }
    const bullet = /^\s*(?:•|-|\*)\s+(.*)$/.exec(line);
    if (bullet !== null) {
      blocks.push({ type: "bullet", text: bullet[1] ?? "" });
      continue;
    }
    const ordered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    if (ordered !== null) {
      blocks.push({ type: "ordered", text: ordered[2] ?? "", marker: `${ordered[1]}.` });
      continue;
    }
    blocks.push({ type: "paragraph", text: line });
  }
  if (codeLines !== null) blocks.push({ type: "code", lines: codeLines });
  return blocks;
}

export function ChatMarkdown({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="space-y-1.5">
      {blocks.map((block, index) => {
        const key = `block-${index}`;
        if (block.type === "code") {
          return (
            <pre
              key={key}
              className="chat-scroll overflow-x-auto rounded-xl bg-slate-900 p-3 text-[11.5px] leading-5 text-slate-100"
            >
              <code>{block.lines.join("\n")}</code>
            </pre>
          );
        }
        if (block.type === "paragraph") {
          if (block.text.length === 0) return <div key={key} className="h-1" />;
          return <p key={key}>{renderInline(block.text, key)}</p>;
        }
        if (block.type === "bullet") {
          return (
            <div key={key} className="flex gap-2">
              <span
                aria-hidden="true"
                className="mt-[0.6rem] h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400"
              />
              <span className="min-w-0 flex-1">{renderInline(block.text, key)}</span>
            </div>
          );
        }
        return (
          <div key={key} className="flex gap-2">
            <span className="shrink-0 text-slate-500 tabular-nums">{block.marker}</span>
            <span className="min-w-0 flex-1">{renderInline(block.text, key)}</span>
          </div>
        );
      })}
    </div>
  );
}
