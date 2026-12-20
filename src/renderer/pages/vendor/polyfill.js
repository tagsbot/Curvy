/* Map/WeakMap helpers used by recent pdf.js builds but missing in this Chromium. */
(function () {
  function addTo(proto) {
    if (!proto) return;
    if (typeof proto.getOrInsert !== 'function') {
      Object.defineProperty(proto, 'getOrInsert', {
        value: function (key, value) {
          if (!this.has(key)) this.set(key, value);
          return this.get(key);
        },
        writable: true, configurable: true
      });
    }
    if (typeof proto.getOrInsertComputed !== 'function') {
      Object.defineProperty(proto, 'getOrInsertComputed', {
        value: function (key, compute) {
          if (!this.has(key)) this.set(key, compute(key));
          return this.get(key);
        },
        writable: true, configurable: true
      });
    }
  }
  addTo(typeof Map !== 'undefined' && Map.prototype);
  addTo(typeof WeakMap !== 'undefined' && WeakMap.prototype);
})();
