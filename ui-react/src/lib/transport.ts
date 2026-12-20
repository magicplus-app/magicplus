import type {
  AccountInfo,
  AppSettings,
  AppSnapshot,
  ChatMessage,
  PresenceKind,
  ProfileMediaKind,
  ProfileUpdatePatch,
  ServerProfile,
  SocialSnapshot,
  SocialUser,
} from "./types";
import { loadWebSettings, saveWebSettings, WebRelayClient } from "./webRelay";
import { WebChatStore } from "./webChat";

const DEFAULT_RELAY = "https://magicplus-service.iptron.xyz";

async function searchServerGifs(client: WebRelayClient, query: string): Promise<GifResult[]> {
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  const response = await client.authedFetch(`/v1/gifs?${params}`);
  const body = await response.json() as { data?: GifResult[]; error?: string };
  if (!response.ok) throw new Error(body.error || "Recherche GIF indisponible.");
  return Array.isArray(body.data) ? body.data : [];
}

function pickWebFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Contrat d'accès aux fonctionnalités MagicPlus.
 * - Sur bureau (Tauri v2) : appelle directement le moteur Rust (`magicplus_core`).
 * - Sur navigateur (version Web) : communique avec le serveur relais HTTPS.
 */
export interface GifResult {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
  width: number;
  height: number;
}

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
  notifyTyping(conversationId: string): Promise<void>;
  attachAndSend(conversationId: string, text: string): Promise<boolean>;
  searchGifs(query: string): Promise<GifResult[]>;
  sendGif(conversationId: string, gif: GifResult): Promise<void>;
  getUserProfile(userId: string): Promise<ServerProfile>;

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
  checkUpdate(): Promise<void>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  saveMediaFromUrl(url: string, suggestedName: string): Promise<string | null>;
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
    notifyTyping: (conversationId) => invoke("notify_typing", { conversationId }),
    attachAndSend: (conversationId, text) => invoke("attach_and_send", { conversationId, text }),
    searchGifs: (query) => invoke("search_gifs", { query }),
    sendGif: (conversationId, gif) => invoke("send_gif", { conversationId, gif }),
    getUserProfile: (userId) => invoke<ServerProfile>("get_user_profile", { userId }),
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
    checkUpdate: () => invoke("check_update"),
    downloadUpdate: () => invoke("download_update"),
    installUpdate: () => invoke("install_update"),
    openExternalUrl: (url) => invoke("open_external_url", { url }),
    saveMediaFromUrl: (url, suggestedName) =>
      invoke<string | null>("save_media_from_url", { url, suggestedName }),
  };
}

/**
 * Adaptateur navigateur pour la version Web de MagicPlus.
 * Utilise le même protocole d'authentification X25519 (crypto_box) que l'app bureau
 * pour ouvrir une session sur le relais HTTPS, lier le compte Discord, gérer le profil et les amis.
 */
function createWebTransport(): MagicPlusTransport {
  const listeners = new Set<() => void>();
  const relayUrl = import.meta.env.VITE_RELAY_URL ?? DEFAULT_RELAY;
  const client = new WebRelayClient(relayUrl);
  const chat = new WebChatStore(client);
  const stored = loadWebSettings();

  let connected = false;
  let relayError = "";
  let statusText = "Mode navigateur";
  let account: AccountInfo | null = null;
  let social: SocialSnapshot = { friends: [], incoming: [], outgoing: [], search: [], error: "" };
  let settings: AppSettings = {
    autoCopyReceived: false,
    autoUpdate: false,
    resumeHours: 48,
    receiveFolder: "Téléchargements",
    notifDirect: true,
    notifGroups: "all",
    notifPreview: true,
    notifSound: true,
    presence: stored.presence,
    theme: stored.theme,
    deviceName: "Navigateur Web",
    pseudo: "",
    bio: stored.bio,
    pronouns: stored.pronouns,
  };
  let activePollToken = 0;
  let friendsWatchToken = 0;
  let friendsAbort: AbortController | null = null;
  let messagesWatchToken = 0;
  let messagesAbort: AbortController | null = null;
  let presenceTimer: number | null = null;
  let retryTimer: number | null = null;

  const stopFriendsWatcher = () => {
    friendsWatchToken += 1;
    friendsAbort?.abort();
    friendsAbort = null;
  };

  const stopMessagesWatcher = () => {
    messagesWatchToken += 1;
    messagesAbort?.abort();
    messagesAbort = null;
    if (retryTimer !== null) window.clearInterval(retryTimer);
    retryTimer = null;
  };

  const stopPresenceHeartbeat = () => {
    if (presenceTimer !== null) {
      window.clearInterval(presenceTimer);
      presenceTimer = null;
    }
  };

  const stopAllWatchers = () => {
    stopFriendsWatcher();
    stopMessagesWatcher();
    stopPresenceHeartbeat();
  };

  const sendPresenceHeartbeat = () => {
    if (!account || !connected) return;
    void client.updateEndpoints(settings.deviceName || "Navigateur Web", "Web").catch(() => {
      // Non bloquant
    });
  };

  const startPresenceHeartbeat = () => {
    stopPresenceHeartbeat();
    if (!account || !connected || document.hidden) return;
    sendPresenceHeartbeat();
    presenceTimer = window.setInterval(() => {
      if (!document.hidden && account && connected) {
        sendPresenceHeartbeat();
      }
    }, 60_000);
  };

  const syncChatDirectory = () => {
    const dir = client.getDirectorySnapshot();
    chat.syncDirectory(dir.friends, dir.myDevices, account);
  };

  const startMessagesWatcher = () => {
    stopMessagesWatcher();
    if (!account || !connected || document.hidden) return;
    const token = messagesWatchToken;
    const controller = new AbortController();
    messagesAbort = controller;
    let failures = 0;
    const retry = () => { void chat.retryPending().then((changed) => { if (changed) notify(); }).catch(() => {}); };
    retry();
    retryTimer = window.setInterval(retry, 15000);

    void (async () => {
      while (messagesWatchToken === token && !controller.signal.aborted && account && !document.hidden) {
        try {
          const rows = await client.fetchMessages(25, controller.signal);
          if (messagesWatchToken !== token || controller.signal.aborted) break;
          failures = 0;
          if (rows.length > 0) {
            const changed = await chat.processIncomingBatch(rows);
            if (changed) {
              notify();
            }
          }
        } catch {
          if (messagesWatchToken !== token || controller.signal.aborted) break;
          failures += 1;
          const delay = Math.min(2000 * 2 ** Math.min(failures - 1, 4), 30_000);
          await sleepAbortable(delay, controller.signal);
        }
      }
    })();
  };

  const sleepAbortable = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const timer = window.setTimeout(resolve, ms);
      signal.addEventListener(
        "abort",
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    });

  const startFriendsWatcher = (forceImmediate = false) => {
    stopFriendsWatcher();
    if (!account || !connected || document.hidden) return;
    const token = friendsWatchToken;
    const controller = new AbortController();
    friendsAbort = controller;
    let since: number | null = forceImmediate ? null : client.getLastFriendsRev();
    let failures = 0;

    void (async () => {
      while (friendsWatchToken === token && !controller.signal.aborted && account && !document.hidden) {
        try {
          const res = await client.pollFriends(since, 25, controller.signal);
          if (friendsWatchToken !== token || controller.signal.aborted) break;
          failures = 0;
          if (res.kind === "changed") {
            since = res.rev;
            social = res.snapshot;
            try {
              const profile = await client.getMyProfile();
              if (friendsWatchToken !== token || controller.signal.aborted || !account) break;
              account = { ...account, displayName: profile.displayName, avatarUrl: profile.avatarUrl };
              settings = { ...settings, bio: profile.bio, pronouns: profile.pronouns };
            } catch { /* Keep the last known profile while the relay is unavailable. */ }
            syncChatDirectory();
            notify();
          } else if (res.kind === "unchanged") {
            since = res.rev;
          } else {
            // Ancien relais sans support long-poll : rafraîchissement toutes les 5 s.
            social = res.snapshot;
            syncChatDirectory();
            notify();
            await sleepAbortable(5000, controller.signal);
          }
        } catch {
          if (friendsWatchToken !== token || controller.signal.aborted) break;
          failures += 1;
          const delay = Math.min(2000 * 2 ** Math.min(failures - 1, 4), 30_000);
          await sleepAbortable(delay, controller.signal);
        }
      }
    })();
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopAllWatchers();
      } else if (account && connected) {
        startFriendsWatcher(true);
        startMessagesWatcher();
        startPresenceHeartbeat();
      }
    });
  }

  const notify = () => listeners.forEach((fn) => fn());

  const persistSettings = () => {
    saveWebSettings({
      theme: settings.theme,
      presence: settings.presence,
      bio: settings.bio,
      pronouns: settings.pronouns,
    });
  };

  const loadAccountData = async () => {
    if (!account) {
      chat.bindUser(null);
      social = { friends: [], incoming: [], outgoing: [], search: [], error: "" };
      return;
    }
    try {
      social = await client.listFriends();
    } catch (e) {
      social = {
        ...social,
        error: e instanceof Error ? e.message : "Impossible de charger les amis",
      };
    }
    try {
      const prof = await client.getMyProfile();
      settings = {
        ...settings,
        pseudo: prof.username || settings.pseudo,
        bio: prof.bio ?? settings.bio,
        pronouns: prof.pronouns ?? settings.pronouns,
      };
      account = {
        ...account,
        userId: prof.userId || account.userId,
        displayName: prof.displayName || account.displayName,
        avatarUrl: prof.avatarUrl ?? account.avatarUrl,
      };
      persistSettings();
    } catch {
      // Relais non encore redéployé avec /v1/profile/me : on garde les infos Discord de base
    }
    chat.bindUser(account.userId || account.username);
    syncChatDirectory();
    try {
      await chat.syncHistory();
    } catch {
      // Historique temporairement indisponible : on garde le cache local
    }
  };

  const waitForOAuth = async (state: string, popup: Window | null, pollToken: number) => {
    const deadline = Date.now() + 5 * 60_000;
    let closedGrace = 0;
    while (Date.now() < deadline && activePollToken === pollToken) {
      await new Promise((resolve) => window.setTimeout(resolve, closedGrace > 0 ? 700 : 1500));
      if (activePollToken !== pollToken) return;
      const res = await client.pollDiscordOAuthStatus(state);
      if (res.status === "ready") {
        client.setPendingOAuthState(null);
        account = res.account;
        settings = { ...settings, pseudo: res.account.username };
        statusText = "Connecté via Discord";
        try {
          popup?.close();
        } catch {
          // Le navigateur peut refuser la fermeture automatique
        }
        await loadAccountData();
        notify();
        startFriendsWatcher(false);
        startMessagesWatcher();
        startPresenceHeartbeat();
        return;
      }
      if (res.status === "error") {
        client.setPendingOAuthState(null);
        try {
          popup?.close();
        } catch {
          // ignore
        }
        throw new Error(res.error);
      }
      if (popup && popup.closed) {
        closedGrace += 1;
        if (closedGrace >= 3) {
          client.setPendingOAuthState(null);
          throw new Error("Connexion Discord annulée.");
        }
      }
    }
    if (activePollToken === pollToken) {
      client.setPendingOAuthState(null);
      throw new Error("Délai de connexion dépassé. Réessayez.");
    }
  };

  const refreshState = async () => {
    try {
      await client.checkInfo();
      connected = true;
      relayError = "";
      account = await client.getLinkedAccount();
      if (account) {
        settings = { ...settings, pseudo: account.username };
        await loadAccountData();
        statusText = "Connecté";
        startFriendsWatcher(false);
        startMessagesWatcher();
        startPresenceHeartbeat();
      } else {
        stopAllWatchers();
        chat.bindUser(null);
        social = { friends: [], incoming: [], outgoing: [], search: [], error: "" };
        statusText = "Mode navigateur";
      }
    } catch (e) {
      stopAllWatchers();
      connected = false;
      relayError = e instanceof Error ? e.message : "Serveur injoignable";
    }
    notify();
  };

  const bootPromise = refreshState().then(() => {
    // Reprise automatique si un flux OAuth était déjà en cours avant un rechargement
    const pending = client.getPendingOAuthState();
    if (!account && pending && connected) {
      const token = ++activePollToken;
      void waitForOAuth(pending, null, token).catch(() => {
        client.setPendingOAuthState(null);
      });
    }
  });

  const notOnWeb = async () => {
    statusText = "Fonction disponible dans l'application bureau MagicPlus.";
    notify();
    throw new Error(statusText);
  };

  return {
    runtime: "web",
    async getSnapshot() {
      await bootPromise;
      await chat.prepareConversations();
      return {
        runtime: "web",
        version: "0.15.0",
        deviceId: client.device.deviceId,
        deviceName: "Navigateur Web",
        devicePlatform: "Web",
        deviceFingerprint: client.device.fingerprint,
        relay: { url: relayUrl, connected, error: relayError },
        account,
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
        chatUnread: chat.getUnreadTotal(),
        settings,
        social,
        conversations: chat.getConversations(),
      };
    },
    async subscribe(onUpdate) {
      listeners.add(onUpdate);
      return () => listeners.delete(onUpdate);
    },
    async loginWithDiscord() {
      // Ouverture synchrone pendant le clic pour éviter le blocage des popups navigateur
      const popup = window.open("about:blank", "magicplus-discord-oauth");
      if (popup) {
        try {
          popup.document.write(
            `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Connexion Discord - MagicPlus</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#111;color:#eee;font-family:system-ui,-apple-system,sans-serif;font-size:14px}</style></head><body>Redirection vers Discord…</body></html>`
          );
          popup.document.close();
        } catch {
          // ignore
        }
      }
      try {
        await client.checkInfo();
        connected = true;
        relayError = "";
        const { url, state } = await client.startDiscordOAuth();
        client.setPendingOAuthState(state);
        if (popup && !popup.closed) {
          popup.location.href = url;
        } else {
          window.location.assign(url);
          return;
        }
        const token = ++activePollToken;
        await waitForOAuth(state, popup, token);
      } catch (e) {
        try {
          popup?.close();
        } catch {
          // ignore
        }
        throw e;
      }
    },
    async logout() {
      activePollToken += 1;
      stopAllWatchers();
      client.setPendingOAuthState(null);
      try {
        await client.logoutDiscord();
      } catch {
        // On réinitialise aussi l'état local même si le serveur était temporairement injoignable
      }
      account = null;
      chat.bindUser(null);
      social = { friends: [], incoming: [], outgoing: [], search: [], error: "" };
      statusText = "Déconnecté";
      notify();
    },
    async refreshNetwork() {
      await refreshState();
    },
    trustPeer: notOnWeb,
    forgetPeer: notOnWeb,
    setAlias: notOnWeb,
    addManualAddress: notOnWeb,
    removeManualAddress: notOnWeb,
    allowFirewall: notOnWeb,
    searchUsers: (query) => client.searchUsers(query),
    async sendFriendRequest(target) {
      const msg = await client.sendFriendRequest(target);
      await loadAccountData();
      notify();
      return msg;
    },
    async answerFriendRequest(userId, accept) {
      await client.answerFriendRequest(userId, accept);
      await loadAccountData();
      notify();
    },
    async removeFriend(userId) {
      await client.removeFriend(userId);
      await loadAccountData();
      notify();
    },
    getMessages: async (conversationId) => chat.getMessages(conversationId),
    async openFriendChat(userId) {
      syncChatDirectory();
      const cid = await chat.openFriendChat(userId);
      notify();
      return cid;
    },
    async openDirectPeer(peerId) {
      syncChatDirectory();
      const cid = await chat.openDirectPeer(peerId);
      notify();
      return cid;
    },
    async createGroup(name, selectedIds) {
      syncChatDirectory();
      const cid = await chat.createGroup(name, selectedIds);
      notify();
      return cid;
    },
    async addMembers(conversationId, selectedIds) {
      syncChatDirectory();
      await chat.addMembers(conversationId, selectedIds);
      notify();
    },
    async renameGroup(conversationId, name) {
      await chat.renameGroup(conversationId, name);
      notify();
    },
    async leaveGroup(conversationId) {
      await chat.leaveGroup(conversationId);
      notify();
    },
    async sendMessage(conversationId, text, replyTo) {
      await chat.sendMessage(conversationId, text, replyTo);
      notify();
    },
    async editMessage(conversationId, messageId, text) {
      await chat.editMessage(conversationId, messageId, text);
      notify();
    },
    async deleteMessage(conversationId, messageId) {
      await chat.deleteMessage(conversationId, messageId);
      notify();
    },
    async toggleReaction(conversationId, messageId, emoji) {
      await chat.toggleReaction(conversationId, messageId, emoji);
      notify();
    },
    async pinMessage(conversationId, messageId, pin) {
      await chat.pinMessage(conversationId, messageId, pin);
      notify();
    },
    async markRead(conversationId) {
      const changed = await chat.markRead(conversationId);
      if (changed) notify();
    },
    async notifyTyping(conversationId) {
      await chat.notifyTyping(conversationId);
    },
    async attachAndSend(conversationId, text) {
      const files = await pickWebFiles();
      if (files.length === 0) return false;
      await chat.sendFiles(conversationId, files, text);
      notify();
      return true;
    },
    searchGifs: (query) => searchServerGifs(client, query),
    async sendGif(conversationId, gif) {
      const url = new URL(gif.url);
      if (url.protocol !== "https:" || !(url.hostname === "giphy.com" || url.hostname.endsWith(".giphy.com"))) throw new Error("Adresse GIF invalide.");
      const response = await fetch(url);
      if (!response.ok) throw new Error("Telechargement du GIF impossible.");
      const blob = await response.blob();
      if (blob.size > 8 * 1024 * 1024) throw new Error("Le GIF depasse 8 Mo.");
      const signature = new TextDecoder().decode(await blob.slice(0, 6).arrayBuffer());
      if (signature !== "GIF87a" && signature !== "GIF89a") throw new Error("Ce fichier n'est pas un GIF valide.");
      await chat.sendFiles(conversationId, [new File([blob], `${gif.id}.gif`, { type: "image/gif" })]);
      notify();
    },
    getUserProfile: (userId) => client.getUserProfile(userId),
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
    async setPresence(presence) {
      settings = { ...settings, presence };
      persistSettings();
      notify();
    },
    async updateSettings(patch) {
      settings = { ...settings, ...patch };
      persistSettings();
      notify();
    },
    async saveProfile(data) {
      if (account) {
        const updated = await client.updateMyProfile({
          displayName: data.pseudo !== undefined ? data.pseudo : undefined,
          bio: data.bio,
          pronouns: data.pronouns,
        });
        settings = {
          ...settings,
          bio: updated.bio,
          pronouns: updated.pronouns,
        };
        account = {
          ...account,
          displayName: updated.displayName || account.displayName,
        };
      } else {
        settings = {
          ...settings,
          bio: data.bio ?? settings.bio,
          pronouns: data.pronouns ?? settings.pronouns,
        };
      }
      persistSettings();
      syncChatDirectory();
      notify();
    },
    getMyProfile: () => client.getMyProfile(),
    async updateMyProfile(patch) {
      const updated = await client.updateMyProfile(patch);
      settings = {
        ...settings,
        bio: updated.bio,
        pronouns: updated.pronouns,
      };
      if (account) {
        account = {
          ...account,
          displayName: updated.displayName || account.displayName,
          avatarUrl: updated.avatarUrl ?? account.avatarUrl,
        };
      }
      persistSettings();
      syncChatDirectory();
      notify();
      return updated;
    },
    async pickAndUploadProfileMedia() {
      throw new Error("Utilisez l'éditeur de profil pour envoyer un média.");
    },
    async uploadProfileMediaBytes(kind, dataBase64) {
      const updated = await client.uploadProfileMediaBytes(kind, dataBase64);
      if (account) {
        account = { ...account, avatarUrl: updated.avatarUrl ?? account.avatarUrl };
      }
      syncChatDirectory();
      notify();
      return updated;
    },
    async deleteProfileMedia(kind) {
      const updated = await client.deleteProfileMedia(kind);
      if (account) {
        account = { ...account, avatarUrl: updated.avatarUrl ?? account.avatarUrl };
      }
      syncChatDirectory();
      notify();
      return updated;
    },
    chooseReceiveFolder: async () => null,
    checkUpdate: async () => {},
    downloadUpdate: async () => {},
    installUpdate: async () => {},
    async openExternalUrl(url) {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    async saveMediaFromUrl(url, suggestedName) {
      const a = document.createElement("a");
      a.href = url;
      a.download = suggestedName;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
      return suggestedName;
    },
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
