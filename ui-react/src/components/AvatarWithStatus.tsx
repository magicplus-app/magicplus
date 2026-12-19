import { Avatar, Badge } from "@heroui/react";
import type { PresenceKind } from "../lib/types";

const AVATAR_TONES = [
  "bg-[#e8eefb] text-[#1d4ed8] dark:bg-[#1a2540] dark:text-[#7da6ff]",
  "bg-[#e7f5ee] text-[#15803d] dark:bg-[#14281d] dark:text-[#5ad17a]",
  "bg-[#f3edf9] text-[#6d28d9] dark:bg-[#241a33] dark:text-[#b794f4]",
  "bg-[#fdf1e6] text-[#b45309] dark:bg-[#2e1f12] dark:text-[#f6ad55]",
  "bg-[#fcebf0] text-[#be185d] dark:bg-[#2d1721] dark:text-[#f687b3]",
  "bg-[#e6f3f5] text-[#0e7490] dark:bg-[#14272c] dark:text-[#56c5d8]",
];

function toneFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

export function presenceColor(presence: PresenceKind | "offline"): "success" | "warning" | "danger" | "default" {
  switch (presence) {
    case "online":
      return "success";
    case "idle":
      return "warning";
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
    case "dnd":
      return "bg-[var(--mp-danger)]";
    default:
      return "bg-[var(--mp-muted)]";
  }
}

export function AvatarWithStatus({
  name,
  initials,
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
  const avatar = (
    <Avatar size={size} className="shrink-0 rounded-full">
      {src ? <Avatar.Image src={src} alt={name} className="rounded-full object-cover" /> : null}
      <Avatar.Fallback className={`rounded-full font-semibold text-[11px] ${toneFor(name)}`}>
        {initials.slice(0, 2).toUpperCase()}
      </Avatar.Fallback>
    </Avatar>
  );

  if (!showStatus) return avatar;

  const dotSize =
    size === "lg" ? "h-3.5 w-3.5" : size === "md" ? "h-3 w-3" : "h-2.5 w-2.5";

  return (
    <Badge.Anchor className="shrink-0">
      {avatar}
      <span
        aria-hidden="true"
        style={{ boxShadow: `0 0 0 2px ${ringColor}` }}
        className={`pointer-events-none absolute -bottom-0.5 -right-0.5 rounded-full ${dotSize} ${presenceDotClass(effective)}`}
      />
    </Badge.Anchor>
  );
}
