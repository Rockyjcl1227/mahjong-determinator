export async function cloud(request, db) {
  const path = new URL(request.url).pathname;
  const owner = request.headers.get("oai-authenticated-user-id");
  const json = (data,status=200) => Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
  if (path === "/api/me") return json({authenticated:!!owner, cloud:!!db});
  if (path !== "/api/session") return json({},404);
  if (!owner) return json({},401);
  if (!db) return json({},503);
  if (request.method === "GET") {
    const row = await db.prepare("SELECT payload FROM arena_saves WHERE owner=?").bind(owner).first();
    return json({session:row ? JSON.parse(row.payload) : null});
  }
  if (request.method !== "PUT" || request.headers.get("origin") !== new URL(request.url).origin
    || request.headers.get("content-type") !== "application/json") return json({},403);
  const session = await request.json().catch(()=>null);
  if (!session || session.version !== 2 || !Number.isInteger(session.seed) || !Array.isArray(session.actions)
    || session.actions.length > 2000 || !session.actions.every(a=>a && ["discard","call","pass","win","kan"].includes(a.type))) return json({},400);
  const payload = JSON.stringify(session);
  if (new TextEncoder().encode(payload).length > 1500000) return json({},413);
  await db.prepare("INSERT INTO arena_saves(owner,payload) VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET payload=excluded.payload").bind(owner,payload).run();
  return json({ok:true});
}
