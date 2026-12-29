export function listenForExpense(onResult, onError) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return onError("Browser ini belum mendukung input suara. Gunakan input manual.");
  const recognition = new SpeechRecognition();
  recognition.lang = "id-ID";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onresult = event => onResult(event.results[0][0].transcript);
  recognition.onerror = () => onError("Suara tidak terbaca. Coba lagi atau gunakan input manual.");
  recognition.start();
}
export function parseExpenseSpeech(text) {
  const normalized = text.toLowerCase();
  const match = normalized.match(/(?:rp\s*)?([0-9][0-9.,]*)\s*(ribu|rb|juta|jt)?/);
  if (!match) return { raw: text };
  let amount = Number(match[1].replace(/[.,]/g, ""));
  if (["ribu","rb"].includes(match[2])) amount *= 1000;
  if (["juta","jt"].includes(match[2])) amount *= 1000000;
  return { raw: text, amount };
}
