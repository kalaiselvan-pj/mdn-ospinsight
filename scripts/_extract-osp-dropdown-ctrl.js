import fs from "fs";

const src = fs.readFileSync("data/osp-main.js", "utf8");
const terms = [
  'dropdowns:{get',
  'DropdownsController',
  'dropdownscontroller',
  '/dropdowns',
  '/dropdownitems',
  'DefaultNames',
  'defaultnames',
  'objectname',
  'ObjectName',
  'namelength',
  'nameLength',
  'prefix',
  'getDefaultName',
  'defaultObject',
  'networkobject',
  'NetworkObject',
  'autonumber',
  'AutoNumber',
  'nameMask',
  'idlength'
];

for (const term of terms) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < 3) {
    console.log("\n====", term, count, "====");
    console.log(src.slice(Math.max(0, index - 250), index + 700));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

const web = fs.readFileSync("data/web.js", "utf8");
console.log("\n######## web.js prefix/default names");
for (const term of ["FDC-", "BDG-", "DB-", "defaultName", "DefaultName", "objectPrefix", "idPrefix", "nameprefix"]) {
  const i = web.indexOf(term);
  console.log(term, i);
  if (i >= 0) console.log(web.slice(Math.max(0, i - 100), i + 400));
}
