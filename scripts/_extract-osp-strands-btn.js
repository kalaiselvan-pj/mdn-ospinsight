import fs from "fs";

const files = [
  "data/web_webSettings.js",
  "data/web.js",
  "data/osp-main.js",
  "data/osp-vendors.js"
].filter((path) => fs.existsSync(path));

function around(src, term, before = 80, after = 500, times = 3) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", term, count, "at", index, "====");
    console.log(src.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

for (const path of files) {
  const text = fs.readFileSync(path, "utf8");
  console.log("\n########", path, text.length);
  for (const term of [
    "text:\"Strands\"",
    "text:'Strands'",
    "\"Strands\"",
    "cmd:\"strands\"",
    "cmd:\"connectivity\"",
    "text:\"Connectivity\"",
    "Strand Editor",
    "PortsEditor",
    "htmlTemplate:\"ospCommon/ports",
    "htmlTemplate:\"ospCommon/strands",
    "MaterialsEditor",
    "materialEditor",
    "TypeEditor"
  ]) around(text, term, 70, 450, 2);
}
