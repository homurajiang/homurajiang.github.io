const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'tournament.html'), 'utf8');
const pageScript = fs.readFileSync(path.join(root, 'js', 'tournament-page.js'), 'utf8');

function test(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}`);
    throw err;
  }
}

test('exposes configurable singles and doubles controls', () => {
  assert.match(html, /data-format="singles"/);
  assert.match(html, /data-format="doubles"/);
  assert.match(html, /id="entry-count"[^>]*min="4"[^>]*max="32"/s);
  assert.match(html, /id="group-count"[^>]*min="2"[^>]*max="8"/s);
  assert.match(html, /id="qualifier-count"[^>]*min="1"[^>]*max="8"/s);
  assert.match(html, /id="handicap-enabled"/);
  assert.match(html, /id="handicap-per-female"[^>]*min="0"[^>]*max="10"/s);
  assert.match(html, /id="handicap-max"[^>]*min="0"[^>]*max="20"/s);
});

test('uses a responsive two-column sign sheet for groups and knockout rounds', () => {
  assert.match(html, /\.sheet-body\s*{[^}]*grid-template-columns:\s*minmax\(250px,\s*\.72fr\)\s*minmax\(0,\s*2\.1fr\)/s);
  assert.match(html, /\.group-overview-list\s*{[^}]*flex-direction:\s*column/s);
  assert.match(pageScript, /renderGroupOverview/);
  assert.match(pageScript, /renderBracketRound/);
});

test('keeps the knockout bracket usable on narrow screens', () => {
  assert.match(html, /\.bracket-canvas\s*{[^}]*overflow-x:\s*auto/s);
  assert.match(html, /\.bracket-rounds\s*{[^}]*min-width:\s*max\(760px/s);
  assert.match(html, /\.knockout-stage-panel\s*{[^}]*border-left:/s);
});

test('keeps score and standings controls responsive inside the sheet', () => {
  assert.match(html, /\.standings-wrap\s*{[^}]*overflow-x:\s*auto/s);
  assert.match(html, /\.standings-table\s*{[^}]*min-width:\s*520px/s);
  assert.match(html, /\.schedule-match\s*{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*max-content/s);
  assert.match(html, /@media \(max-width: 520px\)[\s\S]*?\.schedule-match\s*{[^}]*grid-template-columns:\s*1fr/s);
});

test('loads tournament behavior from a dedicated page module', () => {
  assert.match(html, /<script src="js\/tournament-core\.js\?v=[^"]+"><\/script>\s*<script src="js\/html2canvas\.min\.js"><\/script>\s*<script src="js\/tournament-page\.js\?v=[^"]+"><\/script>/s);
  assert.match(pageScript, /generateBalancedGroups/);
  assert.match(pageScript, /createProvisionalRankingLocks/);
  assert.match(pageScript, /createKnockout/);
  assert.match(pageScript, /drawBracketConnectors/);
  assert.match(pageScript, /saveBracketImage/);
  assert.match(html, /js\/html2canvas\.min\.js/);
  assert.match(html, /\.bracket-status-banner/);
});

test('keeps bracket dragging behind an explicit edit and save flow', () => {
  assert.match(pageScript, /function beginBracketEdit/);
  assert.match(pageScript, /function saveBracketEdit/);
  assert.match(pageScript, /swapBracketEditSlots/);
  assert.match(pageScript, /swapGroupEditEntries/);
  assert.match(pageScript, /groupEditDraft/);
  assert.match(pageScript, /hasRecordedScore/);
  assert.match(pageScript, /hasConfirmedRanking/);
  assert.match(pageScript, /bracket-save-edit-btn/);
  assert.match(pageScript, /editUnavailableReason/);
  assert.match(pageScript, /只有比赛创建者可以编辑签位/);
  assert.match(pageScript, /draggable="true"/);
  assert.match(html, /\.bracket-side\.is-swappable/);
  assert.match(html, /\.bracket-side\.is-drop-target/);
  assert.match(html, /\.group-member-list li\.is-group-swappable/);
});
