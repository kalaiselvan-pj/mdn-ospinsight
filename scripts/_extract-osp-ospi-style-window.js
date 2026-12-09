import fs from "fs";

const files = fs.readdirSync("data").filter((name) => /\.(js|html|json)$/.test(name));
const terms = [
  "OSPI Styles",
  "OSPI Style",
  "ospStyleControl",
  "OspStyleControl",
  "T_ospStyle",
  "T_styleEditor",
  "setOspStyles(",
  "htmlTemplate",
  "borderPattern",
  "linePattern",
  "Fill Color",
  "Line Color",
  "Border Color",
  "Symbol",
  "Style Type"
];

for (const file of files) {
  const src = fs.readFileSync(`data/${file}`, "utf8");
  for (const term of terms) {
    if (src.includes(term)) console.log("HIT", file, term, src.indexOf(term));
  }
}

const src = fs.readFileSync("data/web_webSettings.js", "utf8");
for (const term of ["setOspStyles", "getOspStyles", "ospstyles", "T_themePolygon", "T_themeLine", "T_themePoint", "widthInput", "pattern"]) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < 1) {
    console.log("\n==== web_webSettings", term, "====");
    console.log(src.slice(Math.max(0, index - 250), index + 1800));
    index += term.length;
    count += 1;
  }
}

const web = fs.readFileSync("data/web.js", "utf8");
const start = web.indexOf("T_styleEditorControl");
console.log("\n==== more style editor ====");
console.log(web.slice(start, start + 8000));
