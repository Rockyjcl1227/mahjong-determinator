import Majiang from "@kobalab/majiang-core";
import { HumanPlayer } from "./human-player.js";
import { MLeagueGame } from "./mleague-game.js";
import { createMLeagueRule, MLEAGUE_RULE_FACTS } from "./mleague-rules.js";
import { VisibleAI } from "./visible-ai.js";
import {
  clearSession, createSession, loadSession, persistSession, recordAction,
} from "./game-save.js";
import {
  actionText, concealedTileCount, formatPoints, isRed, meldTiles,
  relativeSeats, riverTiles, roundLabel, seatForPlayer, tileAsset, tileName,
  tilesFromShoupai, WIND_NAMES,
} from "./game-utils.js";

const $ = (selector) => document.querySelector(selector);
const PLAYER_NAMES = ["你", "KIRIN AI", "YASHA AI", "AKAGI-D AI"];
const AI_META = [
  { id: 1, code: "K", mode: "牌效与押引" },
  { id: 2, code: "Y", mode: "速度与打点" },
  { id: 3, code: "D", mode: "守备与读牌" },
];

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
  const label = escapeHTML(tileName(code));
  const body = `<img src="${tileAsset(code)}" alt="" draggable="false">${isRed(code) ? '<i aria-hidden="true">赤</i>' : ""}`;
  if (!options.button) return `<span class="${classes.join(" ")}" title="${label}" aria-label="${label}">${body}</span>`;
  return `<button class="${classes.join(" ")}" type="button" title="${label}" aria-label="舍弃${label}" data-discard="${escapeHTML(options.discard)}" ${options.disabled ? "disabled" : ""}>${body}</button>`;
}

function tileBacks(count) {
  return Array.from({ length: Math.max(0, count) }, () => '<span class="tile-back"><img src="/public/tiles/Back.png" alt=""></span>').join("");
}

function meldsHTML(shoupai) {
  const melds = shoupai?._fulou || [];
  if (!melds.length) return "";
  return `<div class="meld-row">${melds.map((meld) => `<div class="meld" title="${escapeHTML(meld)}">${meldTiles(meld).map((tile) => tileHTML(tile, { mini: true })).join("")}</div>`).join("")}</div>`;
}

function riverHTML(he) {
  const river = riverTiles(he);
  if (!river.length) return '<span class="empty-river">等待舍牌</span>';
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

function thoughtHTML(id) {
  const thought = aiThoughts.get(id);
  if (!thought) return '<div class="ai-thought idle"><b>AI</b><span>观察牌河与巡目</span></div>';
  const choice = thought.choice ? tileHTML(thought.choice, { mini: true }) : "";
  const detail = Number.isFinite(thought.shanten)
    ? `${thought.shanten <= 0 ? "听牌" : `${thought.shanten} 向听`}${thought.danger ? ` · 危险 ${thought.danger.toFixed(1)}` : ""}`
    : "独立决策已完成";
  return `<div class="ai-thought"><b>AI 思考</b>${choice}<span>${escapeHTML(thought.summary)}</span><small>${escapeHTML(detail)}</small></div>`;
}

function opponentSeatHTML(position, seat) {
  const player = playerInfo(seat);
  const count = concealedTileCount(player.shoupai);
  const meta = AI_META.find((item) => item.id === player.id) || AI_META[0];
  return `
    <section class="seat seat-${position} ${player.turn ? "is-turn" : ""} ${player.riichi ? "has-riichi" : ""}">
      <div class="player-identity">
        <span class="player-avatar avatar-${player.id}">${escapeHTML(meta.code)}<i>AI</i></span>
        <div class="player-plate">
          <span class="seat-wind">${WIND_NAMES[seat]}</span>
          <div><strong>${escapeHTML(player.name)}</strong><small>${formatPoints(player.score)}${player.dealer ? " · 亲家" : ""}</small></div>
          ${player.riichi ? '<em>立直</em>' : ""}
        </div>
      </div>
      ${thoughtHTML(player.id)}
      <div class="concealed-row">${tileBacks(count)}</div>
      ${meldsHTML(player.shoupai)}
      <div class="river-grid">${riverHTML(player.he)}</div>
    </section>`;
}

function ownHandHTML(player) {
  const entries = tilesFromShoupai(player.shoupai);
  const canDiscard = decision && ["self-turn", "post-call"].includes(decision.kind);
  return entries.map((entry) => {
    const legal = canDiscard && decision.legalDiscards.includes(entry.discard);
    return tileHTML(entry.code, {
      button: true,
      discard: entry.discard,
      drawn: entry.drawn,
      disabled: !legal,
      recommended: adviceEnabled && legal && decision.recommendation === entry.discard,
    });
  }).join("");
}

function centerPanelHTML(model) {
  const wind = WIND_NAMES[model.zhuangfeng] || "东";
  return `
    <div class="center-console">
      <div class="center-title"><span>${wind}</span><b>${model.jushu + 1}</b><small>局</small></div>
      <div class="center-points">${[0, 1, 2, 3].map((seat) => {
        const id = model.player_id[seat];
        return `<span class="center-seat-${seat}"><b>${WIND_NAMES[seat]}</b>${formatPoints(model.defen[id])}</span>`;
      }).join("")}</div>
      <div class="center-sticks">${model.changbang} 本场 · ${model.lizhibang} 供托</div>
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
  elements.stage.innerHTML = `
    <div class="felt-inlay"></div>
    <div class="ai-live-pill"><i></i>三家 AI 在线 · 独立决策</div>
    ${opponentSeatHTML("top", seats.top)}
    ${opponentSeatHTML("left", seats.left)}
    ${opponentSeatHTML("right", seats.right)}
    ${centerPanelHTML(model)}
    <section class="seat seat-bottom ${own.turn ? "is-turn" : ""} ${own.riichi ? "has-riichi" : ""}">
      <div class="player-identity own-identity">
        <span class="player-avatar avatar-human">你</span>
        <div class="player-plate own-plate">
          <span class="seat-wind">${WIND_NAMES[own.seat]}</span>
          <div><strong>你的手牌</strong><small>${formatPoints(own.score)}${own.dealer ? " · 亲家" : ""}</small></div>
          ${own.riichi ? '<em>立直</em>' : ""}
        </div>
      </div>
      <div class="river-grid">${riverHTML(own.he)}</div>
      ${meldsHTML(own.shoupai)}
      <div class="own-hand" aria-label="你的手牌">${ownHandHTML(own)}</div>
    </section>`;
}

function callLabel(meld) {
  const clean = meld.replace(/0/g, "5");
  if (/^[mpsz](\d)\1\1\1/.test(clean)) return "杠";
  if (/^[mpsz](\d)\1\1/.test(clean)) return "碰";
  return "吃";
}

function renderDecisionDock() {
  if (replaying) {
    elements.dock.innerHTML = '<div class="dock-status restoring"><i></i><div><strong>正在恢复上次半庄</strong><span>按保存的操作重新演算牌局，请稍候</span></div></div>';
    return;
  }
  if (!decision) {
    elements.dock.innerHTML = `
      <div class="dock-status"><i class="thinking-dot"></i><div><strong>${autoplay ? "AI 正在替你行动" : "等待其他玩家"}</strong><span>${autoplay ? "随时关闭托管即可接手" : "轮到你时会出现醒目的操作按钮"}</span></div></div>
      <div class="dock-hint">空格：打推荐牌　R：切换立直</div>`;
    return;
  }

  if (["self-turn", "post-call"].includes(decision.kind)) {
    const canRiichi = decision.riichiTiles?.length > 0;
    elements.dock.innerHTML = `
      <div class="dock-status active"><i></i><div><strong>${decision.kind === "post-call" ? "副露后请选择舍牌" : "轮到你了"}</strong><span>点击手牌，发光牌是 AI 首选</span></div></div>
      <div class="action-buttons">
        ${decision.canWin ? '<button class="action-win" data-action="win"><b>自摸</b><small>和牌</small></button>' : ""}
        ${(decision.kans || []).map((meld) => `<button data-action="kan" data-meld="${escapeHTML(meld)}"><b>杠</b><small>开杠</small></button>`).join("")}
        ${canRiichi ? `<button class="action-riichi ${riichiMode ? "is-selected" : ""}" data-action="riichi"><b>立直</b><small>${riichiMode ? "请选择舍牌" : "听牌宣言"}</small></button>` : ""}
        <button class="action-recommend" data-action="recommend"><b>AI 推荐</b><small>${tileName(decision.recommendation)}</small></button>
      </div>`;
    return;
  }

  elements.dock.innerHTML = `
    <div class="dock-status call"><i></i><div><strong>${decision.kind === "chankan" ? "可以抢杠" : `${tileName(decision.tile)}可以响应`}</strong><span>选择操作，或跳过继续</span></div></div>
    <div class="action-buttons">
      ${decision.canWin ? '<button class="action-win" data-action="win"><b>荣和</b><small>和牌</small></button>' : ""}
      ${(decision.calls || []).map((meld) => `<button data-action="call" data-meld="${escapeHTML(meld)}"><b>${callLabel(meld)}</b><small>${meldTiles(meld).map(tileName).join(" ")}</small></button>`).join("")}
      <button class="action-pass" data-action="pass"><b>跳过</b><small>不响应</small></button>
    </div>`;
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
    const shanten = human?.shoupai ? Majiang.Util.xiangting(human.shoupai) : null;
    elements.coach.innerHTML = `
      <div class="coach-waiting">
        <div class="coach-orb"><i></i><b>${shanten == null ? "—" : shantenLabel(shanten)}</b></div>
        <div><strong>AI 正在读三家牌河</strong><p>轮到你时会显示推荐舍牌、受入和危险度。</p></div>
      </div>`;
    return;
  }
  const best = decision.alternatives?.[0];
  elements.coach.innerHTML = `
    <div class="coach-primary">
      <div>${tileHTML(decision.recommendation, { small: true })}<span class="best-tag">首选</span></div>
      <div><span>建议舍弃</span><strong>${tileName(decision.recommendation)}</strong><small>${shantenLabel(best?.shanten ?? decision.shanten)} · 受入约 ${best?.ukeire || 0} 枚</small></div>
      ${decision.recommendedRiichi ? '<em>建议立直</em>' : ""}
    </div>
    <div class="risk-readout"><span>防守判断</span><b>${dangerLabel(best?.danger || 0)}</b><i style="--risk:${Math.min(100, (best?.danger || 0) * 6)}%"></i></div>
    <div class="coach-list">
      ${(decision.alternatives || []).map((item, index) => `
        <button data-coach-discard="${escapeHTML(item.discard)}">
          <span>${index + 1}</span>${tileHTML(item.discard, { mini: true })}
          <div><b>${tileName(item.discard)}</b><small>${shantenLabel(item.shanten)} · 受入 ${item.ukeire}</small></div>
          <em class="${item.danger >= 8 ? "hot" : ""}">${item.danger ? item.danger.toFixed(1) : "安全"}</em>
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
    return `<div class="ai-row ${model.lunban === seat ? "thinking" : ""}">
      <span class="ai-avatar avatar-${meta.id}">${meta.code}<i>AI</i></span>
      <div><strong>${PLAYER_NAMES[meta.id]}</strong><small>${meta.mode} · ${WIND_NAMES[seat] || "—"}家</small><p>${escapeHTML(thought?.summary || "观察牌河与巡目")}</p></div>
      <em>${player?.lizhi ? "立直" : model.lunban === seat ? "思考中" : "在线"}</em>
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
    elements.resultOverlay.hidden = false;
    elements.resultOverlay.innerHTML = `<div class="result-card">
      <span class="overline">本局结算</span><h2>${escapeHTML(game.model.player[winnerId])} ${hule.baojia == null ? "自摸" : "荣和"}</h2>
      <div class="result-score"><b>${formatPoints(hule.defen || 0)}</b><span>点</span></div>
      <p>${hule.damanguan ? `${hule.damanguan} 倍役满` : `${hule.fu || 0} 符 ${hule.fanshu || 0} 番`}</p>
      ${yakuHTML(hule)}<small>下一局即将自动开始</small></div>`;
    return;
  }
  if (roundResult?.pingju) {
    elements.resultOverlay.hidden = false;
    elements.resultOverlay.innerHTML = `<div class="result-card"><span class="overline">本局结算</span><h2>${escapeHTML(roundResult.pingju.name || "荒牌流局")}</h2><p>听牌罚符与连庄已按规则结算</p><small>下一局即将自动开始</small></div>`;
    return;
  }
  elements.resultOverlay.hidden = true;
  elements.resultOverlay.innerHTML = "";
}

function render() {
  renderMatchStrip();
  renderTable();
  renderDecisionDock();
  renderCoach();
  renderAIRoster();
  renderEventLog();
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

function gameView() {
  return {
    kaiju() { render(); },
    redraw() {
      roundResult = null;
      riichiMode = false;
      lastEvent = latestPaipuEvent();
      logEvent(lastEvent);
      render();
    },
    update(event) {
      if (event) {
        lastEvent = event;
        logEvent(event);
        if (event.hule || event.pingju) roundResult = event;
      }
      if (!replaying) render();
    },
    say(name, seat) {
      const id = game.model.player_id[seat];
      const labels = { zimo: "自摸", rong: "荣和", lizhi: "立直", chi: "吃", peng: "碰", gang: "杠" };
      eventHistory.unshift(`${game.model.player[id]} 宣言 ${labels[name] || name}`);
      if (!replaying) renderEventLog();
    },
    summary(paipu) {
      finalResult = paipu;
      roundResult = null;
      replaying = false;
      replayQueue = [];
      clearSession(window.localStorage);
      setSaveBadge("半庄已结算", "complete");
      render();
    },
  };
}

function defaultAutoplayAction(pending) {
  if (!pending) return null;
  if (pending.canWin) return { type: "win" };
  if (["self-turn", "post-call"].includes(pending.kind)) {
    return {
      type: "discard",
      tile: pending.recommendation || pending.legalDiscards[0],
      riichi: pending.recommendedRiichi,
    };
  }
  if (pending.kind === "response" && pending.recommendedCall) {
    return { type: "call", meld: pending.recommendedCall };
  }
  return { type: "pass" };
}

function submitHuman(action, record = true) {
  if (!human || !action) return false;
  if (record && activeSession) recordAction(window.localStorage, activeSession, action);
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
  autoplayTimer = setTimeout(() => {
    if (!autoplay || decision?.createdAt !== target) return;
    const action = defaultAutoplayAction(decision);
    if (action) submitHuman(action);
  }, 420);
}

function finishReplay() {
  replaying = false;
  game.speed = Number(elements.speed.value);
  game.wait = 2600;
  setSaveBadge("已恢复上次半庄", "restored");
  render();
  scheduleAutoplay();
}

function handleDecision(nextDecision) {
  decision = nextDecision;
  riichiMode = false;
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
  if (!replaying) {
    renderAIRoster();
    renderTable();
  }
}

function startNewGame({ resume = false } = {}) {
  clearTimeout(autoplayTimer);
  if (game) {
    game.stop();
    human?.cancel();
  }
  decision = null;
  lastEvent = null;
  eventHistory = [];
  roundResult = null;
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
  const players = [human, new VisibleAI(handleAIThought), new VisibleAI(handleAIThought), new VisibleAI(handleAIThought)];
  game = new MLeagueGame(
    players,
    () => {},
    createMLeagueRule(Majiang),
    "AKAGI ARENA · M.LEAGUE",
    { seed: activeSession.seed },
  );
  game.model.player = [...PLAYER_NAMES];
  game.speed = replaying ? 0 : Number(elements.speed.value);
  game.wait = replaying ? 0 : 2600;
  game.view = gameView();
  game.kaiju(activeSession.qijia);
  render();
}

function submitRecommended() {
  if (!decision || !["self-turn", "post-call"].includes(decision.kind)) return;
  submitHuman({
    type: "discard",
    tile: decision.recommendation,
    riichi: riichiMode || decision.recommendedRiichi,
  });
}

elements.stage.addEventListener("click", (event) => {
  const tile = event.target.closest("[data-discard]");
  if (!tile || tile.disabled) return;
  submitHuman({ type: "discard", tile: tile.dataset.discard, riichi: riichiMode });
});

elements.dock.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "riichi") {
    riichiMode = !riichiMode;
    renderDecisionDock();
  } else if (action === "recommend") submitRecommended();
  else if (action === "win") submitHuman({ type: "win" });
  else if (action === "kan") submitHuman({ type: "kan", meld: button.dataset.meld });
  else if (action === "call") submitHuman({ type: "call", meld: button.dataset.meld });
  else if (action === "pass") submitHuman({ type: "pass" });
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
  renderTable();
});

$("#rulesButton").addEventListener("click", () => elements.rulesDialog.showModal());
$("#rulesClose").addEventListener("click", () => elements.rulesDialog.close());
elements.rulesDialog.addEventListener("click", (event) => {
  if (event.target === elements.rulesDialog) elements.rulesDialog.close();
});

elements.resultOverlay.addEventListener("click", (event) => {
  if (event.target.closest('[data-result-action="new"]')) startNewGame();
});

window.addEventListener("keydown", (event) => {
  if (event.target.matches("input, select, button")) return;
  if (event.key.toLowerCase() === "r" && decision?.riichiTiles?.length) {
    riichiMode = !riichiMode;
    renderDecisionDock();
  }
  if (event.code === "Space") {
    event.preventDefault();
    submitRecommended();
  }
});

$("#ruleFacts").innerHTML = MLEAGUE_RULE_FACTS.map((fact) => `<li>${escapeHTML(fact)}</li>`).join("");
startNewGame({ resume: true });
