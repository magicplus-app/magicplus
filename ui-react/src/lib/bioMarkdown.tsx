import type { ReactNode } from "react";
import { renderTextWithTwemoji } from "./twemoji";

function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed)) return trimmed;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(trimmed)) return trimmed;
  return null;
}

const INLINE_SOURCE =
  "(`[^`\\n]+`|\\*\\*\\*[^*\\n]+\\*\\*\\*|\\*\\*[^*\\n]+\\*\\*|~~[^~\\n]+~~|\\[[^\\]\\n]+\\]\\([^)\\s]+\\)|\\*[^*\\n]+\\*|_[^_\\n]+_)";

const MAX_INLINE_DEPTH = 4;

function renderInline(line: string, keyPrefix: string, depth = 0): ReactNode[] {
  if (!line || depth >= MAX_INLINE_DEPTH) {
    return line ? [line] : [];
  }

  // Instance locale obligatoire : une RegExp globale (/g) partagée entre appels
  // récursifs réinitialise `lastIndex = 0` et provoque une boucle infinie.
  const re = new RegExp(INLINE_SOURCE, "g");
  const out: ReactNode[] = [];
  let last = 0;
  let idx = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(line)) !== null) {
    if (match.index > last) {
      out.push(...renderTextWithTwemoji(line.slice(last, match.index), `${keyPrefix}-t-${idx++}`));
    }
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      out.push(
        <code
          key={key}
          className="rounded bg-black/8 px-1 py-0.5 font-mono text-[11.5px] text-[var(--mp-ink)] dark:bg-white/10"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("***") && token.endsWith("***") && token.length > 6) {
      out.push(
        <strong key={key} className="font-semibold text-[var(--mp-ink)]">
          <em className="italic">{renderInline(token.slice(3, -3), key, depth + 1)}</em>
        </strong>
      );
    } else if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      out.push(
        <strong key={key} className="font-semibold text-[var(--mp-ink)]">
          {renderInline(token.slice(2, -2), key, depth + 1)}
        </strong>
      );
    } else if (token.startsWith("~~") && token.endsWith("~~") && token.length > 4) {
      out.push(
        <del key={key} className="opacity-70">
          {renderInline(token.slice(2, -2), key, depth + 1)}
        </del>
      );
    } else if (token.startsWith("[")) {
      const sep = token.indexOf("](");
      const label = token.slice(1, sep);
      const href = safeHref(token.slice(sep + 2, -1));
      if (href) {
        out.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--mp-signal)] underline decoration-[var(--mp-signal)]/40 underline-offset-2 transition-colors hover:decoration-[var(--mp-signal)]"
          >
            {renderTextWithTwemoji(label, `${key}-a`)}
          </a>
        );
      } else {
        out.push(...renderTextWithTwemoji(token, `${key}-raw`));
      }
    } else if (
      ((token.startsWith("*") && token.endsWith("*")) ||
        (token.startsWith("_") && token.endsWith("_"))) &&
      token.length > 2
    ) {
      out.push(
        <em key={key} className="italic">
          {renderInline(token.slice(1, -1), key, depth + 1)}
        </em>
      );
    } else {
      out.push(...renderTextWithTwemoji(token, `${key}-raw`));
    }

    last = match.index + token.length;
    if (token.length === 0) break;
  }

  if (last < line.length) {
    out.push(...renderTextWithTwemoji(line.slice(last), `${keyPrefix}-end`));
  }
  return out;
}

/**
 * Rendu Markdown léger et 100 % sûr (sans `dangerouslySetInnerHTML`) pour les bios de profil.
 * Prend en charge : **gras**, *italique*, _italique_, ~~barré~~, `code`, [liens](https://...),
 * et listes à puces (`- ` / `* `).
 */
export function BioMarkdown({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let paraLines: string[] = [];

  const flushList = (idx: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`ul-${idx}`} className="list-disc space-y-0.5 pl-4">
        {listItems.map((item, i) => (
          <li key={i}>{renderInline(item, `li-${idx}-${i}`)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  const flushPara = (idx: number) => {
    if (paraLines.length === 0) return;
    blocks.push(
      <p key={`p-${idx}`} className="whitespace-pre-wrap">
        {paraLines.map((line, i) => (
          <span key={i}>
            {i > 0 && <br />}
            {renderInline(line, `p-${idx}-${i}`)}
          </span>
        ))}
      </p>
    );
    paraLines = [];
  };

  lines.forEach((rawLine, idx) => {
    const bullet = rawLine.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) {
      flushPara(idx);
      listItems.push(bullet[1]);
    } else if (rawLine.trim() === "") {
      flushList(idx);
      flushPara(idx);
    } else {
      flushList(idx);
      paraLines.push(rawLine);
    }
  });
  flushList(lines.length);
  flushPara(lines.length);

  return (
    <div
      className={`space-y-1.5 break-words text-[13px] leading-[1.52] text-[var(--mp-ink)]/90 [text-wrap:pretty] ${className}`}
    >
      {blocks}
    </div>
  );
}
