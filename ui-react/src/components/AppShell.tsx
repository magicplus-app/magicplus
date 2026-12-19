import type { ReactNode } from "react";
import { Badge, Button, Popover, Tooltip } from "@heroui/react";
import {
  MessageSquare,
  Users,
  Wifi,
  ArrowLeftRight,
  ClipboardList,
  Settings,
  Sun,
  Moon,
} from "lucide-react";
import type { AccountInfo, PageId, PresenceKind, ThemeMode } from "../lib/types";
import { AvatarWithStatus } from "./AvatarWithStatus";
import { MagicPlusLogo } from "./MagicPlusLogo";

const NAV_ITEMS: Array<{
  id: PageId;
  label: string;
  icon: typeof MessageSquare;
}> = [
  { id: "chat", label: "Discussions", icon: MessageSquare },
  { id: "friends", label: "Amis", icon: Users },
  { id: "network", label: "Réseau", icon: Wifi },
  { id: "transfers", label: "Transferts", icon: ArrowLeftRight },
  { id: "clipboard", label: "Presse-papiers", icon: ClipboardList },
];

const PRESENCE_OPTIONS: Array<{
  value: PresenceKind;
  label: string;
  dot: string;
}> = [
  { value: "online", label: "En ligne", dot: "bg-emerald-500" },
  { value: "idle", label: "Inactif", dot: "bg-amber-400" },
  { value: "dnd", label: "Ne pas déranger", dot: "bg-rose-500" },
  { value: "invisible", label: "Invisible", dot: "bg-zinc-400" },
];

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
  theme,
  onThemeToggle,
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
  theme: ThemeMode;
  onThemeToggle: () => void;
  children: ReactNode;
}) {
  const isDark =
    theme === "dark" ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);

  const initials = (account.displayName || account.username)
    .split(/\s+/)
    .map((p) => p[0] ?? "")
    .join("")
    .slice(0, 2);

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--mp-canvas)] text-[var(--mp-ink)]">
      {/* Rail latéral étroit */}
      <aside className="flex w-[60px] shrink-0 flex-col items-center justify-between border-r border-[var(--mp-hairline)] bg-[var(--mp-rail)] py-3">
        <div className="flex flex-col items-center gap-2">
          {/* Marque */}
          <Tooltip delay={250}>
            <Button
              isIconOnly
              variant="ghost"
              onPress={() => onNavigate("network")}
              className="mb-2 h-9 w-9 rounded-[10px] bg-[var(--mp-ink)] text-[var(--mp-canvas)] hover:opacity-90"
              aria-label="MagicPlus"
            >
              <MagicPlusLogo size={19} />
            </Button>
            <Tooltip.Content placement="right">
              <p>
                MagicPlus{" "}
                {directLanCount > 0
                  ? "(LAN direct actif)"
                  : relayConnected
                  ? "(Serveur connecté)"
                  : "(Connexion…)"}
              </p>
            </Tooltip.Content>
          </Tooltip>

          {/* Navigation principale */}
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = page === id;
            const badgeCount =
              id === "chat" ? unreadChat : id === "friends" ? pendingFriends : 0;
            const btn = (
              <Button
                isIconOnly
                variant={active ? "secondary" : "ghost"}
                aria-label={label}
                onPress={() => onNavigate(id)}
                className={`relative h-10 w-10 rounded-xl transition-colors ${
                  active
                    ? "bg-[var(--mp-canvas)] text-[var(--mp-signal)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-[var(--mp-hairline)]"
                    : "text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                }`}
              >
                <Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2.2 : 1.85} />
              </Button>
            );

            return (
              <div key={id} className="relative">
                <Tooltip delay={200}>
                  {btn}
                  <Tooltip.Content placement="right">{label}</Tooltip.Content>
                </Tooltip>
                {badgeCount > 0 && (
                  <Badge
                    color="accent"
                    size="sm"
                    placement="top-right"
                    className="pointer-events-none"
                  >
                    {badgeCount > 99 ? "99+" : badgeCount}
                  </Badge>
                )}
              </div>
            );
          })}
        </div>

        {/* Bas du rail : mode clair/sombre, paramètres, profil */}
        <div className="flex flex-col items-center gap-2">
          <Tooltip delay={200}>
            <Button
              isIconOnly
              variant="ghost"
              aria-label={isDark ? "Passer au thème clair" : "Passer au thème sombre"}
              onPress={onThemeToggle}
              className="h-9 w-9 rounded-xl text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
            >
              {isDark ? <Sun className="h-[17px] w-[17px]" /> : <Moon className="h-[17px] w-[17px]" />}
            </Button>
            <Tooltip.Content placement="right">
              {isDark ? "Thème clair" : "Thème sombre"}
            </Tooltip.Content>
          </Tooltip>

          <Tooltip delay={200}>
            <Button
              isIconOnly
              variant={settingsOpen ? "secondary" : "ghost"}
              aria-label="Paramètres"
              onPress={onOpenSettings}
              className={`h-9 w-9 rounded-xl ${
                settingsOpen
                  ? "bg-[var(--mp-canvas)] text-[var(--mp-signal)] ring-1 ring-[var(--mp-hairline)]"
                  : "text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
              }`}
            >
              <Settings className="h-[17px] w-[17px]" />
            </Button>
            <Tooltip.Content placement="right">Paramètres</Tooltip.Content>
          </Tooltip>

          {/* Menu présence */}
          <Popover>
            <Button
              isIconOnly
              variant="ghost"
              className="mt-1 h-9 w-9 rounded-full p-0 hover:ring-2 hover:ring-[var(--mp-hairline)]"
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
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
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

      {/* Contenu principal */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">{children}</main>
    </div>
  );
}
