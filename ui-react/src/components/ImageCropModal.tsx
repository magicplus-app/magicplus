import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { Button, Modal, Slider, Spinner, Tooltip } from "@heroui/react";
import type { ProfileMediaKind } from "../lib/types";
import { X } from "./Icons";

function RotateCcwGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 6.5A5.5 5.5 0 1 1 2.7 9.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M2.6 3.1v3.6h3.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RotateCwGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M13 6.5A5.5 5.5 0 1 0 13.3 9.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M13.4 3.1v3.6H9.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FlipHGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 2.2v11.6" stroke="currentColor" strokeWidth="1.35" strokeDasharray="2 2" strokeLinecap="round" />
      <path d="M6 4.5 2.5 8 6 11.5z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M10 4.5 13.5 8 10 11.5z" fill="currentColor" />
    </svg>
  );
}

function FlipVGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.2 8h11.6" stroke="currentColor" strokeWidth="1.35" strokeDasharray="2 2" strokeLinecap="round" />
      <path d="M4.5 6 8 2.5 11.5 6z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M4.5 10 8 13.5 11.5 10z" fill="currentColor" />
    </svg>
  );
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function blobToBase64(blob: Blob): Promise<string> {
  return arrayBufferToBase64(await blob.arrayBuffer());
}

export function ImageCropModal({
  isOpen,
  kind,
  file,
  onClose,
  onConfirm,
}: {
  isOpen: boolean;
  kind: ProfileMediaKind;
  file: File | null;
  onClose: () => void;
  onConfirm: (dataBase64: string) => Promise<void>;
}) {
  const isAvatar = kind === "avatar";
  const stageW = isAvatar ? 320 : 440;
  const stageH = isAvatar ? 320 : 176;
  const cropW = isAvatar ? 248 : 400;
  const cropH = isAvatar ? 248 : 160;
  const outW = isAvatar ? 512 : 1000;
  const outH = isAvatar ? 512 : 400;

  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [naturalSize, setNaturalSize] = useState({ w: 1, h: 1 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0); // 0, 90, 180, 270
  const [flipX, setFlipX] = useState(false);
  const [flipY, setFlipY] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const isGif = file?.type === "image/gif";

  useEffect(() => {
    if (!isOpen || !file) {
      setImgUrl(null);
      setImgEl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setImgUrl(url);
    setZoom(1);
    setRotation(0);
    setFlipX(false);
    setFlipY(false);
    setOffset({ x: 0, y: 0 });
    setError("");

    const img = new Image();
    img.onload = () => {
      setNaturalSize({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
      setImgEl(img);
    };
    img.onerror = () => {
      setError("Impossible de charger cette image.");
      setImgEl(null);
    };
    img.src = url;

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [isOpen, file]);

  const effectiveSize = useMemo(() => {
    const swapped = rotation === 90 || rotation === 270;
    return swapped
      ? { w: naturalSize.h, h: naturalSize.w }
      : { w: naturalSize.w, h: naturalSize.h };
  }, [naturalSize, rotation]);

  const baseScale = useMemo(() => {
    return Math.max(cropW / effectiveSize.w, cropH / effectiveSize.h);
  }, [cropW, cropH, effectiveSize]);

  const clampOffset = useCallback(
    (x: number, y: number, z: number) => {
      const drawnW = effectiveSize.w * baseScale * z;
      const drawnH = effectiveSize.h * baseScale * z;
      const maxX = Math.max(0, (drawnW - cropW) / 2);
      const maxY = Math.max(0, (drawnH - cropH) / 2);
      return {
        x: Math.min(maxX, Math.max(-maxX, x)),
        y: Math.min(maxY, Math.max(-maxY, y)),
      };
    },
    [effectiveSize, baseScale, cropW, cropH]
  );

  // Re-clamper l'offset dès que le zoom ou la rotation change
  useEffect(() => {
    setOffset((prev) => clampOffset(prev.x, prev.y, zoom));
  }, [zoom, rotation, clampOffset]);

  // Rendu canvas d'aperçu temps réel (miroir exact de l'export final)
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !imgEl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(stageW * dpr);
    canvas.height = Math.round(stageH * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageW, stageH);

    const cx = stageW / 2 + offset.x;
    const cy = stageH / 2 + offset.y;
    const scale = baseScale * zoom;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(flipX ? -scale : scale, flipY ? -scale : scale);
    ctx.drawImage(imgEl, -naturalSize.w / 2, -naturalSize.h / 2);
    ctx.restore();

    // Voile assombri hors zone de recadrage
    const rx = (stageW - cropW) / 2;
    const ry = (stageH - cropH) / 2;
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.58)";
    ctx.beginPath();
    ctx.rect(0, 0, stageW, stageH);
    if (isAvatar) {
      ctx.arc(stageW / 2, stageH / 2, cropW / 2, 0, Math.PI * 2, true);
    } else {
      ctx.roundRect(rx, ry, cropW, cropH, 8);
    }
    ctx.fill("evenodd");
    ctx.restore();

    // Contour net de la zone active
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (isAvatar) {
      ctx.arc(stageW / 2, stageH / 2, cropW / 2, 0, Math.PI * 2);
    } else {
      ctx.roundRect(rx, ry, cropW, cropH, 8);
    }
    ctx.stroke();

    // Grille des tiers visible uniquement pendant le glissement
    if (dragging) {
      ctx.save();
      ctx.beginPath();
      if (isAvatar) {
        ctx.arc(stageW / 2, stageH / 2, cropW / 2, 0, Math.PI * 2);
      } else {
        ctx.roundRect(rx, ry, cropW, cropH, 8);
      }
      ctx.clip();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.32)";
      ctx.lineWidth = 1;
      for (let i = 1; i <= 2; i++) {
        const x = rx + (cropW * i) / 3;
        const y = ry + (cropH * i) / 3;
        ctx.beginPath();
        ctx.moveTo(x, ry);
        ctx.lineTo(x, ry + cropH);
        ctx.moveTo(rx, y);
        ctx.lineTo(rx + cropW, y);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }, [imgEl, naturalSize, offset, zoom, rotation, flipX, flipY, dragging, baseScale, stageW, stageH, cropW, cropH, isAvatar]);

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!imgEl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    setOffset(clampOffset(drag.origX + dx, drag.origY + dy, zoom));
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignorer si déjà relâché
      }
    }
    dragRef.current = null;
    setDragging(false);
  };

  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    if (!imgEl) return;
    e.preventDefault();
    const next = Math.min(3, Math.max(1, zoom + (e.deltaY < 0 ? 0.12 : -0.12)));
    setZoom(Math.round(next * 100) / 100);
  };

  const handleReset = () => {
    setZoom(1);
    setRotation(0);
    setFlipX(false);
    setFlipY(false);
    setOffset({ x: 0, y: 0 });
  };

  const handleKeepOriginal = async () => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (file.size > 6 * 1024 * 1024) {
        throw new Error("Image trop lourde (6 Mo max).");
      }
      await onConfirm(await blobToBase64(file));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Envoi impossible.");
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!imgEl) return;
    setBusy(true);
    setError("");
    try {
      const out = document.createElement("canvas");
      out.width = outW;
      out.height = outH;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("Canvas indisponible.");

      const ratioX = outW / cropW;
      const ratioY = outH / cropH;
      const scaleX = baseScale * zoom * ratioX;
      const scaleY = baseScale * zoom * ratioY;

      ctx.fillStyle = "#111111";
      ctx.fillRect(0, 0, outW, outH);
      ctx.save();
      ctx.translate(outW / 2 + offset.x * ratioX, outH / 2 + offset.y * ratioY);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(flipX ? -scaleX : scaleX, flipY ? -scaleY : scaleY);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(imgEl, -naturalSize.w / 2, -naturalSize.h / 2);
      ctx.restore();

      const toBlob = (type: string, quality?: number) =>
        new Promise<Blob | null>((resolve) => out.toBlob(resolve, type, quality));

      let blob = await toBlob("image/png");
      if (!blob || blob.size > 5.5 * 1024 * 1024) {
        blob = await toBlob("image/jpeg", 0.92);
      }
      if (!blob || blob.size > 5.8 * 1024 * 1024) {
        blob = await toBlob("image/jpeg", 0.8);
      }
      if (!blob) throw new Error("Impossible d'exporter l'image.");

      await onConfirm(await blobToBase64(blob));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Envoi impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen && Boolean(imgUrl)} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <Modal.Backdrop className="bg-black/65 backdrop-blur-[2px]">
        <Modal.Container placement="center" size="lg" className="p-4">
          <Modal.Dialog className="mp-crop-dialog flex flex-col overflow-hidden border border-[var(--border-tertiary)] bg-[var(--mp-canvas)] text-[var(--mp-ink)] shadow-2xl">
            {/* En-tête */}
            <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-[var(--separator-secondary)] bg-[var(--mp-rail)] px-5">
              <h2 className="text-[15px] font-semibold text-[var(--mp-ink)]">
                {isAvatar ? "Ajuster l'avatar" : "Ajuster la bannière"}
              </h2>
              <button
                type="button"
                aria-label="Fermer"
                disabled={busy}
                onClick={onClose}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] text-[var(--mp-muted)] transition-colors hover:bg-[var(--mp-rail-hover)] hover:text-[var(--mp-ink)] disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </header>

            {/* Zone de recadrage */}
            <div className="flex flex-col items-center gap-4 px-5 py-5">
              <div
                className="overflow-hidden rounded-[10px] border border-[var(--border-secondary)] bg-[#080808]"
                style={{ width: stageW, height: stageH, maxWidth: "100%" }}
              >
                <canvas
                  ref={previewCanvasRef}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onWheel={onWheel}
                  style={{
                    width: stageW,
                    height: stageH,
                    maxWidth: "100%",
                    touchAction: "none",
                  }}
                  className={dragging ? "cursor-grabbing select-none" : "cursor-grab select-none"}
                />
              </div>

              {/* Curseur de zoom HeroUI */}
              <div className="w-full max-w-[440px]">
                <Slider
                  value={zoom}
                  minValue={1}
                  maxValue={3}
                  step={0.01}
                  onChange={(v) => setZoom(Array.isArray(v) ? v[0] : v)}
                  aria-label="Zoom"
                  className="w-full"
                >
                  <div className="mb-1.5 flex items-center justify-between text-[12px] text-[var(--mp-muted)]">
                    <span>Zoom</span>
                    <Slider.Output className="tabular-nums text-[var(--mp-ink)]">
                      {`${Math.round(zoom * 100)}%`}
                    </Slider.Output>
                  </div>
                  <Slider.Track>
                    <Slider.Fill />
                    <Slider.Thumb />
                  </Slider.Track>
                </Slider>
              </div>

              {/* Boutons rotation / retournement / réinitialisation */}
              <div className="flex w-full max-w-[440px] items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Tooltip delay={200}>
                    <Button
                      size="sm"
                      isIconOnly
                      variant="outline"
                      aria-label="Pivoter à gauche"
                      onPress={() => setRotation((r) => (r + 270) % 360)}
                    >
                      <RotateCcwGlyph />
                    </Button>
                    <Tooltip.Content>Pivoter -90°</Tooltip.Content>
                  </Tooltip>
                  <Tooltip delay={200}>
                    <Button
                      size="sm"
                      isIconOnly
                      variant="outline"
                      aria-label="Pivoter à droite"
                      onPress={() => setRotation((r) => (r + 90) % 360)}
                    >
                      <RotateCwGlyph />
                    </Button>
                    <Tooltip.Content>Pivoter +90°</Tooltip.Content>
                  </Tooltip>
                  <Tooltip delay={200}>
                    <Button
                      size="sm"
                      isIconOnly
                      variant={flipX ? "primary" : "outline"}
                      aria-label="Retourner horizontalement"
                      aria-pressed={flipX}
                      onPress={() => setFlipX((v) => !v)}
                    >
                      <FlipHGlyph />
                    </Button>
                    <Tooltip.Content>Miroir horizontal</Tooltip.Content>
                  </Tooltip>
                  <Tooltip delay={200}>
                    <Button
                      size="sm"
                      isIconOnly
                      variant={flipY ? "primary" : "outline"}
                      aria-label="Retourner verticalement"
                      aria-pressed={flipY}
                      onPress={() => setFlipY((v) => !v)}
                    >
                      <FlipVGlyph />
                    </Button>
                    <Tooltip.Content>Miroir vertical</Tooltip.Content>
                  </Tooltip>
                </div>

                <Button size="sm" variant="ghost" onPress={handleReset} isDisabled={busy}>
                  Réinitialiser
                </Button>
              </div>

              {error && (
                <p className="w-full max-w-[440px] text-[12px] text-[var(--mp-danger-ink)]">
                  {error}
                </p>
              )}
            </div>

            {/* Pied */}
            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--separator-secondary)] bg-[var(--mp-rail)] px-5 py-3">
              <div>
                {isGif && (
                  <Button size="sm" variant="ghost" onPress={() => void handleKeepOriginal()} isDisabled={busy}>
                    Garder l'animation
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" onPress={onClose} isDisabled={busy}>
                  Annuler
                </Button>
                <Button size="sm" variant="primary" isPending={busy} onPress={() => void handleApply()}>
                  {({ isPending }) => (
                    <>
                      <span className={isPending ? "invisible" : undefined}>Appliquer</span>
                      {isPending && (
                        <Spinner size="sm" color="current" className="pointer-events-none absolute text-white" />
                      )}
                    </>
                  )}
                </Button>
              </div>
            </footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
