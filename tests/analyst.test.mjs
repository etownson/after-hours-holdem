import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  buildAnalystContext,
  buildChatRequestPayload,
  computePostflopPosition,
  computeSeatPositions,
  formatContextBriefing,
  generateOfflineAnalysis,
  parseStreamingContent,
  resolveMaxTokens,
} from '../src/ai/analyst.js';
import { TableHUD } from '../src/ai/hud.js';
import { createAppServer, normalizeOpenAIBaseUrl } from '../server.mjs';

function makeMockSnapshot() {
  // Mirrors the exact 6-max spot: Nadia on BTN (seat 4), Mikey B. on SB (seat 5, folded), Hero on BB (seat 0)
  return {
    handNumber: 4,
    inHand: true,
    street: 'preflop',
    maxSeats: 6,
    smallBlind: 10,
    bigBlind: 20,
    ante: 0,
    dealerSeat: 4,
    sbSeat: 5,
    bbSeat: 0,
    actionSeat: 0,
    currentBet: 143,
    minRaiseIncrement: 93,
    totalPot: 213,
    board: [],
    seats: [
      { id: 'hero', name: 'You', isHuman: true, inCurrentHand: true, folded: false, allIn: false, stack: 1604, streetBet: 50, holeCards: ['6s', '6d'] },
      { id: 'p1', name: 'Raj Patel', isHuman: false, inCurrentHand: true, folded: true, allIn: false, stack: 1490, streetBet: 0, holeCards: ['9c', '2h'] },
      { id: 'p2', name: 'Patty', isHuman: false, inCurrentHand: true, folded: true, allIn: false, stack: 1426, streetBet: 0, holeCards: ['Kd', '4s'] },
      { id: 'p3', name: 'Artie', isHuman: false, inCurrentHand: true, folded: true, allIn: false, stack: 1500, streetBet: 0, holeCards: ['Jc', '3d'] },
      { id: 'p4', name: 'Nadia', isHuman: false, inCurrentHand: true, folded: false, allIn: false, stack: 1327, streetBet: 143, holeCards: ['As', 'Ah'], archetypeId: 'nit' },
      { id: 'p5', name: 'Mikey B.', isHuman: false, inCurrentHand: true, folded: true, allIn: false, stack: 1440, streetBet: 20, holeCards: ['8h', '7c'] },
    ],
    actionLog: [
      { street: 'preflop', kind: 'blind', text: 'Mikey B. posts Small Blind 10' },
      { street: 'preflop', kind: 'blind', text: 'You posts Big Blind 20' },
      { street: 'preflop', kind: 'action', text: 'Nadia calls 20' },
      { street: 'preflop', kind: 'action', text: 'Mikey B. calls 10' },
      { street: 'preflop', kind: 'action', text: 'You raise to 50' },
      { street: 'preflop', kind: 'action', text: 'Nadia raises to 143' },
      { street: 'preflop', kind: 'action', text: 'Mikey B. folds' },
    ],
    handSummary: null,
  };
}

test('computeSeatPositions and computePostflopPosition detect BB vs BTN as OOP', () => {
  const snap = makeMockSnapshot();
  const posMap = computeSeatPositions(snap);
  assert.equal(posMap.get(4), 'BTN');
  assert.equal(posMap.get(5), 'SB');
  assert.equal(posMap.get(0), 'BB');
  assert.equal(posMap.get(1), 'UTG');
  assert.equal(posMap.get(2), 'HJ');
  assert.equal(posMap.get(3), 'CO');

  const pfPos = computePostflopPosition(snap, 0);
  assert.equal(pfPos.status, 'OOP');
  assert.deepEqual(pfPos.actingOrder, ['You', 'Nadia']);
  assert.deepEqual(pfPos.outOfPositionTo, ['Nadia']);
});

test('buildAnalystContext computes exact pot/implied odds and never leaks hidden villain cards', () => {
  const snap = makeMockSnapshot();
  const hud = new TableHUD();
  const ctx = buildAnalystContext({
    snapshot: snap,
    hud,
    event: { name: 'Kitchen Table Home Game' },
    legalActions: {
      canFold: true,
      canCheck: false,
      canBet: false,
      canRaise: true,
      callAmount: 93,
      minRaiseTo: 236,
      maxRaiseTo: 1654,
    },
    isCash: false,
    showArchetypeHints: true,
  });

  assert.equal(ctx.math.toCall, 93);
  assert.equal(ctx.math.potAfterCall, 306);
  assert.equal(ctx.math.potOddsPct, 30.4);
  assert.equal(ctx.math.effectiveStack, 1327);
  assert.equal(ctx.math.impliedOddsRatio, 14.3);
  assert.equal(ctx.hero.postflopPosition.status, 'OOP');

  const briefing = formatContextBriefing(ctx);
  assert.match(briefing, /30\.4%/);
  assert.match(briefing, /Out of Position/);
  // Must NOT leak Nadia's hidden A♠ A♥
  assert.equal(briefing.includes('A♠'), false);
  assert.equal(briefing.includes('A♥'), false);
  assert.equal(JSON.stringify(ctx).includes('As'), false);
});

test('generateOfflineAnalysis answers position and pot odds questions accurately', () => {
  const snap = makeMockSnapshot();
  const ctx = buildAnalystContext({
    snapshot: snap,
    hud: new TableHUD(),
    legalActions: { canFold: true, canCheck: false, canBet: false, canRaise: true, callAmount: 93, minRaiseTo: 236, maxRaiseTo: 1654 },
  });

  const posReply = generateOfflineAnalysis(ctx, 'explain how I am out of position');
  assert.match(posReply, /Out of Position/);
  assert.match(posReply, /You → Nadia/);

  const oddsReply = generateOfflineAnalysis(ctx, 'what are my pot odds?');
  assert.match(oddsReply, /30\.4%/);
  assert.match(oddsReply, /14\.3×/);
});

test('normalizeOpenAIBaseUrl handles localhost, LAN IP, OpenRouter, and rejects invalid protocols', () => {
  assert.equal(
    normalizeOpenAIBaseUrl('http://localhost:11434/v1/')?.baseUrl,
    'http://localhost:11434/v1'
  );
  assert.equal(
    normalizeOpenAIBaseUrl('http://192.168.1.50:1234/v1/chat/completions')?.baseUrl,
    'http://192.168.1.50:1234/v1'
  );
  assert.equal(
    normalizeOpenAIBaseUrl('https://openrouter.ai/api/v1')?.baseUrl,
    'https://openrouter.ai/api/v1'
  );
  assert.equal(normalizeOpenAIBaseUrl('file:///etc/passwd'), null);
  assert.equal(normalizeOpenAIBaseUrl(''), null);
});

test('server OpenAI proxy supports optional API key for models and chat completions', async (t) => {
  const seenHeaders = [];
  const mockOpenAI = http.createServer(async (req, res) => {
    seenHeaders.push({ url: req.url, auth: req.headers.authorization || null });
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'llama3.1:8b' }, { id: 'qwen2.5:14b' }] }));
      return;
    }
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'llama3.1:8b',
          choices: [{ message: { role: 'assistant', content: 'Call 93 to set-mine.' } }],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockOpenAI.listen(0, '127.0.0.1', resolve));
  const mockPort = mockOpenAI.address().port;
  t.after(() => mockOpenAI.close());

  const appServer = createAppServer();
  await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const appPort = appServer.address().port;
  t.after(() => appServer.close());

  const mockBaseUrl = `http://127.0.0.1:${mockPort}/v1`;

  // 1. Fetch models without API key (localhost/LAN)
  const modelsRes = await fetch(`http://127.0.0.1:${appPort}/api/analyst/models`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseUrl: mockBaseUrl, apiKey: '' }),
  });
  assert.equal(modelsRes.status, 200);
  const modelsJson = await modelsRes.json();
  assert.deepEqual(modelsJson.models, ['llama3.1:8b', 'qwen2.5:14b']);

  // 2. Chat without API key
  const chatNoKeyRes = await fetch(`http://127.0.0.1:${appPort}/api/analyst/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: mockBaseUrl,
      model: 'llama3.1:8b',
      apiKey: '',
      messages: [{ role: 'user', content: 'Analyze' }],
    }),
  });
  assert.equal(chatNoKeyRes.status, 200);
  const chatNoKeyJson = await chatNoKeyRes.json();
  assert.equal(chatNoKeyJson.reply, 'Call 93 to set-mine.');

  // 3. Chat with API key (e.g. OpenRouter)
  const chatWithKeyRes = await fetch(`http://127.0.0.1:${appPort}/api/analyst/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: mockBaseUrl,
      model: 'llama3.1:8b',
      apiKey: 'sk-or-test-key',
      messages: [{ role: 'user', content: 'Analyze' }],
    }),
  });
  assert.equal(chatWithKeyRes.status, 200);

  // Verify Authorization header was omitted when key was blank, and sent when provided
  assert.equal(seenHeaders[0].auth, null);
  assert.equal(seenHeaders[1].auth, null);
  assert.equal(seenHeaders[2].auth, 'Bearer sk-or-test-key');
});

test('parseStreamingContent strips thought/think blocks and detects active thinking', () => {
  assert.deepEqual(parseStreamingContent('<thought>checking pot odds...'), {
    visible: '',
    isThinking: true,
  });
  assert.deepEqual(parseStreamingContent('<thought>checking pot odds</thought>\n**Call** to set-mine.'), {
    visible: '**Call** to set-mine.',
    isThinking: false,
  });
  assert.deepEqual(parseStreamingContent('<think>hmm</think> Fold here.'), {
    visible: 'Fold here.',
    isThinking: false,
  });
});

test('resolveMaxTokens preserves 0 (Unlimited) and buildChatRequestPayload omits max_tokens when Unlimited', () => {
  assert.equal(resolveMaxTokens(0), 0);
  assert.equal(resolveMaxTokens('0'), 0);
  assert.equal(resolveMaxTokens(320), 320);
  assert.equal(resolveMaxTokens('900'), 900);
  assert.equal(resolveMaxTokens(undefined), 450);
  assert.equal(resolveMaxTokens(null), 450);
  assert.equal(resolveMaxTokens(''), 450);
  assert.equal(resolveMaxTokens(-10), 450);
  assert.equal(resolveMaxTokens('not-a-number'), 450);

  const unlimitedPayload = buildChatRequestPayload({
    model: 'google/gemma-4-26b-a4b-qat',
    messages: [{ role: 'user', content: 'Analyze' }],
    maxTokens: 0,
    stream: true,
  });
  assert.equal('max_tokens' in unlimitedPayload, false);

  const limitedPayload = buildChatRequestPayload({
    model: 'google/gemma-4-26b-a4b-qat',
    messages: [{ role: 'user', content: 'Analyze' }],
    maxTokens: 900,
    stream: true,
  });
  assert.equal(limitedPayload.max_tokens, 900);
});

test('server OpenAI proxy omits max_tokens when maxTokens is 0 (Unlimited) and forwards positive limits', async (t) => {
  const seenPayloads = [];
  const mockOpenAI = http.createServer(async (req, res) => {
    if (req.url === '/v1/chat/completions') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      seenPayloads.push(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(`data: ${JSON.stringify({ model: 'gemma-4', choices: [{ delta: { content: '**Call**' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockOpenAI.listen(0, '127.0.0.1', resolve));
  const mockPort = mockOpenAI.address().port;
  t.after(() => mockOpenAI.close());

  const appServer = createAppServer();
  await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const appPort = appServer.address().port;
  t.after(() => appServer.close());

  // Unlimited (maxTokens: 0)
  const unlimitedRes = await fetch(`http://127.0.0.1:${appPort}/api/analyst/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      model: 'gemma-4',
      apiKey: '',
      stream: true,
      maxTokens: 0,
      messages: [{ role: 'user', content: 'Analyze' }],
    }),
  });
  assert.equal(unlimitedRes.status, 200);
  await unlimitedRes.text();

  // Explicit limit (maxTokens: 900)
  const limitedRes = await fetch(`http://127.0.0.1:${appPort}/api/analyst/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      model: 'gemma-4',
      apiKey: '',
      stream: true,
      maxTokens: 900,
      messages: [{ role: 'user', content: 'Analyze' }],
    }),
  });
  assert.equal(limitedRes.status, 200);
  await limitedRes.text();

  assert.equal('max_tokens' in seenPayloads[0], false);
  assert.equal(seenPayloads[1].max_tokens, 900);
});

test('server OpenAI proxy streams SSE chunks live when stream: true', async (t) => {
  const mockOpenAI = http.createServer(async (req, res) => {
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(`data: ${JSON.stringify({ model: 'gemma-4', choices: [{ delta: { reasoning_content: 'analyzing...' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ model: 'gemma-4', choices: [{ delta: { content: '**Call** ' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ model: 'gemma-4', choices: [{ delta: { content: 'to set-mine.' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockOpenAI.listen(0, '127.0.0.1', resolve));
  const mockPort = mockOpenAI.address().port;
  t.after(() => mockOpenAI.close());

  const appServer = createAppServer();
  await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const appPort = appServer.address().port;
  t.after(() => appServer.close());

  const res = await fetch(`http://127.0.0.1:${appPort}/api/analyst/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      model: 'gemma-4',
      apiKey: '',
      stream: true,
      maxTokens: 320,
      messages: [{ role: 'user', content: 'Analyze' }],
    }),
  });

  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
  const sseText = await res.text();
  assert.match(sseText, /reasoning_content/);
  assert.match(sseText, /\*\*Call\*\* /);
  assert.match(sseText, /to set-mine\./);
  assert.match(sseText, /\[DONE\]/);
});
