// Tes pengolahan transaksi running-trade.js (ingest, dedup, order, silang broker, cakupan, evaluasi). Jalankan: node test/rt-ingest.test.js
// Memuat file asli di dalam vm dengan stub browser; tidak butuh paket tambahan.
const fs=require("fs"), vm=require("vm"), path=require("path"), assert=require("assert");
const root=path.join(__dirname,"..");
function load(o){
  const store={}, noop=()=>{}, fnProxy=()=>new Proxy(function(){},{get:(t,k)=>k===Symbol.toPrimitive?()=>"":fnProxy(),apply:()=>fnProxy()});
  const X=new Proxy({
    E:s=>String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"),
    LS:(k,d)=>k in store?JSON.parse(store[k]):d, SV:(k,v)=>{ store[k]=JSON.stringify(v); },
    ownTickers:()=>new Set(), toast:noop, notify:(m,f)=>{ (global.__notes=global.__notes||[]).push(m); (global.__tgflags=global.__tgflags||[]).push(f); }, act:noop, addTab:(id,t,v)=>{ win.__view=v; }, current:()=>"x", repaint:noop, onChange:noop, onInput:noop,
  },{get:(t,k)=>k in t?t[k]:noop});
  const win={Date,ExtrasAPI:X,addEventListener:noop,__RT_TEST:{},setInterval:()=>0};
  const doc={addEventListener:noop,getElementById:(id)=>id==="rtDyn"?(win.__el=win.__el||{innerHTML:"",scrollTop:0,scrollLeft:0,querySelector:()=>null,querySelectorAll:()=>[],getAttribute:()=>null,style:{},classList:{add:noop,remove:noop,contains:()=>false},addEventListener:noop}):null,querySelector:()=>null,querySelectorAll:()=>[],currentScript:null,createElement:()=>({style:{},setAttribute:noop,appendChild:noop,classList:{add:noop,remove:noop}}),head:{appendChild:noop},body:{appendChild:noop},documentElement:{style:{}}};
  const ctx=vm.createContext({TextEncoder,Blob,Response,URL,...(o&&o.noComp?{}:{CompressionStream}),...(o&&o.worker?{Worker:class FakeWorker{ constructor(){ this.msgs=[]; global.__fw=this; } postMessage(m){ this.msgs.push(m); } terminate(){ this.dead=true; } }}:{}),sendTelegramDirect:async(m)=>{ (global.__tg=global.__tg||[]).push(m); return {ok:true}; },window:win,document:doc,console,setInterval:(f,ms)=>{ (global.__ints=global.__ints||[]).push(ms); return 0; },setTimeout:()=>0,clearTimeout:noop,Date,Math,JSON,Intl,Map,Set,
    localStorage:{getItem:k=>o&&o.ls&&k in o.ls?o.ls[k]:null,setItem:(k,v)=>{ if(o&&o.ls) o.ls[k]=String(v); }},navigator:{},location:{hash:""},fetch:()=>Promise.reject(new Error("no net")),
    stockbitRawRequest:undefined,state:{},performance:{now:()=>Date.now()}});
  ctx.globalThis=win; win.window=win;
  vm.runInContext(fs.readFileSync(path.join(root,"rt-core.js"),"utf8"),ctx,{filename:"rt-core.js"});
  vm.runInContext("window.RTCore=typeof RTCore!=='undefined'?RTCore:window.RTCore",ctx);
  vm.runInContext(fs.readFileSync(path.join(root,"running-trade.js"),"utf8"),ctx,{filename:"running-trade.js"});
  const api=win.__RT_TEST.api; api.X=X; api.getHtml=()=>(win.__el?win.__el.innerHTML:""); api.getView=()=>win.__view(); return api;
}
// baris REST persis seperti dari Stockbit (id selalu "0")
const row=(o)=>Object.assign({id:"0",time:"10:00:01",action:"buy",code:"BBCA",price:"9,000",change:"+1.00%",lot:"10",is_broker_exists:false,buyer:"",seller:"",
  trade_number:"1000",buyer_type:"BROKER_TYPE_UNSPECIFIED",seller_type:"BROKER_TYPE_UNSPECIFIED",market_board:"RG",buy_order_number:"0",sell_order_number:"0",group_order_number:"0"},o);
const T0=Date.parse("2026-12-23T10:00:00+07:00");
let pass=0; const queue=[]; const t=(n,f)=>{ queue.push([n,f]); };
process.on("beforeExit",()=>{});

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
const mk=(tk,ts,px,lot,side)=>({tk,px,lot,side,est:false,ts,buyer:null,seller:null,oid:null,bF:false,sF:false,k:null,src:"r"});
t("backtest pola: sinyal muncul saat transisi ke akumulasi dan hasil +15/+30 mnt dibaca dari harga sesudahnya", ()=>{
  const A=load(), {btPrep,pbRun,btEval,polaP}=A, t0=Date.parse("2026-12-22T10:00:00+07:00"), rows=[];
  for(let i=0;i<10;i++){ rows.push(mk("TTTT",t0+i*1000,1000,5,"B")); rows.push(mk("TTTT",t0+i*1000+500,1000,5,"S")); }     // fase seimbang: pola belum A (20 transaksi)
  for(let i=0;i<6;i++) rows.push(mk("TTTT",t0+5*60000+i*1000,1000,500,"B"));                                                 // lot besar mulai membeli
  for(let i=0;i<6;i++) rows.push(mk("TTTT",t0+5*60000+i*1000+500,1000,5,"S"));                                               // lot kecil menjual
  for(let m=6;m<=40;m++) rows.push(mk("TTTT",t0+m*60000,m>=18?1050:1000,5,"B"));                                             // harga naik setelah ±12 menit
  const pr=btPrep(rows.sort((a,b)=>a.ts-b.ts)), sg=pbRun(pr,polaP());
  assert.strictEqual(sg.length,1,"jumlah sinyal "+sg.length); assert.ok(sg[0].r15>4.9&&sg[0].r30>4.9,"r15="+sg[0].r15+" r30="+sg[0].r30);
  const e=btEval([pr],polaP()); assert.strictEqual(e.n,1); assert.ok(e.s30.w===100);
  const none=btEval([pr],{B:4,S:1,Bp:70,Sp:40}); assert.strictEqual(none.n,0,"tanpa lot ≥1000 tidak boleh ada sinyal");
});
t("batas pola dapat diubah: kelompok besar/kecil dan persen mengikuti pengaturan", ()=>{
  const A=load(), {polaOf}=A; const g=[{bv:0,sv:900},{bv:0,sv:0},{bv:0,sv:0},{bv:2000,sv:500},{bv:0,sv:0}];
  assert.strictEqual(polaOf(g,{S:1,B:3,Bp:60,Sp:45}).pola,"A");
  assert.strictEqual(polaOf(g,{S:1,B:3,Bp:90,Sp:45}).pola,"","besar 80% < 90%");
  assert.strictEqual(polaOf(g,{S:1,B:4,Bp:60,Sp:45}).pola,"","tak ada lot >=1000");
});
t("ringkasan pagi: hasil kemarin, broker konsisten, posisi terbuka", ()=>{
  const A=load(), {RT,amData,amPlain,POS,X}=A, now=Date.now(), y=now-86400000;
  X.SV("rt_sig",[{ty:"H",tk:"AAAA",ts:y,px:100,p30:103},{ty:"I",tk:"BBBB",ts:y,px:200,p30:196},{ty:"H",tk:"CCCC",ts:now,px:50,p30:51}]);
  POS.push({tk:"DDDD",ts:y,en:500,sl:480,tp1:540,tp2:580});
  const d=new Date(now+7*3600000-86400000*1).toISOString().slice(0,10), d2=new Date(now+7*3600000-86400000*2).toISOString().slice(0,10);
  RT.bhRows=[{trade_date:d,ticker:"EEEE",top_buy:[["YP",5e8]]},{trade_date:d2,ticker:"EEEE",top_buy:[["YP",4e8]]}]; RT.bhMap=null;
  const x=amData(); assert.strictEqual(x.all.n,2); assert.strictEqual(Math.round(x.all.win),50); assert.strictEqual(x.ai.length,1); assert.strictEqual(x.pos.length,1); assert.strictEqual(x.bh.length,1);
  const t=amPlain(x); ["Kemarin","Pilihan AI","EEEE","YP","DDDD"].forEach(w=>assert.ok(t.indexOf(w)>=0,"hilang: "+w));
});
t("serapan: HAKI dominan tetapi harga bertahan = 🛡; HAKA dominan tetapi harga tak naik = 🧱; harga ikut bergerak = bukan serapan", ()=>{
  const A=load(), {RT,ingest,absRaw,alerts,CFG,sigs}=A; global.__notes=[]; CFG.bigJt=1; CFG.rgMode="off"; CFG.absAlert=true; RT.on=true; const now=Date.now();
  const tr=(n,tk,side,px,lot,k)=>ingest(row({trade_number:String(n),code:tk,action:side,price:String(px),lot:String(lot)}),"rest",now-300000+k*1000);
  // UUUU: banyak jual agresif, harga turun sedikit lalu kembali naik (ditutup di atas tengah rentang)
  for(let i=0;i<20;i++) tr(9600+i,"UUUU",i%5===0?"buy":"sell",i<10?1000:(i===10?996:1000),300,i);
  // DDDD: banyak beli agresif tetapi harga tidak naik (ditutup di bawah tengah rentang)
  for(let i=0;i<20;i++) tr(9700+i,"DDDX",i%5===0?"sell":"buy",i<10?1000:(i===10?1004:1000),300,i);
  // MMMM: jual agresif dan harga memang jatuh -> bukan serapan
  for(let i=0;i<20;i++) tr(9800+i,"MMMM",i%5===0?"buy":"sell",1000-i*5,300,i);
  const L=absRaw(), u=L.find(x=>x.tk==="UUUU"), d=L.find(x=>x.tk==="DDDX"), m=L.find(x=>x.tk==="MMMM");
  assert.ok(u&&u.kind==="U","UUUU harus 🛡: "+JSON.stringify(L)); assert.ok(d&&d.kind==="D","DDDX harus 🧱"); assert.ok(!m,"MMMM bukan serapan");
  alerts();                                  // pertama: keadaan awal dicatat diam-diam
  assert.ok(!global.__notes.some(x=>x.indexOf("🛡")===0||x.indexOf("🧱")===0));
  A.RT.absAt=0; A.RT.flag={}; alerts();      // flag dihapus = seolah baru muncul
  assert.ok(global.__notes.some(x=>x.indexOf("🛡 UUUU")===0)); assert.ok(global.__notes.some(x=>x.indexOf("🧱 DDDX")===0));
  assert.ok(sigs().some(g=>g.ty==="S"&&g.tk==="UUUU")); assert.ok(!sigs().some(g=>g.ty==="S"&&g.tk==="DDDX"),"🧱 tidak dicatat sebagai sinyal beli");
});
t("render: kartu serapan dan panduan fitur tampil", ()=>{
  const A=load(), {RT}=A; RT.view="lengkap"; RT.guide=true; A.dynRender(); const h=A.getHtml();
  ["Serapan — agresor dominan","Panduan fitur","Replay tape","Jurnal posisi"].forEach(x=>assert.ok(h.indexOf(x)>=0,"hilang: "+x));
});
t("tidak ada deklarasi tingkat-atas atau aksi X.act ganda (penimpaan diam-diam fitur lama)", ()=>{
  const L=fs.readFileSync(path.join(root,"running-trade.js"),"utf8").split("\n"), d={}, a={};
  L.forEach((l,i)=>{ let m=l.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/); if(m) (d[m[1]]=d[m[1]]||[]).push(i+1); const c=l.match(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/); if(c) (d[c[1]]=d[c[1]]||[]).push(i+1); for(const q of l.matchAll(/X\.act\("([^"]+)"/g)) (a[q[1]]=a[q[1]]||[]).push(i+1); });
  const dd=Object.entries(d).filter(([k,v])=>v.length>1), aa=Object.entries(a).filter(([k,v])=>v.length>1);
  assert.deepStrictEqual(dd,[],"deklarasi ganda: "+JSON.stringify(dd)); assert.deepStrictEqual(aa,[],"aksi ganda: "+JSON.stringify(aa));
});
t("fitur bawaan tetap utuh: guideHtml (Cara pakai) dan btRun() (uji ulang TP1/SL) tanpa argumen", ()=>{
  const A=load(); A.RT.view="lengkap"; A.dynRender(); const h=A.getHtml(); assert.ok(h.length>500);
  const src=fs.readFileSync(path.join(root,"running-trade.js"),"utf8"); assert.ok(/function btRun\(\)\{/.test(src)&&/function guideHtml\(\)\{/.test(src));
  A.btRunOrig(); assert.ok(typeof A.RT.btHtml==="string"&&A.RT.btHtml.length>0,"btRun() bawaan tidak menghasilkan keluaran");
});
t("ekspor Excel: .xlsx valid (zip+XML), gaya header, filter, freeze, format angka, sel kosong rapi", async()=>{
  const A=load(), {RT,ingest,xlsxBuild,xlsFromTable,xlsSigSheet,xlsInfo,rec}=A; const now=Date.now();
  for(let i=0;i<25;i++) ingest(row({trade_number:String(9900+i),code:"XLSA",action:i%2?"buy":"sell",price:"1,000",lot:i%2?"600":"6"}),"rest",now-60000+i*100);
  rec("H","XLSA",1000,"uji, dengan koma & \"kutip\""); RT.view="lengkap"; A.dynRender();
  const ids=Object.keys(RT.tblData).filter(id=>RT.tblData[id].rows.length), sheets=ids.map(xlsFromTable).filter(Boolean); sheets.push(xlsSigSheet());
  assert.ok(sheets.length>=3,"lembar terlalu sedikit");
  const kg=sheets.find(s=>/Komposisi/.test(s.name)); assert.ok(kg,"tabel komposisi tidak diekspor");
  const bi=kg.cols.findIndex(c=>/Besar 15 mnt/.test(c.h)); assert.ok(bi>=0);
  assert.strictEqual(kg.rows[0][0],"XLSA","kolom ticker harus bersih dari ikon"); assert.ok(!kg.cols.some(c=>/^Komposisi (beli|jual)$/.test(c.h)),"kolom bar tidak boleh diekspor");
  assert.strictEqual(kg.name,"Komposisi kelompok lot"); assert.ok(kg.cols.some(c=>/Porsi dari seluruh beli/.test(c.h)));
  assert.strictEqual(kg.cols[bi].fmt,"p","kolom persen harus berformat %");
  const bytes=await xlsxBuild(sheets,xlsInfo("uji")); assert.ok(bytes[0]===0x50&&bytes[1]===0x4b,"bukan zip");
  const os=require("os"), cp=require("child_process"), outC=path.join(os.tmpdir(),"rt-test-deflate.xlsx"), outS=path.join(os.tmpdir(),"rt-test-stored.xlsx");
  fs.writeFileSync(outC,bytes);
  const B=load({noComp:true}); const bytes2=await B.xlsxBuild(sheets,B.xlsInfo("uji")); fs.writeFileSync(outS,bytes2);     // tanpa CompressionStream: zip tanpa kompresi
  assert.ok(bytes.length<bytes2.length,"kompresi tidak mengecilkan berkas");
  const py=cp.spawnSync("python3",["-c",fs.readFileSync(path.join(__dirname,"validate_xlsx.py"),"utf8"),outC,outS],{encoding:"utf8"});
  if(py.error||py.status===127){ console.log("      (python3/openpyxl tidak tersedia — validasi struktur dilewati)"); return; }
  assert.strictEqual(py.status,0,"validasi openpyxl gagal:\n"+py.stdout+py.stderr);
});
t("tab pengirim Telegram: hanya satu tab; tab lain dilewati; manual tetap terkirim; kunci basi diambil alih", async()=>{
  const ls={}, A=load({ls}), B=load({ls}); global.__tg=[]; global.__tgflags=[];
  assert.strictEqual(A.isLeader(),true); assert.strictEqual(B.isLeader(),false);
  const r1=await B.tgSend("otomatis dari tab B"); assert.strictEqual(r1.skipped,true); assert.strictEqual(global.__tg.length,0,"tab B tidak boleh mengirim");
  await B.tgSend("manual dari tab B",true); assert.strictEqual(global.__tg.length,1);
  await A.tgSend("otomatis dari tab A"); assert.strictEqual(global.__tg.length,2);
  B.CFG.tg=true; global.__tgflags=[]; B.fire("🧮 uji"); assert.strictEqual(global.__tgflags[global.__tgflags.length-1],false,"fire di tab pengikut tidak boleh meminta Telegram");
  A.CFG.tg=true; global.__tgflags=[]; A.fire("🧮 uji"); assert.strictEqual(global.__tgflags[global.__tgflags.length-1],true);
  const L=JSON.parse(ls.rt_leader); L.ts-=60000; ls.rt_leader=JSON.stringify(L);           // pemegang kunci mati (tab ditutup/ditidurkan)
  assert.strictEqual(B.isLeader(),true,"kunci basi harus diambil alih");
});
t("log error: digabung bila sama berturut-turut, maksimal 20 entri", ()=>{
  const A=load(), {RT,rtErr}=A; for(let i=0;i<5;i++) rtErr("rest",new Error("gagal sama")); assert.strictEqual(RT.errs.length,1); assert.strictEqual(RT.errs[0].n,5);
  for(let i=0;i<30;i++) rtErr("x"+i,"e"+i); assert.strictEqual(RT.errs.length,20); assert.strictEqual(RT.errs[19].w,"x29");
  assert.ok(/^\d{4}-\d{2}-\d{2}\.\d+$/.test(A.RT_BUILD),"format versi");
});
t("timer Worker: jadwal dikirim ke Worker, pesan memicu fungsi, dan jatuh balik ke timer biasa bila Worker error", ()=>{
  global.__ints=[]; const A=load({worker:true}), W=A.WT, fw=global.__fw; assert.strictEqual(W.ok(),true);
  assert.ok(fw.msgs.some(m=>m.op==="on"&&m.ms===1500),"tick utama harus di Worker"); assert.strictEqual(global.__ints.length,0,"tidak boleh ada timer biasa saat Worker hidup");
  let hit=0; const id=W.every(()=>{ hit++; },777); assert.ok(fw.msgs.some(m=>m.op==="on"&&m.id===id&&m.ms===777));
  fw.onmessage({data:id}); fw.onmessage({data:id}); assert.strictEqual(hit,2);
  let once=0; const oid=W.after(()=>{ once++; },50); fw.onmessage({data:oid}); fw.onmessage({data:oid}); assert.strictEqual(once,1,"after hanya sekali");
  W.cancel(id); assert.ok(fw.msgs.some(m=>m.op==="off"&&m.id===id)); fw.onmessage({data:id}); assert.strictEqual(hit,2,"setelah cancel tidak boleh terpicu");
  fw.onerror(); assert.strictEqual(W.ok(),false,"setelah error Worker dimatikan"); assert.ok(global.__ints.includes(1500),"jadwal harus pindah ke timer biasa: "+JSON.stringify(global.__ints));
  const n=global.__ints.length; W.every(()=>{},999); assert.strictEqual(global.__ints.length,n+1);
});
(async()=>{
  for(const [n,f] of queue){ try{ await f(); pass++; console.log("  ok  "+n); }catch(e){ console.error("  GAGAL "+n+"\n      "+(e&&e.message||e)); process.exitCode=1; } }
  console.log("\n"+pass+" tes lulus"+(process.exitCode?" — ADA YANG GAGAL":""));
})();
