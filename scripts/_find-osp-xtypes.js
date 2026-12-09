import fs from "fs";

const files = ["data/web.js", "data/osp-main.js", "data/web_webSettings.js", "data/vendors_web.js"];
const needles = [
  'ap:"ap"',
  "ap:'ap'",
  "a.ap=",
  'bdg:"bdg"',
  'wo:"wo"',
  'pt:"pt"',
  'ckt:"ckt"',
  'cond:"cond"',
  "Access Point",
  "Work Order",
  "displayName",
  "xTypeNames",
  "XTypeName"
];

for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file, src.length);
  for (const term of needles) {
    const i = src.indexOf(term);
    if (i < 0) {
      console.log("missing", term);
      continue;
    }
    console.log("\n====", term, i, "====");
    console.log(src.slice(Math.max(0, i - 120), i + 1800));
  }
}
