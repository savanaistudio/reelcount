// Vendor-only tool: generate a license key. Keep LICENSE_SECRET private; never give this file to the client.
// Usage: LICENSE_SECRET=yoursecret node license-gen.js <domain|*> <YYYY-MM-DD> [plan]
const crypto = require('crypto');
const [d, e, plan = 'Standard'] = process.argv.slice(2);
if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(e || '')) { console.log('Usage: LICENSE_SECRET=... node license-gen.js kalodental.com 2027-12-31 Pro'); process.exit(1); }
const secret = process.env.LICENSE_SECRET || 'change-this-vendor-secret';
const payload = Buffer.from(JSON.stringify({ d: d.toLowerCase(), e, p: plan })).toString('base64url');
console.log('KALO-' + payload + '.' + crypto.createHmac('sha256', secret).update(payload).digest('base64url'));
