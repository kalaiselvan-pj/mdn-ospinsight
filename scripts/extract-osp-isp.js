import fs from "fs";

function around(file, term, pad = 500, times = 3) {
  const text = fs.readFileSync(file, "utf8");
  let index = 0;
  let count = 0;
  while ((index = text.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", file, term, count, "====");
    console.log(text.slice(Math.max(0, index - pad), index + pad));
    index += term.length;
    count += 1;
  }
}

around("data/osp-main.js", "createRoom", 400, 3);
around("data/osp-main.js", "Create Room", 250, 2);
around("data/web.js", "createRoom", 600, 2);
around("data/web.js", "createFloor", 600, 2);
around("data/web.js", "getRackRoomInfo", 400, 2);
around("data/web.js", "createEquipment", 500, 2);
