import { ribbon } from "../src/lib/ribbon.mjs";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const svgPath = fileURLToPath(new URL("./og-image.svg", import.meta.url));
const outPath = fileURLToPath(new URL("../public/og.png", import.meta.url));
const svg = Buffer.from(readFileSync(svgPath, "utf8").replace("<!-- flux ribbon -->",
  ribbon.map(({ d, opacity }) => `<path d="${d}" opacity="${opacity}"/>`).join("")
));
await sharp(svg, { density: 200 }).resize(1200, 630).png().toFile(outPath);
console.log("wrote", outPath);
