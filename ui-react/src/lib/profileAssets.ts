import type { CSSProperties } from "react";
import type { AccountInfo, NameEffectId, NameFontId, ServerProfile } from "./types";

export interface ProfileAssetSlot {
  id: string;
  label: string;
}

// Listes prêtes à recevoir les futurs visuels (plaque, décoration, effet, cadre).
export const NAMEPLATE_OPTIONS: ProfileAssetSlot[] = [];
export const AVATAR_DECORATION_OPTIONS: ProfileAssetSlot[] = [];
export const PROFILE_EFFECT_OPTIONS: ProfileAssetSlot[] = [];
export const PROFILE_FRAME_OPTIONS: ProfileAssetSlot[] = [];

export const NAME_FONTS: Array<{
  id: NameFontId;
  label: string;
  fontFamily: string;
  fontWeight?: number;
  letterSpacing?: string;
  sizeScale?: number;
}> = [
  {
    id: "sans",
    label: "Défaut",
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    fontWeight: 600,
    letterSpacing: "-0.015em",
  },
  {
    id: "tempo",
    label: "Tempo",
    fontFamily: '"Bitter", Georgia, serif',
    fontWeight: 700,
    letterSpacing: "0em",
  },
  {
    id: "sakura",
    label: "Sakura",
    fontFamily: '"Comfortaa", "Segoe UI", sans-serif',
    fontWeight: 700,
    letterSpacing: "0.01em",
  },
  {
    id: "jellybean",
    label: "Jellybean",
    fontFamily: '"Fredoka", "Segoe UI", sans-serif',
    fontWeight: 600,
    letterSpacing: "0.01em",
    sizeScale: 1.04,
  },
  {
    id: "modern",
    label: "Modern",
    fontFamily: '"Space Grotesk", "Inter", sans-serif',
    fontWeight: 700,
    letterSpacing: "-0.02em",
  },
  {
    id: "medieval",
    label: "Medieval",
    fontFamily: '"UnifrakturMaguntia", Georgia, serif',
    fontWeight: 400,
    letterSpacing: "0.01em",
    sizeScale: 1.18,
  },
  {
    id: "8bit",
    label: "8Bit",
    fontFamily: '"Silkscreen", "JetBrains Mono", monospace',
    fontWeight: 400,
    letterSpacing: "-0.03em",
    sizeScale: 0.86,
  },
  {
    id: "vampyre",
    label: "Vampyre",
    fontFamily: '"Cinzel Decorative", Georgia, serif',
    fontWeight: 700,
    letterSpacing: "0.02em",
    sizeScale: 0.94,
  },
  {
    id: "monkeybars",
    label: "Monkey Bars",
    fontFamily: '"Baloo 2", "Segoe UI", sans-serif',
    fontWeight: 700,
    letterSpacing: "0.01em",
    sizeScale: 1.06,
  },
  {
    id: "mainframe",
    label: "Mainframe",
    fontFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
    fontWeight: 700,
    letterSpacing: "-0.03em",
    sizeScale: 0.92,
  },
  {
    id: "headbang",
    label: "Headbang",
    fontFamily: '"Anton", Impact, sans-serif',
    fontWeight: 400,
    letterSpacing: "0.025em",
    sizeScale: 1.08,
  },
  {
    id: "journal",
    label: "Journal",
    fontFamily: '"Caveat", "Segoe Print", cursive',
    fontWeight: 700,
    letterSpacing: "0.01em",
    sizeScale: 1.24,
  },
];

export const NAME_EFFECTS: Array<{
  id: NameEffectId;
  label: string;
  usesSecondColor: boolean;
}> = [
  { id: "solid", label: "Solide", usesSecondColor: false },
  { id: "gradient", label: "Dégradé", usesSecondColor: true },
  { id: "neon", label: "Néon", usesSecondColor: false },
  { id: "toon", label: "Toon", usesSecondColor: true },
  { id: "pop", label: "Pop", usesSecondColor: true },
  { id: "gummy", label: "Bonbon", usesSecondColor: true },
  { id: "prism", label: "Prisme", usesSecondColor: true },
];

export const DEFAULT_THEME_PRIMARY = "#1d1d1d";
export const DEFAULT_THEME_ACCENT = "#121212";
export const DEFAULT_THEME_ANGLE = 135;

export function fontSpecFor(id: string) {
  return NAME_FONTS.find((f) => f.id === id) ?? NAME_FONTS[0];
}

export function effectSpecFor(id: string) {
  return NAME_EFFECTS.find((e) => e.id === id) ?? NAME_EFFECTS[0];
}

export function getNameTextProps(
  fontId: string,
  effectId: string,
  primary: string | null,
  secondary: string | null,
  baseSizePx = 17
): { className: string; style: CSSProperties } {
  const font = fontSpecFor(fontId);
  const c1 = primary && primary.trim() ? primary : "#e0e0e0";
  const c2 = secondary && secondary.trim() ? secondary : primary && primary.trim() ? primary : "#5b8def";
  const size = Math.round(baseSizePx * (font.sizeScale ?? 1) * 10) / 10;

  const base: CSSProperties = {
    fontFamily: font.fontFamily,
    fontWeight: font.fontWeight ?? 600,
    letterSpacing: font.letterSpacing,
    fontSize: `${size}px`,
    "--mp-fx-c1": c1,
    "--mp-fx-c2": c2,
  } as CSSProperties;

  switch (effectId) {
    case "gradient":
      return { className: "mp-name-fx mp-name-fx-gradient", style: base };
    case "neon":
      return { className: "mp-name-fx mp-name-fx-neon", style: base };
    case "toon":
      return { className: "mp-name-fx mp-name-fx-toon", style: base };
    case "pop":
      return { className: "mp-name-fx mp-name-fx-pop", style: base };
    case "gummy":
      return { className: "mp-name-fx mp-name-fx-gummy", style: base };
    case "prism":
      return { className: "mp-name-fx mp-name-fx-prism", style: base };
    default:
      return {
        className: "mp-name-fx",
        style: {
          ...base,
          color: primary && primary.trim() ? primary : "var(--mp-ink)",
        },
      };
  }
}

export function fallbackProfileFromAccount(
  account: AccountInfo,
  bio = "",
  pronouns = ""
): ServerProfile {
  return {
    discordId: "",
    username: account.username,
    displayName: account.displayName || account.username,
    discordAvatarUrl: account.avatarUrl ?? "",
    avatarUrl: account.avatarUrl ?? "",
    customAvatar: false,
    bannerUrl: null,
    pronouns,
    customStatus: "",
    bio,
    nameFont: "sans",
    nameEffect: "solid",
    nameColor: null,
    nameColorEnd: null,
    themePrimary: DEFAULT_THEME_PRIMARY,
    themeAccent: DEFAULT_THEME_ACCENT,
    themeAngle: DEFAULT_THEME_ANGLE,
    nameplateId: null,
    avatarDecorationId: null,
    profileEffectId: null,
    profileFrameId: null,
    createdMs: 0,
    updatedMs: 0,
  };
}

export function formatMemberSince(ms: number): string | null {
  if (!ms || ms <= 0) return null;
  try {
    return new Intl.DateTimeFormat("fr-FR", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(ms));
  } catch {
    return null;
  }
}
