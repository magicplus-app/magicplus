const fs = require('node:fs');
const assert = require('node:assert/strict');
const ts = require('typescript');
const nacl = require('tweetnacl');
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  module._compile(output.outputText, filename);
};
const { WebChatStore } = require('../src/lib/webChat.ts');
const local = new Map();
let storageFail = false;
global.localStorage = { getItem: key => local.get(key) ?? null, setItem: (key, value) => { if (storageFail) throw new Error('quota'); local.set(key, value); }, removeItem: key => local.delete(key) };
const queued = new Map();
let queueFail = false;
const queue = {
  async put(item) { if (queueFail) throw new Error('quota'); queued.set(`${item.scope}:${item.id}`, structuredClone(item)); },
  async list(scope) { return [...queued.values()].filter(item => item.scope === scope).map(item => structuredClone(item)); },
  async delete(scope, id) { queued.delete(`${scope}:${id}`); },
};
const to64 = bytes => Buffer.from(bytes).toString('base64');
const devices = {};
const inbox = {};
const blobs = new Map();
let nextId = 1;
function makeDevice(id) {
  const keys = nacl.box.keyPair();
  const device = { deviceId: id, secretKey: keys.secretKey, publicKeyB64: to64(keys.publicKey) };
  const client = {
    device, fail: false,
    absolutizeUrl: url => url,
    async sendMessages(messages) {
      if (this.fail) throw new Error('offline');
      for (const msg of messages) inbox[msg.to].push({ id: nextId++, from: id, fromKey: device.publicKeyB64, to: msg.to, sentMs: Date.now(), payload: msg.payload });
    },
    async ackMessages() {},
    async fetchHistory() { return []; },
    async createBlob() { if (this.failUpload === 'create') throw new Error('offline'); const blobId = `blob-${nextId++}`; blobs.set(blobId, []); return { blobId, partBytes: 4 }; },
    async uploadBlobPart(id, part, bytes) {
      if (this.failUpload === 'part') throw new Error('offline');
      const parts = blobs.get(id);
      if (part < parts.length) return;
      assert.equal(part, parts.length, 'the relay expects zero-based sequential parts');
      parts.push(Uint8Array.from(bytes));
      if (this.failUpload === 'part-response') { this.failUpload = 'part'; throw new Error('response lost'); }
    },
    async completeBlob() { if (this.failUpload === 'complete') throw new Error('offline'); },
    async downloadBlob(id) { return new Uint8Array(Buffer.concat(blobs.get(id).map(b => Buffer.from(b)))); },
  };
  devices[id] = client; inbox[id] = [];
  return client;
}
function directory(store, me, friend, friendName = friend) {
  store.bindUser(me);
  store.syncDirectory([{ id: friend, username: friend, displayName: friendName, avatarUrl: `/${friendName}.png`, devices: [{ id: `${friend}-device`, publicKey: devices[`${friend}-device`].device.publicKeyB64, online: true }] }], [], { userId: me, username: me, displayName: me, isDiscord: true, devices: [] });
}
async function deliver(id, store) {
  while (inbox[id].length) {
    const rows = inbox[id].splice(0);
    await store.processIncomingBatch(rows);
    await new Promise(resolve => setImmediate(resolve));
  }
}
(async () => {
  const aClient = makeDevice('alice-device');
  const bClient = makeDevice('bob-device');
  let a = new WebChatStore(aClient, queue), b = new WebChatStore(bClient, queue);
  directory(a, 'alice', 'bob'); directory(b, 'bob', 'alice');
  const cid = await a.openFriendChat('bob');
  const group = await a.createGroup('friends group', ['bob']);
  await deliver('bob-device', b); await deliver('alice-device', a);
  assert.notEqual(group, cid);
  assert.ok(b.getConversations().some(c => c.id === group && c.kind === 'group'));
  aClient.fail = true;
  await a.sendMessage(cid, 'queued while offline');
  assert.equal(a.getMessages(cid).find(m => m.text === 'queued while offline').status, 'sending');
  a = new WebChatStore(aClient, queue); directory(a, 'alice', 'bob');
  aClient.fail = false;
  assert.equal(await a.retryPending(), true);
  const duplicated = inbox['bob-device'].slice();
  await deliver('bob-device', b); await deliver('alice-device', a);
  await b.processIncomingBatch(duplicated);
  assert.equal(b.getMessages(cid).filter(m => m.text === 'queued while offline').length, 1);
  await b.sendMessage(cid, 'reply from bob');
  await deliver('alice-device', a); await deliver('bob-device', b);
  assert.ok(a.getMessages(cid).some(m => m.text === 'reply from bob'));
  storageFail = true;
  await assert.rejects(a.sendMessage(cid, 'storage failure'));
  storageFail = false;
  assert.ok(!a.getMessages(cid).some(m => m.text === 'storage failure'));
  const image = new File([new Uint8Array([71,73,70,56,57,97,1,2,3])], 'test.gif', { type: 'image/gif' });
  queueFail = true;
  await assert.rejects(a.sendFiles(cid, [image], 'queue failure'));
  queueFail = false;
  assert.ok(!a.getMessages(cid).some(m => m.text === 'queue failure'));
  aClient.fail = true;
  aClient.failUpload = 'part-response';
  await a.sendFiles(cid, [image], 'media');
  assert.equal(a.getMessages(cid).find(m => m.text === 'media').status, 'sending');
  a = new WebChatStore(aClient, queue); directory(a, 'alice', 'bob');
  aClient.fail = false;
  aClient.failUpload = false;
  await a.retryPending();
  await deliver('bob-device', b); await deliver('alice-device', a);
  assert.equal(queued.size, 0);
  const attachment = b.getMessages(cid).find(m => m.text === 'media').attachments[0];
  assert.ok(attachment.path?.startsWith('blob:'));
  b = new WebChatStore(bClient, queue); directory(b, 'bob', 'alice');
  assert.equal(b.getMessages(cid).find(m => m.text === 'media').attachments[0].path, undefined);
  await b.retryPending();
  const recovered = b.getMessages(cid).find(m => m.text === 'media').attachments[0];
  assert.ok(recovered.path?.startsWith('blob:'));
  assert.equal((await (await fetch(recovered.path)).blob()).type, 'image/gif');
  for (const point of ['create', 'complete']) {
    aClient.failUpload = point;
    await a.sendFiles(cid, [image], `failure-${point}`);
    assert.equal(a.getMessages(cid).find(m => m.text === `failure-${point}`).status, 'sending');
    a = new WebChatStore(aClient, queue); directory(a, 'alice', 'bob');
    aClient.failUpload = false;
    await a.retryPending();
    await deliver('bob-device', b); await deliver('alice-device', a);
    assert.equal(b.getMessages(cid).filter(m => m.text === `failure-${point}`).length, 1);
    assert.equal(queued.size, 0);
  }
  directory(b, 'bob', 'alice', 'Alice Updated');
  assert.equal(b.getMessages(cid).find(m => m.text === 'queued while offline').authorName, 'Alice Updated');
  console.log('Two-device chat: group separation, reconnect, deduplication, replies, GIF recovery and profile update passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
