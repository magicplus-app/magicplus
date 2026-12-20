import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Chip,
  Dropdown,
  FieldError,
  Input,
  Label,
  SearchField,
  Spinner,
  Tabs,
  TextField,
  toast,
} from "@heroui/react";
import {
  Check,
  Laptop,
  MessageSquare,
  MoreVertical,
  Plus,
  UserMinus,
  UserPlus,
  Users,
  Wifi,
  X,
} from "./Icons";
import type { SocialSnapshot, SocialUser } from "../lib/types";
import { AvatarWithStatus } from "./AvatarWithStatus";
import { Mascot, type MascotPose } from "./Mascot";

type FriendTab = "online" | "all" | "pending" | "add";

const EXACT_ID_RE = /^[0-9]{5,24}$/;
const EXACT_USERNAME_RE = /^(?!\.)[A-Za-z0-9._-]{3,32}(?<!\.)$/;

function cleanFriendTarget(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
}

function validateFriendTarget(raw: string): string | null {
  const cleaned = cleanFriendTarget(raw);
  if (!cleaned) return "Saisissez un nom d'utilisateur exact ou un identifiant.";
  if (EXACT_ID_RE.test(cleaned) || EXACT_USERNAME_RE.test(cleaned)) {
    return null;
  }
  return "Caractères autorisés : A-Z, 0-9, ., _, - (3 à 32 caractères, sans point au début ni à la fin) ou identifiant numérique.";
}

export function FriendsView({
  social,
  busy,
  onAdd,
  onAnswer,
  onRemove,
  onMessage,
  onNewGroup,
}: {
  social: SocialSnapshot;
  busy: boolean;
  onAdd: (target: string) => Promise<string>;
  onAnswer: (userId: string, accept: boolean) => void;
  onRemove: (userId: string) => void;
  onMessage: (userId: string) => void;
  onNewGroup: () => void;
}) {
  const [tab, setTab] = useState<FriendTab>("online");
  const [filterQuery, setFilterQuery] = useState("");
  const [addTarget, setAddTarget] = useState("");
  const lastSocialErrorRef = useRef<string | null>(null);

  useEffect(() => {
    if (!social.error) {
      lastSocialErrorRef.current = null;
      return;
    }
    if (social.error !== lastSocialErrorRef.current) {
      lastSocialErrorRef.current = social.error;
      toast.danger(social.error, { timeout: 5000 });
    }
  }, [social.error]);

  const trimmedAdd = cleanFriendTarget(addTarget);
  const formatError = trimmedAdd ? validateFriendTarget(addTarget) : null;

  const submitAdd = async () => {
    const err = validateFriendTarget(addTarget);
    if (err) {
      toast.danger(err, { timeout: 4500 });
      return;
    }
    try {
      await onAdd(trimmedAdd);
      setAddTarget("");
    } catch (e) {
      toast.danger(e instanceof Error ? e.message : "Impossible d'envoyer la demande.", {
        timeout: 4500,
      });
    }
  };

  const onlineFriends = useMemo(
    () => social.friends.filter((f) => f.online),
    [social.friends]
  );
  const pendingTotal = social.incoming.length + social.outgoing.length;

  const normalizedFilter = filterQuery.trim().toLowerCase();
  const matchesFilter = (u: SocialUser) => {
    if (!normalizedFilter) return true;
    return (
      (u.displayName || "").toLowerCase().includes(normalizedFilter) ||
      u.username.toLowerCase().includes(normalizedFilter)
    );
  };

  const filteredOnline = onlineFriends.filter(matchesFilter);
  const filteredAll = social.friends.filter(matchesFilter);
  const filteredIncoming = social.incoming.filter(matchesFilter);
  const filteredOutgoing = social.outgoing.filter(matchesFilter);

  const renderFriendRow = (user: SocialUser) => {
    const activeDevice = user.devices.find((d) => d.online);
    const subtitle = user.online
      ? user.directLan
        ? `LAN direct${activeDevice ? ` · ${activeDevice.name}` : ""}`
        : activeDevice
        ? `En ligne · ${activeDevice.name}`
        : "En ligne"
      : `@${user.username} · Hors ligne`;

    return (
      <div
        key={`friend-${user.id}`}
        className="group flex items-center justify-between gap-4 border-t border-[var(--mp-hairline)] px-2.5 py-3 transition-colors hover:bg-[var(--mp-rail-hover)]/70"
      >
        <div
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
          onClick={() => onMessage(user.id)}
        >
          <AvatarWithStatus
            name={user.displayName || user.username}
            initials={user.initials}
            src={user.avatarUrl || null}
            size="md"
            showStatus
            online={user.online}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-[14px] font-semibold text-[var(--mp-ink)]">
                {user.displayName || user.username}
              </span>
              {user.directLan && (
                <Chip size="sm" variant="soft" color="success">
                  <Wifi size={12} />
                  LAN
                </Chip>
              )}
            </div>
            <p className="truncate text-[12.5px] text-[var(--mp-muted)]">{subtitle}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label={`Envoyer un message à ${user.displayName || user.username}`}
            onClick={() => onMessage(user.id)}
            className="flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] text-[var(--mp-muted)] transition-colors hover:border-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
          >
            <MessageSquare size={17} />
          </button>
          <Dropdown>
            <Button
              isIconOnly
              size="sm"
              variant="outline"
              aria-label={`Actions pour ${user.displayName || user.username}`}
              className="h-9 w-9 min-w-9 text-[var(--mp-muted)]"
            >
              <MoreVertical size={17} />
            </Button>
            <Dropdown.Popover>
              <Dropdown.Menu
                onAction={(key) => {
                  if (key === "message") onMessage(user.id);
                  if (key === "remove") onRemove(user.id);
                }}
              >
                <Dropdown.Item id="message" textValue="Message">
                  <MessageSquare size={15} />
                  <Label>Envoyer un message</Label>
                </Dropdown.Item>
                <Dropdown.Item id="remove" textValue="Retirer" variant="danger">
                  <UserMinus size={15} />
                  <Label>Retirer cet ami</Label>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>
      </div>
    );
  };

  const renderPendingOrSearchRow = (user: SocialUser) => (
    <div
      key={`${user.relation}-${user.id}`}
      className="flex items-center justify-between gap-4 border-t border-[var(--mp-hairline)] px-2.5 py-3 transition-colors hover:bg-[var(--mp-rail-hover)]/70"
    >
      <div className="flex min-w-0 items-center gap-3">
        <AvatarWithStatus
          name={user.displayName || user.username}
          initials={user.initials}
          src={user.avatarUrl || null}
          size="md"
        />
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold text-[var(--mp-ink)]">
            {user.displayName || user.username}
          </p>
          <p className="truncate text-[12.5px] text-[var(--mp-muted)]">
            @{user.username}
            {user.relation === "received"
              ? " souhaite vous ajouter"
              : user.relation === "sent"
              ? " · Invitation envoyée"
              : ""}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {user.relation === "received" && (
          <>
            <Button size="sm" variant="outline" onPress={() => onAnswer(user.id, false)}>
              <X size={14} />
              Refuser
            </Button>
            <Button size="sm" variant="primary" onPress={() => onAnswer(user.id, true)}>
              <Check size={14} />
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
          <Button size="sm" variant="primary" onPress={() => onAdd(user.username)}>
            <UserPlus size={14} />
            Ajouter
          </Button>
        )}
        {user.relation === "friend" && (
          <Button size="sm" variant="outline" onPress={() => onMessage(user.id)}>
            <MessageSquare size={14} />
            Message
          </Button>
        )}
      </div>
    </div>
  );

  const emptyState = (
    title: string,
    hint: string,
    pose: MascotPose = "sad",
    action?: { label: string; onPress: () => void }
  ) => (
    <div className="mt-4 flex flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--mp-hairline)] px-6 py-12 text-center">
      <Mascot pose={pose} size={96} className="mb-2" />
      <p className="text-[14px] font-semibold text-[var(--mp-ink)]">{title}</p>
      <p className="mt-1 max-w-sm text-[13px] text-[var(--mp-muted)]">{hint}</p>
      {action && (
        <Button size="sm" variant="primary" className="mt-4" onPress={action.onPress}>
          <UserPlus size={15} />
          {action.label}
        </Button>
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Barre supérieure compacte façon Discord */}
      <header className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-[var(--mp-hairline)] px-5">
        <div className="flex min-w-0 items-center gap-2.5 overflow-x-auto">
          <div className="flex shrink-0 items-center gap-2 pr-1 text-[var(--mp-ink)]">
            <Users size={19} />
            <h1 className="text-[15px] font-semibold tracking-[-0.01em]">Amis</h1>
          </div>

          <span className="h-4 w-px shrink-0 bg-[var(--mp-hairline)]" aria-hidden="true" />

          <Tabs
            className="w-fit shrink-0"
            selectedKey={tab === "add" ? "" : tab}
            onSelectionChange={(key) => {
              const next = String(key) as FriendTab;
              if (next === "online" || next === "all" || next === "pending") {
                setTab(next);
              }
            }}
          >
            <Tabs.ListContainer className="w-max">
              <Tabs.List aria-label="Filtrer les amis" className="flex-nowrap">
                <Tabs.Tab id="online" className="h-7 px-3 text-[12.5px]">
                  En ligne
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="all" className="h-7 px-3 text-[12.5px]">
                  Tous
                  <Tabs.Indicator />
                </Tabs.Tab>
                {(pendingTotal > 0 || tab === "pending") && (
                  <Tabs.Tab id="pending" className="h-7 gap-1.5 px-3 text-[12.5px]">
                    <span>En attente</span>
                    {pendingTotal > 0 && (
                      <span className="rounded-[5px] bg-[var(--mp-badge-bg)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--mp-signal-ink)]">
                        {pendingTotal}
                      </span>
                    )}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                )}
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>

        <Button size="sm" variant="outline" onPress={onNewGroup} className="shrink-0">
          <Plus size={15} />
          <span className="hidden sm:inline">Nouveau groupe</span>
        </Button>
      </header>

      {/* Corps 2 colonnes : liste principale + panneau En ligne façon Discord */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Colonne principale */}
        <div className="mp-scroll flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          {/* Onglet Ajouter */}
          {tab === "add" ? (
            <div key="add" className="mp-tab-fade w-full space-y-5">
              <div>
                <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[var(--mp-ink)]">
                  Ajouter un ami
                </h2>
                <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
                  Saisissez son nom d'utilisateur exact ou son identifiant numérique pour lui envoyer
                  une demande d'ami.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitAdd();
                }}
                className="flex flex-wrap items-start gap-2.5"
              >
                <TextField
                  value={addTarget}
                  onChange={setAddTarget}
                  isInvalid={Boolean(formatError)}
                  name="friendTarget"
                  className="min-w-[240px] flex-1"
                >
                  <Label className="sr-only">Nom d'utilisateur ou identifiant exact</Label>
                  <Input
                    placeholder="ex. zyno01 ou 123456789012345678"
                    autoComplete="off"
                    spellCheck={false}
                    className="h-9 text-[13px]"
                  />
                  {formatError && (
                    <FieldError className="mt-1.5 text-[12px]">{formatError}</FieldError>
                  )}
                </TextField>

                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  isPending={busy}
                  isDisabled={!trimmedAdd || Boolean(formatError)}
                  className="h-9 shrink-0"
                >
                  {({ isPending }) => (
                    <>
                      <span className={isPending ? "invisible" : undefined}>
                        Envoyer une demande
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
              </form>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Barre de recherche HeroUI + bouton Ajouter un ami */}
              <div className="flex items-center gap-2.5">
                <SearchField
                  value={filterQuery}
                  onChange={setFilterQuery}
                  aria-label="Filtrer la liste d'amis"
                  className="min-w-0 flex-1"
                >
                  <SearchField.Group className="h-9 rounded-lg">
                    <SearchField.SearchIcon />
                    <SearchField.Input placeholder="Rechercher" className="text-[13px]" />
                    <SearchField.ClearButton />
                  </SearchField.Group>
                </SearchField>
                <Button
                  size="sm"
                  variant="primary"
                  onPress={() => setTab("add")}
                  className="h-9 shrink-0"
                >
                  <Plus size={14} />
                  Ajouter
                </Button>
              </div>

              {/* Bandeau demandes reçues */}
              {tab !== "pending" && social.incoming.length > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--mp-signal)]/25 bg-[var(--mp-signal-soft)] px-3.5 py-2.5">
                  <span className="text-[13px] font-medium text-[var(--mp-ink)]">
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

              {/* En ligne */}
              {tab === "online" && (
                <div key="online" className="mp-tab-fade">
                  <p className="mb-2 text-[12.5px] font-medium text-[var(--mp-muted)]">
                    En ligne · {filteredOnline.length}
                  </p>
                  {filteredOnline.length === 0
                    ? emptyState(
                        filterQuery
                          ? "Aucun ami en ligne ne correspond"
                          : "Personne en ligne actuellement",
                        filterQuery
                          ? "Essayez un autre nom ou consultez l'onglet Tous."
                          : "Vous pouvez tout de même envoyer un message à un ami ou en ajouter un nouveau.",
                        filterQuery ? "not-found" : "sad",
                        !filterQuery
                          ? {
                              label: "Ajouter un ami",
                              onPress: () => setTab("add"),
                            }
                          : undefined
                      )
                    : filteredOnline.map(renderFriendRow)}
                </div>
              )}

              {/* Tous */}
              {tab === "all" && (
                <div key="all" className="mp-tab-fade">
                  <p className="mb-2 text-[12.5px] font-medium text-[var(--mp-muted)]">
                    Tous les amis · {filteredAll.length}
                  </p>
                  {filteredAll.length === 0
                    ? emptyState(
                        filterQuery ? "Aucun ami trouvé" : "Aucun ami pour le moment",
                        filterQuery
                          ? "Essayez une autre recherche."
                          : "Ajoutez vos proches par nom d'utilisateur exact ou identifiant pour démarrer une discussion ou un groupe chiffré.",
                        filterQuery ? "not-found" : "sad",
                        !filterQuery
                          ? {
                              label: "Ajouter un ami",
                              onPress: () => setTab("add"),
                            }
                          : undefined
                      )
                    : filteredAll.map(renderFriendRow)}
                </div>
              )}

              {/* En attente */}
              {tab === "pending" && (
                <div key="pending" className="mp-tab-fade space-y-6">
                  {pendingTotal === 0 ? (
                    emptyState(
                      "Aucune demande en attente",
                      "Les invitations reçues et envoyées s'afficheront ici.",
                      "idle"
                    )
                  ) : (
                    <>
                      {filteredIncoming.length > 0 && (
                        <div>
                          <p className="mb-2 text-[12.5px] font-medium text-[var(--mp-muted)]">
                            Reçues · {filteredIncoming.length}
                          </p>
                          {filteredIncoming.map(renderPendingOrSearchRow)}
                        </div>
                      )}
                      {filteredOutgoing.length > 0 && (
                        <div>
                          <p className="mb-2 text-[12.5px] font-medium text-[var(--mp-muted)]">
                            Envoyées · {filteredOutgoing.length}
                          </p>
                          {filteredOutgoing.map(renderPendingOrSearchRow)}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Panneau latéral droit façon Discord ("En ligne") */}
        <aside className="mp-scroll hidden w-[290px] shrink-0 overflow-y-auto border-l border-[var(--mp-hairline)] bg-transparent p-4 lg:flex lg:flex-col xl:w-[320px]">
          <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
            En ligne
          </h2>

          {onlineFriends.length === 0 ? (
            <div className="mt-4 flex flex-col items-center rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] p-5 text-center">
              <Mascot pose="wave" size={76} className="mb-2" />
              <p className="text-[13.5px] font-semibold text-[var(--mp-ink)]">
                C'est calme pour le moment
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-[var(--mp-muted)]">
                Dès qu'un ami se connecte ou partage votre réseau local, son appareil apparaîtra ici.
              </p>
            </div>
          ) : (
            <div className="mt-3.5 space-y-2.5">
              {onlineFriends.map((friend) => {
                const onlineDevices = friend.devices.filter((d) => d.online);
                return (
                  <button
                    key={`card-${friend.id}`}
                    type="button"
                    onClick={() => onMessage(friend.id)}
                    className="w-full rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] p-3 text-left transition-colors hover:border-[var(--mp-muted)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AvatarWithStatus
                          name={friend.displayName || friend.username}
                          initials={friend.initials}
                          src={friend.avatarUrl || null}
                          size="sm"
                          showStatus
                          online
                        />
                        <div className="min-w-0">
                          <p className="truncate text-[13.5px] font-semibold text-[var(--mp-ink)]">
                            {friend.displayName || friend.username}
                          </p>
                          <p className="truncate text-[11.5px] text-[var(--mp-muted)]">
                            {friend.directLan ? "Sur le même réseau" : "Connecté via serveur"}
                          </p>
                        </div>
                      </div>
                      {friend.directLan && (
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[var(--mp-lan-soft)] text-[var(--mp-lan)]">
                          <Wifi size={15} />
                        </span>
                      )}
                    </div>

                    {onlineDevices.length > 0 && (
                      <div className="mt-2.5 space-y-1.5 rounded-[8px] border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] px-2.5 py-2">
                        {onlineDevices.slice(0, 2).map((dev) => (
                          <div key={dev.id} className="flex items-center gap-2 text-[12px]">
                            <Laptop size={14} className="shrink-0 text-[var(--mp-muted)]" />
                            <span className="min-w-0 flex-1 truncate font-medium text-[var(--mp-ink)]">
                              {dev.name}
                            </span>
                            {dev.sameNetwork && (
                              <span className="shrink-0 text-[10.5px] font-medium text-[var(--mp-lan)]">
                                LAN
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
