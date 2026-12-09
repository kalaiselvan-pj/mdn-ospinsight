import fs from "fs";
const text = fs.readFileSync("data/web.js", "utf8");

function around(term, pad = 1200) {
  const index = text.indexOf(term);
  if (index < 0) {
    console.log("missing", term);
    return;
  }
  console.log("\n====", term, "====");
  console.log(text.slice(Math.max(0, index - 80), index + pad));
}

around("function ei(e,t)");
around("ei=function(e,t)");
around("async function ei(");
around("function ni(e,t)");
around("function Jr(e,t)");
around("function Ur(e,t)");
around("createXObject");
around("xType:\"room\"");
around("xType:'room'");
around("G.a.room");
around("room:\"room\"");
around("getNextName");
around("RM-");
around("FL-");
around("RK-");
around("EQ-");
around("EQP-");
