# Online Course: plată de test cu Trust Wallet (Sepolia)

Pagina: `https://flywinlucky.github.io/Test-Contract/course/`

**Cum funcționează:** „Buy Course” trimite **o singură tranzacție**: `TestUSD.transfer(BANCA, 5)`.
Plata merge direct din portofelul cumpărătorului în bancă (`0xDcB034d731FeCf8EB2CFC317cC5c24ABeb50b6cE`).
Nu există `approve`, deci după plată nu rămâne nicio permisiune pe portofel. Site-ul așteaptă confirmarea pe blockchain și verifică în tranzacție evenimentul `Transfer(cumpărător → bancă, 5 TestUSD)`. Abia apoi afișează **Payment Successful**.

> 🧪 Doar Sepolia (testnet). TestUSD (TUSDC, `0x9d15525F279EE23312B0dB701adc85068509fd74`) nu are valoare reală.

## Configurare (o singură dată)

Toate setările sunt sus în `course/app.js`:

| Setare | Ce e |
|---|---|
| `WC_PROJECT_ID` | Project ID gratuit de pe **cloud.reown.com** (WalletConnect). Necesar doar pentru telefon din Safari/Chrome. |
| `BANK` | Portofelul care primește banii (banca). |
| `PRICE` | Prețul în TestUSD (implicit `5`). |

Pași pentru Project ID:
1. Intri pe cloud.reown.com, îți faci cont și creezi un proiect.
2. Copiezi **Project ID** în `WC_PROJECT_ID`.
3. La **Allowed domains** adaugi `flywinlucky.github.io` (și `localhost` pentru teste locale).
4. Faci commit + push.

## Pornire locală

Din folderul proiectului Smart C:
```powershell
node serve.js website/Test-Contract 5174
```
Apoi deschizi `http://localhost:5174/course/`.

## Cumpărătorul are nevoie de

- **ETH Sepolia** pentru taxa de rețea (gas), de la un faucet (ex. Google Cloud Sepolia faucet);
- **TestUSD**: dacă n-are, pe pagină apare butonul „Primește 1000 gratuit”, care apelează `faucet()` din contract.
- În Trust Wallet trebuie adăugată rețeaua **Sepolia** (Setări → Advanced Settings → Rețele personalizate) și, ca să vadă soldul, tokenul TUSDC (Add custom token).

## Testare

**PC (extensia Trust Wallet):** deschizi pagina → **Buy Course** → confirmi conectarea → confirmi tranzacția (5 TUSDC către bancă) → **Payment Successful**.

**Telefon, varianta 1 (merge fără Project ID):** în aplicația Trust Wallet apeși 🔍, lipești linkul paginii, apoi Buy Course și confirmi.

**Telefon, varianta 2 (WalletConnect, cu Project ID):** deschizi pagina în Safari/Chrome → **Buy Course** → în fereastra WalletConnect alegi **Trust Wallet** → aprobi conectarea în aplicație → te întorci în browser → confirmi plata în aplicație (butonul „Deschide Trust Wallet” te duce acolo) → **Payment Successful**.

## Debug logs

Pe pagină apar: Wallet connected, Payment requested, Waiting for confirmation, Transaction approved, Transaction hash (cu link Etherscan), Payment completed, Error / Rejected.
