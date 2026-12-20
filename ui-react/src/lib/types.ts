export type PageId = "chat" | "friends" | "transfers" | "clipboard";

export type PresenceKind = "online" | "idle" | "busy" | "dnd" | "invisible";

export type ThemeMode = "light" | "dark" | "system";

export interface RelayStatus {
  url: string | null;
  connected: boolean;
  error: string;
}

export interface AccountInfo {
  userId?: string;
  discordId?: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isDiscord: boolean;
  devices: string[];
}

export interface PeerItem {
  id: string;
  name: string;
  deviceName: string;
  alias: string;
  pseudo: string;
  platform: string;
  fingerprint: string;
  trusted: boolean;
  online: boolean;
  directLan: boolean;
  keyChanged: boolean;
  wantsPairing: boolean;
}

export interface FriendDevice {
  id: string;
  name: string;
  platform: string;
  online: boolean;
  sameNetwork: boolean;
}

export interface SocialUser {
  id: string;
  userId?: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  initials: string;
  online: boolean;
  directLan: boolean;
  relation: "none" | "friend" | "sent" | "received" | "self";
  devices: FriendDevice[];
}

export interface SocialSnapshot {
  friends: SocialUser[];
  incoming: SocialUser[];
  outgoing: SocialUser[];
  search: SocialUser[];
  error: string;
}

export interface ManualAddress {
  address: string;
  status: string;
  state: "idle" | "found" | "error";
}

export interface TransferItem {
  id: string;
  fileName: string;
  details: string;
  progress: number;
  state: "active" | "done" | "failed" | "paused";
  error: string;
  sending: boolean;
}

export type FileCategory = "image" | "video" | "audio" | "pdf" | "text" | "archive" | "file";

export interface ReceivedFile {
  id: string;
  fileName: string;
  size: string;
  sizeBytes?: number;
  from: string;
  path: string;
  category?: FileCategory;
  extension?: string;
  exists?: boolean;
  modifiedMs?: number;
}

export interface ClipboardState {
  text: string;
  from: string;
}

export interface ConversationMember {
  id: string;
  userId?: string;
  name: string;
  avatarUrl?: string;
  me: boolean;
  online: boolean;
  presence: PresenceKind;
}

export interface ConversationSummary {
  id: string;
  kind: "direct" | "group";
  title: string;
  initials: string;
  avatarUrl?: string;
  preview: string;
  timestamp: string;
  unread: number;
  online: boolean;
  directLan: boolean;
  closed: boolean;
  memberCount: number;
  members: ConversationMember[];
  typing: string[];
}

export interface MessageAttachment {
  id: string;
  name: string;
  size: string;
  kind: "image" | "video" | "file";
  path?: string;
}

export interface MessageReaction {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface ChatMessage {
  id: string;
  authorId: string;
  authorUserId?: string;
  authorName: string;
  authorInitials: string;
  authorAvatarUrl?: string;
  me: boolean;
  text: string;
  time: string;
  edited: boolean;
  pinned: boolean;
  status: "sending" | "sent" | "delivered" | "read" | "failed";
  uploadPending?: boolean;
  replyTo?: {
    id: string;
    author: string;
    excerpt: string;
  };
  attachments: MessageAttachment[];
  reactions: MessageReaction[];
}

export interface AppSettings {
  autoCopyReceived: boolean;
  autoUpdate: boolean;
  resumeHours: number;
  receiveFolder: string;
  notifDirect: boolean;
  notifGroups: "all" | "mentions" | "never";
  notifPreview: boolean;
  notifSound: boolean;
  presence: PresenceKind;
  theme: ThemeMode;
  deviceName: string;
  pseudo: string;
  bio: string;
  pronouns: string;
}

export interface UpdateInfo {
  current: string;
  latest: string;
  state: "idle" | "checking" | "up-to-date" | "available" | "downloading" | "ready" | "failed";
  progress: number;
  error: string;
  pageUrl: string;
  canInstall: boolean;
}

export interface AppSnapshot {
  runtime: "desktop" | "web";
  version: string;
  deviceId: string;
  deviceName: string;
  devicePlatform: string;
  deviceFingerprint: string;
  relay: RelayStatus;
  account: AccountInfo | null;
  directLanCount: number;
  networkSummary: string;
  firewallBlocked: boolean;
  firewallError: string;
  firewallFixing: boolean;
  localAddresses: string[];
  manualAddresses: ManualAddress[];
  peers: PeerItem[];
  transfers: TransferItem[];
  received: ReceivedFile[];
  clipboard: ClipboardState | null;
  statusText: string;
  chatUnread: number;
  settings: AppSettings;
  social: SocialSnapshot;
  conversations: ConversationSummary[];
  update?: UpdateInfo;
}

export type NameFontId =
  | "sans"
  | "tempo"
  | "sakura"
  | "jellybean"
  | "modern"
  | "medieval"
  | "8bit"
  | "vampyre"
  | "monkeybars"
  | "mainframe"
  | "headbang"
  | "journal";

export type NameEffectId =
  | "solid"
  | "gradient"
  | "neon"
  | "toon"
  | "pop"
  | "gummy"
  | "prism";

export type ProfileMediaKind = "avatar" | "banner";

export interface ServerProfile {
  userId?: string;
  discordId: string;
  username: string;
  displayName: string;
  discordAvatarUrl: string;
  avatarUrl: string;
  customAvatar: boolean;
  bannerUrl: string | null;
  pronouns: string;
  customStatus: string;
  bio: string;
  nameFont: NameFontId;
  nameEffect: NameEffectId;
  nameColor: string | null;
  nameColorEnd: string | null;
  themePrimary: string;
  themeAccent: string;
  themeAngle: number;
  nameplateId: string | null;
  avatarDecorationId: string | null;
  profileEffectId: string | null;
  profileFrameId: string | null;
  createdMs: number;
  updatedMs: number;
}

export interface ProfileUpdatePatch {
  displayName?: string;
  pronouns?: string;
  customStatus?: string;
  bio?: string;
  nameFont?: NameFontId;
  nameEffect?: NameEffectId;
  nameColor?: string;
  nameColorEnd?: string;
  themePrimary?: string;
  themeAccent?: string;
  themeAngle?: number;
  nameplateId?: string;
  avatarDecorationId?: string;
  profileEffectId?: string;
  profileFrameId?: string;
}
