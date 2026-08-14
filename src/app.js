import {
  SEAT_NAMES, dangerForTile, estimateThreat, eventLabel, inferredWaits, recommendations, replay,
} from "./analyzer.js";
import { SAMPLE_LOG } from "./sample-log.js";
import { TILE_CODES, doraFromMarker, normalizeTile, tileLabel } from "./tiles.js";

let events = [...SAMPLE_LOG];
let cursor = events.length - 1;
let timer = null;

const $ = (selector) => document.querySelector(selector);
const elements = {
  eventCounter: $("#eventCounter"), roundTitle: $("#roundTitle"), eventLabel: $("#eventLabel"),
  doraTiles: $("#doraTiles"), kyotaku: $("#kyotaku"), turnNumber: $("#turnNumber"),
  opponentGrid: $("#opponentGrid"), mahjongTable: $("#mahjongTable"),
  recommendationHero: $("#recommendationHero"), recommendationList: $("#recommendationList"),
  dangerMatrix: $("#dangerMatrix"), timeline: $("#timeline"), playButton: $("#playButton"),
  fileInput: $("#fileInput"), detailDialog: $("#detailDialog"), dialogTitle: $("#dialogTitle"),
  dialogContent: $("#dialogContent"), speedSelect: $("#speedSelect"),
};

function tileClass(tile) {
  const normalized = normalizeTile(tile);
  if (normalized.endsWith("m")) return "man";
  if (normalized.endsWith("p")) return "pin";
  if (normalized.endsWith("s")) return "sou";
  return "honor";
}

function tileHTML(tile, extra = "") {
  const normalized = normalizeTile(tile);
  return `<span class="tile ${tileClass(normalized)} ${extra}" title="${tileLabel(normalized)}"><b>${normalized}</b><small>${tileLabel(normalized)}</small></span>`;
}

function percentage(value) {
  return `${Math.round(value * 100)}%`;
}

function riskColor(score) {
  const hue = Math.max(0, 132 - score * 1.32);
  const light = 18 + score * 0.18;
  return `hsl(${hue} 72% ${light}%)`;
}

function renderOpponents(state) {
  const seatOrder = [3, 2, 1];
  elements.opponentGrid.innerHTML = seatOrder.map((index) => {
    const player = state.players[index];
    const threat = estimateThreat(state, index);
    const waits = inferredWaits(state, index, 4);
    return `
      <article class="panel opponent-card ${player.riichi ? "is-riichi" : ""}">
        <div class="opponent-topline">
          <div><span class="seat-code">P${index}</span><h3>${SEAT_NAMES[index]}</h3></div>
          <span class="threat-mode">${threat.mode}</span>
        </div>
        <div class="confidence-block">
          <div class="confidence-number">${percentage(threat.tenpai)}</div>
          <div><strong>推定听牌率</strong><span>${player.lastAction}</span></div>
        </div>
        <div class="meter"><i style="width:${percentage(threat.tenpai)}"></i></div>
        <div class="mini-stats">
          <div><span>攻击性</span><b>${percentage(threat.aggression)}</b></div>
          <div><span>估计番数</span><b>${threat.estimatedHan.toFixed(1)}</b></div>
          <div><span>手切率</span><b>${percentage(threat.tedashiRate)}</b></div>
        </div>
        <div class="wait-row"><span>高风险候选</span><div>${waits.map(({ tile, score }) => `<button class="wait-chip" data-player="${index}" data-tile="${tile}">${tile}<em>${score}</em></button>`).join("")}</div></div>
      </article>`;
  }).join("");
}

function riverHTML(player) {
  if (!player.discards.length) return `<span class="empty-river">尚无舍牌</span>`;
  return player.discards.map(({ tile, tsumogiri }, index) => tileHTML(tile, `${tsumogiri ? "is-tsumogiri" : "is-tedashi"} ${index + 1 === player.riichiTurn ? "is-riichi-tile" : ""}`)).join("");
}

function renderTable(state) {
  elements.mahjongTable.innerHTML = `
    <div class="river river-top"><label>对家 · ${state.players[2].score.toLocaleString()}</label><div>${riverHTML(state.players[2])}</div></div>
    <div class="river river-left"><label>上家 · ${state.players[3].score.toLocaleString()}</label><div>${riverHTML(state.players[3])}</div></div>
    <div class="table-center"><span>${state.bakaze === "E" ? "東" : state.bakaze}</span><b>${state.kyoku}</b><small>${state.honba} 本场</small></div>
    <div class="river river-right"><label>下家 · ${state.players[1].score.toLocaleString()}</label><div>${riverHTML(state.players[1])}</div></div>
    <div class="river river-bottom"><label>自家 · ${state.players[0].score.toLocaleString()}</label><div>${riverHTML(state.players[0])}</div></div>
    <div class="own-hand">${state.ownHand.map((tile) => tileHTML(tile, "hand-tile")).join("") || "<span>等待自己的手牌数据</span>"}</div>`;
}

function renderRecommendations(state) {
  const items = recommendations(state);
  if (!items.length) {
    elements.recommendationHero.innerHTML = `<div class="empty-state">当前不是自家舍牌决策点</div>`;
    elements.recommendationList.innerHTML = "";
    return;
  }
  const best = items[0];
  elements.recommendationHero.innerHTML = `
    <div class="recommendation-hero">
      ${tileHTML(best.tile, "hero-tile")}
      <div><span>首选舍牌</span><strong>${tileLabel(best.tile)}</strong><p>${best.shanten < 0 ? "已经和牌" : best.shanten === 0 ? "保持听牌" : `${best.shanten} 向听`} · ${best.ukeire} 枚有效牌</p></div>
      <div class="decision-score"><span>综合</span><b>${best.score}</b></div>
    </div>`;
  elements.recommendationList.innerHTML = items.slice(0, 5).map((item, rank) => `
    <button class="recommendation-row" data-recommendation="${item.tile}">
      <span class="rank">0${rank + 1}</span>${tileHTML(item.tile)}
      <span class="rec-shape"><b>${item.shanten} 向听</b><small>受入 ${item.ukeire}</small></span>
      <span class="risk-number ${item.risk >= 40 ? "hot" : ""}">${item.risk}<small>最大风险</small></span>
    </button>`).join("");
}

function renderMatrix(state) {
  const players = [3, 2, 1];
  elements.dangerMatrix.innerHTML = `
    <div class="matrix-corner">牌</div>${players.map((index) => `<div class="matrix-head">${SEAT_NAMES[index]}</div>`).join("")}<div class="matrix-head">最大</div>
    ${TILE_CODES.map((tile) => {
      const scores = players.map((index) => dangerForTile(state, index, tile).score);
      const max = Math.max(...scores);
      return `<div class="matrix-row-label">${tileHTML(tile)}</div>
        ${scores.map((score, idx) => `<button class="risk-cell" data-player="${players[idx]}" data-tile="${tile}" style="--risk:${score};background:${riskColor(score)}"><b>${score}</b></button>`).join("")}
        <div class="risk-cell max-risk" style="background:${riskColor(max)}"><b>${max}</b></div>`;
    }).join("")}`;
}

function showTileDetail(state, playerIndex, tile) {
  const result = dangerForTile(state, playerIndex, tile);
  elements.dialogTitle.innerHTML = `${tileHTML(tile)} 对 ${SEAT_NAMES[playerIndex]} 的危险度：${result.score}`;
  elements.dialogContent.innerHTML = `
    <div class="dialog-score" style="--score:${result.score}"><i></i><b>${result.score}/99</b></div>
    <ul>${result.reasons.map((reason) => `<li>${reason}</li>`).join("")}</ul>
    <p>该分数代表启发式相对风险，不是已经校准的真实放铳概率。</p>`;
  elements.detailDialog.showModal();
}

function render() {
  const state = replay(events, cursor);
  elements.eventCounter.textContent = `EVENT ${String(cursor + 1).padStart(2, "0")} / ${String(events.length).padStart(2, "0")}`;
  elements.roundTitle.textContent = `${state.bakaze === "E" ? "东" : state.bakaze}${state.kyoku}局 · ${state.honba} 本场`;
  elements.eventLabel.textContent = eventLabel(state.recentEvent);
  elements.doraTiles.innerHTML = state.doraMarkers.length ? state.doraMarkers.map((marker) => tileHTML(doraFromMarker(marker))).join("") : "—";
  elements.kyotaku.textContent = state.kyotaku;
  elements.turnNumber.textContent = Math.max(...state.players.map((player) => player.drawCount), 0);
  elements.timeline.max = Math.max(0, events.length - 1);
  elements.timeline.value = cursor;
  renderOpponents(state);
  renderTable(state);
  renderRecommendations(state);
  renderMatrix(state);

  document.querySelectorAll("[data-player][data-tile]").forEach((button) => {
    button.addEventListener("click", () => showTileDetail(state, Number(button.dataset.player), button.dataset.tile));
  });
}

function moveCursor(next) {
  cursor = Math.max(0, Math.min(events.length - 1, next));
  render();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  elements.playButton.textContent = "▶";
}

function togglePlay() {
  if (timer) {
    stop();
    return;
  }
  if (cursor >= events.length - 1) cursor = 0;
  elements.playButton.textContent = "Ⅱ";
  timer = setInterval(() => {
    if (cursor >= events.length - 1) stop();
    else moveCursor(cursor + 1);
  }, Number(elements.speedSelect.value));
}

function parseLog(text) {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("文件为空");
  if (trimmed.startsWith("[")) return JSON.parse(trimmed);
  return trimmed.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

$("#importButton").addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", async () => {
  const file = elements.fileInput.files[0];
  if (!file) return;
  try {
    const parsed = parseLog(await file.text());
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("未找到事件");
    stop();
    events = parsed;
    cursor = events.length - 1;
    render();
  } catch (error) {
    window.alert(`无法读取牌谱：${error.message}`);
  }
});

$("#firstButton").addEventListener("click", () => { stop(); moveCursor(0); });
$("#prevButton").addEventListener("click", () => { stop(); moveCursor(cursor - 1); });
$("#nextButton").addEventListener("click", () => { stop(); moveCursor(cursor + 1); });
$("#lastButton").addEventListener("click", () => { stop(); moveCursor(events.length - 1); });
elements.playButton.addEventListener("click", togglePlay);
elements.timeline.addEventListener("input", () => { stop(); moveCursor(Number(elements.timeline.value)); });
$("#exampleButton").addEventListener("click", () => { stop(); events = [...SAMPLE_LOG]; cursor = events.length - 1; render(); });
$("#dialogClose").addEventListener("click", () => elements.detailDialog.close());
elements.detailDialog.addEventListener("click", (event) => {
  if (event.target === elements.detailDialog) elements.detailDialog.close();
});

render();
