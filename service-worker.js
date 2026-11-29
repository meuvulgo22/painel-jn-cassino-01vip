const CACHE_NAME = "jn01vip-pwa-v1";
const DB_NAME = "jn01vip-share";
const STORE_NAME = "pending";

self.addEventListener("install", event => { event.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", event => { event.waitUntil(self.clients.claim()); });

function saveSharedFile(file) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({
        id: "latest", blob: file, name: file.name || "historico-aviator",
        type: file.type || "image/png", savedAt: Date.now()
      });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
    request.onerror = () => reject(request.error);
  });
}

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith((async () => {
      try {
        const form = await request.formData();
        const files = form.getAll("files");
        const file = files.find(item => item && typeof item.type === "string" && item.type.startsWith("image/"));
        if (!file) return Response.redirect(new URL("/?share-error=1", self.location.origin), 303);
        await saveSharedFile(file);
        return Response.redirect(new URL("/?shared=1", self.location.origin), 303);
      } catch (error) {
        console.error("Falha ao receber compartilhamento:", error);
        return Response.redirect(new URL("/?share-error=1", self.location.origin), 303);
      }
    })());
  }
});
