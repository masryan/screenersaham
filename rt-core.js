// rt-core.js — logika murni (tanpa DOM) untuk Running Trade: tangga lot, akumulasi per kelompok lot, label filter.
// Dimuat SEBELUM running-trade.js (lihat index.html). Bisa dites di Node: `node test/run.js`.
(function(root){
"use strict";
// Tangga batas lot. Transaksi masuk ke kelompok [LADDER[i], LADDER[i+1]). Min lot yang berada tepat di tangga dihitung PERSIS;
// nilai di antara dua anak tangga dibulatkan ke atas (lebih ketat) hanya untuk data akumulasi harian yang sudah terlanjur terkumpul.
const LADDER=[1,2,3,5,7,10,15,20,30,50,70,100,150,200,300,500,700,1000,1500,2000,3000,5000,7000,10000,20000,50000,100000];
const NB=LADDER.length, F=6;   // 6 angka per kelompok: bv, sv, bl, sl, nb, ns

function bucketOf(lot){
  if(!(lot>=LADDER[0])) return 0;
  let lo=0, hi=NB-1;
  while(lo<hi){ const mid=(lo+hi+1)>>1; if(LADDER[mid]<=lot) lo=mid; else hi=mid-1; }
  return lo;
}
const isLadder=m=>LADDER.indexOf(m)>=0||!(m>LADDER[0]);
function snapUp(m){                 // anak tangga terkecil yang >= m (m di atas tangga terakhir dipakai apa adanya)
  if(!(m>LADDER[0])) return LADDER[0];
  for(let i=0;i<NB;i++) if(LADDER[i]>=m) return LADDER[i];
  return m;
}
const newLb=()=>new Array(NB*F).fill(0);
function lbAdd(lb,lot,val,isBuy){
  const o=bucketOf(lot)*F;
  if(isBuy){ lb[o]+=val; lb[o+2]+=lot; lb[o+4]++; } else { lb[o+1]+=val; lb[o+3]+=lot; lb[o+5]++; }
}
function lbSum(lb,minLot){          // jumlahkan hanya kelompok dengan batas bawah >= min lot (dibulatkan ke atas bila tidak persis di tangga)
  const m=snapUp(minLot>0?minLot:0), s={bv:0,sv:0,bl:0,sl:0,nb:0,ns:0};
  if(!lb) return s;
  for(let i=0;i<NB;i++){ if(LADDER[i]<m) continue; const o=i*F; s.bv+=lb[o]; s.sv+=lb[o+1]; s.bl+=lb[o+2]; s.sl+=lb[o+3]; s.nb+=lb[o+4]; s.ns+=lb[o+5]; }
  return s;
}
function lbPack(lb){                // sparse: [[indeksKelompok,bv,sv,bl,sl,nb,ns],...] — ringkas untuk disimpan
  const out=[]; if(!lb) return out;
  for(let i=0;i<NB;i++){ const o=i*F; if(lb[o]||lb[o+1]||lb[o+4]||lb[o+5]) out.push([i,Math.round(lb[o]),Math.round(lb[o+1]),lb[o+2],lb[o+3],lb[o+4],lb[o+5]]); }
  return out;
}
function lbUnpack(arr){
  const lb=newLb(); if(!Array.isArray(arr)) return lb;
  arr.forEach(r=>{ if(!Array.isArray(r)) return; const i=+r[0]; if(!(i>=0&&i<NB)) return; const o=i*F; for(let k=0;k<F;k++) lb[o+k]=+r[k+1]||0; });
  return lb;
}
const lotOk=(minLot,lot)=>!(minLot>0&&lot<minLot);

// Label ringkas filter yang sedang aktif (untuk chip "Filter aktif"). c = CFG, x = {sec,q,secName}
function filterLabels(c,x){
  x=x||{}; const out=[], f=n=>Number(n).toLocaleString("id-ID");
  if(c.minLot>0) out.push("Min lot ≥ "+f(c.minLot));
  if(c.pxMin>0||c.pxMax>0) out.push("harga "+(c.pxMin>0?f(c.pxMin):"0")+"–"+(c.pxMax>0?f(c.pxMax):"∞"));
  if(c.minTrades>0) out.push("min "+f(c.minTrades)+" transaksi");
  if(c.onlyOwn) out.push("Watchlist");
  if(c.onlyBull) out.push("Bullish");
  if(c.zoneOnly) out.push("zona entri R:R ≥ "+c.rrMin);
  if(c.minRate>0) out.push("tape ≥ "+c.minRate+"/mnt");
  if(x.sec) out.push("sektor "+(x.secName||x.sec));
  if(x.q) out.push("cari “"+x.q+"”");
  return out;
}
// ---- Combo: deretan transaksi berurutan satu sisi (beli/jual) per ticker, SETELAH filter Min lot ----
// Transaksi di bawah Min lot tidak dihitung dan tidak memutus combo. Combo putus saat ada transaksi sisi lawan yang lolos filter.
// o = {minLot, jumbo:(x)=>boolean}. Mengembalikan combo sebelumnya yang baru saja putus (atau null).
function comboApply(M,x,o){
  o=o||{}; if(o.minLot>0&&x.lot<o.minLot) return null;
  const v=x.px*x.lot*100, s=x.side==="B"?"B":"S"; let c=M.get(x.tk), closed=null;
  if(!c||c.side!==s){ closed=c||null; c={tk:x.tk,side:s,n:0,lot:0,val:0,t0:x.ts,t1:x.ts,p0:x.px,p1:x.px,hi:x.px,lo:x.px,jb:0,mx:0}; M.set(x.tk,c); }
  c.n++; c.lot+=x.lot; c.val+=v; if(x.ts>c.t1) c.t1=x.ts; c.p1=x.px; if(x.px>c.hi) c.hi=x.px; if(x.px<c.lo) c.lo=x.px; if(x.lot>c.mx) c.mx=x.lot;
  if(o.jumbo&&o.jumbo(x)) c.jb++;
  return closed;
}
function comboRow(c,now,o){        // metrik turunan untuk tampilan; o = {liveSec}
  o=o||{}; const durS=Math.max(0,(c.t1-c.t0)/1000), idle=Math.max(0,(now-c.t1)/1000);
  return Object.assign({},c,{avgLot:c.lot/c.n,avgVal:c.val/c.n,perMin:c.n/(Math.max(durS,60)/60),durS,idle,alive:idle<=(o.liveSec||90),chg:c.p0>0?(c.p1-c.p0)/c.p0*100:0});
}
// ---- TradeBook Scanner: slot waktu per saham, hijau bila porsi beli >= ambang, "beruntun" = slot hijau berurutan sampai yang terbaru ----
// trades = [{tk,px,lot,side:"B"|"S",ts}]. o = {now, slotMs, nShow(=6), look(=24), buyPct(=55), minTrx(=3 per slot), minLot}.
// Slot disejajarkan ke jam (epoch / slotMs); slot terakhir = slot yang sedang berjalan. Status slot: "G" hijau, "R" merah, "E" kosong (transaksi < minTrx).
// Slot berjalan yang masih kosong dilewati saat menghitung beruntun (supaya tidak nol tiap pergantian slot); slot kosong di tengah memutus beruntun.
// Porsi beli ("Beli") = nilai beli / (beli + jual) pada slot-slot beruntun itu.
function slotScan(trades,o){
  o=o||{}; const slotMs=o.slotMs>0?o.slotMs:300000, nShow=Math.max(1,o.nShow||6), look=Math.max(nShow,o.look||24), thr=(o.buyPct>0?o.buyPct:55)/100,
    minTrx=o.minTrx>0?o.minTrx:1, ml=o.minLot>0?o.minLot:0, now=o.now>0?o.now:Date.now(), cur=Math.floor(now/slotMs), first=cur-look+1, M=new Map();
  for(let i=trades.length-1;i>=0;i--){
    const x=trades[i]; if(!x||(ml&&x.lot<ml)) continue; const k=Math.floor(x.ts/slotMs); if(k<first||k>cur) continue;
    let e=M.get(x.tk); if(!e){ e={bv:new Array(look).fill(0),sv:new Array(look).fill(0),n:new Array(look).fill(0)}; M.set(x.tk,e); }
    const j=k-first, v=x.px*x.lot*100; if(x.side==="B") e.bv[j]+=v; else e.sv[j]+=v; e.n[j]++;
  }
  const out=[];
  M.forEach((e,tk)=>{
    const st=new Array(look), rt=new Array(look);
    for(let j=0;j<look;j++){ const t=e.bv[j]+e.sv[j]; rt[j]=t>0?e.bv[j]/t:0; st[j]=e.n[j]<minTrx||!(t>0)?"E":(rt[j]>=thr-1e-12?"G":"R"); }
    let j=look-1; if(st[j]==="E") j--;
    let streak=0, bv=0, sv=0, nt=0; for(;j>=0&&st[j]==="G";j--){ streak++; bv+=e.bv[j]; sv+=e.sv[j]; nt+=e.n[j]; }
    const slots=[]; for(let q=look-nShow;q<look;q++) slots.push({st:st[q],pct:rt[q]*100,n:e.n[q],t:(first+q)*slotMs});
    out.push({tk,slots,streak,pct:bv+sv>0?bv/(bv+sv)*100:0,bv,sv,nt});
  });
  return out;
}
const api={LADDER,bucketOf,isLadder,snapUp,newLb,lbAdd,lbSum,lbPack,lbUnpack,lotOk,filterLabels,comboApply,comboRow,slotScan};
if(typeof module!=="undefined"&&module.exports) module.exports=api; else root.RTCore=api;
})(typeof window!=="undefined"?window:globalThis);
