import fs from "fs";

const files = [
  "data/web_webSettings.js",
  "data/vendors_web_webSettings.js",
  "data/osp-main.js",
  "data/web.js"
];

const terms = [
  "Table Attribute",
  "OSPI Style",
  "Default Name",
  "Custom Style",
  "materialTypes",
  "sidebar",
  "nav-item",
  "fa-list",
  "fa-table",
  "fa-paint",
  "fa-palette",
  "fa-caret",
  "nodes:",
  "icon:",
  "img src=",
  "images/16x16",
  "w2ui",
  "w2sidebar"
];

for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file, src.length);
  for (const term of terms) {
    const index = src.indexOf(term);
    if (index >= 0) {
      console.log("HIT", JSON.stringify(term), index);
      if (["Table Attribute", "OSPI Style", "Default Name", "Custom Style", "nodes:", "w2sidebar", "sidebar"].includes(term)) {
        console.log(src.slice(Math.max(0, index - 180), index + 600));
        console.log("---");
      }
    }
  }
}

const main = fs.readFileSync("data/osp-main.js", "utf8");
const idx = main.indexOf("getTableAttribute");
console.log("\n==== getTableAttribute ====");
console.log(main.slice(idx - 400, idx + 800));
