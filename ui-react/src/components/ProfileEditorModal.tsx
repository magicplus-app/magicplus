import { useEffect, useState } from "react";
import { Button, Input, Modal, Tabs, TextArea } from "@heroui/react";
import {
  AVATAR_DECORATION_OPTIONS,
  NAME_COLOR_PRESETS,
  NAME_FONTS,
  NAMEPLATE_OPTIONS,
  PROFILE_EFFECT_OPTIONS,
  PROFILE_FRAME_OPTIONS,
  PRONOUN_SUGGESTIONS,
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
import { ImageIcon, Trash2, Upload, X } from "./Icons";
import { ProfileCard } from "./ProfileCard";

type EditorTab = "identity" | "appearance" | "effects";

function AssetSlotCard({
  title,
  description,
  count,
}: {
  title: string;
  description: string;
  count: number;
}) {
  return (
    <div className="flex flex-col justify-between gap-2.5 rounded-[10px] border border-dashed border-[var(--border-tertiary)] bg-[var(--surface)]/80 p-3.5">
      <div>
        <p className="text-[13px] font-medium text-[var(--mp-ink)]">{title}</p>
        <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--mp-muted)]">{description}</p>
      </div>
      <span className="w-fit rounded-[6px] border border-[var(--border-secondary)] bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] font-medium text-[var(--mp-muted)]">
        {count > 0 ? `${count} disponible${count > 1 ? "s" : ""}` : "Aucun élément pour l'instant"}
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
      setError(e instanceof Error ? e.message : "Enregistrement impossible");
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
      setError(e instanceof Error ? e.message : "Import impossible");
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
      setError(e instanceof Error ? e.message : "Suppression impossible");
    } finally {
      setMediaBusy(null);
    }
  };

  const memberSince = formatMemberSince(profile.createdMs);

  return (
    <Modal isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Backdrop className="bg-black/65 backdrop-blur-[2px]">
        <Modal.Container
          placement="center"
          size="lg"
          className="mp-profile-editor-container p-4"
        >
          <Modal.Dialog className="mp-profile-editor-dialog flex flex-col overflow-hidden border border-[var(--border-tertiary)] bg-[var(--mp-canvas)] shadow-[var(--overlay-shadow)]">
            {/* En-tête compact */}
            <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-[var(--separator-secondary)] bg-[var(--mp-rail)] px-5">
              <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                Modifier le profil
              </h2>
              <button
                type="button"
                aria-label="Fermer"
                onClick={onClose}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
              >
                <X size={16} />
              </button>
            </header>

            {/* Corps 2 colonnes compact : éditeur à gauche, aperçu fixe à droite */}
            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
              {/* Colonne gauche */}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col border-b border-[var(--separator-secondary)] md:border-b-0 md:border-r">
                <div className="shrink-0 border-b border-[var(--separator-secondary)] px-5 py-2.5">
                  <Tabs
                    className="w-fit"
                    selectedKey={tab}
                    onSelectionChange={(key) => setTab(String(key) as EditorTab)}
                  >
                    <Tabs.ListContainer className="w-max">
                      <Tabs.List aria-label="Sections du profil" className="flex-nowrap">
                        <Tabs.Tab id="identity" className="h-7 px-3 text-[12.5px]">
                          Identité
                          <Tabs.Indicator />
                        </Tabs.Tab>
                        <Tabs.Tab id="appearance" className="h-7 px-3 text-[12.5px]">
                          Apparence
                          <Tabs.Indicator />
                        </Tabs.Tab>
                        <Tabs.Tab id="effects" className="h-7 px-3 text-[12.5px]">
                          Effets et cadres
                          <Tabs.Indicator />
                        </Tabs.Tab>
                      </Tabs.List>
                    </Tabs.ListContainer>
                  </Tabs>
                </div>

                <div className="mp-scroll h-[430px] overflow-y-auto px-5 py-4">
                  {tab === "identity" && (
                    <div key="identity" className="mp-tab-fade space-y-4">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="mp-prof-name"
                          className="text-[12.5px] font-medium text-[var(--mp-ink)]"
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
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="mp-prof-pronouns"
                            className="text-[12.5px] font-medium text-[var(--mp-ink)]"
                          >
                            Pronoms
                          </label>
                          <div className="flex items-center gap-1">
                            {PRONOUN_SUGGESTIONS.map((s) => (
                              <button
                                key={s}
                                type="button"
                                onClick={() => setPronouns(s)}
                                className="cursor-pointer rounded-[6px] border border-[var(--border-secondary)] px-2 py-0.5 text-[11px] text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                              >
                                {s}
                              </button>
                            ))}
                          </div>
                        </div>
                        <Input
                          id="mp-prof-pronouns"
                          value={pronouns}
                          onChange={(e) => setPronouns(e.target.value)}
                          maxLength={40}
                          placeholder="Ajoutez vos pronoms"
                          className="w-full"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="mp-prof-status"
                            className="text-[12.5px] font-medium text-[var(--mp-ink)]"
                          >
                            Statut personnalisé
                          </label>
                          <span className="text-[11px] tabular-nums text-[var(--mp-muted)]">
                            {customStatus.length}/80
                          </span>
                        </div>
                        <Input
                          id="mp-prof-status"
                          value={customStatus}
                          onChange={(e) => setCustomStatus(e.target.value)}
                          maxLength={80}
                          placeholder="Ex. Disponible pour discuter"
                          className="w-full"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="mp-prof-bio"
                            className="text-[12.5px] font-medium text-[var(--mp-ink)]"
                          >
                            Bio
                          </label>
                          <span className="text-[11px] tabular-nums text-[var(--mp-muted)]">
                            {bio.length}/190
                          </span>
                        </div>
                        <TextArea
                          id="mp-prof-bio"
                          value={bio}
                          onChange={(e) => setBio(e.target.value)}
                          maxLength={190}
                          rows={4}
                          placeholder="Quelques mots à propos de vous…"
                          className="w-full resize-none"
                        />
                      </div>

                      {memberSince && (
                        <div className="flex items-center justify-between border-t border-[var(--separator-secondary)] pt-3">
                          <span className="text-[12.5px] text-[var(--mp-muted)]">
                            Membre depuis
                          </span>
                          <span className="text-[12.5px] font-medium text-[var(--mp-ink)]">
                            {memberSince}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {tab === "appearance" && (
                    <div key="appearance" className="mp-tab-fade space-y-5">
                      {/* Avatar */}
                      <div className="space-y-1.5">
                        <p className="text-[12.5px] font-medium text-[var(--mp-ink)]">Avatar</p>
                        <p className="text-[12px] text-[var(--mp-muted)]">
                          PNG, JPEG, GIF ou WebP (6 Mo max), enregistré sur le serveur.
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            isPending={mediaBusy === "avatar"}
                            onPress={() => void handleUpload("avatar")}
                          >
                            <Upload size={14} />
                            Importer un avatar
                          </Button>
                          {profile.customAvatar && (
                            <Button
                              size="sm"
                              variant="ghost"
                              isPending={mediaBusy === "avatar"}
                              onPress={() => void handleDeleteMedia("avatar")}
                            >
                              <Trash2 size={14} />
                              Reprendre l'avatar Discord
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Bannière */}
                      <div className="space-y-1.5 border-t border-[var(--separator-secondary)] pt-4">
                        <p className="text-[12.5px] font-medium text-[var(--mp-ink)]">Bannière</p>
                        <p className="text-[12px] text-[var(--mp-muted)]">
                          Format recommandé 5:2 (PNG, JPEG, GIF ou WebP, 6 Mo max).
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            isPending={mediaBusy === "banner"}
                            onPress={() => void handleUpload("banner")}
                          >
                            <ImageIcon size={14} />
                            Importer une bannière
                          </Button>
                          {profile.bannerUrl && (
                            <Button
                              size="sm"
                              variant="ghost"
                              isPending={mediaBusy === "banner"}
                              onPress={() => void handleDeleteMedia("banner")}
                            >
                              <Trash2 size={14} />
                              Retirer la bannière
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Style du pseudonyme */}
                      <div className="space-y-2.5 border-t border-[var(--separator-secondary)] pt-4">
                        <p className="text-[12.5px] font-medium text-[var(--mp-ink)]">
                          Style du pseudonyme
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {NAME_FONTS.map((f) => {
                            const selected = nameFont === f.id;
                            return (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setNameFont(f.id)}
                                className={`flex cursor-pointer flex-col items-start rounded-[8px] border px-3 py-2 text-left transition-colors ${
                                  selected
                                    ? "border-[var(--mp-signal)] bg-[var(--mp-rail-active)] text-[var(--mp-ink)]"
                                    : "border-[var(--border-secondary)] bg-[var(--surface)] text-[var(--mp-muted)] hover:border-[var(--border-tertiary)] hover:text-[var(--mp-ink)]"
                                }`}
                              >
                                <span
                                  className="truncate text-[14px] font-semibold text-[var(--mp-ink)]"
                                  style={{
                                    fontFamily: f.fontFamily,
                                    letterSpacing: f.letterSpacing,
                                  }}
                                >
                                  {displayName.trim() || account.username}
                                </span>
                                <span className="mt-0.5 text-[11px]">{f.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {NAME_COLOR_PRESETS.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              aria-label={`Couleur du nom ${hex}`}
                              onClick={() => setNameColor(hex)}
                              className={`h-6 w-6 cursor-pointer rounded-full border transition-transform hover:scale-105 ${
                                nameColor?.toLowerCase() === hex.toLowerCase()
                                  ? "border-[var(--mp-ink)] ring-2 ring-[var(--mp-signal)]/50"
                                  : "border-[var(--border-tertiary)]"
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                          <label className="ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-secondary)] px-2 py-1 text-[11.5px] text-[var(--mp-muted)] hover:text-[var(--mp-ink)]">
                            <input
                              type="color"
                              value={nameColor ?? "#ededed"}
                              onChange={(e) => setNameColor(e.target.value)}
                              className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                            />
                            Libre
                          </label>
                          {nameColor && (
                            <button
                              type="button"
                              onClick={() => setNameColor(null)}
                              className="cursor-pointer text-[11.5px] text-[var(--mp-muted)] underline-offset-2 hover:text-[var(--mp-ink)] hover:underline"
                            >
                              Par défaut
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Thème de la carte */}
                      <div className="space-y-2.5 border-t border-[var(--separator-secondary)] pt-4">
                        <div className="flex items-center justify-between">
                          <p className="text-[12.5px] font-medium text-[var(--mp-ink)]">
                            Thème du profil
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setThemePrimary("#1d1d1d");
                              setThemeAccent("#121212");
                            }}
                            className="cursor-pointer text-[11.5px] text-[var(--mp-muted)] underline-offset-2 hover:text-[var(--mp-ink)] hover:underline"
                          >
                            Réinitialiser
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                          {THEME_PRESETS.map((preset) => {
                            const selected =
                              themePrimary.toLowerCase() === preset.primary.toLowerCase() &&
                              themeAccent.toLowerCase() === preset.accent.toLowerCase();
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => {
                                  setThemePrimary(preset.primary);
                                  setThemeAccent(preset.accent);
                                }}
                                className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-[8px] border p-1.5 transition-colors ${
                                  selected
                                    ? "border-[var(--mp-signal)] bg-[var(--mp-rail-active)]"
                                    : "border-[var(--border-secondary)] hover:border-[var(--border-tertiary)]"
                                }`}
                              >
                                <span
                                  className="h-6 w-full rounded-[5px] border border-white/10"
                                  style={{
                                    background: `linear-gradient(135deg, ${preset.primary} 0%, ${preset.accent} 100%)`,
                                  }}
                                />
                                <span className="truncate text-[10.5px] text-[var(--mp-muted)]">
                                  {preset.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center gap-4 pt-0.5">
                          <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[var(--mp-muted)]">
                            <input
                              type="color"
                              value={themePrimary}
                              onChange={(e) => setThemePrimary(e.target.value)}
                              className="h-6 w-8 cursor-pointer rounded border border-[var(--border-secondary)] bg-transparent p-0"
                            />
                            Principale
                          </label>
                          <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[var(--mp-muted)]">
                            <input
                              type="color"
                              value={themeAccent}
                              onChange={(e) => setThemeAccent(e.target.value)}
                              className="h-6 w-8 cursor-pointer rounded border border-[var(--border-secondary)] bg-transparent p-0"
                            />
                            Secondaire
                          </label>
                        </div>
                      </div>
                    </div>
                  )}

                  {tab === "effects" && (
                    <div key="effects" className="mp-tab-fade space-y-4">
                      <p className="text-[12.5px] leading-relaxed text-[var(--mp-muted)]">
                        Les emplacements sont prêts côté serveur. Dès que vos visuels seront
                        ajoutés, ils apparaîtront ici.
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <AssetSlotCard
                          title="Plaque nominative"
                          description="Fond personnalisé derrière votre nom dans les listes et discussions."
                          count={NAMEPLATE_OPTIONS.length}
                        />
                        <AssetSlotCard
                          title="Décoration d'avatar"
                          description="Ornement fixe ou animé autour de votre photo de profil."
                          count={AVATAR_DECORATION_OPTIONS.length}
                        />
                        <AssetSlotCard
                          title="Effet de profil"
                          description="Animation de fond légère à l'ouverture de votre carte."
                          count={PROFILE_EFFECT_OPTIONS.length}
                        />
                        <AssetSlotCard
                          title="Cadre de profil"
                          description="Bordure spéciale autour de votre carte de profil."
                          count={PROFILE_FRAME_OPTIONS.length}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Colonne droite : aperçu aligné en haut sur fond distinct */}
              <div className="flex w-full shrink-0 flex-col bg-[var(--mp-rail)] p-5 md:w-[320px]">
                <p className="mb-3 text-[12px] font-medium text-[var(--mp-muted)]">
                  Aperçu en direct
                </p>
                <ProfileCard
                  account={account}
                  profile={previewProfile}
                  initials={initials}
                  presence={presence}
                  showMeta
                  className="border border-[var(--border-tertiary)] shadow-[var(--overlay-shadow)]"
                />
              </div>
            </div>

            {/* Barre inférieure compacte */}
            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--separator-secondary)] bg-[var(--mp-rail)] px-5 py-3">
              <p className="min-w-0 truncate text-[12px] text-[var(--mp-danger-ink)]">
                {error}
              </p>
              <div className="flex shrink-0 items-center gap-2">
                <Button size="sm" variant="ghost" onPress={onClose} isDisabled={saving}>
                  Annuler
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  isPending={saving}
                  isDisabled={!dirty && !saving}
                  onPress={() => void handleSave()}
                >
                  Enregistrer
                </Button>
              </div>
            </footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
