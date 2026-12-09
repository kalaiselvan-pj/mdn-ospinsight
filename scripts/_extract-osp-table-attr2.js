import fs from "fs";

const files = {
  main: fs.readFileSync("data/osp-main.js", "utf8"),
  settings: fs.readFileSync("data/web_webSettings.js", "utf8"),
  web: fs.readFileSync("data/web.js", "utf8")
};

function around(text, term, before = 120, after = 1400, times = 3) {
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

console.log("######## main");
for (const term of [
  "tableAttributes",
  "getTableAttributeDetailList",
  "saveTableAttributeDetailList",
  "resetTableAttributeDetailList",
  "TableAttribute",
  "tableAttribute",
  "fieldorder",
  "customdropdown",
  "osp_dictionary"
]) around(files.main, term, 80, 900, 2);

console.log("\n######## settings");
for (const term of [
  "tableAttributes",
  "getTableAttribute",
  "Table Attribute",
  "fieldorder",
  "customdropdown",
  "caption",
  "visible",
  "required",
  "resetTable",
  "Save",
  "dictionary"
]) around(files.settings, term, 80, 900, 2);

console.log("\n######## web");
for (const term of [
  "getTableAttributeDetailList",
  "TableAttributeDetail",
  "tableAttributeControl",
  "htmlTemplate:\"webSettings",
  "fieldorder",
  "customdropdown"
]) around(files.web, term, 80, 800, 2);
