const sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
let session = null;
let cfg = null;
let selectedGameId = null;

const $ = (id) => document.getElementById(id);

function showLoggedOut() {
  $("login-section").classList.remove("hidden");
  $("admin-section").classList.add("hidden");
}
function showLoggedIn() {
  $("login-section").classList.add("hidden");
  $("admin-section").classList.remove("hidden");
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("login-email").value.trim();
  const password = $("login-password").value;
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) { $("login-error").textContent = error.message; return; }
  session = data.session;
  await afterLogin();
});

$("logout-btn").addEventListener("click", async () => {
  await sb.auth.signOut();
  session = null;
  showLoggedOut();
});

async function afterLogin() {
  await loadRules();
  showLoggedIn();
  await loadGames();
  await loadRoster();
  fillSettingsForm();
}

// ---------------- TABS ----------------
document.querySelectorAll("[data-tab]").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-tab]").forEach(b => b.classList.remove("contrast"));
    btn.classList.add("contrast");
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
    $("tab-" + btn.dataset.tab).classList.remove("hidden");
  });
});

// ---------------- RULES ----------------
async function loadRules() {
  const { data } = await sb.from("rules_config").select("*").eq("id", 1).single();
  cfg = data;
}
function fillSettingsForm() {
  if (!cfg) return;
  $("cfg-no-show").value = cfg.no_show_limit;
  $("cfg-late").value = cfg.late_limit;
  $("cfg-mixed").value = cfg.mixed_offense_limit;
  $("cfg-minutes").value = cfg.lateness_minutes;
  $("cfg-dropout-hour").value = cfg.dropout_cutoff_hour;
  $("cfg-friend-hour").value = cfg.friend_add_hour;
  $("cfg-expulsion").value = cfg.expulsion_suspension_count;
}
$("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const updates = {
    no_show_limit: Number($("cfg-no-show").value),
    late_limit: Number($("cfg-late").value),
    mixed_offense_limit: Number($("cfg-mixed").value),
    lateness_minutes: Number($("cfg-minutes").value),
    dropout_cutoff_hour: Number($("cfg-dropout-hour").value),
    friend_add_hour: Number($("cfg-friend-hour").value),
    expulsion_suspension_count: Number($("cfg-expulsion").value),
  };
  const { error } = await sb.from("rules_config").update(updates).eq("id", 1);
  $("settings-msg").textContent = error ? error.message : "Saved.";
  if (!error) await loadRules();
});

// ---------------- GAMES ----------------
function nextWeekday(dayIndex) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const diff = (dayIndex - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + (diff === 0 ? 7 : diff));
  return d;
}
function toISODate(d) { return d.toISOString().slice(0, 10); }

async function createGame(dayIndex, label) {
  const gameDate = nextWeekday(dayIndex);
  const friendAdd = new Date(gameDate);
  friendAdd.setDate(friendAdd.getDate() - 1);
  friendAdd.setHours(cfg?.friend_add_hour ?? 20, 0, 0, 0);
  const { error } = await sb.from("games").insert({
    game_date: toISODate(gameDate),
    day_label: label,
    friend_add_at: friendAdd.toISOString(),
    max_players: 14,
  });
  if (error) { alert(error.message); return; }
  await loadGames();
}
$("create-tuesday").addEventListener("click", () => createGame(2, "Tuesday"));
$("create-thursday").addEventListener("click", () => createGame(4, "Thursday"));

async function loadGames() {
  const { data: games, error } = await sb.from("games").select("*").order("game_date", { ascending: false }).limit(20);
  const list = $("games-select-list");
  if (error) { list.innerHTML = error.message; return; }
  list.innerHTML = "";
  games.forEach(g => {
    const btn = document.createElement("button");
    btn.className = "secondary";
    btn.textContent = `${g.day_label} ${g.game_date} (${g.status})`;
    btn.style.marginRight = "0.4rem";
    btn.onclick = () => selectGame(g.id);
    list.appendChild(btn);
  });
  if (games.length && !selectedGameId) selectGame(games[0].id);
}

async function selectGame(gameId) {
  selectedGameId = gameId;
  const { data: game } = await sb.from("games").select("*").eq("id", gameId).single();
  const { data: signups } = await sb
    .from("signups")
    .select("*, players:player_id(name, phone, status)")
    .eq("game_id", gameId)
    .order("signed_up_at");

  $("selected-game-title").textContent = `${game.day_label} — ${game.game_date} (${signups.length}/${game.max_players} signed up)`;
  $("game-lock-toggle").textContent = game.status === "open" ? "Lock sign-ups" : "Re-open sign-ups";
  $("game-lock-toggle").onclick = async () => {
    await sb.from("games").update({ status: game.status === "open" ? "locked" : "open" }).eq("id", gameId);
    selectGame(gameId);
  };

  const tbody = $("roster-game-body");
  tbody.innerHTML = "";
  signups.forEach(s => {
    const tr = document.createElement("tr");
    const name = s.players?.name ?? "(guest)";
    tr.innerHTML = `
      <td>${name}${s.is_plus_one ? " <span class='small-note'>(+1)</span>" : ""}</td>
      <td>${s.players?.phone ?? ""}</td>
      <td>${s.paid_self_reported ? "✅" : "—"}</td>
      <td><strong>${s.attendance_status.replace(/_/g, " ")}</strong></td>
      <td class="mark-btns"></td>
    `;
    const btnCell = tr.querySelector(".mark-btns");
    const mark = async (status) => {
      const { error } = await sb.from("signups").update({ attendance_status: status, marked_at: new Date().toISOString() }).eq("id", s.id);
      if (error) alert(error.message); else selectGame(gameId);
    };
    [
      ["On time", "attended"],
      ["Late", "late"],
      ["No-show", "no_show"],
      ["Dropped out late", "dropped_out_late"],
    ].forEach(([label, val]) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.onclick = () => mark(val);
      btnCell.appendChild(b);
    });
    const problemBtn = document.createElement("button");
    problemBtn.textContent = "Problem";
    problemBtn.className = "contrast";
    problemBtn.onclick = async () => {
      const note = prompt("Describe the issue:");
      if (note === null) return;
      await sb.from("signups").update({ attendance_status: "problem", attendance_note: note }).eq("id", s.id);
      selectGame(gameId);
    };
    btnCell.appendChild(problemBtn);

    const payBtn = document.createElement("button");
    payBtn.textContent = s.payment_issue ? "Payment issue ⚠" : "Flag no-pay";
    payBtn.className = "secondary";
    payBtn.onclick = async () => {
      await sb.from("signups").update({ payment_issue: !s.payment_issue }).eq("id", s.id);
      selectGame(gameId);
    };
    btnCell.appendChild(payBtn);

    tbody.appendChild(tr);
  });
}

// ---------------- ROSTER / PLAYERS ----------------
async function loadRoster() {
  const { data: players, error } = await sb.from("players").select("*").order("name");
  const tbody = $("roster-body");
  if (error) { tbody.innerHTML = error.message; return; }
  tbody.innerHTML = "";
  players.forEach(p => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${p.name}</td>
      <td>${p.phone}</td>
      <td><span class="badge badge-${p.status}">${p.status}</span>${p.status === "suspended" ? `<div class="small-note">until ${p.suspension_until}</div>` : ""}</td>
      <td>NS:${p.no_show_count} L:${p.late_count} Pay/DO:${p.no_pay_count + p.late_dropout_count} Susp:${p.suspension_count}</td>
      <td class="mark-btns"></td>
    `;
    const cell = tr.querySelector(".mark-btns");
    if (p.status !== "suspended") {
      const b = document.createElement("button");
      b.textContent = "Suspend 2wk";
      b.className = "secondary";
      b.onclick = async () => {
        await sb.from("players").update({
          status: "suspended",
          suspension_until: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
          suspension_count: p.suspension_count + 1,
        }).eq("id", p.id);
        loadRoster();
      };
      cell.appendChild(b);
    }
    if (p.status !== "active") {
      const b = document.createElement("button");
      b.textContent = "Reinstate";
      b.onclick = async () => {
        await sb.from("players").update({ status: "active", suspension_until: null }).eq("id", p.id);
        loadRoster();
      };
      cell.appendChild(b);
    }
    if (p.status !== "expelled") {
      const b = document.createElement("button");
      b.textContent = "Expel";
      b.className = "contrast";
      b.onclick = async () => {
        const reason = prompt("Reason for expulsion:");
        if (reason === null) return;
        await sb.from("players").update({ status: "expelled", expulsion_reason: reason }).eq("id", p.id);
        loadRoster();
      };
      cell.appendChild(b);
    }
    tbody.appendChild(tr);
  });
}

$("roster-search").addEventListener("input", (e) => {
  const q = e.target.value.toLowerCase();
  document.querySelectorAll("#roster-body tr").forEach(tr => {
    tr.style.display = tr.textContent.toLowerCase().includes(q) ? "" : "none";
  });
});

// ---------------- INIT ----------------
(async function init() {
  const { data } = await sb.auth.getSession();
  if (data.session) { session = data.session; await afterLogin(); }
  else showLoggedOut();
})();
