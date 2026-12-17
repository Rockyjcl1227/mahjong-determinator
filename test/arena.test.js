import {test} from "node:test";
import assert from "node:assert/strict";
import Majiang from "@kobalab/majiang-core";
import {practiceBank,styleMatch} from "../src/practice.js";
import {cloud} from "../src/cloud.js";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";

test("200 reproducible distinct legal practice hands",()=>{
  const bank=practiceBank();
  assert.deepEqual(bank,practiceBank());
  assert.equal(new Set(bank.map(b=>b.hand)).size,200);
  for(const {hand} of bank){
    assert.equal(hand.replace(/\D/g,"").length,14);
    const h=Majiang.Shoupai.fromString(hand);
    assert.ok(Majiang.Util.xiangting(h)>=0);
    assert.ok(h.get_dapai().length);
  }
});
test("manual hands count once, excluding auto",()=>{
  const actions=Array.from({length:8},(_,handId)=>({context:{handId,auto:false},type:"discard"}));
  assert.match(styleMatch(actions),/黑泽咲/);
  actions[0].context.auto=true;
  assert.match(styleMatch([...actions,...actions]),/7\/8/);
});
test("save migration, identity isolation and cross-origin rejection",async()=>{
  const sql=new DatabaseSync(":memory:");
  sql.exec(readFileSync("drizzle/0000_saves.sql","utf8"));
  const db={prepare:q=>({bind:(...args)=>({first:()=>sql.prepare(q).get(...args),run:()=>sql.prepare(q).run(...args)})})};
  const send=(name,method="GET",origin="https://example.org")=>cloud(new Request("https://example.org/api/session",{method,headers:{origin,"content-type":"application/json","oai-authenticated-user-id":name},body:method==="PUT"?JSON.stringify({version:2,seed:42,actions:[]}):undefined}),db);
  assert.equal((await send("")).status,401);
  assert.equal((await send("a","PUT","https://example.com")).status,403);
  assert.equal((await send("a","PUT")).status,200);
  assert.equal((await (await send("a")).json()).session.seed,42);
  assert.equal((await (await send("b")).json()).session,null);
});
