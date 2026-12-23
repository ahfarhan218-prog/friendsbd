// Color Ball live popup harness: same floating ball alert as Golden/Silver.
const fs = require('fs'); const path = require('path');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
const layout = read('components/Layout.tsx');
const game = read('services/gameService.ts');

ok('color active state exists', layout.includes('const [colorActive, setColorActive] = useState(false);'));
ok('initial active check includes color', layout.includes("setColorActive(gameService.checkActiveCoin('color'));"));
ok('spawn drop shows color popup', layout.includes("if (e.detail.type === 'color') setColorActive(true);"));
ok('claim hides color popup', layout.includes('const onClaimColor = () => setColorActive(false);') && layout.includes("window.addEventListener('color-claimed', onClaimColor);"));
ok('state sync hides/shows color popup', layout.includes("if (e.detail?.type === 'color') setColorActive(e.detail.active);"));
ok('listeners cleaned up', layout.includes("window.removeEventListener('color-claimed', onClaimColor);"));
ok('popup hidden on color page itself', layout.includes("colorActive && location.pathname !== '/colorball'"));
ok('popup links to color ball game', layout.includes('<Link to="/colorball" className="coin-alert-btn coin-color"'));
ok('same pop animation as gold/silver', layout.includes('key="color-anim" initial={{ scale: 0, x: 50 }} animate={{ scale: 1, x: 0 }} exit={{ scale: 0, x: 50 }}'));
ok('rainbow ball styling', layout.includes('.coin-color { background: conic-gradient('));
ok('accessible label', layout.includes('aria-label="Color Ball is live — grab it"'));
ok('single popup instance (no duplicate render)', (layout.match(/key="color-anim"/g) || []).length === 1);
ok('gold popup unchanged', layout.includes('key="gold-anim"') && layout.includes('className="coin-alert-btn coin-gold"'));
ok('silver popup unchanged', layout.includes('key="silver-anim"') && layout.includes('className="coin-alert-btn coin-silver"'));
ok('poll maps color_ball to color type', game.includes("gameId === 'golden_coin' ? 'gold' : gameId === 'silver_coin' ? 'silver' : 'color'"));
ok('poll dispatches color drop only on transition', game.includes('if (!wasActive && data.active)') && game.includes("new CustomEvent('coin-dropped', { detail: { type,"));
ok('poll dispatches color-claimed', game.includes(": 'color-claimed';"));
ok('claim logic untouched by popup', !layout.includes('claimColorBall'));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
