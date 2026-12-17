import { practiceBank, styleMatch } from "./practice.js";
import { portrait } from "./figures.js";
const figures = [null, ...[1,2,3].map(id=>portrait(id,(2-id)*.15))];
import Majiang from "@kobalab/majiang-core";
import { HumanPlayer } from "./human-player.js";
import { MLeagueGame } from "./mleague-game.js";
import { createMLeagueRule, MLEAGUE_RULE_FACTS } from "./mleague-rules.js";
import { VisibleAI } from "./visible-ai.js";
import { inferOpponent } from "./opponent-belief.js";
import {
  clearSession, createSession, loadSession, persistSession, recordAction, portableSave,
} from "./game-save.js";
import {
  actionText, concealedTileCount, formatPoints, isRed, meldTiles, normalizedTile,
  relativeSeats, riverTiles, roundLabel, seatForPlayer, tileAsset, tileName,
  tilesFromShoupai, WIND_NAMES,
} from "./game-utils.js";

const $ = (selector) => document.querySelector(selector);
$("#rivals").innerHTML = ["赤木","傀","瓦西子"].map((name,i)=>`<figure><img src="${figures[i+1]}" alt=""><figcaption>${name}</figcaption></figure>`).join("");
const HUMAN_NAME = "乐乐";
const PLAYER_NAMES = [HUMAN_NAME, "赤木", "傀", "瓦西子"];
const AI_META = [
  { id: 1, code: "赤", mode: "牌效与押引" },
  { id: 2, code: "傀", mode: "速度与打点" },
  { id: 3, code: "瓦", mode: "守备与读牌" },
];
const TABLE_RELATIONS = { bottom: "自家", right: "下家", top: "对家", left: "上家" };
const PROFILE_KEY = "akagi-arena:profile:v1";

let game = null;
let human = null;
let decision = null;
let lastEvent = null;
let eventHistory = [];
let roundResult = null;
let finalResult = null;
let riichiMode = false;
let autoplay = false;
let adviceEnabled = true;
let autoplayTimer = null;
let activeSession = null;
let replayQueue = [];
let replaying = false;
let aiThoughts = new Map();
let announcementTimer = null;
let resultPhase = "detail";
let resultTimers = [];
let resultCountdownTimer = null;
let resultCountdown = 5;
let resultLocked = false;
let playerName = HUMAN_NAME;
let trainingProblemIndex = 0;
let decisionRecoveryTimer = null;
let decisionWatchdog = null;
let showPointDiff = false;
let revealOpponentHands = false;
let callMenuType = null;

const elements = {
  stage: $("#mahjongStage"),
  dock: $("#decisionDock"),
  coach: $("#coachContent"),
  aiRoster: $("#aiRoster"),
  eventLog: $("#eventLog"),
  resultOverlay: $("#resultOverlay"),
  roundLabel: $("#roundLabel"),
  eventLabel: $("#eventLabel"),
  honba: $("#honbaValue"),
  riichi: $("#riichiValue"),
  wall: $("#wallValue"),
  dora: $("#doraTiles"),
  speed: $("#speedSelect"),
  autoplay: $("#autoplayToggle"),
  advice: $("#adviceToggle"),
  rulesDialog: $("#rulesDialog"),
  saveBadge: $("#saveBadge"),
  announcement: $("#tableAnnouncement"),
  tacticalDrawer: $("#tacticalDrawer"),
  lobby: $("#lobbyOverlay"),
};

function escapeHTML(value = "") {
  return String(value).replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  }[char]));
}

function setSaveBadge(text, mode = "saved") {
  if (!elements.saveBadge) return;
  elements.saveBadge.className = `save-badge ${mode}`;
  elements.saveBadge.innerHTML = `<i></i><span>${escapeHTML(text)}</span>`;
}

function loadProfile() {
  try {
    return JSON.parse(window.localStorage.getItem(PROFILE_KEY) || "null") || {};
  } catch {
    return {};
  }
}

function saveProfile() {
  const name = HUMAN_NAME;
  playerName = name;
  $("#playerNameInput").value = name;
  try {
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify({ name }));
  } catch {
    // Local privacy modes may block storage; the current match still works.
  }
  $("#accountChip span").textContent = name;
  $("#accountChip i").textContent = name.slice(0, 1);
}

async function hydrateIdentityAndCloud() {
  if (!$("#cloudControls")) {
    $("#identityStatus").textContent = "游客 · 乐乐";
    $("#identityDetail").textContent = "免登录游玩，进度自动保存在当前浏览器";
    return;
  }
  try {
    const me = await fetch("/api/me", {cache:"no-store"}).then(r=>r.json());
    if(me.authenticated && !me.cloud) throw Error();
    $("#cloudControls").hidden = false;
    $("#identityStatus").textContent = me.authenticated ? "已登录 ChatGPT" : "游客模式";
    $("#identityDetail").textContent = me.authenticated ? "本机自动保存，可手动备份一份半庄进度" : "可直接玩，登录后可跨设备备份";
    if(me.authenticated){
      $("#identityIcon").textContent="已";
      $("#authLink").href="/signout-with-chatgpt?return_to=/";
      $("#authLink").textContent="退出登录";
      $("#backup").hidden=$("#restore").hidden=!me.cloud;
    }
  } catch {
    $("#identityStatus").textContent = "本机档案";
    $("#identityDetail").textContent = "进度保存在此浏览器";
  }
}

async function transferSave(upload) {
  const status=$("#identityDetail");
  const local=loadSession(localStorage);
  if(upload && !local){ status.textContent="请先开始半庄"; return; }
  if(!confirm(upload?"将当前半庄的牌局种子和操作记录上传，替换云端备份？":"用云端备份替换本机进度并继续游戏？")) return;
  $("#backup").disabled=$("#restore").disabled=true;
  try {
    const r=await fetch("/api/session",upload?{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(local)}:{cache:"no-store"});
    if(!r.ok) throw Error();
    if(upload){ status.textContent="已备份 "+local.actions.length+" 次决策";return; }
    const data=await r.json();
    const save=loadSession({getItem:()=>JSON.stringify(data.session)});
    if(!save){status.textContent="没有可恢复的云存档";return;}
    save.autoplay=false;
    persistSession(localStorage,save);
    if(loadSession(localStorage)?.updatedAt!==save.updatedAt) throw Error();
    hideLobby();
    startNewGame({resume:true});
  } catch {status.textContent="存档操作失败，请检查登录状态和网络";}
  finally {$("#backup").disabled=$("#restore").disabled=false;}
}
$("#backup")?.addEventListener("click",()=>transferSave(true));
$("#restore")?.addEventListener("click",()=>transferSave(false));

function openTacticalDrawer() {
  renderCoach(); renderAIRoster(); renderEventLog();
  elements.tacticalDrawer?.classList.add("open");
}

function closeTacticalDrawer() {
  elements.tacticalDrawer?.classList.remove("open");
}

function showLobby() {
  const saved = loadSession(window.localStorage);
  const continueButton = $("#continueMatchButton");
  continueButton.disabled = !saved;
  $("#continueMatchDetail").textContent = saved
    ? `已保存 ${saved.actions.length} 次玩家操作`
    : "当前没有未完成的半庄";
  elements.lobby?.classList.remove("hidden");
  closeTacticalDrawer();
}

function hideLobby() {
  elements.lobby?.classList.add("hidden");
}

const TRAINING_PROBLEMS = [
  { hand: "m234567p345s456z12", round: "东一局 · 第 7 巡", note: "一向听附近的基本牌效" },
  { hand: "m2245789p234s345z1", round: "东二局 · 第 9 巡", note: "边张与对子取舍" },
  { hand: "m345p223456s4567z1", round: "南一局 · 第 6 巡", note: "连续形中的有效牌判断" },
  { hand: "m123456p678s23789", round: "南二局 · 第 10 巡", note: "愚形改良与速度平衡" },
];

TRAINING_PROBLEMS.push(...practiceBank());
const mistakes = new Set();
try {
  for(const i of JSON.parse(localStorage.getItem("arena:missed")||"[]")) if(Number.isInteger(i)&&TRAINING_PROBLEMS[i]) mistakes.add(i);
} catch {}
function trainingChoices(shoupai) {
  const entries = tilesFromShoupai(shoupai);
  const choices = [];
  const seen = new Set();
  for (const entry of entries) {
    const key = entry.code;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const after = shoupai.clone().dapai(entry.discard);
      const shanten = Majiang.Util.xiangting(after);
      const waits = Majiang.Util.tingpai(after);
      const outs = waits.reduce((sum,p) => sum + 4 - shoupai._bingpai[p[0]][+p[1] || 5],0);
      choices.push({ tile: entry.code, discard: entry.discard, shanten, waits, outs });
    } catch {
      // Ignore impossible candidates from malformed training input.
    }
  }
  return choices.sort((a, b) => a.shanten - b.shanten || b.outs - a.outs);
}

function renderTrainingProblem() {
  const problem = TRAINING_PROBLEMS[trainingProblemIndex % TRAINING_PROBLEMS.length];
  const shoupai = Majiang.Shoupai.fromString(problem.hand);
  const choices = trainingChoices(shoupai);
  const best = choices[0];
  $("#trainingRound").textContent = (trainingProblemIndex+1)+" / "+TRAINING_PROBLEMS.length+" · "+problem.round;
  $("#sharePuzzle").textContent="邀请好友同题";
  $("#retryPuzzle").textContent="错题 "+mistakes.size;
  $("#trainingHand").dataset.answered="";
  $("#trainingPrompt").textContent = `${problem.note}：你会切哪张？`;
  $("#trainingHand").innerHTML = tilesFromShoupai(shoupai).map((entry) => `<button data-training-discard="${entry.code}" aria-label="切${tileName(entry.code)}">${tileHTML(entry.code, { small: true })}</button>`).join("");
  $("#trainingResult").textContent = trainingProblemIndex===shared && choices.some(c=>c.tile===invitePick) ? "好友已出题，答完揭晓双方选择" : "答题后分享链接，可与好友比较首次选择";
  $("#trainingHand").dataset.best = best?.discard || "";
  $("#trainingHand").dataset.choices = JSON.stringify(choices);
}

function openTraining() {
  $("#trainingOverlay").hidden = false;
  renderTrainingProblem();
}

function renderReview() {
  const session = activeSession || loadSession(window.localStorage) || loadSession(window.localStorage, "akagi:last");
  const actions = session?.actions || [];
  const discards = actions.filter((action) => action.type === "discard");
  const calls = actions.filter((action) => ["call", "kan"].includes(action.type));
  const passes = actions.filter((action) => action.type === "pass");
  const riichi = discards.filter((action) => action.riichi).length;
  const duration = session?.startedAt ? Math.max(1, Math.round((Date.now() - new Date(session.startedAt).getTime()) / 60000)) : 0;
  const grade = actions.length < 5 ? "尚无足够数据" : calls.length > discards.length * 0.35 ? "副露积极型" : riichi ? "门清进攻型" : "稳健平衡型";
  const reviewMoments = actions
    .filter((action) => action.context && (action.type !== "discard" || action.context.recommendation !== action.tile))
    .slice(-8)
    .reverse();
  const momentHTML = reviewMoments.length ? `<div class="review-timeline"><h4>值得复盘的具体决策</h4>${reviewMoments.map((action) => {
    const context = action.context;
    const location = `${context.round} · ${context.honba} 本场 · 第 ${context.turn} 巡`;
    if (action.type === "discard") {
      const [actual, suggested] = context.comparison || [];
      const describe = c => shantenLabel(Number(c.shanten)) + " · 进张 " + Number(c.outs) + " 张" + (c.danger == null ? "" : " · 立直危险指数 " + Number(c.danger).toFixed(1));
      if (actual && suggested) return `<article><b>${escapeHTML(location)}</b><span>实战切 ${tileName(action.tile)}　${describe(actual)}</span><small>建议切 ${tileName(context.recommendation)}　${describe(suggested)}</small></article>`;
      return `<article><b>${escapeHTML(location)}</b><span>你切 ${tileName(action.tile)}${context.recommendation ? `，AI 当时首选 ${tileName(context.recommendation)}` : ""}</span><small>${context.shanten === 0 ? "当时处于听牌状态" : `${context.shanten} 向听`} · 可回看这一巡的牌效与危险度取舍</small></article>`;
    }
    return `<article><b>${escapeHTML(location)}</b><span>你选择了${action.type === "pass" ? "跳过" : action.type === "call" ? "副露" : action.type === "kan" ? "杠" : "和牌"}</span><small>结合当时公开信息复核速度、打点与守备收益</small></article>`;
  }).join("")}</div>` : "";
  $("#reviewContent").innerHTML = session ? `
    <div class="review-hero"><span>AI 综合印象</span><h3>${grade}</h3><p>这是基于你的已保存操作生成的阶段性评价，不读取任何未公开的对手暗牌。</p></div>
    <p class="style-report">${styleMatch(actions)}<br>2024–25 常规赛参考　<a href="https://jankaku.com/m-league/rankings/furo-rate/2024-25" target="_blank" rel="noopener">副露率</a> · <a href="https://jankaku.com/m-league/rankings/riichi-rate/2024-25" target="_blank" rel="noopener">立直率</a></p>
    <div class="review-metrics"><div><b>${actions.length}</b><span>已记录决策</span></div><div><b>${discards.length}</b><span>舍牌</span></div><div><b>${calls.length}</b><span>吃碰杠</span></div><div><b>${passes.length}</b><span>主动跳过</span></div></div>
    <div class="review-insights"><article><b>进攻节奏</b><p>${riichi ? `已完成 ${riichi} 次立直宣言，门清收益意识明确。` : "暂未记录立直，后续会重点观察门清与副露之间的取舍。"}</p></article><article><b>决策边界</b><p>进张按自手和公开牌计算。危险指数仅针对已立直的对手，不能排除默听。</p></article><article><b>当前建议</b><p>${calls.length ? "副露前继续比较向听推进和打点损失，不要只看能不能鸣牌。" : "保持门清的同时，注意不要为了立直牺牲过多有效牌。"}</p></article></div>
    ${momentHTML}
    <small>本次半庄已进行约 ${duration} 分钟</small>` : '<div class="review-empty"><b>还没有可复盘的半庄</b><p>先完成几巡对局，AI 才能根据真实操作给出评价。</p></div>';
  $("#reviewContinueButton").hidden = !loadSession(window.localStorage);
}

function openReview() {
  renderReview();
  $("#reviewOverlay").hidden = false;
}

function closeFeature(name) {
  const overlay = name === "training" ? $("#trainingOverlay") : $("#reviewOverlay");
  if (overlay) overlay.hidden = true;
  if (name==="training" && new URLSearchParams(location.search).has("practice")) history.replaceState(null,"",location.pathname);
}

function face(code) {
  const png = tileAsset(code);
  return __COMPACT_TILES__ ? png.replace("/public/tiles/", "/compact/").replace(".png", ".webp") : png;
}

function tileHTML(code, options = {}) {
  const classes = ["mj-tile"];
  if (isRed(code)) classes.push("is-red");
  if (options.small) classes.push("is-small");
  if (options.mini) classes.push("is-mini");
  if (options.drawn) classes.push("is-drawn");
  if (options.riichi) classes.push("is-riichi");
  if (options.tsumogiri) classes.push("is-tsumogiri");
  if (options.called) classes.push("is-called");
  if (options.recommended) classes.push("is-recommended");
  if (options.disabled) classes.push("is-disabled");
  if (options.sideways) classes.push("is-sideways");
  if (options.stacked) classes.push("is-stacked");
  const label = escapeHTML(tileName(code));
  const body = `<img src="${face(code)}" alt="" draggable="false">${isRed(code) ? '<i aria-hidden="true">赤</i>' : ""}`;
  if (!options.button) return `<span class="${classes.join(" ")}" title="${label}" aria-label="${label}">${body}</span>`;
  return `<button class="${classes.join(" ")}" type="button" title="${label}" aria-label="舍弃${label}" data-discard="${escapeHTML(options.discard)}" ${options.disabled ? "disabled" : ""}>${body}</button>`;
}

function tileBacks(count, movement = null) {
  const source = movement?.source === "手切" ? movement.discardIndex : movement?.handSize;
  const backs = Array.from({ length: Math.max(0, count) }, (_, index) => {
    const traced = source && Math.min(source, count) === index + 1;
    return `<span class="tile-back ${traced ? "was-discard-source" : ""}"><img src="/public/tiles/Back.png" alt=""></span>`;
  }).join("");
  return `${backs}${source > count ? '<i class="draw-slot was-discard-source"></i>' : ""}`;
}

function backTileHTML() {
  return '<span class="tile-back meld-back"><img src="/public/tiles/Back.png" alt="牌背"></span>';
}

function calledPosition(direction, count, isKan = false) {
  if (direction === "-") return 0;
  if (direction === "=") return isKan ? 1 : 1;
  if (direction === "+") return count - 1;
  return 0;
}

function meldHTML(meld) {
  const suit = meld[0];
  const raw = meld.slice(1);
  const direction = raw.match(/[+\-=]/)?.[0] || null;
  const digits = [...raw].filter((char) => /\d/.test(char));
  const normalized = meld.replace(/0/g, "5");
  const isAnkan = digits.length === 4 && !direction;
  const isKakan = Boolean(direction && raw.match(/\d{3}[+\-=]\d$/));
  const isKan = digits.length === 4;
  const isTriplet = Boolean(normalized.match(/^[mpsz](\d)\1\1/));

  if (isAnkan) {
    return `<div class="meld meld-ankan" title="暗杠：两端盖牌">${backTileHTML()}${tileHTML(`${suit}${digits[1]}`, { mini: true })}${tileHTML(`${suit}${digits[2]}`, { mini: true })}${backTileHTML()}<b>暗杠</b></div>`;
  }

  if (!isTriplet) {
    const marker = raw.indexOf(direction);
    const calledDigit = raw[marker - 1];
    const rest = [...digits];
    rest.splice(rest.indexOf(calledDigit), 1);
    return `<div class="meld meld-chi" title="吃：鸣牌横放在左侧">${tileHTML(`${suit}${calledDigit}`, { mini: true, sideways: true })}${rest.map((digit) => tileHTML(`${suit}${digit}`, { mini: true })).join("")}<b>吃</b></div>`;
  }

  const baseDigits = isKakan ? digits.slice(0, 3) : digits;
  const position = calledPosition(direction, baseDigits.length, isKan && !isKakan);
  const rendered = baseDigits.map((digit, index) => {
    if (index !== position) return tileHTML(`${suit}${digit}`, { mini: true });
    if (isKakan) {
      return `<span class="meld-stack">${tileHTML(`${suit}${digit}`, { mini: true, sideways: true })}${tileHTML(`${suit}${digits[3]}`, { mini: true, sideways: true, stacked: true })}</span>`;
    }
    return tileHTML(`${suit}${digit}`, { mini: true, sideways: true });
  }).join("");
  const label = isKakan ? "加杠" : isKan ? "大明杠" : "碰";
  return `<div class="meld meld-${isKakan ? "kakan" : isKan ? "daiminkan" : "pon"}" title="${label}：鸣牌位置表示来源">${rendered}<b>${label}</b></div>`;
}

function meldsHTML(shoupai) {
  const melds = shoupai?._fulou || [];
  if (!melds.length) return "";
  return `<div class="meld-row">${melds.map(meldHTML).join("")}</div>`;
}

function riverHTML(he) {
  const river = riverTiles(he);
  if (!river.length) return '<span class="empty-river" aria-label="尚未舍牌"></span>';
  return river.map((tile) => tileHTML(tile.code, {
    mini: true, riichi: tile.riichi, tsumogiri: tile.tsumogiri, called: tile.called,
  })).join("");
}

function playerInfo(seat) {
  const model = game.model;
  const id = model.player_id[seat];
  return {
    seat,
    id,
    name: model.player[id],
    score: model.defen[id],
    dealer: seat === 0,
    turn: model.lunban === seat,
    riichi: Boolean(model.shoupai[seat]?.lizhi),
    shoupai: model.shoupai[seat],
    he: model.he[seat],
  };
}

function opponentSeatHTML(position, seat) {
  const player = playerInfo(seat);
  const count = concealedTileCount(player.shoupai);

  const movement = aiThoughts.get(player.id);
  const belief = inferOpponent(game.model, seat, movement);
  return `
    <section class="seat seat-${position} ${player.turn ? "is-turn" : ""} ${player.riichi ? "has-riichi" : ""}">
      <div class="player-identity">
        <span class="player-avatar avatar-${player.id}"><img src="${figures[player.id]}" alt=""></span>
        <div class="player-plate">
          <span class="seat-wind"><b>${WIND_NAMES[seat]}</b><small>${TABLE_RELATIONS[position]}</small></span>
          <div><strong>${escapeHTML(player.name)}</strong><small>${formatPoints(player.score)}${player.dealer ? " · 亲家" : ""}</small></div>
          ${player.riichi ? '<em>立直</em>' : ""}
        </div>
      </div>
      <button class="opponent-read threat-${belief.threat}" data-open-read="${player.id}" type="button"><b>推定 ${belief.shantenText}</b><span>${escapeHTML(belief.likelyShape)}</span></button>
      <div class="concealed-row ${revealOpponentHands ? "is-revealed" : ""}">${revealOpponentHands
        ? tilesFromShoupai(player.shoupai).map((entry) => tileHTML(entry.code, { mini: true })).join("")
        : tileBacks(count, movement)}</div>
      ${revealOpponentHands ? `<div class="opponent-audit"><b>审计视图</b><span>${escapeHTML(belief.shantenText)} · ${escapeHTML(belief.likelyShape)}</span><small>${escapeHTML(movement?.summary || "根据当前手牌与公开牌河动态决策")} · ${escapeHTML(belief.movementText)}</small></div>` : ""}
      ${meldsHTML(player.shoupai)}
    </section>`;
}

function waitTilesAfterDiscard(player, discard) {
  if (!discard || !player?.shoupai) return [];
  try {
    const after = player.shoupai.clone().dapai(discard);
    if (Majiang.Util.xiangting(after) !== 0) return [];
    return Majiang.Util.tingpai(after) || [];
  } catch {
    return [];
  }
}

function visibleTileCount(code, ownPlayer) {
  const target = normalizedTile(code);
  let visible = tilesFromShoupai(ownPlayer.shoupai).filter((entry) => normalizedTile(entry.code) === target).length;
  for (let seat = 0; seat < 4; seat += 1) {
    visible += riverTiles(game.model.he[seat]).filter((tile) => !tile.called && normalizedTile(tile.code) === target).length;
    for (const meld of game.model.shoupai[seat]?._fulou || []) {
      visible += meldTiles(meld).filter((tile) => normalizedTile(tile) === target).length;
    }
  }
  visible += (game.model.shan?.baopai || []).filter((tile) => normalizedTile(tile) === target).length;
  return Math.min(4, visible);
}

function estimatedWallCopies(unseenCopies, ownPlayer) {
  const liveWall = Number(game?.model?.shan?.paishu || 0);
  const opponentConcealed = [0, 1, 2, 3]
    .filter((seat) => seat !== ownPlayer.seat)
    .reduce((sum, seat) => sum + concealedTileCount(game.model.shoupai[seat]), 0);
  const unknownPool = liveWall + opponentConcealed + 14 - (game.model.shan.baopai?.length || 0);
  return unknownPool ? unseenCopies * liveWall / unknownPool : 0;
}

function waitPreviewHTML(player, discard) {
  const waits = waitTilesAfterDiscard(player, discard);
  if (!waits.length) return "";
  const items = waits.map((tile) => {
    const remaining = Math.max(0, 4 - visibleTileCount(tile, player));
    return `<span class="wait-tile">${tileHTML(tile, { mini: true })}<em>余${remaining}</em><small>山约 ${estimatedWallCopies(remaining, player).toFixed(1)}</small></span>`;
  }).join("");
  const total = waits.reduce((sum, tile) => sum + Math.max(0, 4 - visibleTileCount(tile, player)), 0);
  const wallEstimate = waits.reduce((sum, tile) => sum + estimatedWallCopies(Math.max(0, 4 - visibleTileCount(tile, player)), player), 0);
  return `<span class="wait-float"><b>打出后听牌 · 理论余 ${total} 张 · 牌山估计 ${wallEstimate.toFixed(1)} 张</b><i>${items}</i><small>理论余张按全部可见牌精算；牌山数字是未知牌池概率估计</small></span>`;
}

function matchingLegalDiscard(entry, legalDiscards = []) {
  if (legalDiscards.includes(entry.discard)) return entry.discard;
  const sameTile = legalDiscards.filter((discard) => normalizedTile(discard) === normalizedTile(entry.code));
  if (entry.drawn) return sameTile.find((discard) => discard.includes("_")) || null;
  return sameTile.find((discard) => !discard.includes("_")) || null;
}

function ownHandHTML(player) {
  const entries = tilesFromShoupai(player.shoupai);
  const activeDecision = decision || human?.pending;
  const canDiscard = activeDecision && ["self-turn", "post-call"].includes(activeDecision.kind);
  const previews = new Map();
  const selectableDiscards = riichiMode
    ? (activeDecision?.riichiTiles || [])
    : (activeDecision?.legalDiscards || []);
  return entries.map((entry) => {
    const legalDiscard = canDiscard ? matchingLegalDiscard(entry, selectableDiscards) : null;
    const legal = Boolean(legalDiscard);
    const tile = tileHTML(entry.code, {
      button: true,
      discard: legalDiscard || entry.discard,
      drawn: entry.drawn,
      disabled: !legal,
      recommended: adviceEnabled && !document.body.classList.contains("focused") && legal && activeDecision.recommendation === legalDiscard,
    });
    if (!legal) return tile;
    let preview = "";
    try {
      const key = legalDiscard.slice(0,2);
      if (!previews.has(key)) {
        const candidate = activeDecision.candidates?.find(c=>c.discard===legalDiscard);
        previews.set(key, candidate && candidate.shanten!==0 ? "" : waitPreviewHTML(player,legalDiscard));
      }
      preview = previews.get(key);
    } catch {
      // Waiting-tile analysis is optional; it must never block a legal discard.
    }
    return `<span class="hand-choice">${tile}${preview}</span>`;
  }).join("");
}

function centerPanelHTML(model, humanSeat) {
  const wind = WIND_NAMES[model.zhuangfeng] || "东";
  const humanId = model.player_id[humanSeat];
  const humanScore = model.defen[humanId];
  return `
    <button class="center-console ${showPointDiff ? "show-diff" : ""}" type="button" data-center-console aria-label="${showPointDiff ? "显示当前点数" : "显示相对点差"}">
      <div class="center-title"><span>${wind}</span><b>${model.jushu + 1}</b><small>局</small></div>
      <div class="center-points">${[0, 1, 2, 3].map((seat) => {
        const id = model.player_id[seat];
        const relativeIndex = (seat - humanSeat + 4) % 4;
        const position = ["bottom", "right", "top", "left"][relativeIndex];
        const delta = model.defen[id] - humanScore;
        const score = showPointDiff && id !== humanId ? `${delta >= 0 ? "+" : ""}${formatPoints(delta)}` : formatPoints(model.defen[id]);
        return `<span class="center-position-${position}"><b>${WIND_NAMES[seat]}</b><em>${TABLE_RELATIONS[position]}</em><small class="${showPointDiff && id !== humanId ? (delta >= 0 ? "is-plus" : "is-minus") : ""}">${score}</small></span>`;
      }).join("")}</div>
      <div class="center-sticks">${showPointDiff ? "相对乐乐点差" : `${model.changbang} 本场 · ${model.lizhibang} 供托`}</div>
    </button>`;
}

function riichiStickHTML(player) {
  return player.riichi ? '<span class="riichi-stick" aria-label="立直棒"><i></i></span>' : "";
}

function centerRiverHTML(position, seat) {
  const player = playerInfo(seat);
  return `<div class="center-river river-${position} ${player.riichi ? "has-riichi-stick" : ""}">
    <div class="river-grid">${riverHTML(player.he)}</div>${riichiStickHTML(player)}
  </div>`;
}

function tableCenterHTML(model, seats, humanSeat) {
  return `<div class="table-center-area">
    ${centerRiverHTML("top", seats.top)}
    ${centerRiverHTML("left", seats.left)}
    ${centerPanelHTML(model, humanSeat)}
    ${centerRiverHTML("right", seats.right)}
    ${centerRiverHTML("bottom", seats.bottom)}
  </div>`;
}

function renderTable() {
  if (!game?.model?.shoupai?.length) {
    elements.stage.innerHTML = '<div class="table-loading"><i></i><span>正在洗牌并分配座位</span></div>';
    return;
  }
  const model = game.model;
  const humanSeat = Number.isInteger(human?._menfeng) ? human._menfeng : seatForPlayer(model, 0);
  const seats = relativeSeats(humanSeat);
  const own = playerInfo(seats.bottom);
  const coachPeek = adviceEnabled && decision && ["self-turn", "post-call"].includes(decision.kind)
    ? `<button class="coach-peek" data-open-coach type="button"><span>AI 战术</span>${tileHTML(decision.recommendation, { mini: true })}<b>${tileName(decision.recommendation)}</b><small>${escapeHTML(decision.mode)} · 点击看依据</small></button>`
    : '<button class="coach-peek idle" data-open-coach type="button"><span>AI 战术</span><b>正在读牌</b><small>点击查看三家推断</small></button>';
  elements.stage.classList.toggle("is-riichi-selecting", Boolean(riichiMode));
  elements.stage.innerHTML = `
    <div class="felt-inlay"></div>
    <div class="ai-live-pill"><i></i>三家 AI 在线 · 独立决策</div>
    ${coachPeek}
    ${opponentSeatHTML("top", seats.top)}
    ${opponentSeatHTML("left", seats.left)}
    ${opponentSeatHTML("right", seats.right)}
    ${tableCenterHTML(model, seats, humanSeat)}
    <section class="seat seat-bottom ${own.turn ? "is-turn" : ""} ${own.riichi ? "has-riichi" : ""}">
      <div class="player-identity own-identity">
        <span class="player-avatar avatar-human">乐</span>
        <div class="player-plate own-plate">
          <span class="seat-wind"><b>${WIND_NAMES[own.seat]}</b><small>${TABLE_RELATIONS.bottom}</small></span>
          <div><strong>${escapeHTML(playerName)}</strong><small>${formatPoints(own.score)}${own.dealer ? " · 亲家" : ""}</small></div>
          ${own.riichi ? '<em>立直</em>' : ""}
        </div>
      </div>
      ${meldsHTML(own.shoupai)}
      <div class="own-hand" aria-label="你的手牌">${ownHandHTML(own)}</div>
    </section>`;
}

function callLabel(meld) {
  const clean = meld.replace(/0/g, "5");
  if (/^[mpsz]\d{4}$/.test(clean)) return "暗杠";
  if (/^[mpsz]\d{3}[+\-=]\d$/.test(clean)) return "加杠";
  if (/^[mpsz](\d)\1\1\1/.test(clean)) return "大明杠";
  if (/^[mpsz](\d)\1\1/.test(clean)) return "碰";
  return "吃";
}

function meldNotation(meld) {
  return meldTiles(meld).map((tile) => `${tile[1]}${tile[0]}`).join("");
}

function meldChoiceHTML(meld, recommendationLabel = "") {
  const tiles = meldTiles(meld);
  return `<b>${callLabel(meld)}</b><span class="meld-choice-tiles">${tiles.map((tile) => tileHTML(tile, { mini: true })).join("")}</span>${recommendationLabel ? `<i class="ai-choice-mark">${escapeHTML(recommendationLabel)}</i>` : ""}`;
}

function renderDecisionDock() {
  if (!decision && human?.pending) decision = human.pending;
  if (replaying) {
    elements.dock.hidden = false;
    elements.dock.innerHTML = '<div class="dock-status restoring"><i></i><div><strong>正在恢复上次半庄</strong><span>按保存的操作重新演算牌局，请稍候</span></div></div>';
    return;
  }
  if (!decision) {
    scheduleDecisionRecovery();
    const humanReplyPending = Boolean(game && human && !game._reply?.[0]);
    const ownTurnPending = humanReplyPending
      && ["zimo", "gangzimo", "fulou"].includes(game?._status)
      && game.model?.lunban === human._menfeng;
    const responsePending = humanReplyPending
      && ["dapai", "gang"].includes(game?._status)
      && game.model?.lunban !== human._menfeng;
    const statusTitle = ownTurnPending
      ? "正在恢复你的舍牌操作"
      : responsePending
        ? "正在检查你的响应操作"
        : autoplay ? "AI 正在替你行动" : "等待其他玩家";
    const statusDetail = ownTurnPending
      ? "当前确实轮到乐乐，操作按钮马上恢复"
      : responsePending
        ? "正在判断吃、碰、杠、荣和或跳过"
        : autoplay ? "关闭托管即可接手" : "轮到你时对应按钮会自动点亮";
    elements.dock.hidden = false;
    elements.dock.innerHTML = `
      <div class="dock-status ${ownTurnPending || responsePending ? "restoring" : ""}"><i class="thinking-dot"></i><div><strong>${statusTitle}</strong><span>${statusDetail}</span></div></div>
      `;
    return;
  }

  if (["self-turn", "post-call"].includes(decision.kind)) {
    const canRiichi = decision.riichiTiles?.length > 0;
    elements.dock.hidden = false;
    const prompt = riichiMode
      ? `请选择立直舍牌 · ${decision.riichiTiles.length} 种候选已点亮`
      : decision.kind === "post-call" ? "副露后请选择舍牌" : "轮到你了";
    elements.dock.innerHTML = `
      <div class="dock-status active"><i></i><div><strong>${prompt}</strong><span>${riichiMode ? "只能选择可立直的舍牌，再次点击立直可取消" : "直接点击手牌即可舍牌，立直需单独选择"}</span></div></div>
      <div class="action-buttons">
        ${decision.canWin ? '<button class="action-win is-ai-best" data-action="win"><b>自摸</b><small>和牌成立</small></button>' : ''}
        ${(decision.kans || []).map((meld) => `<button class="meld-choice ${decision.recommendedKan === meld ? "is-ai-best" : ""}" data-action="kan" data-meld="${escapeHTML(meld)}">${meldChoiceHTML(meld, decision.recommendedKan === meld ? "首选" : "可选")}</button>`).join("")}
        ${canRiichi ? `<button class="action-riichi ${riichiMode ? "is-selected" : ""}" data-action="riichi"><b>${riichiMode ? "取消立直" : "立直"}</b><small>${riichiMode ? "请选择舍牌" : "听牌宣言"}</small></button>` : ''}
        ${adviceEnabled && !riichiMode && decision.recommendation ? `<button class="action-recommend" data-action="recommend"><b>切 ${tileName(decision.recommendation)}</b><small>按建议舍牌</small></button>` : ""}
      </div>`;
    return;
  }

  elements.dock.hidden = false;

  const recommendedAction = decision.actionAdvice?.action || (decision.canWin ? "荣和" : decision.recommendedCall ? callLabel(decision.recommendedCall) : "过");
  const recommendedReason = decision.actionAdvice?.reason || "AI 已综合牌效、速度、打点与风险完成判断。";
  const calls = decision.calls || [];
  const chiCalls = calls.filter((meld) => callLabel(meld) === "吃");
  const ponCalls = calls.filter((meld) => callLabel(meld) === "碰");
  const kanCalls = calls.filter((meld) => callLabel(meld).includes("杠"));
  const optionLabel = (meld) => decision.recommendedCall === meld ? "首选" : decision.acceptableCalls?.includes(meld) ? "可选" : "";
  const callGroups = { chi: chiCalls, pon: ponCalls, kan: kanCalls };
  const expandedCalls = callGroups[callMenuType] || [];
  const categoryButton = (type, label, choices) => choices.length
    ? `<button class="call-category ${callMenuType === type ? "is-selected" : ""}" data-action="expand-call" data-call-type="${type}"><b>${label}</b><small>${choices.length > 1 ? `${choices.length} 种选择` : "查看组合"}</small></button>`
    : "";
  elements.dock.innerHTML = `
    <div class="dock-status call ai-action-opinion"><i></i><div><strong>${decision.kind === "chankan" ? "可以抢杠" : `${tileName(decision.tile)}可以响应`}</strong><span><b>AI 建议：${escapeHTML(recommendedAction)}</b> · ${escapeHTML(recommendedReason)}</span></div></div>
    <div class="action-buttons">
      ${decision.canWin ? '<button class="action-win is-ai-best" data-action="win"><b>胡</b><small>和牌成立</small></button>' : ''}
      <button class="action-pass ${!decision.canWin && !decision.recommendedCall ? "is-ai-best" : ""}" data-action="pass"><b>过</b><small>${!decision.canWin && !decision.recommendedCall ? "AI 首选" : "不响应"}</small></button>
      ${categoryButton("chi", "吃", chiCalls)}
      ${categoryButton("pon", "碰", ponCalls)}
      ${categoryButton("kan", "杠", kanCalls)}
      ${expandedCalls.map((meld) => `<button class="meld-choice ${decision.recommendedCall === meld ? "is-ai-best" : ""}" data-action="call" data-meld="${escapeHTML(meld)}">${meldChoiceHTML(meld, optionLabel(meld))}</button>`).join("")}
    </div>`;
}

function scheduleDecisionRecovery() {
  clearTimeout(decisionRecoveryTimer);
  if (!decision && human?.pending) {
    decision = human.pending;
    renderDecisionDock();
    renderTable();
    return;
  }
  if (resultLocked || !game || !human || decision) return;
  if (game._reply?.[human._id]) return;
  const status = game._status;
  const ownTurn = ["zimo", "gangzimo", "fulou"].includes(status)
    && game.model?.lunban === human._menfeng
    && Boolean(human.shoupai?._zimo);
  const responseTurn = ["dapai", "gang"].includes(status)
    && game.model?.lunban !== human._menfeng;
  if (!ownTurn && !responseTurn) return;
  decisionRecoveryTimer = setTimeout(() => {
    if (!decision && !resultLocked && !game._reply?.[human._id]) {
      const event = latestPaipuEvent();
      const payload = status === "dapai" ? event?.dapai : status === "gang" ? event?.gang : null;
      human.recoverTableDecision(status, payload);
    }
  }, 40);
}

function startDecisionWatchdog() {
  clearInterval(decisionWatchdog);
  decisionWatchdog = setInterval(() => {
    if (human?.pending !== decision) {
      decision = human?.pending || null;
      riichiMode = false;
      if (!replaying && !resultLocked) render();
      return;
    }
    if (!decision) scheduleDecisionRecovery();
  }, 250);
}

function shantenLabel(value) {
  if (value < 0) return "和牌形";
  if (value === 0) return "听牌";
  return `${value} 向听`;
}

function dangerLabel(value) {
  if (!value) return "暂未发现明确威胁";
  if (value >= 13) return "极高危险，优先撤退";
  if (value >= 8) return "高危险，谨慎押牌";
  if (value >= 3.2) return "中等危险";
  return "相对安全";
}

function renderCoach() {
  if (!adviceEnabled) {
    elements.coach.innerHTML = '<div class="coach-off"><span>战术建议已隐藏</span><small>对手 AI 仍在独立计算。</small></div>';
    return;
  }
  if (!decision || !["self-turn", "post-call"].includes(decision.kind)) {
    const coachHand = Number.isInteger(human?._menfeng)
      ? human?._model?.shoupai?.[human._menfeng]
      : null;
    const shanten = coachHand?._bingpai ? Majiang.Util.xiangting(coachHand) : null;
    elements.coach.innerHTML = `
      <div class="coach-waiting">
        <div class="coach-orb"><i></i><b>${shanten == null ? "—" : shantenLabel(shanten)}</b></div>
        <div><strong>AI 正在读三家牌河</strong><p>轮到你时会显示推荐舍牌、受入和危险度。</p></div>
      </div>`;
    return;
  }
  const best = decision.alternatives?.[0];
  elements.coach.innerHTML = `
    <div class="coach-mode"><span>${escapeHTML(decision.mode || "科学牌效")}</span><p>${escapeHTML(decision.reason || "综合牌效与危险度")}</p></div>
    <div class="coach-primary">
      <div>${tileHTML(decision.recommendation, { small: true })}<span class="best-tag">首选</span></div>
      <div><span>建议舍弃</span><strong>${tileName(decision.recommendation)}</strong><small>${shantenLabel(best?.shanten ?? decision.shanten)} · 受入约 ${best?.ukeire || 0} 枚</small></div>
      ${decision.recommendedRiichi ? '<em>建议立直</em>' : ""}
    </div>
    ${decision.stepBack ? '<div class="stepback-warning"><b>允许退向听</b><span>这里只因检测到明确威胁；普通牌效模式禁止无理由后退。</span></div>' : ""}

    <div class="risk-readout"><span>防守判断</span><b>${decision.riskAvailable ? dangerLabel(best?.danger || 0) : "暂无立直风险数据"}</b><i style="--risk:${Math.min(100, (best?.danger || 0) * 6)}%"></i></div>
    <div class="coach-list">
      ${(decision.alternatives || []).map((item, index) => `
        <button data-coach-discard="${escapeHTML(item.discard)}">
          <span>${index + 1}</span>${tileHTML(item.discard, { mini: true })}
          <div><b>${tileName(item.discard)}</b><small>${shantenLabel(item.shanten)} · 受入 ${item.ukeire}</small></div>
          <em class="${item.danger >= 8 ? "hot" : ""}">${decision.riskAvailable ? item.danger.toFixed(1) : "—"}</em>
        </button>`).join("")}
    </div>`;
}

function renderAIRoster() {
  if (!game?.model) return;
  const model = game.model;
  elements.aiRoster.innerHTML = AI_META.map((meta) => {
    const seat = seatForPlayer(model, meta.id);
    const player = model.shoupai?.[seat];
    const thought = aiThoughts.get(meta.id);
    const belief = inferOpponent(model, seat, thought);
    return `<div class="ai-row ${model.lunban === seat ? "thinking" : ""}">
      <span class="ai-avatar avatar-${meta.id}">${meta.code}<i>AI</i></span>
      <div><strong>${PLAYER_NAMES[meta.id]}</strong><small>${meta.mode} · ${WIND_NAMES[seat] || "—"}家</small><p>推定 ${belief.shantenText} · 置信度 ${belief.shanten.confidence}% · ${escapeHTML(belief.likelyShape)}</p><p class="movement-read">${escapeHTML(belief.movementText)} · 手切率 ${belief.tedashiRate}%</p></div>
      <em class="threat-${belief.threat}">${player?.lizhi ? "立直" : `威胁 ${belief.threat}`}</em>
    </div>`;
  }).join("");
}

function renderEventLog() {
  elements.eventLog.innerHTML = eventHistory.slice(0, 6).map((item, index) => `
    <li><span>${String(index + 1).padStart(2, "0")}</span><p>${escapeHTML(item)}</p></li>`).join("") || "<li><p>等待第一巡</p></li>";
}

function renderMatchStrip() {
  const model = game?.model;
  if (!model) return;
  elements.roundLabel.textContent = roundLabel(model);
  elements.eventLabel.textContent = actionText(lastEvent, model);
  elements.honba.textContent = model.changbang || 0;
  elements.riichi.textContent = model.lizhibang || 0;
  elements.wall.textContent = model.shan?.paishu ?? 70;
  elements.dora.innerHTML = (model.shan?.baopai || []).map((tile) => tileHTML(tile, { mini: true })).join("") || "—";
}

function yakuHTML(hule) {
  const yaku = hule?.hupai || [];
  if (!yaku.length) return "";
  return `<div class="yaku-list">${yaku.map((item) => `<span>${escapeHTML(item.name)} <b>${String(item.fanshu).includes("*") ? "役满" : `${item.fanshu}番`}</b></span>`).join("")}</div>`;
}

function winningHandData(hule) {
  try {
    const shoupai = Majiang.Shoupai.fromString(hule.shoupai);
    const entries = tilesFromShoupai(shoupai);
    const winningTile = shoupai._zimo?.slice(0, 2) || entries.at(-1)?.code;
    return { shoupai, entries, winningTile };
  } catch {
    return { shoupai: null, entries: [], winningTile: null };
  }
}

function winningHandHTML(hule) {
  const { shoupai, entries, winningTile } = winningHandData(hule);
  if (!entries.length) return "";
  const tiles = entries.map((entry) => tileHTML(entry.code, {
    mini: true,
    drawn: entry.code === winningTile && entry === entries.at(-1),
  })).join("");
  return `<div class="winning-hand"><div class="winning-tiles">${tiles}</div>${meldsHTML(shoupai)}</div>
    <div class="winning-tile-label"><span>和牌</span>${winningTile ? tileHTML(winningTile, { small: true }) : ""}<b>${winningTile ? tileName(winningTile) : "和牌成立"}</b></div>`;
}

function uraDoraHTML(hule) {
  const tiles = hule?.fubaopai || [];
  if (!tiles.length) return "";
  return `<div class="ura-dora-row">${tiles.map((tile, index) => `<span style="--flip-delay:${index * 120}ms">${tileHTML(tile, { small: true })}</span>`).join("")}</div>`;
}

function clearResultTimers() {
  resultTimers.forEach(clearTimeout);
  resultTimers = [];
}

function clearResultCountdown() {
  clearInterval(resultCountdownTimer);
  resultCountdownTimer = null;
}

function dismissRoundResult() {
  clearResultTimers();
  clearResultCountdown();
  resultLocked = false;
  roundResult = null;
  resultPhase = "detail";
  renderResult();
}

function startResultCountdown() {
  clearResultCountdown();
  resultCountdown = 5;
  resultLocked = true;
  resultCountdownTimer = setInterval(() => {
    resultCountdown -= 1;
    const label = elements.resultOverlay.querySelector("[data-result-countdown]");
    if (label) label.textContent = resultCountdown;
    if (resultCountdown <= 0) dismissRoundResult();
  }, 1000);
}

function scheduleRoundResult(hule) {
  clearResultTimers();
  resultPhase = "win";
  const hasUraDora = (hule?.fubaopai || []).length > 0;
  const revealDelay = hasUraDora ? 620 : 760;
  if (hasUraDora) {
    resultTimers.push(setTimeout(() => {
      if (roundResult?.hule !== hule) return;
      resultPhase = "ura";
      renderResult();
    }, revealDelay));
  }
  resultTimers.push(setTimeout(() => {
    if (roundResult?.hule !== hule) return;
    resultPhase = "detail";
    startResultCountdown();
    renderResult();
  }, hasUraDora ? 1450 : revealDelay));
}

function handValueLabel(hule) {
  if (hule.damanguan) return hule.damanguan > 1 ? `${hule.damanguan} 倍役满` : "役满";
  const fan = Number(hule.fanshu || 0);
  const fu = Number(hule.fu || 0);
  if (fan >= 13) return "累计役满";
  if (fan >= 11) return "三倍满";
  if (fan >= 8) return "倍满";
  if (fan >= 6) return "跳满";
  if (fan >= 5 || (fan === 4 && fu >= 40) || (fan === 3 && fu >= 70)) return "满贯";
  return `${fu} 符 ${fan} 番`;
}

function showWinCutIn(hule) {
  if (!elements.announcement || replaying) return;
  const model = game.model;
  const winnerId = model.player_id[hule.l];
  const winner = model.player[winnerId];
  const loserId = Number.isInteger(hule.baojia) ? model.player_id[hule.baojia] : null;
  const loser = Number.isInteger(loserId) ? model.player[loserId] : null;
  const { winningTile } = winningHandData(hule);
  clearTimeout(announcementTimer);
  elements.announcement.className = "table-announcement win-cut-in show";
  elements.announcement.innerHTML = `<div class="win-cut-content">
    <span>${hule.baojia == null ? "自摸" : "荣和"}</span>
    ${winningTile ? tileHTML(winningTile, { small: true }) : ""}
    <strong>${escapeHTML(winner)}</strong>
    <small>${loser ? `和了 ${escapeHTML(loser)} 打出的 ${escapeHTML(tileName(winningTile))}` : `自摸 ${escapeHTML(tileName(winningTile))}`}</small>
  </div>`;
  announcementTimer = setTimeout(() => elements.announcement.classList.remove("show"), 1450);
}

function exposedDrawHandHTML(shoupaiText, seat) {
  if (!shoupaiText) return "";
  try {
    const shoupai = Majiang.Shoupai.fromString(shoupaiText);
    const id = game.model.player_id[seat];
    return `<div class="draw-tenpai-player">
      <div><b>${escapeHTML(game.model.player[id])}</b><span>${WIND_NAMES[seat]}家 · 听牌</span></div>
      <div class="draw-tenpai-hand">${tilesFromShoupai(shoupai).map((entry) => tileHTML(entry.code, { mini: true })).join("")}${meldsHTML(shoupai)}</div>
    </div>`;
  } catch {
    return "";
  }
}

function renderResult() {
  if (finalResult) {
    const order = [0, 1, 2, 3].sort((a, b) => finalResult.rank[a] - finalResult.rank[b]);
    elements.resultOverlay.hidden = false;
    elements.resultOverlay.innerHTML = `<div class="result-card final-card">
      <span class="overline">半庄结算</span><h2>对局结束</h2>
      <div class="ranking-list">${order.map((id) => `<div class="${id === 0 ? "is-human" : ""}"><b>${finalResult.rank[id]}</b><span>${escapeHTML(finalResult.player[id])}</span><strong>${formatPoints(finalResult.defen[id])}</strong><em>${Number(finalResult.point[id]) >= 0 ? "+" : ""}${finalResult.point[id]} pt</em></div>`).join("")}</div>
      <button data-result-action="new">再开一场半庄</button></div>`;
    return;
  }
  if (roundResult?.hule) {
    const hule = roundResult.hule;
    const winnerId = game.model.player_id[hule.l];
    const loserId = Number.isInteger(hule.baojia) ? game.model.player_id[hule.baojia] : null;
    const winnerName = game.model.player[winnerId];
    const loserName = Number.isInteger(loserId) ? game.model.player[loserId] : null;
    if (resultPhase === "win") {
      elements.resultOverlay.hidden = true;
      elements.resultOverlay.innerHTML = "";
      return;
    }
    elements.resultOverlay.hidden = false;
    if (resultPhase === "ura") {
      elements.resultOverlay.innerHTML = `<div class="result-card ura-reveal-card">
        <span class="overline">立直和牌</span><h2>里宝牌翻开</h2>
        <p>隐藏的宝牌指示牌正在揭晓</p>${uraDoraHTML(hule)}</div>`;
      return;
    }
    elements.resultOverlay.innerHTML = `<div class="result-card win-result-card">
      <div class="win-burst"><i></i><span>${hule.baojia == null ? "自摸" : "荣和"}</span><small>${escapeHTML(winnerName)}</small></div>
      <div class="win-source"><strong>${escapeHTML(winnerName)}</strong><span>${loserName ? `和了 ${escapeHTML(loserName)} 打出的牌` : "牌山自摸和牌"}</span></div>
      ${winningHandHTML(hule)}
      ${(hule.fubaopai || []).length ? `<div class="result-ura"><span>里宝牌指示</span>${uraDoraHTML(hule)}</div>` : ""}
      <div class="result-value"><b>${handValueLabel(hule)}</b><span>${hule.damanguan ? "役满结算" : `${hule.fu || 0} 符 · ${hule.fanshu || 0} 番`}</span></div>
      <div class="result-score"><b>${formatPoints(hule.defen || 0)}</b><span>点</span></div>
      ${yakuHTML(hule)}
      <div class="result-confirm-row"><button data-result-action="confirm">确认</button><small><b data-result-countdown>${resultCountdown}</b> 秒后自动关闭</small></div>
    </div>`;
    return;
  }
  if (roundResult?.pingju) {
    const pingju = roundResult.pingju;
    const tenpaiHands = (pingju.shoupai || []).map((hand, seat) => exposedDrawHandHTML(hand, seat)).filter(Boolean);
    elements.resultOverlay.hidden = false;
    elements.resultOverlay.innerHTML = `<div class="result-card draw-result-card">
      <span class="overline">本局结算</span><h2>${escapeHTML(pingju.name || "荒牌流局")}</h2>
      ${tenpaiHands.length ? `<p>${tenpaiHands.length} 家听牌，仅公开听牌者手牌</p><div class="draw-tenpai-list">${tenpaiHands.join("")}</div>` : "<p>无人听牌，所有暗牌保持隐藏</p>"}
      <div class="result-confirm-row"><button data-result-action="confirm">确认</button><small><b data-result-countdown>${resultCountdown}</b> 秒后自动关闭</small></div>
    </div>`;
    return;
  }
  elements.resultOverlay.hidden = true;
  elements.resultOverlay.innerHTML = "";
}

function render() {
  if (replaying) { renderDecisionDock(); return; }
  renderMatchStrip();
  // Keep controls actionable even if an optional table visualization fails.
  renderDecisionDock();
  try {
    renderTable();
  } catch (error) {
    console.error("table render recovered", error);
  }
  if (elements.tacticalDrawer.classList.contains("open")) {
    renderCoach(); renderAIRoster(); renderEventLog();
  }
  renderResult();
}

function logEvent(event) {
  if (!event || !game?.model) return;
  const text = actionText(event, game.model);
  if (text && eventHistory[0] !== text) eventHistory.unshift(text);
}

function latestPaipuEvent() {
  const hand = game?._paipu?.log?.at(-1);
  return hand?.at(-1) || null;
}

function showAnnouncement(label, name, type = "call") {
  if (!elements.announcement || replaying) return;
  clearTimeout(announcementTimer);
  elements.announcement.className = `table-announcement ${type} show`;
  elements.announcement.innerHTML = `<div><span>${escapeHTML(label)}</span><small>${escapeHTML(name)}</small></div>`;
  announcementTimer = setTimeout(() => {
    elements.announcement.classList.remove("show");
  }, type === "riichi" ? 1800 : 1050);
}

function gameView() {
  return {
    kaiju() { render(); },
    redraw() {
      if (!resultLocked) {
        clearResultTimers();
        clearResultCountdown();
        roundResult = null;
        resultPhase = "detail";
      }
      riichiMode = false;
      lastEvent = latestPaipuEvent();
      logEvent(lastEvent);
      render();
    },
    update(event) {
      if (event) {
        lastEvent = event;
        logEvent(event);
        if (event.hule) {
          roundResult = event;
          resultLocked = true;
          showWinCutIn(event.hule);
          scheduleRoundResult(event.hule);
        } else if (event.pingju) {
          roundResult = event;
          resultPhase = "detail";
          resultLocked = true;
          startResultCountdown();
        }
      }
      if (!replaying) render();
    },
    say(name, seat) {
      const id = game.model.player_id[seat];
      const labels = { zimo: "自摸", rong: "荣和", lizhi: "立直", chi: "吃", peng: "碰", gang: "杠" };
      eventHistory.unshift(`${game.model.player[id]} 宣言 ${labels[name] || name}`);
      showAnnouncement(labels[name] || name, game.model.player[id], name === "lizhi" ? "riichi" : name);
      if (!replaying) renderEventLog();
    },
    summary(paipu) {
      clearResultTimers();
      clearResultCountdown();
      resultLocked = false;
      finalResult = paipu;
      roundResult = null;
      replaying = false;
      replayQueue = [];
      if (activeSession) persistSession(window.localStorage, activeSession, "akagi:last");
      clearSession(window.localStorage);
      setSaveBadge("半庄已结算", "complete");
      render();
    },
  };
}

function defaultAutoplayAction(pending, fallback = false) {
  if (!pending) return null;
  if (pending.canWin) return { type: "win" };
  if (["self-turn", "post-call"].includes(pending.kind)) {
    const legal = pending.legalDiscards || [];
    const recommended = !fallback && legal.includes(pending.recommendation) ? pending.recommendation : null;
    const tile = recommended || legal.find((item) => item.endsWith("_")) || legal[0];
    return tile ? { type: "discard", tile, riichi: !fallback && Boolean(pending.recommendedRiichi) } : null;
  }
  if (!fallback && pending.kind === "response" && pending.recommendedCall && pending.calls?.includes(pending.recommendedCall)) {
    return { type: "call", meld: pending.recommendedCall };
  }
  return { type: "pass" };
}

function submitHuman(action, record = true) {
  if (!human || !action) return false;
  const recordedAction = record && activeSession ? {
    ...action,
    context: {
      auto: autoplay, handId: game._paipu?.log?.length,
      round: roundLabel(game.model),
      honba: Number(game.model.changbang || 0),
      turn: Math.max(1, riverTiles(game.model.he[human._menfeng]).length + 1),
      hand: human.shoupai?.toString?.() || "",
      shanten: human.shoupai ? Majiang.Util.xiangting(human.shoupai) : null,
      comparison: action.type === "discard" ? [action.tile, decision?.recommendation].map(p => {
        const c = decision?.candidates?.find(item => item.discard === p);
        return c ? { shanten:c.shanten, outs:c.ukeire, danger:decision.riskAvailable ? c.danger : null } : null;
      }) : null,
      recommendation: decision?.recommendation || null,
      decisionKind: decision?.kind || null,
    },
  } : null;
  if (recordedAction) recordAction(window.localStorage, activeSession, recordedAction);
  const accepted = human.submit(action);
  if (!accepted && record && activeSession) {
    activeSession.actions.pop();
    persistSession(window.localStorage, activeSession);
  } else if (accepted && record) {
    setSaveBadge("进度已自动保存", "saved");
  }
  return accepted;
}

function scheduleAutoplay() {
  clearTimeout(autoplayTimer);
  if (!autoplay || !decision || replaying) return;
  const target = decision.createdAt;
  const attempt = (fallback = false) => {
    if (!autoplay || decision?.createdAt !== target) return true;
    const action = defaultAutoplayAction(decision, fallback);
    return action ? submitHuman(action) : false;
  };
  autoplayTimer = setTimeout(() => {
    if (attempt(false)) return;
    autoplayTimer = setTimeout(() => attempt(true), 180);
  }, 420);
  setTimeout(() => {
    if (autoplay && decision?.createdAt === target) attempt(true);
  }, 1600);
}

function finishReplay() {
  replaying = false;
  game.speed = Number(elements.speed.value);
  game.wait = 6800;
  setSaveBadge("已恢复上次半庄", "restored");
  render();
  scheduleAutoplay();
}

function handleDecision(nextDecision) {
  clearTimeout(decisionRecoveryTimer);
  decision = nextDecision;
  riichiMode = false;
  callMenuType = null;
  if (replaying && nextDecision) {
    const action = replayQueue.shift();
    if (action) {
      setTimeout(() => {
        if (!submitHuman(action, false)) {
          replayQueue = [];
          finishReplay();
        }
      }, 0);
      return;
    }
    finishReplay();
    return;
  }
  if (!replaying) {
    render();
    scheduleAutoplay();
  }
}

function freshSeed() {
  if (window.crypto?.getRandomValues) {
    const values = new Uint32Array(1);
    window.crypto.getRandomValues(values);
    return values[0] || 1;
  }
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

function handleAIThought(id, thought) {
  aiThoughts.set(id, thought);
  if (!replaying && elements.tacticalDrawer.classList.contains("open")) {
    renderAIRoster();
    // The engine view renders the actual event, once the move is committed.
  }
}

function startNewGame({ resume = false } = {}) {
  clearTimeout(autoplayTimer);
  clearResultTimers();
  clearResultCountdown();
  resultLocked = false;
  if (game) {
    game.stop();
    human?.cancel();
  }
  decision = null;
  lastEvent = null;
  eventHistory = [];
  roundResult = null;
  resultPhase = "detail";
  finalResult = null;
  riichiMode = false;
  aiThoughts = new Map();

  const saved = resume ? loadSession(window.localStorage) : null;
  if (saved) {
    activeSession = saved;
    replayQueue = saved.actions.map((action) => ({ ...action }));
    replaying = replayQueue.length > 0;
    autoplay = saved.autoplay;
    elements.autoplay.checked = autoplay;
    setSaveBadge(replaying ? "正在恢复牌局…" : "已续上次半庄", replaying ? "restoring" : "restored");
  } else {
    clearSession(window.localStorage);
    const seed = freshSeed();
    activeSession = createSession(seed, seed % 4, autoplay);
    persistSession(window.localStorage, activeSession);
    replayQueue = [];
    replaying = false;
    setSaveBadge("新半庄已自动保存", "saved");
  }

  human = new HumanPlayer(handleDecision);
  const players = [human, ...[1,2,3].map(() => new VisibleAI(handleAIThought, activeSession.policy ?? 1))];
  game = new MLeagueGame(
    players,
    () => {},
    createMLeagueRule(Majiang),
    "AKAGI ARENA · M.LEAGUE",
    { seed: activeSession.seed },
  );
  game.model.player = [playerName, ...PLAYER_NAMES.slice(1)];
  game.speed = replaying ? 0 : Number(elements.speed.value);
  game.wait = replaying ? 0 : 6800;
  game.view = gameView();
  game.kaiju(activeSession.qijia);
  render();
}

function submitRecommended() {
  if (!decision || !["self-turn", "post-call"].includes(decision.kind)) return;
  const riichiTile = riichiMode
    ? (decision.riichiTiles.includes(decision.recommendation)
      ? decision.recommendation
      : decision.riichiTiles[0])
    : null;
  const tile = riichiTile || decision.recommendation;
  if (!tile) return;
  submitHuman({
    type: "discard",
    tile,
    riichi: riichiMode,
  });
}

elements.stage.addEventListener("click", (event) => {

  if (event.target.closest("[data-center-console]")) {
    showPointDiff = !showPointDiff;
    renderTable();
    return;
  }
  if (event.target.closest("[data-open-coach]")) {
    openTacticalDrawer();
    return;
  }
  if (event.target.closest("[data-open-read]")) {
    openTacticalDrawer();
    return;
  }
  const tile = event.target.closest("[data-discard]");
  if (!tile || tile.disabled) return;
  const accepted = submitHuman({ type: "discard", tile: tile.dataset.discard, riichi: riichiMode });
  if (!accepted && decision?.kind === "post-call") {
    // Rebuild the post-call controls immediately instead of leaving a dead-looking hand.
    decision = human?.pending || decision;
    renderDecisionDock();
    renderTable();
  }
});

elements.resultOverlay.addEventListener("click", (event) => {
  const button = event.target.closest("[data-result-action]");
  if (!button) return;
  if (button.dataset.resultAction === "confirm") dismissRoundResult();
  else if (button.dataset.resultAction === "new") startNewGame();
});

elements.dock.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "expand-call") {
    callMenuType = callMenuType === button.dataset.callType ? null : button.dataset.callType;
    renderDecisionDock();
  } else if (action === "riichi") {
    riichiMode = !riichiMode;
    renderDecisionDock();
    renderTable();
  } else if (action === "recommend") submitRecommended();
  else if (action === "win") submitHuman({ type: "win" });
  else if (action === "kan") submitHuman({ type: "kan", meld: button.dataset.meld });
  else if (action === "call") submitHuman({ type: "call", meld: button.dataset.meld });
  else if (action === "pass") submitHuman({ type: "pass" });
});

$("#revealHandsButton").addEventListener("click", () => {
  revealOpponentHands = !revealOpponentHands;
  const button = $("#revealHandsButton");
  button.setAttribute("aria-pressed", String(revealOpponentHands));
  button.textContent = revealOpponentHands ? "隐藏三家手牌" : "查看三家手牌";
  button.classList.toggle("is-active", revealOpponentHands);
  renderTable();
});

elements.coach.addEventListener("click", (event) => {
  const button = event.target.closest("[data-coach-discard]");
  if (!button || !decision) return;
  submitHuman({ type: "discard", tile: button.dataset.coachDiscard, riichi: riichiMode });
});

$("#newGameButton").addEventListener("click", () => {
  if (game && !window.confirm("当前半庄会被替换，确定重新开局吗？")) return;
  autoplay = false;
  elements.autoplay.checked = false;
  startNewGame();
});

$("#trainingModeButton").addEventListener("click", openTraining);
$("#reviewModeButton").addEventListener("click", openReview);
$("#nextTrainingButton").addEventListener("click", () => {
  trainingProblemIndex = (trainingProblemIndex + 1) % TRAINING_PROBLEMS.length;
  renderTrainingProblem();
});
$("#trainingHand").addEventListener("click", (event) => {
  const button = event.target.closest("[data-training-discard]");
  if (!button) return;
  const choices = JSON.parse($("#trainingHand").dataset.choices || "[]");
  const selected = choices.find((item) => item.tile === button.dataset.trainingDiscard);
  const best = choices[0];
  $("#trainingHand").querySelectorAll("button").forEach((item) => item.classList.toggle("is-selected", item === button));
  if (!selected) return;
  const ties = choices.filter(c => c.shanten === best.shanten && c.outs === best.outs);
  const optimal = ties.includes(selected);
  if (!$("#trainingHand").dataset.answered) {
    $("#trainingHand").dataset.answered=selected.tile;
    if(optimal) mistakes.delete(trainingProblemIndex); else mistakes.add(trainingProblemIndex);
    $("#retryPuzzle").textContent="错题 "+mistakes.size;
    try {localStorage.setItem("arena:missed",JSON.stringify([...mistakes]));} catch {}
  }
  const friend = shared === trainingProblemIndex && choices.find(c=>c.tile===invitePick);
  const describe = c => shantenLabel(c.shanten) + " · " + c.waits.length + " 种 " + c.outs + " 张";
  $("#trainingResult").innerHTML = `<div class="${optimal ? "is-good" : "is-review"}"><b>${optimal ? "牌效最优" : "还有更快的选择"} · 切 ${tileName(selected.tile)}</b><span>${describe(selected)} ｜ 有效牌 ${selected.waits.map(tileName).join("、") || "无"}</span><span>最优切牌 ${ties.map(c=>tileName(c.tile)).join(" / ")} ｜ ${describe(best)}</span>${friend?`<span>好友切 ${tileName(friend.tile)} ｜ ${describe(friend)} ｜ ${friend.shanten===selected.shanten?`进张相差 ${Math.abs(friend.outs-selected.outs)} 张`:`相差 ${Math.abs(friend.shanten-selected.shanten)} 向听`}</span>`:""}</div>`;
});
document.querySelectorAll("[data-feature-close]").forEach((button) => button.addEventListener("click", () => closeFeature(button.dataset.featureClose)));
$("#reviewContinueButton").addEventListener("click", () => {
  closeFeature("review");
  hideLobby();
  startNewGame({ resume: true });
});

$("#coachToggle").addEventListener("click", openTacticalDrawer);
$("#drawerClose").addEventListener("click", closeTacticalDrawer);
$("#lobbyButton").addEventListener("click", showLobby);
$("#accountChip").addEventListener("click", showLobby);

$("#continueMatchButton").addEventListener("click", () => {
  saveProfile();
  hideLobby();
  startNewGame({ resume: true });
});

$("#startMatchButton").addEventListener("click", () => {
  if (loadSession(window.localStorage) && !window.confirm("新半庄会替换当前保存进度，确定继续吗？")) return;
  saveProfile();
  autoplay = false;
  elements.autoplay.checked = false;
  hideLobby();
  startNewGame();
});

elements.speed.addEventListener("change", () => {
  if (game && !replaying) game.speed = Number(elements.speed.value);
});

elements.autoplay.addEventListener("change", () => {
  autoplay = elements.autoplay.checked;
  if (activeSession) {
    activeSession.autoplay = autoplay;
    persistSession(window.localStorage, activeSession);
  }
  renderDecisionDock();
  scheduleAutoplay();
});

elements.advice.addEventListener("change", () => {
  adviceEnabled = elements.advice.checked;
  renderCoach();
  renderDecisionDock();
  renderTable();
});

$("#rulesButton").addEventListener("click", () => elements.rulesDialog.showModal());
$("#rulesClose").addEventListener("click", () => elements.rulesDialog.close());
elements.rulesDialog.addEventListener("click", (event) => {
  if (event.target === elements.rulesDialog) elements.rulesDialog.close();
});

window.addEventListener("keydown", (event) => {
  if (!elements.lobby.classList.contains("hidden") || event.target.matches("input, select, button")) return;
  if (event.key.toLowerCase() === "r" && decision?.riichiTiles?.length) {
    riichiMode = !riichiMode;
    renderDecisionDock(); renderTable();
  }
  if (event.code === "Space" && !document.body.classList.contains("focused") && adviceEnabled && !riichiMode) {
    event.preventDefault();
    submitRecommended();
  }
});

$("#ruleFacts").innerHTML = MLEAGUE_RULE_FACTS.map((fact) => `<li>${escapeHTML(fact)}</li>`).join("");
playerName = HUMAN_NAME;
$("#playerNameInput").value = playerName;
$("#accountChip span").textContent = playerName;
$("#accountChip i").textContent = playerName.slice(0, 1);
showLobby();
hydrateIdentityAndCloud();
startDecisionWatchdog();

$("#focusTable").onclick=()=>{
  const active=document.body.classList.toggle("focused");
  $("#focusTable").setAttribute("aria-pressed",String(active));
  renderTable();
  $("#focusTable").textContent=active?"恢复提示":"专注模式";
};
$("#sharePuzzle").onclick=async()=>{
  const first=$("#trainingHand").dataset.answered;
  const url=location.origin+location.pathname+"?practice="+(trainingProblemIndex+1)+(first?"&pick="+first:"");
  try {await navigator.clipboard.writeText(url);$("#sharePuzzle").textContent="链接已复制";}
  catch {prompt("复制同题链接",url);}
};
$("#retryPuzzle").onclick=()=>{
  if(!mistakes.size){$("#trainingResult").textContent="目前没有错题";return;}
  trainingProblemIndex=[...mistakes].find(i=>i>trainingProblemIndex) ?? mistakes.values().next().value;
  renderTrainingProblem();
};
const invitePick=new URLSearchParams(location.search).get("pick");
const shared=Number(new URLSearchParams(location.search).get("practice"))-1;
if(Number.isInteger(shared)&&TRAINING_PROBLEMS[shared]){
  trainingProblemIndex=shared;
  openTraining();
}
const tileCache=new Set(["/public/tiles/Back.png"]);
for(const suit of "mpsz") for(let i=suit==="z"?1:0;i<=(suit==="z"?7:9);i++) tileCache.add(face(suit+i));
for(const src of tileCache) {
  const image=new Image();
  image.fetchPriority="low";
  image.src=src;
}

$("#exportSave").onclick=()=>{
  const current=loadSession(localStorage);
  if(!current) return alert("暂无未完成的半庄");
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(portableSave(current))],{type:"application/json"}));
  link.download="mahjong-"+Date.now()+".json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};
$("#importSave").onclick=()=>$("#saveFile").click();
$("#saveFile").onchange=async event=>{
  const file=event.target.files[0];
  event.target.value="";
  if(!file) return;
  try {
    if(file.size>500000) throw Error();
    const incoming=portableSave(JSON.parse(await file.text()));
    const current=loadSession(localStorage);
    if(!confirm("导入 "+incoming.actions.length+" 步半庄进度？仅恢复对局，不含复盘和错题。"+(current?"会替换当前进度，建议先导出。":""))) return;
    persistSession(localStorage,incoming);
    if(loadSession(localStorage)?.updatedAt!==incoming.updatedAt) throw Error();
    hideLobby();
    startNewGame({resume:true});
  } catch {alert("导入失败，请检查存档文件和浏览器存储权限。");}
};
