import { useState, type ReactNode } from "react";
import { Button, Popover, Tabs, Tooltip } from "@heroui/react";
import {
  ArrowLeftRight,
  Check,
  ChevronRight,
  ClipboardList,
  Copy,
  LogOut,
  MessageSquare,
  Pencil,
  Settings,
  Sidebar,
  Users,
} from "./Icons";
import type { AccountInfo, PageId, PresenceKind } from "../lib/types";
import { AvatarWithStatus } from "./AvatarWithStatus";
import { MagicPlusLogo } from "./MagicPlusLogo";

const NAV_ITEMS: Array<{
  id: PageId;
  label: string;
  icon: typeof MessageSquare;
  animClass: string;
}> = [
  { id: "chat", label: "Discussions", icon: MessageSquare, animClass: "mp-ico-chat" },
  { id: "friends", label: "Amis", icon: Users, animClass: "mp-ico-friends" },
  { id: "transfers", label: "Transferts", icon: ArrowLeftRight, animClass: "mp-ico-transfers" },
  { id: "clipboard", label: "Presse-papiers", icon: ClipboardList, animClass: "mp-ico-clipboard" },
];

const PRESENCE_OPTIONS: Array<{
  value: PresenceKind;
  label: string;
  hint?: string;
}> = [
  { value: "online", label: "En ligne" },
  { value: "idle", label: "Inactif" },
  {
    value: "dnd",
    label: "Ne pas déranger",
    hint: "Vous ne recevrez aucune notification.",
  },
  {
    value: "invisible",
    label: "Invisible",
    hint: "Vous apparaîtrez hors ligne.",
  },
];

function StatusGlyph({ status, size = 12 }: { status: PresenceKind; size?: number }) {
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

const COLLAPSE_KEY = "mp-sidebar-collapsed";

export function AppShell({
  page,
  onNavigate,
  settingsOpen,
  onOpenSettings,
  unreadChat,
  pendingFriends,
  directLanCount,
  relayConnected,
  account,
  bio,
  presence,
  onPresenceChange,
  onCopyHandle,
  onLogout,
  children,
}: {
  page: PageId;
  onNavigate: (page: PageId) => void;
  settingsOpen: boolean;
  onOpenSettings: () => void;
  unreadChat: number;
  pendingFriends: number;
  directLanCount: number;
  relayConnected: boolean;
  account: AccountInfo;
  bio?: string;
  presence: PresenceKind;
  onPresenceChange: (presence: PresenceKind) => void;
  onCopyHandle?: () => void;
  onLogout?: () => void;
  children: ReactNode;
}) {
  const [statusOpen, setStatusOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(COLLAPSE_KEY);
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // Ignorer si stockage indisponible
      }
      return next;
    });
  };

  const initials = (account.displayName || account.username)
    .split(/\s+/)
    .map((p) => p[0] ?? "")
    .join("")
    .slice(0, 2);

  const statusLine =
    directLanCount > 0
      ? "LAN direct"
      : relayConnected
      ? "Connecté"
      : "Connexion…";

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--mp-canvas)] text-[var(--mp-ink)]">
      {/* Colonne gauche : dock navigation séparé + encadré profil indépendant */}
      <div
        className={`my-2.5 ml-2.5 flex shrink-0 flex-col gap-2 transition-[width] duration-200 ease-out ${
          collapsed ? "w-[58px]" : "w-[216px]"
        }`}
      >
        <aside
          className={`flex min-h-0 flex-1 flex-col justify-between rounded-[12px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] py-2.5 shadow-[var(--mp-dock-shadow)] ${
            collapsed ? "px-2" : "px-2.5"
          }`}
        >
        {/* Haut : marque + bouton déplier/replier + navigation */}
        <div className="flex flex-col gap-1.5">
          <div
            className={`mb-1 flex items-center ${
              collapsed ? "flex-col gap-2" : "justify-between gap-2 px-1"
            }`}
          >
            <button
              type="button"
              onClick={() => onNavigate("chat")}
              className="flex min-w-0 items-center gap-2.5 rounded-[8px] text-left outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)]/45"
              aria-label={`MagicPlus (${statusLine})`}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--mp-ink)] text-[var(--mp-canvas)]">
                <MagicPlusLogo size={18} animated={directLanCount === 0 && !relayConnected} />
              </span>
              {!collapsed && (
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-semibold leading-tight text-[var(--mp-ink)]">
                    MagicPlus
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-[var(--mp-muted)]">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        directLanCount > 0
                          ? "bg-[var(--mp-lan)]"
                          : relayConnected
                          ? "bg-[var(--mp-signal)]"
                          : "bg-[var(--mp-warning)]"
                      }`}
                    />
                    <span className="truncate">{statusLine}</span>
                  </p>
                </div>
              )}
            </button>

            <Tooltip delay={220}>
              <button
                type="button"
                onClick={toggleCollapsed}
                aria-label={collapsed ? "Déplier la barre latérale" : "Replier la barre latérale"}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--mp-muted)] outline-none transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)] focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)]/45"
              >
                <Sidebar size={17} className={collapsed ? "" : "opacity-90"} />
              </button>
              <Tooltip.Content placement="right">
                {collapsed ? "Déplier" : "Replier"}
              </Tooltip.Content>
            </Tooltip>
          </div>

          <div className="mx-1 mb-0.5 border-t border-[var(--mp-hairline)]" />

          {/* Navigation principale (HeroUI Tabs pour indicateur coulissant) */}
          <Tabs
            orientation="vertical"
            selectedKey={page}
            onSelectionChange={(key) => onNavigate(String(key) as PageId)}
            data-collapsed={collapsed ? "true" : "false"}
            className="mp-nav-tabs w-full"
          >
            <Tabs.ListContainer className="w-full">
              <Tabs.List aria-label="Navigation principale">
                {NAV_ITEMS.map(({ id, label, icon: Icon, animClass }) => {
                  const active = page === id;
                  const badgeCount =
                    id === "chat" ? unreadChat : id === "friends" ? pendingFriends : 0;

                  return (
                    <Tabs.Tab
                      key={id}
                      id={id}
                      aria-label={label}
                      className={`mp-nav-btn relative ${
                        active ? "font-medium text-[var(--mp-ink)]" : "text-[var(--mp-muted)]"
                      }`}
                    >
                      <span
                        title={collapsed ? label : undefined}
                        className={`flex items-center justify-center ${
                          collapsed ? "h-full w-full" : "shrink-0"
                        }`}
                      >
                        <Icon
                          size={16}
                          filled={active}
                          className={`mp-nav-ico ${animClass} shrink-0 ${
                            active ? "text-[var(--mp-ink)]" : "opacity-80"
                          }`}
                        />
                      </span>
                      {!collapsed && (
                        <span className="min-w-0 flex-1 truncate text-left text-[13px]">
                          {label}
                        </span>
                      )}
                      {!collapsed && badgeCount > 0 && (
                        <span className="rounded-[6px] bg-[var(--mp-badge-bg)] px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-[var(--mp-signal-ink)]">
                          {badgeCount > 99 ? "99+" : badgeCount}
                        </span>
                      )}
                      {collapsed && badgeCount > 0 && (
                        <span className="pointer-events-none absolute right-0.5 top-0.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-[var(--mp-badge-bg)] px-1 text-[9px] font-semibold leading-none text-[var(--mp-signal-ink)]">
                          {badgeCount > 9 ? "9+" : badgeCount}
                        </span>
                      )}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  );
                })}
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>

        {/* Bas du rail : paramètres */}
        <div className="flex flex-col gap-0.5 pt-2">
          <div className="mx-1 mb-1 border-t border-[var(--mp-hairline)]" />

          {collapsed ? (
            <Tooltip delay={200}>
              <button
                type="button"
                aria-label="Paramètres"
                onClick={onOpenSettings}
                className={`mp-nav-btn flex h-9 w-full items-center justify-center rounded-[8px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)]/45 ${
                  settingsOpen
                    ? "bg-[var(--mp-rail-active)] text-[var(--mp-ink)]"
                    : "text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                }`}
              >
                <Settings size={16} filled={settingsOpen} className="mp-nav-ico mp-ico-settings" />
              </button>
              <Tooltip.Content placement="right">Paramètres</Tooltip.Content>
            </Tooltip>
          ) : (
            <button
              type="button"
              onClick={onOpenSettings}
              className={`mp-nav-btn flex h-[34px] w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--mp-signal)]/45 ${
                settingsOpen
                  ? "bg-[var(--mp-rail-active)] font-medium text-[var(--mp-ink)]"
                  : "text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
              }`}
            >
              <Settings size={16} filled={settingsOpen} className="mp-nav-ico mp-ico-settings shrink-0" />
              <span className="truncate">Paramètres</span>
            </button>
          )}
        </div>
        </aside>

        {/* Encadré profil indépendant avec popover simplifié façon Discord */}
        <div className="rounded-[12px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] p-1.5 shadow-[var(--mp-dock-shadow)]">
          <Popover onOpenChange={(open) => { if (!open) setStatusOpen(false); }}>
            <Button
              variant="ghost"
              className={`h-auto w-full rounded-[8px] transition-colors hover:bg-[var(--mp-rail-hover)] ${
                collapsed ? "justify-center p-1" : "justify-start gap-2.5 px-2 py-1.5"
              }`}
              aria-label="Profil et statut"
            >
              <AvatarWithStatus
                name={account.displayName || account.username}
                initials={initials}
                src={account.avatarUrl}
                size="sm"
                showStatus
                presence={presence}
                ringColor="var(--mp-rail)"
              />
              {!collapsed && (
                <div className="min-w-0 flex-1 text-left">
                  <p className="truncate text-[12.5px] font-semibold leading-tight text-[var(--mp-ink)]">
                    {account.displayName || account.username}
                  </p>
                  <p className="truncate text-[11px] leading-tight text-[var(--mp-muted)]">
                    @{account.username}
                  </p>
                </div>
              )}
            </Button>
            <Popover.Content
              placement="top start"
              offset={10}
              className="mp-profile-popover w-[276px] overflow-visible rounded-[12px] border border-[var(--border-tertiary)] bg-[var(--overlay)] p-0 shadow-[var(--overlay-shadow)]"
            >
              <Popover.Dialog className="mp-profile-dialog p-0 outline-none">
                {/* Bandeau sobre bord à bord */}
                <div className="h-[60px] w-full rounded-t-[11px] bg-gradient-to-br from-[var(--surface-tertiary)] to-[var(--surface-secondary)]" />

                <div className="px-3.5 pb-3.5">
                  {/* Avatar superposé bien rond */}
                  <div className="-mt-8 mb-2.5 flex items-end justify-between gap-2">
                    <div
                      className="rounded-full bg-[var(--overlay)]"
                      style={{ boxShadow: "0 0 0 4px var(--overlay)" }}
                    >
                      <AvatarWithStatus
                        name={account.displayName || account.username}
                        initials={initials}
                        src={account.avatarUrl}
                        size="lg"
                        showStatus
                        presence={presence}
                        ringColor="var(--overlay)"
                      />
                    </div>
                    {account.isDiscord && (
                      <span className="mb-0.5 rounded-[6px] border border-[var(--border-secondary)] bg-[var(--surface-secondary)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--mp-muted)]">
                        Discord
                      </span>
                    )}
                  </div>

                  {/* Identité */}
                  <p className="truncate text-[16px] font-semibold leading-tight text-[var(--mp-ink)]">
                    {account.displayName || account.username}
                  </p>
                  <p className="mt-0.5 truncate text-[12.5px] text-[var(--mp-muted)]">
                    @{account.username}
                    {account.devices.length > 0 && (
                      <span>
                        {" · "}
                        {account.devices.length} appareil{account.devices.length > 1 ? "s" : ""}
                      </span>
                    )}
                  </p>
                  {bio && bio.trim() && (
                    <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-[var(--mp-muted)]">
                      {bio}
                    </p>
                  )}

                  {/* Bouton modifier le profil */}
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={onOpenSettings}
                    className="mt-3 w-full justify-center"
                  >
                    <Pencil size={13.5} />
                    Modifier le profil
                  </Button>

                  {/* Actions directement sur la carte (sans encadré imbriqué) */}
                  <div className="mt-3 border-t border-[var(--mp-hairline)] pt-2">
                    {/* Ligne statut : clic pour ouvrir/fermer le sous-menu latéral façon Discord */}
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setStatusOpen((v) => !v)}
                        aria-expanded={statusOpen}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2 py-2 text-left text-[13px] text-[var(--mp-ink)] transition-colors ${
                          statusOpen ? "bg-[var(--mp-rail-hover)]" : "hover:bg-[var(--mp-rail-hover)]"
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <StatusGlyph status={presence} size={12} />
                          <span>
                            {PRESENCE_OPTIONS.find((o) => o.value === presence)?.label ?? "En ligne"}
                          </span>
                        </span>
                        <ChevronRight size={14} className="text-[var(--mp-muted)]" />
                      </button>

                      {statusOpen && (
                        <div className="absolute bottom-0 left-full z-50 pl-2">
                          <div className="w-[232px] rounded-[10px] border border-[var(--border-tertiary)] bg-[var(--overlay)] p-1.5 shadow-[var(--overlay-shadow)]">
                            {PRESENCE_OPTIONS.map((opt) => {
                              const selected = presence === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  onClick={() => {
                                    onPresenceChange(opt.value);
                                    setStatusOpen(false);
                                  }}
                                  className={`flex w-full cursor-pointer items-start justify-between gap-2 rounded-[7px] px-2.5 py-2 text-left transition-colors ${
                                    selected
                                      ? "bg-[var(--mp-rail-active)] text-[var(--mp-ink)]"
                                      : "text-[var(--mp-ink)] hover:bg-[var(--mp-rail-hover)]"
                                  }`}
                                >
                                  <span className="flex min-w-0 items-start gap-2.5">
                                    <span className="mt-0.5 flex shrink-0 items-center">
                                      <StatusGlyph status={opt.value} size={12} />
                                    </span>
                                    <span className="min-w-0">
                                      <span className="block text-[13px] font-medium leading-tight">
                                        {opt.label}
                                      </span>
                                      {opt.hint && (
                                        <span className="mt-0.5 block text-[11px] leading-snug text-[var(--mp-muted)]">
                                          {opt.hint}
                                        </span>
                                      )}
                                    </span>
                                  </span>
                                  {selected && (
                                    <Check size={14} className="mt-0.5 shrink-0 text-[var(--mp-ink)]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="my-1 border-t border-[var(--mp-hairline)]" />

                    {onCopyHandle && (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusOpen(false);
                          onCopyHandle();
                        }}
                        className="flex w-full cursor-pointer items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[13px] text-[var(--mp-ink)] transition-colors hover:bg-[var(--mp-rail-hover)]"
                      >
                        <Copy size={14} className="text-[var(--mp-muted)]" />
                        <span>Copier le pseudo</span>
                      </button>
                    )}

                    {onLogout && (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusOpen(false);
                          onLogout();
                        }}
                        className="mt-0.5 flex w-full cursor-pointer items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[13px] text-[var(--mp-danger-ink)] transition-colors hover:bg-[var(--mp-danger-soft)]"
                      >
                        <LogOut size={14} />
                        <span>Se déconnecter</span>
                      </button>
                    )}
                  </div>
                </div>
              </Popover.Dialog>
            </Popover.Content>
          </Popover>
        </div>
      </div>

      {/* Contenu principal directement sur le canvas, sans conteneur ni contour */}
      <main className="ml-2 flex min-w-0 flex-1 flex-col overflow-hidden">
        <div key={page} className="mp-tab-fade flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </div>
      </main>
    </div>
  );
}
