const dns = require("node:dns");

let configured = false;

function preferIpv4ForSupabasePooler() {
  if (configured) return;
  configured = true;

  const originalLookup = dns.lookup;
  dns.lookup = function lookup(hostname, options, callback) {
    if (!/\.pooler\.supabase\.com$/i.test(String(hostname))) {
      return originalLookup.apply(this, arguments);
    }

    if (typeof options === "function") {
      return originalLookup.call(this, hostname, { family: 4 }, options);
    }
    if (typeof options === "number") {
      return originalLookup.call(this, hostname, options || 4, callback);
    }
    return originalLookup.call(
      this,
      hostname,
      { ...(options || {}), family: 4 },
      callback
    );
  };
}

module.exports = { preferIpv4ForSupabasePooler };
