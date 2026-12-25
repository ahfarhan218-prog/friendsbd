// Edit Post text revert harness (user report 2026-12-25).
// Topic page polls every 8s -> new mainPost/thread objects -> the
// Topic Options Edit tab must not overwrite a typed draft.
// Run: node server/scripts/editPostTextRevert.harness.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const pane = fs.readFileSync(path.join(root, 'components/TopicOptionsPane.tsx'), 'utf8');
const page = fs.readFileSync(path.join(root, 'pages/TopicThreadDetails.tsx'), 'utf8');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; console.log('ok -', m); };

// Poll source exists (the overwrite trigger).
ok(/setInterval\(\(\) => loadData\(true\), 8000\)/.test(page), 'topic page polls every 8s');

// Simulated sync rule mirroring the component guard.
function makeField(initial) {
  let value = initial, dirty = false;
  return {
    type(v) { dirty = true; value = v; },
    poll(server) { if (!dirty) value = server; },
    save() { dirty = false; },
    get value() { return value; },
  };
}
const f = makeField('Q_T_E');
f.poll('Q_T_E'); ok(f.value === 'Q_T_E', 'untouched field syncs from poll');
f.type('Q_T_E edited');
f.poll('Q_T_E'); ok(f.value === 'Q_T_E edited', 'typed draft survives poll (no revert)');
f.poll('Q_T_E'); f.poll('Q_T_E');
ok(f.value === 'Q_T_E edited', 'draft survives repeated polls');
f.save(); f.poll('Q_T_E edited');
ok(f.value === 'Q_T_E edited', 'after save, poll syncs saved text');

// Wiring in the real component.
ok(pane.includes('if (mainPost && !contentDirtyRef.current) setEditedContent(mainPost.content);'),
  'content sync guarded by dirty ref');
ok(!/useEffect\(\(\) => \{\s*if \(mainPost\) setEditedContent/.test(pane),
  'old unconditional overwrite effect gone');
ok(pane.includes('onChange={e => { contentDirtyRef.current = true; setEditedContent(e.target.value); }}'),
  'textarea typing marks dirty');
ok(pane.includes('contentDirtyRef.current = true;\n    setEditedContent(newVal);'),
  'toolbar format marks dirty');
ok(pane.includes('await onUpdateMainPost(editedContent.trim());\n      contentDirtyRef.current = false;'),
  'save clears dirty');
ok(pane.includes('if (!titleDirtyRef.current) setEditedTitle') &&
   pane.includes('titleDirtyRef.current = true; setEditedTitle'),
  'title guarded the same way');
ok(pane.includes('if (!tagsDirtyRef.current) setEditedTags') &&
   pane.includes('tagsDirtyRef.current = true; setEditedTags'),
  'tags guarded the same way');
console.log(`\n${passed}/${passed} passed`);
