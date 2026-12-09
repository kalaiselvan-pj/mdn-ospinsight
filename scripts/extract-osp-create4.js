import fs from "fs";
const text = fs.readFileSync("data/web.js", "utf8");

function around(term, before = 80, after = 3500, times = 1) {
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

around(",Jr=", 40, 4000);
around(",ei=", 40, 4000);
around(",ni=", 40, 4000);
around(",Ur=", 40, 4000);
around("floor:\"flr\"", 200, 800);
around("room:\"room\"", 200, 800);
around("rack:\"rack\"", 200, 800);
around("eqp:\"eqp\"", 200, 800);
around("floor:", 200, 400, 2);
around("isNonSpatialXType=function", 80, 1500);
around("isNonSpatialXType:", 80, 1500);
around("getDisplayName", 80, 2000, 1);
around("xTypeToName=function", 80, 2500);
around("xTypeToName:", 80, 2500);
around("Zr.a.create", 80, 1500);
around("openIspView", 80, 2000);
around("locationxobject", 80, 800, 3);
around("saveXObject=", 80, 2000);
around("saveXObject:", 80, 2000);
around(".saveXObject", 40, 600, 5);
around("getRackRoomInfo", 200, 1500);
