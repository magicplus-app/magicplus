import type { ReactNode } from "react";
import type { AccountInfo, PresenceKind, ServerProfile } from "../lib/types";
import { fontSpecFor, formatMemberSince } from "../lib/profileAssets";
import { AvatarWithStatus } from "./AvatarWithStatus";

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
      <circle cx="6" cy="6" r="4.25" fill="none" stroke="var(--mp-muted)" strokeWidth="2.1" />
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

  return (
    <div
      data-profile-frame={profile.profileFrameId ?? undefined}
      data-profile-effect={profile.profileEffectId ?? undefined}
      className={`relative w-full rounded-[12px] ${className}`}
      style={{
        background: isCustomTheme
          ? `linear-gradient(180deg, color-mix(in srgb, ${profile.themePrimary} 42%, var(--overlay)) 0%, color-mix(in srgb, ${profile.themeAccent} 82%, var(--overlay)) 100%)`
          : "var(--overlay)",
      }}
    >
      {/* Bannière */}
      <div
        className="h-[68px] w-full overflow-hidden rounded-t-[11px]"
        style={{
          background: profile.bannerUrl
            ? `center / cover no-repeat url(${profile.bannerUrl})`
            : `linear-gradient(135deg, ${profile.themePrimary} 0%, ${profile.themeAccent} 100%)`,
        }}
      />

      <div className="px-3.5 pb-3.5">
        {/* Avatar + bulle statut personnalisé */}
        <div className="-mt-8 mb-2.5 flex items-end gap-2.5">
          <div
            data-avatar-decoration={profile.avatarDecorationId ?? undefined}
            className="shrink-0 rounded-full bg-[var(--overlay)]"
            style={{ boxShadow: "0 0 0 4px var(--overlay)" }}
          >
            <AvatarWithStatus
              name={shownName}
              initials={initials}
              src={avatarSrc}
              size="lg"
              showStatus
              presence={presence}
              ringColor="var(--overlay)"
            />
          </div>

          {profile.customStatus.trim() ? (
            <div className="mb-0.5 min-w-0 flex-1 rounded-[10px] border border-[var(--border-secondary)] bg-[var(--mp-rail)]/90 px-2.5 py-1.5 backdrop-blur-xs">
              <p className="line-clamp-2 text-[11.5px] leading-snug text-[var(--mp-ink)]">
                {profile.customStatus}
              </p>
            </div>
          ) : (
            account.isDiscord && (
              <span className="mb-0.5 ml-auto rounded-[6px] border border-[var(--border-secondary)] bg-[var(--mp-rail)]/80 px-2 py-0.5 text-[10.5px] font-medium text-[var(--mp-muted)]">
                Discord
              </span>
            )
          )}
        </div>

        {/* Nom + plaque nominative (emplacement prêt) + identifiant */}
        <div data-nameplate={profile.nameplateId ?? undefined}>
          <p
            className="truncate text-[17px] font-semibold leading-tight"
            style={{
              fontFamily: font.fontFamily,
              letterSpacing: font.letterSpacing,
              color: profile.nameColor ?? "var(--mp-ink)",
            }}
          >
            {shownName}
          </p>
          <p className="mt-0.5 truncate text-[12px] text-[var(--mp-muted)]">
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
          <p className="mt-2.5 whitespace-pre-line break-words text-[12.5px] leading-relaxed text-[var(--mp-ink)]/90">
            {profile.bio}
          </p>
        )}

        {memberSince && (
          <div className="mt-3 border-t border-[var(--mp-hairline)] pt-2.5">
            <p className="text-[11px] font-medium text-[var(--mp-muted)]">Membre depuis</p>
            <p className="mt-0.5 text-[12.5px] text-[var(--mp-ink)]">{memberSince}</p>
          </div>
        )}

        {children}
      </div>
    </div>
  );
}
