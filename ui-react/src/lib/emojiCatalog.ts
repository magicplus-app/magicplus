export interface EmojiItem {
  hexcode: string;
  unicode: string;
  label: string;
  shortcode: string;
  group: number;
  searchText: string;
  skins: string[]; // 5 variantes (indices 0..4 = teints 1..5)
}

export interface EmojiCategoryMeta {
  id: number;
  label: string;
  icon: string;
}

export const EMOJI_CATEGORIES: EmojiCategoryMeta[] = [
  { id: 0, label: "Sourires et émotions", icon: "😀" },
  { id: 1, label: "Personnes et corps", icon: "👋" },
  { id: 3, label: "Animaux et nature", icon: "🌿" },
  { id: 4, label: "Nourriture et boissons", icon: "🍕" },
  { id: 5, label: "Voyages et lieux", icon: "✈️" },
  { id: 6, label: "Activités", icon: "🎮" },
  { id: 7, label: "Objets", icon: "💡" },
  { id: 8, label: "Symboles", icon: "❤️" },
  { id: 9, label: "Drapeaux", icon: "🇫🇷" },
];

export const SKIN_TONES: Array<{ index: number; label: string; color: string; swatch: string }> = [
  { index: -1, label: "Par défaut", color: "#ffcc4d", swatch: "👋" },
  { index: 0, label: "Peau claire", color: "#f7dece", swatch: "👋🏻" },
  { index: 1, label: "Peau moyennement claire", color: "#f3d2a2", swatch: "👋🏼" },
  { index: 2, label: "Peau légèrement mate", color: "#d5ab88", swatch: "👋🏽" },
  { index: 3, label: "Peau mate", color: "#af7e57", swatch: "👋🏾" },
  { index: 4, label: "Peau foncée", color: "#7c533e", swatch: "👋🏿" },
];

const RECENT_KEY = "mp.recentEmojis";
const SKIN_KEY = "mp.emojiSkinTone";
const MAX_RECENT = 24;

export function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae");
}

export function resolveEmojiUnicode(item: EmojiItem, skinTone: number): string {
  if (skinTone >= 0 && item.skins.length > skinTone) {
    return item.skins[skinTone];
  }
  return item.unicode;
}

export function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
}

export function saveRecentEmoji(hexcode: string): string[] {
  const next = [hexcode, ...loadRecentEmojis().filter((h) => h !== hexcode)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function loadSkinTone(): number {
  try {
    const raw = localStorage.getItem(SKIN_KEY);
    const n = raw === null ? -1 : Number(raw);
    return Number.isInteger(n) && n >= -1 && n <= 4 ? n : -1;
  } catch {
    return -1;
  }
}

export function saveSkinTone(tone: number): void {
  try {
    localStorage.setItem(SKIN_KEY, String(tone));
  } catch {
    // ignore
  }
}

interface RawCompactEmoji {
  hexcode: string;
  unicode: string;
  label: string;
  group?: number;
  tags?: string[];
  skins?: Array<{ unicode: string }>;
}

let cachedCatalog: EmojiItem[] | null = null;
let loadPromise: Promise<EmojiItem[]> | null = null;

export function loadEmojiCatalog(): Promise<EmojiItem[]> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog);
  if (loadPromise) return loadPromise;

  loadPromise = Promise.all([
    import("emojibase-data/fr/compact.json"),
    import("emojibase-data/en/shortcodes/emojibase.json"),
  ]).then(([frMod, scMod]) => {
    const fr = (frMod.default ?? frMod) as RawCompactEmoji[];
    const shortcodes = (scMod.default ?? scMod) as Record<string, string | string[]>;
    const validGroups = new Set(EMOJI_CATEGORIES.map((c) => c.id));

    const items: EmojiItem[] = [];
    for (const entry of fr) {
      if (entry.group === undefined || !validGroups.has(entry.group)) continue;
      const scRaw = shortcodes[entry.hexcode];
      const scList = Array.isArray(scRaw) ? scRaw : scRaw ? [scRaw] : [];
      const primarySc = scList[0] ?? normalizeSearch(entry.label).replace(/[^a-z0-9]+/g, "_");
      const searchParts = [
        entry.label,
        ...(entry.tags ?? []),
        ...scList.map((s) => s.replace(/_/g, " ")),
        ...scList,
      ];
      items.push({
        hexcode: entry.hexcode,
        unicode: entry.unicode,
        label: entry.label,
        shortcode: primarySc,
        group: entry.group,
        searchText: normalizeSearch(searchParts.join(" ")),
        skins: entry.skins?.map((s) => s.unicode) ?? [],
      });
    }

    cachedCatalog = items;
    return items;
  });

  return loadPromise;
}
