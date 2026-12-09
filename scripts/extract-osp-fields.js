import fs from "fs";

function aroundIn(file, term, before = 80, after = 2500, times = 2) {
  const text = fs.readFileSync(file, "utf8");
  let index = 0;
  let count = 0;
  while ((index = text.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", file, term, count, "at", index, "====");
    console.log(text.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", file, term);
}

function countIn(file, term) {
  const text = fs.readFileSync(file, "utf8");
  let n = 0;
  let i = 0;
  while ((i = text.indexOf(term, i)) >= 0) {
    n += 1;
    i += term.length;
  }
  console.log("COUNT", file, JSON.stringify(term), n);
}

const files = [
  "data/web.js",
  "data/vendors_web.js",
  "data/osp-main.js",
  "data/osp-vendors.js",
  "data/web_webSettings.js",
  "data/vendors_web_webSettings.js",
];

for (const file of files) {
  if (!fs.existsSync(file)) continue;
  countIn(file, "GetFieldsByXType");
  countIn(file, "n(245)");
  countIn(file, "roomcontroller");
  countIn(file, "floorcontroller");
  countIn(file, "equipment.create");
  countIn(file, "createFloor");
  countIn(file, "245:function");
}

aroundIn("data/osp-main.js", "vendors~web", 80, 600, 1);
aroundIn("data/web.js", "GetFieldsByXType", 40, 4000, 1);
aroundIn("data/vendors_web.js", "GetFieldsByXType", 40, 2000, 1);
aroundIn("data/vendors_web.js", "245:function", 20, 4000, 1);
aroundIn("data/web.js", "GetFieldsByXType:", 40, 4000, 1);
aroundIn("data/web.js", ".GetFieldsByXType", 40, 1500, 2);
aroundIn("data/web.js", "getDisplayName", 40, 2500, 1);
aroundIn("data/web.js", "getTableName", 40, 2500, 1);
aroundIn("data/web.js", "isNonSpatial", 40, 1500, 1);
aroundIn("data/web.js", "eqp:", 40, 500, 2);
aroundIn("data/web.js", "floor:", 40, 500, 2);
aroundIn("data/web.js", "rack:", 40, 500, 3);
aroundIn("data/web.js", "room:", 40, 500, 3);
aroundIn("data/web.js", "customercontroller", 40, 800, 1);
aroundIn("data/vendors_web.js", "/floor", 40, 800, 2);
aroundIn("data/vendors_web.js", "create:function(e,t", 40, 1200, 5);
