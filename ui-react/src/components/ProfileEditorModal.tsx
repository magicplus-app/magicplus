import { useEffect, useState } from "react";
import { Button, Input, Modal, TextArea } from "@heroui/react";
import {
  AVATAR_DECORATION_OPTIONS,
  NAME_COLOR_PRESETS,
  NAME_FONTS,
  NAMEPLATE_OPTIONS,
  PROFILE_EFFECT_OPTIONS,
  PROFILE_FRAME_OPTIONS,
  THEME_PRESETS,
  formatMemberSince,
} from "../lib/profileAssets";
import type {
  AccountInfo,
  NameFontId,
  PresenceKind,
  ProfileMediaKind,
  ProfileUpdatePatch,
  ServerProfile,
} from "../lib/types";
import { X } from "./Icons";
import { ProfileCard } from "./ProfileCard";

type EditorTab = "identity" | "appearance" | "effects";

const TABS: Array<{ id: EditorTab; label: string }> = [
  { id: "identity", label: "Identité" },
  { id: "appearance", label: "Apparence" },
  { id: "effects", label: "Effets" },
];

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
    <div className="flex items-baseline justify-between gap-4 py-3.5">
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">{title}</p>
        <p className="mt-0.5 text-[12.5px] leading-[1.45] text-[var(--mp-muted)]">
          {description}
        </p>
      </div>
      <span className="shrink-0 whitespace-nowrap text-[12px] text-[var(--mp-muted)]">
        {count > 0 ? `${count} dispo` : "Aucun visuel"}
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
  onUploadMedia,
  onDeleteMedia,
}: {
  isOpen: boolean;
  onClose: () => void;
  account: AccountInfo;
  profile: ServerProfile;
  initials: string;
  presence: PresenceKind;
  onSave: (patch: ProfileUpdatePatch) => Promise<void>;
  onUploadMedia: (kind: ProfileMediaKind) => Promise<ServerProfile | null>;
  onDeleteMedia: (kind: ProfileMediaKind) => Promise<ServerProfile>;
}) {
  const [tab, setTab] = useState<EditorTab>("identity");
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [pronouns, setPronouns] = useState(profile.pronouns);
  const [customStatus, setCustomStatus] = useState(profile.customStatus);
  const [bio, setBio] = useState(profile.bio);
  const [nameFont, setNameFont] = useState<NameFontId>(profile.nameFont);
  const [nameColor, setNameColor] = useState<string | null>(profile.nameColor);
  const [themePrimary, setThemePrimary] = useState(profile.themePrimary);
  const [themeAccent, setThemeAccent] = useState(profile.themeAccent);
  const [saving, setSaving] = useState(false);
  const [mediaBusy, setMediaBusy] = useState<ProfileMediaKind | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setDisplayName(profile.displayName);
    setPronouns(profile.pronouns);
    setCustomStatus(profile.customStatus);
    setBio(profile.bio);
    setNameFont(profile.nameFont);
    setNameColor(profile.nameColor);
    setThemePrimary(profile.themePrimary);
    setThemeAccent(profile.themeAccent);
    setError("");
  }, [isOpen, profile]);

  const previewProfile: ServerProfile = {
    ...profile,
    displayName,
    pronouns,
    customStatus,
    bio,
    nameFont,
    nameColor,
    themePrimary,
    themeAccent,
  };

  const dirty =
    displayName !== profile.displayName ||
    pronouns !== profile.pronouns ||
    customStatus !== profile.customStatus ||
    bio !== profile.bio ||
    nameFont !== profile.nameFont ||
    nameColor !== profile.nameColor ||
    themePrimary.toLowerCase() !== profile.themePrimary.toLowerCase() ||
    themeAccent.toLowerCase() !== profile.themeAccent.toLowerCase();

  const handleSave = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave({
        displayName,
        pronouns,
        customStatus,
        bio,
        nameFont,
        nameColor: nameColor ?? "",
        themePrimary,
        themeAccent,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enregistrement impossible. Réessayez.");
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async (kind: ProfileMediaKind) => {
    setMediaBusy(kind);
    setError("");
    try {
      await onUploadMedia(kind);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import impossible. Vérifiez le fichier.");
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

  const memberSince = formatMemberSince(profile.createdMs);
  const isDefaultTheme =
    themePrimary.toLowerCase() === "#1d1d1d" && themeAccent.toLowerCase() === "#121212";

  return (
    <Modal isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Backdrop className="bg-black/60 backdrop-blur-[2px]">
        <Modal.Container
          placement="center"
          size="lg"
          className="mp-profile-editor-container p-4"
        >
          <Modal.Dialog className="mp-profile-editor-dialog flex flex-col overflow-hidden border border-[var(--border-secondary)] bg-[var(--mp-canvas)] px-7 pb-5 pt-6 text-[var(--mp-ink)] shadow-[var(--overlay-shadow)]">
            {/* Titre posé directement sur la surface */}
            <div className="flex shrink-0 items-center justify-between gap-4">
              <h2 className="text-[18px] font-semibold leading-[1.2] tracking-[-0.015em] text-[var(--mp-ink)]">
                Modifier le profil
              </h2>
              <button
                type="button"
                aria-label="Fermer la fenêtre"
                onClick={onClose}
                className="-mr-1.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] text-[var(--mp-muted)] transition-[background-color,color,transform] duration-150 ease-out hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)]"
              >
                <X size={16} />
              </button>
            </div>

            {/* Onglets texte soulignés, sans conteneur pilule */}
            <nav
              role="tablist"
              aria-label="Sections du profil"
              className="mt-4 flex shrink-0 items-center gap-6 border-b border-[var(--separator)]"
            >
              {TABS.map((item) => {
                const selected = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(item.id)}
                    className={`relative cursor-pointer rounded-[4px] pb-2.5 text-[13.5px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)] ${
                      selected
                        ? "font-medium text-[var(--mp-ink)]"
                        : "text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
                    }`}
                  >
                    {item.label}
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-[-1px] h-[2px] rounded-full bg-[var(--mp-ink)]"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Contenu 2 colonnes directement sur la même surface, groupé par l'espace */}
            <div className="mt-6 flex min-h-0 flex-1 flex-col gap-8 md:flex-row">
              {/* Colonne formulaire */}
              <div className="mp-scroll min-h-[300px] max-h-[54vh] min-w-0 flex-1 overflow-y-auto overscroll-contain pr-1">
                {tab === "identity" && (
                  <div key="identity" className="mp-tab-fade space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="mp-prof-name"
                        className="block text-[13px] font-medium text-[var(--mp-ink)]"
                      >
                        Nom d'affichage
                      </label>
                      <Input
                        id="mp-prof-name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        maxLength={40}
                        placeholder={account.username}
                        className="w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="mp-prof-pronouns"
                        className="block text-[13px] font-medium text-[var(--mp-ink)]"
                      >
                        Pronoms
                      </label>
                      <Input
                        id="mp-prof-pronouns"
                        value={pronouns}
                        onChange={(e) => setPronouns(e.target.value)}
                        maxLength={40}
                        placeholder="Il/Lui, Elle/La…"
                        className="w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between">
                        <label
                          htmlFor="mp-prof-status"
                          className="text-[13px] font-medium text-[var(--mp-ink)]"
                        >
                          Statut
                        </label>
                        {customStatus.length > 0 && (
                          <span className="text-[11.5px] tabular-nums text-[var(--mp-muted)]">
                            {customStatus.length}/80
                          </span>
                        )}
                      </div>
                      <Input
                        id="mp-prof-status"
                        value={customStatus}
                        onChange={(e) => setCustomStatus(e.target.value)}
                        maxLength={80}
                        placeholder="Affiché à côté de votre avatar"
                        className="w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between">
                        <label
                          htmlFor="mp-prof-bio"
                          className="text-[13px] font-medium text-[var(--mp-ink)]"
                        >
                          Bio
                        </label>
                        {bio.length > 0 && (
                          <span className="text-[11.5px] tabular-nums text-[var(--mp-muted)]">
                            {bio.length}/190
                          </span>
                        )}
                      </div>
                      <TextArea
                        id="mp-prof-bio"
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        maxLength={190}
                        rows={3}
                        placeholder="Quelques lignes sur vous"
                        className="w-full resize-none"
                      />
                    </div>
                  </div>
                )}

                {tab === "appearance" && (
                  <div key="appearance" className="mp-tab-fade space-y-6">
                    {/* Avatar & Bannière côte à côte */}
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <p className="text-[13px] font-medium text-[var(--mp-ink)]">Avatar</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            isPending={mediaBusy === "avatar"}
                            onPress={() => void handleUpload("avatar")}
                          >
                            Importer
                          </Button>
                          {profile.customAvatar && (
                            <Button
                              size="sm"
                              variant="ghost"
                              isPending={mediaBusy === "avatar"}
                              onPress={() => void handleDeleteMedia("avatar")}
                            >
                              Retirer
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <p className="text-[13px] font-medium text-[var(--mp-ink)]">Bannière</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            isPending={mediaBusy === "banner"}
                            onPress={() => void handleUpload("banner")}
                          >
                            Importer
                          </Button>
                          {profile.bannerUrl && (
                            <Button
                              size="sm"
                              variant="ghost"
                              isPending={mediaBusy === "banner"}
                              onPress={() => void handleDeleteMedia("banner")}
                            >
                              Retirer
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Police du nom */}
                    <div className="space-y-2.5">
                      <p className="text-[13px] font-medium text-[var(--mp-ink)]">Police du nom</p>
                      <div className="grid grid-cols-4 gap-2">
                        {NAME_FONTS.map((f) => {
                          const selected = nameFont === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setNameFont(f.id)}
                              className={`cursor-pointer rounded-[8px] border px-2 py-2 text-center text-[13px] transition-[border-color,background-color,color,transform] duration-150 ease-out active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)] ${
                                selected
                                  ? "border-[var(--mp-ink)] bg-[var(--mp-rail-active)] font-semibold text-[var(--mp-ink)]"
                                  : "border-[var(--border-secondary)] text-[var(--mp-muted)] hover:border-[var(--border-tertiary)] hover:text-[var(--mp-ink)]"
                              }`}
                              style={{
                                fontFamily: f.fontFamily,
                                letterSpacing: f.letterSpacing,
                              }}
                            >
                              {f.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Couleur du nom */}
                    <div className="space-y-2.5">
                      <div className="flex items-baseline justify-between">
                        <p className="text-[13px] font-medium text-[var(--mp-ink)]">
                          Couleur du nom
                        </p>
                        {nameColor && (
                          <button
                            type="button"
                            onClick={() => setNameColor(null)}
                            className="cursor-pointer text-[12px] text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
                          >
                            Réinitialiser
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {NAME_COLOR_PRESETS.map((hex) => {
                          const selected = nameColor?.toLowerCase() === hex.toLowerCase();
                          return (
                            <button
                              key={hex}
                              type="button"
                              aria-label={`Couleur ${hex}`}
                              aria-pressed={selected}
                              onClick={() => setNameColor(hex)}
                              className={`h-6 w-6 cursor-pointer rounded-full outline-1 -outline-offset-1 outline-black/15 transition-transform duration-150 ease-out hover:scale-105 active:scale-[0.96] dark:outline-white/15 ${
                                selected ? "ring-2 ring-[var(--mp-ink)] ring-offset-2 ring-offset-[var(--mp-canvas)]" : ""
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          );
                        })}
                        <label className="relative ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] px-1 text-[12px] text-[var(--mp-muted)] hover:text-[var(--mp-ink)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--mp-signal)]">
                          <span
                            aria-hidden="true"
                            className="h-5 w-5 rounded-full border border-dashed border-[var(--border-tertiary)]"
                            style={{ backgroundColor: nameColor ?? "transparent" }}
                          />
                          <input
                            type="color"
                            aria-label="Choisir une couleur libre pour le nom"
                            value={nameColor ?? "#ededed"}
                            onChange={(e) => setNameColor(e.target.value)}
                            className="sr-only"
                          />
                          Libre
                        </label>
                      </div>
                    </div>

                    {/* Couleurs de la carte */}
                    <div className="space-y-2.5">
                      <div className="flex items-baseline justify-between">
                        <p className="text-[13px] font-medium text-[var(--mp-ink)]">
                          Couleurs de la carte
                        </p>
                        {!isDefaultTheme && (
                          <button
                            type="button"
                            onClick={() => {
                              setThemePrimary("#1d1d1d");
                              setThemeAccent("#121212");
                            }}
                            className="cursor-pointer text-[12px] text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
                          >
                            Réinitialiser
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {THEME_PRESETS.map((preset) => {
                          const selected =
                            themePrimary.toLowerCase() === preset.primary.toLowerCase() &&
                            themeAccent.toLowerCase() === preset.accent.toLowerCase();
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              title={preset.label}
                              aria-label={preset.label}
                              aria-pressed={selected}
                              onClick={() => {
                                setThemePrimary(preset.primary);
                                setThemeAccent(preset.accent);
                              }}
                              className={`h-7 w-10 cursor-pointer rounded-[7px] outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 ease-out hover:scale-105 active:scale-[0.96] dark:outline-white/10 ${
                                selected
                                  ? "ring-2 ring-[var(--mp-ink)] ring-offset-2 ring-offset-[var(--mp-canvas)]"
                                  : ""
                              }`}
                              style={{
                                background: `linear-gradient(135deg, ${preset.primary} 0%, ${preset.accent} 100%)`,
                              }}
                            />
                          );
                        })}
                        <label className="relative ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] px-1 text-[12px] text-[var(--mp-muted)] hover:text-[var(--mp-ink)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--mp-signal)]">
                          <span
                            aria-hidden="true"
                            className="h-5 w-5 rounded-[5px] outline-1 -outline-offset-1 outline-black/15 dark:outline-white/15"
                            style={{ backgroundColor: themePrimary }}
                          />
                          <input
                            type="color"
                            aria-label="Couleur principale de la carte"
                            value={themePrimary}
                            onChange={(e) => setThemePrimary(e.target.value)}
                            className="sr-only"
                          />
                          Fond
                        </label>
                        <label className="relative inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] px-1 text-[12px] text-[var(--mp-muted)] hover:text-[var(--mp-ink)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--mp-signal)]">
                          <span
                            aria-hidden="true"
                            className="h-5 w-5 rounded-[5px] outline-1 -outline-offset-1 outline-black/15 dark:outline-white/15"
                            style={{ backgroundColor: themeAccent }}
                          />
                          <input
                            type="color"
                            aria-label="Couleur secondaire de la carte"
                            value={themeAccent}
                            onChange={(e) => setThemeAccent(e.target.value)}
                            className="sr-only"
                          />
                          Accent
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                {tab === "effects" && (
                  <div key="effects" className="mp-tab-fade divide-y divide-[var(--separator)]">
                    <EffectRow
                      title="Plaque nominative"
                      description="Fond affiché derrière votre nom."
                      count={NAMEPLATE_OPTIONS.length}
                    />
                    <EffectRow
                      title="Décoration d'avatar"
                      description="Ornement affiché autour de votre photo."
                      count={AVATAR_DECORATION_OPTIONS.length}
                    />
                    <EffectRow
                      title="Effet de profil"
                      description="Animation légère sur votre carte."
                      count={PROFILE_EFFECT_OPTIONS.length}
                    />
                    <EffectRow
                      title="Cadre de profil"
                      description="Bordure spéciale autour de votre carte."
                      count={PROFILE_FRAME_OPTIONS.length}
                    />
                  </div>
                )}
              </div>

              {/* Colonne carte : directement sur la surface, cliquable pour importer avatar / bannière */}
              <div className="flex w-full shrink-0 flex-col md:w-[272px]">
                <ProfileCard
                  account={account}
                  profile={previewProfile}
                  initials={initials}
                  presence={presence}
                  onEditAvatar={() => void handleUpload("avatar")}
                  onEditBanner={() => void handleUpload("banner")}
                  mediaBusy={mediaBusy}
                />
                {memberSince && (
                  <p className="mt-3 text-[12px] text-[var(--mp-muted)]">
                    Membre depuis {memberSince}
                  </p>
                )}
              </div>
            </div>

            {/* Pied de fenêtre épuré */}
            <div className="mt-6 flex shrink-0 items-center justify-between gap-4 border-t border-[var(--separator)] pt-4">
              <p className="min-w-0 truncate text-[12.5px] text-[var(--mp-danger-ink)]">
                {error}
              </p>
              <div className="flex shrink-0 items-center gap-2">
                <Button size="sm" variant="ghost" onPress={onClose} isDisabled={saving}>
                  Annuler
                </Button>
                <Button
                  size="sm"
                  variant={dirty ? "primary" : "outline"}
                  isPending={saving}
                  isDisabled={!dirty && !saving}
                  onPress={() => void handleSave()}
                >
                  Enregistrer
                </Button>
              </div>
            </div>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
