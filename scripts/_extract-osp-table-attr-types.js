import fs from "fs";

const files = [
  "data/web_webSettings.js",
  "data/vendors_web_webSettings.js",
  "data/osp-main.js",
  "data/web.js"
];

function around(src, name, term, before = 200, after = 2500, times = 4) {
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

for (const file of files) {
  if (!fs.existsSync(file)) {
    console.log("no file", file);
    continue;
  }
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file, src.length);
  for (const term of [
    "Table Attributes",
    "tableAttributes",
    "TableAttribute",
    "getTableAttributes",
    "xTypeList",
    "objectTypes",
    "xtypes:",
    "xTypes:",
    "\"Access Point\"",
    "text:\"Work Order\"",
    "text:\"Circuit\"",
    "text:\"Conduit\"",
    "text:\"Device\"",
    "text:\"Port\"",
    "text:\"Patch\"",
    "text:\"Strand\"",
    "xType:\"wo\"",
    "xType:\"ckt\"",
    "xType:\"cond\"",
    "xType:\"device\""
  ]) around(src, file, term, 80, 1800, 2);
}
