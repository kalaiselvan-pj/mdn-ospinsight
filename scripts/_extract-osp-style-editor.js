import fs from "fs";

const files = fs.readdirSync("data").filter((name) => /\.(js|html|json)$/.test(name));
const terms = [
  "T_styleEditorControl",
  "T_ospStyles",
  "T_ospStyle",
  "ospStyleControl",
  "OSPI Styles",
  "OSPI Style",
  "setOspStyles(",
  "getOspStyles(",
  "default style",
  "Use default style"
];

for (const file of files) {
  const src = fs.readFileSync(`data/${file}`, "utf8");
  for (const term of terms) {
    if (src.includes(term)) console.log("HIT", file, term, src.indexOf(term));
  }
}

const src = fs.readFileSync("data/web.js", "utf8");
const start = src.indexOf("T_styleEditorControl");
console.log("\n==== T_styleEditorControl around ====");
console.log(src.slice(Math.max(0, start - 200), start + 5000));

const idx = src.indexOf("saveStyle");
console.log("\n==== saveStyle around ====");
console.log(src.slice(Math.max(0, idx - 100), idx + 2500));
