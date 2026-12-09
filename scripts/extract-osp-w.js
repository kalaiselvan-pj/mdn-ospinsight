import fs from "fs";
const text = fs.readFileSync("data/osp-main.js", "utf8");

function around(term, before = 80, after = 3000, times = 2) {
  let index = 0;
  let count = 0;
  while ((index = text.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", term, count, "at", index, "====");
    console.log(text.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

around("GetFieldsByXType:W", 2500, 200);
around("function W(e)", 40, 8000, 1);
around("W=function(e)", 40, 8000, 1);
around("case o.a.room", 80, 4000, 2);
around("case o.a.floor", 80, 4000, 2);
around("case o.a.rack", 80, 4000, 2);
around("case o.a.eqp", 80, 4000, 2);
around("GetPropertyEditorFields", 80, 2500, 8);
around("property:\"roomid\"", 80, 4000, 1);
around("property:\"floorid\"", 80, 2500, 2);
around("property:\"rackid\"", 80, 4000, 1);
around("property:\"equipmentid\"", 80, 4000, 1);
around("CreateRoom:", 80, 400, 1);
around("CreateEquipment:", 80, 400, 1);
around("CreateRack:", 80, 400, 1);
around("CreateFloor:", 80, 400, 1);
