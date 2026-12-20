import { useState } from "react";
import { Button, Popover } from "@heroui/react";
import type { GifResult } from "../lib/transport";

export function GifPicker({ search, send }: {
  search: (query: string) => Promise<GifResult[]>;
  send: (gif: GifResult) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GifResult[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (term: string) => {
    setBusy(true); setError("");
    try { setResults(await search(term)); }
    catch (e) { setResults([]); setError(e instanceof Error ? e.message : "Recherche impossible"); }
    finally { setBusy(false); }
  };
  return <Popover isOpen={open} onOpenChange={(value) => { setOpen(value); if (value) void run(query); }}>
    <Button size="sm" variant="ghost" aria-label="Choisir un GIF" className="h-8 shrink-0 text-[var(--mp-muted)]">GIF</Button>
    <Popover.Content placement="top end" className="w-[320px] p-3">
      <Popover.Dialog className="outline-none">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(query); }}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher un GIF" aria-label="Rechercher un GIF" className="min-w-0 flex-1 rounded border border-[var(--mp-hairline)] bg-transparent px-2 py-1 text-sm" />
          <Button size="sm" type="submit" isDisabled={busy}>Chercher</Button>
        </form>
        {error && <p role="alert" className="mt-2 text-xs text-red-500">{error}</p>}
        <div className="mp-scroll mt-2 grid max-h-64 grid-cols-2 gap-1 overflow-y-auto">
          {results.map((gif) => <button key={gif.id} type="button" title={gif.title} disabled={busy} onClick={() => {
            setBusy(true); setError("");
            void send(gif).then(() => setOpen(false)).catch((e) => setError(e instanceof Error ? e.message : "Envoi impossible")).finally(() => setBusy(false));
          }}><img src={gif.previewUrl} alt={gif.title || "GIF"} loading="lazy" className="w-full rounded object-cover" /></button>)}
        </div>
        {!busy && !results.length && !error && <p className="mt-2 text-xs text-[var(--mp-muted)]">Aucun GIF disponible.</p>}
        <p className="mt-2 text-[10px] text-[var(--mp-muted)]">Powered by GIPHY</p>
      </Popover.Dialog>
    </Popover.Content>
  </Popover>;
}
