// Smart C - login cu Trust Wallet + plata de intrare 1 TUSDC
// Merge pe desktop (extensie) si pe telefon (browserul din aplicatia Trust Wallet).
import { ethers } from "./lib/ethers.min.js";

// ---------- Retele ----------
const CHAINS = {
  11155111: {
    key: "sepolia",
    name: "Sepolia (testnet)",
    rpc: "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
    add: {
      chainId: "0xaa36a7",
      chainName: "Sepolia",
      rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
      nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
      blockExplorerUrls: ["https://sepolia.etherscan.io"],
    },
  },
  31337: {
    key: "local",
    name: "Hardhat Local (test)",
    rpc: "http://127.0.0.1:8545",
    explorer: null,
    add: {
      chainId: "0x7a69",
      chainName: "Hardhat Local",
      rpcUrls: ["http://127.0.0.1:8545"],
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    },
  },
};
const REAL_NETS = { 1: "Ethereum Mainnet", 56: "BNB Chain", 137: "Polygon", 8453: "Base", 42161: "Arbitrum" };

const TOKEN_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
  "function faucet()",
];
const GATE_ABI = [
  "function payEntry()",
  "function hasAccess(address) view returns (bool)",
  "function totalMembers() view returns (uint256)",
  "function treasury() view returns (address)",
];
const FEE = 10n ** 6n; // 1 TUSDC (6 zecimale)
const TRUST_RDNS = "com.trustwallet.app";
const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);

// ---------- State ----------
const state = {
  wallets: new Map(),
  current: null,
  provider: null,  // BrowserProvider (portofel) - pentru semnaturi/tranzactii
  read: null,      // JsonRpcProvider (retea tinta) - pentru citiri
  address: null,
  chainId: null,
  target: null,    // chainId tinta (numar)
  dep: null,       // { token, gate }
  loggedIn: false,
  data: { eth: 0n, tok: 0n, allowance: 0n, access: false, members: 0n, nonce: 0 },
  busy: false,
};

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "–");
const fmt = (v, dec, sym) =>
  `${Number(ethers.formatUnits(v, dec)).toLocaleString("ro-RO", { maximumFractionDigits: 5 })} ${sym}`;
const T = () => CHAINS[state.target];

function log(msg, type = "info", link) {
  const li = document.createElement("li");
  li.className = type;
  li.innerHTML = `<time>${new Date().toLocaleTimeString("ro-RO")}</time><span class="msg"></span>`;
  const span = li.querySelector(".msg");
  span.textContent = msg;
  if (link) {
    const a = document.createElement("a");
    a.href = link; a.target = "_blank"; a.rel = "noopener"; a.textContent = " ↗";
    span.appendChild(a);
  }
  $("log").prepend(li);
  console.log(`[${type}] ${msg}`);
}

function errMsg(e) {
  const code = e?.code ?? e?.info?.error?.code;
  if (code === 4001 || code === "ACTION_REJECTED") return "Ai refuzat cererea în portofel.";
  const m = e?.shortMessage || e?.info?.error?.message || e?.reason || e?.message || String(e);
  if (/insufficient funds/i.test(m)) return "Nu ai destul ETH de test pentru taxa de rețea (gas).";
  return m;
}

function timeout(ms, what) {
  return new Promise((_, rej) => setTimeout(() => rej(new Error(`${what}: portofelul nu a răspuns în ${ms / 1000}s. Încearcă din nou.`)), ms));
}

async function run(btn, fn) {
  if (state.busy) return;
  state.busy = true;
  btn?.classList.add("busy");
  try { await fn(); } catch (e) { log(errMsg(e), "err"); }
  finally { state.busy = false; btn?.classList.remove("busy"); await refresh(); }
}

const txLink = (h) => (T().explorer ? `${T().explorer}/tx/${h}` : null);
async function waitTx(tx, label) {
  log(`${label}: tranzacție trimisă, aștept confirmarea…`, "info", txLink(tx.hash));
  const rc = await state.read.waitForTransaction(tx.hash, 1, 180_000);
  if (!rc || rc.status !== 1) throw new Error(`${label}: tranzacția a eșuat.`);
  log(`${label}: confirmat în blocul ${rc.blockNumber}.`, "ok", txLink(tx.hash));
}

function contracts(runner) {
  return {
    token: new ethers.Contract(state.dep.token, TOKEN_ABI, runner),
    gate: new ethers.Contract(state.dep.gate, GATE_ABI, runner),
  };
}
const signer = () => state.provider.getSigner(state.address);

// ---------- Descoperire portofele (EIP-6963 + rezerva) ----------
function addWallet(info, provider) {
  if (state.wallets.has(info.rdns)) return;
  state.wallets.set(info.rdns, { info, provider });
  log(`Portofel detectat: ${info.name}`, "wallet");
  refresh();
}
window.addEventListener("eip6963:announceProvider", (ev) => addWallet(ev.detail.info, ev.detail.provider));
window.dispatchEvent(new Event("eip6963:requestProvider"));

function legacyWallets() {
  if (window.trustwallet && !state.wallets.has(TRUST_RDNS)) {
    addWallet({ name: "Trust Wallet", rdns: TRUST_RDNS, icon: "" }, window.trustwallet);
  } else if (state.wallets.size === 0 && window.ethereum) {
    const name = window.ethereum.isTrust || window.ethereum.isTrustWallet ? "Trust Wallet" : "Portofel";
    addWallet({ name, rdns: window.ethereum.isTrust ? TRUST_RDNS : "injected", icon: "" }, window.ethereum);
  }
}

// ---------- Conectare ----------
async function connect(w) {
  log(`Cer conectarea la ${w.info.name}… (aprobă în portofel)`, "wallet");
  const accs = await Promise.race([w.provider.request({ method: "eth_requestAccounts" }), timeout(120_000, "Conectare")]);
  await useWallet(w, accs);
  log(`Conectat: ${state.address}`, "ok");
}

async function useWallet(w, accs) {
  if (state.current && state.current.provider !== w.provider) detach(state.current.provider);
  state.current = w;
  state.address = ethers.getAddress(accs[0]);
  state.provider = new ethers.BrowserProvider(w.provider, "any");
  state.chainId = Number(await w.provider.request({ method: "eth_chainId" }));
  state.loggedIn = sessionStorage.getItem(`siwe:${state.target}:${state.address}`) === "1";
  localStorage.setItem("lastWallet", w.info.rdns);
  w.provider.on?.("accountsChanged", onAccounts);
  w.provider.on?.("chainChanged", onChain);
}
function detach(p) { p.removeListener?.("accountsChanged", onAccounts); p.removeListener?.("chainChanged", onChain); }

function onAccounts(accs) {
  if (!accs?.length) { log("Portofelul s-a deconectat.", "warn"); disconnect(false); return; }
  state.address = ethers.getAddress(accs[0]);
  state.loggedIn = sessionStorage.getItem(`siwe:${state.target}:${state.address}`) === "1";
  log(`Cont schimbat: ${state.address}`, "wallet");
  refresh();
}
function onChain(cid) {
  state.chainId = Number(cid);
  state.provider = new ethers.BrowserProvider(state.current.provider, "any");
  log(`Rețea schimbată: ${CHAINS[state.chainId]?.name || REAL_NETS[state.chainId] || "chainId " + state.chainId}`, "wallet");
  refresh();
}

async function disconnect(ask = true) {
  if (ask && state.current) {
    try { await state.current.provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }); } catch {}
  }
  if (state.current) detach(state.current.provider);
  if (state.address) sessionStorage.removeItem(`siwe:${state.target}:${state.address}`);
  localStorage.removeItem("lastWallet");
  Object.assign(state, { current: null, provider: null, address: null, chainId: null, loggedIn: false });
  log("Deconectat de pe site.", "warn");
  refresh();
}

// ---------- Actiuni ----------
async function switchNetwork() {
  const p = state.current.provider;
  log(`Cer trecerea pe ${T().name}… (aprobă în portofel)`, "wallet");
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: T().add.chainId }] });
  } catch (e) {
    const c = e?.code ?? e?.data?.originalError?.code;
    if (c === 4902 || /unrecognized|not added|unknown chain|not supported/i.test(e?.message || "")) {
      log("Rețeaua nu există în portofel, o adaug…", "wallet");
      await p.request({ method: "wallet_addEthereumChain", params: [T().add] });
    } else throw e;
  }
}

async function signIn() {
  const nonce = ethers.hexlify(ethers.randomBytes(8)).slice(2);
  const message =
`${location.host} wants you to sign in with your Ethereum account:
${state.address}

Login pe Smart C (demo). Aceasta semnatura NU costa nimic si NU muta bani.

URI: ${location.origin}
Version: 1
Chain ID: ${state.target}
Nonce: ${nonce}
Issued At: ${new Date().toISOString()}`;
  log("Cer semnătura de login… (citește textul și semnează în portofel)", "wallet");
  const req = state.current.provider.request({
    method: "personal_sign",
    params: [ethers.hexlify(ethers.toUtf8Bytes(message)), state.address],
  });
  const sig = await Promise.race([req, timeout(120_000, "Semnătură")]);
  if (ethers.verifyMessage(message, sig) !== state.address) throw new Error("Semnătura nu corespunde adresei!");
  // ATENTIE: intr-o aplicatie reala, serverul genereaza nonce-ul si verifica semnatura.
  state.loggedIn = true;
  sessionStorage.setItem(`siwe:${state.target}:${state.address}`, "1");
  log(`Login reușit. Semnătură ${sig.slice(0, 18)}…`, "ok");
}

async function getTokens() {
  if (state.target === 31337) {
    // Local: contul #0 din Hardhat (deblocat) trimite bani de test, fara confirmare in portofel
    const local = new ethers.JsonRpcProvider(CHAINS[31337].rpc);
    const banker = await local.getSigner(0);
    if (state.data.eth < ethers.parseEther("1")) {
      await (await banker.sendTransaction({ to: state.address, value: ethers.parseEther("10") })).wait();
      log("Ai primit 10 ETH de test.", "ok");
    }
    await (await contracts(banker).token.mint(state.address, 1000n * FEE)).wait();
    log("Ai primit 1000 TUSDC de test.", "ok");
    return;
  }
  log("Cer 1000 TUSDC de la faucet-ul contractului… (confirmă în portofel)", "wallet");
  const { token } = contracts(await signer());
  await waitTx(await token.faucet(), "Faucet TUSDC");
}

async function payFlow() {
  const { token, gate } = contracts(await signer());
  if (state.data.allowance < FEE) {
    $("subtitle").textContent = "Confirmarea 1 din 2: Approve 1 TUSDC în portofel.";
    log("Pas 1/2 · approve(EntryGate, 1 TUSDC). În portofel vei vedea „Approve”.", "wallet");
    await waitTx(await token.approve(state.dep.gate, FEE), "Approve 1 TUSDC");
  }
  $("subtitle").textContent = "Confirmarea 2 din 2: plata intrării în portofel.";
  log("Pas 2/2 · payEntry(). În portofel vei vedea apelul către contract.", "wallet");
  // Nodul portofelului poate sa nu fi vazut inca approve-ul -> estimarea de gas esueaza. Reincercam.
  let tx;
  for (let i = 1; ; i++) {
    try { tx = await gate.payEntry(); break; }
    catch (e) {
      const stale = e?.code === "CALL_EXCEPTION" || /missing revert data|execution reverted/i.test(e?.message || "");
      if (!stale || i >= 4) throw e;
      log(`Portofelul nu vede încă approve-ul. Reîncerc în 5s… (${i}/3)`, "warn");
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  await waitTx(tx, "Plată intrare");
  log("Bun venit! Ai acces.", "ok");
}

async function revoke() {
  const { token } = contracts(await signer());
  log("Cer approve(EntryGate, 0) – retrag permisiunea.", "wallet");
  await waitTx(await token.approve(state.dep.gate, 0n), "Revoke");
}

// ---------- Citire date ----------
async function loadData() {
  const d = state.data;
  try {
    const [eth, nonce] = await Promise.all([state.read.getBalance(state.address), state.read.getTransactionCount(state.address)]);
    Object.assign(d, { eth, nonce });
    if (state.dep) {
      const { token, gate } = contracts(state.read);
      const [tok, allowance, access, members, treasury] = await Promise.all([
        token.balanceOf(state.address), token.allowance(state.address, state.dep.gate),
        gate.hasAccess(state.address), gate.totalMembers(),
        gate.treasury().catch(() => null), // contractele vechi nu au treasury
      ]);
      Object.assign(d, { tok, allowance, access, members, treasury });
    }
  } catch (e) { log("Nu pot citi datele de pe blockchain: " + errMsg(e), "warn"); }
}

// ---------- UI ----------
function setSteps(current) {
  const order = ["connect", "network", "login", "pay"];
  const idx = order.indexOf(current);
  document.querySelectorAll("#steps li").forEach((li, i) => {
    li.className = i < idx || current === "done" ? "done" : i === idx ? "current" : "";
  });
}

function show(id, on) { $(id).classList.toggle("hidden", !on); }

function mainButton(label, handler) {
  const b = $("btnMain");
  b.textContent = label;
  b.onclick = () => run(b, handler);
  b.disabled = false;
  show("btnMain", true);
}

function renderWalletButtons() {
  const list = $("walletList");
  list.innerHTML = "";
  const ws = [...state.wallets.values()].sort((a, b) => (b.info.rdns === TRUST_RDNS) - (a.info.rdns === TRUST_RDNS));
  ws.forEach((w, i) => {
    const b = document.createElement("button");
    b.className = "wallet-btn" + (i > 0 ? " alt" : "");
    if (w.info.icon) b.innerHTML = `<img alt="" src="${w.info.icon}" />`;
    b.append(`Conectează ${w.info.name}`);
    b.onclick = () => run(b, () => connect(w));
    list.appendChild(b);
  });
}

async function refresh() {
  const connected = !!state.address;
  const onTarget = connected && state.chainId === state.target;
  if (connected && onTarget) await loadData();
  const d = state.data;

  // reset
  ["btnMain", "btnDeepLink", "accessBox", "btnFaucet", "btnRevoke", "addrBox"].forEach((id) => show(id, false));
  $("walletList").innerHTML = "";
  show("btnDisconnect", connected);

  // badge
  const badge = $("netBadge");
  badge.className = "badge " + (!connected ? "muted" : onTarget ? "ok" : "bad");
  badge.textContent = !connected ? "neconectat" : `${short(state.address)}${onTarget ? "" : " · rețea greșită"}`;

  // detalii
  $("iWallet").textContent = state.current?.info.name || "–";
  $("iAddress").textContent = state.address || "–";
  $("iNetwork").textContent = !connected ? "–"
    : CHAINS[state.chainId]?.name || (REAL_NETS[state.chainId] ? `${REAL_NETS[state.chainId]} ⚠️ (rețea REALĂ)` : `chainId ${state.chainId}`);
  const showData = connected && onTarget;
  $("iEth").textContent = showData ? fmt(d.eth, 18, "ETH") : "–";
  $("iToken").textContent = showData && state.dep ? fmt(d.tok, 6, "TUSDC") : "–";
  $("iNonce").textContent = showData ? String(d.nonce) : "–";
  $("iAllowance").textContent = showData && state.dep ? fmt(d.allowance, 6, "TUSDC") : "–";
  $("iLogin").innerHTML = connected ? (state.loggedIn ? `<span class="yes">✔ semnat</span>` : `<span class="no">nu</span>`) : "–";
  $("iAccess").innerHTML = showData && state.dep ? (d.access ? `<span class="yes">✔ DA</span>` : `<span class="no">nu</span>`) : "–";
  $("iMembers").textContent = showData && state.dep ? String(d.members) : "–";
  $("iTreasury").textContent = showData && d.treasury ? d.treasury : "–";
  const ex = T()?.explorer;
  $("iContracts").innerHTML = state.dep
    ? (ex ? `<a href="${ex}/address/${state.dep.token}" target="_blank">TUSDC</a> · <a href="${ex}/address/${state.dep.gate}" target="_blank">EntryGate</a>`
          : `TUSDC ${short(state.dep.token)} · EntryGate ${short(state.dep.gate)}`)
    : "nepublicate";

  if (state.busy) return; // nu schimbam butonul cat timp o actiune e in curs
  const title = $("title"), sub = $("subtitle");

  if (!state.dep) {
    setSteps("connect");
    title.textContent = "Contractele nu sunt publicate";
    sub.textContent = "Rulează deploy pentru rețeaua aleasă (vezi README).";
    return;
  }

  // 1. Fara portofel
  if (!connected) {
    setSteps("connect");
    if (state.wallets.size === 0) {
      if (isIOS) {
        // Pe iPhone, Trust Wallet refuza deep link-ul "open_url": userul lipeste linkul in cautarea din aplicatie
        title.textContent = "Deschide site-ul din Trust Wallet";
        sub.innerHTML = "Pe iPhone: <b>1)</b> apasă „Copiază linkul”, <b>2)</b> deschide aplicația Trust Wallet, " +
          "<b>3)</b> apasă 🔍 (jos-dreapta), <b>4)</b> lipește linkul în căutare și deschide-l.";
        mainButton("Copiază linkul", async () => {
          try { await navigator.clipboard.writeText(location.href); log("Link copiat. Lipește-l în căutarea din Trust Wallet.", "ok"); }
          catch { log(`Copiază manual: ${location.href}`, "warn"); }
        });
      } else if (isMobile) {
        title.textContent = "Deschide site-ul în Trust Wallet";
        sub.textContent = "Butonul deschide aplicația Trust Wallet cu acest site în browserul ei, unde poți semna.";
        $("btnDeepLink").href = `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(location.href)}`;
        show("btnDeepLink", true);
      } else {
        title.textContent = "Nu am găsit niciun portofel";
        sub.textContent = "Instalează extensia Trust Wallet în browser și reîncarcă pagina.";
      }
      return;
    }
    title.textContent = "Conectează portofelul";
    sub.textContent = "Site-ul va vedea doar adresa ta publică. Nu poate muta nimic fără confirmarea ta.";
    renderWalletButtons();
    return;
  }

  // 2. Retea gresita
  if (!onTarget) {
    setSteps("network");
    title.textContent = `Trece pe ${T().name}`;
    sub.textContent = REAL_NETS[state.chainId]
      ? `Acum ești pe ${REAL_NETS[state.chainId]} (rețea cu bani reali). Testul rulează pe ${T().name}.`
      : `Testul rulează pe ${T().name}.`;
    mainButton(`Trece pe ${T().name}`, switchNetwork);
    return;
  }

  show("addrBox", true);
  $("addrFull").textContent = state.address;

  // 3. Login
  if (!state.loggedIn) {
    setSteps("login");
    title.textContent = "Semnează pentru login";
    sub.textContent = "Un mesaj text, gratuit. Nu mută bani: doar dovedește că deții adresa.";
    mainButton("Semnează login (gratuit)", signIn);
    return;
  }

  // 4. Acces deja platit
  if (d.access) {
    setSteps("done");
    title.textContent = "Bun venit, membru!";
    sub.textContent = `Ai plătit intrarea. Membri totali: ${d.members}.`;
    show("accessBox", true);
    show("btnRevoke", d.allowance > 0n);
    return;
  }

  setSteps("pay");
  show("btnRevoke", d.allowance > 0n);

  // 4a. Fara ETH pentru gas
  if (d.eth === 0n) {
    title.textContent = "Ai nevoie de ETH de test pentru taxe";
    sub.textContent = state.target === 31337
      ? "Apasă butonul ca să primești bani de test."
      : "Fiecare tranzacție are o taxă mică (gas). Ia ETH Sepolia gratuit de la un faucet pe adresa de mai jos, apoi reîncarcă.";
    if (state.target === 31337) mainButton("Primește 10 ETH + 1000 TUSDC", getTokens);
    return;
  }

  // 4b. Fara TUSDC
  if (d.tok < FEE) {
    title.textContent = "Ia-ți TUSDC de test";
    sub.textContent = "Ai nevoie de 1 TUSDC pentru intrare. Faucet-ul îți dă 1000, gratuit (plătești doar gas de test).";
    mainButton("Primește 1000 TUSDC de test", getTokens);
    return;
  }

  // 4c. Plata
  title.textContent = "Plătește intrarea: 1 TUSDC";
  sub.textContent = (d.allowance >= FEE
    ? "Permisiunea există deja. Rămâne doar plata (1 confirmare)."
    : "Vei confirma de 2 ori în portofel: 1) Approve exact 1 TUSDC, 2) plata.")
    + (d.treasury ? ` Tokenul ajunge direct în portofelul ${short(d.treasury)}.` : "");
  mainButton("Plătește 1 TUSDC", payFlow);
  show("btnFaucet", true);
}

// ---------- Butoane secundare ----------
$("btnFaucet").onclick = (e) => run(e.currentTarget, getTokens);
$("btnRevoke").onclick = (e) => run(e.currentTarget, revoke);
$("btnDisconnect").onclick = () => disconnect(true);
$("btnClearLog").onclick = (e) => { e.preventDefault(); $("log").innerHTML = ""; };
$("btnCopy").onclick = async () => {
  try { await navigator.clipboard.writeText(state.address); log("Adresă copiată.", "ok"); }
  catch { log("Nu pot copia automat. Selectează adresa manual.", "warn"); }
};

// ---------- Start ----------
(async function init() {
  log(`Pagina s-a încărcat${isMobile ? " (telefon)" : ""}. Caut portofele…`);
  let deps = {};
  try { deps = await (await fetch("deployments.json", { cache: "no-store" })).json(); } catch {}

  // Alegem reteaua tinta: ?net=local|sepolia, altfel local pe localhost (daca exista), altfel Sepolia
  const want = new URLSearchParams(location.search).get("net");
  const isLocalHost = ["localhost", "127.0.0.1"].includes(location.hostname);
  const byKey = (k) => Number(Object.keys(CHAINS).find((id) => CHAINS[id].key === k));
  state.target = want ? byKey(want)
    : isLocalHost && deps["31337"] ? 31337
    : 11155111;
  state.dep = deps[String(state.target)] || null;
  state.read = new ethers.JsonRpcProvider(T().rpc, state.target, { staticNetwork: true });
  $("targetName").textContent = T().name;
  log(state.dep ? `Rețea țintă: ${T().name}. Contracte găsite.` : `Rețea țintă: ${T().name}. Contractele lipsesc!`, state.dep ? "info" : "warn");

  setTimeout(async () => {
    legacyWallets();
    const last = localStorage.getItem("lastWallet");
    const w = (last && state.wallets.get(last)) || (isMobile && state.wallets.size === 1 ? [...state.wallets.values()][0] : null);
    if (w) {
      try {
        const accs = await w.provider.request({ method: "eth_accounts" });
        if (accs?.length) { await useWallet(w, accs); log(`Reconectat automat la ${w.info.name}.`, "ok"); }
      } catch {}
    }
    refresh();
  }, 700);
})();
