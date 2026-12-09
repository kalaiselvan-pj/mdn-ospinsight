import fs from "fs";
const text = fs.readFileSync("data/web.js", "utf8");

function around(term, pad = 900, times = 2) {
  let index = 0;
  let count = 0;
  while ((index = text.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", term, count, "====");
    console.log(text.slice(Math.max(0, index - 60), index + pad));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

around("Jr(e.xObject,t)");
around("ei(e.xObject,t)");
around("ni(e.xObject,t)");
around("Ur(e.xObject,t)");
around("xTypeToName");
around("floor:\"floor\"");
around("floor:'floor'");
around("G.a.floor");
around("createNewXObject");
around("insertXObject");
around("saveXObject");
around("/Ws/create");
around("createIsp");
around("IspEditor");
around("newXObject");
around("xType:G.a.room");
around("xType:G.a.floor");
around("xType:G.a.rack");
around("xType:G.a.eqp");
