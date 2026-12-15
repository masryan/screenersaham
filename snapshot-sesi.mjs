#!/usr/bin/env node
// ==========================================================
// snapshot-sesi.mjs
// Fitur: "Beli Pagi, Jual Sore" (BPJS) — mengisi tabel `sesi_snapshots`.
//
//   node snapshot-sesi.mjs pagi [--all] [--dry-run]
//   node snapshot-sesi.mjs sore [--all] [--dry-run]
//
// OTOMATIS: workflow .github/workflows/snapshot-sesi.yml menjalankannya
// tiap hari bursa (pagi ±09:15 WIB, sore ±16:10 WIB). Manual dari laptop juga bisa.
//
// ENV: SUPABASE_URL (otomatis ditambah /rest/v1 bila belum ada), SUPABASE_KEY.
//      Boleh lewat file .env di folder yang sama.
//
// SUMBER TICKER: tabel `watchlists`; bila kosong → semua ticker di `stocks`.
//      `--all` memaksa semua ticker di `stocks`.
//
// YANG DIJAGA (supaya statistik riwayat BPJS tidak tercemar):
//   • Yahoo Finance meminta cookie + crumb → diambil otomatis, diulang sekali bila kedaluwarsa.
//   • Hanya harga yang transaksi terakhirnya HARI INI (WIB) yang disimpan. Saat bursa libur atau
//     saham belum transaksi, barisnya dilewati, sehingga tidak ada "return 0%" palsu.
//   • Pagi: transaksi terakhir harus ≥ 09:00 WIB (bukan data pra-pembukaan). Sore: ≥ 15:00 WIB.
//   • Jam yang disimpan (captured_*_at) = jam transaksi terakhir menurut Yahoo, BUKAN jam skrip jalan.
//     Harga saham BEI di Yahoo tertunda ±10–20 menit, jadi jam itu yang jujur.
//   • Gagal menulis / Yahoo menolak semua permintaan → keluar dengan kode 1 (job Actions merah).
// ==========================================================

import { readFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const BATCH = 40;
const MIN_PAGI = 9 * 60;      // 09:00 WIB
const MIN_SORE = 15 * 60;     // 15:00 WIB

export function loadDotEnv(env = process.env, file = "./.env") {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export function parseArgs(argv, env) {
  const mode = String(argv[2] || "").toLowerCase();
  let url = env.SUPABASE_URL || "";
  if (url && !url.endsWith("/rest/v1")) url = url.replace(/\/$/, "") + "/rest/v1";
  const errors = [];
  if (!["pagi", "sore"].includes(mode)) errors.push("Cara pakai: node snapshot-sesi.mjs <pagi|sore> [--all] [--dry-run]");
  if (!url || !env.SUPABASE_KEY) errors.push("SUPABASE_URL / SUPABASE_KEY belum di-set (env var atau ./.env).");
  return { mode, all: argv.includes("--all"), dryRun: argv.includes("--dry-run"), url, key: env.SUPABASE_KEY || "", errors };
}

const wibFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" });
const wibHm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const wibDate = (ms) => wibFmt.format(new Date(ms));                                   // "YYYY-MM-DD"
export const wibMinutes = (ms) => { const [h, m] = wibHm.format(new Date(ms)).split(":").map(Number); return h * 60 + m; };

const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Yahoo Finance: cookie + crumb, lalu quote per kelompok ----------
export async function getYahooAuth(fetchImpl = fetch) {
  const cookieRes = await fetchImpl("https://fc.yahoo.com", { redirect: "manual", headers: { "User-Agent": UA } });
  const cookie = (cookieRes.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const crumbRes = await fetchImpl("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { "User-Agent": UA, ...(cookie ? { Cookie: cookie } : {}) } });
  const text = crumbRes.ok ? (await crumbRes.text()).trim() : "";
  return { cookie, crumb: text && !text.startsWith("<") ? text : "" };
}

// Mengembalikan { quotes: Map(ticker → {price, volume, timeMs}), httpFail, groups }
export async function fetchYahooBatch(tickers, { fetchImpl = fetch, delayMs = 250, log = console } = {}) {
  const quotes = new Map(); let httpFail = 0, groups = 0, auth = { cookie: "", crumb: "" };
  try { auth = await getYahooAuth(fetchImpl); } catch (e) { log.warn(`  [yahoo] gagal ambil crumb: ${e.message}`); }
  if (!auth.crumb) log.warn("  [yahoo] crumb kosong — permintaan mungkin ditolak (HTTP 401).");
  for (const group of chunk(tickers, BATCH)) {
    groups++;
    const symbols = group.map((t) => `${t}.JK`).join(",");
    const call = () => fetchImpl(`https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols)}${auth.crumb ? `&crumb=${encodeURIComponent(auth.crumb)}` : ""}`,
      { headers: { "User-Agent": UA, ...(auth.cookie ? { Cookie: auth.cookie } : {}) } });
    try {
      let res = await call();
      if ((res.status === 401 || res.status === 403) && groups === 1) {          // crumb kedaluwarsa → ambil baru, ulang sekali
        try { auth = await getYahooAuth(fetchImpl); res = await call(); } catch (e) { /* tetap gagal di bawah */ }
      }
      if (!res.ok) { httpFail++; log.warn(`  Yahoo gagal (HTTP ${res.status}) untuk ${group.length} ticker`); continue; }
      const list = (await res.json())?.quoteResponse?.result || [];
      for (const q of list) {
        const t = String(q.symbol || "").replace(/\.JK$/, "").toUpperCase();
        if (!t || q.regularMarketPrice == null) continue;
        quotes.set(t, { price: q.regularMarketPrice, volume: q.regularMarketVolume ?? null, timeMs: q.regularMarketTime ? q.regularMarketTime * 1000 : null });
      }
    } catch (e) { httpFail++; log.warn(`  Error fetch grup (${group.length} ticker): ${e.message}`); }
    await sleep(delayMs);
  }
  return { quotes, httpFail, groups };
}

// ---------- pilih baris yang layak disimpan ----------
export function pickRows({ mode, tickers, quotes, today }) {
  const rows = []; const skip = { noPrice: 0, noTime: 0, stale: 0, early: 0 };
  const minMin = mode === "pagi" ? MIN_PAGI : MIN_SORE;
  for (const ticker of tickers) {
    const q = quotes.get(ticker);
    if (!q || q.price == null) { skip.noPrice++; continue; }
    if (!q.timeMs) { skip.noTime++; continue; }
    if (wibDate(q.timeMs) !== today) { skip.stale++; continue; }              // transaksi terakhir bukan hari ini (libur / belum ada transaksi)
    if (wibMinutes(q.timeMs) < minMin) { skip.early++; continue; }            // data pra-pembukaan / belum sesi sore
    const at = new Date(q.timeMs).toISOString(), row = { ticker, trade_date: today };
    if (mode === "pagi") { row.harga_pagi = q.price; row.volume_pagi = q.volume; row.captured_pagi_at = at; }
    else { row.harga_sore = q.price; row.volume_sore = q.volume; row.captured_sore_at = at; }
    rows.push(row);
  }
  return { rows, skip };
}

// ---------- Supabase ----------
const headers = (key) => ({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" });

export async function getTickers(cfg, fetchImpl = fetch, log = console) {
  const norm = (rows) => [...new Set(rows.map((r) => String(r.ticker).toUpperCase()))];
  if (!cfg.all) {
    const res = await fetchImpl(`${cfg.url}/watchlists?select=ticker`, { headers: headers(cfg.key) });
    if (res.ok) { const t = norm(await res.json()); if (t.length) { log.log(`Sumber ticker: watchlists (${t.length} ticker)`); return t; } }
    log.log("watchlists kosong/gagal diakses — pakai seluruh tabel stocks...");
  }
  const res = await fetchImpl(`${cfg.url}/stocks?select=ticker&limit=5000`, { headers: headers(cfg.key) });
  if (!res.ok) throw new Error(`Gagal ambil ticker dari stocks: HTTP ${res.status}`);
  const t = norm(await res.json()); log.log(`Sumber ticker: stocks (${t.length} ticker)`); return t;
}

export async function upsertSnapshots(cfg, rows, fetchImpl = fetch, log = console) {
  let failed = 0;
  for (const group of chunk(rows, 200)) {
    const res = await fetchImpl(`${cfg.url}/sesi_snapshots?on_conflict=ticker,trade_date`, { method: "POST", headers: { ...headers(cfg.key), Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(group) });
    if (!res.ok) { failed += group.length; let msg = `HTTP ${res.status}`; try { const b = await res.json(); if (b?.message) msg += ` — ${b.message}`; } catch {} log.error(`  Gagal upsert ${group.length} baris: ${msg}`); }
    else log.log(`  Upsert OK: ${group.length} baris.`);
  }
  return failed;
}

// Mengembalikan kode keluar: 0 sukses / bursa libur, 1 gagal
export async function run(argv, env, { fetchImpl = fetch, log = console, now = Date.now(), delayMs = 250 } = {}) {
  const cfg = parseArgs(argv, env);
  if (cfg.errors.length) { cfg.errors.forEach((e) => log.error(e)); return 1; }
  log.log(`=== snapshot-sesi.mjs — mode: ${cfg.mode.toUpperCase()}${cfg.dryRun ? " (DRY-RUN)" : ""} — ${new Date(now).toISOString()} ===`);
  const tickers = await getTickers(cfg, fetchImpl, log);
  if (!tickers.length) { log.log("Tidak ada ticker untuk di-snapshot. Selesai."); return 0; }
  log.log(`Mengambil harga dari Yahoo Finance untuk ${tickers.length} ticker...`);
  const { quotes, httpFail, groups } = await fetchYahooBatch(tickers, { fetchImpl, log, delayMs });
  log.log(`Harga diterima untuk ${quotes.size}/${tickers.length} ticker (${httpFail}/${groups} kelompok gagal).`);
  if (!quotes.size) { log.error("FATAL: Yahoo tidak memberi satu harga pun (kemungkinan ditolak/rate-limit). Tidak ada yang ditulis."); return 1; }
  const today = wibDate(now), { rows, skip } = pickRows({ mode: cfg.mode, tickers, quotes, today });
  log.log(`Layak simpan: ${rows.length} · dilewati: tanpa harga ${skip.noPrice}, tanpa jam ${skip.noTime}, bukan hari ini ${skip.stale}, terlalu pagi/awal ${skip.early}.`);
  if (!rows.length) {
    if (skip.stale > 0 && skip.stale >= quotes.size * 0.8) { log.log(`Hampir semua harga bukan dari ${today} — bursa libur atau belum buka. Tidak ada yang ditulis.`); return 0; }
    log.error("Tidak ada baris yang layak disimpan (lihat rincian di atas)."); return 1;
  }
  if (cfg.dryRun) { log.log(`DRY-RUN: ${rows.length} baris TIDAK ditulis. Contoh:`, JSON.stringify(rows.slice(0, 3))); return 0; }
  const failed = await upsertSnapshots(cfg, rows, fetchImpl, log);
  if (failed) { log.error(`Selesai dengan ${failed} baris gagal ditulis.`); return 1; }
  log.log("=== Selesai. ==="); return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadDotEnv();
  run(process.argv, process.env).then((c) => process.exit(c)).catch((e) => { console.error("FATAL:", e); process.exit(1); });
}
