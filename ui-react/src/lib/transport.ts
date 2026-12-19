import type {
  AppSettings,
  AppSnapshot,
  ChatMessage,
  PresenceKind,
  ProfileMediaKind,
  ProfileUpdatePatch,
  ServerProfile,
  SocialUser,
} from "./types";

const DEFAULT_RELAY = "https://magicplus-service.iptron.xyz";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Contrat d'accès aux fonctionnalités MagicPlus.
 * - Sur bureau (Tauri v2) : appelle directement le moteur Rust (`magicplus_core`).
 * - Sur navigateur (version Web) : communique avec le serveur relais HTTPS.
 */
export interface MagicPlusTransport {
  readonly runtime: "desktop" | "web";
  getSnapshot(): Promise<AppSnapshot>;
  subscribe(onUpdate: () => void): Promise<() => void>;

  // Authentification
  loginWithDiscord(): Promise<void>;
  logout(): Promise<void>;

  // Réseau et appareils
  refreshNetwork(): Promise<void>;
  trustPeer(peerId: string): Promise<void>;
  forgetPeer(peerId: string): Promise<void>;
  setAlias(peerId: string, alias: string): Promise<void>;
  addManualAddress(address: string): Promise<void>;
  removeManualAddress(address: string): Promise<void>;
  allowFirewall(): Promise<void>;

  // Amis
  searchUsers(query: string): Promise<SocialUser[]>;
  sendFriendRequest(target: string): Promise<string>;
  answerFriendRequest(userId: string, accept: boolean): Promise<void>;
  removeFriend(userId: string): Promise<void>;

  // Discussions
  getMessages(conversationId: string): Promise<ChatMessage[]>;
  openFriendChat(userId: string): Promise<string>;
  openDirectPeer(peerId: string): Promise<string>;
  createGroup(name: string, selectedIds: string[]): Promise<string>;
  addMembers(conversationId: string, selectedIds: string[]): Promise<void>;
  renameGroup(conversationId: string, name: string): Promise<void>;
  leaveGroup(conversationId: string): Promise<void>;
  sendMessage(conversationId: string, text: string, replyTo?: string | null): Promise<void>;
  editMessage(conversationId: string, messageId: string, text: string): Promise<void>;
  deleteMessage(conversationId: string, messageId: string): Promise<void>;
  toggleReaction(conversationId: string, messageId: string, emoji: string): Promise<void>;
  pinMessage(conversationId: string, messageId: string, pin: boolean): Promise<void>;
  markRead(conversationId: string): Promise<void>;
  attachAndSend(conversationId: string, text: string): Promise<void>;

  // Transferts et presse-papiers
  pickAndSendFiles(peerIds?: string[]): Promise<void>;
  sendPaths(paths: string[], peerIds?: string[]): Promise<number>;
  sendFileToConversation(conversationId: string, path: string, text?: string): Promise<void>;
  sendClipboardFile(fileName: string, dataBase64: string, peerIds?: string[]): Promise<string>;
  getFilePreviewUrl(path: string): string;
  readTextPreview(path: string): Promise<string>;
  revealPath(path: string): Promise<void>;
  onFileDrop(handler: (paths: string[] | null, phase: "enter" | "drop" | "leave") => void): Promise<() => void>;
  cancelTransfer(id: string): Promise<void>;
  openPath(path: string): Promise<void>;
  removeReceived(id: string): Promise<void>;
  sendClipboard(peerIds?: string[]): Promise<void>;
  pasteReceived(): Promise<void>;
  copyText(text: string): Promise<void>;

  // Profil et réglages
  setPresence(presence: PresenceKind): Promise<void>;
  updateSettings(patch: Partial<AppSettings>): Promise<void>;
  saveProfile(data: { deviceName?: string; pseudo?: string; bio?: string; pronouns?: string }): Promise<void>;
  getMyProfile(): Promise<ServerProfile>;
  updateMyProfile(patch: ProfileUpdatePatch): Promise<ServerProfile>;
  pickAndUploadProfileMedia(kind: ProfileMediaKind): Promise<ServerProfile | null>;
  uploadProfileMediaBytes(kind: ProfileMediaKind, dataBase64: string): Promise<ServerProfile>;
  deleteProfileMedia(kind: ProfileMediaKind): Promise<ServerProfile>;
  chooseReceiveFolder(): Promise<string | null>;
}

async function createTauriTransport(): Promise<MagicPlusTransport> {
  const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");

  return {
    runtime: "desktop",
    getSnapshot: () => invoke<AppSnapshot>("get_snapshot"),
    async subscribe(onUpdate) {
      const unlisten = await listen("magicplus://dirty", () => onUpdate());
      return () => {
        unlisten();
      };
    },
    loginWithDiscord: () => invoke("login_discord"),
    logout: () => invoke("logout_account"),
    refreshNetwork: () => invoke("refresh_network"),
    trustPeer: (peerId) => invoke("trust_peer", { peerId }),
    forgetPeer: (peerId) => invoke("forget_peer", { peerId }),
    setAlias: (peerId, alias) => invoke("set_alias", { peerId, alias }),
    addManualAddress: (address) => invoke("add_manual_address", { address }),
    removeManualAddress: (address) => invoke("remove_manual_address", { address }),
    allowFirewall: () => invoke("allow_firewall"),
    searchUsers: (query) => invoke<SocialUser[]>("search_users", { query }),
    sendFriendRequest: (target) => invoke<string>("send_friend_request", { target }),
    answerFriendRequest: (userId, accept) => invoke("answer_friend_request", { userId, accept }),
    removeFriend: (userId) => invoke("remove_friend", { userId }),
    getMessages: (conversationId) => invoke<ChatMessage[]>("get_messages", { conversationId }),
    openFriendChat: (userId) => invoke<string>("open_friend_chat", { userId }),
    openDirectPeer: (peerId) => invoke<string>("open_direct_peer", { peerId }),
    createGroup: (name, selectedIds) => invoke<string>("create_group", { name, selectedIds }),
    addMembers: (conversationId, selectedIds) => invoke("add_members", { conversationId, selectedIds }),
    renameGroup: (conversationId, name) => invoke("rename_group", { conversationId, name }),
    leaveGroup: (conversationId) => invoke("leave_group", { conversationId }),
    sendMessage: (conversationId, text, replyTo) =>
      invoke("send_message", { conversationId, text, replyTo: replyTo ?? null }),
    editMessage: (conversationId, messageId, text) =>
      invoke("edit_message", { conversationId, messageId, text }),
    deleteMessage: (conversationId, messageId) =>
      invoke("delete_message", { conversationId, messageId }),
    toggleReaction: (conversationId, messageId, emoji) =>
      invoke("toggle_reaction", { conversationId, messageId, emoji }),
    pinMessage: (conversationId, messageId, pin) =>
      invoke("pin_message", { conversationId, messageId, pin }),
    markRead: (conversationId) => invoke("mark_read", { conversationId }),
    attachAndSend: (conversationId, text) => invoke("attach_and_send", { conversationId, text }),
    pickAndSendFiles: (peerIds) => invoke("pick_and_send_files", { peerIds: peerIds ?? null }),
    sendPaths: (paths, peerIds) => invoke<number>("send_paths", { paths, peerIds: peerIds ?? null }),
    sendFileToConversation: (conversationId, path, text) =>
      invoke("send_file_to_conversation", { conversationId, path, text: text ?? null }),
    sendClipboardFile: (fileName, dataBase64, peerIds) =>
      invoke<string>("send_clipboard_file", { fileName, dataBase64, peerIds: peerIds ?? null }),
    getFilePreviewUrl: (path) => convertFileSrc(path),
    readTextPreview: (path) => invoke<string>("read_text_preview", { path }),
    revealPath: (path) => invoke("reveal_path", { path }),
    async onFileDrop(handler) {
      const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === "enter" || event.payload.type === "over") {
          handler(event.payload.type === "enter" ? event.payload.paths : null, "enter");
        } else if (event.payload.type === "drop") {
          handler(event.payload.paths, "drop");
        } else {
          handler(null, "leave");
        }
      });
      return () => {
        unlisten();
      };
    },
    cancelTransfer: (id) => invoke("cancel_transfer", { id }),
    openPath: (path) => invoke("open_path", { path }),
    removeReceived: (id) => invoke("remove_received", { id }),
    sendClipboard: (peerIds) => invoke("send_clipboard", { peerIds: peerIds ?? null }),
    pasteReceived: () => invoke("paste_received"),
    copyText: (text) => invoke("copy_text", { text }),
    setPresence: (presence) => invoke("set_presence", { presence }),
    updateSettings: (patch) => invoke("update_settings", { patch }),
    saveProfile: (data) => invoke("save_profile", { data }),
    getMyProfile: () => invoke<ServerProfile>("get_my_profile"),
    updateMyProfile: (patch) => invoke<ServerProfile>("update_my_profile", { patch }),
    pickAndUploadProfileMedia: (kind) =>
      invoke<ServerProfile | null>("pick_and_upload_profile_media", { kind }),
    uploadProfileMediaBytes: (kind, dataBase64) =>
      invoke<ServerProfile>("upload_profile_media_bytes", { kind, dataBase64 }),
    deleteProfileMedia: (kind) => invoke<ServerProfile>("delete_profile_media", { kind }),
    chooseReceiveFolder: () => invoke<string | null>("choose_receive_folder"),
  };
}

/**
 * Adaptateur navigateur pour la future version Web de MagicPlus.
 * Vérifie déjà l'état du serveur relais et prépare la couche REST / WebCrypto.
 */
function createWebTransport(): MagicPlusTransport {
  const listeners = new Set<() => void>();
  const relayUrl = import.meta.env.VITE_RELAY_URL ?? DEFAULT_RELAY;
  let connected = false;
  let relayError = "";
  let statusText = "Mode navigateur";

  const notify = () => listeners.forEach((fn) => fn());

  const checkRelay = async () => {
    try {
      const res = await fetch(`${relayUrl}/v1/info`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      connected = true;
      relayError = "";
    } catch (e) {
      connected = false;
      relayError = e instanceof Error ? e.message : "Serveur injoignable";
    }
    notify();
  };

  void checkRelay();

  const emptySettings: AppSettings = {
    autoCopyReceived: false,
    autoUpdate: false,
    resumeHours: 48,
    receiveFolder: "Téléchargements",
    notifDirect: true,
    notifGroups: "all",
    notifPreview: true,
    notifSound: true,
    presence: "online",
    theme: "light",
    deviceName: "Navigateur Web",
    pseudo: "",
    bio: "",
    pronouns: "",
  };

  const notOnWeb = async () => {
    statusText = "Fonction disponible dans l'application bureau MagicPlus.";
    notify();
    throw new Error(statusText);
  };

  return {
    runtime: "web",
    async getSnapshot() {
      return {
        runtime: "web",
        version: "0.15.0",
        deviceId: "web",
        deviceName: "Navigateur Web",
        devicePlatform: "Web",
        deviceFingerprint: "client-web",
        relay: { url: relayUrl, connected, error: relayError },
        account: null,
        directLanCount: 0,
        networkSummary: connected
          ? "Connecté au serveur chiffré. L'accélération locale LAN est réservée à l'application bureau."
          : "Impossible de joindre le serveur MagicPlus.",
        firewallBlocked: false,
        firewallError: "",
        firewallFixing: false,
        localAddresses: [],
        manualAddresses: [],
        peers: [],
        transfers: [],
        received: [],
        clipboard: null,
        statusText,
        chatUnread: 0,
        settings: emptySettings,
        social: { friends: [], incoming: [], outgoing: [], search: [], error: "" },
        conversations: [],
      };
    },
    async subscribe(onUpdate) {
      listeners.add(onUpdate);
      return () => listeners.delete(onUpdate);
    },
    async loginWithDiscord() {
      window.open(`${relayUrl}/v1/auth/discord/login`, "_blank", "noopener,noreferrer");
    },
    async logout() {
      notify();
    },
    async refreshNetwork() {
      await checkRelay();
    },
    trustPeer: notOnWeb,
    forgetPeer: notOnWeb,
    setAlias: notOnWeb,
    addManualAddress: notOnWeb,
    removeManualAddress: notOnWeb,
    allowFirewall: notOnWeb,
    searchUsers: async () => [],
    sendFriendRequest: notOnWeb,
    answerFriendRequest: notOnWeb,
    removeFriend: notOnWeb,
    getMessages: async () => [],
    openFriendChat: notOnWeb,
    openDirectPeer: notOnWeb,
    createGroup: notOnWeb,
    addMembers: notOnWeb,
    renameGroup: notOnWeb,
    leaveGroup: notOnWeb,
    sendMessage: notOnWeb,
    editMessage: notOnWeb,
    deleteMessage: notOnWeb,
    toggleReaction: notOnWeb,
    pinMessage: notOnWeb,
    markRead: async () => {},
    attachAndSend: notOnWeb,
    pickAndSendFiles: notOnWeb,
    sendPaths: notOnWeb,
    sendFileToConversation: notOnWeb,
    sendClipboardFile: notOnWeb,
    getFilePreviewUrl: (path) => path,
    readTextPreview: notOnWeb,
    revealPath: notOnWeb,
    onFileDrop: async () => () => {},
    cancelTransfer: notOnWeb,
    openPath: notOnWeb,
    removeReceived: notOnWeb,
    sendClipboard: notOnWeb,
    pasteReceived: notOnWeb,
    async copyText(text) {
      await navigator.clipboard.writeText(text);
    },
    async setPresence() {
      notify();
    },
    async updateSettings() {
      notify();
    },
    async saveProfile() {
      notify();
    },
    async getMyProfile() {
      throw new Error("Profil serveur indisponible hors connexion.");
    },
    async updateMyProfile() {
      throw new Error("Profil serveur indisponible hors connexion.");
    },
    async pickAndUploadProfileMedia() {
      throw new Error("Import de média serveur indisponible hors connexion.");
    },
    async uploadProfileMediaBytes() {
      throw new Error("Import de média serveur indisponible hors connexion.");
    },
    async deleteProfileMedia() {
      throw new Error("Suppression de média serveur indisponible hors connexion.");
    },
    chooseReceiveFolder: async () => null,
  };
}

let cachedTransport: Promise<MagicPlusTransport> | null = null;

export function getTransport(): Promise<MagicPlusTransport> {
  if (!cachedTransport) {
    cachedTransport = isTauriRuntime()
      ? createTauriTransport()
      : Promise.resolve(createWebTransport());
  }
  return cachedTransport;
}
