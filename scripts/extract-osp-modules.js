import fs from "fs";
const text = fs.readFileSync("data/web.js", "utf8");

function extractModule(id, after = 6000) {
  const markers = [
    `${id}:function(e,t,n)`,
    `${id}:function(e,t)`,
    `${id}:function(t,n,a)`,
  ];
  for (const marker of markers) {
    const index = text.indexOf(marker);
    if (index >= 0) {
      console.log("\n==== MODULE", id, "at", index, "====");
      console.log(text.slice(index, index + after));
      return;
    }
  }
  console.log("missing module", id);
}

function around(term, before = 80, after = 2500, times = 2) {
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

extractModule(245);
extractModule(246);
extractModule(247);
extractModule(248);
extractModule(244);
extractModule(249);

around("Ur=async function", 20, 2500);
around("createEquipment", 80, 1200);
around("equipmentType", 80, 1500, 3);
around("rackType", 80, 1500, 3);
around("createRoom", 40, 800);
around("/createRoom");
around("CreateRoom");
around("createFloor");
around("CreateFloor");
around("createRack");
around("CreateRack");
around("CreateEquipment");
around("getNextId");
around("nextName");
around("autoName");
around("prefix:\"RM\"");
around("\"RM-\"");
around("'RM-'");
around("RM-000");
