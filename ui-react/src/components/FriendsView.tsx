import { useState } from "react";
import { Button, Chip, SearchField, Tabs } from "@heroui/react";
import {
  MessageSquare,
  Plus,
  UserPlus,
  Check,
  X,
  UserMinus,
  Wifi,
  Users,
} from "lucide-react";
import type { SocialSnapshot, SocialUser } from "../lib/types";
import { AvatarWithStatus } from "./AvatarWithStatus";

export function FriendsView({
  social,
  busy,
  onSearch,
  onAdd,
  onAnswer,
  onRemove,
  onMessage,
  onNewGroup,
}: {
  social: SocialSnapshot;
  busy: boolean;
  onSearch: (query: string) => void;
  onAdd: (target: string) => void;
  onAnswer: (userId: string, accept: boolean) => void;
  onRemove: (userId: string) => void;
  onMessage: (userId: string) => void;
  onNewGroup: () => void;
}) {
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const onlineFriends = social.friends.filter((f) => f.online);
  const pendingTotal = social.incoming.length + social.outgoing.length;

  const renderUserRow = (user: SocialUser) => (
    <div
      key={`${user.relation}-${user.id}`}
      className="flex items-center justify-between gap-4 border-b border-[var(--mp-hairline)] py-3 last:border-b-0"
    >
      <div className="flex min-w-0 items-center gap-3">
        <AvatarWithStatus
          name={user.displayName || user.username}
          initials={user.initials}
          src={user.avatarUrl || null}
          size="md"
          showStatus={user.relation === "friend"}
          online={user.online}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-medium text-[var(--mp-ink)]">
              {user.displayName || user.username}
            </span>
            {user.relation === "friend" && user.directLan && (
              <Chip size="sm" variant="soft" color="success">
                <Wifi className="h-3 w-3" />
                LAN direct
              </Chip>
            )}
          </div>
          <p className="truncate text-[12.5px] text-[var(--mp-muted)]">
            @{user.username}
            {user.relation === "received"
              ? " souhaite vous ajouter"
              : user.relation === "sent"
              ? " (en attente)"
              : user.relation === "friend"
              ? user.online
                ? " en ligne"
                : " hors ligne"
              : ""}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {user.relation === "friend" && (
          <>
            <Button size="sm" variant="outline" onPress={() => onMessage(user.id)}>
              <MessageSquare className="h-3.5 w-3.5" />
              Message
            </Button>
            <Button
              size="sm"
              isIconOnly
              variant="ghost"
              aria-label={`Retirer ${user.displayName}`}
              onPress={() => onRemove(user.id)}
              className="text-[var(--mp-muted)] hover:text-rose-600"
            >
              <UserMinus className="h-4 w-4" />
            </Button>
          </>
        )}
        {user.relation === "received" && (
          <>
            <Button size="sm" variant="ghost" onPress={() => onAnswer(user.id, false)}>
              <X className="h-3.5 w-3.5" />
              Refuser
            </Button>
            <Button size="sm" onPress={() => onAnswer(user.id, true)}>
              <Check className="h-3.5 w-3.5" />
              Accepter
            </Button>
          </>
        )}
        {user.relation === "sent" && (
          <Button size="sm" variant="outline" onPress={() => onAnswer(user.id, false)}>
            Annuler
          </Button>
        )}
        {user.relation === "none" && (
          <Button size="sm" onPress={() => onAdd(user.username)}>
            <UserPlus className="h-3.5 w-3.5" />
            Ajouter
          </Button>
        )}
      </div>
    </div>
  );

  const emptyState = (title: string, hint: string, action?: { label: string; onPress: () => void }) => (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--mp-hairline)] px-6 py-12 text-center">
      <Users className="mb-3 h-6 w-6 text-[var(--mp-muted)]" strokeWidth={1.7} />
      <p className="text-[14px] font-medium text-[var(--mp-ink)]">{title}</p>
      <p className="mt-1 max-w-sm text-[13px] text-[var(--mp-muted)]">{hint}</p>
      {action && (
        <Button size="sm" className="mt-4" onPress={action.onPress}>
          {action.label}
        </Button>
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* En-tête */}
      <header className="flex items-center justify-between gap-4 border-b border-[var(--mp-hairline)] px-7 py-5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--mp-ink)]">
            Amis
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--mp-muted)]">
            Envoyez des messages privés et créez des groupes chiffrés avec vos proches.
          </p>
        </div>
        <Button size="sm" onPress={onNewGroup}>
          <Plus className="h-4 w-4" />
          Nouveau groupe
        </Button>
      </header>

      <div className="mp-scroll flex-1 overflow-y-auto px-7 py-5">
        <div className="mx-auto max-w-[760px]">
          {social.error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {social.error}
            </div>
          )}

          <Tabs
            selectedKey={tab}
            onSelectionChange={(key) => {
              const next = String(key);
              setTab(next);
              if (next === "add" && social.search.length === 0) {
                onSearch(query);
              }
            }}
          >
            <Tabs.ListContainer>
              <Tabs.List aria-label="Filtres amis">
                <Tabs.Tab id="all">
                  Tous ({social.friends.length})
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="online">
                  En ligne ({onlineFriends.length})
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="pending">
                  En attente ({pendingTotal})
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="add">
                  Ajouter
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>

            <Tabs.Panel id="all" className="pt-5">
              {social.incoming.length > 0 && (
                <div className="mb-5 flex items-center justify-between rounded-xl bg-[var(--mp-signal-soft)] px-4 py-3">
                  <span className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                    {social.incoming.length}{" "}
                    {social.incoming.length > 1
                      ? "demandes d'ami reçues"
                      : "demande d'ami reçue"}
                  </span>
                  <Button size="sm" variant="outline" onPress={() => setTab("pending")}>
                    Voir
                  </Button>
                </div>
              )}
              {social.friends.length === 0
                ? emptyState(
                    "Aucun ami pour le moment",
                    "Recherchez vos amis par pseudo pour démarrer une conversation privée ou un groupe.",
                    {
                      label: "Ajouter un ami",
                      onPress: () => {
                        setTab("add");
                        onSearch("");
                      },
                    }
                  )
                : social.friends.map(renderUserRow)}
            </Tabs.Panel>

            <Tabs.Panel id="online" className="pt-5">
              {onlineFriends.length === 0
                ? emptyState(
                    "Personne en ligne actuellement",
                    "Vous pouvez tout de même envoyer un message : il arrivera dès la reconnexion."
                  )
                : onlineFriends.map(renderUserRow)}
            </Tabs.Panel>

            <Tabs.Panel id="pending" className="pt-5">
              {pendingTotal === 0 ? (
                emptyState(
                  "Aucune demande en attente",
                  "Les invitations reçues et envoyées s'afficheront ici."
                )
              ) : (
                <div className="space-y-6">
                  {social.incoming.length > 0 && (
                    <div>
                      <h2 className="mb-1 text-[13px] font-semibold text-[var(--mp-ink)]">
                        Reçues
                      </h2>
                      {social.incoming.map(renderUserRow)}
                    </div>
                  )}
                  {social.outgoing.length > 0 && (
                    <div>
                      <h2 className="mb-1 text-[13px] font-semibold text-[var(--mp-ink)]">
                        Envoyées
                      </h2>
                      {social.outgoing.map(renderUserRow)}
                    </div>
                  )}
                </div>
              )}
            </Tabs.Panel>

            <Tabs.Panel id="add" className="pt-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onSearch(query);
                }}
                className="mb-5 flex items-center gap-2.5"
              >
                <SearchField
                  className="flex-1"
                  value={query}
                  onChange={setQuery}
                  aria-label="Rechercher un utilisateur"
                >
                  <SearchField.Group>
                    <SearchField.SearchIcon />
                    <SearchField.Input placeholder="Rechercher un pseudo ou un nom…" />
                    <SearchField.ClearButton />
                  </SearchField.Group>
                </SearchField>
                <Button type="submit" isPending={busy}>
                  Rechercher
                </Button>
              </form>

              {social.search.length === 0
                ? emptyState(
                    "Aucun résultat",
                    "Tapez un pseudo ou un nom affiché pour trouver des utilisateurs MagicPlus."
                  )
                : social.search.map(renderUserRow)}
            </Tabs.Panel>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
