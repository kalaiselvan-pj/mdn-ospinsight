import fs from "fs";
const text = fs.readFileSync("data/osp-main.js", "utf8");

function around(term, before = 80, after = 3500, times = 2) {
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

around('property:"roomid",type:"text"', 200, 2500, 1);
around('property:"rackid",type:"text"', 200, 3500, 1);
around('property:"equipmentid",type:"text"', 200, 4000, 1);
around("GetPropertyFields:function(){return", 80, 4000, 3);
around('l("room"', 40, 2500, 1);
around('l("floor"', 40, 800, 1);
around('l("rack"', 40, 800, 1);
around('l("eqp"', 40, 800, 1);
around('l("eqpt"', 40, 400, 1);
around('l("rackt"', 40, 400, 1);
around("CreateEquipment(e),o.a.CreateRack", 400, 200, 1);
around("posReadOnly", 80, 400, 2);
around("locationXObject:", 40, 600, 1);
around("name:{property:\"name\"", 40, 400, 1);
around("manufacturer:", 40, 500, 2);
around("rackType:", 40, 800, 2);
around("equipmentType:", 40, 800, 2);
around("all.rackType", 40, 800, 2);
around("all.equipmentType", 40, 800, 2);
around("ToMaterialType", 40, 1500, 1);
