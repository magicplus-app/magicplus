import { Button, Chip } from "@heroui/react";
import { ShieldCheck, Wifi, Lock, RefreshCw } from "lucide-react";
import type { RelayStatus } from "../lib/types";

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
  return (
    <div className="flex h-full w-full items-center justify-center bg-[var(--mp-rail)] px-6">
      <div className="w-full max-w-[400px] rounded-2xl border border-[var(--mp-hairline)] bg-[var(--mp-canvas)] p-8">
        {/* Identité */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--mp-signal)] text-white">
            <ShieldCheck className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--mp-ink)]">
              MagicPlus
            </h1>
            <p className="text-[12.5px] text-[var(--mp-muted)]">
              Messagerie privée et transferts directs
            </p>
          </div>
        </div>

        {/* État du serveur */}
        <div className="mt-6 flex items-center justify-between border-y border-[var(--mp-hairline)] py-3">
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--mp-muted)]">
            <span
              className={`h-2 w-2 rounded-full ${
                relay.connected ? "bg-[var(--mp-lan)]" : "bg-amber-500"
              }`}
            />
            <span>
              {relay.connected
                ? "Serveur sécurisé prêt"
                : relay.url
                ? "Serveur injoignable"
                : "Serveur non configuré"}
            </span>
          </div>
          {!relay.connected && (
            <Button size="sm" variant="ghost" onPress={onRetry}>
              <RefreshCw className="h-3.5 w-3.5" />
              Réessayer
            </Button>
          )}
        </div>

        {/* Description concise */}
        <p className="mt-5 text-[13.5px] leading-[1.55] text-[var(--mp-muted)]">
          Connectez-vous avec votre compte Discord pour retrouver vos amis, vos discussions et vos
          fichiers. Vos échanges restent chiffrés de bout en bout entre vos appareils.
        </p>

        {/* Bouton principal */}
        <Button
          size="lg"
          className="mt-6 w-full font-semibold text-white"
          style={{ backgroundColor: "#5865F2" }}
          isDisabled={busy || !relay.url}
          isPending={busy}
          onPress={onLogin}
        >
          {busy ? "En attente de validation Discord…" : "Continuer avec Discord"}
        </Button>

        {busy && (
          <p className="mt-3 text-center text-[12px] text-[var(--mp-muted)]">
            Validez l'autorisation dans votre navigateur pour accéder à MagicPlus.
          </p>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Garanties clés */}
        <div className="mt-6 flex flex-wrap gap-2">
          <Chip size="sm" variant="soft" color="default">
            <Lock className="h-3 w-3" />
            Chiffrement de bout en bout
          </Chip>
          <Chip size="sm" variant="soft" color="success">
            <Wifi className="h-3 w-3" />
            {runtime === "desktop" ? "Accélération LAN auto" : "Version navigateur"}
          </Chip>
        </div>
      </div>
    </div>
  );
}
