// ===== Service Worker（ネットにつながっていないときも開けるようにする係） =====
// ページとは別に、ブラウザの裏で動く。ページがファイルを読みこむたびに、間に入って手伝う。
const CACHE = "otsudora-v1";
// 最初に保存しておくファイル
const FILES = ["./", "style.css", "app.js", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png"];

// 入れたとき：ファイルを保存しておく
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(FILES.map(function (file) {
        return new Request(file, { cache: "reload" });
      }));
    })
  );
  self.skipWaiting();
});

// 新しい版に切りかわったとき：古い版の保存を消す
self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.filter(function (name) {
        return name !== CACHE;
      }).map(function (name) {
        return caches.delete(name);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

// ファイルを読みこむとき：まずネットから取る（いつも最新）。取れなければ、保存しておいたものを出す
self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  // 「app.js?v=〇〇」の「?」から後ろを外した名前で保存する（版が変わっても1つだけ残す）
  const key = request.url.split("?")[0];
  event.respondWith(
    fetch(request).then(function (response) {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then(function (cache) {
          cache.put(key, copy);
        });
      }
      return response;
    }).catch(function () {
      return caches.match(key).then(function (saved) {
        if (saved) return saved;
        if (request.mode === "navigate") return caches.match("./");
        return Response.error();
      });
    })
  );
});
