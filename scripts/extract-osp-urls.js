import fs from "fs";
const text = fs.readFileSync("data/web.js", "utf8");

function around(term, before = 120, after = 1800, times = 3) {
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

function count(term) {
  let n = 0;
  let i = 0;
  while ((i = text.indexOf(term, i)) >= 0) {
    n += 1;
    i += term.length;
  }
  console.log("COUNT", JSON.stringify(term), n);
}

[
  "roomcontroller",
  "floorcontroller",
  "rackcontroller",
  "equipmentcontroller",
  "ispcontroller",
  "/room",
  "/floor",
  "/rack",
  "/equipment",
  "OSPI_ENDPOINT",
  "httpWsAsync",
  "relatedEntity",
  "245:function",
  ",245:",
  "n(245)",
  "n(246)",
  "n(247)",
  "n(248)",
  "equipment.create",
  "openSelector",
  "rackType",
  "eqpt",
  "rckt",
].forEach(count);

around("roomcontroller");
around("floorcontroller");
around("rackcontroller");
around("equipmentcontroller");
around("ispcontroller");
around("n(245)");
around("n(246)");
around("n(247)");
around("n(248)");
around("OSPI_ENDPOINT");
around("equipment.create");
around("openSelector");
around("/roomcontroller");
around("/Isp");
around("IspWs");
around("getOSPDictionary");
around("xType:\"floor\"");
around("xType:\"flr\"");
around("\"flr\"");
around("floor:\"");
around("room:\"");
around("rack:\"");
around("eqp:\"");
