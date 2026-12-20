import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Popover, SearchField } from "@heroui/react";
import {
  EMOJI_CATEGORIES,
  SKIN_TONES,
  loadEmojiCatalog,
  loadRecentEmojis,
  loadSkinTone,
  normalizeSearch,
  resolveEmojiUnicode,
  saveRecentEmoji,
  saveSkinTone,
  type EmojiItem,
} from "../lib/emojiCatalog";
import { TwemojiImage } from "../lib/twemoji";
import { Clock, Smile } from "./Icons";

export function EmojiPickerPopover({
  onSelect,
  isDisabled = false,
}: {
  onSelect: (emoji: string) => void;
  isDisabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<EmojiItem[] | null>(null);
  const [query, setQuery] = useState("");
  const [recentHexes, setRecentHexes] = useState<string[]>(() => loadRecentEmojis());
  const [skinTone, setSkinTone] = useState<number>(() => loadSkinTone());
  const [skinMenuOpen, setSkinMenuOpen] = useState(false);
  const [activeCat, setActiveCat] = useState<string>("0");
  const [hovered, setHovered] = useState<EmojiItem | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    if (!open || catalog) return;
    let alive = true;
    void loadEmojiCatalog().then((items) => {
      if (alive) setCatalog(items);
    });
    return () => {
      alive = false;
    };
  }, [open, catalog]);

  useEffect(() => {
    if (!open) {
      setSkinMenuOpen(false);
      setHovered(null);
    }
  }, [open]);

  const byHex = useMemo(() => {
    const map = new Map<string, EmojiItem>();
    for (const item of catalog ?? []) map.set(item.hexcode, item);
    return map;
  }, [catalog]);

  const recentItems = useMemo(() => {
    if (!catalog) return [];
    const list: EmojiItem[] = [];
    for (const hex of recentHexes) {
      const found = byHex.get(hex);
      if (found) list.push(found);
    }
    return list;
  }, [catalog, recentHexes, byHex]);

  const grouped = useMemo(() => {
    const map = new Map<number, EmojiItem[]>();
    for (const cat of EMOJI_CATEGORIES) map.set(cat.id, []);
    for (const item of catalog ?? []) {
      map.get(item.group)?.push(item);
    }
    return map;
  }, [catalog]);

  const normalizedQuery = useMemo(() => normalizeSearch(query.trim().replace(/^:+|:+$/g, "")), [query]);

  const searchResults = useMemo(() => {
    if (!catalog || !normalizedQuery) return [];
    return catalog.filter((item) => item.searchText.includes(normalizedQuery));
  }, [catalog, normalizedQuery]);

  const jumpToCategory = (catKey: string) => {
    setQuery("");
    setActiveCat(catKey);
    requestAnimationFrame(() => {
      const container = scrollRef.current;
      const section = sectionRefs.current[catKey];
      if (!container || !section) return;
      const offset = section.offsetTop - container.offsetTop;
      container.scrollTo({ top: Math.max(0, offset), behavior: "smooth" });
    });
  };

  const handleScroll = () => {
    if (normalizedQuery) return;
    const container = scrollRef.current;
    if (!container) return;
    const scrollTop = container.scrollTop;
    const keys = [
      ...(recentItems.length > 0 ? ["recent"] : []),
      ...EMOJI_CATEGORIES.map((c) => String(c.id)),
    ];
    let current = keys[0] ?? "0";
    for (const key of keys) {
      const el = sectionRefs.current[key];
      if (!el) continue;
      if (el.offsetTop - container.offsetTop <= scrollTop + 28) {
        current = key;
      }
    }
    setActiveCat(current);
  };

  const pickEmoji = (item: EmojiItem) => {
    const chosen = resolveEmojiUnicode(item, skinTone);
    setRecentHexes(saveRecentEmoji(item.hexcode));
    onSelect(chosen);
    setOpen(false);
  };

  const activeSkinMeta = SKIN_TONES.find((s) => s.index === skinTone) ?? SKIN_TONES[0];

  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Button
        size="sm"
        isIconOnly
        variant="ghost"
        isDisabled={isDisabled}
        aria-label="Insérer un émoji"
        className="h-7 w-7 min-w-7 rounded-md text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
      >
        <Smile size={14} />
      </Button>

      <Popover.Content
        placement="bottom end"
        offset={6}
        className="w-[416px] max-w-[calc(100vw-24px)] overflow-hidden rounded-[12px] border border-[var(--border-tertiary)] bg-[var(--overlay)] p-0 shadow-[var(--overlay-shadow)]"
      >
        <Popover.Dialog className="flex h-[430px] flex-col outline-none">
          {/* En-tête : recherche + teinte de peau */}
          <div className="relative flex items-center gap-2 border-b border-[var(--separator)] bg-[var(--mp-rail)] px-3 py-2.5">
            <SearchField
              value={query}
              onChange={setQuery}
              aria-label="Rechercher un émoji"
              className="min-w-0 flex-1"
            >
              <SearchField.Group className="h-8 rounded-lg">
                <SearchField.SearchIcon />
                <SearchField.Input
                  placeholder="Rechercher un émoji ou :nom:"
                  className="text-[12.5px]"
                />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>

            <button
              type="button"
              onClick={() => setSkinMenuOpen((v) => !v)}
              title={`Teinte de peau : ${activeSkinMeta.label}`}
              aria-label="Choisir la teinte de peau"
              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-tertiary)] bg-[var(--mp-canvas)] transition-colors hover:bg-[var(--mp-rail-hover)]"
            >
              <TwemojiImage emoji={activeSkinMeta.swatch} size={18} lazy={false} />
            </button>

            {skinMenuOpen && (
              <div className="absolute right-3 top-[46px] z-20 flex items-center gap-1 rounded-[10px] border border-[var(--border-tertiary)] bg-[var(--overlay)] p-1.5 shadow-lg">
                {SKIN_TONES.map((tone) => {
                  const selected = tone.index === skinTone;
                  return (
                    <button
                      key={tone.index}
                      type="button"
                      title={tone.label}
                      aria-label={tone.label}
                      onClick={() => {
                        setSkinTone(tone.index);
                        saveSkinTone(tone.index);
                        setSkinMenuOpen(false);
                      }}
                      className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors ${
                        selected
                          ? "bg-[var(--mp-rail-active)] ring-1 ring-[var(--mp-signal)]"
                          : "hover:bg-[var(--mp-rail-hover)]"
                      }`}
                    >
                      <TwemojiImage emoji={tone.swatch} size={18} lazy={false} />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Corps : rail de catégories (façon Discord) + grille complète */}
          <div className="flex min-h-0 flex-1">
            {/* Rail vertical de catégories */}
            <div
              className="flex w-[44px] shrink-0 flex-col items-center gap-1 border-r border-[var(--separator)] bg-[var(--mp-rail)] py-2"
              role="tablist"
              aria-orientation="vertical"
              aria-label="Catégories d'émojis"
            >
              {recentItems.length > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={!normalizedQuery && activeCat === "recent"}
                  title="Récents"
                  onClick={() => jumpToCategory("recent")}
                  className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                    !normalizedQuery && activeCat === "recent"
                      ? "bg-[var(--mp-rail-active)] text-[var(--mp-ink)]"
                      : "text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                  }`}
                >
                  <Clock size={16} />
                </button>
              )}

              {EMOJI_CATEGORIES.map((cat) => {
                const selected = !normalizedQuery && activeCat === String(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    title={cat.label}
                    onClick={() => jumpToCategory(String(cat.id))}
                    className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-all ${
                      selected
                        ? "bg-[var(--mp-rail-active)] opacity-100"
                        : "opacity-60 hover:bg-[var(--mp-rail-hover)] hover:opacity-100"
                    }`}
                  >
                    <TwemojiImage emoji={cat.icon} size={18} lazy={false} />
                  </button>
                );
              })}
            </div>

            {/* Grille scrollable */}
            <div
              ref={scrollRef}
              onScroll={handleScroll}
              className="mp-scroll min-w-0 flex-1 overflow-y-auto px-2.5 pb-2.5"
            >
              {!catalog ? (
                <div className="flex h-full items-center justify-center text-[12.5px] text-[var(--mp-muted)]">
                  Chargement des émojis…
                </div>
              ) : normalizedQuery ? (
                <div className="pt-2">
                  <p className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--mp-muted)]">
                    {searchResults.length > 0
                      ? `${searchResults.length} résultat${searchResults.length > 1 ? "s" : ""}`
                      : "Aucun résultat"}
                  </p>
                  {searchResults.length === 0 ? (
                    <p className="py-10 text-center text-[12.5px] text-[var(--mp-muted)]">
                      Aucun émoji trouvé pour « {query} ».
                    </p>
                  ) : (
                    <div className="grid grid-cols-8 gap-0.5">
                      {searchResults.map((item) => {
                        const unicode = resolveEmojiUnicode(item, skinTone);
                        return (
                          <button
                            key={item.hexcode}
                            type="button"
                            aria-label={item.label}
                            onMouseEnter={() => setHovered(item)}
                            onFocus={() => setHovered(item)}
                            onClick={() => pickEmoji(item)}
                            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-transform duration-100 hover:scale-110 hover:bg-[var(--mp-rail-hover)] focus-visible:bg-[var(--mp-rail-hover)] focus-visible:outline-none"
                          >
                            <TwemojiImage emoji={unicode} size={24} alt={item.label} />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 pb-2">
                  {recentItems.length > 0 && (
                    <section
                      ref={(el) => {
                        sectionRefs.current.recent = el;
                      }}
                    >
                      <h4 className="sticky top-0 z-10 bg-[var(--overlay)] px-1 pb-1.5 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--mp-muted)]">
                        Récents
                      </h4>
                      <div className="grid grid-cols-8 gap-0.5">
                        {recentItems.map((item) => {
                          const unicode = resolveEmojiUnicode(item, skinTone);
                          return (
                            <button
                              key={`rec-${item.hexcode}`}
                              type="button"
                              aria-label={item.label}
                              onMouseEnter={() => setHovered(item)}
                              onFocus={() => setHovered(item)}
                              onClick={() => pickEmoji(item)}
                              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-transform duration-100 hover:scale-110 hover:bg-[var(--mp-rail-hover)] focus-visible:bg-[var(--mp-rail-hover)] focus-visible:outline-none"
                            >
                              <TwemojiImage emoji={unicode} size={24} alt={item.label} />
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {EMOJI_CATEGORIES.map((cat) => {
                    const list = grouped.get(cat.id) ?? [];
                    if (list.length === 0) return null;
                    return (
                      <section
                        key={cat.id}
                        ref={(el) => {
                          sectionRefs.current[String(cat.id)] = el;
                        }}
                      >
                        <h4 className="sticky top-0 z-10 bg-[var(--overlay)] px-1 pb-1.5 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--mp-muted)]">
                          {cat.label}
                        </h4>
                        <div className="grid grid-cols-8 gap-0.5">
                          {list.map((item) => {
                            const unicode = resolveEmojiUnicode(item, skinTone);
                            return (
                              <button
                                key={item.hexcode}
                                type="button"
                                aria-label={item.label}
                                onMouseEnter={() => setHovered(item)}
                                onFocus={() => setHovered(item)}
                                onClick={() => pickEmoji(item)}
                                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-transform duration-100 hover:scale-110 hover:bg-[var(--mp-rail-hover)] focus-visible:bg-[var(--mp-rail-hover)] focus-visible:outline-none"
                              >
                                <TwemojiImage emoji={unicode} size={24} alt={item.label} />
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Barre d'aperçu inférieure façon Discord */}
          <div className="flex h-[50px] shrink-0 items-center gap-3 border-t border-[var(--separator)] bg-[var(--mp-rail)] px-3.5">
            {hovered ? (
              <>
                <TwemojiImage
                  emoji={resolveEmojiUnicode(hovered, skinTone)}
                  size={28}
                  alt={hovered.label}
                  lazy={false}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-[12.5px] font-semibold text-[var(--mp-ink)]">
                    :{hovered.shortcode}:
                  </p>
                  <p className="truncate text-[11.5px] text-[var(--mp-muted)]">
                    {hovered.label}
                  </p>
                </div>
              </>
            ) : (
              <>
                <TwemojiImage emoji="😀" size={26} lazy={false} />
                <p className="truncate text-[12px] text-[var(--mp-muted)]">
                  {catalog
                    ? `Survolez un émoji · ${catalog.length} disponibles (Twemoji)`
                    : "Chargement du catalogue Twemoji…"}
                </p>
              </>
            )}
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
