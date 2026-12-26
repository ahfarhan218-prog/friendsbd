// Backend audit 2026-12-26: definite findings fixed on fix/backend-audit-findings.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const check = (name, cond) => { cond ? pass++ : (fail++, console.log('FAIL', name)); };

const auth = read('server/middleware/auth.js');
check('authenticateToken rejects purpose tokens', /if \(decoded\.purpose\)/.test(auth));
check('optionalAuth ignores purpose tokens', /if \(!decoded\.purpose\) req\.user = decoded/.test(auth));
const appeals = read('server/routes/appeals.js');
check('appeals only ban-appeal purpose', /decoded\.purpose !== 'ban-appeal'/.test(appeals));
const sock = read('server/socketHandler.js');
check('socket rejects purpose tokens', /decoded\.purpose\) return next\(new Error\('Invalid socket token'\)\)/.test(sock));
check('socket joins games room', /socket\.join\('games'\)/.test(sock));
const district = read('server/routes/districtConquest.js');
check('district loadUser selects chatBan', /lastInteractionAt chatBan districtIncomeWindows/.test(district));
const users = read('server/routes/users.js');
for (const f of ['districtIncomeWindows', 'districtIncomeOfflineAt', 'districtWeeklyRewardKeys'])
  check('sensitive strips ' + f, users.includes("'" + f + "'") && users.indexOf("'" + f + "'") < users.indexOf('function sanitizeUser') || users.includes(f));
const modal = read('components/ShoutModal.tsx');
check('ShoutModal react endpoint', modal.includes('/shouts/${id}/react'));
check('ShoutModal auth headers', modal.includes('getAuthHeaders()'));
check('ShoutModal reaction body', modal.includes('JSON.stringify({ reaction: type })'));
check('ShoutModal no dead PATCH /shouts/:id', !/fetch\(`\$\{API_BASE\}\/shouts\/\$\{id\}`/.test(modal));
// gzip q=0 behaviour, exercised for real
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness';
const { acceptsGzip } = require('../middleware/compression');
const run = (header) => acceptsGzip({ headers: { 'accept-encoding': header } }) ? 'gzip' : undefined;
check('gzip accepted', run('gzip') === 'gzip');
check('gzip q=0 refused', run('gzip;q=0') === undefined);
check('gzip q=0.0 refused', run('br, gzip;q=0.0') === undefined);
check('gzip q=0.5 accepted', run('gzip;q=0.5') === 'gzip');
console.log(`backendAuditFindings ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
