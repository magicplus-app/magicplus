import { Button, Chip } from "@heroui/react";
import { Laptop, RefreshCw, ShieldAlert, ShieldCheck, Trash2, Wifi } from "./Icons";
import type { AppSnapshot } from "../lib/types";
import { Mascot } from "./Mascot";

export function NetworkView({
  snapshot,
  busy,
  onRefresh,
  onAllowFirewall,
  onTrust,
  onForget,
  onChatPeer,
}: {
  snapshot: AppSnapshot;
  busy: boolean;
  onRefresh: () => void;
  onAllowFirewall: () => void;
  onTrust: (id: string) => void;
  onForget: (id: string) => void;
  onChatPeer: (id: string) => void;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex items-center justify-between gap-4 border-b border-[var(--mp-hairline)] px-7 py-5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--mp-ink)]">
            Réseau et appareils
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--mp-muted)]">
            La détection et l'accélération locale se mettent à jour automatiquement à chaque
            changement de réseau.
          </p>
        </div>
        <Button size="sm" variant="outline" isPending={busy} onPress={onRefresh}>
          <RefreshCw className="h-3.5 w-3.5" />
          Actualiser
        </Button>
      </header>

      <div className="mp-scroll flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-[760px] space-y-6">
          {/* État global */}
          <div className="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--mp-hairline)] bg-[var(--mp-rail)] px-5 py-4">
            <div className="flex items-center gap-3.5">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  snapshot.directLanCount > 0
                    ? "bg-[var(--mp-lan-soft)] text-[var(--mp-lan)]"
                    : "bg-[var(--mp-signal-soft)] text-[var(--mp-signal)]"
                }`}
              >
                <Wifi className="h-[18px] w-[18px]" />
              </div>
              <div>
                <p className="text-[14px] font-semibold text-[var(--mp-ink)]">
                  {snapshot.directLanCount > 0
                    ? `Accélération locale active (${snapshot.directLanCount})`
                    : snapshot.relay.connected
                    ? "Accélération locale automatique prête"
                    : "Connexion au serveur sécurisé…"}
                </p>
                <p className="text-[12.5px] text-[var(--mp-muted)]">{snapshot.networkSummary}</p>
              </div>
            </div>
            <Chip
              size="sm"
              variant="soft"
              color={
                snapshot.directLanCount > 0
                  ? "success"
                  : snapshot.relay.connected
                  ? "accent"
                  : "warning"
              }
            >
              {snapshot.directLanCount > 0
                ? "LAN direct"
                : snapshot.relay.connected
                ? "Auto"
                : "Hors ligne"}
            </Chip>
          </div>

          {/* Alerte pare-feu Windows uniquement si bloqué */}
          {snapshot.firewallBlocked && (
            <div className="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--mp-warning)]/40 bg-[var(--mp-warning-soft)] px-5 py-4">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--mp-warning-ink)]" />
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--mp-ink)]">
                    Le pare-feu Windows bloque les connexions directes
                  </p>
                  <p className="text-[12.5px] text-[var(--mp-muted)]">
                    {snapshot.firewallError ||
                      "Autorisez MagicPlus pour activer les transferts rapides sur le réseau local."}
                  </p>
                </div>
              </div>
              <Button size="sm" isPending={snapshot.firewallFixing} onPress={onAllowFirewall}>
                Autoriser
              </Button>
            </div>
          )}

          {/* Cet appareil */}
          <div>
            <h2 className="mb-2 text-[13px] font-semibold text-[var(--mp-ink)]">Cet appareil</h2>
            <div className="flex items-center justify-between border-y border-[var(--mp-hairline)] py-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--mp-rail)] text-[var(--mp-lan)]">
                  <ShieldCheck className="h-[18px] w-[18px]" />
                </div>
                <div>
                  <p className="text-[14px] font-medium text-[var(--mp-ink)]">
                    {snapshot.deviceName}
                  </p>
                  <p className="text-[12.5px] text-[var(--mp-muted)]">
                    {snapshot.devicePlatform} (chiffrement de bout en bout actif)
                  </p>
                </div>
              </div>
              <Chip size="sm" variant="soft" color="success">
                Actif
              </Chip>
            </div>
          </div>

          {/* Autres appareils */}
          <div>
            <h2 className="mb-2 text-[13px] font-semibold text-[var(--mp-ink)]">
              Autres appareils ({snapshot.peers.length})
            </h2>
            {snapshot.peers.length === 0 ? (
              <div className="flex flex-col items-center rounded-[10px] border border-dashed border-[var(--mp-hairline)] px-5 py-8 text-center">
                <Mascot pose="search" size={88} className="mb-2" />
                <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                  Aucun autre appareil détecté pour le moment
                </p>
                <p className="mt-1 text-[12.5px] text-[var(--mp-muted)]">
                  Vos amis restent joignables via le serveur chiffré et basculent automatiquement
                  en direct dès qu'ils partagent un réseau.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--mp-hairline)] border-y border-[var(--mp-hairline)]">
                {snapshot.peers.map((peer) => (
                  <div key={peer.id} className="flex items-center justify-between gap-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--mp-rail)] text-[var(--mp-muted)]">
                        <Laptop className="h-[18px] w-[18px]" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-medium text-[var(--mp-ink)]">
                          {peer.name}
                        </p>
                        <p className="truncate text-[12.5px] text-[var(--mp-muted)]">
                          {peer.platform}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Chip
                        size="sm"
                        variant="soft"
                        color={
                          peer.keyChanged
                            ? "danger"
                            : peer.directLan
                            ? "success"
                            : peer.trusted
                            ? "accent"
                            : "default"
                        }
                      >
                        {peer.keyChanged
                          ? "Clé modifiée"
                          : peer.directLan
                          ? "LAN direct"
                          : peer.trusted
                          ? "Via serveur"
                          : "Détecté"}
                      </Chip>
                      {peer.trusted ? (
                        <>
                          <Button size="sm" variant="outline" onPress={() => onChatPeer(peer.id)}>
                            Message
                          </Button>
                          <Button
                            size="sm"
                            isIconOnly
                            variant="ghost"
                            aria-label="Oublier cet appareil"
                            onPress={() => onForget(peer.id)}
                          >
                            <Trash2 className="h-4 w-4 text-[var(--mp-muted)]" />
                          </Button>
                        </>
                      ) : (
                        <Button size="sm" onPress={() => onTrust(peer.id)}>
                          Associer
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
