// ===== データ =====
const STORAGE_KEY = "drive-split";  // ブラウザに保存するときの名前
let trips = [];              // 旅行を入れる配列
let trip = null;             // いま開いている旅行（ホームにいるときは null）
let currentTab = "members";  // いま開いているタブ
let editingTrip = null;      // 編集中の旅行（新しく作るときは null）
let editingExpense = null;   // 編集中の支出（新しく追加するときは null）
let editingMember = "";      // 編集中のメンバーの名前
let menuEdit = null;         // メニューの「編集」を押したときに動かす処理
let menuDelete = null;       // メニューの「削除」を押したときに動かす処理
let afterConfirm = null;     // 確認の窓で「削除する」「やめる」を押したときに動かす処理
let expenseSnapshot = "";    // 支出のシートを開いたときの入力の内容（変わったかを調べるため）

// 部品を id で探す（長い書き方を短くするための関数）
function $(id) {
  return document.getElementById(id);
}

// ===== 支出の項目 =====
// value：保存する文字（LINE 用の文章では、この絵文字のまま使う）
// icon：画面に出すアイコン（index.html の <g id="i-〇〇">）／label：ボタンに出す短い名前
const CATEGORIES = [
  { value: "⛽ ガソリン代", icon: "fuel", label: "ガソリン" },
  { value: "🛣️ 高速代", icon: "road", label: "高速" },
  { value: "🅿️ 駐車場代", icon: "parking", label: "駐車場" },
  { value: "🚗 レンタカー代", icon: "key", label: "レンタカー" },
  { value: "🔌 充電代", icon: "plug", label: "充電" },
  { value: "🍙 飲食代", icon: "food", label: "飲食" },
  { value: "🏨 宿泊代", icon: "bed", label: "宿泊" },
  { value: "🎫 入場料・体験", icon: "ticket", label: "入場・体験" },
  { value: "✏️ その他", icon: "tag", label: "その他" }
];

// ===== アイコンの SVG を文字でつくる（例：icon("car", "small")） =====
function icon(name, size) {
  return '<svg class="icon ' + (size || "") + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
}

// ===== 項目の名前から、絵文字を除く（例：「⛽ ガソリン代」→「ガソリン代」） =====
function categoryName(value) {
  return value.slice(value.indexOf(" ") + 1);
}

// ===== 項目のアイコンの名前（一覧にない古い項目は「その他」の名札） =====
function categoryIcon(value) {
  const found = CATEGORIES.find(function (c) { return c.value === value; });
  return found ? found.icon : "tag";
}

// ===== 新しい旅行1件分のデータをつくる =====
function createTrip(name, startDate, endDate) {
  return {
    id: String(Date.now()),  // 旅行を見分けるための番号
    name: name,
    startDate: startDate,
    endDate: endDate,
    members: [],             // メンバーの名前
    drivers: [],             // 運転手の名前
    expenses: [],            // 支出（1つの形は addExpense の中を見る）
    doneTransfers: [],       // 支払い済みの送金（例："はなこ→たろう:5210"）
    discountType: "50",
    discountPercent: "30",
    roundUnit: "10",
    adjuster: "",            // ルーレットで決めた、端数を受け取る人（まだなら空）
    shareMode: "equal",      // 運転手どうしの割引の分け方（equal／km／hour／ratio）
    driveAmounts: {}         // 運転した量（例：{ たろう: 120, はなこ: 80 }）
  };
}

// ===== 保存する =====
function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ trips: trips }));
}

// ===== 読み込む =====
function loadData() {
  const text = localStorage.getItem(STORAGE_KEY);
  if (text === null) {
    return;  // まだ何も保存されていない
  }
  trips = JSON.parse(text).trips;
  // 前の版で保存した旅行には id や名前がないので、足して引き継ぐ
  const first = trips[0];
  if (first !== undefined && first.id === undefined) {
    trips = [];
    if (first.members.length > 0) {
      trips.push(Object.assign(createTrip("前に入力した割り勘", "", ""), first));
    }
    saveData();
  }
}

// ===== 計算：運転手の割引率（0＝割引なし、0.5＝半額、1＝0円） =====
function getDiscountRate(t) {
  if (t.discountType === "custom") {
    const percent = Math.min(100, Math.max(0, Number(t.discountPercent)));
    return percent / 100;
  }
  return Number(t.discountType) / 100;
}

// ===== 計算：運転手どうしで割引を分ける割合（合わせて1になる） =====
function driveWeights(t, names) {
  const weights = {};
  let total = 0;  // 入れた量の合計
  for (let i = 0; i < names.length; i++) {
    total = total + driveAmount(t, names[i]);
  }
  for (let i = 0; i < names.length; i++) {
    if (shareMode(t) === "equal" || total === 0) {
      weights[names[i]] = 1 / names.length;  // 均等（まだ何も入れていないときも）
    } else {
      weights[names[i]] = driveAmount(t, names[i]) / total;
    }
  }
  return weights;
}

// ===== 計算：割引の分け方（前の版の割り勘には無いので、均等にする） =====
function shareMode(t) {
  return t.shareMode || "equal";
}

// ===== 計算：1人が運転した量（入っていなければ 0） =====
function driveAmount(t, name) {
  const value = Number((t.driveAmounts || {})[name]);
  return value > 0 ? value : 0;
}

// ===== 計算：支出1つを、運転手の割引を入れて割り振る =====
function splitExpense(t, e) {
  const shares = {};  // 人ごとの負担額（例：{ たろう: 833.33…, はなこ: 2083.33… }）
  const base = e.amount / e.participants.length;  // 割引がないときの1人分
  const driverList = [];  // 割る人の中の運転手
  const otherList = [];   // 割る人の中の運転手以外
  for (let i = 0; i < e.participants.length; i++) {
    const name = e.participants[i];
    if (t.drivers.includes(name)) {
      driverList.push(name);
    } else {
      otherList.push(name);
    }
  }
  // 割引をかける支出で、運転手と運転手以外の両方がいるときだけ割り引く
  let rate = 0;
  if (e.discount && driverList.length > 0 && otherList.length > 0) {
    rate = getDiscountRate(t);
  }
  // 運転手が何人いても、割引は「運転手1人分」。それを運転の割合で分け合う
  const discountTotal = base * rate;  // 割り引いた分の合計
  const weights = driveWeights(t, driverList);
  for (let i = 0; i < driverList.length; i++) {
    shares[driverList[i]] = base - discountTotal * weights[driverList[i]];
  }
  for (let i = 0; i < otherList.length; i++) {
    shares[otherList[i]] = base + discountTotal / otherList.length;
  }
  // 計算式を見せるために、途中の数も返す
  return {
    shares: shares,
    discounted: rate > 0,
    base: base,
    rate: rate,
    discountTotal: discountTotal,
    weights: weights,
    drivers: driverList,
    others: otherList
  };
}

// ===== 計算：端数を処理して精算額を決める（プラス＝もらう、マイナス＝払う） =====
function calcBalances(t, paid, share, adjuster) {
  const unit = Number(t.roundUnit);
  const balance = {};
  let othersTotal = 0;  // 調整する人以外の精算額の合計
  for (let i = 0; i < t.members.length; i++) {
    const name = t.members[i];
    if (name !== adjuster) {
      const raw = Math.round((paid[name] - share[name]) * 100) / 100;
      if (raw < 0) {
        balance[name] = -Math.ceil(-raw / unit) * unit;  // 払う人は切り上げ
      } else {
        balance[name] = Math.floor(raw / unit) * unit;   // もらう人は切り捨て
      }
      othersTotal = othersTotal + balance[name];
    }
  }
  balance[adjuster] = -othersTotal;  // 合計がぴったり0になるように調整する
  return balance;
}

// ===== 計算：送金の回数が少なくなる組み合わせをつくる =====
function makeTransfers(t, balance) {
  const payers = [];     // 払う人
  const receivers = [];  // もらう人
  for (let i = 0; i < t.members.length; i++) {
    const name = t.members[i];
    if (balance[name] < 0) {
      payers.push({ name: name, amount: -balance[name] });
    } else if (balance[name] > 0) {
      receivers.push({ name: name, amount: balance[name] });
    }
  }
  // 金額の大きい順に並べる
  payers.sort(function (a, b) { return b.amount - a.amount; });
  receivers.sort(function (a, b) { return b.amount - a.amount; });

  const transfers = [];
  let p = 0;  // いま見ている払う人の番号
  let r = 0;  // いま見ているもらう人の番号
  while (p < payers.length && r < receivers.length) {
    const amount = Math.min(payers[p].amount, receivers[r].amount);
    transfers.push({ from: payers[p].name, to: receivers[r].name, amount: amount });
    payers[p].amount = payers[p].amount - amount;
    receivers[r].amount = receivers[r].amount - amount;
    if (payers[p].amount === 0) {
      p++;
    }
    if (receivers[r].amount === 0) {
      r++;
    }
  }
  return transfers;
}

// ===== 計算：端数を受け取る人の候補（運転手。いなければ全員） =====
function adjusterCandidates(t) {
  const drivers = t.members.filter(function (name) {
    return t.drivers.includes(name);
  });
  return drivers.length > 0 ? drivers : t.members;
}

// ===== 計算：旅行1件の結果をまとめて出す =====
function calcTrip(t) {
  const result = { total: 0, paid: {}, share: {}, balance: {}, transfers: [], doneCount: 0, adjuster: "", gain: 0, candidates: [] };
  if (t.members.length === 0) {
    return result;
  }
  const share = result.share;  // 人ごとの負担額（端数処理の前）
  for (let i = 0; i < t.members.length; i++) {
    result.paid[t.members[i]] = 0;
    share[t.members[i]] = 0;
  }
  for (let i = 0; i < t.expenses.length; i++) {
    const e = t.expenses[i];
    result.total = result.total + e.amount;
    result.paid[e.payer] = result.paid[e.payer] + e.amount;
    const shares = splitExpense(t, e).shares;
    for (let j = 0; j < e.participants.length; j++) {
      const name = e.participants[j];
      share[name] = share[name] + shares[name];
    }
  }

  // 端数を受け取る人：候補が1人ならその人。2人以上ならルーレットで決めた人
  const candidates = adjusterCandidates(t);
  let adjuster = candidates[0];  // ルーレットの前は、仮に最初の候補
  if (candidates.includes(t.adjuster)) {
    adjuster = t.adjuster;
  }
  result.candidates = candidates;
  result.needRoulette = candidates.length >= 2 && !candidates.includes(t.adjuster);
  result.adjuster = adjuster;
  result.balance = calcBalances(t, result.paid, share, adjuster);
  result.gain = Math.round(result.balance[adjuster] - (result.paid[adjuster] - share[adjuster]));

  result.transfers = makeTransfers(t, result.balance);
  for (let i = 0; i < result.transfers.length; i++) {
    if (t.doneTransfers.includes(transferKey(result.transfers[i]))) {
      result.doneCount++;
    }
  }
  return result;
}

// ===== 送金1つを見分けるための文字をつくる =====
function transferKey(transfer) {
  return transfer.from + "→" + transfer.to + ":" + transfer.amount;
}

// ===== 日付の表示をつくる（例：2026/12/20〜12/21） =====
function dateText(t) {
  if (t.startDate === "") {
    return "日付なし";
  }
  const start = t.startDate.replaceAll("-", "/");
  if (t.endDate === "" || t.endDate === t.startDate) {
    return start;
  }
  let end = t.endDate.replaceAll("-", "/");
  if (start.slice(0, 4) === end.slice(0, 4)) {
    end = end.slice(5);  // 同じ年なら、終わりの「年」は省く
  }
  return start + "〜" + end;
}

// ===== 画面の切りかえ（URLの # の後ろで、どの旅行を開くか決める） =====
function showScreen() {
  // 開いたままのシートがあれば閉じる（スマホの「戻る」を押したとき用）
  const dialogs = document.querySelectorAll("dialog");
  for (let i = 0; i < dialogs.length; i++) {
    dialogs[i].close();
  }

  const id = location.hash.slice(1);
  trip = null;
  for (let i = 0; i < trips.length; i++) {
    if (trips[i].id === id) {
      trip = trips[i];
    }
  }
  $("home-screen").hidden = trip !== null;
  $("trip-screen").hidden = trip === null;
  if (trip === null) {
    renderHome();
    return;
  }
  currentTab = "expenses";
  if (trip.members.length === 0) {
    currentTab = "members";  // まだ誰もいなければ、メンバーから始める
  }
  render();
}

// ===== ホーム：旅行のカードを並べる =====
function renderHome() {
  const list = $("trip-list");
  list.innerHTML = "";
  if (trips.length === 0) {
    list.innerHTML = '<li class="card empty">まだ割り勘がありません<br>右下の ＋ から作りましょう</li>';
    addInstallCard(list);
    return;
  }
  const cards = [];
  for (let i = 0; i < trips.length; i++) {
    const result = calcTrip(trips[i]);
    const left = result.transfers.length - result.doneCount;  // まだ払っていない送金の数
    const settled = result.transfers.length > 0 && left === 0;
    cards.push({ trip: trips[i], total: result.total, left: left, settled: settled });
  }
  // 精算が済んでいない旅行を上に、その中では新しい順に並べる
  cards.sort(function (a, b) {
    if (a.settled !== b.settled) {
      return Number(a.settled) - Number(b.settled);
    }
    return b.trip.startDate.localeCompare(a.trip.startDate);
  });
  for (let i = 0; i < cards.length; i++) {
    list.appendChild(makeTripCard(cards[i]));
  }
  addInstallCard(list);
}

// ===== ホーム：カード1枚をつくる =====
function makeTripCard(card) {
  const target = card.trip;
  const button = document.createElement("button");
  button.className = "trip-open";
  const top = document.createElement("div");
  top.className = "trip-card-top";
  const name = document.createElement("span");
  name.textContent = target.name;
  const badge = document.createElement("span");
  badge.className = "badge";
  if (card.settled) {
    badge.innerHTML = icon("check", "small") + "精算済み";
  } else if (card.left > 0) {
    badge.textContent = "未精算 " + card.left + "件";
    badge.className = "badge unpaid";
  } else {
    badge.textContent = "入力中";
  }
  top.appendChild(name);
  top.appendChild(badge);
  const info = document.createElement("div");
  info.className = "trip-card-info";
  info.textContent = dateText(target) + "　" + target.members.length + "人　" + card.total.toLocaleString() + "円";
  button.appendChild(top);
  button.appendChild(info);
  button.addEventListener("click", function () { location.hash = target.id; });
  const body = document.createElement("div");
  body.className = "trip-card";
  body.appendChild(button);
  return makeActionRow(body, function () { openTripDialog(target); }, function () { deleteTrip(target); });
}

// ===== 旅行を作る・編集するシートを開く =====
function openTripDialog(target) {
  editingTrip = target;
  if (target === null) {
    const today = new Date().toLocaleDateString("sv-SE");  // 「2026-12-20」の形になる
    $("trip-dialog-title").textContent = "新しい割り勘";
    $("trip-name-input").value = "";
    $("trip-start").value = today;
    $("trip-end").value = today;
  } else {
    $("trip-dialog-title").textContent = "割り勘を編集";
    $("trip-name-input").value = target.name;
    $("trip-start").value = target.startDate;
    $("trip-end").value = target.endDate;
  }
  $("trip-name-input").placeholder = defaultTripName();  // 入れなかったときの名前を、うすく見せる
  $("trip-end").min = $("trip-start").value;  // 開始日より前は選べないようにする
  $("delete-trip").hidden = target === null;
  $("trip-dialog").showModal();
}

// ===== タイトルを入れなかったときの名前（例：12月23日の割り勘） =====
function defaultTripName() {
  const start = $("trip-start").value;  // 「2026-12-23」の形
  if (start === "") {
    return "割り勘";
  }
  const parts = start.split("-");     // ["2026", "12", "23"] に分ける
  return Number(parts[1]) + "月" + Number(parts[2]) + "日の割り勘";
}

// ===== 旅行を保存する =====
function saveTrip() {
  const name = $("trip-name-input").value.trim() || defaultTripName();  // 空なら自動の名前
  const start = $("trip-start").value;
  const end = $("trip-end").value;
  if (end !== "" && end < start) {
    showMessage("終了日は、開始日と同じか後の日にしてください");
    return;
  }
  $("trip-dialog").close();
  if (editingTrip === null) {
    const newTrip = createTrip(name, start, end);
    trips.push(newTrip);
    saveData();
    askToKeepData();
    location.hash = newTrip.id;  // 作った旅行を開く
  } else {
    editingTrip.name = name;
    editingTrip.startDate = start;
    editingTrip.endDate = end;
    refresh();
  }
}

// ===== 旅行を削除する =====
function deleteTrip(target) {
  askDelete("「" + target.name + "」と、その中の支出がすべて消えます。", function () {
    trips.splice(trips.indexOf(target), 1);
    saveData();
    $("trip-dialog").close();
    if (trip === null) {
      renderHome();
    } else {
      location.hash = "";  // 旅行の画面で消したら、ホームに戻る
    }
  });
}

// ===== いま見ている画面を描き直す =====
function refresh() {
  if (trip === null) {
    saveData();
    renderHome();
  } else {
    render();
  }
}

// ===== 確認の窓を出す（見出し・説明・2つのボタンの文字を決めて開く） =====
function askConfirm(title, text, cancelLabel, okLabel, onOk) {
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-cancel").textContent = cancelLabel;
  $("confirm-ok").textContent = okLabel;
  afterConfirm = onOk;  // 右のボタンを押したときに動かす処理を覚えておく
  $("confirm-dialog").showModal();
}

// ===== 本当に削除するか確かめる =====
function askDelete(text, onOk) {
  askConfirm("本当に削除しますか？", text + "\n元には戻せません。", "キャンセル", "削除する", onOk);
}

// ===== お知らせの窓を出す =====
function showMessage(text) {
  $("message-text").textContent = text;
  $("message-dialog").showModal();
}

// ===== 編集・削除のメニューを、決めた場所に開く =====
function openMenu(x, y, onEdit, onDelete) {
  if ($("row-menu").open) {
    return;
  }
  menuEdit = onEdit;
  menuDelete = onDelete;
  // メニュー（幅140）が画面からはみ出さない場所にする
  $("row-menu").style.left = Math.max(8, Math.min(x, window.innerWidth - 148)) + "px";
  $("row-menu").style.top = Math.min(y, window.innerHeight - 116) + "px";
  $("row-menu").showModal();
  $("row-menu").focus();  // 「編集」に枠が付かないようにする
}

// ===== 長押し（パソコンは右クリック）に気づけるようにする =====
function addLongPress(element, onLongPress) {
  let timer = null;
  let isLong = false;  // 長押しになったか
  let startX = 0;
  let startY = 0;
  element.addEventListener("touchstart", function (event) {
    isLong = false;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    clearTimeout(timer);
    timer = setTimeout(function () {
      isLong = true;
      onLongPress(startX, startY);
    }, 500);
  }, { passive: true });
  element.addEventListener("touchmove", function (event) {
    const moveX = Math.abs(event.touches[0].clientX - startX);
    const moveY = Math.abs(event.touches[0].clientY - startY);
    if (moveX > 10 || moveY > 10) {  // 指が動いたら、長押しではなくスクロール
      clearTimeout(timer);
    }
  }, { passive: true });
  element.addEventListener("touchend", function (event) {
    clearTimeout(timer);
    if (isLong) {
      event.preventDefault();  // 指を離したときに、行を押したことにしない
    }
  });
  element.addEventListener("touchcancel", function () { clearTimeout(timer); });
  element.addEventListener("contextmenu", function (event) {
    event.preventDefault();  // ブラウザのメニューは出さない
    clearTimeout(timer);
    isLong = true;
    onLongPress(event.clientX, event.clientY);
  });
}

// ===== 編集・削除ができる行をつくる（⋮・長押し・スワイプ） =====
// ⋮ の絵（SVG）。点3つを、24×24 の真ん中に縦に並べる
const MORE_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle class="dot" cx="12" cy="5.5" r="1.8"/><circle class="dot" cx="12" cy="12" r="1.8"/><circle class="dot" cx="12" cy="18.5" r="1.8"/></svg>';
function makeActionRow(body, onEdit, onDelete) {
  const row = document.createElement("li");
  row.className = "swipe";
  body.classList.add("swipe-body");
  // 右端の ⋮ ボタン
  const menuButton = document.createElement("button");
  menuButton.innerHTML = MORE_ICON;
  menuButton.className = "menu-btn";
  menuButton.setAttribute("aria-label", "編集・削除メニュー");
  menuButton.addEventListener("click", function () {
    const place = menuButton.getBoundingClientRect();  // ボタンの位置
    openMenu(place.right - 140, place.bottom, onEdit, onDelete);
  });
  body.appendChild(menuButton);
  // スワイプすると出てくる、赤い削除ボタン
  const deleteButton = document.createElement("button");
  deleteButton.textContent = "削除";
  deleteButton.className = "swipe-delete";
  deleteButton.tabIndex = -1;  // Tab キーでは選ばない（⋮ から削除できるため）
  deleteButton.addEventListener("click", function () {
    row.scrollTo({ left: 0, behavior: "smooth" });  // 行を元の位置に戻す
    onDelete();
  });
  row.appendChild(body);
  row.appendChild(deleteButton);
  addLongPress(body, function (x, y) { openMenu(x, y, onEdit, onDelete); });
  return row;
}

// ===== メンバーを追加する =====
function addMember() {
  const name = $("member-name").value.trim();
  if (name === "") {
    showMessage("名前を入力してください");
    return;
  }
  if (trip.members.includes(name)) {
    showMessage("同じ名前の人がすでにいます");
    return;
  }
  trip.members.push(name);
  $("member-name").value = "";
  render();
  $("member-list").scrollTop = $("member-list").scrollHeight;  // 追加した人が見えるように下へ
}

// ===== メンバーを編集するシートを開く =====
function openMemberDialog(name) {
  editingMember = name;
  $("member-edit-name").value = name;
  $("member-dialog").showModal();
}

// ===== メンバーの名前を変える =====
function saveMember() {
  const oldName = editingMember;
  const newName = $("member-edit-name").value.trim();
  if (newName === "") {
    showMessage("名前を入力してください");
    return;
  }
  if (newName !== oldName && trip.members.includes(newName)) {
    showMessage("同じ名前の人がすでにいます");
    return;
  }
  // 前の名前なら新しい名前に、ほかの人ならそのまま返す
  function rename(name) {
    return name === oldName ? newName : name;
  }
  // 支払い済みの送金を、名前を変える前に調べておく
  const done = calcTrip(trip).transfers.filter(function (transfer) {
    return trip.doneTransfers.includes(transferKey(transfer));
  });
  trip.members = trip.members.map(rename);
  trip.drivers = trip.drivers.map(rename);
  trip.adjuster = rename(trip.adjuster);
  trip.driveAmounts = trip.driveAmounts || {};
  if (newName !== oldName && oldName in trip.driveAmounts) {
    trip.driveAmounts[newName] = trip.driveAmounts[oldName];  // 運転した量も引き継ぐ
    delete trip.driveAmounts[oldName];
  }
  for (let i = 0; i < trip.expenses.length; i++) {
    const e = trip.expenses[i];
    e.payer = rename(e.payer);
    e.participants = e.participants.map(rename);
  }
  trip.doneTransfers = done.map(function (transfer) {
    return transferKey({ from: rename(transfer.from), to: rename(transfer.to), amount: transfer.amount });
  });
  $("member-dialog").close();
  render();
}

// ===== メンバーを削除する =====
function deleteMember(name) {
  const used = trip.expenses.filter(function (e) {
    return e.payer === name || e.participants.includes(name);
  });
  if (used.length > 0) {
    showMessage(name + "さんは、支出" + used.length + "件に入っているので削除できません。\n先に支出タブで、その支出を編集か削除してください。");
    return;
  }
  askDelete("メンバー：" + name, function () {
    trip.members.splice(trip.members.indexOf(name), 1);
    if (trip.drivers.includes(name)) {
      trip.drivers.splice(trip.drivers.indexOf(name), 1);
    }
    if (trip.driveAmounts) {
      delete trip.driveAmounts[name];
    }
    render();
  });
}

// ===== 配列にあれば外し、なければ加える（運転手と支払い済みで使う） =====
function toggleItem(array, item) {
  if (array.includes(item)) {
    array.splice(array.indexOf(item), 1);
  } else {
    array.push(item);
  }
  render();
}

// ===== 支出を追加・編集するシートを開く =====
function openExpenseDialog(target) {
  if (trip.members.length === 0) {
    showMessage("先にメンバーを追加してください");
    currentTab = "members";
    render();
    return;
  }
  editingExpense = target;
  $("expense-payer").innerHTML = "";
  $("participant-list").innerHTML = "";
  for (let i = 0; i < trip.members.length; i++) {
    const name = trip.members[i];
    // 「払った人」の選択肢
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name + "が払った";
    $("expense-payer").appendChild(option);
    // 「割る人」のチェック（追加のときは全員）
    const label = document.createElement("label");
    label.className = "chip";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = name;
    box.checked = target === null || target.participants.includes(name);
    label.appendChild(box);
    label.appendChild(document.createTextNode(name));
    $("participant-list").appendChild(label);
  }
  if (target === null) {
    $("expense-dialog-title").textContent = "支出を追加";
    $("save-expense").textContent = "追加";
    $("expense-memo").value = "";
    $("expense-amount").value = "";
    $("expense-discount").checked = false;
    $("expense-payer").value = lastPayer();  // 前の支出と同じ人を選んでおく
    if (selectedCategory() === "") {
      selectCategory(CATEGORIES[0].value);   // 初めてはガソリン代（2回目からは前の項目のまま）
    }
  } else {
    $("expense-dialog-title").textContent = "支出を編集";
    $("save-expense").textContent = "保存";
    selectCategory(target.category);
    $("expense-memo").value = target.memo;
    $("expense-amount").value = target.amount;
    $("expense-payer").value = target.payer;
    $("expense-discount").checked = target.discount;
  }
  $("expense-dialog").showModal();
  expenseSnapshot = expenseFormState();  // 開いたときの内容を覚えておく
}

// ===== 支出のシートの入力の内容を、1つの文字にまとめる（くらべるため） =====
function expenseFormState() {
  const boxes = document.querySelectorAll("#participant-list input");
  const checked = [];
  for (let i = 0; i < boxes.length; i++) {
    checked.push(boxes[i].checked);
  }
  return JSON.stringify([
    $("expense-amount").value, $("expense-payer").value, selectedCategory(),
    $("expense-memo").value, checked, $("expense-discount").checked
  ]);
}

// ===== 支出のシートを閉じる（入力が変わっていたら、やめてよいか確かめる） =====
function closeExpenseDialog() {
  if (expenseFormState() === expenseSnapshot) {
    $("expense-dialog").close();  // 何も変えていなければ、すぐ閉じる
    return;
  }
  askConfirm("入力をやめますか？", "入力した内容は保存されません。", "入力に戻る", "やめる", function () {
    $("expense-dialog").close();
  });
}

// ===== 払った人の初期値：最後の支出を払った人（いなければ最初のメンバー） =====
function lastPayer() {
  const last = trip.expenses[trip.expenses.length - 1];
  if (last && trip.members.includes(last.payer)) {
    return last.payer;
  }
  return trip.members[0];
}

// ===== 項目のボタンで、いま選ばれている値（なければ空の文字） =====
function selectedCategory() {
  const checked = document.querySelector('input[name="category"]:checked');
  return checked ? checked.value : "";
}

// ===== 項目のボタンを1つ選ぶ =====
function selectCategory(value) {
  const radios = document.querySelectorAll('input[name="category"]');
  for (let i = 0; i < radios.length; i++) {
    radios[i].checked = radios[i].value === value;
  }
}

// ===== 金額の文字を数字にする（全角の数字やカンマが入っても読む） =====
function readAmount(text) {
  const digits = text.normalize("NFKC").replace(/[^0-9]/g, "");  // 半角にして、数字以外を消す
  return Number(digits);
}

// ===== 支出を保存する =====
function saveExpense() {
  const category = selectedCategory();
  const memo = $("expense-memo").value.trim();
  const amount = readAmount($("expense-amount").value);
  const participants = [];
  const boxes = document.querySelectorAll("#participant-list input");
  for (let i = 0; i < boxes.length; i++) {
    if (boxes[i].checked) {
      participants.push(boxes[i].value);
    }
  }
  if (category === "✏️ その他" && memo === "") {
    showMessage("「その他」のときは、メモに内容を書いてください");
    return;
  }
  if (amount <= 0) {
    showMessage("金額を入力してください");
    return;
  }
  if (participants.length === 0) {
    showMessage("割る人を1人以上選んでください");
    return;
  }
  const data = {
    category: category,                      // 項目（例：⛽ ガソリン代）
    memo: memo,                              // メモ（空でもよい）
    amount: amount,                          // 金額
    payer: $("expense-payer").value,         // 払った人
    participants: participants,              // 割る人の配列
    discount: $("expense-discount").checked  // 運転手割引をかけるか
  };
  $("expense-dialog").close();
  if (editingExpense === null) {
    trip.expenses.push(data);
    render();
    $("expense-list").scrollTop = $("expense-list").scrollHeight;
  } else {
    Object.assign(editingExpense, data);  // 前の内容に上書きする
    render();
  }
}

// ===== 支出を削除する =====
function deleteExpense(target) {
  askDelete(expenseName(target) + "　" + target.amount.toLocaleString() + "円", function () {
    trip.expenses.splice(trip.expenses.indexOf(target), 1);
    render();
  });
}

// ===== 支出の名前をつくる（例：🅿️ 駐車場代（〇〇公園））。LINE 用の文章で使う =====
function expenseTitle(e) {
  if (e.memo === "") {
    return e.category;
  }
  return e.category + "（" + e.memo + "）";
}

// ===== 画面に出す支出の名前（絵文字なし。例：駐車場代（〇〇公園）） =====
function expenseName(e) {
  if (e.memo === "") {
    return categoryName(e.category);
  }
  return categoryName(e.category) + "（" + e.memo + "）";
}

// ===== 旅行の画面を、最新のデータで描き直す =====
function render() {
  const result = calcTrip(trip);
  $("trip-name").textContent = trip.name;
  $("trip-info").textContent = dateText(trip) + "　合計 " + result.total.toLocaleString() + "円";
  renderTabs();
  renderMembers();
  renderSummary(result);
  renderExpenses();
  renderChart(result);
  renderTransfers(result);
  saveData();
}

// ===== タブを描く =====
function renderTabs() {
  const tabs = document.querySelectorAll(".tab");
  for (let i = 0; i < tabs.length; i++) {
    const name = tabs[i].dataset.tab;
    tabs[i].classList.toggle("on", name === currentTab);
    $("panel-" + name).hidden = name !== currentTab;
  }
  $("new-expense").hidden = currentTab !== "expenses";  // ＋ボタンは支出のタブだけ
}

// ===== 行の中身（文字の部分）をつくる =====
function makeItem(text) {
  const item = document.createElement("div");
  item.className = "item";
  const span = document.createElement("span");
  span.textContent = text;
  item.appendChild(span);
  return item;
}

// ===== メンバーのタブを描く =====
function renderMembers() {
  const list = $("member-list");
  list.innerHTML = "";
  if (trip.members.length === 0) {
    list.innerHTML = '<li class="empty">割り勘するメンバーを追加してください</li>';
  }
  for (let i = 0; i < trip.members.length; i++) {
    const name = trip.members[i];
    const item = makeItem(name);
    const driverButton = document.createElement("button");
    driverButton.innerHTML = icon("car", "small") + "運転手";
    driverButton.className = "driver-btn";
    driverButton.classList.toggle("on", trip.drivers.includes(name));
    driverButton.addEventListener("click", function () { toggleItem(trip.drivers, name); });
    item.appendChild(driverButton);
    list.appendChild(makeActionRow(item, function () { openMemberDialog(name); }, function () { deleteMember(name); }));
  }
  $("discount-type").value = trip.discountType;
  $("discount-percent").value = trip.discountPercent;
  $("percent-box").hidden = trip.discountType !== "custom";
  renderDriveShare();
}

// ===== 運転手どうしの割引の分け方を描く（運転手が2人以上のとき） =====
const SHARE_UNITS = { km: "km", hour: "時間", ratio: "" };  // 数字のうしろの単位
let driveInputsKey = "";  // いま描いてある入力欄の形（変わったときだけ描き直す）
function renderDriveShare() {
  const drivers = trip.members.filter(function (name) { return trip.drivers.includes(name); });
  const mode = shareMode(trip);
  $("drive-share-box").hidden = drivers.length < 2 || getDiscountRate(trip) === 0;
  $("share-mode").value = mode;
  const box = $("drive-inputs");
  box.hidden = mode === "equal";
  // 入力中に描き直すとキーボードが閉じるので、運転手か分け方が変わったときだけ作り直す
  const key = trip.id + "|" + mode + "|" + drivers.join(",");
  if (key !== driveInputsKey) {
    driveInputsKey = key;
    box.innerHTML = "";
    for (let i = 0; i < drivers.length; i++) {
      box.appendChild(makeDriveInput(drivers[i], mode));
    }
  }
  // 分けた結果を、％で見せる
  const weights = driveWeights(trip, drivers);
  const parts = drivers.map(function (name) {
    return name + " " + Math.round(weights[name] * 100) + "%";
  });
  const entered = drivers.some(function (name) { return driveAmount(trip, name) > 0; });
  if (mode !== "equal" && !entered) {
    $("share-note").textContent = "数字を入れるまでは、均等に分けます";
  } else {
    $("share-note").textContent = "割引（運転手1人分）を分け合います：" + parts.join("・");
  }
}

// ===== 運転した量を入れる欄を1人分つくる =====
function makeDriveInput(name, mode) {
  const label = document.createElement("label");
  label.append(name);
  const input = document.createElement("input");
  input.type = "number";
  input.min = "0";
  input.inputMode = "decimal";
  input.enterKeyHint = "done";
  const value = (trip.driveAmounts || {})[name];
  input.value = value === undefined ? "" : value;
  input.addEventListener("change", function () {
    trip.driveAmounts = trip.driveAmounts || {};
    trip.driveAmounts[name] = input.value;
    render();
  });
  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.isComposing) {
      input.blur();  // Enter でキーボードを閉じる
    }
  });
  label.appendChild(input);
  label.append(SHARE_UNITS[mode]);
  return label;
}

// ===== 何人かの負担額を、1つの文字にまとめる =====
function shareText(names, share) {
  const amounts = names.map(function (name) { return share[name]; });
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  if (max - min >= 1) {  // 人によって違う
    return Math.round(min).toLocaleString() + "〜" + Math.round(max).toLocaleString() + "円";
  }
  const rounded = Math.round(max);
  if (Math.abs(max - rounded) > 0.01) {  // 割り切れない
    return "約" + rounded.toLocaleString() + "円";
  }
  return rounded.toLocaleString() + "円";
}

// ===== 1人あたりの金額を描く =====
function renderSummary(result) {
  $("summary").hidden = trip.expenses.length === 0;
  if (trip.expenses.length === 0) {
    return;
  }
  const others = trip.members.filter(function (name) { return !trip.drivers.includes(name); });
  const everyone = shareText(trip.members, result.share);
  // 運転手とそれ以外の両方がいて、金額が違うときだけ分けて見せる
  const isSplit = trip.drivers.length > 0 && others.length > 0 && everyone.includes("〜");
  $("driver-box").hidden = !isSplit;
  if (isSplit) {
    $("per-person").textContent = shareText(others, result.share);
    $("per-driver").textContent = shareText(trip.drivers, result.share);
  } else {
    $("per-person").textContent = everyone;
  }
}

// ===== 支出のタブを描く =====
function renderExpenses() {
  const list = $("expense-list");
  list.innerHTML = "";
  if (trip.expenses.length === 0) {
    list.innerHTML = '<li class="empty">右下の ＋ から支出を追加してください</li>';
  }
  for (let i = 0; i < trip.expenses.length; i++) {
    const e = trip.expenses[i];
    let who = "割る人：" + e.participants.join("・");
    if (e.participants.length === trip.members.length) {
      who = "全員で割る";
    }
    // 1行目：項目のアイコン・名前・金額
    const head = document.createElement("div");
    head.className = "expense-head";
    head.innerHTML = icon(categoryIcon(e.category));
    const title = document.createElement("span");
    title.textContent = expenseName(e) + "　" + e.amount.toLocaleString() + "円";
    head.appendChild(title);
    // 2行目：払った人・割る人・割引の印
    const sub = document.createElement("div");
    sub.className = "expense-sub";
    sub.textContent = e.payer + "が払った／" + who;
    if (e.discount) {
      const mark = document.createElement("span");
      mark.className = "discount-mark";
      mark.innerHTML = icon("car", "small") + "割引";
      sub.appendChild(mark);
    }
    const body = document.createElement("div");
    body.className = "expense-body";
    body.appendChild(head);
    body.appendChild(sub);
    const item = document.createElement("div");
    item.className = "item expense-item";
    item.appendChild(body);
    list.appendChild(makeActionRow(item, function () { openExpenseDialog(e); }, function () { deleteExpense(e); }));
  }
}

// ===== グラフの棒1本をつくる =====
function makeBar(label, amount, max, type) {
  const row = document.createElement("div");
  row.className = "bar-row";
  const name = document.createElement("span");
  name.className = "bar-label";
  name.textContent = label;
  const track = document.createElement("div");
  track.className = "bar-track";
  const bar = document.createElement("div");
  bar.className = "bar " + type;
  bar.style.width = amount / max * 100 + "%";
  track.appendChild(bar);
  const value = document.createElement("span");
  value.className = "bar-value";
  value.textContent = amount.toLocaleString() + "円";
  row.appendChild(name);
  row.appendChild(track);
  row.appendChild(value);
  return row;
}

// ===== グラフのタブを描く =====
function renderChart(result) {
  const chart = $("chart");
  chart.innerHTML = "";
  if (trip.expenses.length === 0) {
    chart.innerHTML = '<p class="empty">支出を追加すると、グラフが出ます</p>';
    return;
  }
  let max = 0;  // いちばん長い棒の金額
  for (let i = 0; i < trip.members.length; i++) {
    const name = trip.members[i];
    max = Math.max(max, result.paid[name], result.paid[name] - result.balance[name]);
  }
  for (let i = 0; i < trip.members.length; i++) {
    const name = trip.members[i];
    const balance = result.balance[name];
    const box = document.createElement("button");  // 押すと計算式が出る
    box.className = "person";
    box.addEventListener("click", function () { openCalc(name); });
    const top = document.createElement("div");
    top.className = "person-top";
    const title = document.createElement("span");
    title.className = "with-icon";
    title.textContent = name;
    if (trip.drivers.includes(name)) {
      title.insertAdjacentHTML("beforeend", icon("car", "small"));  // 名前の後ろに車のアイコン
    }
    const diff = document.createElement("span");
    if (balance > 0) {
      diff.textContent = balance.toLocaleString() + "円 もらう";
    } else if (balance < 0) {
      diff.textContent = (-balance).toLocaleString() + "円 払う";
    } else {
      diff.textContent = "精算なし";
    }
    diff.textContent = diff.textContent + " ›";
    top.appendChild(title);
    top.appendChild(diff);
    box.appendChild(top);
    box.appendChild(makeBar("払った", result.paid[name], max, "paid"));
    box.appendChild(makeBar("負担", result.paid[name] - balance, max, "share"));
    chart.appendChild(box);
  }
}

// ===== 金額を文字にする（割り切れないときは「約」を付ける） =====
function yen(amount) {
  const rounded = Math.round(amount);
  const text = rounded.toLocaleString() + "円";
  return Math.abs(amount - rounded) > 0.01 ? "約" + text : text;
}

// ===== 計算式の1行をつくる（className で太字などを変える） =====
function calcLine(text, className) {
  const line = document.createElement("p");
  line.textContent = text;
  if (className) {
    line.className = className;
  }
  return line;
}

// ===== 運転手割引のしくみを、1つの文にする =====
function discountRuleText() {
  const drivers = trip.members.filter(function (name) { return trip.drivers.includes(name); });
  if (drivers.length === 0 || getDiscountRate(trip) === 0) {
    return "";
  }
  const percent = Math.round(getDiscountRate(trip) * 100);
  let text = "運転手割引：" + drivers[0] + "さんの1人分を" + percent + "％引きにします。";
  if (drivers.length >= 2) {
    text = "運転手割引：運転手1人分の" + percent + "％を割り引き、" + drivers.length + "人で分け合います（" + driveShareText(drivers) + "）。";
  }
  return text + "割り引いた分は、運転手以外の人で均等に負担します。割引をかけた支出だけが対象です。";
}

// ===== 1人の計算式をシートで見せる =====
function openCalc(name) {
  const result = calcTrip(trip);
  const box = $("calc-body");
  box.innerHTML = "";
  $("calc-title").textContent = name + "さんの計算";
  if (trip.drivers.includes(name)) {
    $("calc-title").insertAdjacentHTML("beforeend", icon("car", "small"));
  }
  $("calc-rule").textContent = discountRuleText();
  $("calc-rule").hidden = discountRuleText() === "";

  // 支出ごとの負担
  const shareParts = [];   // 負担の合計の式に使う金額
  const paidTitles = [];   // 自分が払った支出
  const skipped = [];      // 割る人に入っていない支出
  for (let i = 0; i < trip.expenses.length; i++) {
    const e = trip.expenses[i];
    if (e.payer === name) {
      paidTitles.push(expenseName(e) + " " + e.amount.toLocaleString() + "円");
    }
    if (!e.participants.includes(name)) {
      skipped.push(expenseName(e));
      continue;  // この支出は負担しないので、次の支出へ
    }
    const s = splitExpense(trip, e);
    const item = document.createElement("div");
    item.className = "calc-item";
    item.appendChild(calcLine(expenseName(e) + "　" + e.amount.toLocaleString() + "円", "calc-head"));
    item.appendChild(calcLine(e.amount.toLocaleString() + "円 ÷ " + e.participants.length + "人 ＝ " + yen(s.base)));
    if (s.discounted) {
      const percent = Math.round(s.rate * 100);
      item.appendChild(calcLine("割引 ＝ " + yen(s.base) + " × " + percent + "% ＝ " + yen(s.discountTotal)));
      if (s.drivers.includes(name)) {
        const weight = s.weights[name];
        let text = "運転手なので −" + yen(s.discountTotal * weight);
        if (s.drivers.length >= 2) {
          text = text + "（" + yen(s.discountTotal) + " × " + Math.round(weight * 100) + "%）";
        }
        item.appendChild(calcLine(text));
      } else {
        item.appendChild(calcLine("割引の分を負担 ＋" + yen(s.discountTotal / s.others.length) + "（" + yen(s.discountTotal) + " ÷ " + s.others.length + "人）"));
      }
    }
    item.appendChild(calcLine("→ " + yen(s.shares[name]), "calc-result"));
    box.appendChild(item);
    shareParts.push(yen(s.shares[name]).replace("約", ""));
  }
  if (skipped.length > 0) {
    box.appendChild(calcLine("割る人に入っていない支出：" + skipped.join("、"), "note"));
  }

  // 合計と精算
  const total = document.createElement("div");
  total.className = "calc-item calc-total";
  const share = result.share[name];
  const paid = result.paid[name];
  const raw = paid - share;  // 端数処理の前の差
  const balance = result.balance[name];
  let totalText = "負担の合計 ＝ " + yen(share);
  if (shareParts.length >= 2) {
    totalText = "負担の合計 ＝ " + shareParts.join(" ＋ ") + " ＝ " + yen(share);
  }
  total.appendChild(calcLine(totalText));
  let paidText = "払った額 ＝ " + paid.toLocaleString() + "円";
  if (paidTitles.length > 0) {
    paidText = paidText + "（" + paidTitles.join("、") + "）";
  }
  total.appendChild(calcLine(paidText));
  const sign = raw >= 0 ? "＋" : "−";
  total.appendChild(calcLine("差し引き ＝ 払った額 − 負担 ＝ " + sign + yen(Math.abs(raw))));
  // 端数の処理
  const unit = Number(trip.roundUnit);
  if (name === result.adjuster && result.gain > 0) {
    total.appendChild(calcLine("端数を受け取る人なので、ほかの人の端数の分 " + result.gain + "円おトクになります"));
  } else if (raw < 0 && balance !== Math.round(raw)) {
    total.appendChild(calcLine("払う額は" + unit + "円単位で切り上げます"));
  } else if (raw > 0 && balance !== Math.round(raw)) {
    total.appendChild(calcLine("もらう額は" + unit + "円単位で切り捨てます"));
  }
  let answer = "精算なし";
  if (balance > 0) {
    answer = balance.toLocaleString() + "円 もらう";
  } else if (balance < 0) {
    answer = (-balance).toLocaleString() + "円 払う";
  }
  total.appendChild(calcLine("→ " + answer, "calc-result"));
  box.appendChild(total);
  $("calc-dialog").showModal();
}

// ===== 精算のタブ：端数を受け取る人とルーレット =====
function renderRoulette(result) {
  $("roulette-box").hidden = result.gain === 0;  // 端数が出ないときは出さない
  if (result.needRoulette) {
    $("round-note").textContent = "端数（" + result.gain + "円）を受け取る人を、ルーレットで決めましょう（いまは仮に" + result.adjuster + "さん）";
  } else {
    $("round-note").textContent = "端数は" + result.adjuster + "さんで調整しています（" + result.gain + "円おトク）";
  }
  // 候補が2人以上のときだけ、名前とボタンを出す
  const names = $("roulette-names");
  names.innerHTML = "";
  names.hidden = result.candidates.length < 2;
  $("spin").hidden = result.candidates.length < 2;
  $("spin-text").textContent = result.needRoulette ? "ルーレットで決める" : "もう一度回す";
  for (let i = 0; i < result.candidates.length; i++) {
    const chip = document.createElement("span");
    chip.className = "name-chip";
    chip.textContent = result.candidates[i];
    chip.classList.toggle("on", !result.needRoulette && result.candidates[i] === result.adjuster);
    names.appendChild(chip);
  }
}

// ===== 光っている名前が、名前の欄の中で見えるようにスクロールする =====
function showChip(chip) {
  const box = $("roulette-names");
  if (chip.offsetTop < box.scrollTop) {
    box.scrollTop = chip.offsetTop;  // 上に隠れていたら、上へ
  } else if (chip.offsetTop + chip.offsetHeight > box.scrollTop + box.clientHeight) {
    box.scrollTop = chip.offsetTop + chip.offsetHeight - box.clientHeight;  // 下に隠れていたら、下へ
  }
}

// ===== ルーレットを回す（人数にかかわらず、3秒で止まる） =====
function spinRoulette() {
  const candidates = adjusterCandidates(trip);
  const chips = $("roulette-names").children;
  const count = candidates.length;
  const winner = Math.floor(Math.random() * count);  // 当たりの番号を先に決める
  const laps = Math.max(1, Math.ceil(12 / count));   // 少ないときは何周か（3人なら4周）、多いときは1周
  const lastStep = count * laps + winner;           // 光る場所が最後に止まる番号
  const duration = 3000;                            // 回る時間（ミリ秒）
  const start = performance.now();                  // 回し始めた時刻
  $("spin").disabled = true;
  function frame(now) {
    const progress = Math.min((now - start) / duration, 1);  // 進み具合（0 → 1）
    const eased = 1 - Math.pow(1 - progress, 3);             // はじめは速く、だんだん遅くする
    const step = Math.round(eased * lastStep);               // いま光らせる番号
    for (let i = 0; i < chips.length; i++) {
      chips[i].classList.toggle("on", i === step % count);
    }
    showChip(chips[step % count]);
    if (progress < 1) {
      requestAnimationFrame(frame);  // 次の画面の書きかえのときに、もう一度動かす
      return;
    }
    // 止まったら少し見せてから、結果を保存して描き直す
    setTimeout(function () {
      trip.adjuster = candidates[winner];
      $("spin").disabled = false;
      render();
    }, 700);
  }
  requestAnimationFrame(frame);
}

// ===== 精算のタブを描く =====
function renderTransfers(result) {
  const list = $("transfer-list");
  list.innerHTML = "";
  $("round-unit").value = trip.roundUnit;
  $("copy-text").hidden = true;
  renderRoulette(result);
  $("transfer-progress").hidden = result.transfers.length === 0;
  if (result.transfers.length === 0) {
    list.innerHTML = '<li class="empty">精算はありません</li>';
    return;
  }
  for (let i = 0; i < result.transfers.length; i++) {
    const transfer = result.transfers[i];
    const key = transferKey(transfer);
    const li = document.createElement("li");
    const label = document.createElement("label");
    label.className = "transfer-label";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = trip.doneTransfers.includes(key);
    li.classList.toggle("done", box.checked);
    box.addEventListener("change", function () { toggleItem(trip.doneTransfers, key); });
    const who = document.createElement("span");
    who.textContent = transfer.from + " → " + transfer.to;
    const amount = document.createElement("span");
    amount.className = "transfer-amount";
    amount.textContent = transfer.amount.toLocaleString() + "円";
    label.appendChild(box);
    label.appendChild(who);
    label.appendChild(amount);
    li.appendChild(label);
    list.appendChild(li);
  }
  $("transfer-progress").textContent = "支払いが済んだらチェック（" + result.transfers.length + "件中" + result.doneCount + "件 完了）";
  if (result.doneCount === result.transfers.length) {
    $("transfer-progress").innerHTML = icon("check", "small") + "すべての支払いが終わりました";
  }
}

// ===== 運転手どうしの分け方を、1行の文字にする（例：距離 たろう120km(60%)・はなこ80km(40%)） =====
function driveShareText(drivers) {
  const mode = shareMode(trip);
  const weights = driveWeights(trip, drivers);
  const entered = drivers.some(function (name) { return driveAmount(trip, name) > 0; });
  if (mode === "equal" || !entered) {
    return "分け方：均等（" + drivers.join("・") + "）";
  }
  const titles = { km: "距離", hour: "時間", ratio: "割合" };
  const parts = drivers.map(function (name) {
    return name + driveAmount(trip, name) + SHARE_UNITS[mode] + "(" + Math.round(weights[name] * 100) + "%)";
  });
  return "分け方：" + titles[mode] + " " + parts.join("・");
}

// ===== LINEに貼る文章をつくる =====
function makeCopyText() {
  const result = calcTrip(trip);
  const lines = ["🚗 " + trip.name, dateText(trip), "", "【支出】"];
  const discounted = [];  // 割引がかかった支出の名前
  for (let i = 0; i < trip.expenses.length; i++) {
    const e = trip.expenses[i];
    let line = expenseTitle(e) + " " + e.amount.toLocaleString() + "円／" + e.payer + "が払った";
    if (e.participants.length !== trip.members.length) {
      line = line + "（割る人：" + e.participants.join("・") + "）";
    }
    lines.push(line);
    if (splitExpense(trip, e).discounted) {
      discounted.push(expenseTitle(e));
    }
  }
  lines.push("合計 " + result.total.toLocaleString() + "円");
  if (discounted.length > 0) {
    const percent = Math.round(getDiscountRate(trip) * 100);
    const drivers = trip.members.filter(function (name) { return trip.drivers.includes(name); });
    if (drivers.length >= 2) {
      // 運転手1人分の割引を、運転の割合で分け合う
      lines.push("", "【運転手割引】1人分の" + percent + "％引きを、" + drivers.length + "人で分け合い");
      lines.push(driveShareText(drivers));
    } else {
      lines.push("", "【運転手割引】" + percent + "％引き（" + drivers.join("・") + "）");
    }
    lines.push("対象：" + discounted.join("、"));
  }
  lines.push("", "【誰が誰に払う？】");
  if (result.transfers.length === 0) {
    lines.push("精算はありません");
  }
  for (let i = 0; i < result.transfers.length; i++) {
    const transfer = result.transfers[i];
    let line = transfer.from + " → " + transfer.to + " " + transfer.amount.toLocaleString() + "円";
    if (trip.doneTransfers.includes(transferKey(transfer))) {
      line = "✅ " + line + "（支払い済み）";
    }
    lines.push(line);
  }
  // 端数を受け取る人（ルーレットで決めたときは、そう書く）
  if (result.gain !== 0) {
    let note = "端数（" + result.gain + "円）は" + result.adjuster + "さん";
    if (result.candidates.length >= 2 && !result.needRoulette) {
      note = note + "（ルーレットで決定🎯）";
    }
    lines.push("", note);
  }
  return lines.join("\n");
}

// ===== 結果を送るボタンの文字（共有メニューが使えるスマホかどうかで変える） =====
const SHARE_LABEL = navigator.share ? "結果を送る（LINEなど）" : "結果をコピー";

// ===== 結果を送る：スマホの共有メニューを開く（使えないときはコピー） =====
async function shareResult() {
  if (trip.expenses.length === 0) {
    showMessage("先に支出を追加してください");
    return;
  }
  const text = makeCopyText();
  if (navigator.share) {
    try {
      await navigator.share({ text: text });
    } catch (error) {
      if (error.name !== "AbortError") {  // AbortError は「共有をやめた」。それ以外の失敗ならコピーする
        copyResult(text);
      }
    }
    return;
  }
  copyResult(text);
}

// ===== 文章をコピーする =====
async function copyResult(text) {
  const button = $("share");
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "コピーしました";
  } catch (error) {
    // 自動でコピーできないときは、文章を出して手でコピーしてもらう
    $("copy-text").value = text;
    $("copy-text").hidden = false;
    $("copy-text").select();
    button.textContent = "上の文章を長押しでコピーしてください";
  }
  setTimeout(function () { button.textContent = SHARE_LABEL; }, 3000);
}

// ===== 項目のボタンを9つ並べる =====
for (let i = 0; i < CATEGORIES.length; i++) {
  const c = CATEGORIES[i];
  const label = document.createElement("label");
  label.className = "cat";
  label.innerHTML = '<input type="radio" name="category" value="' + c.value + '">' + icon(c.icon) + c.label;
  $("category-grid").appendChild(label);
}

// ===== ボタンを押したときの設定 =====
$("new-trip").addEventListener("click", function () { openTripDialog(null); });
$("edit-trip").addEventListener("click", function () { openTripDialog(trip); });
$("save-trip").addEventListener("click", saveTrip);
$("delete-trip").addEventListener("click", function () { deleteTrip(editingTrip); });
$("cancel-trip").addEventListener("click", function () { $("trip-dialog").close(); });
$("back").addEventListener("click", function () { location.hash = ""; });
$("spin").addEventListener("click", spinRoulette);
$("add-member").addEventListener("click", addMember);
$("save-member").addEventListener("click", saveMember);
$("cancel-member").addEventListener("click", function () { $("member-dialog").close(); });
$("close-calc").addEventListener("click", function () { $("calc-dialog").close(); });
$("new-expense").addEventListener("click", function () { openExpenseDialog(null); });
$("save-expense").addEventListener("click", saveExpense);
$("cancel-expense").addEventListener("click", closeExpenseDialog);
// Esc キーや、スマホの「戻る」で閉じようとしたときも確かめる
$("expense-dialog").addEventListener("cancel", function (event) {
  event.preventDefault();  // すぐには閉じない
  closeExpenseDialog();
});
$("share").textContent = SHARE_LABEL;
$("share").addEventListener("click", shareResult);
$("summary").addEventListener("click", function () {
  currentTab = "chart";
  render();
});

// ===== メニューと確認の窓の設定 =====
$("menu-edit").addEventListener("click", function () {
  $("row-menu").close();
  menuEdit();
});
$("menu-delete").addEventListener("click", function () {
  $("row-menu").close();
  menuDelete();
});
$("confirm-cancel").addEventListener("click", function () { $("confirm-dialog").close(); });
$("confirm-ok").addEventListener("click", function () {
  $("confirm-dialog").close();
  afterConfirm();
});
$("message-ok").addEventListener("click", function () { $("message-dialog").close(); });

// ===== シートや窓の外側を押したら閉じる設定 =====
const allDialogs = document.querySelectorAll("dialog");
for (let i = 0; i < allDialogs.length; i++) {
  const dialog = allDialogs[i];
  let isOutside = false;  // 外側を押し始めたか
  let isTyping = false;   // 文字を入力している途中だったか
  dialog.addEventListener("pointerdown", function (event) {
    const box = dialog.getBoundingClientRect();
    isOutside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    isTyping = document.activeElement.matches('input[type="text"], input[type="number"]');
  });
  dialog.addEventListener("click", function (event) {
    if (event.target !== dialog || !isOutside) {
      return;
    }
    if (isTyping) {
      document.activeElement.blur();  // 入力中なら、まずキーボードだけ閉じる
    } else if (dialog.id === "expense-dialog") {
      closeExpenseDialog();  // 支出のシートは、入力が変わっていたら確かめる
    } else {
      dialog.close();
    }
  });
}

// ===== 日付の欄の設定 =====
$("trip-start").addEventListener("change", function () {
  const start = $("trip-start").value;
  $("trip-end").min = start;
  $("trip-name-input").placeholder = defaultTripName();  // 日付に合わせて自動の名前も変える
  if ($("trip-end").value < start) {  // 終了日が前になったら、開始日に合わせる
    $("trip-end").value = start;
  }
});
const dateInputs = document.querySelectorAll('input[type="date"]');
for (let i = 0; i < dateInputs.length; i++) {
  dateInputs[i].addEventListener("click", function () {
    // パソコンでは、欄のどこを押してもカレンダーを開く（スマホは自動で開く）
    if (window.matchMedia("(pointer: fine)").matches) {
      dateInputs[i].showPicker();
    }
  });
}

// ===== 入力や選択が変わったときの設定 =====
// キーボードの Enter（改行・完了）を押すと、form の「送信」が起きる
// （日本語の変換を確定する Enter では起きない）
$("member-form").addEventListener("submit", function (event) {
  event.preventDefault();  // ページを読み直す、いつもの送信はしない
  if ($("member-name").value.trim() === "") {
    $("member-name").blur();  // 空のまま押したら、キーボードを閉じる
  } else {
    addMember();  // キーボードは出したまま、続けて追加できる
  }
});
$("share-mode").addEventListener("change", function () {
  trip.shareMode = $("share-mode").value;
  render();
});
$("discount-type").addEventListener("change", function () {
  trip.discountType = $("discount-type").value;
  render();
});
$("discount-percent").addEventListener("change", function () {
  trip.discountPercent = $("discount-percent").value;
  render();
});
$("round-unit").addEventListener("change", function () {
  trip.roundUnit = $("round-unit").value;
  render();
});

// ===== Enter（完了）でキーボードを閉じる設定 =====
const doneInputs = document.querySelectorAll('input[enterkeyhint="done"]');
for (let i = 0; i < doneInputs.length; i++) {
  doneInputs[i].addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.isComposing) {  // 変換の確定では閉じない
      doneInputs[i].blur();
    }
  });
}

// ===== スマホのキーボードが出ているかを、画面の高さで調べる =====
// キーボードが出ると、見えている部分の高さが大きく縮む。いちばん高かったときの75%より低ければ「出ている」
let fullHeight = 0;  // キーボードが出ていないときの高さ（いちばん高かった高さ）
let fullWidth = 0;   // そのときの幅（スマホを横にしたら、測り直すため）
function checkKeyboard() {
  const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  if (window.innerWidth !== fullWidth) {
    fullWidth = window.innerWidth;  // 向きが変わったら、高さを測り直す
    fullHeight = height;
  }
  fullHeight = Math.max(fullHeight, height);
  document.documentElement.classList.toggle("keyboard-open", height < fullHeight * 0.75);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", checkKeyboard);
}
window.addEventListener("resize", checkKeyboard);
checkKeyboard();

// ===== ほかの場所を触ったら、スワイプを元に戻す設定 =====
let closedRow = null;  // いま触って元に戻した行
document.addEventListener("pointerdown", function (event) {
  closedRow = null;
  const rows = document.querySelectorAll(".swipe");
  for (let i = 0; i < rows.length; i++) {
    const isDelete = rows[i].lastChild.contains(event.target);  // その行の赤い削除ボタンか
    if (rows[i].scrollLeft > 0 && !isDelete) {
      rows[i].scrollTo({ left: 0, behavior: "smooth" });
      if (rows[i].contains(event.target)) {
        closedRow = rows[i];
      }
    }
  }
});
document.addEventListener("click", function (event) {
  // 開いた行そのものを押したときは、元に戻すだけにする（中は開かない）
  if (closedRow !== null && closedRow.contains(event.target)) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

// ===== タブを押したときの設定 =====
const tabButtons = document.querySelectorAll(".tab");
for (let i = 0; i < tabButtons.length; i++) {
  tabButtons[i].addEventListener("click", function () {
    currentTab = tabButtons[i].dataset.tab;
    render();
  });
}

// ===== 使い方（チュートリアル） =====
const TUTORIAL_KEY = "drive-split-tutorial";  // 見終わったかを保存する名前
let slideIndex = 0;  // いま見ているスライドの番号（0から数える）

// ----- スライドを1枚だけ見せる -----
function showSlide(index) {
  const slides = document.querySelectorAll(".slide");
  slideIndex = Math.max(0, Math.min(index, slides.length - 1));  // 0〜最後の番号に収める
  const dots = $("dots");
  dots.innerHTML = "";
  for (let i = 0; i < slides.length; i++) {
    slides[i].classList.toggle("on", i === slideIndex);  // いまのスライドだけ見せる
    const dot = document.createElement("span");
    dot.classList.toggle("on", i === slideIndex);
    dots.appendChild(dot);
  }
  const isLast = slideIndex === slides.length - 1;
  $("slide-prev").disabled = slideIndex === 0;  // 最初のスライドでは「前へ」を押せない
  $("slide-next").disabled = isLast;            // 最後のスライドでは「次へ」を押せない
  $("tutorial-skip").hidden = isLast;           // 最後は「はじめる」があるので、スキップを隠す
}

// ----- チュートリアルを開く -----
function openTutorial() {
  showSlide(0);
  $("tutorial-dialog").showModal();
}

// ----- お試しの割り勘を開く（なければ作る） -----
const SAMPLE_ID = "sample";
function openSample() {
  let sample = null;
  for (let i = 0; i < trips.length; i++) {
    if (trips[i].id === SAMPLE_ID) {
      sample = trips[i];
    }
  }
  if (sample === null) {
    sample = createTrip("お試し：箱根ドライブ", "", "");
    sample.id = SAMPLE_ID;
    sample.members = ["たろう", "はなこ", "じろう", "ゆうた"];
    sample.drivers = ["たろう"];
    const all = sample.members;  // 割る人は全員（.slice() で、支出ごとに別の配列にする）
    sample.expenses = [
      { category: "⛽ ガソリン代", memo: "", amount: 4800, payer: "たろう", participants: all.slice(), discount: true },
      { category: "🛣️ 高速代", memo: "", amount: 3600, payer: "はなこ", participants: all.slice(), discount: true },
      { category: "🅿️ 駐車場代", memo: "芦ノ湖", amount: 1000, payer: "たろう", participants: all.slice(), discount: true },
      { category: "🍙 飲食代", memo: "そば屋", amount: 6400, payer: "じろう", participants: all.slice(), discount: false }
    ];
    trips.push(sample);
    saveData();
  }
  $("tutorial-dialog").close();
  location.hash = SAMPLE_ID;
}

$("open-tutorial").addEventListener("click", openTutorial);
$("slide-prev").addEventListener("click", function () { showSlide(slideIndex - 1); });
$("slide-next").addEventListener("click", function () { showSlide(slideIndex + 1); });
$("tutorial-skip").addEventListener("click", function () { $("tutorial-dialog").close(); });
$("tutorial-start").addEventListener("click", function () { $("tutorial-dialog").close(); });
$("tutorial-sample").addEventListener("click", openSample);
// 閉じたら（どの閉じ方でも）「見終わった」と保存し、次からは自動で出さない
$("tutorial-dialog").addEventListener("close", function () {
  localStorage.setItem(TUTORIAL_KEY, "done");
});
// 左右にスワイプしてもスライドを切りかえる
let slideStartX = null;  // 指を置いた横の位置
$("slides").addEventListener("pointerdown", function (event) { slideStartX = event.clientX; });
$("slides").addEventListener("pointerup", function (event) {
  if (slideStartX === null) {
    return;
  }
  const moved = event.clientX - slideStartX;  // マイナスなら左へ動かした
  slideStartX = null;
  if (moved < -40) {
    showSlide(slideIndex + 1);
  } else if (moved > 40) {
    showSlide(slideIndex - 1);
  }
});

// ===== 時間で変わる空 =====
// 今の時刻から、朝・昼・夕方・夜のどれかを返す
function timeOfDay() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 10) return "morning";
  if (hour >= 10 && hour < 16) return "day";
  if (hour >= 16 && hour < 19) return "evening";
  return "night";
}
// スマホの上のふち（時計などが出る帯）の色。空のいちばん上の色に合わせる
const THEME_COLORS = { morning: "#9fc9f5", day: "#4f9fec", evening: "#4a3f8f", night: "#070d24" };
// <html data-time="…"> を書きかえると、CSS の色がまとめて変わる
function updateSky() {
  const time = timeOfDay();
  document.documentElement.dataset.time = time;
  $("theme-color").content = THEME_COLORS[time];
}
updateSky();
setInterval(updateSky, 60000);
document.addEventListener("visibilitychange", updateSky);
// 最初の色が付いてから、ゆっくり変わる設定をオンにする
requestAnimationFrame(function () {
  requestAnimationFrame(function () {
    document.documentElement.classList.add("sky-ready");
  });
});

// ===== 街灯（見る角度で、向きが変わって見える） =====
// 街灯の腕は、道路のほう（手前）へのびている。画面の右では右向き、正面では縮み、左では左向きに見える。
// 長さの単位は、景色の絵と同じ（たて210）
const LAMP = { every: 300, first: 150, top: 102, eye: 150, far: 100, spread: 95 };  // 間かく・1本目の位置・高さ・目の高さ・目までの距離・広がり方
const lampBox = $("lamps");
const roadside = document.querySelector(".roadside");
let lampWidth = 0;  // 画面の横はば（絵の単位）

// 点の並びを、SVG の線の書き方（M…L…）にする
function linePath(points) {
  return "M" + points.map(function (p) { return p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("L");
}
// 柱が x にあるとき、「手前へ depth・高さ y・横へ side」の点が、画面のどこに見えるか
function lampPoint(x, depth, y, side) {
  const zoom = LAMP.far / (LAMP.far - depth);  // 手前のものほど大きく見える
  const shift = LAMP.spread * Math.tanh((x - lampWidth / 2) / LAMP.spread);
  return [x + shift * (zoom - 1) + side * zoom, LAMP.eye + (y - LAMP.eye) * zoom];
}
// 点の集まりの、いちばん外側だけをつなぐ（街灯の笠の形）
function outline(points) {
  const sorted = points.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
  function half(list) {
    const out = [];
    list.forEach(function (p) {
      while (out.length > 1) {
        const a = out[out.length - 2];
        const b = out[out.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    });
    return out.slice(0, -1);
  }
  return half(sorted).concat(half(sorted.slice().reverse()));
}
// 街灯1本を、x の位置に描く
function drawLamp(lamp, x) {
  const top = LAMP.top;
  const arm = [lampPoint(x, 0, 165, 0)];
  for (let i = 0; i <= 8; i++) {
    const k = i / 8;
    arm.push(lampPoint(x, 10 * k * k, top + 9 * (1 - k) * (1 - k), 0));
  }
  arm.push(lampPoint(x, 13, top, 0));
  const corners = [];
  [11, 20].forEach(function (depth) {
    [top - 1.6, top + 0.8].forEach(function (y) {
      corners.push(lampPoint(x, depth, y, -2.1), lampPoint(x, depth, y, 2.1));
    });
  });
  const under = top + 0.8;
  const center = lampPoint(x, 15.5, top + 1, 0);
  const [glow, pole, head, light] = lamp.children;
  glow.setAttribute("cx", center[0].toFixed(1));
  glow.setAttribute("cy", center[1].toFixed(1));
  pole.setAttribute("d", linePath(arm));
  head.setAttribute("d", linePath(outline(corners)) + "Z");
  light.setAttribute("d", linePath([lampPoint(x, 12, under, -1.7), lampPoint(x, 12, under, 1.7), lampPoint(x, 19.4, under, 1.7), lampPoint(x, 19.4, under, -1.7)]) + "Z");
}
// 道ばたの絵（CSS の動き）が今どこまで流れたかを見て、街灯を同じだけ動かす
function drawLamps() {
  const moving = roadside.getAnimations().find(function (a) { return a.animationName === "flow"; });
  const seconds = moving ? (moving.currentTime || 0) / 1000 : 0;
  const moved = (seconds * 600 / 14) % LAMP.every;  // 14秒で600流れる
  Array.from(lampBox.children).forEach(function (lamp, i) {
    const x = LAMP.first + i * LAMP.every - moved;
    const visible = x > -50 && x < lampWidth + 50;
    lamp.style.display = visible ? "" : "none";  // 画面の外にいる間は、かくして描かない（スマホを軽くするため）
    if (visible) drawLamp(lamp, x);
  });
  return Boolean(moving);
}
// 画面の大きさに合わせて、いる本数だけ街灯を用意する
function setUpLamps() {
  const box = lampBox.getBoundingClientRect();
  if (!box.height) return;
  lampWidth = box.width / box.height * 210;
  lampBox.setAttribute("viewBox", "0 0 " + lampWidth.toFixed(1) + " 210");
  const one = '<g><circle class="lamp-glow" r="20" fill="url(#g-glow)"/><path class="pole"/><path class="lamp-head"/><path class="lamp"/></g>';
  lampBox.innerHTML = one.repeat(Math.ceil(lampWidth / LAMP.every) + 1);
  drawLamps();
}
// 毎回の書きかえに合わせて動かす。画面が見えていない間は、ブラウザが自動で止める
function moveLamps() {
  if (drawLamps()) {
    requestAnimationFrame(moveLamps);
  }
}
setUpLamps();
window.addEventListener("resize", setUpLamps);
// ----- 流れる景色を画像にする -----
// SVG のまま動かすと、Firefox が毎回描き直して重い。今の時間帯の色で画像を作り、それを流す
let sceneryTime = "";  // いま描いてある時間帯

// 絵の部品（<pattern>）を、色を書きこんだ画像の URL にする
function pictureUrl(id) {
  const pattern = $(id);
  const colors = {};
  pattern.querySelectorAll("[class]").forEach(function (part) {
    const name = part.getAttribute("class");
    if (!colors[name]) colors[name] = "." + name + "{fill:" + getComputedStyle(part).fill + "}";
  });
  const width = pattern.getAttribute("width");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="210" viewBox="0 0 ' + width + ' 210">'
    + "<style>" + Object.values(colors).join("") + "</style>" + pattern.innerHTML + "</svg>";
  return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
}
// 時間帯が変わったら、新しい色の画像を上に重ね、3秒かけて入れかえる
function drawScenery() {
  const time = document.documentElement.dataset.time;
  if (time === sceneryTime) return;
  sceneryTime = time;
  document.querySelectorAll(".flow").forEach(function (flow) {
    const url = pictureUrl(flow.dataset.picture);
    const image = new Image();
    image.onload = function () {
      if (time !== sceneryTime) return;  // 読みこむ間に、また時間帯が変わった
      const old = Array.from(flow.children);
      const layer = document.createElement("div");
      layer.style.backgroundImage = "url(" + url + ")";
      flow.appendChild(layer);
      if (!old.length) return;
      layer.style.opacity = 0;
      layer.getBoundingClientRect();  // ここで一度「透明」を反映させてから、見えるようにする
      layer.style.opacity = 1;
      setTimeout(function () {
        old.forEach(function (o) {
          URL.revokeObjectURL(o.style.backgroundImage.slice(5, -2));  // 使い終わった画像を片づける
          o.remove();
        });
      }, 3200);
    };
    image.src = url;
  });
}
drawScenery();
new MutationObserver(drawScenery).observe(document.documentElement, { attributeFilter: ["data-time"] });

// 「動きを減らす」設定の人には、止めた絵を見せる。設定を戻したら、また動かす
const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
if (!lessMotion.matches) {
  requestAnimationFrame(moveLamps);
}
lessMotion.addEventListener("change", function () { requestAnimationFrame(moveLamps); });

// ===== 字を上下のまん中にそろえる =====
// フォントは、字の上と下に「すきま」を持っている。その大きさが上下で違うと、
// ボタンの真ん中に置いても、字が少し上や下にずれて見える。
// そこで、スマホに入っているフォントの字の形を測り、すきまを上下同じにしたフォント（OtsuText）を作る。
// [表の名前, 太字の名前] … 上から順に探し、最初に見つかったフォントを使う
const FONT_CANDIDATES = [
  ["Hiragino Sans W3", "HiraginoSans-W3", "Hiragino Sans W6", "HiraginoSans-W6"],                  // iPhone・Mac
  ["Noto Sans CJK JP Regular", "NotoSansCJKjp-Regular", "Noto Sans CJK JP Bold", "NotoSansCJKjp-Bold"],  // Android
  ["Noto Sans JP Regular", "NotoSansJP-Regular", "Noto Sans JP Bold", "NotoSansJP-Bold"],
  ["Meiryo", "Meiryo", "Meiryo Bold", "Meiryo-Bold"]                                               // Windows
];
async function fixTextCenter() {
  if (!("FontFace" in window)) {
    return;  // 古いブラウザでは何もしない（いつものフォントのまま）
  }
  const canvas = document.createElement("canvas").getContext("2d");
  for (let i = 0; i < FONT_CANDIDATES.length; i++) {
    const names = FONT_CANDIDATES[i];
    const regular = 'local("' + names[0] + '"), local("' + names[1] + '")';
    const bold = 'local("' + names[2] + '"), local("' + names[3] + '")';
    // ① そのフォントがスマホに入っているか確かめる
    const probe = new FontFace("OtsuProbe" + i, regular);
    try {
      await probe.load();
    } catch (error) {
      continue;  // 入っていなければ、次の候補へ
    }
    document.fonts.add(probe);
    // ② アプリでよく使う字をまとめて、100pxの大きさで測る（字の上のはしと下のはしが分かる）
    canvas.font = '100px "OtsuProbe' + i + '"';
    const m = canvas.measureText("割り勘の支出と精算、追加・削除。運転手メンバー");
    document.fonts.delete(probe);
    if (m.fontBoundingBoxAscent === undefined) {
      return;  // 測れないブラウザでは何もしない
    }
    const total = (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) / 100;  // 1行の高さ（字の大きさの何倍か）
    const center = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 / 100;  // 字の真ん中が、線（ベースライン）からどれだけ上か
    // ③ 字の真ん中が行の真ん中に来るように、上と下のすきまを決め直す
    const options = {
      ascentOverride: ((total / 2 + center) * 100).toFixed(2) + "%",
      descentOverride: ((total / 2 - center) * 100).toFixed(2) + "%",
      lineGapOverride: "0%"
    };
    const faces = [
      new FontFace("OtsuText", regular, Object.assign({ weight: "400" }, options)),
      new FontFace("OtsuText", bold, Object.assign({ weight: "700" }, options))
    ];
    for (let j = 0; j < faces.length; j++) {
      try {
        await faces[j].load();
        document.fonts.add(faces[j]);
      } catch (error) {
        // 太字が入っていないスマホもある。そのときは、表の字を太くして使う
      }
    }
    document.documentElement.classList.add("text-fix");
    return;
  }
}

// ===== ホーム画面に追加の案内 =====
const INSTALL_KEY = "drive-split-install";  // 案内を閉じたかを保存する名前
// ホーム画面のアイコンから開いているか（true／false）
const isStandalone = window.matchMedia("(display-mode: standalone)").matches;
// 使っているスマホの種類（iPad は Mac と名乗るので、指でさわれるかも見る）
const isIPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(navigator.userAgent);
let installEvent = null;  // Chrome がくれる「追加の窓を出す道具」

// アイコンから開いたときは、画面のいちばん下の帯の後ろまでページを広げる（CSS の --safe-b とセット）
if (isStandalone) {
  document.querySelector('meta[name="viewport"]').content += ", viewport-fit=cover";
}

// ----- 自分で作った割り勘があるか（お試しは数えない） -----
function hasOwnTrip() {
  return trips.some(function (t) { return t.id !== SAMPLE_ID; });
}

// ----- 一覧の下に案内のカードを足す -----
function addInstallCard(list) {
  if (isStandalone || localStorage.getItem(INSTALL_KEY) !== null) {
    return;
  }
  // iPhone はデータが引き継がれないので、作る前から出す。Android は1件作ったあとに出す
  if (!isIPhone && !(isAndroid && hasOwnTrip())) {
    return;
  }
  const card = document.createElement("li");
  card.className = "install-card";
  card.innerHTML = '<img src="icons/icon-192.png" alt="">'
    + '<div class="install-text"><span></span><button>追加のしかた</button></div>'
    + '<button class="install-close" aria-label="案内を閉じる"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18"/></svg></button>';
  card.querySelector("span").textContent = isIPhone && !hasOwnTrip()
    ? "割り勘を作る前に、ホーム画面に追加するのがおすすめです"
    : "ホーム画面に追加すると、アプリのようにすぐ開けます";
  card.querySelector(".install-text button").addEventListener("click", openInstall);
  card.querySelector(".install-close").addEventListener("click", closeInstallCard);
  list.appendChild(card);
}

// ----- 案内を閉じて、次からは出さない -----
function closeInstallCard() {
  localStorage.setItem(INSTALL_KEY, "closed");
  renderHome();
}

// ----- 「追加のしかた」を押したとき -----
function openInstall() {
  if (installEvent !== null) {
    installEvent.prompt();  // Chrome は、本物の追加の窓を出せる
    installEvent = null;    // 1回しか使えない。次に押したときは手順を出す
    return;
  }
  let steps = ["画面の上か下にある「⋮」（メニュー）を押す", "「ホーム画面に追加」か「インストール」を押す", "出てきた窓で「追加」か「インストール」を押す"];
  let note = "いま使っているブラウザから追加すれば、作った割り勘もそのまま見られます。";
  if (isIPhone) {
    steps = ["共有ボタン（四角から上向きの矢印が出ているマーク）を押す。見つからないときは「…」の中を見る", "「ホーム画面に追加」を押す", "右上の「追加」を押す"];
    note = "iPhone では、いまの画面で作った割り勘は引き継がれません。追加したあとは、ホーム画面のアイコンから開いて使ってください。";
  }
  $("install-steps").innerHTML = "";
  for (let i = 0; i < steps.length; i++) {
    const item = document.createElement("li");
    item.textContent = steps[i];
    $("install-steps").appendChild(item);
  }
  $("install-note").textContent = note + "LINE などの中で開いているときは、先に Safari や Chrome で開き直してください。";
  $("install-dialog").showModal();
}

$("close-install").addEventListener("click", function () { $("install-dialog").close(); });
// Chrome が「追加できます」と知らせてきたら、道具を取っておく
window.addEventListener("beforeinstallprompt", function (event) {
  event.preventDefault();  // Chrome が自動で出す案内は止める
  installEvent = event;
});
// 追加が終わったら、案内を消す
window.addEventListener("appinstalled", closeInstallCard);

// ----- 保存したデータを勝手に消さないよう、ブラウザにお願いする -----
// 割り勘を作ったときに呼ぶ。Firefox は許可の窓を出すので、アイコンから開いている人にだけお願いする
async function askToKeepData() {
  if (!isStandalone || !navigator.storage || !navigator.storage.persist) {
    return;
  }
  if (!(await navigator.storage.persisted())) {  // もう許可されていれば、何もしない
    navigator.storage.persist();
  }
}

// ===== 最初に動かす =====
window.addEventListener("hashchange", showScreen);
fixTextCenter();
loadData();
showScreen();
// 初めて開いたときだけ、使い方を自動で出す
if (localStorage.getItem(TUTORIAL_KEY) === null) {
  openTutorial();
}

// ===== ホーム画面に追加できるようにする（PWA） =====
// Service Worker（sw.js）を登録する。HTTPS か localhost でしか動かない
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(function () {
    // 登録できなくても、アプリはふつうに使える
  });
}
