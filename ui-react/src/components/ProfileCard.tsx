import type { ReactNode } from "react";
import { Avatar } from "@heroui/react";
import type { AccountInfo, PresenceKind, ServerProfile } from "../lib/types";
import { fontSpecFor, formatMemberSince } from "../lib/profileAssets";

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

export function StatusGlyph({ status, size = 12 }: { status: PresenceKind; size?: number }) {
  if (status === "online") {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
        <circle cx="6" cy="6" r="5.5" fill="var(--mp-lan)" />
      </svg>
    );
  }
  if (status === "idle") {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
        <path
          fill="var(--mp-warning)"
          d="M6.4 0.6A5.4 5.4 0 1 0 11.4 7.7A4.1 4.1 0 0 1 6.4 0.6Z"
        />
      </svg>
    );
  }
  if (status === "dnd") {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
        <circle cx="6" cy="6" r="5.5" fill="var(--mp-danger)" />
        <rect x="2.75" y="5" width="6.5" height="2" rx="1" fill="var(--overlay)" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
      <circle cx="6" cy="6" r="4.1" fill="none" stroke="var(--mp-muted)" strokeWidth="2.2" />
    </svg>
  );
}

export function ProfileCard({
  account,
  profile,
  initials,
  presence,
  showMeta = false,
  className = "",
  children,
}: {
  account: AccountInfo;
  profile: ServerProfile;
  initials: string;
  presence: PresenceKind;
  showMeta?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const font = fontSpecFor(profile.nameFont);
  const shownName = profile.displayName.trim() || account.displayName || account.username;
  const avatarSrc = profile.avatarUrl || account.avatarUrl;
  const isCustomTheme =
    profile.themePrimary.toLowerCase() !== "#1d1d1d" ||
    profile.themeAccent.toLowerCase() !== "#121212";
  const memberSince = showMeta ? formatMemberSince(profile.createdMs) : null;
  const ringBg = isCustomTheme
    ? `color-mix(in srgb, ${profile.themeAccent} 55%, var(--overlay))`
    : "var(--overlay)";

  return (
    <div
      data-profile-frame={profile.profileFrameId ?? undefined}
      data-profile-effect={profile.profileEffectId ?? undefined}
      className={`relative w-full overflow-hidden rounded-[12px] ${className}`}
      style={{
        background: isCustomTheme
          ? `linear-gradient(180deg, color-mix(in srgb, ${profile.themePrimary} 45%, var(--overlay)) 0%, color-mix(in srgb, ${profile.themeAccent} 82%, var(--overlay)) 100%)`
          : "var(--overlay)",
      }}
    >
      {/* Bannière */}
      <div
        className={`relative h-[88px] w-full ${
          profile.bannerUrl || isCustomTheme ? "" : "border-b border-[var(--separator-secondary)]"
        }`}
        style={{
          background: profile.bannerUrl
            ? `center / cover no-repeat url(${profile.bannerUrl})`
            : isCustomTheme
            ? `linear-gradient(135deg, ${profile.themePrimary} 0%, ${profile.themeAccent} 100%)`
            : "linear-gradient(135deg, var(--surface-tertiary) 0%, var(--mp-rail-active) 100%)",
        }}
      />

      <div className="px-4 pb-4">
        {/* Avatar + bulle statut personnalisé */}
        <div className="-mt-9 mb-3 flex items-end gap-2.5">
          <div
            data-avatar-decoration={profile.avatarDecorationId ?? undefined}
            className="relative shrink-0 rounded-full"
            style={{
              backgroundColor: ringBg,
              boxShadow: `0 0 0 4px ${ringBg}`,
            }}
          >
            <Avatar className="h-[64px] w-[64px] shrink-0 rounded-full">
              {avatarSrc ? (
                <Avatar.Image
                  src={avatarSrc}
                  alt={shownName}
                  className="h-full w-full rounded-full object-cover"
                />
              ) : null}
              <Avatar.Fallback
                className={`rounded-full text-[18px] font-semibold ${toneFor(shownName)}`}
              >
                {initials.slice(0, 2).toUpperCase()}
              </Avatar.Fallback>
            </Avatar>
            <span
              aria-hidden="true"
              className="absolute bottom-0 right-0 flex h-[18px] w-[18px] items-center justify-center rounded-full"
              style={{
                backgroundColor: ringBg,
                boxShadow: `0 0 0 2px ${ringBg}`,
              }}
            >
              <StatusGlyph status={presence} size={13} />
            </span>
          </div>

          {profile.customStatus.trim() && (
            <div className="mb-1 min-w-0 flex-1 rounded-[10px] border border-[var(--border-secondary)] bg-[var(--mp-rail)]/95 px-2.5 py-1.5">
              <p className="line-clamp-2 text-[11.5px] leading-snug text-[var(--mp-ink)]">
                {profile.customStatus}
              </p>
            </div>
          )}
        </div>

        {/* Nom + plaque nominative (emplacement prêt) + identifiant */}
        <div data-nameplate={profile.nameplateId ?? undefined}>
          <div className="flex items-center gap-2">
            <p
              className="min-w-0 truncate text-[18px] font-semibold leading-tight"
              style={{
                fontFamily: font.fontFamily,
                letterSpacing: font.letterSpacing,
                color: profile.nameColor ?? "var(--mp-ink)",
              }}
            >
              {shownName}
            </p>
            {account.isDiscord && (
              <span className="shrink-0 rounded-[5px] border border-[var(--border-secondary)] bg-[var(--surface-secondary)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--mp-muted)]">
                Discord
              </span>
            )}
          </div>
          <p className="mt-1 truncate text-[12.5px] text-[var(--mp-muted)]">
            @{account.username}
            {profile.pronouns.trim() && <span>{" · "}{profile.pronouns.trim()}</span>}
            {account.devices.length > 0 && (
              <span>
                {" · "}
                {account.devices.length} appareil{account.devices.length > 1 ? "s" : ""}
              </span>
            )}
          </p>
        </div>

        {/* Bio */}
        {profile.bio.trim() && (
          <p className="mt-3 whitespace-pre-line break-words text-[13px] leading-relaxed text-[var(--mp-ink)]/90">
            {profile.bio}
          </p>
        )}

        {memberSince && (
          <div className="mt-3.5 border-t border-[var(--separator-secondary)] pt-3">
            <p className="text-[11px] font-medium text-[var(--mp-muted)]">Membre depuis</p>
            <p className="mt-0.5 text-[12.5px] text-[var(--mp-ink)]">{memberSince}</p>
          </div>
        )}

        {children}
      </div>
    </div>
  );
}
