import { useEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  Chip,
  Dropdown,
  Input,
  Label,
  Modal,
  Popover,
  SearchField,
  TextArea,
  TextField,
} from "@heroui/react";
import {
  Hash,
  Paperclip,
  Plus,
  Send,
  Smile,
  Reply,
  Pencil,
  Trash2,
  Pin,
  MoreHorizontal,
  Users,
  LogOut,
  Wifi,
  Check,
  CheckCheck,
  MessageSquarePlus,
  X,
  FileText,
} from "./Icons";
import type { ChatMessage, ConversationSummary, ServerProfile, SocialUser } from "../lib/types";
import { AvatarWithStatus } from "./AvatarWithStatus";
import { Mascot } from "./Mascot";
import { ProfileCard } from "./ProfileCard";
import { EmojiPickerPopover } from "./EmojiPickerPopover";
import { useMediaViewer } from "./MediaViewerModal";
import { GifPicker } from "./GifPicker";
import type { GifResult } from "../lib/transport";

const QUICK_EMOJIS = ["👍", "❤️", "😂", "🔥", "🎉", "👀", "✅", "🙏"];

export function ChatView({
  conversations,
  getFilePreviewUrl,
  searchGifs,
  sendGif,
  friends,
  activeId,
  messages,
  onSelect,
  onSend,
  onAttach,
  onEdit,
  onDelete,
  onReact,
  onPin,
  onOpenFriend,
  onCreateGroup,
  onAddMembers,
  onRenameGroup,
  onLeaveGroup,
  openNewGroupSignal,
  onConsumeNewGroupSignal,
  onGoToFriends,
  onTyping,
  onOpenProfile,
}: {
  conversations: ConversationSummary[];
  getFilePreviewUrl: (path: string) => string;
  searchGifs: (query: string) => Promise<GifResult[]>;
  sendGif: (conversationId: string, gif: GifResult) => Promise<void>;
  friends: SocialUser[];
  activeId: string | null;
  messages: ChatMessage[];
  onSelect: (id: string) => void;
  onSend: (conversationId: string, text: string, replyTo?: string | null) => Promise<boolean>;
  onAttach: (conversationId: string, text: string) => Promise<boolean>;
  onEdit: (conversationId: string, messageId: string, text: string) => Promise<boolean>;
  onDelete: (conversationId: string, messageId: string) => Promise<void>;
  onReact: (conversationId: string, messageId: string, emoji: string) => Promise<void>;
  onPin: (conversationId: string, messageId: string, pin: boolean) => Promise<void>;
  onOpenFriend: (userId: string) => Promise<void>;
  onCreateGroup: (name: string, friendIds: string[]) => Promise<void>;
  onAddMembers: (conversationId: string, friendIds: string[]) => Promise<void>;
  onRenameGroup: (conversationId: string, name: string) => Promise<void>;
  onLeaveGroup: (conversationId: string) => Promise<void>;
  openNewGroupSignal: number;
  onConsumeNewGroupSignal: () => void;
  onGoToFriends: () => void;
  onTyping?: (conversationId: string) => void;
  onOpenProfile?: (userId: string) => Promise<ServerProfile | null>;
}) {
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const { openMedia } = useMediaViewer();
  const [replyTo, setReplyTo] = useState<{ id: string; author: string; excerpt: string } | null>(
    null
  );
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [showMembers, setShowMembers] = useState(false);

  // Modales
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [modalError, setModalError] = useState("");
  const [profileView, setProfileView] = useState<ServerProfile | null>(null);

  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openNewGroupSignal > 0) {
      setGroupName("");
      setSelectedFriends([]);
      setModalError("");
      setNewGroupOpen(true);
      onConsumeNewGroupSignal();
    }
  }, [openNewGroupSignal, onConsumeNewGroupSignal]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeId, messages.length]);

  const active = conversations.find((c) => c.id === activeId) ?? null;

  const peerFriend = (conversation: ConversationSummary | null) => {
    if (!conversation || conversation.kind !== "direct") return undefined;
    const other = conversation.members.find((member) => !member.me && member.userId);
    return friends.find(
      (friend) =>
        friend.id === other?.userId ||
        friend.userId === other?.userId ||
        friend.displayName === conversation.title ||
        friend.username === conversation.title
    );
  };

  const profileForMessage = (msg: ChatMessage) => {
    if (msg.me) {
      return { userId: msg.authorUserId, avatarUrl: msg.authorAvatarUrl };
    }
    const friend =
      friends.find(
        (f) =>
          f.id === msg.authorUserId ||
          f.userId === msg.authorUserId ||
          f.devices.some((d) => d.id === msg.authorId)
      ) || peerFriend(active);
    return {
      userId: msg.authorUserId || friend?.id || friend?.userId,
      avatarUrl: friend?.avatarUrl || msg.authorAvatarUrl || (active?.kind === "direct" ? active.avatarUrl : undefined),
    };
  };

  const filtered = conversations.filter((c) =>
    c.title.toLowerCase().includes(filter.trim().toLowerCase())
  );
  const directs = filtered.filter((c) => c.kind === "direct");
  const groups = filtered.filter((c) => c.kind === "group");

  const handleSubmit = async () => {
    if (!active || sendingRef.current) return;
    const text = draft.trim();
    if (!text) return;
    sendingRef.current = true;
    setSending(true);
    try {
      const ok = editing ? await onEdit(active.id, editing.id, text) : await onSend(active.id, text, replyTo?.id ?? null);
      if (ok) {
        setEditing(null);
        setReplyTo(null);
        setDraft((current) => current.trim() === text ? "" : current);
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const toggleFriend = (id: string, checked: boolean) => {
    setSelectedFriends((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  };

  const renderConversationRow = (conv: ConversationSummary) => {
    const selected = conv.id === activeId;
    return (
      <button
        key={conv.id}
        type="button"
        onClick={() => onSelect(conv.id)}
        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
          selected
            ? "bg-[var(--mp-rail-active)] text-[var(--mp-ink)]"
            : "text-[var(--mp-ink)] hover:bg-[var(--mp-rail-hover)]"
        }`}
      >
        {conv.kind === "group" ? (
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--mp-canvas)] text-[var(--mp-muted)] ring-1 ring-[var(--mp-hairline)]">
            <Hash className="h-4 w-4" />
          </div>
        ) : (
          <AvatarWithStatus
            name={conv.title}
            initials={conv.initials}
            src={
              conv.kind === "direct"
                ? peerFriend(conv)?.avatarUrl || conv.avatarUrl
                : conv.avatarUrl
            }
            size="sm"
            showStatus
            online={conv.online}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`truncate text-[13.5px] ${
                conv.unread > 0 || selected ? "font-semibold" : "font-medium"
              }`}
            >
              {conv.title}
            </span>
            <span className="shrink-0 text-[11px] text-[var(--mp-muted)]">{conv.timestamp}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[12px] text-[var(--mp-muted)]">
              {(conv.typing?.length ?? 0) > 0
                ? `${conv.typing.join(", ")} écrit…`
                : conv.preview || "Aucun message"}
            </span>
            {conv.unread > 0 && (
              <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-[6px] bg-[var(--mp-badge-bg)] px-1.5 text-[10.5px] font-semibold text-[var(--mp-signal-ink)]">
                {conv.unread}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  };

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Colonne des conversations (masquée lorsqu'il n'y a aucune discussion) */}
      {conversations.length > 0 && (
        <section className="flex w-[268px] shrink-0 flex-col border-r border-[var(--mp-hairline)] bg-transparent">
        <div className="flex items-center justify-between px-3.5 pb-2 pt-4">
          <h1 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--mp-ink)]">
            Discussions
          </h1>
          <div className="flex items-center gap-0.5">
            <Button
              size="sm"
              isIconOnly
              variant="ghost"
              aria-label="Nouveau message privé"
              onPress={() => setNewDmOpen(true)}
              className="h-7 w-7 text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
            >
              <MessageSquarePlus className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              isIconOnly
              variant="ghost"
              aria-label="Nouveau groupe"
              onPress={() => {
                setGroupName("");
                setSelectedFriends([]);
                setModalError("");
                setNewGroupOpen(true);
              }}
              className="h-7 w-7 text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="px-3 pb-3">
          <SearchField value={filter} onChange={setFilter} aria-label="Filtrer les discussions">
            <SearchField.Group className="h-8 rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-rail)]">
              <SearchField.SearchIcon />
              <SearchField.Input placeholder="Rechercher…" className="text-[13px]" />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>
        </div>

        <div className="mp-scroll flex-1 space-y-4 overflow-y-auto px-2 pb-4">
          {directs.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[11.5px] font-medium text-[var(--mp-muted)]">
                Messages privés
              </p>
              <div className="space-y-0.5">{directs.map(renderConversationRow)}</div>
            </div>
          )}
          {groups.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[11.5px] font-medium text-[var(--mp-muted)]">
                Groupes
              </p>
              <div className="space-y-0.5">{groups.map(renderConversationRow)}</div>
            </div>
          )}
          {filtered.length === 0 && (
            <div className="flex flex-col items-center px-3 py-8 text-center">
              <Mascot pose={filter.trim() ? "not-found" : "wave"} size={76} className="mb-2" />
              <p className="text-[13px] text-[var(--mp-muted)]">
                {filter.trim()
                  ? "Aucune discussion trouvée."
                  : "Aucune discussion pour le moment."}
              </p>
              {!filter.trim() && (
                <Button size="sm" variant="outline" className="mt-3" onPress={onGoToFriends}>
                  Ajouter un ami
                </Button>
              )}
            </div>
          )}
        </div>
      </section>
      )}

      {/* Zone des messages */}
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--mp-canvas)]">
        {!active ? (
          <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-8 text-center">
            <img
              src="/bg-home.jpg"
              alt=""
              aria-hidden="true"
              className="mp-home-bg pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-right"
            />
            <div className="relative z-10 flex flex-col items-center">
              <Mascot pose={conversations.length === 0 ? "wave" : "idea"} size={104} className="mb-3" />
              <h2 className="text-[16px] font-semibold text-[var(--mp-ink)]">
                {conversations.length === 0
                  ? "Aucune discussion pour le moment"
                  : "Choisissez une discussion"}
              </h2>
              <p className="mt-1 max-w-sm text-[13.5px] text-[var(--mp-muted)]">
                Ouvrez un message privé avec un ami ou créez un groupe chiffré de bout en bout.
              </p>
              <div className="mt-5 flex items-center gap-2">
                <Button size="sm" onPress={() => setNewGroupOpen(true)}>
                  <Plus className="h-4 w-4" />
                  Nouveau groupe
                </Button>
                <Button size="sm" variant="outline" onPress={onGoToFriends}>
                  Voir mes amis
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* En-tête de la discussion */}
            <header className="flex h-[56px] shrink-0 items-center justify-between gap-4 border-b border-[var(--mp-hairline)] px-5">
              <div className="flex min-w-0 items-center gap-2.5">
                {active.kind === "group" ? (
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--mp-rail)] text-[var(--mp-muted)]">
                    <Hash className="h-4 w-4" />
                  </div>
                ) : (
                  <button
                    type="button"
                    className="rounded-full"
                    onClick={() => {
                      const other = active.members.find((m) => !m.me && m.userId);
                      const userId = other?.userId || peerFriend(active)?.id;
                      if (userId && onOpenProfile) {
                        void onOpenProfile(userId).then((p) => p && setProfileView(p));
                      }
                    }}
                  >
                    <AvatarWithStatus
                      name={active.title}
                      initials={active.initials}
                      src={peerFriend(active)?.avatarUrl || active.avatarUrl}
                      size="sm"
                      showStatus
                      online={active.online}
                    />
                  </button>
                )}
                <h2 className="truncate text-[15px] font-semibold text-[var(--mp-ink)]">
                  {active.title}
                </h2>
                {active.directLan && (
                  <Chip size="sm" variant="soft" color="success">
                    <Wifi className="h-3 w-3" />
                    LAN direct
                  </Chip>
                )}
                {active.kind === "group" && (
                  <span className="hidden text-[12px] text-[var(--mp-muted)] sm:inline">
                    {active.memberCount} membres
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                {active.kind === "group" && (
                  <Button
                    size="sm"
                    isIconOnly
                    variant={showMembers ? "secondary" : "ghost"}
                    aria-label="Membres"
                    onPress={() => setShowMembers((v) => !v)}
                    className="h-8 w-8"
                  >
                    <Users className="h-4 w-4" />
                  </Button>
                )}
                {active.kind === "group" && (
                  <Dropdown>
                    <Button size="sm" isIconOnly variant="ghost" aria-label="Options du groupe" className="h-8 w-8">
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                    <Dropdown.Popover>
                      <Dropdown.Menu
                        onAction={(key) => {
                          if (key === "add") {
                            setSelectedFriends([]);
                            setModalError("");
                            setAddMembersOpen(true);
                          } else if (key === "rename") {
                            setGroupName(active.title);
                            setRenameOpen(true);
                          } else if (key === "leave") {
                            void onLeaveGroup(active.id);
                          }
                        }}
                      >
                        <Dropdown.Item id="add" textValue="Ajouter des membres">
                          <Users className="h-4 w-4" />
                          <Label>Ajouter des amis</Label>
                        </Dropdown.Item>
                        <Dropdown.Item id="rename" textValue="Renommer">
                          <Pencil className="h-4 w-4" />
                          <Label>Renommer le groupe</Label>
                        </Dropdown.Item>
                        <Dropdown.Item id="leave" textValue="Quitter le groupe" variant="danger">
                          <LogOut className="h-4 w-4" />
                          <Label>Quitter le groupe</Label>
                        </Dropdown.Item>
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>
                )}
              </div>
            </header>

            {/* Corps : messages + panneau membres optionnel */}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="mp-scroll flex-1 overflow-y-auto px-5 py-4">
                <div className="mx-auto flex max-w-[820px] flex-col gap-0.5">
                  {messages.length === 0 && (
                    <div className="py-12 text-center text-[13.5px] text-[var(--mp-muted)]">
                      Début de votre échange avec{" "}
                      <span className="font-medium text-[var(--mp-ink)]">{active.title}</span>.
                      Tous les messages sont chiffrés de bout en bout.
                    </div>
                  )}

                  {messages.map((msg, idx) => {
                    const prev = messages[idx - 1];
                    const grouped =
                      prev &&
                      (prev.me && msg.me
                        ? true
                        : (prev.authorUserId || prev.authorId) === (msg.authorUserId || msg.authorId)) &&
                      !msg.replyTo &&
                      !prev.pinned &&
                      prev.time === msg.time;

                    return (
                      <article
                        key={msg.id}
                        className={`group relative flex gap-3 rounded-lg px-2 py-1 transition-colors hover:bg-[var(--mp-rail)] ${
                          grouped ? "pt-0.5" : "mt-2.5 pt-1.5"
                        }`}
                      >
                        <div className="w-8 shrink-0">
                          {!grouped ? (
                            <button
                              type="button"
                              className="rounded-full"
                              onClick={() => {
                                const profile = profileForMessage(msg);
                                if (profile.userId && onOpenProfile) {
                                  void onOpenProfile(profile.userId).then((p) => p && setProfileView(p));
                                }
                              }}
                            >
                              <AvatarWithStatus
                                name={msg.authorName}
                                initials={msg.authorInitials}
                                src={profileForMessage(msg).avatarUrl}
                                size="sm"
                              />
                            </button>
                          ) : (
                            <span className="invisible block pt-0.5 text-center text-[10.5px] text-[var(--mp-muted)] group-hover:visible">
                              {msg.time}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          {!grouped && (
                            <div className="mb-0.5 flex items-baseline gap-2">
                              <span className="text-[13.5px] font-semibold text-[var(--mp-ink)]">
                                {msg.me ? "Vous" : msg.authorName}
                              </span>
                              <span className="text-[11px] text-[var(--mp-muted)]">{msg.time}</span>
                              {msg.pinned && (
                                <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--mp-signal)]">
                                  <Pin className="h-3 w-3" /> Épinglé
                                </span>
                              )}
                            </div>
                          )}

                          {msg.replyTo && (
                            <div className="mb-1 flex items-center gap-1.5 border-l-2 border-[var(--mp-hairline)] pl-2 text-[12px] text-[var(--mp-muted)]">
                              <span className="font-medium text-[var(--mp-ink)]">
                                {msg.replyTo.author}
                              </span>
                              <span className="truncate">{msg.replyTo.excerpt}</span>
                            </div>
                          )}

                          {msg.text && (
                            <p className="whitespace-pre-wrap break-words text-[14px] leading-[1.45] text-[var(--mp-ink)]">
                              {msg.text}
                              {msg.edited && (
                                <span className="ml-1.5 text-[11px] text-[var(--mp-muted)]">
                                  (modifié)
                                </span>
                              )}
                              {msg.me && (
                                <span className="ml-1.5 inline-flex align-middle text-[var(--mp-muted)]">
                                  {msg.status === "sending" ? (
                                    <span title="En attente de connexion" aria-label="En attente de connexion">...</span>
                                  ) : msg.status === "read" ? (
                                    <CheckCheck className="h-3.5 w-3.5 text-[var(--mp-signal)]" />
                                  ) : msg.status === "delivered" ? (
                                    <CheckCheck className="h-3.5 w-3.5" />
                                  ) : (
                                    <Check className="h-3.5 w-3.5" />
                                  )}
                                </span>
                              )}
                            </p>
                          )}

                          {!msg.text && msg.me && <span className="text-[11px] text-[var(--mp-muted)]">{msg.status === "sending" ? "En attente de connexion" : msg.status === "read" ? "Lu" : msg.status === "delivered" ? "Reçu" : "Envoyé"}</span>}
                          {msg.attachments.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-2">
                              {msg.attachments.map((att) => {
                                const url = att.path ? getFilePreviewUrl(att.path) : undefined;
                                if (url && att.kind === "image") return (
                                  <button key={att.id} type="button" onClick={() => openMedia({ url, title: att.name, fileName: att.name })} aria-label={`Agrandir ${att.name}`}>
                                    <img src={url} alt={att.name} loading="lazy" className="max-h-64 max-w-full rounded-lg object-contain" />
                                  </button>
                                );
                                if (url && att.kind === "video") return <video key={att.id} src={url} controls preload="metadata" className="max-h-64 max-w-full rounded-lg" />;
                                return <div key={att.id} className="inline-flex items-center gap-2 rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] px-3 py-1.5 text-[12.5px]">
                                  <FileText className="h-4 w-4 text-[var(--mp-muted)]" />
                                  {url ? <a href={url} download={att.name} className="font-medium text-[var(--mp-signal)]">{att.name}</a> : <span>{att.name} ({msg.uploadPending ? "en attente" : "indisponible"})</span>}
                                  <span className="text-[var(--mp-muted)]">{att.size}</span>
                                </div>;
                              })}
                            </div>
                          )}

                          {msg.reactions.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {msg.reactions.map((r) => (
                                <button
                                  key={r.emoji}
                                  type="button"
                                  onClick={() => void onReact(active.id, msg.id, r.emoji)}
                                  className={`inline-flex items-center gap-1 rounded-[7px] border px-2 py-0.5 text-[12px] transition-colors ${
                                    r.mine
                                      ? "border-[var(--mp-signal)]/40 bg-[var(--mp-signal-soft)] text-[var(--mp-signal)]"
                                      : "border-[var(--mp-hairline)] bg-[var(--mp-canvas)] text-[var(--mp-ink)] hover:bg-[var(--mp-rail-hover)]"
                                  }`}
                                >
                                  <span>{r.emoji}</span>
                                  <span className="font-medium">{r.count}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Barre d'actions flottante au survol */}
                        <div className={`${msg.uploadPending ? "hidden" : "invisible group-hover:visible"} absolute -top-3 right-2 flex items-center gap-0.5 rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] p-0.5 shadow-sm`}>
                          <Popover>
                            <Button
                              size="sm"
                              isIconOnly
                              variant="ghost"
                              className="h-7 w-7 rounded-md text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                              aria-label="Réagir"
                            >
                              <Smile className="h-3.5 w-3.5" />
                            </Button>
                            <Popover.Content placement="top" className="p-1.5">
                              <Popover.Dialog className="flex gap-1 outline-none">
                                {QUICK_EMOJIS.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => void onReact(active.id, msg.id, em)}
                                    className="rounded-md p-1.5 text-[16px] hover:bg-[var(--mp-rail-hover)]"
                                  >
                                    {em}
                                  </button>
                                ))}
                              </Popover.Dialog>
                            </Popover.Content>
                          </Popover>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTo({
                                id: msg.id,
                                author: msg.me ? "Vous" : msg.authorName,
                                excerpt: msg.text.slice(0, 80) || "Pièce jointe",
                              })
                            }
                            className="rounded-md p-1 text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                            aria-label="Répondre"
                          >
                            <Reply className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onPin(active.id, msg.id, !msg.pinned)}
                            className="rounded-md p-1 text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                            aria-label={msg.pinned ? "Désépingler" : "Épingler"}
                          >
                            <Pin className="h-3.5 w-3.5" />
                          </button>
                          {msg.me && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditing({ id: msg.id, text: msg.text });
                                  setDraft(msg.text);
                                }}
                                className="rounded-md p-1 text-[var(--mp-muted)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)]"
                                aria-label="Modifier"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDelete(active.id, msg.id)}
                                className="rounded-md p-1 text-[var(--mp-muted)] hover:bg-[var(--mp-danger-soft)] hover:text-[var(--mp-danger-ink)]"
                                aria-label="Supprimer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </article>
                    );
                  })}
                  <div ref={endRef} />
                </div>
              </div>

              {/* Panneau latéral membres */}
              {showMembers && active.kind === "group" && (
                <aside className="mp-scroll w-[220px] shrink-0 overflow-y-auto border-l border-[var(--mp-hairline)] bg-transparent p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[12.5px] font-semibold text-[var(--mp-ink)]">
                      Membres ({active.members.length})
                    </span>
                    <Button
                      size="sm"
                      isIconOnly
                      variant="ghost"
                      aria-label="Ajouter des membres"
                      onPress={() => {
                        setSelectedFriends([]);
                        setAddMembersOpen(true);
                      }}
                      className="h-6 w-6"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <div className="space-y-1">
                    {active.members.map((m) => (
                      <button
                        key={m.userId || m.id}
                        type="button"
                        className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-[var(--mp-rail-hover)]"
                        onClick={() => {
                          if (m.userId && onOpenProfile) {
                            void onOpenProfile(m.userId).then((p) => p && setProfileView(p));
                          }
                        }}
                      >
                        <AvatarWithStatus
                          name={m.name}
                          initials={m.name.slice(0, 2).toUpperCase()}
                          src={m.avatarUrl}
                          size="sm"
                          showStatus
                          online={m.online}
                        />
                        <span className="truncate text-[13px] text-[var(--mp-ink)]">
                          {m.me ? `${m.name} (vous)` : m.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </aside>
              )}
            </div>

            {/* Zone de saisie */}
            <footer className="shrink-0 px-5 pb-4 pt-2">
              <div className="mx-auto max-w-[820px]">
                {(replyTo || editing) && (
                  <div className="mb-1.5 flex items-center justify-between rounded-lg bg-[var(--mp-rail)] px-3 py-1.5 text-[12px] text-[var(--mp-muted)]">
                    <span className="truncate">
                      {editing
                        ? "Modification du message"
                        : `Réponse à ${replyTo?.author} : ${replyTo?.excerpt}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTo(null);
                        setEditing(null);
                        setDraft("");
                      }}
                      className="ml-2 rounded p-0.5 hover:bg-[var(--mp-rail-hover)]"
                      aria-label="Annuler"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {(active.typing?.length ?? 0) > 0 && (
                  <p className="mb-1.5 px-1 text-[12px] text-[var(--mp-muted)]">
                    {active.typing.join(", ")} {active.typing.length > 1 ? "sont en train d'écrire…" : "est en train d'écrire…"}
                  </p>
                )}
                <div className="flex items-end gap-2 rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] p-2 focus-within:border-[var(--mp-signal)] focus-within:ring-2 focus-within:ring-[var(--mp-signal)]/15">
                  <Button
                    size="sm"
                    isIconOnly
                    variant="ghost"
                    aria-label="Joindre un fichier"
                    isDisabled={sending || Boolean(editing)}
                    onPress={() => {
                      if (sendingRef.current) return;
                      const text = draft;
                      sendingRef.current = true;
                      setSending(true);
                      void onAttach(active.id, text).then((sent) => {
                        if (sent) setDraft((current) => current === text ? "" : current);
                      }).finally(() => { sendingRef.current = false; setSending(false); });
                    }}
                    className="h-8 w-8 shrink-0 text-[var(--mp-muted)]"
                  >
                    <Paperclip className="h-4 w-4" />
                  </Button>

                  <TextArea
                    rows={1}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (active && onTyping) onTyping(active.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSubmit();
                      }
                    }}
                    placeholder={`Écrire à ${active.title}…`}
                    className="max-h-36 min-h-[32px] flex-1 resize-none border-0 bg-transparent px-1 py-1 text-[14px] shadow-none outline-none focus:ring-0"
                  />

                  <GifPicker search={searchGifs} send={(gif) => sendGif(active.id, gif)} />
                  <EmojiPickerPopover onSelect={(emoji) => setDraft((d) => d + emoji)} />

                  <Button
                    size="sm"
                    isIconOnly
                    aria-label="Envoyer"
                    isDisabled={!draft.trim() || sending}
                    onPress={() => void handleSubmit()}
                    className="h-8 w-8 shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </footer>
          </>
        )}
      </section>

      {/* Modale : Nouveau message privé */}
      <Modal isOpen={newDmOpen} onOpenChange={setNewDmOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="sm:max-w-[400px]">
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>Nouveau message privé</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                {friends.length === 0 ? (
                  <p className="text-[13px] text-[var(--mp-muted)]">
                    Ajoutez d'abord un ami dans l'onglet Amis pour ouvrir une discussion.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--mp-hairline)]">
                    {friends.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={async () => {
                          setNewDmOpen(false);
                          await onOpenFriend(f.id);
                        }}
                        className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-[var(--mp-rail)]"
                      >
                        <AvatarWithStatus
                          name={f.displayName}
                          initials={f.initials}
                          src={f.avatarUrl || null}
                          size="sm"
                          showStatus
                          online={f.online}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13.5px] font-medium text-[var(--mp-ink)]">
                            {f.displayName}
                          </p>
                          <p className="truncate text-[12px] text-[var(--mp-muted)]">
                            @{f.username}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Modale : Nouveau groupe */}
      <Modal isOpen={newGroupOpen} onOpenChange={setNewGroupOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="sm:max-w-[440px]">
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>Nouveau groupe</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-4">
                <TextField value={groupName} onChange={setGroupName} name="group-name">
                  <Label>Nom du groupe</Label>
                  <Input placeholder="Ex. Équipe design, Week-end…" />
                </TextField>
                <div>
                  <p className="mb-2 text-[13px] font-medium text-[var(--mp-ink)]">
                    Inviter des amis
                  </p>
                  {friends.length === 0 ? (
                    <p className="text-[13px] text-[var(--mp-muted)]">
                      Ajoutez d'abord des amis dans l'onglet Amis.
                    </p>
                  ) : (
                    <div className="max-h-56 space-y-2 overflow-y-auto">
                      {friends.map((f) => (
                        <Checkbox
                          key={f.id}
                          isSelected={selectedFriends.includes(f.id)}
                          onChange={(checked) => toggleFriend(f.id, checked)}
                        >
                          <Checkbox.Content>
                            <Checkbox.Control>
                              <Checkbox.Indicator />
                            </Checkbox.Control>
                            {f.displayName} (@{f.username})
                          </Checkbox.Content>
                        </Checkbox>
                      ))}
                    </div>
                  )}
                </div>
                {modalError && <p className="text-[12.5px] text-[var(--mp-danger-ink)]">{modalError}</p>}
              </Modal.Body>
              <Modal.Footer>
                <Button variant="ghost" onPress={() => setNewGroupOpen(false)}>
                  Annuler
                </Button>
                <Button
                  isDisabled={!groupName.trim() || selectedFriends.length === 0}
                  onPress={async () => {
                    try {
                      await onCreateGroup(groupName.trim(), selectedFriends);
                      setNewGroupOpen(false);
                    } catch (e) {
                      setModalError(e instanceof Error ? e.message : "Création impossible");
                    }
                  }}
                >
                  Créer le groupe
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Modale : Ajouter des amis au groupe */}
      <Modal isOpen={addMembersOpen} onOpenChange={setAddMembersOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="sm:max-w-[420px]">
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>Ajouter des membres</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-2">
                {friends.map((f) => (
                  <Checkbox
                    key={f.id}
                    isSelected={selectedFriends.includes(f.id)}
                    onChange={(checked) => toggleFriend(f.id, checked)}
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      {f.displayName} (@{f.username})
                    </Checkbox.Content>
                  </Checkbox>
                ))}
                {modalError && <p className="text-[12.5px] text-[var(--mp-danger-ink)]">{modalError}</p>}
              </Modal.Body>
              <Modal.Footer>
                <Button variant="ghost" onPress={() => setAddMembersOpen(false)}>
                  Annuler
                </Button>
                <Button
                  isDisabled={!active || selectedFriends.length === 0}
                  onPress={async () => {
                    if (!active) return;
                    try {
                      await onAddMembers(active.id, selectedFriends);
                      setAddMembersOpen(false);
                    } catch (e) {
                      setModalError(e instanceof Error ? e.message : "Ajout impossible");
                    }
                  }}
                >
                  Ajouter
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Modale : Renommer */}
      <Modal isOpen={renameOpen} onOpenChange={setRenameOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="sm:max-w-[380px]">
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>Renommer le groupe</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                <TextField value={groupName} onChange={setGroupName} name="rename-group">
                  <Label>Nouveau nom</Label>
                  <Input />
                </TextField>
              </Modal.Body>
              <Modal.Footer>
                <Button variant="ghost" onPress={() => setRenameOpen(false)}>
                  Annuler
                </Button>
                <Button
                  isDisabled={!active || !groupName.trim()}
                  onPress={async () => {
                    if (!active) return;
                    await onRenameGroup(active.id, groupName.trim());
                    setRenameOpen(false);
                  }}
                >
                  Enregistrer
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <Modal isOpen={Boolean(profileView)} onOpenChange={(open) => !open && setProfileView(null)}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="sm:max-w-[340px] p-0 overflow-hidden">
              <Modal.CloseTrigger />
              {profileView && (
                <ProfileCard
                  account={{
                    userId: profileView.userId,
                    discordId: profileView.discordId,
                    username: profileView.username,
                    displayName: profileView.displayName,
                    avatarUrl: profileView.avatarUrl,
                    isDiscord: true,
                    devices: [],
                  }}
                  profile={profileView}
                  initials={profileView.displayName.slice(0, 2).toUpperCase()}
                  presence="online"
                  showMeta
                />
              )}
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  );
}
