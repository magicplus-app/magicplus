import nacl from "tweetnacl";
import { BlobUploadError } from "./webRelay";
import { IndexedDbUploadQueue, type PendingUpload, type UploadQueue } from "./uploadQueue";
import type {
  AccountInfo,
  ChatMessage,
  ConversationMember,
  ConversationSummary,
  MessageReaction,
  PresenceKind,
} from "./types";
import type {
  RawFriendDevice,
  RawFriendUser,
  RawRelayMessage,
  WebRelayClient,
} from "./webRelay";

const CHAT_KEY_PREFIX = "mp-web-chat-v1:";
const PIN_NOTE = "📌";
const MAX_CHAT_TEXT = 20_000;
const MAX_GROUP_MEMBERS = 64;
const BATCH_EVENTS = 100;

export interface MemberInfo {
  id: string;
  name: string;
  platform: string;
  publicKey: string;
}

export interface GroupInfo {
  name: string;
  creator: string;
  members: MemberInfo[];
}

interface AttachmentInfo {
  id: string;
  fileName: string;
  size: number;
  kind: "image" | "gif" | "video" | "sticker" | "file";
}

type ChatKind =
  | {
      type: "post";
      id: string;
      text: string;
      replyTo?: string | null;
      attachments?: AttachmentInfo[];
      forwarded?: string;
    }
  | {
      type: "edit";
      target: string;
      text: string;
    }
  | {
      type: "delete";
      target: string;
    }
  | {
      type: "react";
      target: string;
      emoji: string;
      add: boolean;
    }
  | {
      type: "group-update";
      name: string;
      members: MemberInfo[];
    }
  | {
      type: "add-members";
      members: MemberInfo[];
    }
  | {
      type: "leave";
    }
  | {
      type: "pin";
      target: string;
      pinned: boolean;
    };

interface ChatEvent {
  seq: number;
  lamport: number;
  sentMs: number;
  kind: ChatKind;
}

type WireMessage =
  | {
      kind: "chat-events";
      conversation: string;
      events: ChatEvent[];
      group?: GroupInfo | null;
    }
  | {
      kind: "chat-ack";
      conversation: string;
      applied: number;
    }
  | {
      kind: "chat-read";
      conversation: string;
      lamport: number;
    }
  | {
      kind: "chat-typing";
      conversation: string;
    }
  | {
      kind: "chat-blob";
      conversation: string;
      attachment: string;
      fileName: string;
      blob: string;
      key: string;
      size: number;
      digest: string;
    };

interface StoredEvent {
  author: string;
  event: ChatEvent;
  note?: string;
}

interface ConversationMeta {
  id: string;
  kind: "direct" | "group";
  name: string;
  creator: string;
  members: MemberInfo[];
  closed: boolean;
  mySeq: number;
  lamport: number;
  applied: Record<string, number>;
  acked: Record<string, number>;
  myRead: number;
  readBy: Record<string, number>;
  readSent: Record<string, number>;
  createdMs: number;
  left: string[];
}

interface StoredConversation {
  meta: ConversationMeta;
  events: StoredEvent[];
  pending: StoredEvent[];
}

type BlobReference = Extract<WireMessage, { kind: "chat-blob" }>;
interface PendingEvents { seq: number; targets: MemberInfo[] }
interface PersistedChatState {
  lastHistoryId: number;
  conversations: Record<string, StoredConversation>;
  pendingEvents: Record<string, PendingEvents>;
  pendingPackets: { to: string; payload: string }[];
  blobs: Record<string, BlobReference>;
  blobHistoryCursor?: number;
  blobHistoryComplete?: boolean;
}

interface InternalMsg {
  id: string;
  author: string;
  seq: number;
  lamport: number;
  sentMs: number;
  text: string;
  replyTo?: string | null;
  attachments: AttachmentInfo[];
  edited: boolean;
  deleted: boolean;
  system: boolean;
  reactions: Record<string, string[]>;
  pinnedBy?: string | null;
}

interface KnownDevice {
  id: string;
  publicKey: string;
  name: string;
  platform: string;
  ownerId: string;
  ownerName: string;
  online: boolean;
  sameNetwork: boolean;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function validName(id: string): boolean {
  return /^[A-Za-z0-9-]{1,80}$/.test(id);
}

function computeInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .map((p) => p[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "0 o";
  if (size < 1024) return `${size} o`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} Ko`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} Mo`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} Go`;
}

function formatTimestamp(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
}

function excerptText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= 80) return flat;
  return `${flat.slice(0, 80)}…`;
}

async function directId(a: string, b: string): Promise<string> {
  const [first, second] = a <= b ? [a, b] : [b, a];
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", textEncoder.encode(`${first}|${second}`))
  );
  const hex = Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  );
  return `d-${hex}`;
}

async function userDirectId(a: string, b: string): Promise<string> {
  const [first, second] = a <= b ? [a, b] : [b, a];
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", textEncoder.encode(`user|${first}|${second}`))
  );
  const hex = Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  );
  return `u-${hex}`;
}

function frameMessage(message: WireMessage): Uint8Array {
  const header = textEncoder.encode(JSON.stringify(message));
  const out = new Uint8Array(4 + header.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, header.length, false);
  out.set(header, 4);
  return out;
}

function unframeMessage(plain: Uint8Array): WireMessage | null {
  if (plain.length < 4) return null;
  const len = new DataView(plain.buffer, plain.byteOffset, plain.byteLength).getUint32(0, false);
  if (4 + len > plain.length) return null;
  try {
    const json = textDecoder.decode(plain.subarray(4, 4 + len));
    const parsed = JSON.parse(json) as WireMessage;
    return parsed && typeof parsed === "object" && typeof parsed.kind === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function sealForPeer(secretKey: Uint8Array, peerPubB64: string, message: WireMessage): string {
  const peerPub = base64ToBytes(peerPubB64);
  if (peerPub.length !== 32) throw new Error("Clé publique du destinataire invalide.");
  const nonce = new Uint8Array(24);
  crypto.getRandomValues(nonce);
  const plain = frameMessage(message);
  const cipher = nacl.box(plain, nonce, peerPub, secretKey);
  const out = new Uint8Array(nonce.length + cipher.length);
  out.set(nonce, 0);
  out.set(cipher, nonce.length);
  return bytesToBase64(out);
}

function openFromPeer(
  secretKey: Uint8Array,
  peerPubB64: string,
  payloadB64: string
): WireMessage | null {
  try {
    const peerPub = base64ToBytes(peerPubB64);
    if (peerPub.length !== 32) return null;
    const sealed = base64ToBytes(payloadB64);
    if (sealed.length < 24 + 16) return null;
    const nonce = sealed.subarray(0, 24);
    const cipher = sealed.subarray(24);
    const plain = nacl.box.open(cipher, nonce, peerPub, secretKey);
    if (!plain) return null;
    return unframeMessage(plain);
  } catch {
    return null;
  }
}

function compareMsg(a: InternalMsg, b: InternalMsg): number {
  if (a.sentMs !== b.sentMs) return a.sentMs - b.sentMs;
  if (a.lamport !== b.lamport) return a.lamport - b.lamport;
  if (a.author !== b.author) return a.author < b.author ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function replayMessages(events: StoredEvent[]): InternalMsg[] {
  const sorted = [...events].sort((a, b) => {
    if (a.event.lamport !== b.event.lamport) return a.event.lamport - b.event.lamport;
    if (a.author !== b.author) return a.author < b.author ? -1 : 1;
    return a.event.seq - b.event.seq;
  });
  const list: InternalMsg[] = [];
  const byId = new Map<string, InternalMsg>();

  const insert = (msg: InternalMsg) => {
    if (byId.has(msg.id)) return;
    byId.set(msg.id, msg);
    list.push(msg);
  };

  for (const stored of sorted) {
    const ev = stored.event;
    const k = ev.kind;
    if (!k || typeof k !== "object") continue;
    if (k.type === "post") {
      insert({
        id: k.id,
        author: stored.author,
        seq: ev.seq,
        lamport: ev.lamport,
        sentMs: ev.sentMs,
        text: k.text ?? "",
        replyTo: k.replyTo ?? null,
        attachments: Array.isArray(k.attachments) ? k.attachments : [],
        edited: false,
        deleted: false,
        system: false,
        reactions: {},
        pinnedBy: null,
      });
    } else if (k.type === "edit") {
      const target = byId.get(k.target);
      if (target && target.author === stored.author && !target.deleted) {
        target.text = k.text ?? "";
        target.edited = true;
      }
    } else if (k.type === "delete") {
      const target = byId.get(k.target);
      if (target && target.author === stored.author) {
        target.deleted = true;
        target.text = "";
        target.attachments = [];
        target.reactions = {};
      }
    } else if (k.type === "react") {
      const target = byId.get(k.target);
      if (target) {
        const who = new Set(target.reactions[k.emoji] ?? []);
        if (k.add) {
          who.add(stored.author);
        } else {
          who.delete(stored.author);
        }
        if (who.size === 0) {
          delete target.reactions[k.emoji];
        } else {
          target.reactions[k.emoji] = Array.from(who);
        }
      }
    } else if (k.type === "pin") {
      const target = byId.get(k.target);
      if (target && !target.deleted) {
        target.pinnedBy = k.pinned ? stored.author : null;
        if (k.pinned) {
          insert({
            id: `epingle-${stored.author}-${ev.seq}`,
            author: stored.author,
            seq: ev.seq,
            lamport: ev.lamport,
            sentMs: ev.sentMs,
            text: PIN_NOTE,
            replyTo: k.target,
            attachments: [],
            edited: false,
            deleted: false,
            system: true,
            reactions: {},
          });
        }
      }
    } else if (
      (k.type === "group-update" || k.type === "add-members" || k.type === "leave") &&
      stored.note
    ) {
      insert({
        id: `systeme-${stored.author}-${ev.seq}`,
        author: stored.author,
        seq: ev.seq,
        lamport: ev.lamport,
        sentMs: ev.sentMs,
        text: stored.note,
        attachments: [],
        edited: false,
        deleted: false,
        system: true,
        reactions: {},
      });
    }
  }

  list.sort(compareMsg);
  return list;
}

export class WebChatStore {
  private readonly client: WebRelayClient;
  private scopeKey: string | null = null;
  private state: PersistedChatState = { lastHistoryId: 0, conversations: {}, pendingEvents: {}, pendingPackets: [], blobs: {} };
  private knownDevices = new Map<string, KnownDevice>();
  private friendsById = new Map<string, RawFriendUser>();
  private myAccount: AccountInfo | null = null;
  private myOtherDevices: RawFriendDevice[] = [];
  private historySynced = false;
  private redirects = new Map<string, string>();
  private typing = new Map<string, number>();
  private typingSent = new Map<string, number>();
  private blobUrls = new Map<string, string>();
  private pendingUploads = new Map<string, PendingUpload>();
  private readonly uploadQueue: UploadQueue;

  constructor(client: WebRelayClient, uploadQueue: UploadQueue = new IndexedDbUploadQueue()) {
    this.client = client;
    this.uploadQueue = uploadQueue;
  }

  private get meId(): string {
    return this.client.device.deviceId;
  }

  private meAsMember(): MemberInfo {
    const label =
      this.myAccount?.displayName?.trim() || this.myAccount?.username?.trim() || "Navigateur Web";
    return {
      id: this.meId,
      name: label.slice(0, 80),
      platform: "Web",
      publicKey: this.client.device.publicKeyB64,
    };
  }

  bindUser(userId: string | null) {
    const nextScope = userId ? `${CHAT_KEY_PREFIX}${this.meId}:${userId}` : null;
    if (this.scopeKey === nextScope) return;
    this.scopeKey = nextScope;
    for (const url of this.blobUrls.values()) URL.revokeObjectURL(url);
    this.blobUrls.clear();
    this.pendingUploads.clear();
    this.redirects.clear();
    this.typing.clear();
    this.typingSent.clear();
    this.knownDevices.clear();
    this.friendsById.clear();
    this.myOtherDevices = [];
    this.myAccount = null;
    this.historySynced = false;
    this.state = { lastHistoryId: 0, conversations: {}, pendingEvents: {}, pendingPackets: [], blobs: {} };
    if (!nextScope) return;
    try {
      const raw = localStorage.getItem(nextScope);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedChatState>;
        if (parsed && typeof parsed === "object" && parsed.conversations) {
          this.state = {
            lastHistoryId: typeof parsed.lastHistoryId === "number" ? parsed.lastHistoryId : 0,
            conversations: parsed.conversations,
            pendingEvents: parsed.pendingEvents ?? {},
            pendingPackets: parsed.pendingPackets ?? [],
            blobs: parsed.blobs ?? {},
            blobHistoryCursor: parsed.blobHistoryCursor ?? 0,
            blobHistoryComplete: parsed.blobHistoryComplete ?? false,
          };
        }
      }
    } catch {
      // Stockage local corrompu : sera reconstruit depuis l'historique relais
    }
  }

  private save(required = false) {
    if (!this.scopeKey) {
      if (required) throw new Error("Stockage du chat indisponible.");
      return;
    }
    try { localStorage.setItem(this.scopeKey, JSON.stringify(this.state)); }
    catch { if (required) throw new Error("Impossible d'enregistrer le message sur cet appareil."); }
  }

  syncDirectory(
    friends: RawFriendUser[],
    myDevices: RawFriendDevice[],
    account: AccountInfo | null
  ) {
    this.myAccount = account;
    this.myOtherDevices = myDevices.filter((d) => d.id && d.id !== this.meId && d.publicKey);
    this.friendsById.clear();
    for (const f of friends) {
      this.friendsById.set(f.id, f);
      if (f.userId) this.friendsById.set(f.userId, f);
      if (f.username) this.friendsById.set(f.username.toLowerCase(), f);
      const ownerName = f.displayName?.trim() || f.username;
      for (const d of f.devices ?? []) {
        if (!d.id || !d.publicKey) continue;
        this.knownDevices.set(d.id, {
          id: d.id,
          publicKey: d.publicKey,
          name: d.name?.trim() || ownerName,
          platform: d.platform?.trim() || "Internet",
          ownerId: f.id,
          ownerName,
          online: Boolean(d.online),
          sameNetwork: Boolean(d.sameNetwork),
        });
      }
    }
    const myLabel = account?.displayName?.trim() || account?.username?.trim() || "Moi";
    for (const d of this.myOtherDevices) {
      this.knownDevices.set(d.id, {
        id: d.id,
        publicKey: d.publicKey ?? "",
        name: d.name?.trim() || "Mon appareil",
        platform: d.platform?.trim() || "Desktop",
        ownerId: account?.discordId || account?.userId || "me",
        ownerName: myLabel,
        online: Boolean(d.online),
        sameNetwork: Boolean(d.sameNetwork),
      });
    }
    void this.collapseFriendChats();
  }

  private friendOfDevice(deviceId: string): RawFriendUser | null {
    for (const friend of this.friendsById.values()) {
      if ((friend.devices ?? []).some((d) => d.id === deviceId)) return friend;
    }
    return null;
  }

  private conversationFriend(conv: StoredConversation): RawFriendUser | null {
    let friend: RawFriendUser | null = null;
    for (const member of conv.meta.members) {
      if (this.isOwnDevice(member.id)) continue;
      const owner = this.friendOfDevice(member.id);
      if (!owner) return null;
      if (friend && friend.id !== owner.id) return null;
      friend = owner;
    }
    return friend;
  }

  private async collapseFriendChats() {
    const myDiscord = this.myAccount?.discordId || this.myAccount?.userId;
    if (!myDiscord) return;
    const seen = new Set<string>();
    for (const friend of this.friendsById.values()) {
      if (seen.has(friend.id)) continue;
      seen.add(friend.id);
      const target = await userDirectId(myDiscord, friend.id);
      const legacy = Object.values(this.state.conversations).filter(
        (conv) => conv.meta.kind === "direct" && conv.meta.id !== target && !conv.meta.closed && this.conversationFriend(conv)?.id === friend.id
      );
      if (legacy.length === 0) continue;
      if (!this.state.conversations[target]) {
        this.ensureConversation({
          id: target,
          kind: "direct",
          name: "",
          creator: this.meId,
          members: [],
          closed: false,
          mySeq: 0,
          lamport: 0,
          applied: {},
          acked: {},
          myRead: 0,
          readBy: {},
          readSent: {},
          createdMs: Date.now(),
          left: [],
        });
      }
      const dest = this.state.conversations[target];
      for (const old of legacy) {
        for (const member of old.meta.members) {
          if (!dest.meta.members.some((m) => m.id === member.id)) dest.meta.members.push(member);
        }
        for (const stored of old.events) {
          if (
            stored.event.kind.type === "group-update" ||
            stored.event.kind.type === "add-members" ||
            stored.event.kind.type === "leave"
          ) {
            continue;
          }
          const exists = dest.events.some(
            (e) =>
              (e.author === stored.author && e.event.seq === stored.event.seq) ||
              (stored.event.kind.type === "post" &&
                e.event.kind.type === "post" &&
                e.event.kind.id === stored.event.kind.id)
          );
          if (exists) continue;
          dest.events.push(stored);
          if (stored.author === this.meId) {
            dest.meta.mySeq = Math.max(dest.meta.mySeq, stored.event.seq);
          } else {
            dest.meta.applied[stored.author] = Math.max(dest.meta.applied[stored.author] ?? 0, stored.event.seq);
          }
          dest.meta.lamport = Math.max(dest.meta.lamport, stored.event.lamport);
        }
        dest.meta.kind = "direct";
        dest.meta.name = "";
        const pending = this.state.pendingEvents[old.meta.id];
        if (pending) {
          const current = this.state.pendingEvents[target];
          this.state.pendingEvents[target] = { seq: Math.max(current?.seq ?? 0, pending.seq), targets: [...dest.meta.members] };
          delete this.state.pendingEvents[old.meta.id];
        }
        this.redirects.set(old.meta.id, target);
        delete this.state.conversations[old.meta.id];
      }
    }
    this.save();
  }

  private async canonicalConversationId(
    conversationId: string,
    senderId: string,
    members?: MemberInfo[]
  ): Promise<string> {
    if (conversationId.startsWith("u-") || conversationId.startsWith("g-")) return conversationId;
    const myDiscord = this.myAccount?.discordId || this.myAccount?.userId;
    if (!myDiscord) return conversationId;
    const existing = this.state.conversations[conversationId];
    if (existing?.meta.kind === "group") return conversationId;
    const friend =
      (existing ? this.conversationFriend(existing) : null) ??
      this.friendOfDevice(senderId) ??
      (members
        ? (() => {
            let found: RawFriendUser | null = null;
            for (const m of members) {
              if (this.isOwnDevice(m.id)) continue;
              const owner = this.friendOfDevice(m.id);
              if (!owner) return null;
              if (found && found.id !== owner.id) return null;
              found = owner;
            }
            return found;
          })()
        : null);
    if (!friend) return conversationId;
    if (conversationId.startsWith("d-") || conversationId.startsWith("g-") || existing) {
      return userDirectId(myDiscord, friend.id);
    }
    return conversationId;
  }

  private displayNameFor(deviceId: string, fallback = "Appareil"): string {
    if (deviceId === this.meId) {
      return this.myAccount?.displayName?.trim() || this.myAccount?.username?.trim() || "Moi";
    }
    const known = this.knownDevices.get(deviceId);
    if (known?.ownerName) return known.ownerName;
    if (known?.name) return known.name;
    for (const conv of Object.values(this.state.conversations)) {
      const m = conv.meta.members.find((item) => item.id === deviceId);
      if (m?.name) return m.name;
    }
    return fallback;
  }

  private memberFromDevice(deviceId: string): MemberInfo | null {
    if (deviceId === this.meId) return this.meAsMember();
    const known = this.knownDevices.get(deviceId);
    if (!known?.publicKey) return null;
    return {
      id: known.id,
      name: (known.ownerName || known.name || deviceId).slice(0, 80),
      platform: (known.platform || "Internet").slice(0, 32),
      publicKey: known.publicKey,
    };
  }

  private resolveTargetDeviceIds(selectedIds: string[]): string[] {
    const out = new Set<string>();
    for (const rawId of selectedIds) {
      const friend =
        this.friendsById.get(rawId) ?? this.friendsById.get(rawId.toLowerCase()) ?? null;
      if (friend) {
        for (const d of friend.devices ?? []) {
          if (d.id && d.id !== this.meId && d.publicKey) {
            out.add(d.id);
          }
        }
      } else if (rawId !== this.meId && this.knownDevices.get(rawId)?.publicKey) {
        out.add(rawId);
      }
    }
    return Array.from(out);
  }

  private ensureConversation(meta: ConversationMeta): StoredConversation {
    let conv = this.state.conversations[meta.id];
    if (!conv) {
      conv = { meta, events: [], pending: [] };
      this.state.conversations[meta.id] = conv;
    }
    return conv;
  }

  private appendEvent(conv: StoredConversation, author: string, ev: ChatEvent): boolean {
    if (
      conv.events.some((s) => s.author === author && s.event.seq === ev.seq)
    ) {
      return false;
    }
    const meta = conv.meta;
    const prevApplied = meta.applied[author] ?? 0;
    if (ev.seq <= prevApplied) {
      return false;
    }
    let note: string | undefined;
    const k = ev.kind;
    if (k.type === "group-update") {
      if (meta.id.startsWith("u-")) {
        // MP canonique : on garde les membres, sans transformer le fil en groupe.
      } else if (author === meta.creator) {
        const hadName = meta.name.length > 0;
        const nextName = (k.name ?? "").trim().slice(0, 80);
        if (nextName && nextName !== meta.name) {
          note = hadName ? `Groupe renommé en « ${nextName} ».` : `Groupe « ${nextName} » créé.`;
          meta.name = nextName;
        }
        if (Array.isArray(k.members)) {
          const valid = k.members.filter((m) => m && validName(m.id) && m.publicKey);
          for (const m of valid) {
            if (m.id !== this.meId && !this.knownDevices.has(m.id)) {
              this.knownDevices.set(m.id, {
                id: m.id,
                publicKey: m.publicKey,
                name: m.name || m.id,
                platform: m.platform || "Internet",
                ownerId: "",
                ownerName: m.name || m.id,
                online: false,
                sameNetwork: false,
              });
            }
          }
          meta.members = valid.filter((m) => !meta.left.includes(m.id));
        }
      }
    } else if (k.type === "add-members" && Array.isArray(k.members)) {
      const added: string[] = [];
      for (const m of k.members) {
        if (!m || !validName(m.id) || !m.publicKey) continue;
        if (!this.knownDevices.has(m.id) && m.id !== this.meId) {
          this.knownDevices.set(m.id, {
            id: m.id,
            publicKey: m.publicKey,
            name: m.name || m.id,
            platform: m.platform || "Internet",
            ownerId: "",
            ownerName: m.name || m.id,
            online: false,
            sameNetwork: false,
          });
        }
        meta.left = meta.left.filter((id) => id !== m.id);
        if (!meta.members.some((existing) => existing.id === m.id)) {
          meta.members.push(m);
          added.push(this.displayNameFor(m.id, m.name));
        }
      }
      if (added.length > 0) {
        note = `${added.join(", ")} ${added.length > 1 ? "ont rejoint" : "a rejoint"} le groupe.`;
      }
    } else if (k.type === "leave") {
      if (author === this.meId) {
        meta.closed = true;
      }
      meta.members = meta.members.filter((m) => m.id !== author);
      if (!meta.left.includes(author)) meta.left.push(author);
      note = `${this.displayNameFor(author)} a quitté le groupe.`;
    }
    if (ev.lamport > meta.lamport) {
      meta.lamport = ev.lamport;
    }
    if (author === this.meId && ev.lamport > meta.myRead) {
      meta.myRead = ev.lamport;
    }
    if (author !== this.meId && ev.seq === prevApplied + 1) {
      meta.applied[author] = ev.seq;
    } else if (author === this.meId && ev.seq > meta.mySeq) {
      meta.mySeq = ev.seq;
    }
    conv.events.push({ author, event: ev, note });
    return true;
  }

  private ingestAuthorEvents(
    conv: StoredConversation,
    author: string,
    incoming: ChatEvent[]
  ): { changed: boolean; applied: number } {
    if (author === this.meId) {
      let changed = false;
      const sorted = [...incoming].sort((a, b) => a.seq - b.seq);
      for (const ev of sorted) {
        if (!conv.events.some((s) => s.author === author && s.event.seq === ev.seq)) {
          const fakePrev = conv.meta.applied[author] ?? 0;
          if (ev.seq > conv.meta.mySeq) conv.meta.mySeq = ev.seq;
          conv.meta.applied[author] = Math.max(fakePrev, ev.seq);
          if (ev.lamport > conv.meta.lamport) conv.meta.lamport = ev.lamport;
          if (ev.lamport > conv.meta.myRead) conv.meta.myRead = ev.lamport;
          conv.events.push({ author, event: ev });
          changed = true;
        }
      }
      return { changed, applied: conv.meta.applied[author] ?? 0 };
    }

    let changed = false;
    for (const ev of incoming) {
      const applied = conv.meta.applied[author] ?? 0;
      if (ev.seq <= applied) continue;
      if (!conv.pending.some((p) => p.author === author && p.event.seq === ev.seq)) {
        conv.pending.push({ author, event: ev });
      }
    }

    let progressed = true;
    while (progressed) {
      progressed = false;
      const needed = (conv.meta.applied[author] ?? 0) + 1;
      const idx = conv.pending.findIndex((p) => p.author === author && p.event.seq === needed);
      if (idx !== -1) {
        const [item] = conv.pending.splice(idx, 1);
        if (this.appendEvent(conv, author, item.event)) {
          changed = true;
        }
        progressed = true;
      }
    }
    return { changed, applied: conv.meta.applied[author] ?? 0 };
  }

  private emitLocalEvent(conversationId: string, kind: ChatKind): ChatEvent {
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Conversation introuvable.");
    const previous = structuredClone(conv);
    const previousPending = this.state.pendingEvents[conversationId];
    const meta = conv.meta;
    meta.mySeq += 1;
    meta.lamport += 1;
    const ev: ChatEvent = {
      seq: meta.mySeq,
      lamport: meta.lamport,
      sentMs: Date.now(),
      kind,
    };
    this.appendEvent(conv, this.meId, ev);
    meta.applied[this.meId] = Math.max(meta.applied[this.meId] ?? 0, ev.seq);
    this.state.pendingEvents[conversationId] = { seq: ev.seq, targets: [...meta.members] };
    try { this.save(true); } catch (error) {
      this.state.conversations[conversationId] = previous;
      if (previousPending) this.state.pendingEvents[conversationId] = previousPending;
      else delete this.state.pendingEvents[conversationId];
      throw error;
    }
    return ev;
  }

  private groupInfoFor(meta: ConversationMeta): GroupInfo | null {
    if (meta.kind !== "group" && !meta.id.startsWith("u-")) return null;
    return {
      name: meta.name,
      creator: meta.creator,
      members: meta.members,
    };
  }

  private async pushEventsToMembers(
    conversationId: string,
    targets?: MemberInfo[],
    extraEvents?: ChatEvent[]
  ): Promise<void> {
    const conv = this.state.conversations[conversationId];
    if (!conv) return;
    const meta = conv.meta;
    for (const member of meta.members) {
      const known = this.knownDevices.get(member.id);
      if (known?.publicKey) member.publicKey = known.publicKey;
    }
    const members = (targets ?? meta.members).filter(
      (m) => m.id !== this.meId && m.publicKey
    );
    if (members.length === 0) {
      throw new Error("Aucun appareil joignable pour envoyer ce message.");
    }

    const outgoing: { to: string; payload: string }[] = [];
    const group = this.groupInfoFor(meta);

    for (const member of members) {
      const events =
        extraEvents ??
        conv.events
          .filter(
            (s) =>
              s.author === this.meId && s.event.seq > (meta.acked[member.id] ?? 0)
          )
          .map((s) => s.event);
      if (events.length === 0) continue;

      for (let i = 0; i < events.length; i += BATCH_EVENTS) {
        const chunk = events.slice(i, i + BATCH_EVENTS);
        const wire: WireMessage = {
          kind: "chat-events",
          conversation: conversationId,
          events: chunk,
          ...(group ? { group } : {}),
        };
        outgoing.push({
          to: member.id,
          payload: sealForPeer(this.client.device.secretKey, member.publicKey, wire),
        });
      }
    }

    const scope = this.scopeKey;
    const pending = this.state.pendingEvents[conversationId];
    const sentSeq = pending?.seq ?? 0;
    if (pending && targets) { pending.targets = targets; this.save(); }
    try {
      if (outgoing.length > 0) await this.client.sendMessages(outgoing);
      if (scope === this.scopeKey && this.state.pendingEvents[conversationId]?.seq === sentSeq) {
        delete this.state.pendingEvents[conversationId];
        this.save();
      }
    } catch {
      // L'?v?nement reste enregistr? et sera renvoy? apr?s reconnexion.
    }
  }

  private retrying = false;
  async retryPending(): Promise<boolean> {
    if (this.retrying || !this.scopeKey) return false;
    const scope = this.scopeKey;
    if (typeof navigator !== "undefined" && navigator.locks) {
      return navigator.locks.request(`magicplus-uploads:${scope}`, { ifAvailable: true }, async lock =>
        lock && this.scopeKey === scope ? this.retryPendingLocked() : false
      );
    }
    return this.retryPendingLocked();
  }

  private async retryPendingLocked(): Promise<boolean> {
    if (this.retrying || !this.scopeKey) return false;
    this.retrying = true;
    const scope = this.scopeKey;
    let changed = false;
    try {
      let uploads: PendingUpload[] = [];
      const existingUploads = [...this.pendingUploads.keys()];
      let queueLoaded = false;
      try { uploads = await this.uploadQueue.list(scope); queueLoaded = true; }
      catch { /* Continue retrying text messages if file storage is unavailable. */ }
      if (scope !== this.scopeKey) return false;
      if (queueLoaded) {
        const ids = new Set(uploads.map(upload => upload.id));
        for (const id of existingUploads) {
          if (!ids.has(id)) { this.pendingUploads.delete(id); changed = true; }
        }
      }
      for (const upload of uploads) this.pendingUploads.set(upload.id, upload);
      if (uploads.length) changed = true;
      for (const upload of uploads) {
        if (scope !== this.scopeKey) return changed;
        try { await this.resumeUpload(upload); }
        catch { /* The checkpoint remains in IndexedDB for the next retry. */ }
      }
      const packets = this.state.pendingPackets.slice();
      if (packets.length) {
        try {
          await this.client.sendMessages(packets);
          if (scope !== this.scopeKey) return false;
          this.state.pendingPackets.splice(0, packets.length);
          this.save();
          changed = true;
        } catch { return changed; }
      }
      for (const [id, pending] of Object.entries(this.state.pendingEvents)) {
        if (scope !== this.scopeKey) return changed;
        try {
          await this.pushEventsToMembers(id, pending.targets);
          if (!this.state.pendingEvents[id]) changed = true;
        } catch { /* Annuaire ou relais temporairement indisponible. */ }
      }
      if (!this.state.blobHistoryComplete) {
        try {
          const rows = await this.client.fetchHistory(this.state.blobHistoryCursor ?? 0, 500);
          if (scope !== this.scopeKey) return changed;
          for (const row of rows) {
            const mine = row.from === this.meId;
            const peerKey = mine && row.to ? this.knownDevices.get(row.to)?.publicKey : row.fromKey;
            if (peerKey) {
              const decoded = openFromPeer(this.client.device.secretKey, peerKey, row.payload);
              if (decoded?.kind === "chat-blob") this.state.blobs[decoded.attachment] = decoded;
            }
            this.state.blobHistoryCursor = Math.max(this.state.blobHistoryCursor ?? 0, row.id);
          }
          if (rows.length < 500) this.state.blobHistoryComplete = true;
          this.save();
        } catch { /* History will be retried later. */ }
      }
      for (const blob of Object.values(this.state.blobs)) {
        if (scope !== this.scopeKey) return changed;
        if (!this.blobUrls.has(blob.attachment)) {
          await this.receiveBlob(blob, false);
          if (this.blobUrls.has(blob.attachment)) changed = true;
        }
      }
      return changed;
    } finally { this.retrying = false; }
  }

  private async sendAck(toId: string, toPubKey: string, conversation: string, applied: number) {
    if (!toPubKey || applied <= 0) return;
    try {
      await this.client.sendMessages([
        {
          to: toId,
          payload: sealForPeer(this.client.device.secretKey, toPubKey, {
            kind: "chat-ack",
            conversation,
            applied,
          }),
        },
      ]);
    } catch {
      // L'accusé sera renvoyé lors du prochain paquet
    }
  }

  async ingestRelayMessage(
    msg: RawRelayMessage,
    sendAcks: boolean
  ): Promise<boolean> {
    const isMine = msg.from === this.meId;
    const peerId = isMine ? msg.to : msg.from;
    if (!peerId) return false;
    const peerPub = isMine ? this.knownDevices.get(peerId)?.publicKey : msg.fromKey;
    if (!peerPub) return false;

    // Apprendre la clé si l'appareil appartient déjà à notre annuaire
    if (!isMine && !this.knownDevices.has(msg.from)) {
      this.knownDevices.set(msg.from, {
        id: msg.from,
        publicKey: msg.fromKey,
        name: msg.from,
        platform: "Internet",
        ownerId: "",
        ownerName: msg.from,
        online: false,
        sameNetwork: false,
      });
    }

    const decoded = openFromPeer(this.client.device.secretKey, peerPub, msg.payload);
    if (!decoded) return false;

    if (decoded.kind === "chat-events") {
      if (!validName(decoded.conversation) || !Array.isArray(decoded.events)) return false;
      decoded.conversation = await this.canonicalConversationId(
        decoded.conversation,
        isMine ? peerId : msg.from,
        decoded.group?.members
      );
      await this.collapseFriendChats();
      const author = isMine ? this.meId : msg.from;
      let conv = this.state.conversations[decoded.conversation];
      if (!conv) {
        if (decoded.group && Array.isArray(decoded.group.members)) {
          for (const m of decoded.group.members) {
            if (m && validName(m.id) && m.publicKey && m.id !== this.meId && !this.knownDevices.has(m.id)) {
              this.knownDevices.set(m.id, {
                id: m.id,
                publicKey: m.publicKey,
                name: m.name || m.id,
                platform: m.platform || "Internet",
                ownerId: "",
                ownerName: m.name || m.id,
                online: false,
                sameNetwork: false,
              });
            }
          }
          const isUserDm = decoded.conversation.startsWith("u-");
          conv = this.ensureConversation({
            id: decoded.conversation,
            kind: isUserDm ? "direct" : "group",
            name: isUserDm ? "" : (decoded.group.name ?? "").slice(0, 80),
            creator: decoded.group.creator || author,
            members: decoded.group.members.filter((m) => m && validName(m.id) && m.publicKey),
            closed: false,
            mySeq: 0,
            lamport: 0,
            applied: {},
            acked: {},
            myRead: 0,
            readBy: {},
            readSent: {},
            createdMs: msg.sentMs || Date.now(),
            left: [],
          });
        } else {
          const otherMember = this.memberFromDevice(peerId);
          if (!otherMember) return false;
          conv = this.ensureConversation({
            id: decoded.conversation,
            kind: "direct",
            name: "",
            creator: peerId,
            members: [this.meAsMember(), otherMember],
            closed: false,
            mySeq: 0,
            lamport: 0,
            applied: {},
            acked: {},
            myRead: 0,
            readBy: {},
            readSent: {},
            createdMs: msg.sentMs || Date.now(),
            left: [],
          });
        }
      }
      const { applied } = this.ingestAuthorEvents(conv, author, decoded.events);
      if (sendAcks && !isMine && applied > 0) {
        void this.sendAck(msg.from, peerPub, decoded.conversation, applied);
      }
      return true;
    }

    if (decoded.kind === "chat-ack" && !isMine) {
      const conv = this.state.conversations[decoded.conversation];
      if (!conv) return true;
      const prev = conv.meta.acked[msg.from] ?? 0;
      if (typeof decoded.applied === "number" && decoded.applied > prev) {
        conv.meta.acked[msg.from] = decoded.applied;
      }
      return true;
    }

    if (decoded.kind === "chat-read" && !isMine) {
      const conv = this.state.conversations[decoded.conversation];
      if (!conv) return true;
      const prev = conv.meta.readBy[msg.from] ?? 0;
      if (typeof decoded.lamport === "number" && decoded.lamport > prev) {
        conv.meta.readBy[msg.from] = decoded.lamport;
      }
      return true;
    }

    if (decoded.kind === "chat-typing" && !isMine) {
      if (!validName(decoded.conversation)) return false;
      const cid = await this.canonicalConversationId(decoded.conversation, msg.from);
      this.typing.set(`${cid}|${msg.from}`, Date.now());
      return true;
    }

    if (decoded.kind === "chat-blob" && !isMine) {
      await this.receiveBlob(decoded);
      return true;
    }

    // Paquet compris mais sans effet visible (ex. accusé déjà connu) : on peut l'acquitter.
    return decoded.kind.startsWith("chat-");
  }

  async syncHistory(): Promise<boolean> {
    if (!this.scopeKey) return false;
    let changed = false;
    let cursor = this.state.lastHistoryId;
    // Paginer jusqu'à épuisement de l'historique stocké sur le relais
    for (let page = 0; page < 20; page++) {
      const rows = await this.client.fetchHistory(cursor, 500);
      if (rows.length === 0) break;
      for (const row of rows) {
        if (await this.ingestRelayMessage(row, false)) {
          changed = true;
        }
        if (row.id > cursor) {
          cursor = row.id;
        }
      }
      if (rows.length < 500) break;
    }
    if (cursor !== this.state.lastHistoryId || changed || !this.historySynced) {
      this.state.lastHistoryId = cursor;
      this.historySynced = true;
      this.save();
    }
    return changed;
  }

  async processIncomingBatch(rows: RawRelayMessage[]): Promise<boolean> {
    if (rows.length === 0) return false;
    let changed = false;
    let ackUpTo = 0;
    for (const row of rows) {
      const handled = await this.ingestRelayMessage(row, true);
      if (!handled) {
        break;
      }
      changed = true;
      if (row.id > ackUpTo) ackUpTo = row.id;
    }
    if (ackUpTo > this.state.lastHistoryId) {
      this.state.lastHistoryId = ackUpTo;
    }
    if (changed) {
      this.save();
    }
    if (ackUpTo > 0) {
      try {
        await this.client.ackMessages(ackUpTo);
      } catch {
        // Sera re-acquitté au prochain relevé
      }
    }
    return changed;
  }

  async openFriendChat(userId: string): Promise<string> {
    await this.collapseFriendChats();
    const friend =
      this.friendsById.get(userId) ?? this.friendsById.get(userId.toLowerCase()) ?? null;
    if (!friend) {
      throw new Error("Cet utilisateur n'est pas encore dans vos amis.");
    }
    const friendDevices = (friend.devices ?? []).filter(
      (d) => d.id && d.id !== this.meId && d.publicKey
    );
    if (friendDevices.length === 0) {
      const label = friend.displayName?.trim() || friend.username;
      throw new Error(`${label} n'a pas encore d'appareil connecté à MagicPlus.`);
    }
    const myDiscord = this.myAccount?.discordId || this.myAccount?.userId;
    if (!myDiscord) {
      throw new Error("Compte Discord introuvable.");
    }
    const id = await userDirectId(myDiscord, friend.id);
    const members: MemberInfo[] = [this.meAsMember()];
    for (const d of friendDevices) {
      const m = this.memberFromDevice(d.id);
      if (m) members.push(m);
    }
    for (const d of this.myOtherDevices) {
      const m = this.memberFromDevice(d.id);
      if (m) members.push(m);
    }
    if (!this.state.conversations[id]) {
      const wanted = new Set(members.map((m) => m.id));
      const legacy = Object.values(this.state.conversations).find((conv) => {
        if (conv.meta.closed || conv.meta.kind !== "direct") return false;
        const others = conv.meta.members.filter((m) => m.id !== this.meId).map((m) => m.id);
        return others.length > 0 && others.every((mid) => wanted.has(mid));
      });
      if (legacy) {
        const oldId = legacy.meta.id;
        legacy.meta.id = id;
        legacy.meta.kind = "direct";
        delete this.state.conversations[oldId];
        this.state.conversations[id] = legacy;
      }
    }
    const existing = this.state.conversations[id];
    if (existing) {
      for (const m of members) {
        if (!existing.meta.members.some((item) => item.id === m.id)) {
          existing.meta.members.push(m);
        }
      }
      this.save();
      return id;
    }
    this.ensureConversation({
      id,
      kind: "direct",
      name: "",
      creator: this.meId,
      members,
      closed: false,
      mySeq: 0,
      lamport: 0,
      applied: {},
      acked: {},
      myRead: 0,
      readBy: {},
      readSent: {},
      createdMs: Date.now(),
      left: [],
    });
    this.save();
    return id;
  }

  async openDirectPeer(peerId: string): Promise<string> {
    const member = this.memberFromDevice(peerId);
    if (!member) {
      throw new Error("Clé publique de l'appareil introuvable.");
    }
    const id = await directId(this.meId, peerId);
    if (!this.state.conversations[id]) {
      this.ensureConversation({
        id,
        kind: "direct",
        name: "",
        creator: this.meId,
        members: [this.meAsMember(), member],
        closed: false,
        mySeq: 0,
        lamport: 0,
        applied: {},
        acked: {},
        myRead: 0,
        readBy: {},
        readSent: {},
        createdMs: Date.now(),
        left: [],
      });
      this.save();
    }
    return id;
  }

  private async createGroupFromDeviceIds(name: string, deviceIds: string[]): Promise<string> {
    const cleanName = name.trim().slice(0, 80);
    if (!cleanName) throw new Error("Donnez un nom au groupe.");
    const members: MemberInfo[] = [this.meAsMember()];
    for (const id of deviceIds) {
      if (id === this.meId || members.some((m) => m.id === id)) continue;
      const m = this.memberFromDevice(id);
      if (m) members.push(m);
    }
    if (members.length < 2) {
      throw new Error("Choisissez au moins un ami avec un appareil connecté.");
    }
    const id = `g-${crypto.randomUUID()}`;
    this.ensureConversation({
      id,
      kind: "group",
      name: "",
      creator: this.meId,
      members: [],
      closed: false,
      mySeq: 0,
      lamport: 0,
      applied: {},
      acked: {},
      myRead: 0,
      readBy: {},
      readSent: {},
      createdMs: Date.now(),
      left: [],
    });
    this.emitLocalEvent(id, { type: "group-update", name: cleanName, members });
    await this.pushEventsToMembers(id, members);
    return id;
  }

  async createGroup(name: string, selectedIds: string[]): Promise<string> {
    const deviceIds = Array.from(
      new Set([
        ...this.resolveTargetDeviceIds(selectedIds),
        ...this.myOtherDevices.map((d) => d.id),
      ])
    );
    return this.createGroupFromDeviceIds(name, deviceIds);
  }

  async addMembers(conversationId: string, selectedIds: string[]): Promise<void> {
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Groupe introuvable.");
    if (conv.meta.kind !== "group") throw new Error("On n'ajoute des membres qu'à un groupe.");
    if (conv.meta.closed) throw new Error("Vous avez quitté ce groupe.");
    const deviceIds = this.resolveTargetDeviceIds(selectedIds);
    const added = deviceIds
      .filter((id) => !conv.meta.members.some((m) => m.id === id))
      .map((id) => this.memberFromDevice(id))
      .filter((m): m is MemberInfo => Boolean(m));
    if (added.length === 0) throw new Error("Ces appareils sont déjà dans le groupe.");
    if (conv.meta.members.length + added.length > MAX_GROUP_MEMBERS) {
      throw new Error(`Un groupe compte au plus ${MAX_GROUP_MEMBERS} membres.`);
    }
    const isCreator = conv.meta.creator === this.meId;
    const noneReturning = added.every((m) => !conv.meta.left.includes(m.id));
    if (isCreator && noneReturning) {
      const members = [...conv.meta.members, ...added];
      this.emitLocalEvent(conversationId, {
        type: "group-update",
        name: conv.meta.name,
        members,
      });
    } else {
      this.emitLocalEvent(conversationId, { type: "add-members", members: added });
    }
    await this.pushEventsToMembers(conversationId);
  }

  async renameGroup(conversationId: string, name: string): Promise<void> {
    const clean = name.trim().slice(0, 80);
    if (!clean) throw new Error("Donnez un nom au groupe.");
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Groupe introuvable.");
    if (conv.meta.creator !== this.meId) {
      throw new Error("Seul le créateur du groupe peut le renommer.");
    }
    this.emitLocalEvent(conversationId, {
      type: "group-update",
      name: clean,
      members: conv.meta.members,
    });
    await this.pushEventsToMembers(conversationId);
  }

  async leaveGroup(conversationId: string): Promise<void> {
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Groupe introuvable.");
    if (conv.meta.kind !== "group") throw new Error("On ne peut quitter qu'un groupe.");
    const prevMembers = [...conv.meta.members];
    this.emitLocalEvent(conversationId, { type: "leave" });
    await this.pushEventsToMembers(conversationId, prevMembers);
  }

  async sendMessage(
    conversationId: string,
    text: string,
    replyTo?: string | null
  ): Promise<void> {
    const clean = text.trimEnd();
    if (!clean.trim()) throw new Error("Message vide.");
    if (clean.length > MAX_CHAT_TEXT) {
      throw new Error(`Le message dépasse ${MAX_CHAT_TEXT} caractères.`);
    }
    await this.collapseFriendChats();
    conversationId = this.redirects.get(conversationId) ?? conversationId;
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Conversation introuvable.");
    if (conv.meta.closed) throw new Error("Vous avez quitté ce groupe.");
    this.emitLocalEvent(conversationId, {
      type: "post",
      id: crypto.randomUUID(),
      text: clean,
      replyTo: replyTo || null,
      attachments: [],
    });
    await this.pushEventsToMembers(conversationId);
  }

  async editMessage(conversationId: string, messageId: string, text: string): Promise<void> {
    const clean = text.trimEnd();
    if (!clean.trim()) throw new Error("Message vide.");
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Conversation introuvable.");
    const msg = replayMessages(conv.events).find((m) => m.id === messageId);
    if (!msg || msg.author !== this.meId || msg.deleted || msg.system) {
      throw new Error("Vous ne pouvez modifier que vos propres messages.");
    }
    this.emitLocalEvent(conversationId, { type: "edit", target: messageId, text: clean });
    await this.pushEventsToMembers(conversationId);
  }

  async deleteMessage(conversationId: string, messageId: string): Promise<void> {
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Conversation introuvable.");
    const msg = replayMessages(conv.events).find((m) => m.id === messageId);
    if (!msg || msg.author !== this.meId || msg.system) {
      throw new Error("Vous ne pouvez supprimer que vos propres messages.");
    }
    this.emitLocalEvent(conversationId, { type: "delete", target: messageId });
    await this.pushEventsToMembers(conversationId);
  }

  async toggleReaction(conversationId: string, messageId: string, emoji: string): Promise<void> {
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Conversation introuvable.");
    const msg = replayMessages(conv.events).find((m) => m.id === messageId);
    if (!msg) throw new Error("Message introuvable.");
    const hasMine = (msg.reactions[emoji] ?? []).includes(this.meId);
    this.emitLocalEvent(conversationId, {
      type: "react",
      target: messageId,
      emoji,
      add: !hasMine,
    });
    await this.pushEventsToMembers(conversationId);
  }

  async pinMessage(conversationId: string, messageId: string, pin: boolean): Promise<void> {
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Conversation introuvable.");
    this.emitLocalEvent(conversationId, { type: "pin", target: messageId, pinned: pin });
    await this.pushEventsToMembers(conversationId);
  }

  async markRead(conversationId: string): Promise<boolean> {
    const conv = this.state.conversations[conversationId];
    if (!conv) return false;
    const meta = conv.meta;
    const changed = meta.lamport > meta.myRead;
    meta.myRead = Math.max(meta.myRead, meta.lamport);
    const outgoing: { to: string; payload: string }[] = [];
    const readThrough = meta.myRead;
    for (const member of meta.members) {
      if (member.id === this.meId || !member.publicKey) continue;
      if ((meta.readSent[member.id] ?? 0) >= readThrough) continue;
      outgoing.push({
        to: member.id,
        payload: sealForPeer(this.client.device.secretKey, member.publicKey, {
          kind: "chat-read",
          conversation: conversationId,
          lamport: readThrough,
        }),
      });
    }
    this.save();
    if (outgoing.length > 0) {
      try {
        await this.client.sendMessages(outgoing);
        for (const item of outgoing) meta.readSent[item.to] = Math.max(meta.readSent[item.to] ?? 0, readThrough);
        this.save();
      } catch {
        // Un prochain affichage pourra r?essayer l?accus?.
      }
    }
    return changed;
  }

  async prepareConversations(): Promise<void> {
    await this.collapseFriendChats();
  }

  getConversations(): ConversationSummary[] {
    const summaries: { sortMs: number; summary: ConversationSummary }[] = [];
    for (const conv of Object.values(this.state.conversations)) {
      const meta = conv.meta;
      const msgs = replayMessages(conv.events);
      const last = [...msgs].reverse().find((m) => !m.deleted);
      const others = meta.members.filter((m) => m.id !== this.meId && !this.isOwnDevice(m.id));
      let title = meta.name;
      if (!title) {
        if (meta.kind === "direct" && others.length > 0) {
          title = this.displayNameFor(others[0].id, others[0].name);
        } else {
          title = "Discussion";
        }
      }
      const members = this.uniquePeople(meta.members);
      const typing = this.typingNames(meta.id);
      const unread = msgs.filter(
        (m) => !m.system && !m.deleted && !this.isOwnDevice(m.author) && m.lamport > meta.myRead
      ).length;
      const lastMs = last?.sentMs ?? meta.createdMs;
      let preview = "";
      if (last) {
        if (last.system) {
          preview = last.text === PIN_NOTE ? "Message épinglé" : last.text;
        } else {
          preview = excerptText(last.text);
        }
      }
      const online = others.some((m) => Boolean(this.knownDevices.get(m.id)?.online));
      const directLan = others.some((m) => Boolean(this.knownDevices.get(m.id)?.sameNetwork));
      summaries.push({
        sortMs: lastMs,
        summary: {
          id: meta.id,
          kind: meta.kind,
          title,
          initials: computeInitials(title),
          avatarUrl: meta.kind === "direct" ? this.directAvatar(others, title) : undefined,
          preview,
          timestamp: formatTimestamp(lastMs),
          unread,
          online,
          directLan,
          closed: meta.closed,
          memberCount: members.length,
          members,
          typing,
        },
      });
    }
    summaries.sort((a, b) => b.sortMs - a.sortMs);
    return summaries.map((s) => s.summary);
  }

  getUnreadTotal(): number {
    let total = 0;
    for (const conv of Object.values(this.state.conversations)) {
      const msgs = replayMessages(conv.events);
      total += msgs.filter(
        (m) => !m.system && !m.deleted && !this.isOwnDevice(m.author) && m.lamport > conv.meta.myRead
      ).length;
    }
    return total;
  }

  getMessages(conversationId: string): ChatMessage[] {
    const conv = this.state.conversations[this.redirects.get(conversationId) ?? conversationId];
    if (!conv) return [];
    const meta = conv.meta;
    const raw = replayMessages(conv.events);
    const byId = new Map(raw.map((m) => [m.id, m]));
    const recipients = meta.members.filter((m) => m.id !== this.meId);

    const messages: ChatMessage[] = raw
      .filter((m) => !m.deleted)
      .map((m) => {
        const isMe = this.isOwnDevice(m.author);
        const authorName = isMe ? "Vous" : this.displayNameFor(m.author);
        const authorUserId = this.userIdFor(m.author);
        const authorAvatarUrl = this.avatarFor(m.author);
        const replySrc = m.replyTo ? byId.get(m.replyTo) : undefined;
        let status: ChatMessage["status"] = "sent";
        if (isMe && !m.system && this.state.pendingEvents[meta.id]?.seq >= m.seq) {
          status = "sending";
        } else if (isMe && !m.system) {
          if (recipients.length === 0) {
            status = "sent";
          } else if (recipients.every((r) => (meta.readBy[r.id] ?? 0) >= m.lamport)) {
            status = "read";
          } else if (recipients.every((r) => (meta.acked[r.id] ?? 0) >= m.seq)) {
            status = "delivered";
          } else {
            status = "sent";
          }
        }
        const reactions: MessageReaction[] = Object.entries(m.reactions).map(([emoji, who]) => ({
          emoji,
          count: who.length,
          mine: who.includes(this.meId),
        }));
        return {
          id: m.id,
          authorId: m.author,
          authorUserId,
          authorName,
          authorInitials: computeInitials(authorName),
          authorAvatarUrl,
          me: isMe,
          text: m.system && m.text === PIN_NOTE ? `${authorName} a épinglé un message.` : m.text,
          time: formatTimestamp(m.sentMs),
          edited: m.edited,
          pinned: Boolean(m.pinnedBy),
          status,
          replyTo: replySrc
            ? {
                id: replySrc.id,
                author: this.displayNameFor(replySrc.author),
                excerpt: replySrc.deleted ? "Message supprimé" : excerptText(replySrc.text),
              }
            : undefined,
          attachments: m.attachments.map((a) => ({
            id: a.id,
            name: a.fileName,
            size: formatBytes(a.size),
            kind: a.kind === "video" ? "video" : a.kind === "image" || a.kind === "gif" || a.kind === "sticker" ? "image" : "file",
            path: this.blobUrls.get(a.id),
          })),
          reactions,
        };
      });
    for (const upload of this.pendingUploads.values()) {
      const cid = this.redirects.get(upload.conversationId) ?? upload.conversationId;
      if (cid !== meta.id || messages.some(message => message.id === upload.id)) continue;
      messages.push({
        id: upload.id, authorId: this.meId, authorUserId: this.userIdFor(this.meId),
        authorName: "Vous", authorInitials: computeInitials(this.displayNameFor(this.meId)),
        authorAvatarUrl: this.avatarFor(this.meId), me: true, text: upload.text,
        time: formatTimestamp(upload.createdMs), edited: false, pinned: false, status: "sending", uploadPending: true,
        attachments: upload.files.map(file => ({ id: file.id, name: file.name, size: formatBytes(file.size),
          kind: file.kind === "gif" ? "image" : file.kind, path: this.blobUrls.get(file.id) })),
        reactions: [],
      });
    }
    return messages;
  }

  private isOwnDevice(deviceId: string): boolean {
    return deviceId === this.meId || this.myOtherDevices.some((d) => d.id === deviceId);
  }

  private userIdFor(deviceId: string): string | undefined {
    if (this.isOwnDevice(deviceId)) {
      return this.myAccount?.discordId || this.myAccount?.userId;
    }
    return this.knownDevices.get(deviceId)?.ownerId || undefined;
  }

  private avatarFor(deviceId: string): string | undefined {
    if (this.isOwnDevice(deviceId)) {
      return this.myAccount?.avatarUrl || undefined;
    }
    const ownerId = this.knownDevices.get(deviceId)?.ownerId;
    const friend =
      (ownerId ? this.friendsById.get(ownerId) : undefined) || this.friendOfDevice(deviceId) || undefined;
    if (!friend) return undefined;
    if (friend.id === this.myAccount?.discordId || friend.id === this.myAccount?.userId) {
      return undefined;
    }
    return this.client.absolutizeUrl(friend.avatarUrl) || undefined;
  }

  private directAvatar(others: MemberInfo[], title: string): string | undefined {
    for (const member of others) {
      const avatar = this.avatarFor(member.id);
      if (avatar) return avatar;
    }
    const friend = [...this.friendsById.values()].find(
      (item) => item.displayName === title || item.username === title
    );
    return this.client.absolutizeUrl(friend?.avatarUrl) || undefined;
  }

  private uniquePeople(members: MemberInfo[]): ConversationMember[] {
    const seen = new Set<string>();
    const out: ConversationMember[] = [];
    for (const m of members) {
      const userId = this.userIdFor(m.id) || m.id;
      if (seen.has(userId)) {
        const existing = out.find((item) => (item.userId || item.id) === userId);
        if (existing && !existing.online && Boolean(this.knownDevices.get(m.id)?.online)) {
          existing.online = true;
          existing.presence = "online";
        }
        continue;
      }
      seen.add(userId);
      const isMe = this.isOwnDevice(m.id);
      const online = isMe ? true : Boolean(this.knownDevices.get(m.id)?.online);
      out.push({
        id: m.id,
        userId,
        name: isMe ? this.displayNameFor(this.meId) : this.displayNameFor(m.id, m.name),
        avatarUrl: this.avatarFor(m.id),
        me: isMe,
        online,
        presence: (online ? "online" : "invisible") as PresenceKind,
      });
    }
    return out;
  }

  private typingNames(conversationId: string): string[] {
    const now = Date.now();
    const names: string[] = [];
    for (const [key, at] of this.typing) {
      if (now - at > 6000) {
        this.typing.delete(key);
        continue;
      }
      const [cid, author] = key.split("|");
      if (cid === conversationId && author && author !== this.meId) {
        names.push(this.displayNameFor(author));
      }
    }
    return names;
  }

  async notifyTyping(conversationId: string): Promise<void> {
    const conv = this.state.conversations[conversationId];
    if (!conv || conv.meta.closed) return;
    const last = this.typingSent.get(conversationId) ?? 0;
    if (Date.now() - last < 3000) return;
    this.typingSent.set(conversationId, Date.now());
    const outgoing = conv.meta.members
      .filter((m) => m.id !== this.meId && m.publicKey)
      .map((m) => ({
        to: m.id,
        payload: sealForPeer(this.client.device.secretKey, m.publicKey, {
          kind: "chat-typing",
          conversation: conversationId,
        }),
      }));
    if (outgoing.length > 0) {
      try {
        await this.client.sendMessages(outgoing);
      } catch {
        // Non bloquant
      }
    }
  }

  async sendFiles(conversationId: string, files: File[], text = ""): Promise<void> {
    conversationId = this.redirects.get(conversationId) ?? conversationId;
    const conv = this.state.conversations[conversationId];
    if (!conv) throw new Error("Conversation introuvable.");
    if (conv.meta.closed) throw new Error("Vous avez quitte ce groupe.");
    if (!files.length) throw new Error("Aucun fichier selectionne.");
    if (files.length > 15) throw new Error("Vous pouvez joindre au maximum 15 fichiers.");
    const scope = this.scopeKey;
    if (!scope) throw new Error("Compte non connecte.");
    const { encryptBlob, bytesToBase64 } = await import("./webBlob");
    const upload: PendingUpload = { id: crypto.randomUUID(), scope, conversationId, text: text.trimEnd(), createdMs: Date.now(), files: [] };
    for (const file of files) {
      const encrypted = await encryptBlob(new Uint8Array(await file.arrayBuffer()));
      if (this.scopeKey !== scope) throw new Error("Le compte a change pendant la preparation du fichier.");
      upload.files.push({ id: crypto.randomUUID(), name: file.name || "fichier", size: encrypted.size,
        kind: file.type === "image/gif" ? "gif" : file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : "file",
        cipher: new Blob([new Uint8Array(encrypted.cipher)]), key: bytesToBase64(encrypted.key), digest: encrypted.digest,
        nextPart: 0, complete: false });
    }
    await this.uploadQueue.put(upload);
    if (this.scopeKey !== scope) return;
    this.pendingUploads.set(upload.id, upload);
    for (let i = 0; i < files.length; i++) this.blobUrls.set(upload.files[i].id, URL.createObjectURL(files[i]));
    await this.retryPending();
  }

  private async resumeUpload(upload: PendingUpload): Promise<void> {
    const scope = upload.scope;
    const conversationId = this.redirects.get(upload.conversationId) ?? upload.conversationId;
    const conv = this.state.conversations[conversationId];
    if (!conv) return;
    const alreadyPosted = conv.events.some(item => item.event.kind.type === "post" && item.event.kind.id === upload.id);
    if (alreadyPosted) {
      await this.uploadQueue.delete(scope, upload.id);
      if (this.scopeKey === scope) this.pendingUploads.delete(upload.id);
      return;
    }
    if (conv.meta.closed) return;
    for (const file of upload.files) {
      if (this.scopeKey !== scope) return;
      try {
        if (!file.blobId) {
          const created = await this.client.createBlob(file.cipher.size, conv.meta.members.map(m => m.id));
          if (this.scopeKey !== scope) return;
          if (!Number.isSafeInteger(created.partBytes) || created.partBytes <= 0) throw new Error("Taille de morceau invalide.");
          file.blobId = created.blobId; file.partBytes = created.partBytes; file.nextPart = 0;
          await this.uploadQueue.put(upload);
        }
        const partBytes = file.partBytes!;
        while (!file.complete && file.nextPart * partBytes < file.cipher.size) {
          const start = file.nextPart * partBytes;
          const bytes = new Uint8Array(await file.cipher.slice(start, start + partBytes).arrayBuffer());
          await this.client.uploadBlobPart(file.blobId!, file.nextPart, bytes);
          if (this.scopeKey !== scope) return;
          file.nextPart++;
          await this.uploadQueue.put(upload);
        }
        if (!file.complete) {
          await this.client.completeBlob(file.blobId!);
          if (this.scopeKey !== scope) return;
          file.complete = true;
          await this.uploadQueue.put(upload);
        }
      } catch (error) {
        if (error instanceof BlobUploadError && error.status === 404) {
          file.blobId = undefined; file.partBytes = undefined; file.nextPart = 0; file.complete = false;
          await this.uploadQueue.put(upload);
        }
        throw error;
      }
    }
    if (scope !== this.scopeKey) return;
    const attachments: AttachmentInfo[] = upload.files.map(file => ({ id: file.id, fileName: file.name, size: file.size, kind: file.kind }));
    const packets = upload.files.flatMap(file => {
      const blob: BlobReference = { kind: "chat-blob", conversation: conversationId, attachment: file.id,
        fileName: file.name, blob: file.blobId!, key: file.key, size: file.size, digest: file.digest };
      this.state.blobs[file.id] = blob;
      return conv.meta.members.filter(m => m.id !== this.meId && m.publicKey).map(m => ({
        to: m.id, payload: sealForPeer(this.client.device.secretKey, m.publicKey, blob),
      }));
    });
    const oldPacketCount = this.state.pendingPackets.length;
    this.state.pendingPackets.push(...packets);
    try {
      this.emitLocalEvent(conversationId, { type: "post", id: upload.id, text: upload.text, replyTo: null, attachments });
    } catch (error) {
      this.state.pendingPackets.splice(oldPacketCount);
      throw error;
    }
    await this.uploadQueue.delete(scope, upload.id);
    if (this.scopeKey === scope) this.pendingUploads.delete(upload.id);
  }

  private async receiveBlob(
    decoded: BlobReference,
    persist = true
  ) {
    if (persist) { this.state.blobs[decoded.attachment] = decoded; this.save(true); }
    if (this.blobUrls.has(decoded.attachment)) return;
    const scope = this.scopeKey;
    try {
      const { decryptBlob, base64ToBytes } = await import("./webBlob");
      const cipher = await this.client.downloadBlob(decoded.blob);
      const plain = await decryptBlob(cipher, base64ToBytes(decoded.key), decoded.size, decoded.digest);
      const copy = new Uint8Array(plain);
      const extension = decoded.fileName.split(".").pop()?.toLowerCase();
      const mime: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };
      const blob = new Blob([copy], { type: mime[extension ?? ""] ?? "application/octet-stream" });
      if (scope === this.scopeKey) this.blobUrls.set(decoded.attachment, URL.createObjectURL(blob));
    } catch {
      // Le fichier restera indisponible jusqu'à un nouvel essai
    }
  }
}
