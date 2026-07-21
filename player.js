const sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
const STORAGE_KEY = "slig_player";

function getStoredPlayer() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}
function storePlayer(p) { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); }
function clearPlayer() { localStorage.removeItem(STORAGE_KEY); }

let currentPlayer = getStoredPlayer();
let cfg = null;

async function loadRules() {
  const { data, error } = await sb.from("rules_config").select("*").eq("id", 1).single();
  if (!error) cfg = data;
}

function fmtDate(d) {
  return new Date(d + "T00:00:00").toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

async function refreshPlayer() {
  if (!currentPlayer) return;
  const { data, error } = await sb.from("players").select("*").eq("id", currentPlayer.id).single();
  if (!error && data) { currentPlayer = data; storePlayer(data); }
}

function renderStatusBanner() {
  const el = document.getElementById("status-banner");
  if (!currentPlayer) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  el.className = "status-banner";
  if (currentPlayer.status === "expelled") {
    el.classList.add("status-expelled");
    el.innerHTML = `You've been removed from the group.${currentPlayer.expulsion_reason ? " Reason: " + currentPlayer.expulsion_reason : ""} Contact an admin if you think this is wrong.`;
  } else if (currentPlayer.status === "suspended") {
    el.classList.add("status-suspended");
    el.innerHTML = `You're suspended until <strong>${currentPlayer.suspension_until}</strong>. You can't sign up until then.`;
  } else {
    el.classList.add("status-active");
    el.innerHTML = `Welcome back, ${currentPlayer.name}! You're in good standing.`;
  }
  document.getElementById("strike-row").innerHTML = `
    <span class="strike-pill">No-shows: ${currentPlayer.no_show_count}/${cfg?.no_show_limit ?? 2}</span>
    <span class="strike-pill">Lates: ${currentPlayer.late_count}/${cfg?.late_limit ?? 3}</span>
    <span class="strike-pill">Payment/late-dropout: ${currentPlayer.no_pay_count + currentPlayer.late_dropout_count}/${cfg?.mixed_offense_limit ?? 3}</span>
    <span class="strike-pill">Suspensions: ${currentPlayer.suspension_count}</span>
  `;
}

function showApp() {
  document.getElementById("register-section").classList.add("hidden");
  document.getElementById("app-section").classList.remove("hidden");
  renderStatusBanner();
  loadGames();
}

function showRegister() {
  document.getElementById("register-section").classList.remove("hidden");
  document.getElementById("app-section").classList.add("hidden");
}

document.getElementById("register-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("reg-name").value.trim();
  const phone = document.getElementById("reg-phone").value.trim();
  if (!name || !phone) return;
  const { data, error } = await sb.rpc("register_or_login", { p_name: name, p_phone: phone });
  if (error) { alert("Something went wrong: " + error.message); return; }
  currentPlayer = data;
  storePlayer(data);
  await loadRules();
  showApp();
});

document.getElementById("switch-player").addEventListener("click", () => {
  if (confirm("Switch to a different phone number? (This just signs you out of this browser.)")) {
    clearPlayer();
    currentPlayer = null;
    showRegister();
  }
});

function withinFriendWindow(game) {
  if (!game.friend_add_at) return false;
  return new Date() >= new Date(game.friend_add_at);
}

async function loadGames() {
  const today = new Date().toISOString().slice(0, 10);
  const { data: games, error } = await sb
    .from("game_spots")
    .select("*")
    .gte("game_date", today)
    .eq("status", "open")
    .order("game_date");
  const container = document.getElementById("games-list");
  if (error) { container.innerHTML = `<p>Couldn't load games: ${error.message}</p>`; return; }
  if (!games || games.length === 0) { container.innerHTML = `<p class="small-note">No games open for sign-up yet. Check back soon.</p>`; return; }

  const gameIds = games.map(g => g.id);
  const { data: allSignups } = await sb.from("signups").select("*").in("game_id", gameIds);

  container.innerHTML = "";
  for (const g of games) {
    const mine = allSignups?.find(s => s.game_id === g.id && s.player_id === currentPlayer.id);
    const myFriends = allSignups?.filter(s => s.game_id === g.id && s.added_by_player_id === currentPlayer.id && s.is_plus_one) || [];
    const spotsLeft = g.spots_left;
    const full = spotsLeft <= 0;
    const canSignUp = !mine && !full && currentPlayer.status === "active";

    const card = document.createElement("div");
    card.className = "game-card";
    card.innerHTML = `
      <h3>${g.day_label} — ${fmtDate(g.game_date)}</h3>
      <p class="spots-left ${spotsLeft <= 2 ? "spots-low" : ""}">${full ? "FULL — waitlist only" : spotsLeft + " spot" + (spotsLeft === 1 ? "" : "s") + " left"} (${g.taken_spots}/${g.max_players})</p>
      ${withinFriendWindow(g) ? '<p class="small-note">Friends can be added now (group priority has ended for this game).</p>' : '<p class="small-note">Friends can be added from 8pm the night before.</p>'}
      <div class="game-actions" data-game="${g.id}"></div>
      ${mine ? `<p class="small-note">Status: <strong>${mine.attendance_status === "pending" ? "signed up" : mine.attendance_status.replace(/_/g, " ")}</strong>${mine.paid_self_reported ? " · marked paid" : ""}</p>` : ""}
      ${myFriends.length ? `<p class="small-note">Friends you added: ${myFriends.length}</p>` : ""}
    `;
    const actions = card.querySelector(".game-actions");

    if (currentPlayer.status !== "active") {
      actions.innerHTML = `<span class="small-note">Sign-up disabled while ${currentPlayer.status}.</span>`;
    } else if (mine) {
      const btnCancel = document.createElement("button");
      btnCancel.textContent = "Cancel my spot";
      btnCancel.className = "secondary";
      btnCancel.onclick = () => doCancel(mine.id, g);
      actions.appendChild(btnCancel);

      if (!mine.paid_self_reported) {
        const btnPaid = document.createElement("button");
        btnPaid.textContent = "Mark as paid";
        btnPaid.onclick = () => doMarkPaid(mine.id);
        actions.appendChild(btnPaid);
      }
    } else {
      const btnJoin = document.createElement("button");
      btnJoin.textContent = full ? "Join waitlist" : "Sign me up";
      btnJoin.onclick = () => doSignUp(g.id, currentPlayer.id, false, null);
      actions.appendChild(btnJoin);
    }

    if (withinFriendWindow(g) || mine) {
      const btnFriend = document.createElement("button");
      btnFriend.textContent = "+ Add a friend";
      btnFriend.className = "contrast";
      btnFriend.disabled = !withinFriendWindow(g);
      btnFriend.onclick = () => addFriend(g.id);
      actions.appendChild(btnFriend);
    }

    container.appendChild(card);
  }
}

async function doSignUp(gameId, playerId, isPlusOne, addedBy) {
  const { error } = await sb.rpc("sign_up_for_game", {
    p_game_id: gameId, p_player_id: playerId, p_is_plus_one: isPlusOne, p_added_by: addedBy
  });
  if (error) { alert(error.message); return; }
  loadGames();
}

async function doCancel(signupId, game) {
  const cfg2 = cfg || { dropout_cutoff_hour: 14 };
  const now = new Date();
  const gameDate = new Date(game.game_date + "T00:00:00");
  const isGameDay = now.toDateString() === gameDate.toDateString();
  const isLate = isGameDay && now.getHours() >= cfg2.dropout_cutoff_hour;
  const msg = isLate
    ? "It's past the drop-out cutoff today. Cancelling now will be logged as a late drop-out and may count as a strike unless you find a replacement. Continue?"
    : "Cancel your spot?";
  if (!confirm(msg)) return;
  const { error } = await sb.rpc("cancel_signup", { p_signup_id: signupId, p_player_id: currentPlayer.id });
  if (error) { alert(error.message); return; }
  loadGames();
}

async function doMarkPaid(signupId) {
  const { error } = await sb.rpc("mark_paid", { p_signup_id: signupId, p_player_id: currentPlayer.id });
  if (error) { alert(error.message); return; }
  loadGames();
}

async function addFriend(gameId) {
  const name = prompt("Friend's name:");
  if (!name) return;
  const phone = prompt("Friend's phone number:");
  if (!phone) return;
  const { data: friend, error } = await sb.rpc("register_or_login", { p_name: name, p_phone: phone });
  if (error) { alert(error.message); return; }
  await doSignUp(gameId, friend.id, true, currentPlayer.id);
}

async function init() {
  await loadRules();
  document.getElementById("rules-no-show").textContent = cfg?.no_show_limit ?? 2;
  document.getElementById("rules-late").textContent = cfg?.late_limit ?? 3;
  document.getElementById("rules-mixed").textContent = cfg?.mixed_offense_limit ?? 3;
  document.getElementById("rules-minutes").textContent = cfg?.lateness_minutes ?? 10;

  if (currentPlayer) {
    await refreshPlayer();
    showApp();
  } else {
    showRegister();
  }
}
init();
