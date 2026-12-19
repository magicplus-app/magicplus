import { useState, type ReactNode } from "react";
import { Button, Popover, Tabs, Tooltip } from "@heroui/react";
import {
  ArrowLeftRight,
  ClipboardList,
  MessageSquare,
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
  dot: string;
}> = [
  { value: "online", label: "En ligne", dot: "bg-[var(--mp-lan)]" },
  { value: "idle", label: "Inactif", dot: "bg-[var(--mp-warning)]" },
  { value: "dnd", label: "Ne pas déranger", dot: "bg-[var(--mp-danger)]" },
  { value: "invisible", label: "Invisible", dot: "bg-zinc-400" },
];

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
  presence,
  onPresenceChange,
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
  presence: PresenceKind;
  onPresenceChange: (presence: PresenceKind) => void;
  children: ReactNode;
}) {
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
      {/* Rail latéral gauche seul encadré et décollé des bords */}
      <aside
        className={`my-2.5 ml-2.5 flex shrink-0 flex-col justify-between rounded-[12px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] py-2.5 shadow-[var(--mp-dock-shadow)] transition-[width] duration-200 ease-out ${
          collapsed ? "w-[58px] px-2" : "w-[216px] px-2.5"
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

        {/* Bas du rail : paramètres et présence */}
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

          {/* Menu présence */}
          <Popover>
            <Button
              variant="ghost"
              className={`mt-1 h-auto w-full rounded-[8px] transition-colors hover:bg-[var(--mp-rail-hover)] ${
                collapsed ? "justify-center p-1" : "justify-start gap-2.5 px-2 py-1.5"
              }`}
              aria-label="Statut de présence"
            >
              <AvatarWithStatus
                name={account.displayName || account.username}
                initials={initials}
                src={account.avatarUrl}
                size="sm"
                showStatus
                presence={presence}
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
            <Popover.Content placement="right bottom" offset={10} className="w-52 p-1.5">
              <Popover.Dialog className="outline-none">
                <div className="border-b border-[var(--mp-hairline)] px-2.5 pb-2 pt-1.5">
                  <p className="truncate text-[13px] font-semibold text-[var(--mp-ink)]">
                    {account.displayName || account.username}
                  </p>
                  <p className="truncate text-[11.5px] text-[var(--mp-muted)]">
                    @{account.username}
                  </p>
                </div>
                <div className="mt-1 flex flex-col gap-0.5">
                  {PRESENCE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onPresenceChange(opt.value)}
                      className={`flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                        presence === opt.value
                          ? "bg-[var(--mp-rail-active)] font-medium text-[var(--mp-ink)]"
                          : "text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                      }`}
                    >
                      <span className={`h-2 w-2 rounded-full ${opt.dot}`} />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </Popover.Dialog>
            </Popover.Content>
          </Popover>
        </div>
      </aside>

      {/* Contenu principal directement sur le canvas, sans conteneur ni contour */}
      <main className="ml-2 flex min-w-0 flex-1 flex-col overflow-hidden">
        <div key={page} className="mp-tab-fade flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </div>
      </main>
    </div>
  );
}
