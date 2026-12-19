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

export function AvatarWithStatus({
  name,
  initials,
  src,
  size = "md",
  showStatus = false,
  online = false,
  presence,
}: {
  name: string;
  initials: string;
  src?: string | null;
  size?: "sm" | "md" | "lg";
  showStatus?: boolean;
  online?: boolean;
  presence?: PresenceKind;
}) {
  const effective: PresenceKind | "offline" = presence ?? (online ? "online" : "offline");
  const avatar = (
    <Avatar size={size} className="shrink-0">
      {src ? <Avatar.Image src={src} alt={name} /> : null}
      <Avatar.Fallback className={`font-semibold text-[11px] ${toneFor(name)}`}>
        {initials.slice(0, 2).toUpperCase()}
      </Avatar.Fallback>
    </Avatar>
  );

  if (!showStatus) return avatar;

  return (
    <Badge.Anchor className="shrink-0">
      {avatar}
      <Badge
        color={presenceColor(effective)}
        placement="bottom-right"
        size="sm"
        className="ring-2 ring-[var(--mp-canvas)]"
      />
    </Badge.Anchor>
  );
}
