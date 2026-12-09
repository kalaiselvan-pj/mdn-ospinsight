import fs from "fs";

const main = fs.readFileSync("data/osp-main.js", "utf8");
const web = fs.readFileSync("data/web.js", "utf8");
const settings = fs.readFileSync("data/web_webSettings.js", "utf8");

function around(src, name, term, before = 150, after = 1600, times = 4) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", name, term, count, "====");
    console.log(src.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", name, term);
}

for (const term of [
  "Table Attributes",
  "tableAttributeEditor",
  "TableAttributeEditor",
  "tableAttributeControl",
  "getTableAttributeDetailList",
  "changedList",
  "resetTableAttribute",
  "osp_dictionaryid",
  "customdropdownOnly",
  "highlight",
  "defaultvalue",
  "patternmessage"
]) {
  around(main, "main", term, 80, 700, 2);
  around(web, "web", term, 80, 700, 2);
  around(settings, "settings", term, 80, 700, 2);
}

// sidebar settings tree items
around(main, "main", "tableattributes", 80, 400, 3);
around(main, "main", "\"tableAttr", 80, 400, 3);
around(web, "web", "dataset.xType", 80, 500, 3);
around(web, "web", "objectDefaults", 80, 400, 2);
around(web, "web", "X.create({xType", 40, 400, 3);
