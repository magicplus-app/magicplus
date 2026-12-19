import type { ReactNode } from "react";
import { Avatar } from "@heroui/react";
import type { AccountInfo, PresenceKind, ServerProfile } from "../lib/types";
import { formatMemberSince, getNameTextProps } from "../lib/profileAssets";
import { ImageIcon, Upload } from "./Icons";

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
  onEditAvatar,
  onEditBanner,
  mediaBusy = null,
  bordered = true,
  className = "",
  children,
}: {
  account: AccountInfo;
  profile: ServerProfile;
  initials: string;
  presence: PresenceKind;
  showMeta?: boolean;
  onEditAvatar?: () => void;
  onEditBanner?: () => void;
  mediaBusy?: "avatar" | "banner" | null;
  bordered?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const shownName = profile.displayName.trim() || account.displayName || account.username;
  const avatarSrc = profile.avatarUrl || account.avatarUrl;
  const isCustomTheme =
    profile.themePrimary.toLowerCase() !== "#1d1d1d" ||
    profile.themeAccent.toLowerCase() !== "#121212";
  const angle = Number.isFinite(profile.themeAngle) ? profile.themeAngle : 135;
  const memberSince = showMeta ? formatMemberSince(profile.createdMs) : null;
  const nameText = getNameTextProps(
    profile.nameFont,
    profile.nameEffect,
    profile.nameColor,
    profile.nameColorEnd,
    17
  );

  const surfaceBg = isCustomTheme
    ? `linear-gradient(${angle}deg, color-mix(in srgb, ${profile.themePrimary} 48%, var(--surface-secondary)) 0%, color-mix(in srgb, ${profile.themeAccent} 84%, var(--surface-secondary)) 100%)`
    : "var(--surface-secondary)";
  const ringBg = isCustomTheme
    ? `color-mix(in srgb, ${profile.themeAccent} 60%, var(--surface-secondary))`
    : "var(--surface-secondary)";

  const bannerStyle = profile.bannerUrl
    ? { background: `center / cover no-repeat url(${profile.bannerUrl})` }
    : isCustomTheme
    ? {
        background: `linear-gradient(${angle}deg, ${profile.themePrimary} 0%, ${profile.themeAccent} 100%)`,
      }
    : { background: "var(--surface-tertiary)" };

  return (
    <div
      data-profile-frame={profile.profileFrameId ?? undefined}
      data-profile-effect={profile.profileEffectId ?? undefined}
      className={`relative w-full overflow-hidden rounded-[12px] ${
        bordered ? "border border-[var(--border-secondary)]" : ""
      } ${className}`}
      style={{ background: surfaceBg }}
    >
      {/* Bannière */}
      {onEditBanner ? (
        <button
          type="button"
          onClick={onEditBanner}
          disabled={mediaBusy === "banner"}
          aria-label="Changer la bannière"
          className="group relative block h-[88px] w-full cursor-pointer overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--mp-signal)] disabled:cursor-wait"
          style={bannerStyle}
        >
          <span className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/0 text-[12px] font-medium text-white opacity-0 transition-[opacity,background-color] duration-150 group-hover:bg-black/45 group-hover:opacity-100 group-focus-visible:bg-black/45 group-focus-visible:opacity-100">
            <ImageIcon size={14} />
            {mediaBusy === "banner" ? "Envoi…" : "Changer"}
          </span>
        </button>
      ) : (
        <div className="h-[88px] w-full" style={bannerStyle} />
      )}

      <div className="px-4 pb-4">
        {/* Avatar + statut personnalisé si défini ailleurs */}
        <div className="-mt-9 mb-3 flex items-end gap-2.5">
          <div
            data-avatar-decoration={profile.avatarDecorationId ?? undefined}
            className="relative shrink-0 rounded-full"
            style={{
              backgroundColor: ringBg,
              boxShadow: `0 0 0 4px ${ringBg}`,
            }}
          >
            {onEditAvatar ? (
              <button
                type="button"
                onClick={onEditAvatar}
                disabled={mediaBusy === "avatar"}
                aria-label="Changer l'avatar"
                className="group relative block h-[64px] w-[64px] cursor-pointer overflow-hidden rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)] disabled:cursor-wait"
              >
                <Avatar className="h-full w-full rounded-full">
                  {avatarSrc ? (
                    <Avatar.Image
                      src={avatarSrc}
                      alt={shownName}
                      className="h-full w-full rounded-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                    />
                  ) : null}
                  <Avatar.Fallback
                    className={`rounded-full text-[17px] font-semibold ${toneFor(shownName)}`}
                  >
                    {initials.slice(0, 2).toUpperCase()}
                  </Avatar.Fallback>
                </Avatar>
                <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/0 text-white opacity-0 transition-[opacity,background-color] duration-150 group-hover:bg-black/50 group-hover:opacity-100 group-focus-visible:bg-black/50 group-focus-visible:opacity-100">
                  <Upload size={15} />
                </span>
              </button>
            ) : (
              <Avatar className="h-[64px] w-[64px] shrink-0 rounded-full">
                {avatarSrc ? (
                  <Avatar.Image
                    src={avatarSrc}
                    alt={shownName}
                    className="h-full w-full rounded-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                  />
                ) : null}
                <Avatar.Fallback
                  className={`rounded-full text-[17px] font-semibold ${toneFor(shownName)}`}
                >
                  {initials.slice(0, 2).toUpperCase()}
                </Avatar.Fallback>
              </Avatar>
            )}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full"
              style={{
                backgroundColor: ringBg,
                boxShadow: `0 0 0 2px ${ringBg}`,
              }}
            >
              <StatusGlyph status={presence} size={12} />
            </span>
          </div>

          {profile.customStatus.trim() && (
            <div className="mb-0.5 min-w-0 flex-1 rounded-[8px] border border-[var(--border-secondary)] bg-[var(--overlay)] px-2.5 py-1.5">
              <p className="line-clamp-2 text-[12px] leading-[1.35] text-[var(--mp-ink)]">
                {profile.customStatus}
              </p>
            </div>
          )}
        </div>

        {/* Nom avec police et effet + identifiant */}
        <div data-nameplate={profile.nameplateId ?? undefined} className="min-w-0">
          <div className="min-w-0 overflow-hidden">
            <span
              className={`${nameText.className} truncate leading-[1.28]`}
              style={nameText.style}
            >
              {shownName}
            </span>
          </div>
          <p className="mt-1 truncate text-[12.5px] leading-[1.35] text-[var(--mp-muted)]">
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
          <p className="mt-3 whitespace-pre-line break-words text-[13px] leading-[1.5] text-[var(--mp-ink)]/90 [text-wrap:pretty]">
            {profile.bio}
          </p>
        )}

        {memberSince && (
          <div className="mt-3.5 border-t border-[var(--separator)] pt-2.5">
            <p className="text-[11.5px] text-[var(--mp-muted)]">Membre depuis</p>
            <p className="mt-0.5 text-[12.5px] text-[var(--mp-ink)]">{memberSince}</p>
          </div>
        )}

        {children}
      </div>
    </div>
  );
}
