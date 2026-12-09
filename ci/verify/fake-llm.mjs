// Stand-in for LM Studio's /v1/chat/completions, for ci/verify.sh only. Never reaches a real model.
// Behaviour is switched at run time by the scenario: POST /__mode {"mode": "error"|"hang"|"invent"|"grounded"}.
//   error    HTTP 500 on every call
//   hang     never answers (the API's budget must cut it)
//   invent   first turn calls get_price(FPT), then writes a price that no tool returned
//   grounded first turn calls get_price(FPT), then repeats the close price the tool returned
// GET /__stats gives the number of completion calls per mode (metadata only; prompts are never stored or logged).
import { createServer } from 'node:http';

const port = Number(process.argv[2]);
if (!port) throw new Error('usage: node fake-llm.mjs <port>');
const INVENTED_PRICE = '99.999'; // the scenario checks this figure never reaches the user
let mode = 'error';
const calls = {};

const readBody = (req) => new Promise((resolve) => { let data = ''; req.on('data', (c) => { data += c; }); req.on('end', () => resolve(data)); });
const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const message = (msg, finish = 'stop') => ({ choices: [{ message: { role: 'assistant', ...msg }, finish_reason: finish }] });

createServer(async (req, res) => {
  const body = await readBody(req);
  if (req.method === 'POST' && req.url === '/__mode') { mode = JSON.parse(body).mode; return send(res, 200, { mode }); }
  if (req.method === 'GET' && req.url === '/__stats') return send(res, 200, { mode, calls });
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return send(res, 404, { error: 'not found' });
  calls[mode] = (calls[mode] ?? 0) + 1;
  if (mode === 'error') return send(res, 500, { error: 'fake failure' });
  if (mode === 'hang') return; // left open on purpose; the client aborts it
  const thread = JSON.parse(body).messages;
  const toolResult = thread.findLast((m) => m.role === 'tool');
  if (!toolResult) {
    return send(res, 200, message({ content: '', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'get_price', arguments: '{"symbol":"FPT"}' } }] }, 'tool_calls'));
  }
  if (mode === 'invent') return send(res, 200, message({ content: `Giá FPT hiện là ${INVENTED_PRICE} đ.` }));
  // grounded: the first "đóng cửa N đ" of the tool's own text.
  const close = JSON.parse(toolResult.content).content.match(/đóng cửa ([\d.]+) đ/)?.[1];
  return send(res, 200, message({ content: close ? `Theo dữ liệu hệ thống, FPT đóng cửa ${close} đ.` : 'Chưa có dữ liệu.' }));
}).listen(port, '127.0.0.1', () => console.error(`fake-llm listening on 127.0.0.1:${port}`));
