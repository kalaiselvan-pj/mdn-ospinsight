import fs from "fs";

const files = fs.readdirSync("data").filter((name) => /\.(js|html)$/.test(name));
const terms = [
  "data-cmd=types",
  "data-cmd=\"types\"",
  "data-cmd=defaultTypes",
  "tableAttribute",
  "TableAttribute",
  "defaultNames",
  "Default Names",
  "ospStyles",
  "customStyles",
  "objectThemes",
  "data-cmd=dropdown",
  "T_settings",
  "settingsSidebar",
  "webSettings",
  "materialTypes",
  "getTableAttribute"
];

for (const file of files) {
  const src = fs.readFileSync(`data/${file}`, "utf8");
  for (const term of terms) {
    const index = src.indexOf(term);
    if (index >= 0) console.log("HIT", file, JSON.stringify(term), index);
  }
}

const web = fs.readFileSync("data/web.js", "utf8");
for (const term of [
  "data-cmd=objectThemes",
  "data-cmd=\"objectThemes\"",
  "defaultAttributes",
  "defaultTypes",
  "fieldNotes",
  "alarmViewer",
  "materialType",
  "T_networkSidebar",
  "T_sidebar",
  "images/16x16"
]) {
  let index = 0;
  let count = 0;
  while ((index = web.indexOf(term, index)) >= 0 && count < 2) {
    console.log("\n==== web.js", term, count, "====");
    console.log(web.slice(Math.max(0, index - 250), index + 700));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing web.js", term);
}
