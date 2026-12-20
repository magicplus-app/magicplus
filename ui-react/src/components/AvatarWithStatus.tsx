import { Avatar, Badge } from "@heroui/react";
import type { PresenceKind } from "../lib/types";
import { MagicPlusLogo } from "./MagicPlusLogo";

/**
 * Les 4 couleurs de marque MagicPlus (bleu, rouge, vert, jaune),
 * reprises exactement depuis les tokens CSS `--mp-brand`, `--mp-danger`,
 * `--mp-lan` et `--mp-warning`.
 */
export const BRAND_AVATAR_TONES = [
  "bg-[#4462f5] text-white", // Bleu de marque (--mp-brand)
  "bg-[#9f3e3e] text-white", // Rouge (--mp-danger)
  "bg-[#3e9f67] text-white", // Vert (--mp-lan)
  "bg-[#db9647] text-white", // Jaune (--mp-warning)
] as const;

export function brandAvatarToneFor(seed: string): string {
  const normalized = seed.trim().toLowerCase() || "magicplus";
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return BRAND_AVATAR_TONES[(hash >>> 0) % BRAND_AVATAR_TONES.length];
}

export function presenceLabel(presence: PresenceKind | "offline"): string {
  switch (presence) {
    case "online":
      return "En ligne";
    case "idle":
      return "Inactif";
    case "busy":
      return "Occupé";
    case "dnd":
      return "Ne pas déranger";
    case "invisible":
    case "offline":
    default:
      return "Hors ligne";
  }
}

export function presenceColor(presence: PresenceKind | "offline"): "success" | "warning" | "danger" | "accent" | "default" {
  switch (presence) {
    case "online":
      return "success";
    case "idle":
      return "warning";
    case "busy":
      return "accent";
    case "dnd":
      return "danger";
    default:
      return "default";
  }
}

export function presenceDotClass(presence: PresenceKind | "offline"): string {
  switch (presence) {
    case "online":
      return "bg-[var(--mp-lan)]";
    case "idle":
      return "bg-[var(--mp-warning)]";
    case "busy":
      return "bg-[var(--mp-busy)]";
    case "dnd":
      return "bg-[var(--mp-danger)]";
    default:
      return "bg-[var(--mp-muted)]";
  }
}

export function AvatarWithStatus({
  name,
  initials: _initials,
  src,
  size = "md",
  showStatus = false,
  online = false,
  presence,
  ringColor = "var(--mp-canvas)",
}: {
  name: string;
  initials: string;
  src?: string | null;
  size?: "sm" | "md" | "lg";
  showStatus?: boolean;
  online?: boolean;
  presence?: PresenceKind;
  ringColor?: string;
}) {
  const effective: PresenceKind | "offline" = presence ?? (online ? "online" : "offline");
  const logoSize = size === "lg" ? 23 : size === "md" ? 19 : 15;
  const avatar = (
    <Avatar size={size} className="shrink-0 rounded-full">
      {src ? <Avatar.Image src={src} alt={name} className="rounded-full object-cover" /> : null}
      <Avatar.Fallback className={`rounded-full ${brandAvatarToneFor(name)}`}>
        <MagicPlusLogo size={logoSize} />
      </Avatar.Fallback>
    </Avatar>
  );

  if (!showStatus) return avatar;

  const dotSize =
    size === "lg" ? "h-3.5 w-3.5" : size === "md" ? "h-3 w-3" : "h-2.5 w-2.5";

  return (
    <Badge.Anchor className="shrink-0">
      {avatar}
      <Badge
        placement="bottom-right"
        size="sm"
        color={presenceColor(effective)}
        className={`${dotSize} min-h-0 min-w-0 rounded-full border-2 p-0 ${presenceDotClass(effective)}`}
        style={{ borderColor: ringColor }}
        title={presenceLabel(effective)}
        aria-label={presenceLabel(effective)}
      />
    </Badge.Anchor>
  );
}
