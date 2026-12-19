import { Button, Chip, Label, ProgressBar } from "@heroui/react";
import { ArrowDown, ArrowUp, FileText, FolderOpen, Trash2, Upload, X } from "lucide-react";
import type { ReceivedFile, TransferItem } from "../lib/types";

export function TransfersView({
  transfers,
  received,
  receiveFolder,
  onSendFiles,
  onCancel,
  onOpenPath,
  onRemoveReceived,
}: {
  transfers: TransferItem[];
  received: ReceivedFile[];
  receiveFolder: string;
  onSendFiles: () => void;
  onCancel: (id: string) => void;
  onOpenPath: (path: string) => void;
  onRemoveReceived: (id: string) => void;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex items-center justify-between gap-4 border-b border-[var(--mp-hairline)] px-7 py-5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--mp-ink)]">
            Transferts
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--mp-muted)]">
            Envoyez des fichiers chiffrés avec reprise automatique. Dossier de réception :{" "}
            {receiveFolder}.
          </p>
        </div>
        <Button size="sm" onPress={onSendFiles}>
          <Upload className="h-4 w-4" />
          Envoyer des fichiers
        </Button>
      </header>

      <div className="mp-scroll flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-[760px] space-y-8">
          <section>
            <h2 className="mb-2 text-[13px] font-semibold text-[var(--mp-ink)]">
              En cours et récents ({transfers.length})
            </h2>
            {transfers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--mp-hairline)] px-5 py-8 text-center">
                <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                  Aucun transfert actif
                </p>
                <p className="mt-1 text-[12.5px] text-[var(--mp-muted)]">
                  Les fichiers volumineux passent en direct sur le réseau local dès que possible.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--mp-hairline)] border-y border-[var(--mp-hairline)]">
                {transfers.map((item) => (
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
            )}
          </section>

          <section>
            <h2 className="mb-2 text-[13px] font-semibold text-[var(--mp-ink)]">
              Fichiers reçus ({received.length})
            </h2>
            {received.length === 0 ? (
              <p className="text-[13px] text-[var(--mp-muted)]">Aucun fichier reçu pour l'instant.</p>
            ) : (
              <div className="divide-y divide-[var(--mp-hairline)] border-y border-[var(--mp-hairline)]">
                {received.map((f) => (
                  <div key={f.id} className="flex items-center justify-between gap-4 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <FileText className="h-4 w-4 shrink-0 text-[var(--mp-muted)]" />
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-medium text-[var(--mp-ink)]">
                          {f.fileName}
                        </p>
                        <p className="truncate text-[12px] text-[var(--mp-muted)]">
                          {f.size}, reçu de {f.from}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button size="sm" variant="outline" onPress={() => onOpenPath(f.path)}>
                        <FolderOpen className="h-3.5 w-3.5" />
                        Ouvrir
                      </Button>
                      <Button
                        size="sm"
                        isIconOnly
                        variant="ghost"
                        aria-label="Retirer de la liste"
                        onPress={() => onRemoveReceived(f.id)}
                      >
                        <Trash2 className="h-4 w-4 text-[var(--mp-muted)]" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
