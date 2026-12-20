import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { Button, Chip, Input, Label, Modal, SearchField, Spinner, Switch, TextField } from "@heroui/react";
import {
  Bell,
  ChevronRight,
  Copy,
  FolderOpen,
  Info,
  Laptop,
  LogOut,
  Network,
  Palette,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  Wifi,
  X,
} from "./Icons";
import type { AppSettings, AppSnapshot, ThemeMode } from "../lib/types";
import { AvatarWithStatus } from "./AvatarWithStatus";
import { MagicPlusLogo } from "./MagicPlusLogo";
import { Mascot } from "./Mascot";

type SectionId =
  | "account"
  | "notifications"
  | "appearance"
  | "transfers"
  | "network"
  | "about";

type AccountSubId = "account-info" | "account-security" | "account-identity";

interface NavItemDef {
  id: SectionId;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number; size?: number | string; filled?: boolean }>;
  keywords: string;
  children?: Array<{
    id: AccountSubId;
    label: string;
    keywords: string;
  }>;
}

interface NavGroupDef {
  label: string;
  items: NavItemDef[];
}

const NAV_GROUPS: NavGroupDef[] = [
  {
    label: "Paramètres utilisateur",
    items: [
      {
        id: "account",
        label: "Compte",
        icon: User,
        keywords: "compte profil utilisateur discord pseudo nom identité sécurité appareil empreinte déconnexion",
        children: [
          {
            id: "account-info",
            label: "Infos du compte",
            keywords: "nom utilisateur affichage discord compte",
          },
          {
            id: "account-security",
            label: "Appareil et sécurité",
            keywords: "empreinte chiffrement appareils associés sécurité id",
          },
          {
            id: "account-identity",
            label: "Identité",
            keywords: "nom appareil pseudo affiché modifier",
          },
        ],
      },
      {
        id: "notifications",
        label: "Notifications",
        icon: Bell,
        keywords: "notifications alertes messages privés aperçu son audio",
      },
    ],
  },
  {
    label: "Application",
    items: [
      {
        id: "appearance",
        label: "Apparence",
        icon: Palette,
        keywords: "apparence thème clair sombre système couleur interface",
      },
      {
        id: "transfers",
        label: "Transferts et fichiers",
        icon: FolderOpen,
        keywords: "transferts fichiers dossier réception téléchargement presse-papiers copier automatique",
      },
      {
        id: "network",
        label: "Réseau et appareils",
        icon: Network,
        keywords: "réseau appareils ip adresse manuelle locale lan relais serveur pare-feu wifi",
      },
    ],
  },
  {
    label: "Système",
    items: [
      {
        id: "about",
        label: "Mises à jour et infos",
        icon: Info,
        keywords: "mise à jour version à propos magicplus chiffrement desktop web",
      },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function SettingRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 py-4">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium text-[var(--mp-ink)]">{label}</p>
        {description && (
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--mp-muted)]">
            {description}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">{children}</div>
    </div>
  );
}

export function SettingsModal({
  isOpen,
  onClose,
  onEditProfile,
  snapshot,
  onSaveProfile,
  onUpdateSettings,
  onChooseFolder,
  onAddManual,
  onRemoveManual,
  onCopyText,
  netBusy,
  onRefreshNetwork,
  onAllowFirewall,
  onTrustPeer,
  onForgetPeer,
  onChatPeer,
  onLogout,
  onCheckUpdate,
  onDownloadUpdate,
  onInstallUpdate,
}: {
  isOpen: boolean;
  onClose: () => void;
  onEditProfile?: () => void;
  snapshot: AppSnapshot;
  onSaveProfile: (data: { deviceName?: string; pseudo?: string; bio?: string }) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onChooseFolder: () => Promise<void>;
  onAddManual: (addr: string) => void;
  onRemoveManual: (addr: string) => void;
  onCopyText: (text: string, label?: string) => void;
  netBusy: boolean;
  onRefreshNetwork: () => void;
  onAllowFirewall: () => void;
  onTrustPeer: (id: string) => void;
  onForgetPeer: (id: string) => void;
  onChatPeer: (id: string) => void;
  onLogout: () => Promise<void>;
  onCheckUpdate?: () => void;
  onDownloadUpdate?: () => void;
  onInstallUpdate?: () => void;
}) {
  const [section, setSection] = useState<SectionId>("account");
  const [accountSub, setAccountSub] = useState<AccountSubId>("account-info");
  const [query, setQuery] = useState("");
  const [deviceName, setDeviceName] = useState(snapshot.settings.deviceName);
  const [pseudo, setPseudo] = useState(snapshot.settings.pseudo);
  const [savingProfile, setSavingProfile] = useState(false);
  const [saved, setSaved] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [showFullFingerprint, setShowFullFingerprint] = useState(false);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const lockSubUntilRef = useRef<number>(0);
  const anchorRefs = useRef<Record<AccountSubId, HTMLDivElement | null>>({
    "account-info": null,
    "account-security": null,
    "account-identity": null,
  });

  useEffect(() => {
    if (!isOpen) return;
    setDeviceName(snapshot.settings.deviceName);
    setPseudo(snapshot.settings.pseudo);
  }, [isOpen, snapshot.settings.deviceName, snapshot.settings.pseudo]);

  useEffect(() => {
    if (isOpen) {
      setQuery("");
    }
  }, [isOpen]);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return NAV_GROUPS;
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items
        .map((item) => {
          const itemMatches =
            item.label.toLowerCase().includes(normalizedQuery) ||
            item.keywords.toLowerCase().includes(normalizedQuery);
          const matchingChildren = item.children?.filter(
            (child) =>
              child.label.toLowerCase().includes(normalizedQuery) ||
              child.keywords.toLowerCase().includes(normalizedQuery)
          );
          if (itemMatches) return item;
          if (matchingChildren && matchingChildren.length > 0) {
            return { ...item, children: matchingChildren };
          }
          return null;
        })
        .filter((item): item is NavItemDef => item !== null),
    })).filter((group) => group.items.length > 0);
  }, [normalizedQuery]);

  const activeItem = ALL_ITEMS.find((i) => i.id === section) ?? ALL_ITEMS[0];

  const scrollToAccountAnchor = (subId: AccountSubId) => {
    setSection("account");
    setAccountSub(subId);
    lockSubUntilRef.current = Date.now() + 550;
    requestAnimationFrame(() => {
      if (subId === "account-info") {
        contentRef.current?.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const el = anchorRefs.current[subId];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  };

  const selectSection = (id: SectionId) => {
    setSection(id);
    if (id === "account") {
      setAccountSub("account-info");
      lockSubUntilRef.current = 0;
    }
    requestAnimationFrame(() => {
      contentRef.current?.scrollTo({ top: 0, behavior: "auto" });
    });
  };

  const handleContentScroll = () => {
    if (section !== "account" || !contentRef.current) return;
    if (Date.now() < lockSubUntilRef.current) return;
    const container = contentRef.current;
    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 8) {
      setAccountSub("account-identity");
      return;
    }
    const containerTop = container.getBoundingClientRect().top;
    const order: AccountSubId[] = ["account-info", "account-security", "account-identity"];
    let current: AccountSubId = "account-info";
    for (const id of order) {
      const el = anchorRefs.current[id];
      if (!el) continue;
      if (el.getBoundingClientRect().top - containerTop <= 96) {
        current = id;
      }
    }
    setAccountSub(current);
  };

  const account = snapshot.account;
  const displayName = account?.displayName || account?.username || snapshot.deviceName;
  const initials = displayName
    .split(/\s+/)
    .map((p) => p[0] ?? "")
    .join("")
    .slice(0, 2);
  const trustedPeers = snapshot.peers.filter((p) => p.trusted);
  const fingerprint = snapshot.deviceFingerprint || snapshot.deviceId;
  const shortFingerprint =
    fingerprint.length > 20 ? `${fingerprint.slice(0, 10)}…${fingerprint.slice(-6)}` : fingerprint;
  const hasProfileChanges =
    deviceName !== snapshot.settings.deviceName || pseudo !== snapshot.settings.pseudo;

  const themes: Array<{
    id: ThemeMode;
    label: string;
    hint: string;
    previewBg: string;
    previewRail: string;
    previewBar: string;
  }> = [
    {
      id: "light",
      label: "Clair",
      hint: "Fond blanc lumineux",
      previewBg: "bg-white border-zinc-200",
      previewRail: "bg-zinc-100",
      previewBar: "bg-zinc-300",
    },
    {
      id: "dark",
      label: "Sombre",
      hint: "Contraste calme",
      previewBg: "bg-[#111113] border-zinc-800",
      previewRail: "bg-[#18181b]",
      previewBar: "bg-zinc-600",
    },
    {
      id: "system",
      label: "Système",
      hint: "Suit votre appareil",
      previewBg:
        "bg-[linear-gradient(135deg,#ffffff_50%,#111113_50%)] border-zinc-400/50",
      previewRail: "bg-zinc-500/35",
      previewBar: "bg-neutral-500",
    },
  ];

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Backdrop className="bg-black/55 backdrop-blur-[2px]">
        <Modal.Container placement="center" size="lg" className="mp-settings-container p-3 sm:p-6">
          <Modal.Dialog
            aria-label="Paramètres"
            className="mp-settings-dialog flex flex-row overflow-hidden border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] text-[var(--mp-ink)] shadow-2xl"
          >
        {/* Barre latérale gauche façon Discord */}
        <aside className="flex w-[240px] shrink-0 flex-col border-r border-[var(--mp-hairline)] bg-[var(--mp-rail)] sm:w-[258px]">
          {/* Carte profil */}
          <div className="px-3.5 pb-3 pt-4">
            <button
              type="button"
              onClick={() => {
                if (onEditProfile) {
                  onEditProfile();
                } else {
                  scrollToAccountAnchor("account-identity");
                }
              }}
              className="flex w-full cursor-pointer items-center gap-3 rounded-[10px] px-2 py-2 text-left transition-colors hover:bg-[var(--mp-rail-hover)]"
            >
              <AvatarWithStatus
                name={displayName}
                initials={initials}
                src={account?.avatarUrl}
                size="md"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold text-[var(--mp-ink)]">
                  {displayName}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[12px] text-[var(--mp-muted)]">
                  <span className="truncate">Modifier le profil</span>
                  <Pencil className="h-3 w-3 shrink-0" />
                </p>
              </div>
            </button>

            {/* Recherche */}
            <SearchField
              value={query}
              onChange={setQuery}
              aria-label="Rechercher un paramètre"
              className="mt-2.5 w-full"
            >
              <SearchField.Group className="h-8 rounded-lg">
                <SearchField.SearchIcon />
                <SearchField.Input placeholder="Rechercher" className="text-[13px]" />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
          </div>

          {/* Sections */}
          <nav
            aria-label="Sections des paramètres"
            className="mp-scroll flex-1 space-y-5 overflow-y-auto px-3 pb-4 pt-1"
          >
            {filteredGroups.length === 0 ? (
              <p className="px-2.5 py-6 text-center text-[12.5px] text-[var(--mp-muted)]">
                Aucun paramètre trouvé pour « {query} ».
              </p>
            ) : (
              filteredGroups.map((group) => (
                <div key={group.label} className="space-y-0.5">
                  <p className="px-2.5 pb-1 text-[11.5px] font-medium text-[var(--mp-muted)]">
                    {group.label}
                  </p>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <div key={item.id} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => selectSection(item.id)}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] transition-colors ${
                            active
                              ? "bg-[var(--mp-rail-active)] font-medium text-[var(--mp-ink)]"
                              : "text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                          }`}
                        >
                          <Icon
                            size={16}
                            filled={active}
                            className={`h-[16px] w-[16px] shrink-0 ${active ? "text-[var(--mp-ink)]" : "opacity-80"}`}
                          />
                          <span className="truncate">{item.label}</span>
                        </button>

                        {/* Sous-sections avec trait indicateur vertical aligné sous l'icône */}
                        {item.children && (active || normalizedQuery.length > 0) && (
                          <div className="relative mb-1 ml-[17px] mt-1.5 flex flex-col gap-0.5 pl-[19px]">
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute bottom-1 left-0 top-1 w-[2px] bg-[var(--mp-ink)]/15"
                            />
                            {item.children.map((child) => {
                              const subActive = active && accountSub === child.id;
                              return (
                                <button
                                  key={child.id}
                                  type="button"
                                  onClick={() => scrollToAccountAnchor(child.id)}
                                  className={`relative flex w-full items-center py-1.5 pr-2 text-left text-[13px] transition-colors ${
                                    subActive
                                      ? "font-medium text-[var(--mp-ink)]"
                                      : "text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
                                  }`}
                                >
                                  {subActive && (
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute -left-[19.5px] bottom-1 top-1 w-[3px] bg-[var(--mp-signal)]"
                                    />
                                  )}
                                  <span className="truncate">{child.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </nav>

          {/* Bas de barre latérale */}
          <div className="border-t border-[var(--mp-hairline)] px-3 py-3">
            {account && (
              <button
                type="button"
                onClick={async () => {
                  onClose();
                  await onLogout();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[var(--mp-danger-ink)] transition-colors hover:bg-[var(--mp-danger-soft)]"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span>Déconnexion</span>
              </button>
            )}
            <p className="mt-1.5 px-2.5 text-[11px] text-[var(--mp-muted)]">
              MagicPlus {snapshot.version}
            </p>
          </div>
        </aside>

        {/* Panneau de contenu droit */}
        <section className="flex min-w-0 flex-1 flex-col bg-[var(--mp-canvas)]">
          {/* En-tête fixe avec titre et bouton fermer */}
          <header className="flex h-[56px] shrink-0 items-center justify-between border-b border-[var(--mp-hairline)] px-7">
            <h2 className="text-[15.5px] font-semibold tracking-[-0.01em] text-[var(--mp-ink)]">
              {activeItem.label}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer les paramètres"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          </header>

          {/* Contenu scrollable */}
          <div
            ref={contentRef}
            onScroll={handleContentScroll}
            className="mp-scroll flex-1 overflow-y-auto px-7 py-7 sm:px-9"
          >
            <div key={section} className="mp-tab-fade mx-auto max-w-[680px]">
              {/* === COMPTE === */}
              {section === "account" && (
                <div className="space-y-9 pb-16">
                  {/* Sous-section 1 : Infos du compte */}
                  <div
                    ref={(el) => {
                      anchorRefs.current["account-info"] = el;
                    }}
                    className="scroll-mt-6"
                  >
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                      Infos du compte
                    </h3>
                    <div className="mt-3 divide-y divide-[var(--mp-hairline)] border-b border-[var(--mp-hairline)]">
                      <button
                        type="button"
                        onClick={() => {
                          if (onEditProfile) {
                            onEditProfile();
                          } else {
                            scrollToAccountAnchor("account-identity");
                          }
                        }}
                        aria-label="Modifier le profil depuis le nom d'utilisateur"
                        className="group flex w-full cursor-pointer items-center justify-between gap-4 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--mp-signal)]/45"
                      >
                        <span className="min-w-0 flex-1 text-[14px] font-medium text-[var(--mp-ink)]">
                          Nom d'utilisateur
                        </span>
                        <span className="-mr-2 flex shrink-0 items-center gap-2 rounded-[6px] px-2 py-1 text-[13.5px] text-[var(--mp-muted)] transition-colors group-hover:bg-[var(--mp-rail-hover)] group-hover:text-[var(--mp-ink)]">
                          <span>@{account?.username || "local"}</span>
                          <Pencil className="h-3.5 w-3.5 shrink-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (onEditProfile) {
                            onEditProfile();
                          } else {
                            scrollToAccountAnchor("account-identity");
                          }
                        }}
                        aria-label="Modifier le profil depuis le nom affiché"
                        className="group flex w-full cursor-pointer items-center justify-between gap-4 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--mp-signal)]/45"
                      >
                        <span className="min-w-0 flex-1 text-[14px] font-medium text-[var(--mp-ink)]">
                          Nom affiché
                        </span>
                        <span className="-mr-2 flex shrink-0 items-center gap-2 rounded-[6px] px-2 py-1 text-[13.5px] font-medium text-[var(--mp-ink)] transition-colors group-hover:bg-[var(--mp-rail-hover)]">
                          <span>{displayName}</span>
                          <Pencil className="h-3.5 w-3.5 shrink-0 text-[var(--mp-muted)] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
                        </span>
                      </button>
                      <SettingRow
                        label="Type de compte"
                        description={
                          account?.isDiscord
                            ? "Synchronisé avec votre compte Discord."
                            : "Profil local sur cet appareil."
                        }
                      >
                        <Chip
                          size="sm"
                          variant="soft"
                          color={account?.isDiscord ? "accent" : "default"}
                        >
                          {account?.isDiscord ? "Discord" : "Local"}
                        </Chip>
                      </SettingRow>
                      {account && (
                        <SettingRow
                          label="Session"
                          description="Déconnectez ce compte de MagicPlus sur cet appareil."
                        >
                          <Button
                            size="sm"
                            variant="danger-soft"
                            onPress={async () => {
                              onClose();
                              await onLogout();
                            }}
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            Déconnecter
                          </Button>
                        </SettingRow>
                      )}
                    </div>
                  </div>

                  {/* Sous-section 2 : Appareil et sécurité */}
                  <div
                    ref={(el) => {
                      anchorRefs.current["account-security"] = el;
                    }}
                    className="scroll-mt-6"
                  >
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                      Appareil et sécurité
                    </h3>
                    <div className="mt-3 divide-y divide-[var(--mp-hairline)] border-b border-[var(--mp-hairline)]">
                      <SettingRow
                        label="Empreinte de cet appareil"
                        description="Permet de vérifier l'identité cryptographique lors de l'appairage."
                      >
                        <button
                          type="button"
                          onClick={() => setShowFullFingerprint((v) => !v)}
                          className="font-mono text-[12px] text-[var(--mp-signal)] hover:underline"
                        >
                          {showFullFingerprint ? fingerprint : shortFingerprint}
                        </button>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label="Copier l'empreinte"
                          onPress={() => onCopyText(fingerprint, "Empreinte copiée")}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </SettingRow>
                      <SettingRow
                        label="Appareils associés"
                        description="Gérez les appareils de confiance dans Réseau et appareils."
                      >
                        <button
                          type="button"
                          onClick={() => setSection("network")}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[var(--mp-ink)] transition-colors hover:bg-[var(--mp-rail-hover)]"
                        >
                          <span className="text-[var(--mp-muted)]">
                            {trustedPeers.length}{" "}
                            {trustedPeers.length > 1 ? "appareils" : "appareil"}
                          </span>
                          <ChevronRight className="h-4 w-4 text-[var(--mp-muted)]" />
                        </button>
                      </SettingRow>
                      <SettingRow label="Plateforme">
                        <span className="text-[13px] capitalize text-[var(--mp-muted)]">
                          {snapshot.devicePlatform || snapshot.runtime}
                        </span>
                      </SettingRow>
                    </div>
                  </div>

                  {/* Sous-section 3 : Identité */}
                  <div
                    ref={(el) => {
                      anchorRefs.current["account-identity"] = el;
                    }}
                    className="scroll-mt-6"
                  >
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                      Identité
                    </h3>
                    <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
                      Personnalisez le nom de cet appareil et le pseudo visible par vos contacts.
                    </p>
                    <div className="mt-5 grid gap-4 sm:grid-cols-2">
                      <TextField value={deviceName} onChange={setDeviceName} name="device-name">
                        <Label>Nom de cet appareil</Label>
                        <Input />
                      </TextField>
                      <TextField value={pseudo} onChange={setPseudo} name="pseudo">
                        <Label>Pseudo affiché</Label>
                        <Input placeholder="Optionnel" />
                      </TextField>
                    </div>
                    <div className="mt-4 flex items-center gap-3">
                      <Button
                        size="sm"
                        variant={hasProfileChanges ? "primary" : "outline"}
                        isPending={savingProfile}
                        isDisabled={!hasProfileChanges && !saved && !savingProfile}
                        onPress={async () => {
                          setSavingProfile(true);
                          try {
                            await onSaveProfile({ deviceName, pseudo });
                            setSaved(true);
                            setTimeout(() => setSaved(false), 2000);
                          } finally {
                            setSavingProfile(false);
                          }
                        }}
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
                      {hasProfileChanges && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => {
                            setDeviceName(snapshot.settings.deviceName);
                            setPseudo(snapshot.settings.pseudo);
                          }}
                        >
                          Annuler
                        </Button>
                      )}
                      {saved && (
                        <span className="text-[12.5px] font-medium text-[var(--mp-lan)]">
                          Enregistré
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* === NOTIFICATIONS === */}
              {section === "notifications" && (
                <div>
                  <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                    Alertes et sons
                  </h3>
                  <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
                    Choisissez comment MagicPlus vous prévient lorsqu'un message arrive.
                  </p>
                  <div className="mt-4 divide-y divide-[var(--mp-hairline)] border-b border-[var(--mp-hairline)]">
                    <SettingRow
                      label="Notifications pour les messages privés"
                      description="Affiche une alerte système lors de la réception d'un nouveau message."
                    >
                      <Switch
                        isSelected={snapshot.settings.notifDirect}
                        onChange={(checked) => void onUpdateSettings({ notifDirect: checked })}
                        aria-label="Notifications pour les messages privés"
                      >
                        <Switch.Content>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                        </Switch.Content>
                      </Switch>
                    </SettingRow>
                    <SettingRow
                      label="Aperçu du message"
                      description="Inclut un extrait du texte directement dans la notification."
                    >
                      <Switch
                        isSelected={snapshot.settings.notifPreview}
                        onChange={(checked) => void onUpdateSettings({ notifPreview: checked })}
                        aria-label="Aperçu du message"
                      >
                        <Switch.Content>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                        </Switch.Content>
                      </Switch>
                    </SettingRow>
                    <SettingRow
                      label="Sons de notification"
                      description="Joue un signal sonore discret à la réception."
                    >
                      <Switch
                        isSelected={snapshot.settings.notifSound}
                        onChange={(checked) => void onUpdateSettings({ notifSound: checked })}
                        aria-label="Sons de notification"
                      >
                        <Switch.Content>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                        </Switch.Content>
                      </Switch>
                    </SettingRow>
                  </div>
                </div>
              )}

              {/* === APPARENCE === */}
              {section === "appearance" && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                      Thème
                    </h3>
                    <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
                      Sélectionnez l'apparence générale de l'interface.
                    </p>
                  </div>
                  <div className="grid gap-3.5 sm:grid-cols-3">
                    {themes.map((t) => {
                      const active = snapshot.settings.theme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => void onUpdateSettings({ theme: t.id })}
                          className={`group rounded-[10px] border p-3 text-left transition-all ${
                            active
                              ? "border-[var(--mp-signal)] bg-[var(--mp-signal-soft)] ring-1 ring-[var(--mp-signal)]"
                              : "border-[var(--mp-hairline)] bg-[var(--mp-rail)] hover:border-[var(--mp-muted)]"
                          }`}
                        >
                          <div
                            className={`flex h-20 overflow-hidden rounded-lg border ${t.previewBg}`}
                          >
                            <div className={`w-6 shrink-0 ${t.previewRail}`} />
                            <div className="flex flex-1 flex-col justify-center gap-1.5 px-2.5">
                              <span className={`h-2 w-14 rounded-full ${t.previewBar}`} />
                              <span className={`h-1.5 w-20 rounded-full opacity-60 ${t.previewBar}`} />
                              <span className={`h-1.5 w-10 rounded-full opacity-40 ${t.previewBar}`} />
                            </div>
                          </div>
                          <p className="mt-2.5 text-[13.5px] font-semibold text-[var(--mp-ink)]">
                            {t.label}
                          </p>
                          <p className="text-[12px] text-[var(--mp-muted)]">{t.hint}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* === TRANSFERTS ET FICHIERS === */}
              {section === "transfers" && (
                <div>
                  <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                    Stockage et presse-papiers
                  </h3>
                  <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
                    Définissez où enregistrer vos fichiers reçus et le comportement du presse-papiers.
                  </p>
                  <div className="mt-4 divide-y divide-[var(--mp-hairline)] border-b border-[var(--mp-hairline)]">
                    <SettingRow
                      label="Dossier des fichiers reçus"
                      description={snapshot.settings.receiveFolder}
                    >
                      <Button size="sm" variant="outline" onPress={() => void onChooseFolder()}>
                        <FolderOpen className="h-3.5 w-3.5" />
                        Choisir
                      </Button>
                    </SettingRow>
                    <SettingRow
                      label="Copie automatique du texte reçu"
                      description="Place automatiquement le dernier texte partagé dans votre presse-papiers."
                    >
                      <Switch
                        isSelected={snapshot.settings.autoCopyReceived}
                        onChange={(checked) => void onUpdateSettings({ autoCopyReceived: checked })}
                        aria-label="Copie automatique du texte reçu"
                      >
                        <Switch.Content>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                        </Switch.Content>
                      </Switch>
                    </SettingRow>
                  </div>
                </div>
              )}

              {/* === RÉSEAU ET APPAREILS === */}
              {section === "network" && (
                <div className="space-y-8">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                        État du réseau
                      </h3>
                      <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
                        La détection et l'accélération locale se mettent à jour automatiquement à
                        chaque changement de réseau.
                      </p>
                    </div>
                    <Button size="sm" variant="outline" isPending={netBusy} onPress={onRefreshNetwork}>
                      {({ isPending }) => (
                        <>
                          <span
                            className={
                              isPending
                                ? "invisible flex items-center gap-1.5"
                                : "flex items-center gap-1.5"
                            }
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Actualiser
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
                  </div>

                  {/* Carte d'état global */}
                  <div className="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] px-5 py-4">
                    <div className="flex items-center gap-3.5">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          snapshot.directLanCount > 0
                            ? "bg-[var(--mp-lan-soft)] text-[var(--mp-lan)]"
                            : "bg-[var(--mp-signal-soft)] text-[var(--mp-signal)]"
                        }`}
                      >
                        <Wifi className="h-[18px] w-[18px]" />
                      </div>
                      <div>
                        <p className="text-[14px] font-semibold text-[var(--mp-ink)]">
                          {snapshot.directLanCount > 0
                            ? `Accélération locale active (${snapshot.directLanCount})`
                            : snapshot.relay.connected
                            ? "Accélération locale automatique prête"
                            : "Connexion au serveur sécurisé…"}
                        </p>
                        <p className="text-[12.5px] text-[var(--mp-muted)]">
                          {snapshot.networkSummary}
                        </p>
                      </div>
                    </div>
                    <Chip
                      size="sm"
                      variant="soft"
                      color={
                        snapshot.directLanCount > 0
                          ? "success"
                          : snapshot.relay.connected
                          ? "accent"
                          : "warning"
                      }
                    >
                      {snapshot.directLanCount > 0
                        ? "LAN direct"
                        : snapshot.relay.connected
                        ? "Auto"
                        : "Hors ligne"}
                    </Chip>
                  </div>

                  {/* Alerte pare-feu Windows uniquement si bloqué */}
                  {snapshot.firewallBlocked && (
                    <div className="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--mp-warning)]/40 bg-[var(--mp-warning-soft)] px-5 py-4">
                      <div className="flex items-start gap-3">
                        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--mp-warning-ink)]" />
                        <div>
                          <p className="text-[13.5px] font-semibold text-[var(--mp-ink)]">
                            Le pare-feu Windows bloque les connexions directes
                          </p>
                          <p className="text-[12.5px] text-[var(--mp-muted)]">
                            {snapshot.firewallError ||
                              "Autorisez MagicPlus pour activer les transferts rapides sur le réseau local."}
                          </p>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        isPending={snapshot.firewallFixing}
                        onPress={onAllowFirewall}
                      >
                        {({ isPending }) => (
                          <>
                            <span className={isPending ? "invisible" : undefined}>Autoriser</span>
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
                  )}

                  {/* Cet appareil */}
                  <div>
                    <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--mp-ink)]">
                      Cet appareil
                    </h3>
                    <div className="mt-2.5 flex items-center justify-between border-y border-[var(--mp-hairline)] py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--mp-rail)] text-[var(--mp-lan)]">
                          <ShieldCheck className="h-[18px] w-[18px]" />
                        </div>
                        <div>
                          <p className="text-[14px] font-medium text-[var(--mp-ink)]">
                            {snapshot.deviceName}
                          </p>
                          <p className="text-[12.5px] text-[var(--mp-muted)]">
                            {snapshot.devicePlatform} (chiffrement de bout en bout actif)
                          </p>
                        </div>
                      </div>
                      <Chip size="sm" variant="soft" color="success">
                        Actif
                      </Chip>
                    </div>
                  </div>

                  {/* Autres appareils */}
                  <div>
                    <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--mp-ink)]">
                      Autres appareils ({snapshot.peers.length})
                    </h3>
                    {snapshot.peers.length === 0 ? (
                      <div className="mt-2.5 flex flex-col items-center rounded-[10px] border border-dashed border-[var(--mp-hairline)] px-5 py-8 text-center">
                        <Mascot pose="search" size={84} className="mb-2" />
                        <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                          Aucun autre appareil détecté pour le moment
                        </p>
                        <p className="mt-1 max-w-md text-[12.5px] text-[var(--mp-muted)]">
                          Vos amis restent joignables via le serveur chiffré et basculent
                          automatiquement en direct dès qu'ils partagent un réseau.
                        </p>
                      </div>
                    ) : (
                      <div className="mt-2.5 divide-y divide-[var(--mp-hairline)] border-y border-[var(--mp-hairline)]">
                        {snapshot.peers.map((peer) => (
                          <div key={peer.id} className="flex items-center justify-between gap-4 py-3.5">
                            <div className="flex min-w-0 items-center gap-3">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--mp-rail)] text-[var(--mp-muted)]">
                                <Laptop className="h-[18px] w-[18px]" />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-[14px] font-medium text-[var(--mp-ink)]">
                                  {peer.name}
                                </p>
                                <p className="truncate text-[12.5px] text-[var(--mp-muted)]">
                                  {peer.platform}
                                </p>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <Chip
                                size="sm"
                                variant="soft"
                                color={
                                  peer.keyChanged
                                    ? "danger"
                                    : peer.directLan
                                    ? "success"
                                    : peer.trusted
                                    ? "accent"
                                    : "default"
                                }
                              >
                                {peer.keyChanged
                                  ? "Clé modifiée"
                                  : peer.directLan
                                  ? "LAN direct"
                                  : peer.trusted
                                  ? "Via serveur"
                                  : "Détecté"}
                              </Chip>
                              {peer.trusted ? (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onPress={() => onChatPeer(peer.id)}
                                  >
                                    Message
                                  </Button>
                                  <Button
                                    size="sm"
                                    isIconOnly
                                    variant="ghost"
                                    aria-label="Oublier cet appareil"
                                    onPress={() => onForgetPeer(peer.id)}
                                  >
                                    <Trash2 className="h-4 w-4 text-[var(--mp-muted)]" />
                                  </Button>
                                </>
                              ) : (
                                <Button size="sm" onPress={() => onTrustPeer(peer.id)}>
                                  Associer
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--mp-ink)]">
                      État du relais
                    </h3>
                    <div className="mt-3 divide-y divide-[var(--mp-hairline)] border-b border-[var(--mp-hairline)]">
                      <SettingRow
                        label="Serveur relais"
                        description={snapshot.relay.url || "Configuration par défaut"}
                      >
                        <Chip
                          size="sm"
                          variant="soft"
                          color={snapshot.relay.connected ? "success" : "warning"}
                        >
                          {snapshot.relay.connected ? "Connecté" : "Hors ligne"}
                        </Chip>
                      </SettingRow>
                      <SettingRow
                        label="Connexions LAN directes"
                        description="MagicPlus bascule automatiquement en direct dès que deux appareils partagent le même réseau."
                      >
                        <span className="text-[13px] font-medium text-[var(--mp-ink)]">
                          {snapshot.directLanCount} active{snapshot.directLanCount > 1 ? "s" : ""}
                        </span>
                      </SettingRow>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                      Adresses IP manuelles
                    </h3>
                    <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
                      MagicPlus échange déjà les adresses locales automatiquement avec vos amis.
                      Utilisez ce champ uniquement sur un réseau très restreint.
                    </p>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!manualInput.trim()) return;
                        onAddManual(manualInput.trim());
                        setManualInput("");
                      }}
                      className="mt-4 flex flex-wrap items-center gap-2.5"
                    >
                      <Input
                        value={manualInput}
                        onChange={(e) => setManualInput(e.target.value)}
                        placeholder="ex. 192.168.1.20"
                        className="max-w-xs"
                        aria-label="Adresse IP manuelle"
                      />
                      <Button type="submit" size="sm" variant="primary">
                        Ajouter
                      </Button>
                    </form>

                    {snapshot.manualAddresses.length > 0 ? (
                      <div className="mt-4 divide-y divide-[var(--mp-hairline)] border-t border-b border-[var(--mp-hairline)]">
                        {snapshot.manualAddresses.map((m) => (
                          <div
                            key={m.address}
                            className="flex items-center justify-between gap-3 py-3"
                          >
                            <div>
                              <p className="font-mono text-[13px] font-medium text-[var(--mp-ink)]">
                                {m.address}
                              </p>
                              <p className="text-[12px] text-[var(--mp-muted)]">{m.status}</p>
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              onPress={() => onRemoveManual(m.address)}
                            >
                              Retirer
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-4 text-[12.5px] text-[var(--mp-muted)]">
                        Aucune adresse IP manuelle configurée.
                      </p>
                    )}
                  </div>

                  {snapshot.localAddresses.length > 0 && (
                    <div>
                      <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                        Adresses locales de cet appareil
                      </h3>
                      <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
                        Cliquez sur une adresse pour la copier.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {snapshot.localAddresses.map((ip) => (
                          <button
                            key={ip}
                            type="button"
                            onClick={() => onCopyText(ip, `Adresse ${ip} copiée`)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-rail)] px-3 py-1.5 font-mono text-[12.5px] text-[var(--mp-ink)] transition-colors hover:border-[var(--mp-signal)]"
                          >
                            <span>{ip}</span>
                            <Copy className="h-3 w-3 text-[var(--mp-muted)]" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* === MISES À JOUR ET INFOS === */}
              {section === "about" && (() => {
                const update = snapshot.update;
                const state = update?.state ?? "idle";
                const versionLabel = update?.current || snapshot.version;
                const pct = Math.round((update?.progress ?? 0) * 100);
                const updateDescription =
                  state === "checking"
                    ? "Recherche d'une nouvelle version…"
                    : state === "up-to-date"
                    ? `Vous utilisez déjà la dernière version (${versionLabel}).`
                    : state === "available"
                    ? `La version ${update?.latest || "récente"} est disponible.`
                    : state === "downloading"
                    ? `Téléchargement de la mise à jour (${pct} %).`
                    : state === "ready"
                    ? `La version ${update?.latest || ""} est prête à être installée.`
                    : state === "failed"
                    ? update?.error || "Vérification impossible pour le moment."
                    : `Version actuelle : ${versionLabel}.`;

                return (
                <div className="space-y-7">
                  <div>
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                      Mises à jour
                    </h3>
                    <div className="mt-3 divide-y divide-[var(--mp-hairline)] border-b border-[var(--mp-hairline)]">
                      {snapshot.runtime === "desktop" && (
                        <SettingRow
                          label="Vérifier les mises à jour"
                          description={updateDescription}
                        >
                          {state === "ready" ? (
                            <Button
                              size="sm"
                              variant="primary"
                              onPress={() => onInstallUpdate?.()}
                            >
                              Redémarrer
                            </Button>
                          ) : state === "available" && update?.canInstall ? (
                            <Button
                              size="sm"
                              variant="primary"
                              onPress={() => onDownloadUpdate?.()}
                            >
                              Télécharger
                            </Button>
                          ) : state === "downloading" ? (
                            <Button size="sm" variant="primary" isPending>
                              {({ isPending }) => (
                                <>
                                  <span className={isPending ? "invisible" : undefined}>
                                    Télécharger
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
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              isPending={state === "checking"}
                              onPress={() => onCheckUpdate?.()}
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
                                    <RefreshCw className="h-3.5 w-3.5" />
                                    Vérifier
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
                          )}
                        </SettingRow>
                      )}
                      <SettingRow
                        label="Mises à jour automatiques"
                        description="Vérifie et applique automatiquement les nouvelles versions stables."
                      >
                        <Switch
                          isSelected={snapshot.settings.autoUpdate}
                          onChange={(checked) => void onUpdateSettings({ autoUpdate: checked })}
                          aria-label="Mises à jour automatiques"
                        >
                          <Switch.Content>
                            <Switch.Control>
                              <Switch.Thumb />
                            </Switch.Control>
                          </Switch.Content>
                        </Switch>
                      </SettingRow>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
                      À propos de MagicPlus
                    </h3>
                    <div className="mt-4 flex items-center gap-4 rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] p-5">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[10px] bg-[var(--mp-ink)] text-[var(--mp-canvas)]">
                        <MagicPlusLogo size={26} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold text-[var(--mp-ink)]">
                          MagicPlus {snapshot.version}
                        </p>
                        <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--mp-muted)]">
                          Chiffrement de bout en bout, serveur sécurisé et accélération locale
                          automatique.
                        </p>
                        <p className="mt-1 text-[11.5px] text-[var(--mp-muted)]">
                          Mode : {snapshot.runtime === "desktop" ? "Application bureau" : "Web"}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
                );
              })()}
            </div>
          </div>
        </section>
          </Modal.Dialog>
      </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
