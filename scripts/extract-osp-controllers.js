import fs from "fs";

function around(file, term, before = 150, after = 2500, times = 3) {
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

around("data/osp-main.js", "roomcontroller", 80, 2000, 2);
around("data/osp-main.js", "floorcontroller", 80, 2000, 2);
around("data/osp-main.js", "rackcontroller", 80, 2000, 2);
around("data/osp-main.js", "equipmentcontroller", 80, 2000, 2);
around("data/osp-main.js", "createFloor", 80, 1500, 3);
around("data/osp-main.js", "GetFieldsByXType", 80, 2000, 2);
around("data/web.js", "GetFieldsByXType=function", 40, 3000, 1);
around("data/web.js", "GetFieldsByXType:function", 40, 3000, 1);
around("data/web.js", "d(t,\"GetFieldsByXType\"", 40, 2000, 1);
around("data/web.js", "GetFieldsByXType", 200, 200, 2);

const vendors = fs.readFileSync("data/vendors_web.js", "utf8");
for (const id of [245, 246, 247, 248, 244, 243, 249, 250]) {
  const patterns = [`${id}:function(e,t,n)`, `${id}:function(t,n,a)`, `${id}:function(e,t)`, `${id}:function(`];
  let found = false;
  for (const p of patterns) {
    const i = vendors.indexOf(p);
    if (i >= 0) {
      console.log("vendors found", p, "at", i);
      console.log(vendors.slice(i, i + 800));
      found = true;
      break;
    }
  }
  if (!found) console.log("vendors missing module", id);
}

const web = fs.readFileSync("data/web.js", "utf8");
const i = web.indexOf("all.rack.shorthand");
console.log("\n==== rack shorthand ====");
console.log(web.slice(Math.max(0, i - 1500), i + 400));
