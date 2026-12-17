import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
if (!process.env.VERCEL) {
  await mkdir("dist/server", { recursive: true });
}
await build({
  entryPoints: ["src/game-app.js"],
  outfile: "dist/game-app.js",
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  define: { __COMPACT_TILES__: JSON.stringify(Boolean(process.env.VERCEL)) },
  sourcemap: true,
  legalComments: "eof",
});

const tileNames = (await readdir("public/tiles")).filter((name) => name.endsWith(".png"));
const [html, css, javascript, socialCard, tileEntries] = await Promise.all([
  readFile("index.html", "utf8"),
  readFile("styles.css", "utf8"),
  readFile("dist/game-app.js", "utf8"),
  readFile("public/og-v2.png"),
  Promise.all(tileNames.map(async (name) => [name, (await readFile(`public/tiles/${name}`)).toString("base64")])),
]);

const staticHtml = html
  .replaceAll("__SITE_ORIGIN__", process.env.VERCEL_PROJECT_PRODUCTION_URL ? "https://" + process.env.VERCEL_PROJECT_PRODUCTION_URL : "")
  .replace(/<div id="cloudControls".*?<\/div>/, "")
  .replace("<html ", '<html data-local-saves="true" ')
  .replace("./dist/game-app.js", "./game-app.js");
await Promise.all([
  writeFile("dist/index.html", staticHtml),
  writeFile("dist/styles.css", css),
  cp("LICENSE", "dist/LICENSE"),
  cp("THIRD_PARTY_NOTICES.md", "dist/THIRD_PARTY_NOTICES.md"),
  ...["majiang-ai", "majiang-core"].map(pkg => cp("node_modules/@kobalab/" + pkg + "/LICENSE", "dist/" + pkg + "-LICENSE.txt")),
  cp("public", "dist/public", { recursive: true }),
  cp("assets/compact", "dist/compact", {recursive:true}),
]);

const workerSource = `
${await readFile("src/cloud.js","utf8")}
const HTML = ${JSON.stringify(html)};
const CSS = ${JSON.stringify(css)};
const JAVASCRIPT = ${JSON.stringify(javascript.replace(/\n\/\/# sourceMappingURL=.*$/, ""))};
const SOCIAL_CARD = ${JSON.stringify(socialCard.toString("base64"))};
const TILE_ASSETS = ${JSON.stringify(Object.fromEntries(tileEntries))};

function response(request, body, contentType, cacheControl = "public, max-age=3600") {
  return new Response(request.method === "HEAD" ? null : body, {
    headers: {
      "content-type": contentType,
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    },
  });
}

function decodeBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return cloud(request,env.DB);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return response(request, HTML.replaceAll("__SITE_ORIGIN__", url.origin), "text/html; charset=utf-8", "no-cache");
    }
    if (url.pathname === "/styles.css") return response(request, CSS, "text/css; charset=utf-8");
    if (url.pathname === "/dist/game-app.js") return response(request, JAVASCRIPT, "text/javascript; charset=utf-8");
    if (url.pathname === "/public/og-v2.png") return response(request, decodeBase64(SOCIAL_CARD), "image/png", "public, max-age=86400");
    if (url.pathname.startsWith("/public/tiles/")) {
      const name = url.pathname.slice("/public/tiles/".length);
      if (TILE_ASSETS[name]) return response(request, decodeBase64(TILE_ASSETS[name]), "image/png", "public, max-age=604800, immutable");
    }
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};
`;

if (!process.env.VERCEL) {
  await writeFile("dist/server/index.js", workerSource);
}
