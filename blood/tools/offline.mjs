// Preloaded into a server under measurement: only this machine is reachable.
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return real(input, init);
  return Promise.reject(new TypeError('offline'));
};
