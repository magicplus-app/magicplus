import type { AccountInfo, NameFontId, ServerProfile } from "./types";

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
  letterSpacing?: string;
}> = [
  {
    id: "sans",
    label: "Moderne",
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    letterSpacing: "-0.015em",
  },
  {
    id: "serif",
    label: "Classique",
    fontFamily: 'Georgia, "Times New Roman", serif',
    letterSpacing: "0.005em",
  },
  {
    id: "mono",
    label: "Code",
    fontFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
    letterSpacing: "-0.02em",
  },
  {
    id: "display",
    label: "Éditorial",
    fontFamily: '"Trebuchet MS", "Segoe UI", sans-serif',
    letterSpacing: "0.015em",
  },
];

export const THEME_PRESETS: Array<{
  id: string;
  label: string;
  primary: string;
  accent: string;
}> = [
  { id: "neutral", label: "Carbone", primary: "#1d1d1d", accent: "#121212" },
  { id: "blue", label: "Bleu nuit", primary: "#1c3152", accent: "#0f1724" },
  { id: "slate", label: "Ardoise", primary: "#27303b", accent: "#13171d" },
  { id: "forest", label: "Forêt", primary: "#1c3326", accent: "#0f1813" },
  { id: "wine", label: "Bordeaux", primary: "#3a1f24", accent: "#181012" },
  { id: "amber", label: "Cuivre", primary: "#382818", accent: "#17120c" },
];

export const NAME_COLOR_PRESETS: string[] = [
  "#ededed",
  "#7da8eb",
  "#68c48d",
  "#e8b26d",
  "#d17575",
  "#b8a0e8",
];

export const PRONOUN_SUGGESTIONS = ["Il/Lui", "Elle/La", "Iel"];

export function fontSpecFor(id: NameFontId) {
  return NAME_FONTS.find((f) => f.id === id) ?? NAME_FONTS[0];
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
    nameColor: null,
    themePrimary: "#1d1d1d",
    themeAccent: "#121212",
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
