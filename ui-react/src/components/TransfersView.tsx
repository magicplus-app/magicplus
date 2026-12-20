import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Chip,
  Dropdown,
  Label,
  ListBox,
  Modal,
  ProgressBar,
  SearchField,
  Select,
  Spinner,
  Tabs,
  ToggleButton,
  ToggleButtonGroup,
} from "@heroui/react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Eye,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  FolderSearch,
  Forward,
  ImageIcon,
  LayoutGrid,
  List,
  MessageSquare,
  MoreHorizontal,
  Music,
  Play,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  X,
} from "./Icons";
import { Mascot } from "./Mascot";
import type {
  ConversationSummary,
  FileCategory,
  PeerItem,
  ReceivedFile,
  TransferItem,
} from "../lib/types";

type TransferTab = "all" | "active" | "received" | "images" | "videos" | "docs" | "other";
type SortMode = "recent" | "name" | "size";
type ViewMode = "grid" | "list";

function inferCategory(file: ReceivedFile): FileCategory {
  if (file.category) return file.category;
  const ext = file.fileName.split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico"].includes(ext)) {
    return "image";
  }
  if (["mp4", "webm", "mov", "mkv", "m4v", "ogv", "avi"].includes(ext)) return "video";
  if (["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus"].includes(ext)) return "audio";
  if (ext === "pdf") return "pdf";
  if (
    [
      "txt",
      "md",
      "json",
      "csv",
      "log",
      "rs",
      "ts",
      "tsx",
      "js",
      "jsx",
      "html",
      "css",
      "toml",
      "yaml",
      "yml",
      "xml",
      "sql",
      "sh",
      "py",
    ].includes(ext)
  ) {
    return "text";
  }
  if (["zip", "rar", "7z", "tar", "gz", "xz", "bz2"].includes(ext)) return "archive";
  return "file";
}

function getExt(file: ReceivedFile): string {
  if (file.extension) return file.extension;
  const parts = file.fileName.split(".");
  return parts.length > 1 ? (parts.pop() ?? "").toUpperCase().slice(0, 5) : "FILE";
}

function categoryIcon(cat: FileCategory, className = "h-5 w-5") {
  switch (cat) {
    case "image":
      return <ImageIcon className={className} />;
    case "video":
      return <Film className={className} />;
    case "audio":
      return <Music className={className} />;
    case "pdf":
      return <FileText className={className} />;
    case "text":
      return <FileCode2 className={className} />;
    case "archive":
      return <Archive className={className} />;
    default:
      return <FileText className={className} />;
  }
}

function bucketLabel(modifiedMs?: number): string {
  if (!modifiedMs) return "Récents";
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86_400_000;
  if (modifiedMs >= todayStart) return "Aujourd'hui";
  if (modifiedMs >= yesterdayStart) return "Hier";
  return "Plus tôt";
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Lecture du fichier impossible"));
    reader.readAsDataURL(blob);
  });
}

export function TransfersView({
  transfers,
  received,
  peers,
  conversations,
  receiveFolder,
  runtime,
  getPreviewUrl,
  onReadTextPreview,
  onSendFiles,
  onSendPaths,
  onSendClipboardFile,
  onSendToConversation,
  onSubscribeDrop,
  onCancel,
  onOpenPath,
  onRevealPath,
  onCopyText,
  onRemoveReceived,
  onNotify,
}: {
  transfers: TransferItem[];
  received: ReceivedFile[];
  peers: PeerItem[];
  conversations: ConversationSummary[];
  receiveFolder: string;
  runtime: "desktop" | "web";
  getPreviewUrl: (path: string) => string;
  onReadTextPreview: (path: string) => Promise<string>;
  onSendFiles: (peerIds?: string[]) => void;
  onSendPaths: (paths: string[], peerIds?: string[]) => Promise<void>;
  onSendClipboardFile: (name: string, base64: string, peerIds?: string[]) => Promise<void>;
  onSendToConversation: (conversationId: string, path: string) => Promise<void>;
  onSubscribeDrop: (
    handler: (paths: string[] | null, phase: "enter" | "drop" | "leave") => void
  ) => Promise<() => void>;
  onCancel: (id: string) => void;
  onOpenPath: (path: string) => void;
  onRevealPath: (path: string) => void;
  onCopyText: (text: string) => void;
  onRemoveReceived: (id: string) => void;
  onNotify: (msg: string, variant?: "default" | "success" | "danger") => void;
}) {
  const [tab, setTab] = useState<TransferTab>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortMode>("recent");
  const [view, setView] = useState<ViewMode>("grid");
  const [targetPeerId, setTargetPeerId] = useState<string>("all");
  const [dragging, setDragging] = useState(false);

  // Aperçu
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState("");

  // Repartage
  const [reshareFile, setReshareFile] = useState<ReceivedFile | null>(null);
  const [reshareTab, setReshareTab] = useState<"peers" | "chats">("peers");
  const [reshareBusy, setReshareBusy] = useState(false);

  const dragDepthRef = useRef(0);
  const targetPeerIds = targetPeerId === "all" ? undefined : [targetPeerId];
  const targetPeerIdsRef = useRef<string[] | undefined>(targetPeerIds);
  targetPeerIdsRef.current = targetPeerIds;

  const trustedPeers = useMemo(() => peers.filter((p) => p.trusted), [peers]);

  // Glisser-déposer natif Tauri (Explorateur -> fenêtre)
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;
    void onSubscribeDrop((paths, phase) => {
      if (!active) return;
      if (phase === "enter") {
        setDragging(true);
      } else if (phase === "leave") {
        setDragging(false);
      } else if (phase === "drop") {
        setDragging(false);
        if (paths && paths.length > 0) {
          void onSendPaths(paths, targetPeerIdsRef.current);
        }
      }
    }).then((fn) => {
      unsub = fn;
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [onSubscribeDrop, onSendPaths]);

  // Ctrl+V : coller des captures d'écran ou des fichiers directement sur Transferts
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      const items = Array.from(e.clipboardData?.items ?? []);
      const fileItems = items.filter((it) => it.kind === "file");

      if (fileItems.length === 0) {
        if (!inEditable) {
          const text = e.clipboardData?.getData("text/plain")?.trim();
          if (text) {
            onNotify("Utilisez l'onglet Presse-papiers pour partager du texte.");
          }
        }
        return;
      }

      e.preventDefault();
      if (runtime !== "desktop") {
        onNotify("L'envoi direct de fichiers collés est disponible sur l'application bureau.");
        return;
      }

      void (async () => {
        for (const item of fileItems) {
          const blob = item.getAsFile();
          if (!blob) continue;
          const mimeExt = blob.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
          const name = blob.name && blob.name.trim() ? blob.name : `capture.${mimeExt}`;
          try {
            const b64 = await blobToBase64(blob);
            await onSendClipboardFile(name, b64, targetPeerIdsRef.current);
          } catch (err) {
            onNotify(err instanceof Error ? err.message : "Collage impossible", "danger");
          }
        }
      })();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [onNotify, onSendClipboardFile, runtime]);

  // Filtrage + tri des fichiers reçus
  const filteredReceived = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = received.filter((f) => {
      const cat = inferCategory(f);
      if (tab === "active") return false;
      if (tab === "images" && cat !== "image") return false;
      if (tab === "videos" && cat !== "video") return false;
      if (tab === "docs" && cat !== "pdf" && cat !== "text") return false;
      if (tab === "other" && cat !== "audio" && cat !== "archive" && cat !== "file") return false;
      if (q) {
        const hay = `${f.fileName} ${f.from} ${getExt(f)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sort === "name") {
      sorted.sort((a, b) => a.fileName.localeCompare(b.fileName, "fr"));
    } else if (sort === "size") {
      sorted.sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0));
    } else {
      sorted.sort((a, b) => (b.modifiedMs ?? 0) - (a.modifiedMs ?? 0));
    }
    return sorted;
  }, [received, tab, query, sort]);

  const filteredTransfers = useMemo(() => {
    if (tab !== "all" && tab !== "active") return [];
    const q = query.trim().toLowerCase();
    return transfers.filter((t) => {
      if (!q) return true;
      return `${t.fileName} ${t.details}`.toLowerCase().includes(q);
    });
  }, [transfers, tab, query]);

  const counts = useMemo(() => {
    let images = 0;
    let videos = 0;
    let docs = 0;
    let other = 0;
    for (const f of received) {
      const cat = inferCategory(f);
      if (cat === "image") images++;
      else if (cat === "video") videos++;
      else if (cat === "pdf" || cat === "text") docs++;
      else other++;
    }
    return {
      all: transfers.length + received.length,
      active: transfers.length,
      received: received.length,
      images,
      videos,
      docs,
      other,
    };
  }, [transfers.length, received]);

  const groupedReceived = useMemo(() => {
    if (sort !== "recent") {
      return [{ label: "", items: filteredReceived }];
    }
    const groups: Array<{ label: string; items: ReceivedFile[] }> = [];
    for (const item of filteredReceived) {
      const label = bucketLabel(item.modifiedMs);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(item);
      } else {
        groups.push({ label, items: [item] });
      }
    }
    return groups;
  }, [filteredReceived, sort]);

  // Fichier actuellement en aperçu
  const previewIndex = useMemo(
    () => (previewId ? filteredReceived.findIndex((f) => f.id === previewId) : -1),
    [filteredReceived, previewId]
  );
  const previewFile =
    previewIndex >= 0
      ? filteredReceived[previewIndex]
      : received.find((f) => f.id === previewId) ?? null;

  useEffect(() => {
    if (!previewFile) {
      setTextPreview(null);
      setTextError("");
      return;
    }
    if (inferCategory(previewFile) !== "text" || previewFile.exists === false) {
      setTextPreview(null);
      setTextError("");
      return;
    }
    let cancelled = false;
    setTextLoading(true);
    setTextError("");
    void onReadTextPreview(previewFile.path)
      .then((content) => {
        if (!cancelled) setTextPreview(content);
      })
      .catch((err) => {
        if (!cancelled) setTextError(err instanceof Error ? err.message : "Lecture impossible");
      })
      .finally(() => {
        if (!cancelled) setTextLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewFile, onReadTextPreview]);

  // Navigation clavier dans l'aperçu
  useEffect(() => {
    if (!previewId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && previewIndex > 0) {
        setPreviewId(filteredReceived[previewIndex - 1].id);
      } else if (
        e.key === "ArrowRight" &&
        previewIndex >= 0 &&
        previewIndex < filteredReceived.length - 1
      ) {
        setPreviewId(filteredReceived[previewIndex + 1].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewId, previewIndex, filteredReceived]);

  const handleBrowserDragEnter = (e: React.DragEvent) => {
    if (Array.from(e.dataTransfer.types).includes("Files")) {
      e.preventDefault();
      dragDepthRef.current++;
      setDragging(true);
    }
  };
  const handleBrowserDragLeave = () => {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  };
  const handleBrowserDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    if (runtime !== "desktop") {
      onNotify("L'envoi par glisser-déposer est disponible sur l'application bureau.");
      return;
    }
    // Fallback webview HTML5 si le chemin natif n'est pas intercepté par Tauri
    void (async () => {
      for (const f of files) {
        try {
          const b64 = await blobToBase64(f);
          await onSendClipboardFile(f.name, b64, targetPeerIds);
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Envoi impossible", "danger");
        }
      }
    })();
  };

  const renderReceivedActions = (f: ReceivedFile) => (
    <Dropdown>
      <Button
        size="sm"
        isIconOnly
        variant="ghost"
        aria-label="Actions du fichier"
        className="h-7 w-7 text-[var(--mp-muted)]"
      >
        <MoreHorizontal className="h-4 w-4" />
      </Button>
      <Dropdown.Popover>
        <Dropdown.Menu
          onAction={(key) => {
            if (key === "preview") setPreviewId(f.id);
            else if (key === "reshare") {
              setReshareTab("peers");
              setReshareFile(f);
            } else if (key === "open") onOpenPath(f.path);
            else if (key === "reveal") onRevealPath(f.path);
            else if (key === "copy") onCopyText(f.path);
            else if (key === "remove") onRemoveReceived(f.id);
          }}
        >
          <Dropdown.Item id="preview" textValue="Aperçu">
            <Eye className="h-4 w-4" />
            <Label>Aperçu</Label>
          </Dropdown.Item>
          <Dropdown.Item id="reshare" textValue="Repartager">
            <Forward className="h-4 w-4" />
            <Label>Repartager</Label>
          </Dropdown.Item>
          <Dropdown.Item id="open" textValue="Ouvrir">
            <FolderOpen className="h-4 w-4" />
            <Label>Ouvrir</Label>
          </Dropdown.Item>
          <Dropdown.Item id="reveal" textValue="Afficher dans le dossier">
            <FolderSearch className="h-4 w-4" />
            <Label>Afficher dans le dossier</Label>
          </Dropdown.Item>
          <Dropdown.Item id="copy" textValue="Copier le chemin">
            <Copy className="h-4 w-4" />
            <Label>Copier le chemin</Label>
          </Dropdown.Item>
          <Dropdown.Item id="remove" textValue="Retirer de la liste" variant="danger">
            <Trash2 className="h-4 w-4" />
            <Label>Retirer de la liste</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );

  const renderGridCard = (f: ReceivedFile) => {
    const cat = inferCategory(f);
    const ext = getExt(f);
    const missing = f.exists === false;
    const url = !missing ? getPreviewUrl(f.path) : "";

    return (
      <div
        key={f.id}
        className="group flex flex-col overflow-hidden rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] transition-colors hover:border-[var(--mp-muted)]/50"
      >
        <button
          type="button"
          onClick={() => setPreviewId(f.id)}
          className="relative flex aspect-[16/10] w-full cursor-pointer items-center justify-center overflow-hidden bg-[var(--mp-rail)] text-[var(--mp-muted)]"
        >
          {cat === "image" && url ? (
            <img
              src={url}
              alt={f.fileName}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            />
          ) : cat === "video" && url ? (
            <>
              <video
                src={url}
                preload="metadata"
                muted
                className="h-full w-full object-cover opacity-85"
              />
              <span className="absolute flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-xs">
                <Play className="ml-0.5 h-4 w-4 fill-white" />
              </span>
            </>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              {categoryIcon(cat, "h-7 w-7 opacity-75")}
              <span className="text-[11px] font-semibold tracking-wide text-[var(--mp-muted)]">
                {ext}
              </span>
            </div>
          )}
          <span className="absolute left-2 top-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-xs">
            {ext}
          </span>
          {missing && (
            <span className="absolute bottom-2 left-2 rounded-md bg-[var(--mp-warning)]/90 px-1.5 py-0.5 text-[10px] font-medium text-[#1c1307]">
              Déplacé
            </span>
          )}
        </button>

        <div className="flex items-start justify-between gap-2 p-3">
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setPreviewId(f.id)}
              className="block w-full truncate text-left text-[13px] font-medium text-[var(--mp-ink)] hover:underline"
              title={f.fileName}
            >
              {f.fileName}
            </button>
            <p className="mt-0.5 truncate text-[11.5px] text-[var(--mp-muted)]">
              {f.size} · {f.from}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              size="sm"
              isIconOnly
              variant="ghost"
              aria-label="Repartager"
              onPress={() => {
                setReshareTab("peers");
                setReshareFile(f);
              }}
              className="h-7 w-7 text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
            >
              <Forward className="h-3.5 w-3.5" />
            </Button>
            {renderReceivedActions(f)}
          </div>
        </div>
      </div>
    );
  };

  const renderListRow = (f: ReceivedFile) => {
    const cat = inferCategory(f);
    const ext = getExt(f);
    const missing = f.exists === false;
    const url = !missing && cat === "image" ? getPreviewUrl(f.path) : "";

    return (
      <div
        key={f.id}
        className="flex items-center justify-between gap-4 py-2.5 transition-colors hover:bg-[var(--mp-rail)]/60"
      >
        <button
          type="button"
          onClick={() => setPreviewId(f.id)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
        >
          {url ? (
            <img
              src={url}
              alt={f.fileName}
              loading="lazy"
              className="h-10 w-10 shrink-0 rounded-lg border border-[var(--mp-hairline)] object-cover"
            />
          ) : (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-rail)] text-[var(--mp-muted)]">
              {categoryIcon(cat, "h-4 w-4")}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="truncate text-[13.5px] font-medium text-[var(--mp-ink)]">{f.fileName}</p>
              <Chip size="sm" variant="soft" color="default">
                {ext}
              </Chip>
              {missing && (
                <Chip size="sm" variant="soft" color="warning">
                  Déplacé
                </Chip>
              )}
            </div>
            <p className="truncate text-[12px] text-[var(--mp-muted)]">
              {f.size}, reçu de {f.from}
            </p>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="outline" onPress={() => setPreviewId(f.id)}>
            <Eye className="h-3.5 w-3.5" />
            Aperçu
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onPress={() => {
              setReshareTab("peers");
              setReshareFile(f);
            }}
          >
            <Forward className="h-3.5 w-3.5" />
            Repartager
          </Button>
          {renderReceivedActions(f)}
        </div>
      </div>
    );
  };

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden"
      onDragEnter={handleBrowserDragEnter}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault();
      }}
      onDragLeave={handleBrowserDragLeave}
      onDrop={handleBrowserDrop}
    >
      {/* En-tête */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--mp-hairline)] px-7 py-5">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--mp-ink)]">
            Transferts
          </h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[13px] text-[var(--mp-muted)]">
            <span className="shrink-0">Dossier de réception :</span>
            <button
              type="button"
              onClick={() => onOpenPath(receiveFolder)}
              title="Ouvrir dans l'explorateur de fichiers"
              aria-label={`Ouvrir ${receiveFolder} dans l'explorateur de fichiers`}
              className="mp-path-btn -mx-1.5 inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-[6px] border border-transparent px-1.5 py-0.5 text-left transition-colors hover:border-[var(--border-tertiary)] hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)] focus-visible:border-[var(--mp-signal)] focus-visible:outline-none"
            >
              <span className="truncate">{receiveFolder}</span>
              <FolderOpen className="mp-path-ico h-3.5 w-3.5 shrink-0" />
            </button>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {trustedPeers.length > 1 && (
            <Select
              aria-label="Destinataire par défaut"
              value={targetPeerId}
              onChange={(key) => {
                if (key !== null) setTargetPeerId(String(key));
              }}
              className="w-[210px]"
            >
              <Select.Trigger className="h-8 text-[12.5px]">
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="all" textValue="Tous les appareils associés">
                    Tous les appareils associés
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  {trustedPeers.map((p) => (
                    <ListBox.Item key={p.id} id={p.id} textValue={p.name}>
                      {p.name}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          )}
          <Button size="sm" onPress={() => onSendFiles(targetPeerIds)}>
            <Upload className="h-4 w-4" />
            Envoyer des fichiers
          </Button>
        </div>
      </header>

      {/* Corps en 2 colonnes : filtres à gauche + contenu à droite */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="mp-scroll hidden w-[216px] shrink-0 flex-col overflow-y-auto border-r border-[var(--mp-hairline)] bg-transparent px-3 py-4 md:flex">
          <p className="px-2.5 pb-2 text-[11.5px] font-medium text-[var(--mp-muted)]">
            Filtres
          </p>
          <Tabs
            orientation="vertical"
            selectedKey={tab}
            onSelectionChange={(key) => setTab(String(key) as TransferTab)}
            className="w-full"
          >
            <Tabs.ListContainer className="w-full">
              <Tabs.List aria-label="Filtrer les transferts">
                {(
                  [
                    { id: "all", label: "Tous", count: counts.all, icon: FolderOpen },
                    { id: "active", label: "En cours", count: counts.active, icon: RefreshCw },
                    { id: "received", label: "Reçus", count: counts.received, icon: ArrowDown },
                    { id: "images", label: "Images", count: counts.images, icon: ImageIcon },
                    { id: "videos", label: "Vidéos", count: counts.videos, icon: Film },
                    { id: "docs", label: "Documents", count: counts.docs, icon: FileText },
                    { id: "other", label: "Autres", count: counts.other, icon: Archive },
                  ] as const
                ).map(({ id, label, count, icon: Icon }) => (
                  <Tabs.Tab key={id} id={id}>
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-[15px] w-[15px] shrink-0" />
                      <span className="truncate">{label}</span>
                    </span>
                    <span className="text-[11.5px] tabular-nums text-[var(--mp-muted)]">
                      {count}
                    </span>
                    <Tabs.Indicator />
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </aside>

        <div className="mp-scroll min-w-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto max-w-[960px] space-y-5">
            {/* Zone de dépôt compacte + raccourci Ctrl+V */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => onSendFiles(targetPeerIds)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSendFiles(targetPeerIds);
                }
              }}
              className="flex cursor-pointer flex-wrap items-center justify-between gap-4 rounded-[10px] border border-dashed border-[var(--mp-hairline)] bg-[var(--mp-rail)]/65 px-5 py-4 transition-colors hover:border-[var(--mp-signal)]/60 hover:bg-[var(--mp-signal-soft)]/40"
            >
              <div className="flex items-center gap-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] text-[var(--mp-ink)]">
                  <Upload className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                    Glissez des fichiers ici ou cliquez pour parcourir
                  </p>
                  <p className="text-[12px] text-[var(--mp-muted)]">
                    Chiffrement de bout en bout et passage en LAN direct automatique dès que possible.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] px-2.5 py-1 text-[11.5px] text-[var(--mp-muted)]">
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span>Ctrl+V pour coller une capture</span>
              </div>
            </div>

            {/* Filtres horizontaux sur écran étroit + recherche + tri + vue */}
            <div className="flex flex-col gap-3">
              <div className="overflow-x-auto pb-1 md:hidden">
                <Tabs selectedKey={tab} onSelectionChange={(key) => setTab(String(key) as TransferTab)}>
                  <Tabs.ListContainer>
                    <Tabs.List aria-label="Filtrer les transferts">
                      <Tabs.Tab id="all">
                        Tous ({counts.all})
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="active">
                        En cours ({counts.active})
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="received">
                        Reçus ({counts.received})
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="images">
                        Images ({counts.images})
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="videos">
                        Vidéos ({counts.videos})
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="docs">
                        Documents ({counts.docs})
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="other">
                        Autres ({counts.other})
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="w-full sm:w-80">
                <SearchField
                  value={query}
                  onChange={setQuery}
                  aria-label="Rechercher un fichier"
                >
                  <SearchField.Group className="h-8 rounded-lg">
                    <SearchField.SearchIcon />
                    <SearchField.Input placeholder="Rechercher un fichier…" className="text-[13px]" />
                    <SearchField.ClearButton />
                  </SearchField.Group>
                </SearchField>
              </div>

              <div className="flex items-center gap-2">
                {/* Tri (HeroUI Tabs) */}
                <Tabs
                  selectedKey={sort}
                  onSelectionChange={(key) => setSort(String(key) as SortMode)}
                >
                  <Tabs.ListContainer>
                    <Tabs.List aria-label="Trier les fichiers">
                      <Tabs.Tab id="recent" className="h-7 px-2.5 text-[12px]">
                        Récents
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="name" className="h-7 px-2.5 text-[12px]">
                        Nom
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="size" className="h-7 px-2.5 text-[12px]">
                        Taille
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>

                {/* Mode d'affichage (HeroUI ToggleButtonGroup) */}
                <ToggleButtonGroup
                  aria-label="Mode d'affichage"
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={new Set([view])}
                  onSelectionChange={(keys) => {
                    const first = Array.from(keys)[0];
                    if (first === "grid" || first === "list") setView(first);
                  }}
                >
                  <ToggleButton
                    id="grid"
                    isIconOnly
                    size="sm"
                    aria-label="Vue grille"
                    className="h-7 w-7 min-w-7"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </ToggleButton>
                  <ToggleButton
                    id="list"
                    isIconOnly
                    size="sm"
                    aria-label="Vue liste"
                    className="h-7 w-7 min-w-7"
                  >
                    <List className="h-3.5 w-3.5" />
                  </ToggleButton>
                </ToggleButtonGroup>
              </div>
            </div>
          </div>

          <div key={tab} className="mp-tab-fade space-y-5">
            {/* Transferts actifs et récents */}
            {filteredTransfers.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-[12.5px] font-semibold text-[var(--mp-muted)]">
                En cours et récents ({filteredTransfers.length})
              </h2>
              <div className="divide-y divide-[var(--mp-hairline)] rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] px-4">
                {filteredTransfers.map((item) => (
                  <div key={item.id} className="space-y-2 py-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--mp-rail)] text-[var(--mp-muted)]">
                          {item.sending ? (
                            <ArrowUp className="h-4 w-4" />
                          ) : (
                            <ArrowDown className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[13.5px] font-medium text-[var(--mp-ink)]">
                            {item.fileName}
                          </p>
                          <p className="truncate text-[12px] text-[var(--mp-muted)]">
                            {item.state === "failed" ? item.error : item.details}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Chip
                          size="sm"
                          variant="soft"
                          color={
                            item.state === "done"
                              ? "success"
                              : item.state === "failed"
                              ? "danger"
                              : item.state === "paused"
                              ? "warning"
                              : "accent"
                          }
                        >
                          {item.state === "done"
                            ? "Terminé"
                            : item.state === "failed"
                            ? "Échec"
                            : item.state === "paused"
                            ? "En pause"
                            : `${Math.round(item.progress * 100)} %`}
                        </Chip>
                        {(item.state === "active" || item.state === "paused") && (
                          <Button
                            size="sm"
                            isIconOnly
                            variant="ghost"
                            aria-label="Annuler le transfert"
                            onPress={() => onCancel(item.id)}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                    {item.state === "active" && (
                      <ProgressBar
                        size="sm"
                        aria-label={item.fileName}
                        value={Math.round(item.progress * 100)}
                      >
                        <Label className="sr-only">{item.fileName}</Label>
                        <ProgressBar.Track>
                          <ProgressBar.Fill />
                        </ProgressBar.Track>
                      </ProgressBar>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Fichiers reçus organisés par date */}
          {tab !== "active" && filteredReceived.length > 0 && (
            <section className="space-y-5">
              {groupedReceived.map((group) => (
                <div key={group.label || "all"} className="space-y-2.5">
                  {group.label && (
                    <h2 className="text-[12.5px] font-semibold text-[var(--mp-muted)]">
                      {group.label} ({group.items.length})
                    </h2>
                  )}
                  {view === "grid" ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {group.items.map(renderGridCard)}
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--mp-hairline)] border-y border-[var(--mp-hairline)]">
                      {group.items.map(renderListRow)}
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}

          {/* État vide */}
          {filteredTransfers.length === 0 && filteredReceived.length === 0 && (
            <div className="flex flex-col items-center rounded-[10px] border border-dashed border-[var(--mp-hairline)] px-6 py-12 text-center">
              <Mascot pose={query.trim() ? "not-found" : "idle"} size={92} className="mb-2" />
              <p className="text-[14px] font-medium text-[var(--mp-ink)]">
                {query.trim()
                  ? "Aucun fichier ne correspond à votre recherche"
                  : tab === "active"
                  ? "Aucun transfert actif"
                  : tab === "all"
                  ? "Aucun transfert pour l'instant"
                  : "Aucun fichier dans cette catégorie"}
              </p>
              <p className="mx-auto mt-1 max-w-sm text-[12.5px] text-[var(--mp-muted)]">
                {query.trim()
                  ? "Essayez un autre mot-clé ou changez d'onglet."
                  : "Glissez-déposez des fichiers, collez une capture avec Ctrl+V ou envoyez un élément ci-dessus."}
              </p>
            </div>
          )}
          </div>
          </div>
        </div>
      </div>

      {/* Voile plein écran pendant le glisser-déposer */}
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center rounded-[12px] border-2 border-dashed border-[var(--mp-signal)] bg-[var(--mp-canvas)]/92 backdrop-blur-xs">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--mp-signal-soft)] text-[var(--mp-signal)]">
            <Upload className="h-6 w-6" />
          </div>
          <p className="text-[16px] font-semibold text-[var(--mp-ink)]">
            Déposez vos fichiers pour les envoyer
          </p>
          <p className="mt-1 text-[13px] text-[var(--mp-muted)]">
            {targetPeerId === "all"
              ? "Vers tous vos appareils associés (chiffrement de bout en bout)"
              : `Vers ${trustedPeers.find((p) => p.id === targetPeerId)?.name ?? "cet appareil"}`}
          </p>
        </div>
      )}

      {/* Modale d'aperçu */}
      <Modal
        isOpen={Boolean(previewFile)}
        onOpenChange={(open) => {
          if (!open) setPreviewId(null);
        }}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="w-full max-w-[900px]">
              <Modal.CloseTrigger />
              {previewFile && (
                <>
                  <Modal.Header>
                    <div className="flex min-w-0 items-center gap-2.5 pr-8">
                      <Modal.Heading className="truncate">{previewFile.fileName}</Modal.Heading>
                      <Chip size="sm" variant="soft" color="default">
                        {getExt(previewFile)}
                      </Chip>
                      <span className="shrink-0 text-[12px] text-[var(--mp-muted)]">
                        {previewFile.size} · {previewFile.from}
                      </span>
                    </div>
                  </Modal.Header>

                  <Modal.Body className="flex min-h-[340px] max-h-[65vh] items-center justify-center overflow-auto rounded-[10px] bg-[var(--mp-rail)] p-3">
                    {previewFile.exists === false ? (
                      <div className="py-12 text-center">
                        <p className="text-[14px] font-medium text-[var(--mp-ink)]">
                          Ce fichier a été déplacé ou supprimé du disque.
                        </p>
                        <p className="mt-1 text-[12px] text-[var(--mp-muted)]">{previewFile.path}</p>
                      </div>
                    ) : (
                      (() => {
                        const cat = inferCategory(previewFile);
                        const url = getPreviewUrl(previewFile.path);
                        if (cat === "image") {
                          return (
                            <img
                              src={url}
                              alt={previewFile.fileName}
                              className="max-h-[60vh] max-w-full rounded-lg object-contain"
                            />
                          );
                        }
                        if (cat === "video") {
                          return (
                            <video
                              src={url}
                              controls
                              className="max-h-[60vh] w-full rounded-lg bg-black"
                            />
                          );
                        }
                        if (cat === "audio") {
                          return (
                            <div className="flex w-full max-w-md flex-col items-center gap-4 py-8">
                              <div className="flex h-16 w-16 items-center justify-center rounded-[12px] bg-[var(--mp-canvas)] text-[var(--mp-muted)] shadow-xs">
                                <Music className="h-8 w-8" />
                              </div>
                              <audio src={url} controls className="w-full" />
                            </div>
                          );
                        }
                        if (cat === "pdf") {
                          return (
                            <iframe
                              src={url}
                              title={previewFile.fileName}
                              className="h-[60vh] w-full rounded-lg border-0 bg-white"
                            />
                          );
                        }
                        if (cat === "text") {
                          if (textLoading) {
                            return (
                              <p className="text-[13px] text-[var(--mp-muted)]">
                                Chargement de l'aperçu…
                              </p>
                            );
                          }
                          if (textError) {
                            return <p className="text-[13px] text-[var(--mp-danger-ink)]">{textError}</p>;
                          }
                          return (
                            <pre className="mp-scroll max-h-[60vh] w-full overflow-auto rounded-lg bg-[var(--mp-canvas)] p-4 text-[12px] leading-relaxed text-[var(--mp-ink)]">
                              {textPreview ?? ""}
                            </pre>
                          );
                        }
                        return (
                          <div className="flex flex-col items-center gap-3 py-12 text-center">
                            <div className="flex h-14 w-14 items-center justify-center rounded-[12px] bg-[var(--mp-canvas)] text-[var(--mp-muted)]">
                              {categoryIcon(cat, "h-7 w-7")}
                            </div>
                            <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                              Aperçu non disponible pour ce format ({getExt(previewFile)})
                            </p>
                            <Button
                              size="sm"
                              variant="outline"
                              onPress={() => onOpenPath(previewFile.path)}
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                              Ouvrir avec l'application par défaut
                            </Button>
                          </div>
                        );
                      })()
                    )}
                  </Modal.Body>

                  <Modal.Footer className="flex w-full flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        isIconOnly
                        variant="outline"
                        aria-label="Fichier précédent"
                        isDisabled={previewIndex <= 0}
                        onPress={() => setPreviewId(filteredReceived[previewIndex - 1].id)}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <Button
                        size="sm"
                        isIconOnly
                        variant="outline"
                        aria-label="Fichier suivant"
                        isDisabled={previewIndex < 0 || previewIndex >= filteredReceived.length - 1}
                        onPress={() => setPreviewId(filteredReceived[previewIndex + 1].id)}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onPress={() => onRevealPath(previewFile.path)}
                      >
                        <FolderSearch className="h-3.5 w-3.5" />
                        Dossier
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onPress={() => onOpenPath(previewFile.path)}
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Ouvrir
                      </Button>
                      <Button
                        size="sm"
                        onPress={() => {
                          setReshareTab("peers");
                          setReshareFile(previewFile);
                        }}
                      >
                        <Forward className="h-3.5 w-3.5" />
                        Repartager
                      </Button>
                    </div>
                  </Modal.Footer>
                </>
              )}
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Modale de repartage */}
      <Modal
        isOpen={Boolean(reshareFile)}
        onOpenChange={(open) => {
          if (!open) setReshareFile(null);
        }}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="sm:max-w-[440px]">
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>Repartager un fichier</Modal.Heading>
              </Modal.Header>
              {reshareFile && (
                <Modal.Body className="space-y-4">
                  <div className="flex items-center gap-3 rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-rail)] px-3 py-2.5">
                    {categoryIcon(inferCategory(reshareFile), "h-4 w-4 shrink-0 text-[var(--mp-muted)]")}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-[var(--mp-ink)]">
                        {reshareFile.fileName}
                      </p>
                      <p className="text-[11.5px] text-[var(--mp-muted)]">{reshareFile.size}</p>
                    </div>
                  </div>

                  <Tabs
                    selectedKey={reshareTab}
                    onSelectionChange={(k) => setReshareTab(k as "peers" | "chats")}
                  >
                    <Tabs.ListContainer>
                      <Tabs.List aria-label="Destination du repartage">
                        <Tabs.Tab id="peers">
                          Appareils ({trustedPeers.length})
                          <Tabs.Indicator />
                        </Tabs.Tab>
                        <Tabs.Tab id="chats">
                          Discussions ({conversations.length})
                          <Tabs.Indicator />
                        </Tabs.Tab>
                      </Tabs.List>
                    </Tabs.ListContainer>

                    <Tabs.Panel id="peers" className="pt-3">
                      <div className="space-y-1.5">
                        <Button
                          size="sm"
                          className="w-full justify-start"
                          isPending={reshareBusy}
                          onPress={async () => {
                            setReshareBusy(true);
                            try {
                              await onSendPaths([reshareFile.path], undefined);
                              setReshareFile(null);
                            } finally {
                              setReshareBusy(false);
                            }
                          }}
                        >
                          {({ isPending }) => (
                            <>
                              <span
                                className={
                                  isPending
                                    ? "invisible flex items-center gap-2"
                                    : "flex items-center gap-2"
                                }
                              >
                                <Send className="h-3.5 w-3.5" />
                                Envoyer à tous les appareils associés
                              </span>
                              {isPending && (
                                <Spinner
                                  size="sm"
                                  color="current"
                                  className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-white"
                                />
                              )}
                            </>
                          )}
                        </Button>
                        {trustedPeers.map((peer) => (
                          <button
                            key={peer.id}
                            type="button"
                            disabled={reshareBusy}
                            onClick={async () => {
                              setReshareBusy(true);
                              try {
                                await onSendPaths([reshareFile.path], [peer.id]);
                                setReshareFile(null);
                              } finally {
                                setReshareBusy(false);
                              }
                            }}
                            className="flex w-full items-center justify-between rounded-lg border border-[var(--mp-hairline)] px-3 py-2 text-left text-[13px] text-[var(--mp-ink)] transition-colors hover:bg-[var(--mp-rail)]"
                          >
                            <span className="truncate font-medium">{peer.name}</span>
                            <span className="text-[11.5px] text-[var(--mp-muted)]">
                              {peer.directLan ? "LAN direct" : peer.online ? "En ligne" : "Hors ligne"}
                            </span>
                          </button>
                        ))}
                        {trustedPeers.length === 0 && (
                          <p className="py-2 text-[12.5px] text-[var(--mp-muted)]">
                            Aucun autre appareil associé pour le moment.
                          </p>
                        )}
                      </div>
                    </Tabs.Panel>

                    <Tabs.Panel id="chats" className="pt-3">
                      {conversations.length === 0 ? (
                        <p className="py-2 text-[12.5px] text-[var(--mp-muted)]">
                          Aucune discussion ouverte pour l'instant.
                        </p>
                      ) : (
                        <div className="max-h-56 space-y-1.5 overflow-y-auto">
                          {conversations.map((conv) => (
                            <button
                              key={conv.id}
                              type="button"
                              disabled={reshareBusy}
                              onClick={async () => {
                                setReshareBusy(true);
                                try {
                                  await onSendToConversation(conv.id, reshareFile.path);
                                  setReshareFile(null);
                                } finally {
                                  setReshareBusy(false);
                                }
                              }}
                              className="flex w-full items-center gap-2.5 rounded-lg border border-[var(--mp-hairline)] px-3 py-2 text-left text-[13px] text-[var(--mp-ink)] transition-colors hover:bg-[var(--mp-rail)]"
                            >
                              <MessageSquare className="h-4 w-4 shrink-0 text-[var(--mp-muted)]" />
                              <span className="truncate font-medium">{conv.title}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </Tabs.Panel>
                  </Tabs>
                </Modal.Body>
              )}
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  );
}
