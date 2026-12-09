import fs from "fs";

const web = fs.readFileSync("data/web.js", "utf8");
const terms = [
  "openSelector",
  "materialType",
  "Material Type",
  "materialsControl",
  "MaterialsControl",
  "selectDefaultType",
  "objectDefaults",
  "data-cmd=settings",
  "name=settings",
  "cmd=settings",
  "Access Point Type",
  "ToMaterialType"
];

for (const term of terms) {
  let i = 0;
  let n = 0;
  while ((i = web.indexOf(term, i)) >= 0 && n < 2) {
    console.log("\n====", term, n, i, "====");
    console.log(web.slice(Math.max(0, i - 90), i + 380));
    i += term.length;
    n += 1;
  }
  if (!n) console.log("missing", term);
}

const main = fs.readFileSync("data/osp-main.js", "utf8");
const t = "Materials";
let i = 0;
let n = 0;
while ((i = main.indexOf(t, i)) >= 0 && n < 4) {
  console.log("\nMAIN Materials", n, i);
  console.log(main.slice(Math.max(0, i - 60), i + 300));
  i += t.length;
  n += 1;
}
