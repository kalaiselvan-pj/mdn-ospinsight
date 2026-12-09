import fs from "fs";

const files = {
  vset: "data/vendors_web_webSettings.js",
  settings: "data/web_webSettings.js",
  vweb: "data/vendors_web.js",
  web: "data/web.js"
};

function around(text, term, before = 80, after = 500, times = 3) {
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
    "text:\"Strands\"",
    "\"Strands\"",
    "text:\"Connectivity\"",
    "PON Splitter Type",
    "conntypez",
    "conntypea",
    "pigtail",
    "InternalStrands",
    "strandsEditor",
    "MaterialsGrid",
    "materialTypeGrid",
    "devicetype"
  ]) around(text, term, 70, 420, 2);
}
