import nacl from "tweetnacl";
import type {
  AccountInfo,
  FriendDevice,
  PresenceKind,
  ProfileMediaKind,
  ProfileUpdatePatch,
  ServerProfile,
  SocialSnapshot,
  SocialUser,
  ThemeMode,
} from "./types";

const DEVICE_KEY = "mp-web-device-v1";
const SESSION_KEY = "mp-web-session-v1";
const PENDING_OAUTH_KEY = "mp-web-oauth-state-v1";
const SETTINGS_KEY = "mp-web-settings-v1";

interface StoredDevice {
  deviceId: string;
  publicKey: string;
  secretKey: string;
}

interface StoredSession {
  token: string;
  expiresAt: number;
}

export interface StoredWebSettings {
  theme: ThemeMode;
  presence: PresenceKind;
  bio: string;
  pronouns: string;
}

interface RelayInfoResponse {
  serverKey: string;
  discordOAuth?: boolean;
}

interface RawDiscordDeviceDetail {
  id: string;
  publicKey?: string;
  name?: string;
  platform?: string;
}

interface RawDiscordAccount {
  userId?: string;
  discordId?: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  devices?: string[];
  deviceDetails?: RawDiscordDeviceDetail[];
}

export class BlobUploadError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export interface RawFriendDevice {
  id: string;
  publicKey?: string;
  name?: string;
  platform?: string;
  online?: boolean;
  sameNetwork?: boolean;
}

export interface RawFriendUser {
  id: string;
  userId?: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  online?: boolean;
  relation?: "none" | "friend" | "sent" | "received" | "self";
  devices?: RawFriendDevice[];
}

export interface RawFriendsResponse {
  changed?: boolean;
  rev?: number;
  friends?: RawFriendUser[];
  incoming?: RawFriendUser[];
  outgoing?: RawFriendUser[];
  myDevices?: RawFriendDevice[];
}

export interface RawRelayMessage {
  id: number;
  from: string;
  fromKey: string;
  to?: string;
  sentMs: number;
  acked?: boolean;
  payload: string;
}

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

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function computeFingerprint(publicKey: Uint8Array): string {
  const digest = nacl.hash(publicKey);
  const hex = Array.from(digest.slice(0, 8), (b) => b.toString(16).padStart(2, "0").toUpperCase());
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 8).join("")}`;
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

export function loadOrCreateWebDevice(): {
  deviceId: string;
  publicKeyB64: string;
  secretKey: Uint8Array;
  fingerprint: string;
} {
  try {
    const raw = localStorage.getItem(DEVICE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredDevice>;
      if (parsed.deviceId && parsed.publicKey && parsed.secretKey) {
        const pub = base64ToBytes(parsed.publicKey);
        const sec = base64ToBytes(parsed.secretKey);
        if (pub.length === 32 && sec.length === 32) {
          return {
            deviceId: parsed.deviceId,
            publicKeyB64: parsed.publicKey,
            secretKey: sec,
            fingerprint: computeFingerprint(pub),
          };
        }
      }
    }
  } catch {
    // Regénère une identité locale si le stockage est corrompu
  }
  const kp = nacl.box.keyPair();
  const deviceId = `web-${randomHex(12)}`;
  const publicKeyB64 = bytesToBase64(kp.publicKey);
  const secretKeyB64 = bytesToBase64(kp.secretKey);
  try {
    const stored: StoredDevice = { deviceId, publicKey: publicKeyB64, secretKey: secretKeyB64 };
    localStorage.setItem(DEVICE_KEY, JSON.stringify(stored));
  } catch {
    // Ignore les navigateurs qui bloquent localStorage
  }
  return {
    deviceId,
    publicKeyB64,
    secretKey: kp.secretKey,
    fingerprint: computeFingerprint(kp.publicKey),
  };
}

export function loadWebSettings(): StoredWebSettings {
  let theme: ThemeMode = "dark";
  try {
    const savedTheme = localStorage.getItem("mp-theme");
    if (savedTheme === "light" || savedTheme === "dark" || savedTheme === "system") {
      theme = savedTheme;
    }
  } catch {
    // ignore
  }
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredWebSettings>;
      return {
        theme: parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system" ? parsed.theme : theme,
        presence:
          parsed.presence === "online" ||
          parsed.presence === "idle" ||
          parsed.presence === "busy" ||
          parsed.presence === "dnd" ||
          parsed.presence === "invisible"
            ? parsed.presence
            : "online",
        bio: typeof parsed.bio === "string" ? parsed.bio : "",
        pronouns: typeof parsed.pronouns === "string" ? parsed.pronouns : "",
      };
    }
  } catch {
    // ignore
  }
  return { theme, presence: "online", bio: "", pronouns: "" };
}

export function saveWebSettings(settings: StoredWebSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    localStorage.setItem("mp-theme", settings.theme);
  } catch {
    // ignore
  }
}

export class WebRelayClient {
  readonly relayUrl: string;
  readonly device: ReturnType<typeof loadOrCreateWebDevice>;
  private serverKeyB64: string | null = null;
  private sessionToken: string | null = null;
  private sessionExpiresAt = 0;

  constructor(relayUrl: string) {
    this.relayUrl = relayUrl.replace(/\/+$/, "");
    this.device = loadOrCreateWebDevice();
    this.loadStoredSession();
  }

  private loadStoredSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<StoredSession>;
      if (parsed.token && typeof parsed.expiresAt === "number" && parsed.expiresAt > Date.now() + 30_000) {
        this.sessionToken = parsed.token;
        this.sessionExpiresAt = parsed.expiresAt;
      }
    } catch {
      // ignore
    }
  }

  private saveStoredSession(token: string, expiresInSecs: number) {
    const expiresAt = Date.now() + Math.max(60, expiresInSecs - 60) * 1000;
    this.sessionToken = token;
    this.sessionExpiresAt = expiresAt;
    try {
      const data: StoredSession = { token, expiresAt };
      localStorage.setItem(SESSION_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  }

  clearStoredSession() {
    this.sessionToken = null;
    this.sessionExpiresAt = 0;
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }

  getPendingOAuthState(): string | null {
    try {
      return localStorage.getItem(PENDING_OAUTH_KEY);
    } catch {
      return null;
    }
  }

  setPendingOAuthState(state: string | null) {
    try {
      if (state) {
        localStorage.setItem(PENDING_OAUTH_KEY, state);
      } else {
        localStorage.removeItem(PENDING_OAUTH_KEY);
      }
    } catch {
      // ignore
    }
  }

  absolutizeUrl(url?: string | null): string | null {
    if (!url) return null;
    const trimmed = url.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("/")) return `${this.relayUrl}${trimmed}`;
    return trimmed;
  }

  mapAccount(raw: RawDiscordAccount): AccountInfo {
    const displayName = raw.displayName?.trim() || raw.username;
    return {
      userId: raw.userId || raw.discordId || undefined,
      discordId: raw.discordId || undefined,
      username: raw.username,
      displayName,
      avatarUrl: this.absolutizeUrl(raw.avatarUrl),
      isDiscord: true,
      devices: Array.isArray(raw.devices) ? raw.devices : [],
    };
  }

  mapProfile(raw: ServerProfile): ServerProfile {
    return {
      ...raw,
      discordAvatarUrl: this.absolutizeUrl(raw.discordAvatarUrl) ?? "",
      avatarUrl: this.absolutizeUrl(raw.avatarUrl) ?? "",
      bannerUrl: this.absolutizeUrl(raw.bannerUrl),
    };
  }

  mapSocialUser(raw: RawFriendUser): SocialUser {
    const displayName = raw.displayName?.trim() || raw.username;
    const devices: FriendDevice[] = (raw.devices ?? []).map((d) => ({
      id: d.id,
      name: d.name?.trim() || "Appareil",
      platform: d.platform?.trim() || "",
      online: Boolean(d.online),
      sameNetwork: Boolean(d.sameNetwork),
    }));
    return {
      id: raw.id,
      userId: raw.userId || undefined,
      username: raw.username,
      displayName,
      avatarUrl: this.absolutizeUrl(raw.avatarUrl) ?? "",
      initials: computeInitials(displayName),
      online: Boolean(raw.online),
      directLan: devices.some((d) => d.sameNetwork),
      relation: raw.relation ?? "none",
      devices,
    };
  }

  private async readJsonError(res: Response): Promise<string> {
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) return data.error;
    } catch {
      // ignore
    }
    return `Erreur serveur (HTTP ${res.status})`;
  }

  async checkInfo(): Promise<RelayInfoResponse> {
    const res = await fetch(`${this.relayUrl}/v1/info`);
    if (!res.ok) {
      throw new Error(await this.readJsonError(res));
    }
    const info = (await res.json()) as RelayInfoResponse;
    if (!info.serverKey) {
      throw new Error("Clé publique du relais manquante.");
    }
    this.serverKeyB64 = info.serverKey;
    return info;
  }

  async ensureSession(forceRenew = false): Promise<string> {
    if (!forceRenew && this.sessionToken && this.sessionExpiresAt > Date.now() + 30_000) {
      return this.sessionToken;
    }
    const serverKeyB64 = this.serverKeyB64 ?? (await this.checkInfo()).serverKey;
    const serverKey = base64ToBytes(serverKeyB64);

    const chalRes = await fetch(`${this.relayUrl}/v1/auth/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: this.device.deviceId }),
    });
    if (!chalRes.ok) {
      throw new Error(await this.readJsonError(chalRes));
    }
    const { challenge } = (await chalRes.json()) as { challenge: string };
    const challengeBytes = base64ToBytes(challenge);

    const encoder = new TextEncoder();
    const prefix = encoder.encode("magicplus-relais/1:");
    const devBytes = encoder.encode(this.device.deviceId);
    const plaintext = new Uint8Array(prefix.length + challengeBytes.length + devBytes.length);
    plaintext.set(prefix, 0);
    plaintext.set(challengeBytes, prefix.length);
    plaintext.set(devBytes, prefix.length + challengeBytes.length);

    const nonce = new Uint8Array(24);
    crypto.getRandomValues(nonce);
    const proof = nacl.box(plaintext, nonce, serverKey, this.device.secretKey);

    const sessRes = await fetch(`${this.relayUrl}/v1/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: this.device.deviceId,
        publicKey: this.device.publicKeyB64,
        challenge,
        nonce: bytesToBase64(nonce),
        proof: bytesToBase64(proof),
      }),
    });
    if (!sessRes.ok) {
      throw new Error(await this.readJsonError(sessRes));
    }
    const { token, expiresIn } = (await sessRes.json()) as { token: string; expiresIn: number };
    this.saveStoredSession(token, expiresIn);
    return token;
  }

  async authedFetch(path: string, init: RequestInit = {}, retryOn401 = true): Promise<Response> {
    const token = await this.ensureSession(false);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(`${this.relayUrl}${path}`, { ...init, headers });
    if (res.status === 401 && retryOn401) {
      this.clearStoredSession();
      const renewed = await this.ensureSession(true);
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set("Authorization", `Bearer ${renewed}`);
      return fetch(`${this.relayUrl}${path}`, { ...init, headers: retryHeaders });
    }
    return res;
  }

  async getLinkedAccount(): Promise<AccountInfo | null> {
    const res = await this.authedFetch("/v1/auth/discord/me");
    if (!res.ok) {
      throw new Error(await this.readJsonError(res));
    }
    const data = (await res.json()) as { linked?: boolean; account?: RawDiscordAccount };
    if (!data.linked || !data.account) return null;
    return this.mapAccount(data.account);
  }

  async startDiscordOAuth(): Promise<{ url: string; state: string }> {
    const res = await this.authedFetch("/v1/auth/discord/start", { method: "POST" });
    if (!res.ok) {
      throw new Error(await this.readJsonError(res));
    }
    return (await res.json()) as { url: string; state: string };
  }

  async pollDiscordOAuthStatus(
    state: string
  ): Promise<{ status: "pending" } | { status: "ready"; account: AccountInfo } | { status: "error"; error: string }> {
    const res = await this.authedFetch(`/v1/auth/discord/status?state=${encodeURIComponent(state)}`);
    if (res.status === 404 || res.status === 410) {
      return { status: "error", error: "Session de connexion expirée. Réessayez." };
    }
    if (!res.ok) {
      throw new Error(await this.readJsonError(res));
    }
    const data = (await res.json()) as {
      status: "pending" | "ready" | "error";
      account?: RawDiscordAccount;
      error?: string;
    };
    if (data.status === "ready" && data.account) {
      return { status: "ready", account: this.mapAccount(data.account) };
    }
    if (data.status === "error") {
      return { status: "error", error: data.error || "Connexion Discord refusée." };
    }
    return { status: "pending" };
  }

  async logoutDiscord(): Promise<void> {
    const res = await this.authedFetch("/v1/auth/discord/logout", { method: "POST" });
    if (!res.ok && res.status !== 401) {
      throw new Error(await this.readJsonError(res));
    }
  }

  async getUserProfile(userId: string): Promise<ServerProfile> {
    const res = await this.authedFetch(`/v1/users/${encodeURIComponent(userId)}/profile`);
    if (!res.ok) throw new Error(await this.readJsonError(res));
    return this.mapProfile((await res.json()) as ServerProfile);
  }

  async createBlob(size: number, readers: string[]): Promise<{ blobId: string; partBytes: number }> {
    const res = await this.authedFetch("/v1/blobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ size, readers }),
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
    const data = (await res.json()) as { blobId?: string; partBytes?: number };
    if (!data.blobId) throw new Error("Dépôt de fichier refusé.");
    return { blobId: data.blobId, partBytes: data.partBytes ?? 8 * 1024 * 1024 };
  }

  async uploadBlobPart(blobId: string, part: number, body: Uint8Array): Promise<void> {
    const res = await this.authedFetch(`/v1/blobs/${encodeURIComponent(blobId)}/parts/${part}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    });
    if (!res.ok) throw new BlobUploadError(await this.readJsonError(res), res.status);
  }

  async completeBlob(blobId: string): Promise<void> {
    const res = await this.authedFetch(`/v1/blobs/${encodeURIComponent(blobId)}/complete`, {
      method: "POST",
    });
    if (!res.ok) throw new BlobUploadError(await this.readJsonError(res), res.status);
  }

  async downloadBlob(blobId: string): Promise<Uint8Array> {
    const res = await this.authedFetch(`/v1/blobs/${encodeURIComponent(blobId)}`);
    if (!res.ok) throw new Error(await this.readJsonError(res));
    return new Uint8Array(await res.arrayBuffer());
  }

  async getMyProfile(): Promise<ServerProfile> {
    const res = await this.authedFetch("/v1/profile/me");
    if (!res.ok) throw new Error(await this.readJsonError(res));
    return this.mapProfile((await res.json()) as ServerProfile);
  }

  async updateMyProfile(patch: ProfileUpdatePatch): Promise<ServerProfile> {
    const res = await this.authedFetch("/v1/profile/me", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
    return this.mapProfile((await res.json()) as ServerProfile);
  }

  async uploadProfileMediaBytes(kind: ProfileMediaKind, dataBase64: string): Promise<ServerProfile> {
    const bytes = base64ToBytes(dataBase64);
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const res = await this.authedFetch(`/v1/profile/me/media/${encodeURIComponent(kind)}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body,
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
    return this.mapProfile((await res.json()) as ServerProfile);
  }

  async deleteProfileMedia(kind: ProfileMediaKind): Promise<ServerProfile> {
    const res = await this.authedFetch(`/v1/profile/me/media/${encodeURIComponent(kind)}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
    return this.mapProfile((await res.json()) as ServerProfile);
  }

  private lastFriendsRev: number | null = null;
  private lastRawFriends: RawFriendUser[] = [];
  private lastMyDevices: RawFriendDevice[] = [];

  getLastFriendsRev(): number | null {
    return this.lastFriendsRev;
  }

  getDirectorySnapshot(): { friends: RawFriendUser[]; myDevices: RawFriendDevice[] } {
    return { friends: this.lastRawFriends, myDevices: this.lastMyDevices };
  }

  private captureDirectory(data: RawFriendsResponse) {
    if (Array.isArray(data.friends)) {
      this.lastRawFriends = data.friends;
    }
    if (Array.isArray(data.myDevices)) {
      this.lastMyDevices = data.myDevices;
    }
  }

  private mapFriendsSnapshot(data: RawFriendsResponse): SocialSnapshot {
    this.captureDirectory(data);
    return {
      friends: (data.friends ?? []).map((u) => this.mapSocialUser(u)),
      incoming: (data.incoming ?? []).map((u) => this.mapSocialUser(u)),
      outgoing: (data.outgoing ?? []).map((u) => this.mapSocialUser(u)),
      search: [],
      error: "",
    };
  }

  async updateEndpoints(name: string, platform: string): Promise<void> {
    const res = await this.authedFetch("/v1/network/endpoints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        platform,
        ips: [],
        tcpPort: 0,
        discoveryPort: 0,
        networkSig: "",
      }),
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
  }

  async sendMessages(messages: { to: string; payload: string }[]): Promise<void> {
    for (let i = 0; i < messages.length; i += 8) {
      const chunk = messages.slice(i, i + 8);
      const res = await this.authedFetch("/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: chunk }),
      });
      if (!res.ok) throw new Error(await this.readJsonError(res));
    }
  }

  async fetchMessages(waitSeconds: number, signal?: AbortSignal): Promise<RawRelayMessage[]> {
    const params = new URLSearchParams({ after: "0", wait: String(waitSeconds) });
    const res = await this.authedFetch(`/v1/messages?${params.toString()}`, { signal });
    if (!res.ok) throw new Error(await this.readJsonError(res));
    const data = (await res.json()) as { messages?: RawRelayMessage[] };
    return Array.isArray(data.messages) ? data.messages : [];
  }

  async ackMessages(upTo: number): Promise<void> {
    const res = await this.authedFetch("/v1/messages/ack", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upTo }),
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
  }

  async fetchHistory(after: number, limit = 500): Promise<RawRelayMessage[]> {
    const params = new URLSearchParams({ after: String(after), limit: String(limit) });
    const res = await this.authedFetch(`/v1/messages/history?${params.toString()}`);
    if (!res.ok) throw new Error(await this.readJsonError(res));
    const data = (await res.json()) as { messages?: RawRelayMessage[] };
    return Array.isArray(data.messages) ? data.messages : [];
  }

  async listFriends(): Promise<SocialSnapshot> {
    const res = await this.authedFetch("/v1/friends");
    if (!res.ok) throw new Error(await this.readJsonError(res));
    const data = (await res.json()) as RawFriendsResponse;
    if (typeof data.rev === "number") {
      this.lastFriendsRev = data.rev;
    }
    return this.mapFriendsSnapshot(data);
  }

  async pollFriends(
    since: number | null,
    waitSeconds: number,
    signal?: AbortSignal
  ): Promise<
    | { kind: "changed"; snapshot: SocialSnapshot; rev: number }
    | { kind: "unchanged"; rev: number }
    | { kind: "legacy"; snapshot: SocialSnapshot }
  > {
    const params = new URLSearchParams({ wait: String(waitSeconds) });
    if (since !== null) {
      params.set("since", String(since));
    }
    const res = await this.authedFetch(`/v1/friends?${params.toString()}`, { signal });
    if (!res.ok) throw new Error(await this.readJsonError(res));
    const data = (await res.json()) as RawFriendsResponse;
    if (typeof data.rev === "number" && data.changed === false) {
      this.lastFriendsRev = data.rev;
      return { kind: "unchanged", rev: data.rev };
    }
    if (typeof data.rev === "number" && data.changed === true) {
      this.lastFriendsRev = data.rev;
      return { kind: "changed", snapshot: this.mapFriendsSnapshot(data), rev: data.rev };
    }
    return { kind: "legacy", snapshot: this.mapFriendsSnapshot(data) };
  }

  async searchUsers(query: string): Promise<SocialUser[]> {
    const res = await this.authedFetch(`/v1/users/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) throw new Error(await this.readJsonError(res));
    const data = (await res.json()) as { users?: RawFriendUser[] };
    return (data.users ?? []).map((u) => this.mapSocialUser(u));
  }

  async sendFriendRequest(target: string): Promise<string> {
    const res = await this.authedFetch("/v1/friends/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target }),
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
    const data = (await res.json()) as { status?: string; user?: RawFriendUser };
    const name = data.user?.displayName || data.user?.username || target;
    if (data.status === "accepted") return `${name} est maintenant dans vos amis.`;
    return `Demande envoyée à ${name}.`;
  }

  async answerFriendRequest(userId: string, accept: boolean): Promise<void> {
    const res = await this.authedFetch("/v1/friends/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, accept }),
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
  }

  async removeFriend(userId: string): Promise<void> {
    const res = await this.authedFetch(`/v1/friends/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error(await this.readJsonError(res));
  }
}
