// 石橋研 OB・OG会 幹事支援アプリ - プロトタイプ
// データは localStorage にのみ保存（外部送信なし）
// 認証もプロトタイプ版：アカウントはこのブラウザ内にのみ保存されます
const KEY = "ishibashi-kanji-app-v1";

const defaultState = {
tasks: [
{ id: 1, event: "懇親会", title: "ロハスカフェの予約", due: "2026-11-20", assignee: "幹事年", done: false},
{ id: 2, event: "懇親会", title: "案内の送付", due: "2026-11-25", assignee: "幹事年", done: false},
{ id: 3, event: "懇親会", title: "出欠締切・未回答者へ再通知", due: "2026-12-05", assignee: "幹事年", done: false},
{ id: 4, event: "懇親会", title: "役割分担（設営・司会・会計）を決める", due: "2026-12-10", assignee: "永久幹事", done: false},
{ id: 5, event: "懇親会", title: "当日：受付・進行（19:00〜21:00）", due: "2026-12-19", assignee: "幹事年", done: false},
{ id: 6, event: "懇親会", title: "会計報告と反省会で引き継ぎ入力", due: "2026-12-26", assignee: "幹事年", done: false},
{ id: 7, event: "OB会", title: "ロハスカフェの予約", due: "2027-07-20", assignee: "幹事年", done: false},
{ id: 8, event: "OB会", title: "案内の送付", due: "2027-07-25", assignee: "幹事年", done: false},
{ id: 9, event: "OB会", title: "出欠締切・未回答者へ再通知", due: "2027-09-01", assignee: "幹事年", done: false},
{ id: 10, event: "OB会", title: "当日運営と会計報告", due: "2027-09-15", assignee: "幹事年", done: false},
],
responses: [],
notes: [
{ category: "会場情報", title: "ロハスカフェ", body: "予約方法・連絡先・注意点はここに記録する（プロトタイプでは実在の連絡先は入れていません）。前回は早めの予約が安心でした。"},
{ category: "案内文テンプレート", title: "懇親会の案内文", body: "OB・OGの皆さまへ。今年度の懇親会を12月に開催します。出欠はリンクからご回答ください。締切：○月○日"},
{ category: "反省点", title: "記入例", body: "懇親会の反省会で入力すると、そのまま次年度の幹事への引き継ぎになります。"},
],
// 動作確認用ダミー名簿（実在の個人情報ではありません）
invitees: [
{ name: "サンプル 一郎", gradYear: 2015},
{ name: "サンプル 花", gradYear: 2020},
{ name: "サンプル 健", gradYear: 2025},
],
users: [], // 登録ユーザー（このブラウザ内のみ）
sessionEmail: null, // ログイン中ユーザーのメール
anchor: { year: 2027, remainder: 0}, // 幹事判定の基準：2027年 = 余り0
};

let state;
try {
state = JSON.parse(localStorage.getItem(KEY)) || structuredClone(defaultState);
// 旧バージョンの保存データに新しい項目を補う
for (const k of Object.keys(defaultState)) if (!(k in state)) state[k] = structuredClone(defaultState[k]);
} catch { state = structuredClone(defaultState);}
const save = () => localStorage.setItem(KEY, JSON.stringify(state));

// ---- 共通の計算 ----
// 卒業年 = 入学年 + 修業年数（学部4年なら、2021年入学 -> 2025年卒業）
function gradYearOf(enrollYear, duration) { return Number(enrollYear) + Number(duration);}
// グループ = 卒業年を5で割った余り
function groupOf(gradYear) { return ((Number(gradYear) % 5) + 5) % 5;}
// 開催年の担当グループ（基準年からの輪番）
function kanjiRemainder(year, anchorYear, anchorRemainder) {
return (((year - anchorYear + anchorRemainder) % 5) + 5) % 5;
}
// 自分のグループが次に幹事になる年（fromYear以降）
function nextKanjiYear(myGroup, fromYear) {
for (let y = fromYear; y < fromYear + 5; y++)
if (kanjiRemainder(y, state.anchor.year, state.anchor.remainder) === myGroup) return y;
return null;
}
async function sha256(text) {
const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const currentUser = () => state.users.find(u => u.email === state.sessionEmail) || null;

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
const aYear = Number(document.getElementById("anchorYear").value);
const aRem = Number(document.getElementById("anchorRemainder").value);
if (!year) return;
state.anchor = { year: aYear, remainder: aRem}; save();
const r = kanjiRemainder(year, aYear, aRem);
document.getElementById("kanjiResult").innerHTML =
`<strong>${year}年の幹事は、卒業年を5で割った余りが ${r} のグループです。</strong><br>該当例：${exampleYears(r)}`;
const tbody = document.querySelector("#rotationTable tbody");
tbody.innerHTML = "";
for (let y = year; y < year + 5; y++) {
const rr = kanjiRemainder(y, aYear, aRem);
tbody.insertAdjacentHTML("beforeend", `<tr><td>${y}年</td><td>余り ${rr}</td><td>${exampleYears(rr)}</td></tr>`);
}
renderMyBanner(year);
}
function renderMyBanner(eventYear) {
const banner = document.getElementById("myGroupBanner");
const me = currentUser();
if (!me) { banner.innerHTML = "ログインすると、あなたのグループと幹事年がここに表示されます。「ログイン／登録」タブからどうぞ。"; return;}
const year = eventYear || Number(document.getElementById("eventYear").value) || new Date().getFullYear();
const isMine = kanjiRemainder(year, state.anchor.year, state.anchor.remainder) === me.group;
const next = nextKanjiYear(me.group, new Date().getFullYear());
banner.innerHTML = `あなたは <span class="group-badge">余り ${me.group} グループ</span>（${me.gradYear}年卒）です。<br>` +
(isMine? `<strong>${year}年はあなたのグループが幹事年です。</strong>`: `${year}年の幹事は別のグループです。あなたのグループの直近の幹事年は <strong>${next}年</strong> です。`);
}
["eventYear", "anchorYear", "anchorRemainder"].forEach(id =>
document.getElementById(id).addEventListener("input", renderKanji));

// ---- 認証（新規登録・ログイン） ----
function renderAuth() {
const me = currentUser();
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
const members = state.users.filter(u => u.group === g);
const d = document.createElement("div"); d.className = "note";
d.innerHTML = `<span class="badge">余り ${g} グループ</span><p></p>`;
d.querySelector("p").textContent = members.length
? members.map(u => `${u.name}（${u.gradYear}年卒）`).join("、"): "まだいません";
wrap.appendChild(d);
}
// 出欠フォームに自分の情報を自動入力
const f = document.getElementById("rsvpForm");
f.querySelector('[name="name"]').value = me.name;
f.querySelector('[name="gradYear"]').value = me.gradYear;
}
renderMyBanner();
}
function authMsg(text) { document.getElementById("authMsg").textContent = text;}

// 登録フォームの配属プレビュー（入学年を入れた瞬間に表示）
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
const email = String(f.get("email")).trim().toLowerCase();
if (state.users.some(u => u.email === email)) { authMsg("そのメールアドレスは登録済みです。ログインしてください。"); return;}
const enrollYear = Number(f.get("enrollYear")), duration = Number(f.get("duration"));
const gradYear = gradYearOf(enrollYear, duration);
state.users.push({
name: String(f.get("name")).trim(), email,
passHash: await sha256(String(f.get("password"))),
enrollYear, duration, gradYear, group: groupOf(gradYear),
createdAt: new Date().toISOString(),
});
state.sessionEmail = email; save(); e.target.reset(); updateRegisterPreview();
renderAuth(); renderRsvp();
alert(`登録しました。${gradYear}年卒、余り${groupOf(gradYear)}グループに配属されました。`);
});
document.getElementById("loginForm").addEventListener("submit", async e => {
e.preventDefault();
const f = new FormData(e.target);
const email = String(f.get("email")).trim().toLowerCase();
const user = state.users.find(u => u.email === email);
if (!user || user.passHash!== await sha256(String(f.get("password")))) {
authMsg("メールアドレスかパスワードが違います。"); return;
}
state.sessionEmail = email; save(); e.target.reset(); authMsg("");
renderAuth(); renderRsvp();
});
document.getElementById("logoutBtn").addEventListener("click", () => {
state.sessionEmail = null; save(); renderAuth();
});

// ---- タスク ----
function renderTasks() {
const list = document.getElementById("taskList");
list.innerHTML = "";
for (const ev of ["懇親会", "OB会"]) {
list.insertAdjacentHTML("beforeend", `<h3>${ev}</h3>`);
state.tasks.filter(t => t.event === ev).forEach(t => {
const row = document.createElement("div");
row.className = "task" + (t.done? " done": "");
row.innerHTML = `<input type="checkbox" ${t.done? "checked": ""} aria-label="完了">
<div><div class="task-title"></div><div class="task-meta">期限：${t.due}／担当：${t.assignee || "未定"}</div></div>
<button class="task-del" type="button">削除</button>`;
row.querySelector(".task-title").textContent = t.title;
row.querySelector("input").addEventListener("change", e => { t.done = e.target.checked; save(); renderTasks();});
row.querySelector(".task-del").addEventListener("click", () => { state.tasks = state.tasks.filter(x => x.id!== t.id); save(); renderTasks();});
list.appendChild(row);
});
}
const done = state.tasks.filter(t => t.done).length, total = state.tasks.length;
const pct = total? Math.round(done / total * 100): 0;
document.getElementById("taskProgressBar").style.width = pct + "%";
document.getElementById("taskProgressText").textContent = `${done} / ${total} 件完了（${pct}%）`;
document.getElementById("homeProgress").textContent = `${done} / ${total} 件完了`;
}
document.getElementById("taskForm").addEventListener("submit", e => {
e.preventDefault();
const f = new FormData(e.target);
state.tasks.push({ id: Date.now(), event: f.get("event"), title: f.get("title"), due: f.get("due"), assignee: f.get("assignee"), done: false});
save(); e.target.reset(); renderTasks();
});

// ---- 出欠 ----
function renderRsvp() {
const sum = { ob: 0, obPeople: 0, party: 0, partyPeople: 0};
for (const r of state.responses) {
if (r.ob === "参加") { sum.ob++; sum.obPeople += Number(r.count);}
if (r.party === "参加") { sum.party++; sum.partyPeople += Number(r.count);}
}
document.getElementById("rsvpSummary").innerHTML =
`回答 ${state.responses.length} 件<br>OB会：参加 ${sum.ob} 人（人数合計 ${sum.obPeople}）<br>懇親会：参加 ${sum.party} 人（人数合計 ${sum.partyPeople}）`;
const list = document.getElementById("rsvpList");
list.innerHTML = state.responses.map(r =>
`<div class="note"><span class="badge">${r.gradYear}年卒</span><h4></h4><p>人数 ${r.count}／OB会：${r.ob}／懇親会：${r.party}</p></div>`).join("");
list.querySelectorAll("h4").forEach((h, i) => h.textContent = state.responses[i].name);
// 未回答 = 名簿（ダミー＋登録ユーザー）のうち回答していない人
const roster = [...state.invitees,...state.users.map(u => ({ name: u.name, gradYear: u.gradYear}))];
const answered = new Set(state.responses.map(r => r.name));
const unanswered = roster.filter(p =>!answered.has(p.name));
document.getElementById("unansweredList").innerHTML =
unanswered.map(p => `<li>${p.name}（${p.gradYear}年卒）</li>`).join("") || "<li>全員回答済みです</li>";
return unanswered;
}
document.getElementById("rsvpForm").addEventListener("submit", e => {
e.preventDefault();
const f = new FormData(e.target);
state.responses.push({ name: f.get("name"), gradYear: f.get("gradYear"), count: f.get("count"), ob: f.get("ob"), party: f.get("party")});
save(); e.target.reset(); e.target.count.value = 1; renderAuth(); renderRsvp();
});
document.getElementById("remindBtn").addEventListener("click", async () => {
const unanswered = renderRsvp();
const text = `OB・OG会の出欠回答のお願い\n未回答の皆さまへ。お手数ですが、リンクからご回答をお願いします。対象：${unanswered.map(p => p.name).join("、") || "なし"}`;
try { await navigator.clipboard.writeText(text); document.getElementById("remindMsg").textContent = "再通知文をコピーしました。LINEやメールに貼って送れます。";}
catch { document.getElementById("remindMsg").textContent = text;}
});

// ---- 引き継ぎノート ----
function renderNotes() {
const list = document.getElementById("noteList");
list.innerHTML = "";
state.notes.forEach(n => {
const d = document.createElement("div"); d.className = "note";
d.innerHTML = `<span class="badge"></span><h4></h4><p></p>`;
d.querySelector(".badge").textContent = n.category;
d.querySelector("h4").textContent = n.title;
d.querySelector("p").textContent = n.body;
list.appendChild(d);
});
}
document.getElementById("noteForm").addEventListener("submit", e => {
e.preventDefault();
const f = new FormData(e.target);
state.notes.push({ category: f.get("category"), title: f.get("title"), body: f.get("body")});
save(); e.target.reset(); renderNotes();
});

// 初期表示：基準設定を保存値に合わせる
document.getElementById("anchorYear").value = state.anchor.year;
document.getElementById("anchorRemainder").value = state.anchor.remainder;
renderKanji(); renderTasks(); renderRsvp(); renderNotes(); renderAuth();
