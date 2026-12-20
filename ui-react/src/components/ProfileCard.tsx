import type { ReactNode } from "react";
import { Avatar, Spinner, Tooltip } from "@heroui/react";
import type { AccountInfo, PresenceKind, ServerProfile } from "../lib/types";
import { formatMemberSince, getNameTextProps } from "../lib/profileAssets";
import { BioMarkdown } from "../lib/bioMarkdown";
import { brandAvatarToneFor, presenceLabel } from "./AvatarWithStatus";
import { ImageIcon, Upload } from "./Icons";
import { MagicPlusLogo } from "./MagicPlusLogo";
import { useMediaViewer } from "./MediaViewerModal";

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
  if (status === "busy") {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
        <circle cx="6" cy="6" r="5.5" fill="var(--mp-busy)" />
        <path
          d="M6 3.2V6.2L8.1 7.4"
          fill="none"
          stroke="var(--overlay)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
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
  initials: _initials,
  presence,
  showMeta = false,
  onEditAvatar,
  onEditBanner,
  onMediaOpen,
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
  onMediaOpen?: () => void;
  mediaBusy?: "avatar" | "banner" | null;
  bordered?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const { openMedia } = useMediaViewer();
  const shownName = profile.displayName.trim() || account.displayName || account.username;
  const viewingSelf =
    Boolean(account.userId && profile.userId && account.userId === profile.userId) ||
    Boolean(account.discordId && profile.discordId && account.discordId === profile.discordId) ||
    account.username === profile.username;
  const avatarSrc = profile.avatarUrl || (viewingSelf ? account.avatarUrl : "") || null;
  const statusLabel = presenceLabel(presence);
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

  const handleOpenBanner = () => {
    if (!profile.bannerUrl) return;
    onMediaOpen?.();
    openMedia({
      url: profile.bannerUrl,
      title: "Bannière",
      subtitle: `${shownName} (@${account.username})`,
      fileName: `${account.username}-banniere`,
      shape: "banner",
    });
  };

  const handleOpenAvatar = () => {
    if (!avatarSrc) return;
    onMediaOpen?.();
    openMedia({
      url: avatarSrc,
      title: "Photo de profil",
      subtitle: `${shownName} (@${account.username})`,
      fileName: `${account.username}-avatar`,
      shape: "avatar",
    });
  };

  return (
    <div
      data-profile-frame={profile.profileFrameId ?? undefined}
      data-profile-effect={profile.profileEffectId ?? undefined}
      className={`relative w-full overflow-visible rounded-[12px] ${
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
          className="group relative block h-[88px] w-full cursor-pointer overflow-hidden rounded-t-[12px] text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--mp-signal)] disabled:cursor-wait"
          style={bannerStyle}
        >
          <span
            className={`absolute inset-0 flex items-center justify-center gap-1.5 text-[12px] font-medium text-white transition-[opacity,background-color] duration-150 ${
              mediaBusy === "banner"
                ? "bg-black/50 opacity-100"
                : "bg-black/0 opacity-0 group-hover:bg-black/45 group-hover:opacity-100 group-focus-visible:bg-black/45 group-focus-visible:opacity-100"
            }`}
          >
            {mediaBusy === "banner" ? (
              <Spinner size="sm" color="current" className="text-white" />
            ) : (
              <>
                <ImageIcon size={14} />
                Changer
              </>
            )}
          </span>
        </button>
      ) : profile.bannerUrl ? (
        <button
          type="button"
          onClick={handleOpenBanner}
          aria-label="Voir la bannière en grand"
          className="group relative block h-[88px] w-full cursor-pointer overflow-hidden rounded-t-[12px] text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--mp-signal)]"
          style={bannerStyle}
        >
          <span className="absolute inset-0 bg-black/0 transition-colors duration-150 group-hover:bg-black/20 group-focus-visible:bg-black/20" />
        </button>
      ) : (
        <div className="h-[88px] w-full rounded-t-[12px]" style={bannerStyle} />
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
                    className={`rounded-full ${brandAvatarToneFor(shownName)}`}
                  >
                    <MagicPlusLogo size={29} />
                  </Avatar.Fallback>
                </Avatar>
                <span
                  className={`absolute inset-0 flex items-center justify-center rounded-full text-white transition-[opacity,background-color] duration-150 ${
                    mediaBusy === "avatar"
                      ? "bg-black/50 opacity-100"
                      : "bg-black/0 opacity-0 group-hover:bg-black/50 group-hover:opacity-100 group-focus-visible:bg-black/50 group-focus-visible:opacity-100"
                  }`}
                >
                  {mediaBusy === "avatar" ? (
                    <Spinner size="sm" color="current" className="text-white" />
                  ) : (
                    <Upload size={15} />
                  )}
                </span>
              </button>
            ) : avatarSrc ? (
              <button
                type="button"
                onClick={handleOpenAvatar}
                aria-label="Voir la photo de profil en grand"
                className="group relative block h-[64px] w-[64px] shrink-0 cursor-pointer overflow-hidden rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)]"
              >
                <Avatar className="h-full w-full rounded-full">
                  <Avatar.Image
                    src={avatarSrc}
                    alt={shownName}
                    className="h-full w-full rounded-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10 transition-transform duration-150 group-hover:scale-[1.03]"
                  />
                  <Avatar.Fallback
                    className={`rounded-full ${brandAvatarToneFor(shownName)}`}
                  >
                    <MagicPlusLogo size={29} />
                  </Avatar.Fallback>
                </Avatar>
                <span className="pointer-events-none absolute inset-0 rounded-full bg-black/0 transition-colors duration-150 group-hover:bg-black/20 group-focus-visible:bg-black/20" />
              </button>
            ) : (
              <Avatar className="h-[64px] w-[64px] shrink-0 rounded-full">
                <Avatar.Fallback
                  className={`rounded-full ${brandAvatarToneFor(shownName)}`}
                >
                  <MagicPlusLogo size={29} />
                </Avatar.Fallback>
              </Avatar>
            )}

            <Tooltip delay={120}>
              <Tooltip.Trigger
                aria-label={statusLabel}
                onClick={(e) => e.stopPropagation()}
                className="absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] cursor-default items-center justify-center rounded-full outline-none"
                style={{
                  backgroundColor: ringBg,
                  boxShadow: `0 0 0 2px ${ringBg}`,
                }}
              >
                <StatusGlyph status={presence} size={12} />
              </Tooltip.Trigger>
              <Tooltip.Content placement="bottom">{statusLabel}</Tooltip.Content>
            </Tooltip>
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
          <div className="min-w-0 overflow-visible">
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
          <div className="mt-3">
            <BioMarkdown text={profile.bio} />
          </div>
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
