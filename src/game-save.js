export const SAVE_KEY = "akagi-arena:halfgame:v2";

function validAction(action) {
  return action && typeof action === "object"
    && ["discard", "win", "kan", "call", "pass"].includes(action.type);
}

export function createSession(seed, qijia, autoplay = false) {
  return {
    version: 2,
    policy: 2,
    seed: Number(seed) >>> 0,
    qijia: Number(qijia) & 3,
    actions: [],
    autoplay: Boolean(autoplay),
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function loadSession(storage, key = SAVE_KEY) {
  try {
    const session = JSON.parse(storage?.getItem(key) || "null");
    if (!session || session.version !== 2) return null;
    if (!Number.isInteger(session.seed) || !Number.isInteger(session.qijia)) return null;
    if (!Array.isArray(session.actions) || session.actions.length > 2000) return null;
    if (!session.actions.every(validAction)) return null;
    return {
      ...session,
      seed: session.seed >>> 0,
      qijia: session.qijia & 3,
      autoplay: Boolean(session.autoplay),
    };
  } catch {
    return null;
  }
}

export function persistSession(storage, session, key = SAVE_KEY) {
  if (!storage || !session) return;
  try {
    session.updatedAt = new Date().toISOString();
    storage.setItem(key, JSON.stringify(session));
  } catch {
    // The game remains playable when storage is unavailable (for example, strict privacy mode).
  }
}

export function recordAction(storage, session, action) {
  if (!validAction(action)) return false;
  session.actions.push(JSON.parse(JSON.stringify(action)));
  persistSession(storage, session);
  return true;
}

export function clearSession(storage) {
  try {
    storage?.removeItem(SAVE_KEY);
  } catch {
    // Ignore unavailable browser storage.
  }
}

// Only transfer replay inputs. Do not accept HTML, analysis or arbitrary metadata.
export function portableSave(data) {
  const invalid = () => { throw new Error("无法识别的半庄存档"); };
  if (data?.version !== 2 || ![1,2].includes(data.policy ?? 1)
      || !Number.isInteger(data.seed) || data.seed !== (data.seed >>> 0)
      || ![0,1,2,3].includes(data.qijia) || !Array.isArray(data.actions)
      || data.actions.length > 2000) invalid();
  const save = createSession(data.seed,data.qijia);
  save.policy = data.policy ?? 1;
  save.actions = data.actions.map(action => {
    if (!validAction(action)) invalid();
    const {type,tile,meld} = action;
    if (type === "discard") {
      if (typeof tile !== "string" || !/^(?:[mps][0-9]|z[1-7])_?$/.test(tile)) invalid();
      return {type,tile,riichi:action.riichi === true};
    }
    if (type === "call" || type === "kan") {
      if (typeof meld !== "string" || !/^[mpsz][0-9+=-]{3,5}$/.test(meld)) invalid();
      return {type,meld};
    }
    return {type};
  });
  return save;
}
