import { parseMissionText } from "../src/mission/codec";

const root = document.getElementById("root");
if (root) {
  const sample = parseMissionText('{"he":"שלום","en":"hello","difficulty":"easy","concept":false,"kind":"self"}');
  root.textContent = sample ? `Qovert mission engine ready: ${sample.en}` : "Qovert mission engine failed";
}
