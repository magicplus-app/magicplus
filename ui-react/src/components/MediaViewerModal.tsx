import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Button, Dropdown, Modal, Spinner, Tooltip } from "@heroui/react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MoreHorizontal,
  Share,
  X,
  ZoomIn,
  ZoomOut,
} from "./Icons";

export interface MediaViewerItem {
  url: string;
  title: string;
  subtitle?: string;
  fileName?: string;
  shape?: "image" | "avatar" | "banner";
}

interface MediaViewerContextValue {
  openMedia: (item: MediaViewerItem) => void;
  closeMedia: () => void;
}

const MediaViewerContext = createContext<MediaViewerContextValue | null>(null);

export function useMediaViewer(): MediaViewerContextValue {
  const ctx = useContext(MediaViewerContext);
  if (!ctx) {
    return {
      openMedia: () => {},
      closeMedia: () => {},
    };
  }
  return ctx;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

/**
 * Retourne l'URL originale du média telle que servie par notre CDN.
 */
export function resolveOriginalMediaUrl(rawUrl: string): string {
  return rawUrl.trim();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isHttpUrl(url: string): boolean {
  return url.startsWith("https://") || url.startsWith("http://");
}

function MediaViewerModal({
  item,
  onClose,
  onOpenExternalUrl,
  onCopyText,
  onSaveMedia,
  onNotify,
}: {
  item: MediaViewerItem | null;
  onClose: () => void;
  onOpenExternalUrl: (url: string) => Promise<void>;
  onCopyText: (text: string) => Promise<void>;
  onSaveMedia: (url: string, suggestedName: string) => Promise<string | null>;
  onNotify: (msg: string, variant?: "default" | "success" | "danger") => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [imgFallback, setImgFallback] = useState(false);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number } | null>(null);

  const originalUrl = useMemo(() => (item ? resolveOriginalMediaUrl(item.url) : ""), [item]);
  const displayUrl = imgFallback && item ? item.url : originalUrl;
  const canLink = isHttpUrl(originalUrl);

  useEffect(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setDragging(false);
    setDownloading(false);
    setCopied(false);
    setImgError(false);
    setImgFallback(false);
    dragRef.current = null;
  }, [item?.url]);

  const applyZoom = useCallback((next: number) => {
    const clamped = clamp(Math.round(next * 100) / 100, MIN_ZOOM, MAX_ZOOM);
    setZoom(clamped);
    if (clamped <= 1) {
      setOffset({ x: 0, y: 0 });
    }
  }, []);

  const resetView = useCallback(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  // Raccourcis clavier (zoom +, -, 0)
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        applyZoom(zoom + ZOOM_STEP);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        applyZoom(zoom - ZOOM_STEP);
      } else if (e.key === "0") {
        e.preventDefault();
        resetView();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, zoom, applyZoom, resetView]);

  // Molette / Ctrl + molette / pincement trackpad (listener non-passif pour bloquer le zoom WebView)
  useEffect(() => {
    if (!item) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY === 0) return;
      const step =
        (e.ctrlKey || e.metaKey) && Math.abs(e.deltaY) < 40
          ? -e.deltaY * 0.015
          : e.deltaY < 0
            ? ZOOM_STEP
            : -ZOOM_STEP;
      setZoom((prev) => {
        const clamped = clamp(Math.round((prev + step) * 100) / 100, MIN_ZOOM, MAX_ZOOM);
        if (clamped <= 1) {
          setOffset({ x: 0, y: 0 });
        }
        return clamped;
      });
    };
    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => window.removeEventListener("wheel", onWheel, { capture: true });
  }, [item]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLImageElement>) => {
    if (zoom <= 1 || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    setOffset({
      x: drag.origX + (e.clientX - drag.startX),
      y: drag.origY + (e.clientY - drag.startY),
    });
  };

  const endDrag = (e: ReactPointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleDownload = async () => {
    if (!item || downloading) return;
    setDownloading(true);
    try {
      const saved = await onSaveMedia(displayUrl, item.fileName || "media");
      if (saved) {
        onNotify("Média enregistré", "success");
      }
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Téléchargement impossible", "danger");
    } finally {
      setDownloading(false);
    }
  };

  const handleCopyLink = async () => {
    if (!canLink) return;
    try {
      await onCopyText(originalUrl);
      setCopied(true);
      onNotify("Lien du média copié", "success");
      window.setTimeout(() => setCopied(false), 1800);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Copie impossible", "danger");
    }
  };

  const handleOpenLink = async () => {
    if (!canLink) return;
    try {
      await onOpenExternalUrl(originalUrl);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Ouverture impossible", "danger");
    }
  };

  const handleShare = async () => {
    if (!item) return;
    if (canLink && typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: item.title,
          url: originalUrl,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
      }
    }
    if (canLink) {
      await handleCopyLink();
    } else {
      onNotify("Lien non partageable pour ce média local");
    }
  };

  const zoomPercent = Math.round(zoom * 100);

  return (
    <Modal.Backdrop
      isOpen={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="z-[100] bg-black/85 backdrop-blur-md"
    >
      <Modal.Container placement="center" className="h-screen w-screen max-w-none p-0">
        <Modal.Dialog
          aria-label={item?.title ?? "Lecteur de média"}
          className="relative flex h-full w-full max-w-none flex-col overflow-hidden rounded-none border-none bg-transparent p-0 text-white shadow-none outline-none"
        >
          {/* Barre supérieure */}
          <div className="relative z-20 flex items-center justify-between gap-3 bg-gradient-to-b from-black/75 via-black/40 to-transparent px-4 py-3.5 sm:px-5">
            <div className="min-w-0">
              <p className="truncate text-[14px] font-semibold leading-tight text-white">
                {item?.title}
              </p>
              {item?.subtitle && (
                <p className="mt-0.5 truncate text-[12px] leading-tight text-white/70">
                  {item.subtitle}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {/* Contrôles de zoom */}
              <div className="flex items-center rounded-[9px] border border-white/15 bg-black/50 p-0.5 backdrop-blur-sm">
                <Tooltip delay={250}>
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    isDisabled={zoom <= MIN_ZOOM}
                    onPress={() => applyZoom(zoom - ZOOM_STEP)}
                    aria-label="Zoom arrière"
                    className="h-7 w-7 min-w-7 rounded-[7px] text-white/85 hover:bg-white/15 hover:text-white"
                  >
                    <ZoomOut size={15} />
                  </Button>
                  <Tooltip.Content>Dézoomer (−)</Tooltip.Content>
                </Tooltip>

                <button
                  type="button"
                  onClick={resetView}
                  title="Réinitialiser le zoom (0)"
                  className="min-w-[46px] cursor-pointer rounded-[6px] px-1.5 py-1 text-center text-[12px] font-medium tabular-nums text-white/90 transition-colors hover:bg-white/15"
                >
                  {zoomPercent}%
                </button>

                <Tooltip delay={250}>
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    isDisabled={zoom >= MAX_ZOOM}
                    onPress={() => applyZoom(zoom + ZOOM_STEP)}
                    aria-label="Zoom avant"
                    className="h-7 w-7 min-w-7 rounded-[7px] text-white/85 hover:bg-white/15 hover:text-white"
                  >
                    <ZoomIn size={15} />
                  </Button>
                  <Tooltip.Content>Zoomer (+)</Tooltip.Content>
                </Tooltip>
              </div>

              {/* Télécharger */}
              <Tooltip delay={250}>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  isPending={downloading}
                  onPress={() => void handleDownload()}
                  aria-label="Télécharger"
                  className="h-8 w-8 min-w-8 rounded-[9px] border border-white/15 bg-black/50 text-white/90 backdrop-blur-sm hover:bg-white/15 hover:text-white"
                >
                  {({ isPending }) => (
                    <>
                      <span className={isPending ? "invisible flex" : "flex"}>
                        <Download size={15} />
                      </span>
                      {isPending && (
                        <Spinner size="sm" color="current" className="pointer-events-none absolute text-white" />
                      )}
                    </>
                  )}
                </Button>
                <Tooltip.Content>Télécharger</Tooltip.Content>
              </Tooltip>

              {/* Partager */}
              <Tooltip delay={250}>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  onPress={() => void handleShare()}
                  aria-label="Partager"
                  className="h-8 w-8 min-w-8 rounded-[9px] border border-white/15 bg-black/50 text-white/90 backdrop-blur-sm hover:bg-white/15 hover:text-white"
                >
                  {copied ? <Check size={15} /> : <Share size={15} />}
                </Button>
                <Tooltip.Content>{copied ? "Lien copié" : "Partager"}</Tooltip.Content>
              </Tooltip>

              {/* Menu trois petits points */}
              <Dropdown>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  aria-label="Plus d'options"
                  className="h-8 w-8 min-w-8 rounded-[9px] border border-white/15 bg-black/50 text-white/90 backdrop-blur-sm hover:bg-white/15 hover:text-white"
                >
                  <MoreHorizontal size={16} />
                </Button>
                <Dropdown.Popover placement="bottom end" className="min-w-[220px]">
                  <Dropdown.Menu
                    aria-label="Options du média"
                    onAction={(key) => {
                      if (key === "open") void handleOpenLink();
                      if (key === "copy") void handleCopyLink();
                    }}
                  >
                    <Dropdown.Item id="open" textValue="Ouvrir le lien du média" isDisabled={!canLink}>
                      <ExternalLink size={14} className="shrink-0 opacity-80" />
                      <span>Ouvrir le lien du média</span>
                    </Dropdown.Item>
                    <Dropdown.Item id="copy" textValue="Copier le lien du média" isDisabled={!canLink}>
                      <Copy size={14} className="shrink-0 opacity-80" />
                      <span>Copier le lien du média</span>
                    </Dropdown.Item>
                  </Dropdown.Menu>
                </Dropdown.Popover>
              </Dropdown>

              <div className="mx-0.5 h-5 w-px bg-white/15" />

              {/* Fermer */}
              <Tooltip delay={250}>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  onPress={onClose}
                  aria-label="Fermer le lecteur"
                  className="h-8 w-8 min-w-8 rounded-[9px] border border-white/15 bg-black/50 text-white/90 backdrop-blur-sm hover:bg-white/15 hover:text-white"
                >
                  <X size={16} />
                </Button>
                <Tooltip.Content>Fermer (Échap)</Tooltip.Content>
              </Tooltip>
            </div>
          </div>

          {/* Scène centrale */}
          <div
            className="relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden p-6 sm:p-10"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                onClose();
              }
            }}
          >
            {item && !imgError ? (
              <img
                src={displayUrl}
                alt={item.title}
                draggable={false}
                onError={() => {
                  if (!imgFallback && displayUrl !== item.url) {
                    setImgFallback(true);
                  } else {
                    setImgError(true);
                  }
                }}
                onDoubleClick={() => {
                  if (zoom > 1) {
                    resetView();
                  } else {
                    applyZoom(2);
                  }
                }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                className={`max-h-[calc(100vh-140px)] max-w-[calc(100vw-80px)] rounded-[8px] object-contain shadow-2xl ${
                  dragging ? "cursor-grabbing" : zoom > 1 ? "cursor-grab" : "cursor-zoom-in"
                } ${dragging ? "" : "transition-transform duration-150 ease-out"}`}
                style={{
                  transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${zoom})`,
                  transformOrigin: "center center",
                }}
              />
            ) : (
              <div className="rounded-[12px] border border-white/15 bg-black/60 px-6 py-4 text-center text-[13px] text-white/80">
                Impossible de charger l'image originale.
              </div>
            )}
          </div>

          {/* Pied discret */}
          <div className="pointer-events-none relative z-20 flex items-center justify-center bg-gradient-to-t from-black/65 to-transparent px-4 pb-3.5 pt-6">
            <p className="text-[11.5px] text-white/60">
              {zoom > 1
                ? "Glisser pour déplacer · Double-clic pour réinitialiser"
                : "Ctrl + molette, molette ou double-clic pour zoomer · Échap pour fermer"}
            </p>
          </div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

export function MediaViewerProvider({
  children,
  onOpenExternalUrl,
  onCopyText,
  onSaveMedia,
  onNotify,
}: {
  children: ReactNode;
  onOpenExternalUrl: (url: string) => Promise<void>;
  onCopyText: (text: string) => Promise<void>;
  onSaveMedia: (url: string, suggestedName: string) => Promise<string | null>;
  onNotify: (msg: string, variant?: "default" | "success" | "danger") => void;
}) {
  const [item, setItem] = useState<MediaViewerItem | null>(null);

  const openMedia = useCallback((next: MediaViewerItem) => {
    if (!next.url.trim()) return;
    setItem(next);
  }, []);

  const closeMedia = useCallback(() => {
    setItem(null);
  }, []);

  const value = useMemo(() => ({ openMedia, closeMedia }), [openMedia, closeMedia]);

  return (
    <MediaViewerContext.Provider value={value}>
      {children}
      <MediaViewerModal
        item={item}
        onClose={closeMedia}
        onOpenExternalUrl={onOpenExternalUrl}
        onCopyText={onCopyText}
        onSaveMedia={onSaveMedia}
        onNotify={onNotify}
      />
    </MediaViewerContext.Provider>
  );
}
