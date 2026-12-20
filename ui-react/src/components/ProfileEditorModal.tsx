import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Button,
  Description,
  Input,
  Label,
  ListBox,
  Modal,
  Select,
  Slider,
  Spinner,
  Tabs,
  TextArea,
  TextField,
} from "@heroui/react";
import {
  AVATAR_DECORATION_OPTIONS,
  DEFAULT_THEME_ACCENT,
  DEFAULT_THEME_ANGLE,
  DEFAULT_THEME_PRIMARY,
  NAME_EFFECTS,
  NAME_FONTS,
  NAMEPLATE_OPTIONS,
  PROFILE_EFFECT_OPTIONS,
  PROFILE_FRAME_OPTIONS,
  effectSpecFor,
  fontSpecFor,
  formatMemberSince,
  getNameTextProps,
} from "../lib/profileAssets";
import type {
  AccountInfo,
  NameEffectId,
  NameFontId,
  PresenceKind,
  ProfileMediaKind,
  ProfileUpdatePatch,
  ServerProfile,
} from "../lib/types";
import { EmojiPickerPopover } from "./EmojiPickerPopover";
import { FreeColorPicker } from "./FreeColorPicker";
import { ArrowLeftRight, ImageIcon, Palette, Trash2, Upload, User, X } from "./Icons";
import { ImageCropModal } from "./ImageCropModal";
import { ProfileCard } from "./ProfileCard";

type SectionId = "profile" | "appearance" | "effects";

const BIO_MAX_LEN = 190;

const NAV_ITEMS: Array<{
  id: SectionId;
  label: string;
  subtitle: string;
  icon: typeof User;
}> = [
  {
    id: "profile",
    label: "Profil",
    subtitle: "Votre nom, vos pronoms et votre présentation.",
    icon: User,
  },
  {
    id: "appearance",
    label: "Apparence",
    subtitle: "Avatar, bannière, typographie et teintes de votre carte.",
    icon: Palette,
  },
  {
    id: "effects",
    label: "Effets",
    subtitle: "Plaques, décorations d'avatar, effets animés et cadres.",
    icon: ImageIcon,
  },
];

function EditorRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">{label}</p>
        {description && (
          <p className="mt-0.5 text-[12px] leading-[1.45] text-[var(--mp-muted)]">
            {description}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function SectionHeading({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 pb-2">
      <div className="min-w-0">
        <h3 className="text-[12.5px] font-semibold text-[var(--mp-ink)]">{title}</h3>
        {description && (
          <p className="mt-0.5 text-[12px] leading-[1.45] text-[var(--mp-muted)]">
            {description}
          </p>
        )}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

function EffectRow({
  title,
  description,
  count,
}: {
  title: string;
  description: string;
  count: number;
}) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-4">
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">{title}</p>
        <p className="mt-0.5 text-[12px] leading-[1.45] text-[var(--mp-muted)]">
          {description}
        </p>
      </div>
      <span className="shrink-0 whitespace-nowrap rounded-md bg-[var(--mp-rail)] px-2 py-0.5 text-[11.5px] text-[var(--mp-muted)]">
        {count > 0 ? `${count} dispo` : "Bientôt disponible"}
      </span>
    </div>
  );
}

export function ProfileEditorModal({
  isOpen,
  onClose,
  account,
  profile,
  initials,
  presence,
  onSave,
  onUploadMediaBytes,
  onDeleteMedia,
}: {
  isOpen: boolean;
  onClose: () => void;
  account: AccountInfo;
  profile: ServerProfile;
  initials: string;
  presence: PresenceKind;
  onSave: (patch: ProfileUpdatePatch) => Promise<void>;
  onUploadMediaBytes: (kind: ProfileMediaKind, dataBase64: string) => Promise<ServerProfile>;
  onDeleteMedia: (kind: ProfileMediaKind) => Promise<ServerProfile>;
}) {
  const [section, setSection] = useState<SectionId>("profile");
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [pronouns, setPronouns] = useState(profile.pronouns);
  const [bio, setBio] = useState(profile.bio);
  const [nameFont, setNameFont] = useState<NameFontId>(profile.nameFont);
  const [nameEffect, setNameEffect] = useState<NameEffectId>(profile.nameEffect ?? "solid");
  const [nameColor, setNameColor] = useState<string>(profile.nameColor ?? "");
  const [nameColorEnd, setNameColorEnd] = useState<string>(profile.nameColorEnd ?? "");
  const [themePrimary, setThemePrimary] = useState(profile.themePrimary);
  const [themeAccent, setThemeAccent] = useState(profile.themeAccent);
  const [themeAngle, setThemeAngle] = useState(profile.themeAngle ?? DEFAULT_THEME_ANGLE);
  const [saving, setSaving] = useState(false);
  const [mediaBusy, setMediaBusy] = useState<ProfileMediaKind | null>(null);
  const [error, setError] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bioInputRef = useRef<HTMLTextAreaElement | null>(null);
  const pickKindRef = useRef<ProfileMediaKind>("avatar");
  const [cropState, setCropState] = useState<{ kind: ProfileMediaKind; file: File } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDisplayName(profile.displayName);
    setPronouns(profile.pronouns);
    setBio(profile.bio);
    setNameFont(profile.nameFont);
    setNameEffect(profile.nameEffect ?? "solid");
    setNameColor(profile.nameColor ?? "");
    setNameColorEnd(profile.nameColorEnd ?? "");
    setThemePrimary(profile.themePrimary);
    setThemeAccent(profile.themeAccent);
    setThemeAngle(profile.themeAngle ?? DEFAULT_THEME_ANGLE);
    setError("");
  }, [isOpen, profile]);

  const activeItem = NAV_ITEMS.find((i) => i.id === section) ?? NAV_ITEMS[0];
  const activeEffectSpec = effectSpecFor(nameEffect);

  const previewProfile: ServerProfile = {
    ...profile,
    displayName,
    pronouns,
    bio,
    nameFont,
    nameEffect,
    nameColor: nameColor.trim() || null,
    nameColorEnd: nameColorEnd.trim() || null,
    themePrimary,
    themeAccent,
    themeAngle,
  };

  const dirty =
    displayName !== profile.displayName ||
    pronouns !== profile.pronouns ||
    bio !== profile.bio ||
    nameFont !== profile.nameFont ||
    nameEffect !== (profile.nameEffect ?? "solid") ||
    nameColor.trim().toLowerCase() !== (profile.nameColor ?? "").toLowerCase() ||
    nameColorEnd.trim().toLowerCase() !== (profile.nameColorEnd ?? "").toLowerCase() ||
    themePrimary.toLowerCase() !== profile.themePrimary.toLowerCase() ||
    themeAccent.toLowerCase() !== profile.themeAccent.toLowerCase() ||
    themeAngle !== (profile.themeAngle ?? DEFAULT_THEME_ANGLE);

  const openPicker = (kind: ProfileMediaKind) => {
    pickKindRef.current = kind;
    const input = fileInputRef.current;
    if (!input) return;
    input.value = "";
    input.click();
  };

  const onFileSelected = (file: File | null) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type)) {
      setError("Format non pris en charge. Utilisez PNG, JPEG, GIF ou WebP.");
      return;
    }
    setError("");
    setCropState({ kind: pickKindRef.current, file });
  };

  const handleConfirmCrop = async (dataBase64: string) => {
    if (!cropState) return;
    setMediaBusy(cropState.kind);
    setError("");
    try {
      await onUploadMediaBytes(cropState.kind, dataBase64);
    } finally {
      setMediaBusy(null);
    }
  };

  const handleDeleteMedia = async (kind: ProfileMediaKind) => {
    setMediaBusy(kind);
    setError("");
    try {
      await onDeleteMedia(kind);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Suppression impossible. Réessayez.");
    } finally {
      setMediaBusy(null);
    }
  };

  const insertIntoBio = (snippet: string, wrapEnd = "") => {
    const el = bioInputRef.current;
    const start = el ? el.selectionStart ?? bio.length : bio.length;
    const end = el ? el.selectionEnd ?? start : start;
    const selected = bio.slice(start, end);
    const insertion = wrapEnd ? `${snippet}${selected}${wrapEnd}` : snippet;
    const candidate = bio.slice(0, start) + insertion + bio.slice(end);
    if (candidate.length > BIO_MAX_LEN) return;
    setBio(candidate);

    const nextCaret = wrapEnd
      ? start + snippet.length + selected.length
      : start + snippet.length;

    requestAnimationFrame(() => {
      const target = bioInputRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave({
        displayName,
        pronouns,
        bio,
        nameFont,
        nameEffect,
        nameColor: nameColor.trim(),
        nameColorEnd: nameColorEnd.trim(),
        themePrimary,
        themeAccent,
        themeAngle,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enregistrement impossible. Réessayez.");
    } finally {
      setSaving(false);
    }
  };

  const isDefaultGradient =
    themePrimary.toLowerCase() === DEFAULT_THEME_PRIMARY &&
    themeAccent.toLowerCase() === DEFAULT_THEME_ACCENT &&
    themeAngle === DEFAULT_THEME_ANGLE;
  const memberSince = formatMemberSince(profile.createdMs);
  const sampleName = displayName.trim() || account.displayName || account.username;

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        onChange={(e) => onFileSelected(e.target.files?.[0] ?? null)}
      />

      <Modal
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (!open && !cropState) onClose();
        }}
      >
        <Modal.Backdrop className="bg-black/55 backdrop-blur-[2px]">
          <Modal.Container placement="center" size="lg" className="mp-profile-editor-container p-4">
            <Modal.Dialog className="mp-profile-editor-dialog flex flex-row overflow-hidden border border-[var(--separator-secondary)] bg-[var(--mp-canvas)] text-[var(--mp-ink)] shadow-2xl">
              {/* Rail gauche : onglets verticaux HeroUI */}
              <aside className="flex w-[214px] shrink-0 flex-col border-r border-[var(--separator-secondary)] bg-[var(--mp-rail)]">
                <div className="px-4 pb-2 pt-5">
                  <p className="text-[11.5px] font-medium text-[var(--mp-muted)]">
                    Modifier le profil
                  </p>
                </div>

                <div className="flex-1 px-2.5 py-1.5">
                  <Tabs
                    orientation="vertical"
                    selectedKey={section}
                    onSelectionChange={(key) => setSection(String(key) as SectionId)}
                    className="mp-nav-tabs w-full"
                  >
                    <Tabs.ListContainer className="w-full">
                      <Tabs.List aria-label="Sections du profil" className="w-full">
                        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                          const active = section === id;
                          return (
                            <Tabs.Tab key={id} id={id}>
                              <Icon
                                size={15}
                                filled={active}
                                className={`shrink-0 ${active ? "text-[var(--mp-ink)]" : "opacity-80"}`}
                              />
                              <span className="truncate">{label}</span>
                              <Tabs.Indicator />
                            </Tabs.Tab>
                          );
                        })}
                      </Tabs.List>
                    </Tabs.ListContainer>
                  </Tabs>
                </div>

                {memberSince && (
                  <div className="border-t border-[var(--separator-secondary)] px-4 py-3">
                    <p className="text-[11px] text-[var(--mp-muted)]">Membre depuis</p>
                    <p className="mt-0.5 text-[12px] text-[var(--mp-ink)]">{memberSince}</p>
                  </div>
                )}
              </aside>

              {/* Panneau droit : en-tête + formulaire (gauche) + aperçu (droite) + pied */}
              <div className="flex min-w-0 flex-1 flex-col bg-[var(--mp-canvas)]">
                <header className="flex h-[60px] shrink-0 items-center justify-between border-b border-[var(--separator-secondary)] px-7">
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--mp-ink)]">
                      {activeItem.label}
                    </h2>
                    <p className="truncate text-[12px] text-[var(--mp-muted)]">
                      {activeItem.subtitle}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Fermer"
                    className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                  >
                    <X size={16} />
                  </button>
                </header>

                <div className="mp-scroll flex-1 overflow-y-auto px-7 py-6">
                  <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
                    {/* Colonne de contrôles */}
                    <div key={section} className="mp-tab-fade min-w-0 flex-1">
                      {/* === PROFIL === */}
                      {section === "profile" && (
                        <div className="space-y-6">
                          <TextField
                            value={displayName}
                            onChange={(v) => setDisplayName(v.slice(0, 40))}
                            className="w-full"
                          >
                            <Label className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                              Nom d'affichage
                            </Label>
                            <Description className="text-[12px] leading-[1.45] text-[var(--mp-muted)]">
                              Affiché à vos contacts et en tête de votre carte (40 caractères max).
                            </Description>
                            <Input
                              placeholder={account.displayName || account.username}
                              className="mt-1.5 h-10"
                            />
                          </TextField>

                          <div className="border-t border-[var(--separator-secondary)] pt-5">
                            <TextField
                              value={pronouns}
                              onChange={(v) => setPronouns(v.slice(0, 40))}
                              className="w-full"
                            >
                              <Label className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                                Pronoms
                              </Label>
                              <Description className="text-[12px] leading-[1.45] text-[var(--mp-muted)]">
                                Affichés discrètement à côté de votre identifiant. Laissez vide pour masquer.
                              </Description>
                              <Input
                                placeholder="ex. il/lui, elle/la, iel"
                                className="mt-1.5 h-10"
                              />
                            </TextField>
                          </div>

                          <div className="border-t border-[var(--separator-secondary)] pt-5">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <label
                                  htmlFor="mp-profile-bio"
                                  className="text-[13.5px] font-medium text-[var(--mp-ink)]"
                                >
                                  Bio
                                </label>
                                <p className="mt-0.5 text-[12px] leading-[1.45] text-[var(--mp-muted)]">
                                  Présentez-vous en quelques lignes. Prend en charge les émojis et le
                                  Markdown (<code className="font-mono text-[11px]">**gras**</code>,{" "}
                                  <code className="font-mono text-[11px]">*italique*</code>,{" "}
                                  <code className="font-mono text-[11px]">`code`</code>,{" "}
                                  <code className="font-mono text-[11px]">[lien](url)</code>, listes{" "}
                                  <code className="font-mono text-[11px]">- </code>).
                                </p>
                              </div>
                            </div>

                            {/* Barre d'outils fine */}
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-t-[9px] border border-b-0 border-[var(--field-border)] bg-[var(--mp-rail)] px-2 py-1.5">
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => insertIntoBio("**", "**")}
                                  title="Gras (**texte**)"
                                  aria-label="Gras"
                                  className="inline-flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-md px-1.5 text-[12px] font-bold text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                >
                                  G
                                </button>
                                <button
                                  type="button"
                                  onClick={() => insertIntoBio("*", "*")}
                                  title="Italique (*texte*)"
                                  aria-label="Italique"
                                  className="inline-flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-md px-1.5 text-[12px] italic text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                >
                                  I
                                </button>
                                <button
                                  type="button"
                                  onClick={() => insertIntoBio("~~", "~~")}
                                  title="Barré (~~texte~~)"
                                  aria-label="Barré"
                                  className="inline-flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-md px-1.5 text-[12px] line-through text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                >
                                  S
                                </button>
                                <button
                                  type="button"
                                  onClick={() => insertIntoBio("`", "`")}
                                  title="Code (`texte`)"
                                  aria-label="Code"
                                  className="inline-flex h-7 cursor-pointer items-center justify-center rounded-md px-1.5 font-mono text-[11px] text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                >
                                  {"</>"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => insertIntoBio("[", "](https://)")}
                                  title="Lien ([texte](https://...))"
                                  aria-label="Lien"
                                  className="inline-flex h-7 cursor-pointer items-center justify-center rounded-md px-1.5 text-[11.5px] text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                >
                                  Lien
                                </button>

                                <span className="mx-1 h-4 w-px bg-[var(--separator)]" />

                                <EmojiPickerPopover
                                  onSelect={(emoji) => insertIntoBio(emoji)}
                                  isDisabled={bio.length >= BIO_MAX_LEN}
                                />
                              </div>

                              <span
                                className={`text-[11px] tabular-nums ${
                                  bio.length >= BIO_MAX_LEN
                                    ? "font-medium text-[var(--mp-warning-ink)]"
                                    : "text-[var(--mp-muted)]"
                                }`}
                              >
                                {bio.length}/{BIO_MAX_LEN}
                              </span>
                            </div>

                            <TextArea
                              id="mp-profile-bio"
                              ref={bioInputRef}
                              value={bio}
                              onChange={(e) => setBio(e.target.value.slice(0, BIO_MAX_LEN))}
                              rows={4}
                              placeholder="Quelques mots sur vous… ex. **Dev** passionné de design ✨"
                              className="w-full rounded-t-none rounded-b-[9px] border-t-0 leading-relaxed"
                            />
                          </div>
                        </div>
                      )}

                      {/* === APPARENCE === */}
                      {section === "appearance" && (
                        <div className="space-y-8">
                          {/* Section Médias */}
                          <section>
                            <SectionHeading title="Médias" />
                            <div className="divide-y divide-[var(--separator-secondary)] border-y border-[var(--separator-secondary)]">
                              <EditorRow
                                label="Avatar"
                                description="Image affichée à côté de vos messages et sur votre carte."
                              >
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  isPending={mediaBusy === "avatar"}
                                  onPress={() => openPicker("avatar")}
                                >
                                  {({ isPending }) => (
                                    <>
                                      <span
                                        className={
                                          isPending
                                            ? "invisible flex items-center gap-1.5"
                                            : "flex items-center gap-1.5"
                                        }
                                      >
                                        <Upload size={13} />
                                        {profile.avatarUrl ? "Changer" : "Importer"}
                                      </span>
                                      {isPending && (
                                        <Spinner
                                          size="sm"
                                          color="current"
                                          className="pointer-events-none absolute text-white"
                                        />
                                      )}
                                    </>
                                  )}
                                </Button>
                                {profile.avatarUrl && (
                                  <Button
                                    size="sm"
                                    isIconOnly
                                    variant="ghost"
                                    isDisabled={mediaBusy === "avatar"}
                                    aria-label="Retirer l'avatar"
                                    onPress={() => void handleDeleteMedia("avatar")}
                                  >
                                    <Trash2 size={14} className="text-[var(--mp-muted)]" />
                                  </Button>
                                )}
                              </EditorRow>

                              <EditorRow
                                label="Bannière"
                                description="Image de couverture en haut de votre carte de profil."
                              >
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  isPending={mediaBusy === "banner"}
                                  onPress={() => openPicker("banner")}
                                >
                                  {({ isPending }) => (
                                    <>
                                      <span
                                        className={
                                          isPending
                                            ? "invisible flex items-center gap-1.5"
                                            : "flex items-center gap-1.5"
                                        }
                                      >
                                        <ImageIcon size={13} />
                                        {profile.bannerUrl ? "Changer" : "Importer"}
                                      </span>
                                      {isPending && (
                                        <Spinner
                                          size="sm"
                                          color="current"
                                          className="pointer-events-none absolute text-white"
                                        />
                                      )}
                                    </>
                                  )}
                                </Button>
                                {profile.bannerUrl && (
                                  <Button
                                    size="sm"
                                    isIconOnly
                                    variant="ghost"
                                    isDisabled={mediaBusy === "banner"}
                                    aria-label="Retirer la bannière"
                                    onPress={() => void handleDeleteMedia("banner")}
                                  >
                                    <Trash2 size={14} className="text-[var(--mp-muted)]" />
                                  </Button>
                                )}
                              </EditorRow>
                            </div>
                          </section>

                          {/* Section Style du pseudonyme */}
                          <section>
                            <SectionHeading
                              title="Pseudonyme"
                              description="Personnalisez la police, l'effet et la couleur de votre nom."
                              action={
                                activeEffectSpec.usesSecondColor ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const a = nameColor.trim() || "#6ea8fe";
                                      const b = nameColorEnd.trim() || "#f472b6";
                                      setNameColor(b);
                                      setNameColorEnd(a);
                                    }}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                  >
                                    <ArrowLeftRight size={11} />
                                    Inverser
                                  </button>
                                ) : undefined
                              }
                            />
                            <div className="divide-y divide-[var(--separator-secondary)] border-y border-[var(--separator-secondary)]">
                              <EditorRow label="Police">
                                <Select
                                  selectedKey={nameFont}
                                  onSelectionChange={(k) => {
                                    if (k != null) setNameFont(String(k) as NameFontId);
                                  }}
                                  aria-label="Police du nom"
                                  className="w-[186px]"
                                >
                                  <Select.Trigger className="h-9">
                                    <Select.Value>
                                      {() => {
                                        const spec = fontSpecFor(nameFont);
                                        return (
                                          <span
                                            style={{
                                              fontFamily: spec.fontFamily,
                                              fontWeight: spec.fontWeight ?? 600,
                                              letterSpacing: spec.letterSpacing,
                                            }}
                                            className="truncate text-[13.5px]"
                                          >
                                            {spec.label}
                                          </span>
                                        );
                                      }}
                                    </Select.Value>
                                    <Select.Indicator />
                                  </Select.Trigger>
                                  <Select.Popover>
                                    <ListBox>
                                      {NAME_FONTS.map((f) => (
                                        <ListBox.Item
                                          key={f.id}
                                          id={f.id}
                                          textValue={f.label}
                                          className="flex flex-col items-start gap-0.5 py-2"
                                        >
                                          <span
                                            style={{
                                              fontFamily: f.fontFamily,
                                              fontWeight: f.fontWeight ?? 600,
                                              letterSpacing: f.letterSpacing,
                                            }}
                                            className="truncate text-[14px] leading-tight text-[var(--mp-ink)]"
                                          >
                                            {sampleName}
                                          </span>
                                          <span className="text-[11px] text-[var(--mp-muted)]">
                                            {f.label}
                                          </span>
                                        </ListBox.Item>
                                      ))}
                                    </ListBox>
                                  </Select.Popover>
                                </Select>
                              </EditorRow>

                              <EditorRow label="Effet">
                                <Select
                                  selectedKey={nameEffect}
                                  onSelectionChange={(k) => {
                                    if (k != null) setNameEffect(String(k) as NameEffectId);
                                  }}
                                  aria-label="Effet du nom"
                                  className="w-[186px]"
                                >
                                  <Select.Trigger className="h-9">
                                    <Select.Value>{() => activeEffectSpec.label}</Select.Value>
                                    <Select.Indicator />
                                  </Select.Trigger>
                                  <Select.Popover>
                                    <ListBox>
                                      {NAME_EFFECTS.map((fx) => {
                                        const fxPreview = getNameTextProps(
                                          nameFont,
                                          fx.id,
                                          nameColor.trim() || null,
                                          nameColorEnd.trim() || null,
                                          13
                                        );
                                        return (
                                          <ListBox.Item
                                            key={fx.id}
                                            id={fx.id}
                                            textValue={fx.label}
                                            className="flex items-center justify-between gap-3 py-2 pr-3"
                                          >
                                            <span className="text-[13px] text-[var(--mp-ink)]">
                                              {fx.label}
                                            </span>
                                            <span
                                              className={`${fxPreview.className} leading-tight`}
                                              style={fxPreview.style}
                                            >
                                              Aa
                                            </span>
                                          </ListBox.Item>
                                        );
                                      })}
                                    </ListBox>
                                  </Select.Popover>
                                </Select>
                              </EditorRow>

                              <EditorRow
                                label={activeEffectSpec.usesSecondColor ? "Couleurs" : "Couleur"}
                                description={
                                  activeEffectSpec.usesSecondColor
                                    ? "Teintes de départ et de fin de l'effet."
                                    : "Laissez par défaut pour suivre le thème."
                                }
                              >
                                {activeEffectSpec.usesSecondColor ? (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <FreeColorPicker
                                      label="Départ"
                                      hideLabel
                                      value={nameColor}
                                      fallback="#6ea8fe"
                                      onChange={setNameColor}
                                      onClear={() => setNameColor("")}
                                      className="w-[126px]"
                                    />
                                    <FreeColorPicker
                                      label="Fin"
                                      hideLabel
                                      value={nameColorEnd}
                                      fallback="#f472b6"
                                      onChange={setNameColorEnd}
                                      onClear={() => setNameColorEnd("")}
                                      className="w-[126px]"
                                    />
                                  </div>
                                ) : (
                                  <FreeColorPicker
                                    label="Couleur du nom"
                                    hideLabel
                                    value={nameColor}
                                    fallback="#6ea8fe"
                                    onChange={setNameColor}
                                    onClear={() => setNameColor("")}
                                    className="w-[186px]"
                                  />
                                )}
                              </EditorRow>
                            </div>
                          </section>

                          {/* Section Fond de la carte */}
                          <section>
                            <SectionHeading
                              title="Fond de la carte"
                              description="Ajustez le dégradé affiché derrière vos informations."
                              action={
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setThemePrimary(themeAccent);
                                      setThemeAccent(themePrimary);
                                    }}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                  >
                                    <ArrowLeftRight size={11} />
                                    Inverser
                                  </button>
                                  {!isDefaultGradient && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setThemePrimary(DEFAULT_THEME_PRIMARY);
                                        setThemeAccent(DEFAULT_THEME_ACCENT);
                                        setThemeAngle(DEFAULT_THEME_ANGLE);
                                      }}
                                      className="cursor-pointer rounded-md px-2 py-1 text-[11.5px] text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                    >
                                      Réinitialiser
                                    </button>
                                  )}
                                </div>
                              }
                            />

                            <div className="space-y-4 border-y border-[var(--separator-secondary)] py-4">
                              {/* Fine barre d'aperçu continue au lieu d'un bloc sombre massif */}
                              <div className="flex items-center gap-3">
                                <div
                                  className="h-3.5 flex-1 rounded-full border border-[var(--border-tertiary)]"
                                  style={{
                                    background: `linear-gradient(${themeAngle}deg, ${themePrimary} 0%, ${themeAccent} 100%)`,
                                  }}
                                />
                                <span className="shrink-0 text-[11px] tabular-nums text-[var(--mp-muted)]">
                                  {isDefaultGradient ? "Par défaut" : `${themeAngle}°`}
                                </span>
                              </div>

                              <div className="grid grid-cols-2 gap-3">
                                <FreeColorPicker
                                  label="Départ"
                                  value={themePrimary}
                                  fallback={DEFAULT_THEME_PRIMARY}
                                  onChange={setThemePrimary}
                                />
                                <FreeColorPicker
                                  label="Fin"
                                  value={themeAccent}
                                  fallback={DEFAULT_THEME_ACCENT}
                                  onChange={setThemeAccent}
                                />
                              </div>

                              <div className="pt-0.5">
                                <Slider
                                  value={themeAngle}
                                  onChange={(v) => setThemeAngle(Array.isArray(v) ? v[0] : v)}
                                  minValue={0}
                                  maxValue={360}
                                  step={5}
                                  className="w-full"
                                >
                                  <div className="flex items-center justify-between">
                                    <Label className="text-[12.5px] font-medium text-[var(--mp-ink)]">
                                      Angle du dégradé
                                    </Label>
                                    <span className="text-[12px] tabular-nums text-[var(--mp-muted)]">
                                      {themeAngle}°
                                    </span>
                                  </div>
                                  <Slider.Track>
                                    <Slider.Fill />
                                    <Slider.Thumb />
                                  </Slider.Track>
                                </Slider>
                              </div>
                            </div>
                          </section>
                        </div>
                      )}

                      {/* === EFFETS === */}
                      {section === "effects" && (
                        <div>
                          <div className="divide-y divide-[var(--separator-secondary)] border-y border-[var(--separator-secondary)]">
                            <EffectRow
                              title="Plaque nominative"
                              description="Arrière-plan illustré derrière votre nom dans les listes et la carte."
                              count={NAMEPLATE_OPTIONS.length}
                            />
                            <EffectRow
                              title="Décoration d'avatar"
                              description="Ornement affiché par-dessus la bordure de votre photo."
                              count={AVATAR_DECORATION_OPTIONS.length}
                            />
                            <EffectRow
                              title="Effet de profil"
                              description="Animation superposée à votre carte lors de sa consultation."
                              count={PROFILE_EFFECT_OPTIONS.length}
                            />
                            <EffectRow
                              title="Cadre"
                              description="Contour décoratif entourant l'ensemble de votre carte."
                              count={PROFILE_FRAME_OPTIONS.length}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Aperçu en direct strictement à droite */}
                    <aside className="w-full shrink-0 lg:sticky lg:top-0 lg:w-[292px] lg:border-l lg:border-[var(--separator-secondary)] lg:pl-7">
                      <div className="mb-3 flex items-center justify-between">
                        <p className="text-[12px] font-medium text-[var(--mp-muted)]">
                          Aperçu en direct
                        </p>
                      </div>
                      <ProfileCard
                        account={account}
                        profile={previewProfile}
                        initials={initials}
                        presence={presence}
                        onEditAvatar={() => openPicker("avatar")}
                        onEditBanner={() => openPicker("banner")}
                        mediaBusy={mediaBusy}
                      />
                      <p className="mt-3 text-[11.5px] leading-[1.45] text-[var(--mp-muted)]">
                        Cliquez directement sur l'avatar ou la bannière pour les modifier.
                      </p>
                    </aside>
                  </div>
                </div>

                {/* Pied fixe */}
                <footer className="flex shrink-0 items-center justify-between gap-4 border-t border-[var(--separator-secondary)] bg-[var(--mp-canvas)] px-7 py-3.5">
                  <div className="min-w-0">
                    {error ? (
                      <p className="truncate text-[12.5px] text-[var(--mp-danger-ink)]">{error}</p>
                    ) : dirty ? (
                      <p className="text-[12px] text-[var(--mp-muted)]">
                        Modifications non enregistrées
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button size="sm" variant="ghost" onPress={onClose} isDisabled={saving}>
                      Annuler
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      isPending={saving}
                      isDisabled={!dirty}
                      onPress={() => void handleSave()}
                    >
                      {({ isPending }) => (
                        <>
                          <span className={isPending ? "invisible" : undefined}>Enregistrer</span>
                          {isPending && (
                            <Spinner
                              size="sm"
                              color="current"
                              className="pointer-events-none absolute text-white"
                            />
                          )}
                        </>
                      )}
                    </Button>
                  </div>
                </footer>
              </div>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <ImageCropModal
        isOpen={Boolean(cropState)}
        onClose={() => setCropState(null)}
        kind={cropState?.kind ?? "avatar"}
        file={cropState?.file ?? null}
        onConfirm={handleConfirmCrop}
      />
    </>
  );
}
