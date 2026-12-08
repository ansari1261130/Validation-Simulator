'use strict';

module.exports = function singleFlight() {
  const pending = new Map();
  return (key, load) => {
    if (!pending.has(key)) {
      const request = Promise.resolve().then(load).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return pending.get(key);
  };
};
