import { useState } from "react";
import { Button, Chip, Disclosure, Input, Label, Separator, Switch, TextField } from "@heroui/react";
import { LogOut, FolderOpen } from "lucide-react";
import type { AppSettings, AppSnapshot, ThemeMode } from "../lib/types";
import { AvatarWithStatus } from "./AvatarWithStatus";

export function SettingsView({
  snapshot,
  onSaveProfile,
  onUpdateSettings,
  onChooseFolder,
  onAddManual,
  onRemoveManual,
  onLogout,
}: {
  snapshot: AppSnapshot;
  onSaveProfile: (data: { deviceName?: string; pseudo?: string; bio?: string }) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onChooseFolder: () => Promise<void>;
  onAddManual: (addr: string) => void;
  onRemoveManual: (addr: string) => void;
  onLogout: () => Promise<void>;
}) {
  const [deviceName, setDeviceName] = useState(snapshot.settings.deviceName);
  const [pseudo, setPseudo] = useState(snapshot.settings.pseudo);
  const [saved, setSaved] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const account = snapshot.account;
  const initials = (account?.displayName || account?.username || "?")
    .split(/\s+/)
    .map((p) => p[0] ?? "")
    .join("")
    .slice(0, 2);

  const themes: Array<{ id: ThemeMode; label: string }> = [
    { id: "light", label: "Clair" },
    { id: "dark", label: "Sombre" },
    { id: "system", label: "Système" },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="border-b border-[var(--mp-hairline)] px-7 py-5">
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--mp-ink)]">
          Paramètres
        </h1>
        <p className="mt-0.5 text-[13px] text-[var(--mp-muted)]">
          Compte, apparence, notifications et stockage local.
        </p>
      </header>

      <div className="mp-scroll flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-[680px] space-y-8">
          {/* Compte */}
          {account && (
            <section className="space-y-4">
              <h2 className="text-[14px] font-semibold text-[var(--mp-ink)]">Compte</h2>
              <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--mp-hairline)] bg-[var(--mp-rail)] p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <AvatarWithStatus
                    name={account.displayName || account.username}
                    initials={initials}
                    src={account.avatarUrl}
                    size="md"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold text-[var(--mp-ink)]">
                      {account.displayName || account.username}
                    </p>
                    <p className="truncate text-[12.5px] text-[var(--mp-muted)]">
                      @{account.username} {account.isDiscord ? "(compte Discord)" : ""}
                    </p>
                  </div>
                </div>
                <Button size="sm" variant="danger-soft" onPress={() => void onLogout()}>
                  <LogOut className="h-3.5 w-3.5" />
                  Déconnecter
                </Button>
              </div>
            </section>
          )}

          <Separator />

          {/* Profil appareil */}
          <section className="space-y-4">
            <h2 className="text-[14px] font-semibold text-[var(--mp-ink)]">Identité</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField value={deviceName} onChange={setDeviceName} name="device-name">
                <Label>Nom de cet appareil</Label>
                <Input />
              </TextField>
              <TextField value={pseudo} onChange={setPseudo} name="pseudo">
                <Label>Pseudo affiché</Label>
                <Input placeholder="Optionnel" />
              </TextField>
            </div>
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                variant="outline"
                onPress={async () => {
                  await onSaveProfile({ deviceName, pseudo });
                  setSaved(true);
                  setTimeout(() => setSaved(false), 2000);
                }}
              >
                Enregistrer
              </Button>
              {saved && <span className="text-[12.5px] text-[var(--mp-lan)]">Enregistré</span>}
            </div>
          </section>

          <Separator />

          {/* Apparence */}
          <section className="space-y-3">
            <h2 className="text-[14px] font-semibold text-[var(--mp-ink)]">Apparence</h2>
            <div className="inline-flex rounded-lg border border-[var(--mp-hairline)] bg-[var(--mp-rail)] p-1">
              {themes.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void onUpdateSettings({ theme: t.id })}
                  className={`rounded-md px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                    snapshot.settings.theme === t.id
                      ? "bg-[var(--mp-canvas)] text-[var(--mp-ink)] shadow-xs"
                      : "text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </section>

          <Separator />

          {/* Préférences */}
          <section className="space-y-4">
            <h2 className="text-[14px] font-semibold text-[var(--mp-ink)]">Préférences</h2>

            <Switch
              isSelected={snapshot.settings.notifDirect}
              onChange={(checked) => void onUpdateSettings({ notifDirect: checked })}
            >
              <Switch.Content>
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                Notifications pour les messages privés
              </Switch.Content>
            </Switch>

            <Switch
              isSelected={snapshot.settings.notifPreview}
              onChange={(checked) => void onUpdateSettings({ notifPreview: checked })}
            >
              <Switch.Content>
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                Afficher l'aperçu du message dans les notifications
              </Switch.Content>
            </Switch>

            <Switch
              isSelected={snapshot.settings.autoCopyReceived}
              onChange={(checked) => void onUpdateSettings({ autoCopyReceived: checked })}
            >
              <Switch.Content>
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                Copier automatiquement le texte reçu dans le presse-papiers
              </Switch.Content>
            </Switch>

            <div className="flex items-center justify-between gap-4 pt-2">
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium text-[var(--mp-ink)]">
                  Dossier des fichiers reçus
                </p>
                <p className="truncate text-[12.5px] text-[var(--mp-muted)]">
                  {snapshot.settings.receiveFolder}
                </p>
              </div>
              <Button size="sm" variant="outline" onPress={() => void onChooseFolder()}>
                <FolderOpen className="h-3.5 w-3.5" />
                Choisir
              </Button>
            </div>
          </section>

          <Separator />

          {/* Réseau avancé (déplacé depuis Réseau et appareils) */}
          <section className="space-y-3">
            <h2 className="text-[14px] font-semibold text-[var(--mp-ink)]">Réseau avancé</h2>
            <Disclosure isExpanded={advancedOpen} onExpandedChange={setAdvancedOpen}>
              <Disclosure.Heading>
                <Button slot="trigger" size="sm" variant="outline">
                  Options réseau avancées
                  <Disclosure.Indicator />
                </Button>
              </Disclosure.Heading>
              <Disclosure.Content>
                <Disclosure.Body className="mt-3 space-y-4 rounded-xl border border-[var(--mp-hairline)] bg-[var(--mp-rail)] p-4">
                  <p className="text-[12.5px] text-[var(--mp-muted)]">
                    MagicPlus échange déjà les adresses locales automatiquement avec vos amis.
                    Utilisez ce champ uniquement sur un réseau très restreint.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!manualInput.trim()) return;
                      onAddManual(manualInput.trim());
                      setManualInput("");
                    }}
                    className="flex items-center gap-2"
                  >
                    <Input
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      placeholder="ex. 192.168.1.20"
                      className="max-w-xs"
                    />
                    <Button type="submit" size="sm" variant="outline">
                      Ajouter
                    </Button>
                  </form>
                  {snapshot.manualAddresses.length > 0 && (
                    <div className="divide-y divide-[var(--mp-hairline)] pt-1">
                      {snapshot.manualAddresses.map((m) => (
                        <div key={m.address} className="flex items-center justify-between py-2">
                          <div>
                            <p className="text-[13px] font-medium text-[var(--mp-ink)]">
                              {m.address}
                            </p>
                            <p className="text-[12px] text-[var(--mp-muted)]">{m.status}</p>
                          </div>
                          <Button size="sm" variant="ghost" onPress={() => onRemoveManual(m.address)}>
                            Retirer
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                  {snapshot.localAddresses.length > 0 && (
                    <div className="border-t border-[var(--mp-hairline)] pt-3">
                      <p className="mb-1.5 text-[12px] font-medium text-[var(--mp-muted)]">
                        Adresses locales de cet appareil
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {snapshot.localAddresses.map((ip) => (
                          <Chip key={ip} size="sm" variant="soft" color="default">
                            {ip}
                          </Chip>
                        ))}
                      </div>
                    </div>
                  )}
                </Disclosure.Body>
              </Disclosure.Content>
            </Disclosure>
          </section>

          <Separator />

          {/* À propos */}
          <section className="space-y-1.5 text-[12.5px] text-[var(--mp-muted)]">
            <p className="font-medium text-[var(--mp-ink)]">MagicPlus {snapshot.version}</p>
            <p>
              Chiffrement de bout en bout, serveur sécurisé et accélération locale automatique.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
