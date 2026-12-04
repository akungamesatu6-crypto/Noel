// NOEL mint page — app.js
// Preview build: contract addresses are null until deployment. When the
// contracts deploy, fill NFT_ADDRESS / TOKEN_ADDRESS / MARKET_ADDRESS and
// the live counter + mint button activate. Nothing here invents a count.
"use strict";

var CONFIG = {
  NFT_ADDRESS: null, // TBD — fills in at deploy
  TOKEN_ADDRESS: null, // TBD — fills in at deploy
  MARKET_ADDRESS: null, // TBD — fills in at deploy
  REGISTRY: "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F", // SPACE ID Agent ID registry
  MAX_SUPPLY: 2222,
  MINT_OPEN_TARGET: "2026-12-10T13:00:00Z", // 10 Dec 2026, 13:00 UTC
  RPCS: [
    "https://bsc-dataseed.bnbchain.org",
    "https://bsc-dataseed1.defibit.io",
    "https://bsc.publicnode.com",
  ],
};

var SEL = {
  totalMinted: "0xa2309ff8",
  paidMinted: "0x2806b8fb",
  mintOpen: "0x24bbd049",
  balanceOf: "0x70a08231",
};

function $(id) { return document.getElementById(id); }
function toast(msg) {
  var t = $("toast");
  t.textContent = msg;
  t.style.display = "block";
  setTimeout(function () { t.style.display = "none"; }, 3500);
}
function hexToInt(hex) {
  if (!hex || hex === "0x") return 0;
  return parseInt(hex, 16);
}
function padAddress(addr) {
  return "000000000000000000000000" + addr.toLowerCase().replace(/^0x/, "");
}

async function rpcCall(rpc, method, params) {
  var res = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: method, params: params }),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  var json = await res.json();
  if (json.error) throw new Error(json.error.message || "RPC error");
  return json.result;
}

async function ethCall(to, data) {
  var lastErr = null;
  for (var i = 0; i < CONFIG.RPCS.length; i++) {
    try {
      return await rpcCall(CONFIG.RPCS[i], "eth_call", [{ to: to, data: data }, "latest"]);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("all RPCs failed");
}

// ---- Countdown to planned mint open ----
function tickCountdown() {
  var target = new Date(CONFIG.MINT_OPEN_TARGET).getTime();
  var now = Date.now();
  var diff = target - now;
  if (diff <= 0) {
    $("cdD").textContent = "0";
    $("cdH").textContent = "0";
    $("cdM").textContent = "0";
    $("cdS").textContent = "0";
    return;
  }
  var s = Math.floor(diff / 1000);
  $("cdD").textContent = String(Math.floor(s / 86400));
  $("cdH").textContent = String(Math.floor((s % 86400) / 3600)).padStart(2, "0");
  $("cdM").textContent = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  $("cdS").textContent = String(s % 60).padStart(2, "0");
}

// ---- Live stats (only when the NFT contract is deployed) ----
async function refreshLiveStats() {
  if (!CONFIG.NFT_ADDRESS) return; // preview: no contract, no fake count
  try {
    var total = hexToInt(await ethCall(CONFIG.NFT_ADDRESS, SEL.totalMinted));
    var paid = hexToInt(await ethCall(CONFIG.NFT_ADDRESS, SEL.paidMinted));
    var open = hexToInt(await ethCall(CONFIG.NFT_ADDRESS, SEL.mintOpen)) === 1;
    $("mintedBig").textContent = total.toLocaleString("en-US") + " / 2,222";
    $("mintedText").textContent = total.toLocaleString("en-US");
    $("paidText").textContent = String(paid);
    $("supplyBar").style.width = Math.min(100, (total / CONFIG.MAX_SUPPLY) * 100) + "%";
    $("mintedNote").textContent = "Live on-chain count, refreshed just now.";
    var btn = $("mintBtn");
    if (open && total < CONFIG.MAX_SUPPLY) {
      btn.disabled = false;
      btn.textContent = "Mint with your agent";
      $("mintStatus").textContent = "Mint is OPEN.";
    } else if (total >= CONFIG.MAX_SUPPLY) {
      btn.disabled = true;
      btn.textContent = "Sold out";
      $("mintStatus").textContent = "Sold out — 2,222 / 2,222 minted.";
    } else {
      btn.disabled = true;
      btn.textContent = "Mint opens 10 Dec 2026, 13:00 UTC";
      $("mintStatus").textContent = "Mint not open yet.";
    }
  } catch (e) {
    // Never present a failed read as a verified zero.
    $("mintedNote").textContent = "Live read failed (network). Showing last planned values — retrying automatically.";
  }
}

// ---- Agent ID checker (reads the SPACE ID registry, no wallet needed) ----
async function checkAgentId() {
  var input = $("agentInput").value.trim();
  var box = $("checkResult");
  if (!/^0x[0-9a-fA-F]{40}$/.test(input)) {
    box.className = "result err";
    box.textContent = "That does not look like a wallet address — paste a 0x address with 40 hex characters.";
    return;
  }
  box.className = "result";
  box.style.display = "block";
  box.textContent = "Checking the Agent ID registry…";
  try {
    var data = SEL.balanceOf + padAddress(input);
    var bal = hexToInt(await ethCall(CONFIG.REGISTRY, data));
    if (bal > 0) {
      box.className = "result ok";
      box.textContent = "✓ This wallet holds a Binance Agent ID (balance " + bal + ") — it can mint NOEL.";
    } else {
      box.className = "result no";
      box.textContent = "✗ No Agent ID found for this wallet. Minting needs a Binance Agentic Wallet with a SPACE ID Agent ID.";
    }
  } catch (e) {
    box.className = "result err";
    box.textContent = "Could not reach the chain right now (" + (e.message || "network error") + "). Try again in a moment — this does not mean the address has no Agent ID.";
  }
}

// ---- Clipboard helpers ----
function copyText(text, okMsg) {
  function fallback() {
    var ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast(okMsg); }
    catch (e) { toast("Copy failed — select the text manually."); }
    document.body.removeChild(ta);
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () { toast(okMsg); }, fallback);
  } else { fallback(); }
}

document.addEventListener("DOMContentLoaded", function () {
  // ---- Hamburger menu (slide-in drawer, same pattern as VANDA) ----
  var nav = $("mainNav"), back = $("navBack"), burger = $("burger"), navClose = $("navClose");
  function setNav(open) {
    if (nav) nav.classList.toggle("open", open);
    if (back) back.classList.toggle("open", open);
    if (burger) burger.setAttribute("aria-expanded", open ? "true" : "false");
  }
  if (burger) burger.addEventListener("click", function () { setNav(!nav.classList.contains("open")); });
  if (navClose) navClose.addEventListener("click", function () { setNav(false); });
  if (back) back.addEventListener("click", function () { setNav(false); });
  document.querySelectorAll("#mainNav a").forEach(function (a) {
    a.addEventListener("click", function () { setNav(false); });
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") setNav(false); });

  tickCountdown();
  setInterval(tickCountdown, 1000);
  refreshLiveStats();
  setInterval(refreshLiveStats, 30000);

  $("checkBtn").addEventListener("click", checkAgentId);
  $("agentInput").addEventListener("keydown", function (e) {
    if (e.key === "Enter") checkAgentId();
  });
  $("copyPromptBtn").addEventListener("click", function () {
    copyText($("agentPrompt").textContent, "Agent prompt copied.");
  });
  function copyPageLink() { copyText(window.location.href, "Page link copied."); }
  $("copyLinkBtn").addEventListener("click", copyPageLink);
  $("copyLinkBtn2").addEventListener("click", copyPageLink);
  $("mintBtn").addEventListener("click", function () {
    if (!CONFIG.NFT_ADDRESS) {
      toast("Preview — contracts not deployed yet. Mint opens 10 Dec 2026, 13:00 UTC.");
    }
  });
});
