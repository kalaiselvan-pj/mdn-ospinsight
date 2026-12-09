import fs from "fs";

const files = {
  main: fs.readFileSync("data/osp-main.js", "utf8"),
  settings: fs.readFileSync("data/web_webSettings.js", "utf8"),
  web: fs.readFileSync("data/web.js", "utf8")
};

function around(src, name, term, before = 100, after = 900, times = 3) {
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

for (const [name, text] of Object.entries(files)) {
  console.log("\n########", name);
  for (const term of [
    "saveTableAttributeDetailList",
    "resetTableAttributeDetailList",
    "getTableAttributeDetailList",
    "TableAttributes",
    "tableAttributesControl",
    "text:\"Visible\"",
    "text:\"Required\"",
    "text:\"Highlight\"",
    "text:\"Custom Dropdown\"",
    "field:\"visible\"",
    "field:\"required\"",
    "field:\"highlight\"",
    "field:\"customdropdown\"",
    "field:\"caption\"",
    "field:\"fieldname\"",
    "webSettings/table",
    "htmlTemplate:\"webSettings"
  ]) around(text, name, term, 80, 600, 2);
}
