import fs from "fs";

const src = fs.readFileSync("data/web_webSettings.js", "utf8");
const terms = [
  "themeDefaults",
  "fillColors",
  "borderPattern",
  "linePattern",
  "colorPicker",
  "dataset.color",
  "T_themePolygonStyles",
  "T_themeLineStyles",
  "T_themePointStyles",
  "setOspStyles",
  "getOspStyles",
  "render:",
  "OSPI",
  "mistyle",
  "#FF",
  "palette",
  "jscolor",
  "spectrum"
];

for (const term of terms) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < 2) {
    console.log("\n====", term, count, "====");
    console.log(src.slice(Math.max(0, index - 120), index + 1400));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

const colors = [...src.matchAll(/#[0-9A-Fa-f]{6,8}/g)].map((m) => m[0].toLowerCase());
const uniq = [...new Set(colors)];
console.log("\nHEX count", uniq.length);
console.log(uniq.join("\n"));
