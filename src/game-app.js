import Majiang from "@kobalab/majiang-core";
import MajiangAI from "@kobalab/majiang-ai";
import { HumanPlayer } from "./human-player.js";
import { MLeagueGame } from "./mleague-game.js";
import { createMLeagueRule, MLEAGUE_RULE_FACTS } from "./mleague-rules.js";
import {
  actionText, bareTile, concealedTileCount, formatPoints, isRed, meldTiles,
  relativeSeats, riverTiles, roundLabel, seatForPlayer, tileName, tileSymbol,
  tilesFromShoupai, WIND_NAMES,
} from "./game-utils.js";

const $ = (selector) => document.querySelector(selector);
const PLAYER_NAMES = ["你", "KIRIN AI", "YASHA AI", "AKAGI-D AI"];
const AI_META = [
  { id: 1, code: "K", mode: "独立规则搜索" },
  { id: 2, code: "Y", mode: "独立规则搜索" },
  { id: 3, code: "D", mode: "独立规则搜索" },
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
};

function escapeHTML(value = "") {
  return String(value).replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  }[char]));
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
  const body = `<span>${tileSymbol(code)}</span>${isRed(code) ? "<i>赤</i>" : ""}`;
  if (!options.button) return `<span class="${classes.join(" ")}" title="${label}">${body}</span>`;
  return `<button class="${classes.join(" ")}" type="button" title="${label}" data-discard="${escapeHTML(options.discard)}" ${options.disabled ? "disabled" : ""}>${body}</button>`;
}

function tileBacks(count) {
  return Array.from({ length: Math.max(0, count) }, () => '<span class="tile-back"></span>').join("");
}

function meldsHTML(shoupai) {
  const melds = shoupai?._fulou || [];
  if (!melds.length) return "";
  return `<div class="meld-row">${melds.map((meld) => `<div class="meld" title="${escapeHTML(meld)}">${meldTiles(meld).map((tile) => tileHTML(tile, { mini: true })).join("")}</div>`).join("")}</div>`;
}

function riverHTML(he) {
  const river = riverTiles(he);
  if (!river.length) return '<span class="empty-river">—</span>';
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
  return `
    <section class="seat seat-${position} ${player.turn ? "is-turn" : ""} ${player.riichi ? "has-riichi" : ""}">
      <div class="player-plate">
        <span class="seat-wind">${WIND_NAMES[seat]}</span>
        <div><strong>${escapeHTML(player.name)}</strong><small>${formatPoints(player.score)}${player.dealer ? " · 亲" : ""}</small></div>
        ${player.riichi ? '<em>立直</em>' : ""}
      </div>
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
      <div class="center-round"><span>${wind}</span><b>${model.jushu + 1}</b></div>
      <div class="center-points">${[0, 1, 2, 3].map((seat) => {
        const id = model.player_id[seat];
        return `<span class="center-seat-${seat}">${WIND_NAMES[seat]} ${formatPoints(model.defen[id])}</span>`;
      }).join("")}</div>
      <small>${model.changbang} 本场 · ${model.lizhibang} 供托</small>
    </div>`;
}

function renderTable() {
  if (!game?.model?.shoupai?.length) {
    elements.stage.innerHTML = '<div class="table-loading"><i></i><span>正在建立牌桌</span></div>';
    return;
  }
  const model = game.model;
  const humanSeat = Number.isInteger(human?._menfeng) ? human._menfeng : seatForPlayer(model, 0);
  const seats = relativeSeats(humanSeat);
  const own = playerInfo(seats.bottom);
  elements.stage.innerHTML = `
    <div class="felt-inlay"></div>
    ${opponentSeatHTML("top", seats.top)}
    ${opponentSeatHTML("left", seats.left)}
    ${opponentSeatHTML("right", seats.right)}
    ${centerPanelHTML(model)}
    <section class="seat seat-bottom ${own.turn ? "is-turn" : ""} ${own.riichi ? "has-riichi" : ""}">
      <div class="player-plate own-plate">
        <span class="seat-wind">${WIND_NAMES[own.seat]}</span>
        <div><strong>你</strong><small>${formatPoints(own.score)}${own.dealer ? " · 亲" : ""}</small></div>
        ${own.riichi ? '<em>立直</em>' : ""}
      </div>
      <div class="river-grid">${riverHTML(own.he)}</div>
      ${meldsHTML(own.shoupai)}
      <div class="own-hand" aria-label="你的手牌">${ownHandHTML(own)}</div>
    </section>`;
}

function callLabel(meld) {
  const clean = meld.replace(/0/g, "5");
  if (/^[mpsz](\d)\1\1\1/.test(clean)) return "大明杠";
  if (/^[mpsz](\d)\1\1/.test(clean)) return "碰";
  return "吃";
}

function renderDecisionDock() {
  if (!decision) {
    elements.dock.innerHTML = `
      <div class="dock-status"><i class="thinking-dot"></i><div><strong>等待牌桌行动</strong><span>${autoplay ? "AI 正在代打自家" : "轮到你时，点击手牌即可舍牌"}</span></div></div>
      <div class="dock-hint">快捷键：空格打出 AI 推荐牌 · R 切换立直</div>`;
    return;
  }

  if (["self-turn", "post-call"].includes(decision.kind)) {
    const canRiichi = decision.riichiTiles?.length > 0;
    elements.dock.innerHTML = `
      <div class="dock-status active"><i></i><div><strong>${decision.kind === "post-call" ? "副露后请选择舍牌" : "轮到你行动"}</strong><span>点击一张亮起的手牌</span></div></div>
      <div class="action-buttons">
        ${decision.canWin ? '<button class="action-win" data-action="win">自摸</button>' : ""}
        ${(decision.kans || []).map((meld) => `<button data-action="kan" data-meld="${escapeHTML(meld)}">杠</button>`).join("")}
        ${canRiichi ? `<button class="${riichiMode ? "is-selected" : ""}" data-action="riichi">立直${riichiMode ? "：请选择舍牌" : ""}</button>` : ""}
        <button data-action="recommend">打 AI 推荐</button>
      </div>`;
    return;
  }

  elements.dock.innerHTML = `
    <div class="dock-status call"><i></i><div><strong>${decision.kind === "chankan" ? "可以抢杠" : `${tileName(decision.tile)}可响应`}</strong><span>和牌优先于碰杠，碰杠优先于吃</span></div></div>
    <div class="action-buttons">
      ${decision.canWin ? '<button class="action-win" data-action="win">荣和</button>' : ""}
      ${(decision.calls || []).map((meld) => `<button data-action="call" data-meld="${escapeHTML(meld)}">${callLabel(meld)} <small>${meldTiles(meld).map(tileName).join(" ")}</small></button>`).join("")}
      <button class="action-pass" data-action="pass">跳过</button>
    </div>`;
}

function shantenLabel(value) {
  if (value < 0) return "和牌形";
  if (value === 0) return "听牌";
  return `${value} 向听`;
}

function dangerLabel(value) {
  if (!value) return "无明确威胁";
  if (value >= 13) return "极高危险";
  if (value >= 8) return "高危险";
  if (value >= 3.2) return "需要警戒";
  return "相对安全";
}

function renderCoach() {
  if (!adviceEnabled) {
    elements.coach.innerHTML = '<div class="coach-off"><span>AI 建议已隐藏</span><small>牌桌仍正常运行，三家对手 AI 不受影响。</small></div>';
    return;
  }
  if (!decision || !["self-turn", "post-call"].includes(decision.kind)) {
    const shanten = human?.shoupai ? Majiang.Util.xiangting(human.shoupai) : null;
    elements.coach.innerHTML = `
      <div class="coach-waiting">
        <div class="radar-ring"><i></i><b>${shanten == null ? "—" : shantenLabel(shanten)}</b></div>
        <strong>正在观察三家河牌</strong>
        <p>轮到你时，这里会给出首选舍牌、受入与对立直危险度。</p>
      </div>`;
    return;
  }
  const best = decision.alternatives?.[0];
  elements.coach.innerHTML = `
    <div class="coach-primary">
      <div>${tileHTML(decision.recommendation, { small: true })}<span class="best-tag">BEST</span></div>
      <div><span>首选舍牌</span><strong>${tileName(decision.recommendation)}</strong><small>${shantenLabel(best?.shanten ?? decision.shanten)} · 受入估计 ${best?.ukeire || 0} 枚</small></div>
      ${decision.recommendedRiichi ? '<em>建议立直</em>' : ""}
    </div>
    <div class="risk-readout"><span>防守判定</span><b>${dangerLabel(best?.danger || 0)}</b><i style="--risk:${Math.min(100, (best?.danger || 0) * 6)}%"></i></div>
    <div class="coach-list">
      ${(decision.alternatives || []).map((item, index) => `
        <button data-coach-discard="${escapeHTML(item.discard)}">
          <span>0${index + 1}</span>${tileHTML(item.discard, { mini: true })}
          <div><b>${tileName(item.discard)}</b><small>${shantenLabel(item.shanten)} · 受入 ${item.ukeire}</small></div>
          <em class="${item.danger >= 8 ? "hot" : ""}">${item.danger ? item.danger.toFixed(1) : "SAFE"}</em>
        </button>`).join("")}
    </div>`;
}

function renderAIRoster() {
  if (!game?.model) return;
  const model = game.model;
  elements.aiRoster.innerHTML = AI_META.map((meta) => {
    const seat = seatForPlayer(model, meta.id);
    const player = model.shoupai?.[seat];
    return `<div class="ai-row ${model.lunban === seat ? "thinking" : ""}">
      <span class="ai-avatar">${meta.code}</span>
      <div><strong>${PLAYER_NAMES[meta.id]}</strong><small>${meta.mode} · ${WIND_NAMES[seat] || "—"}家</small></div>
      <em>${player?.lizhi ? "立直" : model.lunban === seat ? "思考" : "监视"}</em>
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
      <span class="overline">MATCH COMPLETE</span><h2>半庄终局</h2>
      <div class="ranking-list">${order.map((id) => `<div class="${id === 0 ? "is-human" : ""}"><b>${finalResult.rank[id]}</b><span>${escapeHTML(finalResult.player[id])}</span><strong>${formatPoints(finalResult.defen[id])}</strong><em>${Number(finalResult.point[id]) >= 0 ? "+" : ""}${finalResult.point[id]} pt</em></div>`).join("")}</div>
      <button data-result-action="new">再来一场</button></div>`;
    return;
  }
  if (roundResult?.hule) {
    const hule = roundResult.hule;
    const winnerId = game.model.player_id[hule.l];
    elements.resultOverlay.hidden = false;
    elements.resultOverlay.innerHTML = `<div class="result-card">
      <span class="overline">HAND RESULT</span><h2>${escapeHTML(game.model.player[winnerId])} ${hule.baojia == null ? "自摸" : "荣和"}</h2>
      <div class="result-score"><b>${formatPoints(hule.defen || 0)}</b><span>点</span></div>
      <p>${hule.damanguan ? `${hule.damanguan} 倍役满` : `${hule.fu || 0} 符 ${hule.fanshu || 0} 番`}</p>
      ${yakuHTML(hule)}<small>下一局即将自动开始</small></div>`;
    return;
  }
  if (roundResult?.pingju) {
    elements.resultOverlay.hidden = false;
    elements.resultOverlay.innerHTML = `<div class="result-card"><span class="overline">HAND RESULT</span><h2>${escapeHTML(roundResult.pingju.name || "荒牌流局")}</h2><p>听牌罚符与连庄已按规则结算</p><small>下一局即将自动开始</small></div>`;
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
      render();
    },
    say(name, seat) {
      const id = game.model.player_id[seat];
      const labels = { zimo: "自摸", rong: "荣和", lizhi: "立直", chi: "吃", peng: "碰", gang: "杠" };
      eventHistory.unshift(`${game.model.player[id]} 宣言 ${labels[name] || name}`);
      renderEventLog();
    },
    summary(paipu) {
      finalResult = paipu;
      roundResult = null;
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

function scheduleAutoplay() {
  clearTimeout(autoplayTimer);
  if (!autoplay || !decision) return;
  const target = decision.createdAt;
  autoplayTimer = setTimeout(() => {
    if (!autoplay || decision?.createdAt !== target) return;
    const action = defaultAutoplayAction(decision);
    if (action) human.submit(action);
  }, 420);
}

function handleDecision(nextDecision) {
  decision = nextDecision;
  riichiMode = false;
  render();
  scheduleAutoplay();
}

function startNewGame() {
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

  human = new HumanPlayer(handleDecision);
  const players = [human, new MajiangAI(), new MajiangAI(), new MajiangAI()];
  game = new MLeagueGame(players, () => {}, createMLeagueRule(Majiang), "AKAGI ARENA · M.LEAGUE");
  game.model.player = [...PLAYER_NAMES];
  game.speed = Number(elements.speed.value);
  game.wait = 2600;
  game.view = gameView();
  game.kaiju();
  render();
}

function submitRecommended() {
  if (!decision || !["self-turn", "post-call"].includes(decision.kind)) return;
  human.submit({
    type: "discard",
    tile: decision.recommendation,
    riichi: riichiMode || decision.recommendedRiichi,
  });
}

elements.stage.addEventListener("click", (event) => {
  const tile = event.target.closest("[data-discard]");
  if (!tile || tile.disabled) return;
  human.submit({ type: "discard", tile: tile.dataset.discard, riichi: riichiMode });
});

elements.dock.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "riichi") {
    riichiMode = !riichiMode;
    renderDecisionDock();
  } else if (action === "recommend") submitRecommended();
  else if (action === "win") human.submit({ type: "win" });
  else if (action === "kan") human.submit({ type: "kan", meld: button.dataset.meld });
  else if (action === "call") human.submit({ type: "call", meld: button.dataset.meld });
  else if (action === "pass") human.submit({ type: "pass" });
});

elements.coach.addEventListener("click", (event) => {
  const button = event.target.closest("[data-coach-discard]");
  if (!button || !decision) return;
  human.submit({ type: "discard", tile: button.dataset.coachDiscard, riichi: riichiMode });
});

$("#newGameButton").addEventListener("click", () => {
  if (game && !window.confirm("结束当前半庄并重新开局？")) return;
  startNewGame();
});

elements.speed.addEventListener("change", () => {
  if (game) game.speed = Number(elements.speed.value);
});

elements.autoplay.addEventListener("change", () => {
  autoplay = elements.autoplay.checked;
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
startNewGame();
