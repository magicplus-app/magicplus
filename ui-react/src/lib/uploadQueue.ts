export interface UploadFileRecord {
  id: string;
  name: string;
  size: number;
  kind: "image" | "gif" | "video" | "file";
  cipher: Blob;
  key: string;
  digest: string;
  blobId?: string;
  partBytes?: number;
  nextPart: number;
  complete: boolean;
}

export interface PendingUpload {
  id: string;
  scope: string;
  conversationId: string;
  text: string;
  createdMs: number;
  files: UploadFileRecord[];
}

export interface UploadQueue {
  put(upload: PendingUpload): Promise<void>;
  list(scope: string): Promise<PendingUpload[]>;
  delete(scope: string, id: string): Promise<void>;
}

/** Ciphertext is stored until its corresponding message has been committed locally. */
export class IndexedDbUploadQueue implements UploadQueue {
  private async open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("magicplus-chat-uploads", 1);
      request.onupgradeneeded = () => { request.result.createObjectStore("uploads", { keyPath: ["scope", "id"] }); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Stockage des fichiers indisponible."));
      request.onblocked = () => reject(new Error("Stockage des fichiers bloque par un autre onglet."));
    });
  }
  private async transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("uploads", mode);
      const request = operation(tx.objectStore("uploads"));
      let result: T;
      request.onsuccess = () => { result = request.result; };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error("Impossible d'enregistrer le fichier.")); };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Enregistrement du fichier interrompu.")); };
    });
  }
  async put(upload: PendingUpload): Promise<void> {
    await this.transaction("readwrite", store => store.put(upload));
  }
  async list(scope: string): Promise<PendingUpload[]> {
    const values = await this.transaction("readonly", store => store.getAll(IDBKeyRange.bound([scope, ""], [scope, "\uffff"])));
    return (values as PendingUpload[]).sort((a, b) => a.createdMs - b.createdMs);
  }
  async delete(scope: string, id: string): Promise<void> {
    await this.transaction("readwrite", store => store.delete([scope, id]));
  }
}
