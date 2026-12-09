import fs from "fs";
const text = fs.readFileSync("data/web.js", "utf8");

function around(term, pad = 1200, times = 3) {
  let index = 0;
  let count = 0;
  while ((index = text.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", term, count, "at", index, "====");
    console.log(text.slice(Math.max(0, index - 80), index + pad));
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
  console.log("COUNT", term, n);
}

["function Jr", "Jr=function", "async function Jr", "var Jr=", ",Jr=", "Jr=", "function ei", "ei=function", "var ei=", ",ei=", "function ni", "ni=function", "var ni=", ",ni=", "function Ur", "Ur=function", "var Ur=", ",Ur=", "getRackRoomInfo", "OpenIspView", "Create Room", "Create Floor", "Create Rack", "Create Equipment", "createFloor", "createRoom", "createRack", "createEquipment", "isNonSpatialXType", "floor:", "room:", "rack:", "eqp:"].forEach(count);

around("getRackRoomInfo");
around("OpenIspView");
around("Create Room");
around("Create Floor");
around("Create Rack");
around("Create Equipment");
around("isNonSpatialXType");
around("createFloor:");
around("createRoom:");
around("createRack:");
around("createEquipment:");
around("saveXObjectEx");
around("saveXObject:");
around("Ws/save");
around("/saveXObject");
around("GetXObject");
around("getXObject");
around("updateXObject");
around("insertXObject");
