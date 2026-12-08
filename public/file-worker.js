'use strict';
importScripts('file-compare.js');
self.onmessage = ({ data }) => {
  try { self.postMessage({ result: FileCompare.compare(data.a, data.b, data.options) }); }
  catch (e) { self.postMessage({ error: e.message }); }
};
