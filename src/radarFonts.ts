import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
import path from "node:path";

const fonts = [
  ["inter", "Inter", "100 900"],
  ["space-grotesk", "Space Grotesk", "300 700"],
  ["jetbrains-mono", "JetBrains Mono", "100 800"],
] as const;

export function registerRadarFonts(app: FastifyInstance) {
  const css = fonts.map(([file, family, weights]) =>
    `@font-face{font-family:"${family}";font-style:normal;font-weight:${weights};font-display:swap;src:url("/radar-fonts/${file}.woff2") format("woff2")}`
  ).join("\n");
  app.get("/radar-fonts.css", async (_, reply) =>
    reply.type("text/css").header("Cache-Control", "public, max-age=86400").send(css));
  for (const [file] of fonts) {
    app.get("/radar-fonts/" + file + ".woff2", async (_, reply) => {
      const data = await readFile(path.resolve("assets/fonts", file + ".woff2"));
      return reply.type("font/woff2").header("Cache-Control", "public, max-age=86400").send(data);
    });
  }
}
