import {partition, matchesOwner} from "../src/utils/shopProfile";
import test from "node:test";
import assert from "node:assert/strict";
import {buildDeviceSyncPayload,mergeSyncState,stockBalance,stockFields} from "../src/utils/multiDeviceSync";
import {makeHead,expand,readDevice,saveDevice,recoverLegacy,orphanBackups} from "../src/utils/checkpoint";
import type {Product,StockMovement} from "../src/types";

const empty = {products:{},notes:{},movements:{}};
const product:Product={id:"p",name:"Чай",quantity:10,maxQuantity:10,updatedAt:"1",
  purchasePrice:1,salePrice:2,aiDescription:"",imageDataUrl:""};
function state(id:string,delta:number,start=10) {
  const row:StockMovement={id,productId:"p",productName:"Чай",price:2,createdAt:id,
    source:"tap",type:delta>0?"incoming":"sale",delta};
  return buildDeviceSyncPayload({deviceId:id,deviceName:id,
    products:[{...product,updatedAt:id,...stockFields(start+delta)}],
    movements:[row],shoppingNotes:[],tombstones:empty});
}
type Payload=ReturnType<typeof state>;
function merge(remotePayloads:Payload[], localProducts:Product[]=[],localMovements:StockMovement[]=[]) {
  return mergeSyncState({remotePayloads,localProducts,localMovements,localNotes:[],localTombstones:empty});
}
const a=state("a",-3), b=state("b",-4);
test("Новое устройство: порядок и повторы не влияют на остаток",()=>{
  for(const rows of [[a,b],[b,a],[a,b,a]]) {
    const x=merge(rows);
    assert.equal(x.products[0].quantity,3);
    assert.equal(x.movements.length,2);
    const y=merge(rows,x.products,x.movements);
    assert.equal(y.products[0].quantity,3);
    assert.equal(y.changed,false);
  }
});
test("Продажи и поступление с трёх устройств",()=>{
  assert.equal(merge([state("a",50,100),state("b",-20,100),state("c",-15,100)]).products[0].quantity,115);
});
test("Недостача сохраняется до поступления",()=>{
  const x=merge([state("a",-1,1),state("b",-1,1)]);
  assert.equal(stockBalance(x.products[0]),-1);
  assert.equal(merge([state("c",4,1)],x.products,x.movements).products[0].quantity,3);
});
test("Отмена до и после получения продажи",()=>{
  const cancel={...a,deletedMovements:{a:"3"},products:[{...a.products[0],quantity:10,updatedAt:"z"}],movements:[]};
  const first=merge([a,b]);
  assert.equal(merge([cancel],first.products,first.movements).products[0].quantity,6);
  assert.equal(merge([cancel,a,b]).products[0].quantity,6);
});
test("Удаление сильнее запоздалой правки",()=>{
  assert.equal(merge([a,{...b,deletedProducts:{p:"0"}}]).products.length,0);
});
test("Полная история свыше 1500 операций",()=>{
  const rows=Array.from({length:1601},(_,i)=>({...a.movements[0],id:String(i)}));
  const p=buildDeviceSyncPayload({products:[product],movements:rows,deviceName:"a",deviceId:"a",shoppingNotes:[],tombstones:empty});
  assert.equal(p.movements.length,1601);
});
test("Повторное чтение изменений от одной копии, включая удаление",()=>{
  const next={...a,products:b.products,movements:b.movements,deletedMovements:{a:"4"}};
  const h=JSON.parse(JSON.stringify(makeHead("file",a,next)));
  const expected = JSON.parse(JSON.stringify(next));
  assert.deepEqual(expand(a,h),expected);
  assert.deepEqual(expand(a,h),expected);
  assert.throws(()=>expand(b,h));
});
test("Drive: сбой отправки не разрушает предыдущую версию, повтор не удваивает продажу",async()=>{
  const files=new Map<string,string>();
  let fail=false;
  const original=globalThis.fetch;
  globalThis.fetch=async(url,opts)=>{
    const id=String(url).split("?")[0].split("/").pop()!;
    if(!opts?.body) return new Response(files.get(id));
    if(fail) throw new Error("offline");
    const blocks=String(opts.body).split("--dnevnik_sync_json_boundary");
    const payload=blocks[2].split("\r\n\r\n")[1].trim();
    const key=opts.method==="PATCH"?id:String(files.size+1);
    files.set(key,payload);
    return Response.json({id:key,name:"device"});
  };
  try {
    const head=await saveDevice("mock","device",a,null);
    const next={...a,products:[{...a.products[0],quantity:3}],movements:[...a.movements,...b.movements]};
    fail=true;
    await assert.rejects(saveDevice("mock","device",next,head.fileId));
    assert.equal((await readDevice("mock",head.fileId)).products[0].quantity,7);
    fail=false;
    for(let i=0;i<2;i++) await saveDevice("mock","device",next,head.fileId);
    const result=await readDevice("mock",head.fileId);
    assert.equal(result.movements.length,2);
    assert.equal(result.products[0].quantity,3);
    assert.equal(files.size,2);
  } finally { globalThis.fetch=original; }
});
test("Потеря файла одного телефона: выбирается только его последняя копия",()=>{
  const file=(name:string,modifiedTime:string)=>({name,modifiedTime,fileId:name,sizeBytes:1});
  const newest=file("dnevnik_backup_b_2.json","2");
  assert.deepEqual(orphanBackups([file("dnevnik_sync_a.json","3")],
    [file("dnevnik_backup_a_1.json","1"),file("dnevnik_backup_b_1.json","1"),newest]),[newest]);
});
test("Старая урезанная история не списывается второй раз",()=>{
  const old={...a.movements[0],id:"old",createdAt:"0",delta:-2};
  const rows=Array.from({length:1500},(_,i)=>({...a.movements[0],id:String(i),delta:-1}));
  const legacy={...a,completeJournal:undefined,movements:rows};
  assert.equal(recoverLegacy([legacy],[old]),true);
  assert.equal(merge([legacy],[],[old]).products[0].quantity,7);
  assert.equal(legacy.movements.length,1501);
});
test("Дробное количество",()=>{
  assert.equal(merge([state("a",-0.1),state("b",-0.2)]).products[0].quantity,9.7);
});

test("A → B → выход → A: разные базы, очереди и устройства, прежняя база доступна A",()=>{
  const a="a@example.com", b="b@example.com";
  for(const legacy of [a,b,""]) {
    const owners = [a,b,""].map(email=>partition(email,legacy));
    for(const key of ["database","device","dirty","deletes"] as const)
      assert.equal(new Set(owners.map(p=>p[key])).size,3);
    assert.equal(partition(legacy,legacy).database,"skladfoto_db_v1");
    assert.deepEqual(partition(" A@EXAMPLE.COM ",legacy),owners[0]);
    const db = new Map([[owners[0].database,["A"]]]);
    assert.equal(db.has(owners[1].database),false);
    assert.equal(db.has(owners[2].database),false);
    db.set(owners[1].database,["B"]);
    assert.deepEqual(db.get(partition(a,legacy).database),["A"]);
  }
});
test("Drive недоступен при чужом токене, другой сессии или выходе",()=>{
  const a="a@example.com",b="b@example.com";
  assert.ok(matchesOwner(a,a,a,a.toUpperCase()));
  for(const other of [b,null,undefined,""]) {
    assert.ok(!matchesOwner(a,a,other,a));
    assert.ok(!matchesOwner(a,other,a,a));
    assert.ok(!matchesOwner(a,a,a,other));
  }
  assert.ok(!matchesOwner("","",""));
});

import {resolveChoice} from "../src/utils/lastShop";
test("restart restores only the selected shop, even without a Drive token",()=>{
  const saved = {account:"b@example.com",original:"a@example.com"};
  assert.deepEqual(resolveChoice(null,null,null,saved),saved);
  assert.deepEqual(resolveChoice("1",null,null,saved),saved);
  assert.equal(resolveChoice("1","C@example.com",null,saved).account,"c@example.com");
});
test("logout overrides old choice and legacy ownership never signs in a guest",()=>{
  assert.equal(resolveChoice("0",null,null,{account:"a",original:"a"}).account,"");
  assert.equal(resolveChoice(null,null,"a").account,"");
});
