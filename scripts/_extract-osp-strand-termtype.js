import fs from "fs";

const text = fs.readFileSync("data/web_webSettings.js", "utf8");

function around(term, before = 150, after = 900, times = 4) {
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

for (const term of [
  "InternalStrandsEditor",
  "StrandsEditor",
  "conntypez",
  "Term. Type",
  "text:\"Strands\"",
  "cmd:\"openStrands\"",
  "defaults.getS1",
  "Connector Type",
  "pigtail",
  "htmlTemplate:\"ospCommon/strands",
  "field:\"conntypez\"",
  "field:\"conntypea\"",
  "field:\"num\"",
  "Strand Type"
]) around(term);
