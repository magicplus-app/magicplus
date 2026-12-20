import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";

const MAGIC = new Uint8Array([0x4d, 0x50, 0x42, 0x31]); // MPB1
const CHUNK = 1024 * 1024;
const TAG = 16;

function nonce(prefix: Uint8Array, index: number): Uint8Array {
  const out = new Uint8Array(24);
  out.set(prefix, 0);
  const view = new DataView(out.buffer);
  view.setUint32(16, 0, false);
  view.setUint32(20, index, false);
  return out;
}

function aad(index: number, last: boolean): Uint8Array {
  const out = new Uint8Array(9);
  new DataView(out.buffer).setUint32(0, 0, false);
  new DataView(out.buffer).setUint32(4, index, false);
  out[8] = last ? 1 : 0;
  return out;
}

function cipherSize(size: number): number {
  const chunks = Math.max(1, Math.ceil(size / CHUNK));
  return 4 + 16 + size + chunks * TAG;
}

function asBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function sha256B64(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", asBuffer(bytes)));
  let binary = "";
  for (let i = 0; i < digest.length; i++) binary += String.fromCharCode(digest[i]);
  return btoa(binary);
}

export async function encryptBlob(plain: Uint8Array): Promise<{
  cipher: Uint8Array;
  key: Uint8Array;
  size: number;
  digest: string;
}> {
  const key = new Uint8Array(32);
  const prefix = new Uint8Array(16);
  crypto.getRandomValues(key);
  crypto.getRandomValues(prefix);
  const size = plain.length;
  const chunks = Math.max(1, Math.ceil(size / CHUNK));
  const out = new Uint8Array(cipherSize(size));
  out.set(MAGIC, 0);
  out.set(prefix, 4);
  let offset = 20;
  for (let index = 0; index < chunks; index++) {
    const start = index * CHUNK;
    const end = Math.min(size, start + (size === 0 ? 0 : CHUNK));
    const slice = plain.subarray(start, size === 0 ? 0 : end);
    const sealed = xchacha20poly1305(key, nonce(prefix, index), aad(index, index + 1 === chunks)).encrypt(slice);
    out.set(sealed, offset);
    offset += sealed.length;
  }
  return { cipher: out, key, size, digest: await sha256B64(plain) };
}

export async function decryptBlob(
  cipherBytes: Uint8Array,
  key: Uint8Array,
  size: number,
  digest: string
): Promise<Uint8Array> {
  if (cipherBytes.length !== cipherSize(size)) {
    throw new Error("Fichier chiffré de taille inattendue.");
  }
  if (cipherBytes[0] !== MAGIC[0] || cipherBytes[1] !== MAGIC[1] || cipherBytes[2] !== MAGIC[2] || cipherBytes[3] !== MAGIC[3]) {
    throw new Error("Format de fichier inconnu.");
  }
  const prefix = cipherBytes.subarray(4, 20);
  const chunks = Math.max(1, Math.ceil(size / CHUNK));
  const plain = new Uint8Array(size);
  let inOff = 20;
  let outOff = 0;
  for (let index = 0; index < chunks; index++) {
    const plainLen = size === 0 ? 0 : index + 1 === chunks ? size - index * CHUNK : CHUNK;
    const sealed = cipherBytes.subarray(inOff, inOff + plainLen + TAG);
    const opened = xchacha20poly1305(key, nonce(prefix, index), aad(index, index + 1 === chunks)).decrypt(sealed);
    plain.set(opened, outOff);
    inOff += sealed.length;
    outOff += opened.length;
  }
  if ((await sha256B64(plain)) !== digest) {
    throw new Error("Empreinte invalide : le fichier est corrompu.");
  }
  return plain;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
