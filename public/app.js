const $ = (selector, root = document) => root.querySelector(selector);
const state = { user: null, currentView: "browse", listings: [] };
const status = (selector, message, kind = "") => { const el = $(selector); if (el) { el.textContent = message; el.className = `status ${kind}`.trim(); } };

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } });
  let data;
  try { data = await response.json(); } catch { data = { error: "The server returned an unreadable response." }; }
  if (response.status === 401) { window.location.assign(`/signin-with-chatgpt?return_to=${encodeURIComponent(location.pathname + location.search)}`); throw new Error("Sign in to continue."); }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

function setView(view) {
  state.currentView = view;
  for (const button of document.querySelectorAll("[data-view]")) button.classList.toggle("active", button.dataset.view === view);
  for (const section of document.querySelectorAll(".view")) section.hidden = section.id !== `${view}-view`;
  if (view === "browse") loadListings();
  if (view === "mine") loadMyListings();
  if (view === "requests") loadRequests();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function makeListingCard(item, own = false) {
  const card = document.createElement("article"); card.className = "listing-card";
  const top = document.createElement("div"); top.className = "card-top";
  const badge = document.createElement("span"); badge.className = "badge"; badge.textContent = item.sport;
  const condition = document.createElement("span"); condition.className = "condition"; condition.textContent = item.condition;
  top.append(badge, condition);
  const title = document.createElement("h3"); title.textContent = item.title;
  const description = document.createElement("p"); description.className = "description"; description.textContent = item.description;
  const details = document.createElement("div"); details.className = "details";
  for (const value of [item.itemType, item.size, item.region]) { const span = document.createElement("span"); span.textContent = value; details.append(span); }
  const bottom = document.createElement("div"); bottom.className = "card-bottom";
  const trade = document.createElement("strong"); trade.textContent = item.exchangeType === "For sale" ? `$${(Number(item.priceCents) / 100).toFixed(2)} CAD` : item.exchangeType;
  bottom.append(trade);
  if (own) {
    const archive = document.createElement("button"); archive.type = "button"; archive.className = "text-action"; archive.textContent = "Archive";
    archive.addEventListener("click", async () => { if (!confirm("Archive this listing? It will no longer appear on the board.")) return; try { await api(`/api/listings/${encodeURIComponent(item.id)}`, { method: "DELETE" }); status("#listing-form-status", "Listing archived.", "success"); await loadMyListings(); } catch (error) { status("#listing-form-status", error.message, "error"); } });
    bottom.append(archive);
  } else {
    const request = document.createElement("button"); request.type = "button"; request.className = "text-action"; request.textContent = "Ask about this item";
    request.addEventListener("click", () => { $("#interest-title").textContent = item.title; $("#interest-form [name=listingId]").value = item.id; $("#interest-dialog").showModal(); });
    bottom.append(request);
  }
  card.append(top, title, description, details, bottom);
  return card;
}

async function loadListings() {
  status("#browse-status", "Loading listings…");
  const form = $("#filters"); const query = new URLSearchParams(new FormData(form));
  for (const [key, value] of [...query]) if (!value) query.delete(key);
  try {
    const data = await api(`/api/listings?${query.toString()}`); state.listings = data.listings || [];
    const grid = $("#listing-grid"); grid.replaceChildren();
    if (!state.listings.length) { status("#browse-status", "No matches yet. Try another filter, or add the first item."); return; }
    status("#browse-status", `${state.listings.length} listing${state.listings.length === 1 ? "" : "s"} found.`);
    for (const listing of state.listings) grid.append(makeListingCard(listing));
  } catch (error) { status("#browse-status", error.message, "error"); }
}

async function loadMyListings() {
  status("#listing-form-status", "Loading your listings…");
  try {
    const data = await api("/api/listings?mine=true");
    const grid = $("#my-listing-grid"); grid.replaceChildren();
    for (const listing of data.listings || []) grid.append(makeListingCard(listing, true));
    status("#listing-form-status", data.listings?.length ? "Your active listings are up to date." : "You have no active listings yet.");
  } catch (error) { status("#listing-form-status", error.message, "error"); }
}

async function loadRequests() {
  status("#requests-status", "Loading requests…");
  try {
    const data = await api("/api/requests"); const list = $("#requests-list"); list.replaceChildren();
    const requests = data.requests || [];
    const incoming = requests.filter(item => item.direction === "incoming" && item.status === "pending").length;
    const count = $("#request-count"); count.hidden = incoming === 0; count.textContent = String(incoming);
    if (!requests.length) { status("#requests-status", "No trade requests yet. Requests will appear here."); return; }
    status("#requests-status", `${requests.length} request${requests.length === 1 ? "" : "s"}.`);
    for (const item of requests) {
      const card = document.createElement("article"); card.className = "request-card";
      const title = document.createElement("h3"); title.textContent = item.listingTitle;
      const message = document.createElement("p"); message.textContent = item.message;
      const meta = document.createElement("p"); meta.className = "request-meta"; meta.textContent = `${item.direction === "outgoing" ? "Sent by you" : "For your listing"} · ${item.status}`;
      card.append(title, message, meta);
      if (item.direction === "incoming" && item.status === "pending") {
        const actions = document.createElement("div"); actions.className = "request-actions";
        for (const decision of ["accepted", "declined"]) {
          const button = document.createElement("button"); button.type = "button"; button.className = decision === "accepted" ? "button button-dark" : "button button-outline"; button.textContent = decision === "accepted" ? "Accept" : "Decline";
          button.addEventListener("click", async () => { try { await api(`/api/requests/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ status: decision }) }); await loadRequests(); } catch (error) { status("#requests-status", error.message, "error"); } });
          actions.append(button);
        }
        card.append(actions);
      }
      list.append(card);
    }
  } catch (error) { status("#requests-status", error.message, "error"); }
}

for (const button of document.querySelectorAll("[data-view]")) button.addEventListener("click", () => setView(button.dataset.view));
$("#filters").addEventListener("submit", event => { event.preventDefault(); loadListings(); });
$("#new-listing-shortcut").addEventListener("click", () => setView("mine"));
$("#listing-form [name=exchangeType]").addEventListener("change", event => { const field = $("#price-field"); field.hidden = event.target.value !== "For sale"; $("#listing-form [name=price]").required = !field.hidden; });
$("#listing-form").addEventListener("submit", async event => {
  event.preventDefault(); const form = event.currentTarget; const data = Object.fromEntries(new FormData(form));
  try { await api("/api/listings", { method: "POST", body: JSON.stringify(data) }); form.reset(); $("#price-field").hidden = true; status("#listing-form-status", "Listing published.", "success"); await loadMyListings(); }
  catch (error) { status("#listing-form-status", error.message, "error"); }
});
$("#interest-form").addEventListener("submit", async event => {
  event.preventDefault(); const form = event.currentTarget; const data = Object.fromEntries(new FormData(form));
  try { await api("/api/requests", { method: "POST", body: JSON.stringify(data) }); status("#interest-status", "Request sent.", "success"); setTimeout(() => { $("#interest-dialog").close(); form.reset(); }, 700); }
  catch (error) { status("#interest-status", error.message, "error"); }
});
$("#refresh-requests").addEventListener("click", loadRequests);

try { const data = await api("/api/session"); state.user = data.user; $("#account-name").textContent = data.user.name || data.user.email; await loadListings(); }
catch (error) { status("#browse-status", error.message, "error"); }
