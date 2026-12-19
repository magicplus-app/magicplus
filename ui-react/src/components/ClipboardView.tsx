import { Button } from "@heroui/react";
import { ClipboardCopy, Send } from "./Icons";
import type { ClipboardState } from "../lib/types";
import { Mascot } from "./Mascot";

export function ClipboardView({
  clipboard,
  onSend,
  onCopy,
}: {
  clipboard: ClipboardState | null;
  onSend: () => void;
  onCopy: (text: string) => void;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex items-center justify-between gap-4 border-b border-[var(--mp-hairline)] px-7 py-5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--mp-ink)]">
            Presse-papiers
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--mp-muted)]">
            Partagez du texte chiffré instantanément entre vos appareils.
          </p>
        </div>
        <Button size="sm" onPress={onSend}>
          <Send className="h-3.5 w-3.5" />
          Envoyer le presse-papiers
        </Button>
      </header>

      <div className="mp-scroll flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-[760px] space-y-6">
          <div>
            <h2 className="mb-2 text-[13px] font-semibold text-[var(--mp-ink)]">
              Dernier texte reçu
            </h2>
            {clipboard ? (
              <div className="rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] p-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <span className="text-[12px] text-[var(--mp-muted)]">
                    Reçu de {clipboard.from}
                  </span>
                  <Button size="sm" variant="outline" onPress={() => onCopy(clipboard.text)}>
                    <ClipboardCopy className="h-3.5 w-3.5" />
                    Copier
                  </Button>
                </div>
                <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-[1.5] text-[var(--mp-ink)]">
                  {clipboard.text}
                </pre>
              </div>
            ) : (
              <div className="flex flex-col items-center rounded-[10px] border border-dashed border-[var(--mp-hairline)] px-5 py-10 text-center">
                <Mascot pose="thinking" size={92} className="mb-2" />
                <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                  Aucun texte reçu pour l'instant
                </p>
                <p className="mt-1 text-[12.5px] text-[var(--mp-muted)]">
                  Cliquez sur Envoyer le presse-papiers pour transmettre votre texte copié.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
