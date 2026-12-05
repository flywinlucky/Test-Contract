// Online Course shop: plata de 5 TestUSD (TUSDC) pe Sepolia, direct in "banca".
// O singura tranzactie: TUSDC.transfer(BANK, 5). Fara approve, fara permisiuni ramase pe portofel.
import { ethers } from "../lib/ethers.min.js";

// ================== CONFIG ==================
// Project ID gratuit de pe https://cloud.reown.com (necesar pentru WalletConnect pe telefon, din Safari/Chrome).
// Fara el, merge doar cu extensia Trust Wallet sau din browserul din aplicatia Trust Wallet.
const WC_PROJECT_ID = "f1d7b1537f4bc5f57ad7d7eec7ac1d31";
const BANK = "0xDcB034d731FeCf8EB2CFC317cC5c24ABeb50b6cE";   // portofelul care primeste banii
const TOKEN = "0x9d15525F279EE23312B0dB701adc85068509fd74";  // TestUSD (TUSDC), 6 zecimale
const PRICE = "5";                                           // pretul cursului in TestUSD
const CHAIN_ID = 11155111;                                   // Sepolia
const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const EXPLORER = "https://sepolia.etherscan.io";
// Notificare Telegram dupa fiecare plata verificata.
// ATENTIE (doar pentru test): tokenul de aici e PUBLIC, oricine se uita in codul paginii il vede.
// Pentru varianta reala, tokenul sta pe un server (ex. monitorul scripts/tx-monitor.js sau un Cloudflare Worker).
const TELEGRAM_BOT_TOKEN = "9267213246:AAFmtUED5DGc7nd1w5bmetm9ndWD6NyjK4g";
const TELEGRAM_CHAT_ID = "6953089880";
// ============================================

const DECIMALS = 6;
const AMOUNT = ethers.parseUnits(PRICE, DECIMALS);
const ERC20 = new ethers.Interface([
  "function transfer(address to, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function faucet()",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const read = new ethers.JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
const token = new ethers.Contract(TOKEN, ERC20, read);
const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const $ = (id) => document.getElementById(id);

let wallet = null; // { provider (EIP-1193), name, address }

// ---------- Log ----------
function log(msg, type = "info", link) {
  const li = document.createElement("li");
  li.className = type;
  li.innerHTML = `<time>${new Date().toLocaleTimeString("ro-RO")}</time><span></span>`;
  const span = li.querySelector("span");
  span.textContent = msg;
  if (link) { const a = document.createElement("a"); a.href = link; a.target = "_blank"; a.textContent = " ↗"; span.append(a); }
  $("log").prepend(li);
  console.log(`[${type}] ${msg}`);
}
const rejected = (e) => [4001, "ACTION_REJECTED"].includes(e?.code) || /reject|denied|cancel/i.test(e?.message || "");

// ---------- Portofel: extensie / browserul din Trust Wallet (injectat) ----------
function injectedWallet() {
  return new Promise((resolve) => {
    const found = [];
    const onAnnounce = (ev) => found.push(ev.detail);
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      const trust = found.find((w) => w.info.rdns === "com.trustwallet.app");
      if (trust) return resolve({ provider: trust.provider, name: "Trust Wallet" });
      if (window.trustwallet) return resolve({ provider: window.trustwallet, name: "Trust Wallet" });
      if (found[0]) return resolve({ provider: found[0].provider, name: found[0].info.name });
      if (window.ethereum) return resolve({ provider: window.ethereum, name: "Portofel din browser" });
      resolve(null);
    }, 400);
  });
}

// ---------- Portofel: WalletConnect (Safari/Chrome pe telefon -> aplicatia Trust Wallet) ----------
let wcProvider = null;
async function walletConnect() {
  if (!WC_PROJECT_ID) {
    throw new Error("WalletConnect nu e configurat: completează WC_PROJECT_ID în course/app.js (vezi README).");
  }
  if (!wcProvider) {
    const { EthereumProvider } = await import("https://esm.sh/@walletconnect/ethereum-provider@2.26.1?bundle-deps");
    wcProvider = await EthereumProvider.init({
      projectId: WC_PROJECT_ID,
      optionalChains: [CHAIN_ID],
      rpcMap: { [CHAIN_ID]: RPC },
      showQrModal: true,
      methods: ["eth_sendTransaction", "wallet_switchEthereumChain", "wallet_addEthereumChain"],
      metadata: {
        name: "Smart C · Online Course",
        description: "Magazin de test pe Sepolia",
        url: location.origin,
        icons: [],
      },
    });
  }
  if (!wcProvider.session) await wcProvider.connect(); // deschide fereastra WalletConnect (QR / Trust Wallet)
  return { provider: wcProvider, name: "Trust Wallet (WalletConnect)" };
}

async function connect() {
  if (wallet) return wallet;
  const w = (await injectedWallet()) || (await walletConnect());
  const accounts = await w.provider.request({ method: "eth_requestAccounts" });
  wallet = { ...w, address: ethers.getAddress(accounts[0]) };
  log(`Wallet connected: ${wallet.address} (${wallet.name})`, "ok");
  w.provider.on?.("accountsChanged", (a) => { wallet = null; if (a?.length) log(`Cont schimbat: ${a[0]}`, "warn"); });
  return wallet;
}

async function ensureSepolia() {
  const p = wallet.provider;
  const current = Number(await p.request({ method: "eth_chainId" }));
  if (current === CHAIN_ID) return;
  log("Portofelul nu e pe Sepolia. Cer schimbarea rețelei…", "wallet");
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xaa36a7" }] });
  } catch (e) {
    if (rejected(e)) throw e;
    await p.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: "0xaa36a7", chainName: "Sepolia", rpcUrls: [RPC],
        nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 }, blockExplorerUrls: [EXPLORER],
      }],
    });
  }
  if (Number(await p.request({ method: "eth_chainId" })) !== CHAIN_ID) {
    throw new Error("Portofelul nu a trecut pe Sepolia. Activează rețelele de test în Trust Wallet și încearcă din nou.");
  }
}

// ---------- Cumparare ----------
async function buy() {
  $("buy").disabled = true;
  $("success").classList.add("hidden");
  try {
    await connect();
    await ensureSepolia();

    const [tusdc, eth] = await Promise.all([token.balanceOf(wallet.address), read.getBalance(wallet.address)]);
    if (eth === 0n) throw new Error("Nu ai ETH Sepolia pentru taxa de rețea (gas). Ia gratuit de la un faucet Sepolia.");
    if (tusdc < AMOUNT) {
      $("faucet").classList.remove("hidden");
      throw new Error(`Ai doar ${ethers.formatUnits(tusdc, DECIMALS)} TestUSD. Apasă „Primește 1000 gratuit”.`);
    }

    log(`Payment requested: ${PRICE} TestUSD → ${BANK}`, "wallet");
    const data = ERC20.encodeFunctionData("transfer", [BANK, AMOUNT]);
    const send = wallet.provider.request({
      method: "eth_sendTransaction",
      params: [{ from: wallet.address, to: TOKEN, data, value: "0x0" }],
    });
    log("Waiting for confirmation… (confirmă în Trust Wallet)", "wallet");
    if (isMobile && wallet.provider === wcProvider) $("openWallet").classList.remove("hidden");
    const hash = await send;
    $("openWallet").classList.add("hidden");
    log("Transaction approved", "ok");
    log(`Transaction hash: ${hash}`, "info", `${EXPLORER}/tx/${hash}`);

    const receipt = await read.waitForTransaction(hash, 1, 180_000);
    if (!receipt || receipt.status !== 1) throw new Error("Tranzacția a eșuat pe blockchain.");
    // Verificare: in tranzactie exista Transfer(user -> BANK, 5 TestUSD) emis de contractul TestUSD
    const paid = receipt.logs.some((l) => {
      if (l.address.toLowerCase() !== TOKEN.toLowerCase()) return false;
      try {
        const ev = ERC20.parseLog(l);
        return ev?.name === "Transfer" && ev.args.from === wallet.address && ev.args.to === BANK && ev.args.value === AMOUNT;
      } catch { return false; }
    });
    if (!paid) throw new Error("Tranzacția nu conține plata corectă către bancă.");

    log(`Payment completed: ${PRICE} TestUSD în banca ${BANK} (blocul ${receipt.blockNumber})`, "ok");
    notifyTelegram(hash, receipt.blockNumber);
    $("txLink").href = `${EXPLORER}/tx/${hash}`;
    $("txLink").textContent = `Vezi tranzacția: ${hash.slice(0, 18)}…`;
    $("success").classList.remove("hidden");
  } catch (e) {
    $("openWallet").classList.add("hidden");
    log(rejected(e) ? "Rejected: ai refuzat tranzacția în portofel." : `Error: ${e?.shortMessage || e?.message || e}`, "err");
  } finally {
    $("buy").disabled = false;
  }
}

// Trimite pe Telegram datele platii (nu blocheaza afisarea "Payment Successful" daca esueaza)
async function notifyTelegram(hash, block) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
  try {
    const bankBal = ethers.formatUnits(await token.balanceOf(BANK), DECIMALS);
    const device = isMobile ? (/iPhone|iPad/i.test(navigator.userAgent) ? "iPhone" : "Android") : "PC";
    const text = [
      "🎓 <b>Curs cumpărat!</b>",
      "",
      `💰 Sumă: <b>${PRICE} TestUSD</b>`,
      `👤 Cumpărător: <code>${wallet.address}</code>`,
      `👛 Portofel: ${wallet.name} · ${device}`,
      `🏦 Sold bancă: <b>${bankBal} TUSDC</b>`,
      `📦 Bloc: ${block} · ${new Date().toLocaleString("ro-RO")}`,
      "",
      `🔗 <a href="${EXPLORER}/tx/${hash}">Vezi tranzacția pe Etherscan</a>`,
      "🧪 Trimis din website · Sepolia testnet",
    ].join("\n");
    // Corp form-urlencoded = cerere "simpla", fara preflight CORS
    const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      body: new URLSearchParams({ chat_id: TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: "true" }),
    });
    const j = await r.json();
    log(j.ok ? "Telegram: notificare trimisă" : `Telegram: eroare ${j.description}`, j.ok ? "ok" : "warn");
  } catch (e) {
    log(`Telegram: nu am putut trimite (${e.message})`, "warn");
  }
}

// TestUSD gratuit (functia faucet() din contract; costa doar gas de test)
async function faucet() {
  try {
    await connect();
    await ensureSepolia();
    log("Cer 1000 TestUSD de la faucet… (confirmă în portofel)", "wallet");
    const hash = await wallet.provider.request({
      method: "eth_sendTransaction",
      params: [{ from: wallet.address, to: TOKEN, data: ERC20.encodeFunctionData("faucet", []), value: "0x0" }],
    });
    log(`Faucet trimis: ${hash}`, "info", `${EXPLORER}/tx/${hash}`);
    await read.waitForTransaction(hash, 1, 180_000);
    log("Ai primit 1000 TestUSD. Acum apasă Buy Course.", "ok");
    $("faucet").classList.add("hidden");
  } catch (e) {
    log(rejected(e) ? "Rejected: ai refuzat în portofel." : `Error: ${e?.shortMessage || e?.message || e}`, "err");
  }
}

$("payTo").textContent = `Plata merge direct la: ${BANK.slice(0, 8)}…${BANK.slice(-6)}`;
$("buy").onclick = buy;
$("faucet").onclick = faucet;
$("clear").onclick = () => ($("log").innerHTML = "");
log("Pagina e gata. Apasă Buy Course.");
