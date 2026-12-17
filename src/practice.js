import Majiang from "@kobalab/majiang-core";

// Reproducible closed hands. Each template adds incomplete blocks or loose tiles.
export function practiceBank() {
  const bank = [], seen = new Set();
  let seed = 123459;
  const roll = n => {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * n);
  };
  for (let attempts=0; bank.length<200 && attempts<5000; attempts++) {
    const group = bank.length%4;
    const tiles = [];
    const randomTile = () => roll(34);
    for(let i=0;i<[3,2,1,2][group];i++) {
      const start = roll(3)*9+roll(7);
      tiles.push(start,start+1,start+2);
    }
    for(let i=0;i<[1,1,4,2][group];i++){
      const p = randomTile();
      tiles.push(p,p);
    }
    if(group===1 || group===3) {
      const p=roll(3)*9+roll(7);
      tiles.push(p,p+(group===1?2:1));
    }
    while(tiles.length<14) tiles.push(randomTile());
    if(tiles.some(p=>tiles.filter(t=>t===p).length>4)) continue;
    const hand = ["m","p","s","z"].map((s,i)=>{
      const nums=tiles.filter(t=>Math.floor(t/9)===i).map(t=>t%9+1).sort().join("");
      return nums ? s+nums : "";
    }).join("");
    if(seen.has(hand)||Majiang.Util.xiangting(Majiang.Shoupai.fromString(hand))<0) continue;
    seen.add(hand);
    bank.push({hand,round:"模拟牌型",note:["听牌取舍","嵌张改良","对子与面子","两面与对子"][group]});
  }
  return bank;
}

export function styleMatch(actions) {
  const hands = new Map();
  for(const action of actions){
    const ctx=action.context;
    if(!ctx || ctx.auto !== false || !Number.isInteger(ctx.handId)) continue;
    const entry=hands.get(ctx.handId)||{open:false,riichi:false};
    entry.open ||= action.type==="call";
    entry.riichi ||= !!action.riichi;
    hands.set(ctx.handId,entry);
  }
  const total=hands.size;
  if(total<8) return "牌风对照 · 手动参与 "+total+"/8 局后解锁";
  const rate=k=>100*[...hands.values()].filter(h=>h[k]).length/total;
  const open=rate("open"), riichi=rate("riichi");
  const distance=([,a,b])=>Math.hypot(open-a,riichi-b);
  const players=[["小林刚",38.4,18.5],["瑞原明奈",27.1,22],["佐佐木寿人",27,20.2],["黑泽咲",10.2,18.6]];
  const [name,a,b]=players.sort((x,y)=>distance(x)-distance(y))[0];
  return "牌风初测 · 接近"+name+" ｜ "+total+" 局中副露 "+open.toFixed(1)+"%，立直 "+riichi.toFixed(1)+"%。选手参考 "+a+"% / "+b+"%。仅比较四位选手的两项频率，样本较小。";
}
