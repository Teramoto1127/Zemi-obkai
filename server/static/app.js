// 石橋研 OB・OG会 幹事支援アプリ - サーバー版フロントエンド
// データはサーバーの SQLite に保存され、API経由で読み書きします
let S = { tasks: [], responses: [], notes: [], roster: [], users: [], anchor: { year: 2027, remainder: 0}, me: null};

async function api(path, body) {
const res = await fetch(path, body === undefined? {}: {
method: "POST", headers: { "Content-Type": "application/json"}, body: JSON.stringify(body),
});
const data = await res.json().catch(() => ({}));
if (!res.ok) throw new Error(data.error || `エラー (${res.status})`);
return data;
}
async function reload() { S = await api("/api/state"); renderAll();}

// ---- 共通の計算（表示用。配属の確定計算はサーバー側でも行います） ----
function gradYearOf(enrollYear, duration) { return Number(enrollYear) + Number(duration);}
function groupOf(gradYear) { return ((Number(gradYear) % 5) + 5) % 5;}
function kanjiRemainder(year) {
return (((year - S.anchor.year + S.anchor.remainder) % 5) + 5) % 5;
}
function nextKanjiYear(myGroup, fromYear) {
for (let y = fromYear; y < fromYear + 5; y++) if (kanjiRemainder(y) === myGroup) return y;
return null;
}

// ---- タブ ----
document.querySelectorAll(".tabs button").forEach(btn => {
btn.addEventListener("click", () => {
document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("active", b === btn));
document.querySelectorAll(".panel").forEach(p => p.classList.toggle("active", p.id === btn.dataset.tab));
});
});

// ---- 幹事年判定 ----
function exampleYears(remainder) {
const years = [];
for (let y = 2000; y <= 2030 && years.length < 4; y++) if (y % 5 === remainder) years.push(y);
return years.join("・") + " 年卒など";
}
function renderKanji() {
const year = Number(document.getElementById("eventYear").value);
if (!year) return;
const r = kanjiRemainder(year);
document.getElementById("kanjiResult").innerHTML =
`<strong>${year}年の幹事は、卒業年を5で割った余りが ${r} のグループです。</strong><br>該当例：${exampleYears(r)}`;
const tbody = document.querySelector("#rotationTable tbody");
tbody.innerHTML = "";
for (let y = year; y < year + 5; y++) {
tbody.insertAdjacentHTML("beforeend", `<tr><td>${y}年</td><td>余り ${kanjiRemainder(y)}</td><td>${exampleYears(kanjiRemainder(y))}</td></tr>`);
}
renderMyBanner(year);
}
function renderMyBanner(eventYear) {
const banner = document.getElementById("myGroupBanner");
const me = S.me;
if (!me) { banner.innerHTML = "ログインすると、あなたのグループと幹事年がここに表示されます。「ログイン／登録」タブからどうぞ。"; return;}
const year = eventYear || Number(document.getElementById("eventYear").value) || new Date().getFullYear();
const isMine = kanjiRemainder(year) === me.group;
const next = nextKanjiYear(me.group, new Date().getFullYear());
banner.innerHTML = `あなたは <span class="group-badge">余り ${me.group} グループ</span>（${me.gradYear}年卒）です。<br>` +
(isMine? `<strong>${year}年はあなたのグループが幹事年です。</strong>`: `${year}年の幹事は別のグループです。あなたのグループの直近の幹事年は <strong>${next}年</strong> です。`);
}
document.getElementById("eventYear").addEventListener("input", renderKanji);
// 基準の変更はログイン時のみサーバーへ保存
let anchorTimer;
["anchorYear", "anchorRemainder"].forEach(id =>
document.getElementById(id).addEventListener("input", () => {
S.anchor = { year: Number(document.getElementById("anchorYear").value), remainder: Number(document.getElementById("anchorRemainder").value)};
renderKanji();
if (S.me) { clearTimeout(anchorTimer); anchorTimer = setTimeout(() => api("/api/settings", { anchorYear: S.anchor.year, anchorRemainder: S.anchor.remainder}).catch(() => {}), 600);}
}));

// ---- 認証 ----
function renderAuth() {
const me = S.me;
document.getElementById("authBar").textContent = me
? `ログイン中：${me.name}（${me.gradYear}年卒／余り${me.group}グループ）`: "未ログイン";
document.getElementById("authForms").hidden =!!me;
document.getElementById("myPage").hidden =!me;
if (me) {
const next = nextKanjiYear(me.group, new Date().getFullYear());
document.getElementById("myInfo").innerHTML =
`<strong></strong> さん<br>入学年：${me.enrollYear}年／修業年数：${me.duration}年<br>卒業年：${me.gradYear}年 → <span class="group-badge">余り ${me.group} グループ</span> に配属<br>直近の幹事年：<strong>${next}年</strong>`;
document.querySelector("#myInfo strong").textContent = me.name;
const wrap = document.getElementById("groupMembers");
wrap.innerHTML = "";
for (let g = 0; g < 5; g++) {
const members = S.users.filter(u => u.group === g);
const d = document.createElement("div"); d.className = "note";
d.innerHTML = `<span class="badge">余り ${g} グループ</span><p></p>`;
d.querySelector("p").textContent = members.length
? members.map(u => `${u.name}（${u.gradYear}年卒）`).join("、"): "まだいません";
wrap.appendChild(d);
}
const f = document.getElementById("rsvpForm");
f.querySelector('[name="name"]').value = me.name;
f.querySelector('[name="gradYear"]').value = me.gradYear;
}
renderMyBanner();
}
function authMsg(t) { document.getElementById("authMsg").textContent = t;}

const regForm = document.getElementById("registerForm");
function updateRegisterPreview() {
const y = Number(regForm.enrollYear.value), d = Number(regForm.duration.value);
document.getElementById("registerPreview").textContent = (y && d)
? `→ 卒業年は ${gradYearOf(y, d)} 年、余り ${groupOf(gradYearOf(y, d))} グループに配属されます`: "";
}
["enrollYear", "duration"].forEach(n => regForm[n].addEventListener("input", updateRegisterPreview));

regForm.addEventListener("submit", async e => {
e.preventDefault();
const f = new FormData(e.target);
try {
const { user} = await api("/api/register", {
name: f.get("name"), email: f.get("email"), password: f.get("password"),
enrollYear: Number(f.get("enrollYear")), duration: Number(f.get("duration")),
});
e.target.reset(); updateRegisterPreview();
await reload();
alert(`登録しました。${user.gradYear}年卒、余り${user.group}グループに配属されました。`);
} catch (err) { authMsg(err.message);}
});
document.getElementById("loginForm").addEventListener("submit", async e => {
e.preventDefault();
const f = new FormData(e.target);
try {
await api("/api/login", { email: f.get("email"), password: f.get("password")});
e.target.reset(); authMsg(""); await reload();
} catch (err) { authMsg(err.message);}
});
document.getElementById("logoutBtn").addEventListener("click", async () => { await api("/api/logout", {}); await reload();});

// ---- タスク（追加・完了・削除はログインが必要） ----
function renderTasks() {
const list = document.getElementById("taskList");
list.innerHTML = "";
for (const ev of ["懇親会", "OB会"]) {
list.insertAdjacentHTML("beforeend", `<h3>${ev}</h3>`);
S.tasks.filter(t => t.event === ev).forEach(t => {
const row = document.createElement("div");
row.className = "task" + (t.done? " done": "");
row.innerHTML = `<input type="checkbox" ${t.done? "checked": ""} aria-label="完了">
<div><div class="task-title"></div><div class="task-meta">期限：${t.due || "未定"}／担当：${t.assignee || "未定"}</div></div>
<button class="task-del" type="button">削除</button>`;
row.querySelector(".task-title").textContent = t.title;
row.querySelector("input").addEventListener("change", async e => {
try { await api("/api/tasks/toggle", { id: t.id, done: e.target.checked}); await reload();}
catch (err) { alert(err.message); await reload();}
});
row.querySelector(".task-del").addEventListener("click", async () => {
try { await api("/api/tasks/delete", { id: t.id}); await reload();}
catch (err) { alert(err.message);}
});
list.appendChild(row);
});
}
const done = S.tasks.filter(t => t.done).length, total = S.tasks.length;
const pct = total? Math.round(done / total * 100): 0;
document.getElementById("taskProgressBar").style.width = pct + "%";
document.getElementById("taskProgressText").textContent = `${done} / ${total} 件完了（${pct}%）` + (S.me? "": "（追加・変更にはログインが必要です）");
document.getElementById("homeProgress").textContent = `${done} / ${total} 件完了`;
}
document.getElementById("taskForm").addEventListener("submit", async e => {
e.preventDefault();
const f = new FormData(e.target);
try {
await api("/api/tasks", { event: f.get("event"), title: f.get("title"), due: f.get("due"), assignee: f.get("assignee")});
e.target.reset(); await reload();
} catch (err) { alert(err.message);}
});

// ---- 出欠（ログイン不要で回答可） ----
function renderRsvp() {
const sum = { ob: 0, obPeople: 0, party: 0, partyPeople: 0};
for (const r of S.responses) {
if (r.ob === "参加") { sum.ob++; sum.obPeople += Number(r.count);}
if (r.party === "参加") { sum.party++; sum.partyPeople += Number(r.count);}
}
document.getElementById("rsvpSummary").innerHTML =
`回答 ${S.responses.length} 件<br>OB会：参加 ${sum.ob} 人（人数合計 ${sum.obPeople}）<br>懇親会：参加 ${sum.party} 人（人数合計 ${sum.partyPeople}）`;
const list = document.getElementById("rsvpList");
list.innerHTML = S.responses.map(r =>
`<div class="note"><span class="badge">${r.gradYear}年卒</span><h4></h4><p>人数 ${r.count}／OB会：${r.ob}／懇親会：${r.party}</p></div>`).join("");
list.querySelectorAll("h4").forEach((h, i) => h.textContent = S.responses[i].name);
const roster = [...S.roster,...S.users.map(u => ({ name: u.name, gradYear: u.gradYear}))];
const answered = new Set(S.responses.map(r => r.name));
const unanswered = roster.filter(p =>!answered.has(p.name));
document.getElementById("unansweredList").innerHTML =
unanswered.map(p => `<li>${p.name}（${p.gradYear}年卒）</li>`).join("") || "<li>全員回答済みです</li>";
return unanswered;
}
document.getElementById("rsvpForm").addEventListener("submit", async e => {
e.preventDefault();
const f = new FormData(e.target);
try {
await api("/api/responses", { name: f.get("name"), gradYear: Number(f.get("gradYear")), count: Number(f.get("count")), ob: f.get("ob"), party: f.get("party")});
e.target.reset(); e.target.count.value = 1; await reload();
} catch (err) { alert(err.message);}
});
document.getElementById("remindBtn").addEventListener("click", async () => {
const unanswered = renderRsvp();
const text = `OB・OG会の出欠回答のお願い\n未回答の皆さまへ。お手数ですが、リンクからご回答をお願いします。対象：${unanswered.map(p => p.name).join("、") || "なし"}`;
try { await navigator.clipboard.writeText(text); document.getElementById("remindMsg").textContent = "再通知文をコピーしました。LINEやメールに貼って送れます。";}
catch { document.getElementById("remindMsg").textContent = text;}
});

// ---- 引き継ぎノート（追加はログインが必要） ----
function renderNotes() {
const list = document.getElementById("noteList");
list.innerHTML = "";
S.notes.forEach(n => {
const d = document.createElement("div"); d.className = "note";
d.innerHTML = `<span class="badge"></span><h4></h4><p></p>`;
d.querySelector(".badge").textContent = n.category;
d.querySelector("h4").textContent = n.title;
d.querySelector("p").textContent = n.body;
list.appendChild(d);
});
}
document.getElementById("noteForm").addEventListener("submit", async e => {
e.preventDefault();
const f = new FormData(e.target);
try {
await api("/api/notes", { category: f.get("category"), title: f.get("title"), body: f.get("body")});
e.target.reset(); await reload();
} catch (err) { alert(err.message);}
});

function renderAll() {
document.getElementById("anchorYear").value = S.anchor.year;
document.getElementById("anchorRemainder").value = S.anchor.remainder;
renderKanji(); renderTasks(); renderRsvp(); renderNotes(); renderAuth();
}
reload().catch(err => { document.getElementById("authBar").textContent = "サーバーに接続できませんでした：" + err.message;});
