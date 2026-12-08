'use strict';

module.exports = async function compareBatch(body, provider, onEvent = () => {}) {
  if (!body || !Array.isArray(body.pairs) || !body.pairs.length || body.pairs.length > 10 ||
      body.pairs.some((pair) => !pair || typeof pair.A !== 'string' || !pair.A || typeof pair.B !== 'string' || !pair.B))
    throw Object.assign(new Error('Select between 1 and 10 matched pairs with valid Source and Target IDs.'), { status: 400 });
  const results = new Array(body.pairs.length);
  let next = 0;
  async function worker() {
    while (next < body.pairs.length) {
      const index = next++, pair = body.pairs[index];
      onEvent({ type: 'started', ...pair });
      try {
        const documents = await Promise.allSettled([provider.read(body.A, pair.A), provider.read(body.B, pair.B)]);
        const failure = documents.find((document) => document.status === 'rejected');
        if (failure) throw failure.reason;
        const [a, b] = documents.map((document) => document.value);
        results[index] = { ...pair, status: provider.compare(a, b).status };
      } catch (e) {
        results[index] = { ...pair, status: 'error', error: e.message };
      }
      onEvent({ type: 'result', ...results[index] });
    }
  }
  await Promise.all([worker(), worker()]);
  return { results };
};
