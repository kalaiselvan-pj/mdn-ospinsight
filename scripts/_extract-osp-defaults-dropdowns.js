import fs from "fs";

const files = ["data/osp-main.js", "data/web.js", "data/web_webSettings.js"];
const terms = [
  "DEFAULT NETWORK OBJECT NAME",
  "Default Names",
  "defaultNames",
  "DefaultName",
  "networkObjectName",
  "objectNamePrefix",
  "namePrefix",
  "FDC-",
  "BDG-",
  "getDefaults",
  "/Ws/defaults",
  "Dropdowns",
  "dropdowns",
  "DropDown",
  "s1:",
  "saveDefaults",
  "getDropdown",
  "defaultObjectName",
  "autoname",
  "autoName",
  "prefixLength"
];

function around(src, name, term, before = 80, after = 1200, times = 2) {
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
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file, src.length);
  for (const term of terms) around(src, file, term, 60, 900, 2);
}
