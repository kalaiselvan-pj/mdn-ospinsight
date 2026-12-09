import fs from "fs";

const src = fs.readFileSync("data/web_webSettings.js", "utf8");
const terms = [
  "Custom Style",
  "Custom Styles",
  "OSPI Style",
  "ospstyles",
  "getCustomStylesByType",
  "saveCustomStyles",
  "customStyle",
  "T_custom",
  "styleControl",
  "Styles",
  "ArcMap",
  "MapInfo",
  "render"
];

for (const term of terms) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < 2) {
    console.log("\n====", term, count, "at", index, "====");
    console.log(src.slice(Math.max(0, index - 180), index + 1400));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

const main = fs.readFileSync("data/osp-main.js", "utf8");
const idx = main.indexOf("setOspStyles");
console.log("\n==== callers around setOspStyles in main ====");
// find string "setOspStyles(" used as call not definition
let from = 0;
let n = 0;
while ((from = main.indexOf(".setOspStyles", from)) >= 0 && n < 5) {
  console.log(main.slice(from - 200, from + 400));
  from += 12;
  n += 1;
}
