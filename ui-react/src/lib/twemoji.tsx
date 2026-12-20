import { useState, type ReactNode } from "react";

export const TWEMOJI_BASE = "https://magicplus-assets.iptron.xyz/twemoji";

const UFE0F = /\uFE0F/g;
const U200D = "\u200D";

/**
 * Convertit une séquence Unicode en nom de fichier SVG Twemoji (identique à Discord).
 * Retire U+FE0F (VS16) sauf si la séquence contient un ZWJ (U+200D).
 */
export function toTwemojiCodePoint(unicode: string): string {
  const clean = unicode.indexOf(U200D) < 0 ? unicode.replace(UFE0F, "") : unicode;
  const parts: string[] = [];
  for (let i = 0; i < clean.length; ) {
    const cp = clean.codePointAt(i);
    if (cp === undefined) break;
    parts.push(cp.toString(16));
    i += cp > 0xffff ? 2 : 1;
  }
  return parts.join("-");
}

export function twemojiUrl(unicode: string): string {
  return `${TWEMOJI_BASE}/${toTwemojiCodePoint(unicode)}.svg?v=17.0.2`;
}

export function TwemojiImage({
  emoji,
  size = 20,
  alt,
  className = "",
  lazy = true,
}: {
  emoji: string;
  size?: number;
  alt?: string;
  className?: string;
  lazy?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <span
        className={`inline-flex items-center justify-center leading-none ${className}`}
        style={{ width: size, height: size, fontSize: Math.round(size * 0.85) }}
        aria-label={alt ?? emoji}
      >
        {emoji}
      </span>
    );
  }

  return (
    <img
      src={twemojiUrl(emoji)}
      alt={alt ?? emoji}
      width={size}
      height={size}
      loading={lazy ? "lazy" : "eager"}
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
      className={`inline-block shrink-0 select-none object-contain ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

// Détecte les séquences émoji Unicode (drapeaux, keycaps, modificateurs de peau, ZWJ, pictographes).
const EMOJI_SEQ_SOURCE =
  "(\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?)*)";

/**
 * Remplace les émojis Unicode d'une chaîne texte par leurs équivalents Twemoji (Discord).
 */
export function renderTextWithTwemoji(
  text: string,
  keyPrefix: string,
  size = 16
): ReactNode[] {
  if (!text) return [];
  const re = new RegExp(EMOJI_SEQ_SOURCE, "gu");
  const out: ReactNode[] = [];
  let last = 0;
  let idx = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      out.push(text.slice(last, match.index));
    }
    const token = match[0];
    // Ignore les chiffres simples sans modificateur keycap.
    if (/^[0-9#*]$/.test(token)) {
      out.push(token);
    } else {
      out.push(
        <TwemojiImage
          key={`${keyPrefix}-em-${idx++}`}
          emoji={token}
          size={size}
          lazy={false}
          className="mx-[0.06em] -mt-[0.14em] align-middle"
        />
      );
    }
    last = match.index + token.length;
    if (token.length === 0) break;
  }

  if (last < text.length) {
    out.push(text.slice(last));
  }
  return out;
}
