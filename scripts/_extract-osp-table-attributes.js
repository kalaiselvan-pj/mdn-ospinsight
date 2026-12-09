import fs from "fs";

const files = {
  web: "data/web.js",
  main: "data/osp-main.js",
  settings: "data/web_webSettings.js",
  vweb: "data/vendors_web.js"
};

function around(text, term, before = 100, after = 800, times = 3) {
  let index = 0;
  let count = 0;
  while ((index = text.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", term, count, "====");
    console.log(text.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

for (const [name, path] of Object.entries(files)) {
  if (!fs.existsSync(path)) continue;
  const text = fs.readFileSync(path, "utf8");
  console.log("\n########", name, text.length);
  for (const term of [
    "Default Attribute Editor",
    "DefaultAttribute",
    "objectDefaults",
    "ObjectDefaults",
    "defaultable",
    "setDefaults",
    "saveDefaults",
    "Table Attributes",
    "tableAttributes",
    "Show More",
    "defaultAttributes",
    "Attribute Editor",
    "cmd:\"objectDefaults\"",
    "text:\"Attributes\""
  ]) around(text, term, 80, 700, 2);
}
