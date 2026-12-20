import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@heroui/react";
import { getTransport, isTauriRuntime, type MagicPlusTransport } from "./lib/transport";
import type { AppSnapshot, ChatMessage, PageId, ServerProfile, ThemeMode } from "./lib/types";
import { fallbackProfileFromAccount } from "./lib/profileAssets";
import { AppShell } from "./components/AppShell";
import { LoginView } from "./components/LoginView";
import { ChatView } from "./components/ChatView";
import { FriendsView } from "./components/FriendsView";
import { TransfersView } from "./components/TransfersView";
import { ClipboardView } from "./components/ClipboardView";
import { SettingsModal } from "./components/SettingsView";
import { ProfileEditorModal } from "./components/ProfileEditorModal";
import { MediaViewerProvider } from "./components/MediaViewerModal";
import { MagicPlusLogo } from "./components/MagicPlusLogo";

const LOADING_PHRASES = [
  "Pour votre santé, évitez de manger gras, salée, sucret, et au buffet à volonté.",
  "Tout médicament peut exposé à des risques, parlez-en à votre pharmacien",
  "Faites attention à l'espace entre le quai et le marche pied, en décendant.",
  "Attention à l'intevale entre le train et le quai",
  "Pour votre santé, mangez au moins 5 fruits et légumes par jours.",
  "Dispositif médicale",
  "Offre soumise à conditions.",
  "Voir conditions en magasin.",
  "Tous nos conseillers sont actuellement en ligne.",
  "Cet appel est susceptible d’être enregistré.",
  "Attention, sol glissant.",
  "Prière de ne pas toucher.",
  "Pour votre santé, évitez de grignoter entre les repas.",
  "Pour votre santé, pratiquez une activité physique régulière.",
  "L’abus d’alcool est dangereux pour la santé. À consommer avec modération.",
];

function getInitialLoadingPhrase(): string {
  if (!isTauriRuntime()) {
    return "Chargement de la ressource...";
  }
  if (typeof window !== "undefined") {
    const existing = (window as { __mpLoadingPhrase?: string }).__mpLoadingPhrase;
    if (existing) return existing;
    const chosen = LOADING_PHRASES[Math.floor(Math.random() * LOADING_PHRASES.length)];
    (window as { __mpLoadingPhrase?: string }).__mpLoadingPhrase = chosen;
    return chosen;
  }
  return LOADING_PHRASES[0];
}

function getInitialTheme(): ThemeMode {
  if (typeof window !== "undefined") {
    try {
      const saved = localStorage.getItem("mp-theme");
      if (saved === "light" || saved === "dark" || saved === "system") return saved;
    } catch {
      // ignore storage errors
    }
  }
  return "dark";
}

function applyDocumentTheme(mode: ThemeMode) {
  const prefersDark =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const dark = mode === "dark" || (mode === "system" && prefersDark);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.classList.toggle("light", !dark);
  root.setAttribute("data-theme", dark ? "dark" : "light");
  try {
    localStorage.setItem("mp-theme", mode);
  } catch {
    // ignore storage errors
  }
}

export function App() {
  const [transport, setTransport] = useState<MagicPlusTransport | null>(null);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [page, setPage] = useState<PageId>("chat");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileEditorOpen, setProfileEditorOpen] = useState(false);
  const [serverProfile, setServerProfile] = useState<ServerProfile | null>(null);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [localTheme, setLocalTheme] = useState<ThemeMode>(() => getInitialTheme());
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [loadingPhrase] = useState<string>(() => getInitialLoadingPhrase());
  const [minSplashDone, setMinSplashDone] = useState(false);
  const [splashGone, setSplashGone] = useState(false);
  const [socialBusy, setSocialBusy] = useState(false);
  const [netBusy, setNetBusy] = useState(false);
  const [newGroupSignal, setNewGroupSignal] = useState(0);

  const showToast = useCallback(
    (msg: string, variant: "default" | "success" | "danger" = "default") => {
      if (variant === "success") {
        toast.success(msg, { timeout: 3500 });
      } else if (variant === "danger") {
        toast.danger(msg, { timeout: 4500 });
      } else {
        toast(msg, { timeout: 3500 });
      }
    },
    []
  );

  const reloadVersion = useRef(0);
  const activeConvRef = useRef<string | null>(null);
  activeConvRef.current = activeConvId;

  const reload = useCallback(async (tr: MagicPlusTransport, convId: string | null) => {
    const version = ++reloadVersion.current;
    const snap = await tr.getSnapshot();
    if (version !== reloadVersion.current) return;
    setSnapshot(snap);
    setLocalTheme(snap.settings.theme);
    applyDocumentTheme(snap.settings.theme);
    const requested = convId ?? activeConvRef.current ?? snap.conversations[0]?.id ?? null;
    const chosen =
      requested && snap.conversations.some((c) => c.id === requested)
        ? requested
        : snap.conversations[0]?.id ?? null;
    if (chosen) {
      activeConvRef.current = chosen;
      setActiveConvId(chosen);
      try {
        const list = await tr.getMessages(chosen);
        if (version !== reloadVersion.current || (activeConvRef.current && activeConvRef.current !== chosen)) return;
        setMessages(list);
        void tr.markRead(chosen);
      } catch {
        if (version === reloadVersion.current) setMessages([]);
      }
    } else {
      setActiveConvId(null);
      setMessages([]);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    let unsub: (() => void) | undefined;
    (async () => {
      const tr = await getTransport();
      if (!mounted) return;
      setTransport(tr);
      await reload(tr, null);
      unsub = await tr.subscribe(() => {
        void reload(tr, activeConvRef.current);
      });
    })();
    return () => {
      mounted = false;
      unsub?.();
    };
  }, [reload]);

  useEffect(() => {
    const bootStart =
      typeof window !== "undefined"
        ? (window as { __mpBootStart?: number }).__mpBootStart ?? Date.now()
        : Date.now();
    const minMs = 1700;
    const wait = Math.max(0, minMs - (Date.now() - bootStart));
    const timer = window.setTimeout(() => setMinSplashDone(true), wait);
    return () => window.clearTimeout(timer);
  }, []);

  const appReady = Boolean(snapshot && transport);
  const showSplash = !appReady || !minSplashDone;

  useEffect(() => {
    if (showSplash) return;
    const timer = window.setTimeout(() => setSplashGone(true), 320);
    return () => window.clearTimeout(timer);
  }, [showSplash]);

  useEffect(() => {
    applyDocumentTheme(localTheme);
  }, [localTheme]);

  useEffect(() => {
    if (!transport || !snapshot?.account?.isDiscord) {
      setServerProfile(null);
      return;
    }
    let cancelled = false;
    void transport
      .getMyProfile()
      .then((prof) => {
        if (!cancelled) setServerProfile(prof);
      })
      .catch(() => {
        // Relais non encore redéployé ou hors ligne : repli silencieux sur account
      });
    return () => {
      cancelled = true;
    };
  }, [transport, snapshot?.account?.userId, snapshot?.account?.username, snapshot?.account?.displayName, snapshot?.account?.avatarUrl, snapshot?.settings.bio, snapshot?.settings.pronouns, snapshot?.social, snapshot?.account?.isDiscord]);

  useEffect(() => {
    if (!transport || !activeConvId) return;
    let cancelled = false;
    void (async () => {
      const list = await transport.getMessages(activeConvId);
      if (!cancelled) {
        setMessages(list);
        await transport.markRead(activeConvId);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transport, activeConvId]);

  const renderSplash = () =>
    splashGone ? null : (
      <div
        aria-label="Chargement de MagicPlus"
        className={`fixed inset-0 z-[100] flex h-full w-full flex-col items-center justify-center gap-[18px] bg-[var(--mp-canvas)] p-6 text-[var(--mp-ink)] transition-opacity duration-300 ${
          showSplash ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <MagicPlusLogo animated size={52} />
        <p className="max-w-[420px] text-center text-[12.5px] leading-relaxed text-[var(--mp-muted)]">
          {loadingPhrase}
        </p>
      </div>
    );

  if (!snapshot || !transport) {
    return renderSplash();
  }

  const handleLogin = async () => {
    setAuthBusy(true);
    setAuthError("");
    try {
      await transport.loginWithDiscord();
      await reload(transport, null);
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : "Connexion impossible");
    } finally {
      setAuthBusy(false);
    }
  };

  if (!snapshot.account) {
    return (
      <>
        <LoginView
          relay={snapshot.relay}
          busy={authBusy}
          error={authError}
          runtime={snapshot.runtime}
          onLogin={() => void handleLogin()}
          onRetry={() => void transport.refreshNetwork().then(() => reload(transport, null))}
        />
        {renderSplash()}
      </>
    );
  }

  const runAction = async (fn: () => Promise<void>, successMsg?: string) => {
    try {
      await fn();
      if (successMsg) showToast(successMsg, "success");
      await reload(transport, activeConvRef.current);
      return true;
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Action impossible", "danger");
      return false;
    }
  };

  const openProfileEditor = () => {
    setProfileEditorOpen(true);
    if (snapshot.account?.isDiscord) {
      void transport
        .getMyProfile()
        .then((prof) => setServerProfile(prof))
        .catch(() => {});
    }
  };

  return (
    <MediaViewerProvider
      onOpenExternalUrl={(url) => transport.openExternalUrl(url)}
      onCopyText={(text) => transport.copyText(text)}
      onSaveMedia={(url, name) => transport.saveMediaFromUrl(url, name)}
      onNotify={showToast}
    >
    <AppShell
      page={page}
      onNavigate={setPage}
      settingsOpen={settingsOpen}
      onOpenSettings={() => setSettingsOpen(true)}
      onOpenProfileEditor={openProfileEditor}
      unreadChat={snapshot.chatUnread}
      pendingFriends={snapshot.social.incoming.length}
      directLanCount={snapshot.directLanCount}
      relayConnected={snapshot.relay.connected}
      account={snapshot.account}
      serverProfile={serverProfile}
      bio={snapshot.settings.bio}
      presence={snapshot.settings.presence}
      onPresenceChange={(p) => void runAction(() => transport.setPresence(p))}
      onCopyHandle={() =>
        void runAction(
          () => transport.copyText(`@${snapshot.account?.username ?? ""}`),
          "Pseudo copié"
        )
      }
      onLogout={() => void runAction(() => transport.logout())}
    >
      {page === "chat" && (
        <ChatView
          conversations={snapshot.conversations}
          friends={snapshot.social.friends}
          activeId={activeConvId}
          messages={messages}
          getFilePreviewUrl={transport.getFilePreviewUrl}
          searchGifs={transport.searchGifs}
          sendGif={transport.sendGif}
          onSelect={(id) => {
            activeConvRef.current = id;
            ++reloadVersion.current;
            setMessages([]);
            setActiveConvId(id);
          }}
          onSend={async (cid, text, replyTo) => {
            return runAction(() => transport.sendMessage(cid, text, replyTo));
          }}
          onAttach={async (cid, text) => {
            try {
              const sent = await transport.attachAndSend(cid, text);
              if (sent) await reload(transport, activeConvRef.current);
              return sent;
            } catch (e) {
              showToast(e instanceof Error ? e.message : "Envoi impossible", "danger");
              return false;
            }
          }}
          onEdit={async (cid, mid, text) => {
            return runAction(() => transport.editMessage(cid, mid, text));
          }}
          onDelete={async (cid, mid) => {
            await runAction(() => transport.deleteMessage(cid, mid));
          }}
          onReact={async (cid, mid, emoji) => {
            await runAction(() => transport.toggleReaction(cid, mid, emoji));
          }}
          onPin={async (cid, mid, pin) => {
            await runAction(() => transport.pinMessage(cid, mid, pin));
          }}
          onOpenFriend={async (uid) => {
            const cid = await transport.openFriendChat(uid);
            setActiveConvId(cid);
            setPage("chat");
            await reload(transport, cid);
          }}
          onCreateGroup={async (name, friendIds) => {
            const cid = await transport.createGroup(name, friendIds);
            setActiveConvId(cid);
            setPage("chat");
            await reload(transport, cid);
          }}
          onAddMembers={async (cid, friendIds) => {
            await runAction(() => transport.addMembers(cid, friendIds), "Membres ajoutés");
          }}
          onRenameGroup={async (cid, name) => {
            await runAction(() => transport.renameGroup(cid, name), "Groupe renommé");
          }}
          onLeaveGroup={async (cid) => {
            await runAction(() => transport.leaveGroup(cid), "Groupe quitté");
            setActiveConvId(null);
          }}
          onTyping={(cid) => {
            void transport.notifyTyping(cid);
          }}
          onOpenProfile={async (userId) => {
            try {
              return await transport.getUserProfile(userId);
            } catch (e) {
              showToast(e instanceof Error ? e.message : "Profil introuvable", "danger");
              return null;
            }
          }}
          openNewGroupSignal={newGroupSignal}
          onConsumeNewGroupSignal={() => setNewGroupSignal(0)}
          onGoToFriends={() => setPage("friends")}
        />
      )}

      {page === "friends" && (
        <FriendsView
          social={snapshot.social}
          busy={socialBusy}
          onAdd={async (target) => {
            setSocialBusy(true);
            try {
              const msg = await transport.sendFriendRequest(target);
              showToast(msg, "success");
              await reload(transport, activeConvId);
              return msg;
            } finally {
              setSocialBusy(false);
            }
          }}
          onAnswer={(uid, accept) =>
            void runAction(
              () => transport.answerFriendRequest(uid, accept),
              accept ? "Demande acceptée" : "Demande retirée"
            )
          }
          onRemove={(uid) => void runAction(() => transport.removeFriend(uid), "Ami retiré")}
          onMessage={(uid) => {
            void transport
              .openFriendChat(uid)
              .then((cid) => {
                setActiveConvId(cid);
                setPage("chat");
                return reload(transport, cid);
              })
              .catch((e) =>
                showToast(e instanceof Error ? e.message : "Ouverture impossible", "danger")
              );
          }}
          onNewGroup={() => {
            setPage("chat");
            setNewGroupSignal((n) => n + 1);
          }}
        />
      )}

      {page === "transfers" && (
        <TransfersView
          transfers={snapshot.transfers}
          received={snapshot.received}
          peers={snapshot.peers}
          conversations={snapshot.conversations}
          receiveFolder={snapshot.settings.receiveFolder}
          runtime={snapshot.runtime}
          getPreviewUrl={(p) => transport.getFilePreviewUrl(p)}
          onReadTextPreview={(p) => transport.readTextPreview(p)}
          onSendFiles={(peerIds) => void runAction(() => transport.pickAndSendFiles(peerIds))}
          onSendPaths={async (paths, peerIds) => {
            await runAction(async () => {
              const count = await transport.sendPaths(paths, peerIds);
              showToast(count > 1 ? `${count} fichiers envoyés` : "Fichier envoyé", "success");
            });
          }}
          onSendClipboardFile={async (name, b64, peerIds) => {
            await runAction(async () => {
              await transport.sendClipboardFile(name, b64, peerIds);
              showToast(`${name} envoyé`, "success");
            });
          }}
          onSendToConversation={async (cid, path) => {
            await runAction(
              () => transport.sendFileToConversation(cid, path),
              "Fichier partagé dans la discussion"
            );
          }}
          onSubscribeDrop={(handler) => transport.onFileDrop(handler)}
          onCancel={(id) => void runAction(() => transport.cancelTransfer(id))}
          onOpenPath={(p) => void runAction(() => transport.openPath(p))}
          onRevealPath={(p) => void runAction(() => transport.revealPath(p))}
          onCopyText={(t) => void runAction(() => transport.copyText(t), "Chemin copié")}
          onRemoveReceived={(id) => void runAction(() => transport.removeReceived(id))}
          onNotify={showToast}
        />
      )}

      {page === "clipboard" && (
        <ClipboardView
          clipboard={snapshot.clipboard}
          onSend={() => void runAction(() => transport.sendClipboard(), "Presse-papiers envoyé")}
          onCopy={(text) => void runAction(() => transport.copyText(text), "Copié")}
        />
      )}

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onEditProfile={() => {
          setSettingsOpen(false);
          openProfileEditor();
        }}
        snapshot={snapshot}
        onSaveProfile={async (data) => {
          await runAction(() => transport.saveProfile(data));
        }}
        onUpdateSettings={async (patch) => {
          if (patch.theme) setLocalTheme(patch.theme);
          await runAction(() => transport.updateSettings(patch));
        }}
        onChooseFolder={async () => {
          const folder = await transport.chooseReceiveFolder();
          if (folder) await reload(transport, activeConvId);
        }}
        onAddManual={(addr) => void runAction(() => transport.addManualAddress(addr))}
        onRemoveManual={(addr) => void runAction(() => transport.removeManualAddress(addr))}
        onCopyText={(text, label) =>
          void runAction(() => transport.copyText(text), label ?? "Copié")
        }
        netBusy={netBusy}
        onRefreshNetwork={() => {
          setNetBusy(true);
          void transport
            .refreshNetwork()
            .then(() => {
              showToast("Réseau actualisé", "success");
              return reload(transport, activeConvId);
            })
            .catch((e) => showToast(e instanceof Error ? e.message : "Erreur réseau", "danger"))
            .finally(() => setNetBusy(false));
        }}
        onAllowFirewall={() => void runAction(() => transport.allowFirewall())}
        onTrustPeer={(id) => void runAction(() => transport.trustPeer(id), "Appareil associé")}
        onForgetPeer={(id) => void runAction(() => transport.forgetPeer(id), "Appareil oublié")}
        onChatPeer={(id) => {
          void transport
            .openDirectPeer(id)
            .then((cid) => {
              setSettingsOpen(false);
              setActiveConvId(cid);
              setPage("chat");
              return reload(transport, cid);
            })
            .catch((e) =>
              showToast(e instanceof Error ? e.message : "Ouverture impossible", "danger")
            );
        }}
        onLogout={async () => {
          await runAction(() => transport.logout());
        }}
        onCheckUpdate={() => void runAction(() => transport.checkUpdate())}
        onDownloadUpdate={() => void runAction(() => transport.downloadUpdate())}
        onInstallUpdate={() => void runAction(() => transport.installUpdate())}
      />

      <ProfileEditorModal
        isOpen={profileEditorOpen}
        onClose={() => setProfileEditorOpen(false)}
        account={snapshot.account}
        profile={
          serverProfile ??
          fallbackProfileFromAccount(
            snapshot.account,
            snapshot.settings.bio,
            snapshot.settings.pronouns
          )
        }
        initials={(snapshot.account.displayName || snapshot.account.username)
          .split(/\s+/)
          .map((p) => p[0] ?? "")
          .join("")
          .slice(0, 2)}
        presence={snapshot.settings.presence}
        onSave={async (patch) => {
          const updated = await transport.updateMyProfile(patch);
          setServerProfile(updated);
          showToast("Profil enregistré sur le serveur", "success");
          await reload(transport, activeConvId);
        }}
        onUploadMediaBytes={async (kind, dataBase64) => {
          const updated = await transport.uploadProfileMediaBytes(kind, dataBase64);
          setServerProfile(updated);
          showToast(
            kind === "avatar" ? "Avatar envoyé sur le serveur" : "Bannière envoyée sur le serveur",
            "success"
          );
          await reload(transport, activeConvId);
          return updated;
        }}
        onDeleteMedia={async (kind) => {
          const updated = await transport.deleteProfileMedia(kind);
          setServerProfile(updated);
          showToast(kind === "avatar" ? "Avatar Discord restauré" : "Bannière retirée", "success");
          await reload(transport, activeConvId);
          return updated;
        }}
      />
    </AppShell>
    {renderSplash()}
    </MediaViewerProvider>
  );
}
