// Tes pengolahan transaksi running-trade.js (ingest, dedup, order, silang broker, cakupan, evaluasi). Jalankan: node test/rt-ingest.test.js
// Memuat file asli di dalam vm dengan stub browser; tidak butuh paket tambahan.
const fs=require("fs"), vm=require("vm"), path=require("path"), assert=require("assert");
const root=path.join(__dirname,"..");
function load(){
  const store={}, noop=()=>{}, fnProxy=()=>new Proxy(function(){},{get:(t,k)=>k===Symbol.toPrimitive?()=>"":fnProxy(),apply:()=>fnProxy()});
  const X=new Proxy({
    E:s=>String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"),
    LS:(k,d)=>k in store?JSON.parse(store[k]):d, SV:(k,v)=>{ store[k]=JSON.stringify(v); },
    ownTickers:()=>new Set(), toast:noop, notify:(m)=>{ (global.__notes=global.__notes||[]).push(m); }, act:noop, addTab:(id,t,v)=>{ win.__view=v; }, current:()=>"x", repaint:noop, onChange:noop, onInput:noop,
  },{get:(t,k)=>k in t?t[k]:noop});
  const win={Date,ExtrasAPI:X,addEventListener:noop,__RT_TEST:{},setInterval:()=>0};
  const doc={addEventListener:noop,getElementById:(id)=>id==="rtDyn"?(win.__el=win.__el||{innerHTML:"",scrollTop:0,scrollLeft:0,querySelector:()=>null,querySelectorAll:()=>[],getAttribute:()=>null,style:{},classList:{add:noop,remove:noop,contains:()=>false},addEventListener:noop}):null,querySelector:()=>null,querySelectorAll:()=>[],currentScript:null,createElement:()=>({style:{},setAttribute:noop,appendChild:noop,classList:{add:noop,remove:noop}}),head:{appendChild:noop},body:{appendChild:noop},documentElement:{style:{}}};
  const ctx=vm.createContext({window:win,document:doc,console,setInterval:()=>0,setTimeout:()=>0,clearTimeout:noop,Date,Math,JSON,Intl,Map,Set,
    localStorage:{getItem:()=>null,setItem:noop},navigator:{},location:{hash:""},fetch:()=>Promise.reject(new Error("no net")),
    stockbitRawRequest:undefined,state:{},performance:{now:()=>Date.now()}});
  ctx.globalThis=win; win.window=win;
  vm.runInContext(fs.readFileSync(path.join(root,"rt-core.js"),"utf8"),ctx,{filename:"rt-core.js"});
  vm.runInContext("window.RTCore=typeof RTCore!=='undefined'?RTCore:window.RTCore",ctx);
  vm.runInContext(fs.readFileSync(path.join(root,"running-trade.js"),"utf8"),ctx,{filename:"running-trade.js"});
  const api=win.__RT_TEST.api; api.getHtml=()=>(win.__el?win.__el.innerHTML:""); api.getView=()=>win.__view(); return api;
}
// baris REST persis seperti dari Stockbit (id selalu "0")
const row=(o)=>Object.assign({id:"0",time:"10:00:01",action:"buy",code:"BBCA",price:"9,000",change:"+1.00%",lot:"10",is_broker_exists:false,buyer:"",seller:"",
  trade_number:"1000",buyer_type:"BROKER_TYPE_UNSPECIFIED",seller_type:"BROKER_TYPE_UNSPECIFIED",market_board:"RG",buy_order_number:"0",sell_order_number:"0",group_order_number:"0"},o);
const T0=Date.parse("2026-12-23T10:00:00+07:00");
let pass=0; const t=(n,f)=>{ try{ f(); pass++; console.log("  ok  "+n); }catch(e){ console.error("  GAGAL "+n+"\n      "+e.message); process.exitCode=1; } };

t("id REST '0' tidak membuat transaksi satu saham saling menghapus", ()=>{
  const A=load(), {RT,ingest}=A;
  for(let i=0;i<5;i++) assert.ok(ingest(row({trade_number:String(2000+i),time:"10:00:0"+i,lot:String(100+i)}),"rest",T0+i*1000));
  assert.strictEqual(RT.trades.length,5);
});
t("trade_number yang sama (ditarik dua kali) hanya dihitung sekali", ()=>{
  const A=load(), {RT,ingest}=A; const r=row({trade_number:"3000",lot:"250"});
  ingest(r,"rest",T0); ingest(r,"rest",T0); assert.strictEqual(RT.trades.length,1);
});
t("nomor order '0' dianggap tidak ada; nomor asli tersimpan per sisi", ()=>{
  const A=load(), {RT,ingest}=A;
  ingest(row({trade_number:"4000",action:"buy",lot:"500"}),"rest",T0);
  ingest(row({trade_number:"4001",action:"buy",lot:"500",buy_order_number:"77",sell_order_number:"88"}),"rest",T0+1000);
  ingest(row({trade_number:"4002",action:"sell",lot:"500",buy_order_number:"77",sell_order_number:"88"}),"rest",T0+2000);
  assert.strictEqual(RT.trades[0].oid,null); assert.strictEqual(RT.trades[1].oid,"77"); assert.strictEqual(RT.trades[2].oid,"88");
});
t("order besar dipecah terdeteksi dari nomor order yang sama", ()=>{
  const A=load(), {RT,ingest,CFG,splitRaw}=A; CFG.accWin=60; CFG.bigJt=1;
  const now=Date.now(); for(let i=0;i<4;i++) ingest(row({trade_number:String(5000+i),code:"TLKM",price:"3,000",lot:"400",buy_order_number:"9001"}),"rest",now-(4-i)*1000);
  const sp=splitRaw(); const x=sp.find(r=>r.tk==="TLKM"); assert.ok(x,"order tidak terdeteksi"); assert.strictEqual(x.n,4); assert.strictEqual(x.tl,1600);
});
t("transaksi silang broker diabaikan, harga tetap tercatat", ()=>{
  const A=load(), {RT,ingest,CFG}=A; CFG.dropCross=true;
  ingest(row({trade_number:"6000",is_broker_exists:true,buyer:"YP",seller:"YP",price:"9,100",lot:"1,000"}),"rest",T0);
  ingest(row({trade_number:"6001",is_broker_exists:true,buyer:"YP",seller:"PD",price:"9,150",lot:"1,000"}),"rest",T0+1000);
  assert.strictEqual(RT.trades.length,1); assert.strictEqual(RT.st.cross,1); assert.strictEqual(RT.last.BBCA,9150);
});
t("opsi dropCross dimatikan: transaksi silang ikut dihitung", ()=>{
  const A=load(), {RT,ingest,CFG}=A; CFG.dropCross=false;
  ingest(row({trade_number:"6100",is_broker_exists:true,buyer:"YP",seller:"YP"}),"rest",T0); assert.strictEqual(RT.trades.length,1);
});
t("pemangkasan dedup membuang yang tertua, bukan semuanya", ()=>{
  const {trimSet}=load(); const S=new Set(); for(let i=0;i<60001;i++) S.add("k"+i); trimSet(S,60000,20000);
  assert.strictEqual(S.size,40001); assert.ok(!S.has("k0")); assert.ok(S.has("k60000"));
});
t("evaluasi akhir hari: menang/kalah dan rata² dihitung terhadap harga terakhir", ()=>{
  const A=load(), {RT,ingest,rec,eodBuild,eodText}=A;
  ingest(row({trade_number:"7000",code:"AAAA",price:"100",lot:"10"}),"rest",Date.now()-60000);
  ingest(row({trade_number:"7001",code:"BBBB",price:"200",lot:"10"}),"rest",Date.now()-60000);
  rec("H","AAAA",100,"uji"); rec("I","BBBB",200,"uji");
  ingest(row({trade_number:"7002",code:"AAAA",price:"110",lot:"10"}),"rest",Date.now());   // +10%
  ingest(row({trade_number:"7003",code:"BBBB",price:"190",lot:"10"}),"rest",Date.now());   // -5%
  const R=eodBuild(); assert.strictEqual(R.rows.length,2); assert.strictEqual(Math.round(R.all.win),50); assert.ok(Math.abs(R.all.avg-2.5)<1e-9);
  assert.ok(/Pilihan AI/.test(eodText(R)));
});
t("komposisi kelompok lot: lot besar beli + lot kecil jual = pola akumulasi, jumlah per kelompok benar", ()=>{
  const A=load(), {RT,ingest,compRaw}=A; const now=Date.now();
  for(let i=0;i<12;i++){ ingest(row({trade_number:String(8000+i),code:"CCCC",action:"buy",price:"1,000",lot:"500"}),"rest",now-60000+i); ingest(row({trade_number:String(8100+i),code:"CCCC",action:"sell",price:"1,000",lot:"5"}),"rest",now-30000+i); }
  const r=compRaw().find(x=>x.tk==="CCCC"); assert.ok(r,"saham tidak muncul");
  assert.strictEqual(r.pola,"A"); assert.strictEqual(Math.round(r.g[3].bv),12*500*1000*100); assert.strictEqual(Math.round(r.g[0].sv),12*5*1000*100);
  assert.ok(Math.abs(r.g.reduce((t,x)=>t+x.bv+x.sv,0)-r.tot)<1,"jumlah kelompok != total");
  assert.ok(r.diff>=99);
});
t("replay: jam virtual, seek membangun ulang akumulasi, alert/sinyal tidak keluar", ()=>{
  const A=load(), {RT,rpStart,rpSeek,rpSet,compRaw,now,rec,fire,sigs}=A; global.__notes=[]; globalThis.__lastA=A;
  const day="2026-12-22", t0=Date.parse(day+"T10:00:00+07:00"), rows=[];
  for(let i=0;i<30;i++) rows.push({tk:"DDDD",px:1000,lot:500,side:"B",est:false,ts:t0+i*60000,buyer:null,seller:null,oid:null,bF:false,sF:false,k:null,src:"r"});
  for(let i=0;i<30;i++) rows.push({tk:"DDDD",px:1000,lot:5,side:"S",est:false,ts:t0+i*60000+500,buyer:null,seller:null,oid:null,bF:false,sF:false,k:null,src:"r"});
  assert.ok(rpStart(day,rows)); assert.strictEqual(RT.on,false);
  assert.strictEqual(now(),t0+60000); assert.strictEqual(RT.trades.length,3);          // 2 beli (menit 0 dan 1) + 1 jual (menit 0,5 dtk) sampai menit ke-1
  rpSeek(t0+20*60000); assert.strictEqual(RT.trades.length,41); assert.strictEqual(now(),t0+20*60000);
  rpSeek(t0+29*60000+1000); assert.strictEqual(RT.trades.length,60);
  const r=compRaw().find(x=>x.tk==="DDDD"); assert.ok(r&&r.pola==="A"); assert.ok(r.wBig>=99,"besar 15 mnt"); assert.ok(r.wBigN>=3);
  const before=sigs().length; rec("H","DDDD",1000,"uji"); fire("🧮 uji replay"); assert.strictEqual(sigs().length,before); assert.strictEqual(global.__notes.length,0); assert.strictEqual(RT.replay.fired.length,1); assert.strictEqual(RT.replay.alerts.length,1);
  rpSet(10); assert.ok(RT.replay);
  A.dynRender(); const h=A.getHtml(); assert.ok(h.indexOf("MODE REPLAY")>=0&&h.indexOf("2026-12-22")>=0,"kartu replay tidak tampil");
});
t("panel Alat memuat kontrol baru", ()=>{
  const A=load(); const html=String(A.getView());
  ["rtRpList","rtJrnAi","rtx-pola","rtx-rg","rtai-px","rtEod","rtHealth","rtx-cross"].forEach(x=>assert.ok(html.indexOf(x)>=0,"kontrol hilang: "+x));
});
t("jurnal posisi: R, win rate, profit factor", ()=>{
  const A=load(), {POS,jrnRows,jrnStats}=A;
  POS.push({tk:"AAAA",ts:1,en:100,sl:95,tp1:110,tp2:120,cl:"TP2",px:115},{tk:"BBBB",ts:2,en:200,sl:190,cl:"SL",px:190},{tk:"CCCC",ts:3,en:50,sl:48,cl:"SL",px:48});
  const S=jrnStats(jrnRows()); assert.strictEqual(S.n,3); assert.strictEqual(Math.round(S.win),33); assert.ok(Math.abs(S.best-3)<1e-9); assert.ok(Math.abs(S.worst+1)<1e-9);
  assert.ok(Math.abs(S.pf-1.5)<1e-9,"pf="+S.pf);   // untung 3R, rugi 2R
});
t("jenis broker: dikelompokkan F/L/G, UNSPECIFIED diabaikan", ()=>{
  const A=load(), {RT,ingest,btRaw}=A; const now=Date.now();
  ingest(row({trade_number:"9000",code:"EEEE",is_broker_exists:true,buyer:"AK",seller:"YP",buyer_type:"BROKER_TYPE_FOREIGN",seller_type:"BROKER_TYPE_LOCAL",price:"1,000",lot:"100"}),"rest",now-1000);
  ingest(row({trade_number:"9001",code:"EEEE",is_broker_exists:true,buyer:"YP",seller:"AK",buyer_type:"BROKER_TYPE_LOCAL",seller_type:"BROKER_TYPE_FOREIGN",price:"1,000",lot:"40"}),"rest",now-500);
  ingest(row({trade_number:"9002",code:"EEEE",price:"1,000",lot:"10"}),"rest",now-200);
  const r=btRaw().find(x=>x.tk==="EEEE"); assert.ok(r); assert.strictEqual(Math.round(r.nF),(100-40)*1000*100); assert.strictEqual(Math.round(r.nL),-(100-40)*1000*100);
  assert.ok(RT.st.btypes.BROKER_TYPE_FOREIGN>=2);
});
t("broker lintas hari: hitung hari beruntun dari riwayat top_buy", ()=>{
  const A=load(), {RT,ingest,bhList,CFG}=A; CFG.bigJt=1; const now=Date.now();
  for(let i=0;i<3;i++) ingest(row({trade_number:String(9100+i),code:"FFFF",is_broker_exists:true,buyer:"YP",seller:"PD",price:"1,000",lot:"300"}),"rest",now-1000+i);
  const d=n=>new Date(now+7*3600000-n*86400000).toISOString().slice(0,10);
  RT.bhRows=[{trade_date:d(1),ticker:"FFFF",top_buy:[["YP",5e8],["CC",1e8]]},{trade_date:d(2),ticker:"FFFF",top_buy:[["YP",4e8]]},{trade_date:d(3),ticker:"FFFF",top_buy:[["CC",4e8]]}]; RT.bhMap=null;
  const r=bhList().find(x=>x.tk==="FFFF"&&x.br==="YP"); assert.ok(r,"tidak terdeteksi"); assert.strictEqual(r.n,3);
});
t("rezim pasar: rgBad aktif saat rata² perubahan harga saham tersibuk <= -1%", ()=>{
  const A=load(), {RT,ingest,rgBad,CFG}=A; CFG.rgMode="tandai"; CFG.rgThr=1; const now=Date.now();
  for(let k=0;k<20;k++){ const tk="Q"+String.fromCharCode(65+k)+"XX"; ingest(row({trade_number:String(9200+k*3),code:tk,price:"1,000",lot:"100",time:"09:00:00"}),"rest",now-60000);
    for(let j=1;j<=20;j++) ingest(row({trade_number:String(9201+k*100+j),code:tk,price:"980",lot:"100"}),"rest",now-30000+j); }
  assert.strictEqual(rgBad(),true); CFG.rgMode="off"; assert.strictEqual(rgBad(),false);
});
t("alert pola komposisi: terpicu saat BARU berubah jadi akumulasi, tidak untuk keadaan awal, dan dicatat sebagai sinyal", ()=>{
  const A=load(), {RT,ingest,alerts,CFG,sigs}=A; global.__notes=[]; CFG.polaAlert=true; CFG.rgMode="off"; RT.on=true; const now=Date.now();
  const add=(n0,side,lot,k)=>{ for(let i=0;i<12;i++) ingest(row({trade_number:String(n0+i),code:"GGGG",action:side,price:"1,000",lot:String(lot)}),"rest",now-60000+k*100+i); };
  add(9300,"buy",5,0); add(9320,"sell",5,1); add(9340,"buy",500,2); add(9360,"sell",500,3);     // seimbang: pola belum A
  alerts();                                                                                    // keadaan awal: dicatat diam-diam
  assert.ok(!global.__notes.some(m=>m.indexOf("🧮")===0),"alert terpicu untuk keadaan awal");
  A.RT.polaAt=0; add(9400,"buy",800,4); add(9420,"sell",5,5); add(9440,"sell",5,6); add(9460,"sell",5,7);
  alerts();
  assert.ok(global.__notes.some(m=>m.indexOf("🧮 GGGG")===0),"alert pola tidak terpicu: "+JSON.stringify(global.__notes));
  assert.ok(sigs().some(g=>g.ty==="K"&&g.tk==="GGGG"));
  const n=global.__notes.length; A.RT.polaAt=0; alerts(); assert.strictEqual(global.__notes.filter(m=>m.indexOf("🧮 GGGG")===0).length,1,"alert ganda");
});
t("render dyn(): kartu baru muncul di mode Lengkap dan tidak error", ()=>{
  const A=load(), {RT,ingest,CFG}=A; const now=Date.now(); CFG.minLot=0;
  for(let i=0;i<25;i++){ ingest(row({trade_number:String(9500+i),code:"HHHH",action:i%2?"buy":"sell",price:"1,000",lot:i%2?"600":"6"}),"rest",now-60000+i*100); }
  RT.view="lengkap"; A.dynRender(); const h=A.getHtml();
  ["Komposisi akumulasi beli vs jual","Jenis broker","Broker konsisten lintas hari","Jurnal posisi","Order besar dipecah"].forEach(x=>assert.ok(h.indexOf(x)>=0,"kartu hilang: "+x));
  assert.ok(h.indexOf("HHHH")>=0); RT.view="ringkas"; A.dynRender(); assert.ok(A.getHtml().indexOf("Komposisi akumulasi beli vs jual")<0);
});
console.log("\n"+pass+" tes lulus"+(process.exitCode?" — ADA YANG GAGAL":""));
