// The hidden GNN magazine (js/ui/offair.js) shows every photo in assets/art/gnn/: a new photo has to be given a place in it.
module.exports = function (M, t) {
  const fs = require('fs'), path = require('path');
  const ROOT = path.resolve(__dirname, '../..'), src = fs.readFileSync(path.join(ROOT, 'js/ui/offair.js'), 'utf8');
  const MASK = 'gnn-idgaf-front';                                           // her hand and shoe tips alone, an overlay for gnn-idgaf
  t.test('every GNN photo is listed in the magazine and placed on a page', () => {
    const files = fs.readdirSync(path.join(ROOT, 'assets/art/gnn')).filter(f => /\.webp$/.test(f)).map(f => f.replace('.webp', '')).filter(f => f !== MASK).sort();
    const listed = (src.match(/^ {4}'((?:gnn|race)-[a-z-]+)': \[/gm) || []).map(s => s.split("'")[1]).sort();
    t.deep(listed, files, 'PHOTOS list vs assets/art/gnn');
    const lost = files.filter(f => { const face = f.match(/^gnn-anchor-(.+)$/); return src.indexOf(face ? "face('" + face[1] + "'" : "pic('" + f + "'") < 0; });
    t.deep(lost, [], 'photos on no page');
  });
};
