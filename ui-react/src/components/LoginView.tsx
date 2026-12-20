import { useEffect, useRef } from "react";
import { Button, Chip, Spinner, toast } from "@heroui/react";
import { Wifi, RefreshCw } from "./Icons";
import type { RelayStatus } from "../lib/types";
import { MagicPlusMark } from "./MagicPlusLogo";

export function LoginView({
  relay,
  busy,
  error,
  runtime,
  onLogin,
  onRetry,
}: {
  relay: RelayStatus;
  busy: boolean;
  error: string;
  runtime: "desktop" | "web";
  onLogin: () => void;
  onRetry: () => void;
}) {
  const lastErrorRef = useRef<string>("");

  useEffect(() => {
    if (!error) {
      lastErrorRef.current = "";
      return;
    }
    if (error !== lastErrorRef.current) {
      lastErrorRef.current = error;
      toast.danger("Connexion impossible", { description: error, timeout: 5000 });
    }
  }, [error]);

  return (
    <div className="flex h-full w-full items-center justify-center bg-[var(--mp-frame)] px-6">
      <div className="w-full max-w-[400px] rounded-[12px] border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] p-8 shadow-[var(--mp-dock-shadow)]">
        {/* Identité */}
        <div className="flex items-center gap-3">
          <MagicPlusMark size={40} animated={busy} />
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--mp-ink)]">
            MagicPlus
          </h1>
        </div>

        {/* État du serveur (affiché uniquement s'il n'est pas joignable) */}
        {!relay.connected && (
          <div className="mt-6 flex items-center justify-between border-y border-[var(--mp-hairline)] py-3">
            <div className="flex items-center gap-2 text-[12.5px] text-[var(--mp-muted)]">
              <span className="h-2 w-2 rounded-full bg-[var(--mp-warning)]" />
              <span>{relay.url ? "Serveur injoignable" : "Serveur non configuré"}</span>
            </div>
            <Button size="sm" variant="ghost" onPress={onRetry}>
              <RefreshCw className="h-3.5 w-3.5" />
              Réessayer
            </Button>
          </div>
        )}

        {/* Description concise */}
        <p className="mt-5 text-[13.5px] leading-[1.55] text-[var(--mp-muted)]">
          Connectez-vous en utilisant votre compte Discord afin d'accéder à cette ressource.
        </p>

        {/* Bouton principal */}
        <Button
          size="lg"
          className="mp-btn-discord mt-6 w-full font-semibold text-white"
          isDisabled={!relay.url}
          isPending={busy}
          onPress={onLogin}
        >
          {({ isPending }) => (
            <>
              <span className={isPending ? "invisible" : undefined}>Continuer avec Discord</span>
              {isPending && (
                <Spinner size="sm" color="current" className="pointer-events-none absolute text-white" />
              )}
            </>
          )}
        </Button>

        {busy && (
          <p className="mt-3 text-center text-[12px] text-[var(--mp-muted)]">
            Validez l'autorisation dans votre navigateur pour accéder à MagicPlus.
          </p>
        )}

        <div className="mt-6 flex flex-wrap gap-2">
          <Chip size="sm" variant="soft" color="success">
            <Wifi className="h-3 w-3" />
            {runtime === "desktop" ? "Accélération LAN auto" : "Version navigateur"}
          </Chip>
        </div>
      </div>
    </div>
  );
}
