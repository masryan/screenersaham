// Tes pengolahan transaksi running-trade.js (ingest, dedup, order, silang broker, cakupan, evaluasi). Jalankan: node test/rt-ingest.test.js
// Memuat file asli di dalam vm dengan stub browser; tidak butuh paket tambahan.
const fs=require("fs"), vm=require("vm"), path=require("path"), assert=require("assert");
const root=path.join(__dirname,"..");
function load(){
  const store={}, noop=()=>{}, fnProxy=()=>new Proxy(function(){},{get:(t,k)=>k===Symbol.toPrimitive?()=>"":fnProxy(),apply:()=>fnProxy()});
  const X=new Proxy({
    E:s=>String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"),
    LS:(k,d)=>k in store?JSON.parse(store[k]):d, SV:(k,v)=>{ store[k]=JSON.stringify(v); },
    ownTickers:()=>new Set(), toast:noop, notify:noop, act:noop, addTab:noop, current:()=>"x", repaint:noop, onChange:noop, onInput:noop,
  },{get:(t,k)=>k in t?t[k]:noop});
  const win={ExtrasAPI:X,addEventListener:noop,__RT_TEST:{},setInterval:()=>0};
  const doc={addEventListener:noop,getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[],currentScript:null,createElement:()=>({style:{},setAttribute:noop,appendChild:noop,classList:{add:noop,remove:noop}}),head:{appendChild:noop},body:{appendChild:noop},documentElement:{style:{}}};
  const ctx=vm.createContext({window:win,document:doc,console,setInterval:()=>0,setTimeout:()=>0,clearTimeout:noop,Date,Math,JSON,Intl,Map,Set,
    localStorage:{getItem:()=>null,setItem:noop},navigator:{},location:{hash:""},fetch:()=>Promise.reject(new Error("no net")),
    stockbitRawRequest:undefined,state:{},performance:{now:()=>Date.now()}});
  ctx.globalThis=win; win.window=win;
  vm.runInContext(fs.readFileSync(path.join(root,"rt-core.js"),"utf8"),ctx,{filename:"rt-core.js"});
  vm.runInContext("window.RTCore=typeof RTCore!=='undefined'?RTCore:window.RTCore",ctx);
  vm.runInContext(fs.readFileSync(path.join(root,"running-trade.js"),"utf8"),ctx,{filename:"running-trade.js"});
  return win.__RT_TEST.api;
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
console.log("\n"+pass+" tes lulus"+(process.exitCode?" — ADA YANG GAGAL":""));
