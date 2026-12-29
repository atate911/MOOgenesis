// OFF AIR: a hidden magazine about the GNN presenter, with every photo of her in the game (an easter egg; nothing in the UI mentions it).
//   MOO.UI.offAir() -> Promise resolved when it is closed.
// Two ways in, both in gnn.js: five quick taps on the GNN globe during a broadcast, or typing "off air" (or "veyl") in the news archive's
// search box (the way in on phones, which never see the studio). The photos load only once it is open, each as its spread comes near.
// Keys: Left / Right, Page Up / Down, Home / End turn the page; Enter / click on a photo shows it whole; Esc or right-click closes.
// Its own <style>, not UI.css: the v2 theme's retint would turn the paper and the brass to steel.
// tools/rules/95-offair.test.js checks that every photo in assets/art/gnn/ is in the PHOTOS list and on a page.
(function (M) {
  'use strict';
  const UI = M.UI, doc = document, DIR = 'assets/art/gnn/';

  // file -> [description, object-position when a layout crops it]
  const PHOTOS = {
    'gnn-desk-dress': ['The presenter at the desk, hands folded', '50% 100%'],
    'gnn-open-wide': ['The presenter at her desk, seen from across the studio', '55% 50%'],
    'gnn-anchor-neutral': ['Neutral', '50% 0'],
    'gnn-anchor-encouraging': ['Encouraging', '51% 0'],
    'gnn-anchor-wry': ['Wry', '50% 0'],
    'gnn-anchor-presenting': ['Presenting', '90% 0'],
    'gnn-anchor-serious': ['Serious', '50% 0'],
    'gnn-anchor-urgent': ['Urgent', '50% 0'],
    'gnn-anchor-breaking': ['Breaking', '50% 0'],
    'gnn-open-backstage-rear': ['The studio from the lighting gantry, the presenter crossing to the desk', '42% 50%'],
    'gnn-open-backstage-window': ['Reading the running order by the window', '20% 40%'],
    'gnn-open-backstage-notes': ['A last look at the notes, one hand on the desk', '62% 20%'],
    'gnn-open-backstage-script': ['Writing at the desk before the broadcast', '55% 20%'],
    'gnn-open-stool': ['On the stool beside the desk, in the jacket', '34% 50%'],
    'gnn-open-behind': ['Behind the desk, script in hand', '64% 20%'],
    'gnn-open-ready': ['Ready to go on air, in the dress', '76% 30%'],
    'gnn-open-script': ['Marking the script', '45% 25%'],
    'gnn-open-handoff': ['Handing over to the video wall', '40% 50%'],
    'gnn-open-cue': ['Waiting for the cue beside the camera', '76% 50%'],
    'gnn-open-window': ['Reading in front of the station window', '29% 50%'],
    'gnn-open-desk-cue': ['At the desk, watching the floor camera', '22% 60%'],
    'gnn-open-bend-front': ['Correcting the script, pen in hand', '45% 40%'],
    'gnn-open-bend-side': ['Corrections, seen past the studio camera', '40% 40%'],
    'gnn-open-bend-back': ['Corrections, from the studio floor', '45% 40%'],
    'gnn-open-desk-wide': ['The whole set, the presenter at its centre', '55% 60%'],
    'gnn-open-desk-notes': ['The set from the side aisle', '65% 45%'],
    'race-neutral-gnn-studio-background': ['The studio, empty', '50% 50%'],
    'gnn-open-offair-leather': ['Between takes, feet on the desk', '50% 50%'],
    'gnn-open-offair': ['Between takes, feet on the desk, the other way round', '50% 50%'],
    'gnn-idgaf': ['Feet up in front of the big screen', '50% 50%'],
  };
  const ORDER = Object.keys(PHOTOS);

  const pic = (id, cls) => '<button type="button" class="oa-f ' + (cls || '') + '" data-photo="' + id + '" aria-label="View photo: ' + PHOTOS[id][0] + '">' +
    '<img src="' + DIR + id + '.webp" alt="" loading="lazy" decoding="async" draggable="false" style="object-position:' + PHOTOS[id][1] + '"></button>';
  const page = (cls, title, html) => '<section class="oa-p ' + cls + '" aria-label="' + title + '">' + html + '</section>';
  const face = (k, when) => '<div class="oa-face oa-face-' + k + '">' + pic('gnn-anchor-' + k) + '<h3>' + PHOTOS['gnn-anchor-' + k][0] + '</h3><p>' + when + '</p></div>';

  const CONTENTS = [[3, 'Seven faces', 'All of them know you’re looking'], [4, 'Call time', 'Backless, before breakfast'], [5, 'The interview', 'We forgot most of our questions'],
    [6, 'The dress', 'Good news, bare shoulders'], [7, 'The jacket', 'Bad news, buttoned up. Barely helps'], [8, 'Red pen', 'An editor at full stretch'], [9, 'The set', 'There is also a studio, apparently'], [10, 'Between takes', 'Leather, legs and a live camera']];

  const PAGES = [
    page('oa-cover', 'Cover', '<div class="oa-sheet"><div class="oa-mast">Off Air</div><div class="oa-strap"><span>The GNN viewers’ quarterly</span><span>Not for broadcast</span></div>' +
      pic('gnn-desk-dress', 'oa-cut') +
      '<ul class="oa-lines"><li><b>Seven faces</b>All of them know you’re looking</li><li><b>Those shoulders</b>A galaxy responds</li><li><b>Red pen</b>She likes it shorter</li></ul>' +
      '<div class="oa-desk"><b>Come for the headlines</b><span>stay for the neckline</span></div></div>'),

    page('oa-toc oa-paper', 'Contents', pic('gnn-open-wide', 'oa-a') + '<div class="oa-t"><h2>In this issue</h2><ol>' +
      CONTENTS.map(c => '<li><button type="button" data-go="' + (c[0] - 1) + '"><i>' + c[0] + '</i><span><b>' + c[1] + '</b>' + c[2] + '</span></button></li>').join('') +
      '</ol><p class="oa-note">Well, well. Look who went poking around in the archive. Ten empires agree on nothing except her, and we have the viewing figures for the bulletins with no news in them. She has seen every page of this and asked for one change: more legs.</p></div>'),

    page('oa-faces oa-paper', 'Seven faces', '<header><h2>Seven faces</h2><p>The Veyl are a quiet people of scholars and archivists, famed for their restraint. Then there is this one. She can say “grain tariffs” and four admirals have to sit down.</p></header><div class="oa-row">' +
      face('neutral', 'Resting bombshell face. Nothing neutral about it.') + face('encouraging', 'You founded a colony? Oh, <em>well done</em>, you.') + face('wry', 'She knows what you did. She rather liked it.') +
      face('presenting', 'The rankings are over there. Nobody has ever looked over there.') + face('serious', 'Your fleet is gone. She could hold you. She won’t.') + face('urgent', 'Something enormous is approaching. Do sit up.') + face('breaking', 'She leans in. The galaxy leans in back.') + '</div>'),

    page('oa-call', 'Call time', pic('gnn-open-backstage-rear', 'oa-a') + '<div class="oa-t"><h2>Call time</h2><p>The dress has no back. Wardrobe says it was delivered that way. Wardrobe has been given a raise.</p></div>' +
      pic('gnn-open-backstage-window', 'oa-b') + pic('gnn-open-backstage-notes', 'oa-c') + pic('gnn-open-backstage-script', 'oa-d')),

    page('oa-talk oa-paper', 'The interview', pic('gnn-open-stool', 'oa-a') + '<div class="oa-t"><h2>“My eyes are up here. Take your time.”</h2><dl>' +
      '<dt>Do you know the effect you have?</dt><dd>I have a mirror, darling, and the ratings. They agree.</dd>' +
      '<dt>Is the stool strictly necessary?</dt><dd>The stool is for the legs. The legs are for the ratings. Do keep up.</dd>' +
      '<dt>Does it distract from the news?</dt><dd>I once announced a supernova and got nine thousand letters about my shoes.</dd>' +
      '<dt>Has an emperor ever made a pass at you?</dt><dd>Six. One sent a moon. I kept the moon.</dd>' +
      '<dt>Are you seeing anyone?</dt><dd>Everyone, dear. Every evening, in ten languages.</dd></dl></div>' + pic('gnn-open-behind', 'oa-b')),

    page('oa-dress', 'The dress', pic('gnn-open-ready', 'oa-a') + '<div class="oa-t"><h2>The dress</h2><p>It comes out for good news: a colony, a discovery, a census. It is held up by brass trim, engineering and sheer nerve. Census viewing is up four hundred per cent.</p></div>' +
      pic('gnn-open-script', 'oa-b') + pic('gnn-open-handoff', 'oa-c')),

    page('oa-jacket oa-paper', 'The jacket', pic('gnn-open-cue', 'oa-a') + pic('gnn-open-window', 'oa-b') + '<div class="oa-t"><h2>The jacket</h2><p>War, plague, a lost fleet: she covers up, out of respect. Collar to the chin, buttoned to the throat, and a hemline that never got the memo.</p><p>The network calls it sombre. The letters page calls it “somehow worse”.</p></div>' +
      pic('gnn-open-desk-cue', 'oa-c')),

    page('oa-pen oa-paper', 'Red pen', pic('gnn-open-bend-front', 'oa-a') + '<div class="oa-t"><h2>Red pen</h2><p>There is a chair. There has always been a chair. She says she edits better like this, and three camera crews have volunteered to check.</p>' +
      '<blockquote>“<del>In what observers are describing as an unprecedented development,</del> the <del>glorious and undefeated</del> Third Fleet <del>has strategically repositioned</del> <ins>is gone</ins>.”</blockquote></div>' +
      pic('gnn-open-bend-side', 'oa-b') + pic('gnn-open-bend-back', 'oa-c')),

    page('oa-set', 'The set', pic('gnn-open-desk-wide', 'oa-a') + '<div class="oa-t"><h2>The set</h2><p>A glass desk, a planet, the finest studio in known space. You are squinting at the tiny figure in the middle. We know.</p></div>' +
      pic('gnn-open-desk-notes', 'oa-b') + pic('race-neutral-gnn-studio-background', 'oa-c')),

    page('oa-takes', 'Between takes', '<h2>Between takes</h2>' + pic('gnn-open-offair-leather', 'oa-a') + pic('gnn-open-offair', 'oa-b') +
      '<p>About one bulletin in a hundred, the control room cuts to the desk a few seconds early. The director calls it a timing fault. She calls it Tuesday, and has never once hurried to put her feet down.</p>'),

    page('oa-back', 'Back cover', '<div class="oa-screen">' + pic('gnn-idgaf') + '<div class="oa-t"><h2>That’s the news.</h2><p>You’ve seen everything we’re allowed to print. She’d say she’s blushing, but it isn’t her colour.</p><button type="button" class="oa-btn" data-close>Compose yourself</button></div></div>'),
  ];

  const CSS = `
  .oa { --ink:#2b1730; --paper:#d9dae4; --brass:#d9a55c; --night:#080b18; --violet:#40234c; --red:#c2203a;
    --v:min(1vw, 1.7vh); --disp:"Bodoni Moda","Bodoni 72",Didot,"Marcellus",Georgia,serif; --text:"IBM Plex Sans Condensed","Arial Narrow",sans-serif;
    position:fixed; inset:0; z-index:400; background:var(--night); color:#e9e8f0; font:400 max(14px, calc(var(--v)*1.35))/1.5 var(--text); animation:oa-in .45s ease both; user-select:none; -webkit-user-select:none; }
  @keyframes oa-in { from { opacity:0; } }
  .oa *, .oa *::before { box-sizing:border-box; }
  .oa button { font:inherit; color:inherit; background:none; border:0; padding:0; margin:0; cursor:pointer; text-align:inherit; border-radius:0; }
  .oa :focus-visible { outline:2px solid var(--brass); outline-offset:-3px; }
  .oa h2, .oa h3, .oa p, .oa ol, .oa ul, .oa dl, .oa dd, .oa blockquote { margin:0; padding:0; list-style:none; }
  .oa h2 { font:500 calc(var(--v)*6)/.98 var(--disp); letter-spacing:-.02em; color:inherit; text-transform:none; text-shadow:none; text-wrap:balance; }
  html .oa.oa :is(h2, h3) { color:inherit; background:none; font-weight:500; letter-spacing:-.015em; -webkit-text-fill-color:currentColor; text-shadow:none; filter:none; }   /* the theme's gilt headings stop at the cover */
  .oa em { font-style:italic; }
  .oa p { max-width:38em; text-wrap:pretty; }
  .oa-reel { position:absolute; inset:0; display:flex; overflow-x:auto; overflow-y:hidden; scroll-snap-type:x mandatory; scrollbar-width:none; overscroll-behavior:contain; }
  .oa-reel::-webkit-scrollbar { display:none; }
  .oa-p { flex:0 0 100%; height:100%; scroll-snap-align:start; scroll-snap-stop:always; position:relative; display:grid; overflow:hidden auto; background:var(--night); scrollbar-width:none; }
  .oa-paper { background:var(--paper); color:var(--ink); }
  .oa .oa-f { display:block; position:relative; overflow:hidden; min-width:0; min-height:0; width:100%; height:100%; cursor:zoom-in; }
  .oa-f img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:block; }
  .oa-t { min-width:0; position:relative; z-index:1; } .oa .oa-t > * + * { margin-top:1em; }
  .oa-a { grid-area:a; } .oa-b { grid-area:b; } .oa-c { grid-area:c; } .oa-d { grid-area:d; } .oa-t { grid-area:t; }

  .oa-cover { place-items:center; background:#05060d; }
  .oa-sheet { --s:min(100vh, 133vw); position:relative; height:var(--s); width:calc(var(--s)*.75); max-width:100%; overflow:hidden; background:radial-gradient(ellipse at 50% 38%, #8f86a8, #54406b 48%, #24132f); }
  .oa-mast { position:absolute; top:5%; left:0; right:0; text-align:center; white-space:nowrap; font:500 calc(var(--s)*.197)/.9 var(--disp); letter-spacing:-.045em; color:#ece9f2; }
  .oa-strap { position:absolute; top:2.2%; left:4%; right:4%; display:flex; justify-content:space-between; font-size:calc(var(--s)*.017); }
  .oa .oa-cut { position:absolute; left:-3%; width:106%; height:auto; aspect-ratio:1; bottom:7.5%; } .oa-cut img { object-fit:contain; }
  .oa-lines { position:absolute; left:4%; right:4%; top:28%; pointer-events:none; font-size:calc(var(--s)*.0185); line-height:1.3; }
  .oa-lines li { width:27%; } .oa-lines li + li { margin-top:1.3em; } .oa-lines li:nth-child(2) { margin-left:auto; text-align:right; margin-top:-3em; }
  .oa-lines b { display:block; font:500 1.7em/1.05 var(--disp); color:#fff; }
  .oa-desk { position:absolute; inset:auto 0 0; height:13%; padding:0 4%; display:flex; flex-direction:column; justify-content:center; text-align:center; background:linear-gradient(#17223a, #090d1a); border-top:2px solid var(--brass); font:500 calc(var(--s)*.036)/1.15 var(--disp); pointer-events:none; }
  .oa-desk b { font-weight:500; } .oa-desk span { color:var(--brass); font-style:italic; }

  .oa-toc { grid-template:"a t" 100% / 1.15fr 1fr; } .oa-toc .oa-t { padding:calc(var(--v)*5) calc(var(--v)*6); align-self:center; }
  .oa-toc li button { display:flex; gap:1em; align-items:baseline; width:100%; padding:.42em 0; border-top:1px solid rgba(43,23,48,.25); }
  .oa-toc li i { flex:none; width:1.5em; font:500 1.6em/1 var(--disp); color:var(--violet); } .oa-toc li b { font:500 1.4em/1.2 var(--disp); margin-right:.6em; }
  .oa-toc li button:hover b { text-decoration:underline; text-decoration-thickness:1px; text-underline-offset:.2em; }

  .oa-faces { grid-template:auto 1fr / 100%; } .oa-faces header { display:flex; gap:calc(var(--v)*5); align-items:end; padding:calc(var(--v)*4) max(76px, calc(var(--v)*6)) calc(var(--v)*3) calc(var(--v)*4); }
  .oa-faces header h2 { flex:none; font-size:calc(var(--v)*8); }
  .oa-row { display:flex; min-height:0; } .oa-face { flex:1; min-width:0; display:flex; flex-direction:column; background:#c3c5d6; } .oa-face:nth-child(even) { background:#aeb0c8; } .oa-face-presenting { flex:2.3; }
  .oa .oa-face .oa-f { flex:1; height:auto; min-height:calc(var(--v)*24); } .oa-face h3 { font:500 calc(var(--v)*1.9)/1.1 var(--disp); color:var(--ink); padding:.7em .7em 0; text-transform:none; letter-spacing:0; }
  .oa-face :is(h3, p) { flex:none; } .oa-face p { padding:.3em .7em 3.2em; line-height:1.35; min-height:8.6em; }

  .oa-call { grid-template:"a b" 1fr "a c" 1fr "a d" 1fr / 2fr 1fr; gap:calc(var(--v)*.5); height:100%; }
  .oa-call .oa-t { grid-area:a; align-self:end; padding:0 calc(var(--v)*4) calc(var(--v)*5); z-index:1; pointer-events:none; text-shadow:0 0 1.2em #000, 0 0 .4em #000; } .oa-call h2 { font-size:calc(var(--v)*9); }

  .oa-talk { grid-template:"a t" auto "a b" 1fr / 1fr 1.15fr; } .oa-talk .oa-t { padding:calc(var(--v)*4) calc(var(--v)*6) calc(var(--v)*3) calc(var(--v)*4); }
  .oa-talk .oa-b { min-height:calc(var(--v)*14); } .oa-talk dl { columns:2; column-gap:2.4em; } .oa-talk dt { font-weight:700; break-after:avoid; } .oa-talk dd { margin-bottom:.9em; break-inside:avoid; }

  .oa-dress { grid-template:"a a a a" 1fr "t b c ." auto / 1.35fr .9fr .9fr 2.5fr; } .oa-dress .oa-a { grid-area:1/1/-1/-1; } .oa-dress .oa-t { padding:0 calc(var(--v)*2) 0 calc(var(--v)*4); align-self:end; pointer-events:none; } .oa-dress .oa-t { text-shadow:0 0 1em #000, 0 0 .35em #000; }
  .oa .oa-dress .oa-b, .oa .oa-dress .oa-c { height:calc(var(--v)*22); align-self:end; outline:calc(var(--v)*.5) solid var(--paper); } .oa-dress .oa-c { margin-left:calc(var(--v)*1.5); }
  .oa-dress { padding-bottom:calc(var(--v)*5); } .oa-dress .oa-a { margin-bottom:calc(var(--v)*-5); height:calc(100% + var(--v)*5) !important; }

  .oa-jacket { grid-template:"a b t" 1fr "a c c" 1fr / 1fr .8fr 1.2fr; gap:calc(var(--v)*1.6); padding:calc(var(--v)*1.6); } .oa-jacket .oa-t { padding:calc(var(--v)*1.5) calc(var(--v)*4) 0 calc(var(--v)*1.5); }

  .oa-pen { grid-template:"a t t" auto "a b c" 1fr / 1.6fr 1fr 1fr; } .oa-pen .oa-t { padding:calc(var(--v)*4) calc(var(--v)*5) calc(var(--v)*3) calc(var(--v)*4); } html .oa.oa .oa-pen h2 { color:var(--red); }
  .oa-pen blockquote { font:400 calc(var(--v)*2)/1.5 var(--disp); } .oa-pen del { text-decoration-color:var(--red); text-decoration-thickness:.1em; opacity:.75; } .oa-pen ins { color:var(--red); font-style:italic; text-decoration:none; font-size:1.25em; }

  .oa-set { grid-template:"a a a" 1.75fr "t b c" 1fr / 1fr 1fr 1fr; gap:calc(var(--v)*.5); } .oa-set .oa-t { padding:calc(var(--v)*2) calc(var(--v)*3) calc(var(--v)*2) calc(var(--v)*4); align-self:center; }

  .oa-takes { grid-template:"h h" auto "a b" auto "p p" auto / 1fr 1fr; gap:calc(var(--v)*3) calc(var(--v)*.6); align-content:center; background:var(--violet); } .oa-takes h2 { grid-area:h; padding-left:calc(var(--v)*4); font-size:calc(var(--v)*9); } .oa-takes p { grid-area:p; padding-left:calc(var(--v)*4); box-sizing:content-box; }
  .oa .oa-takes .oa-f { height:auto; aspect-ratio:1672/941; }

  .oa-back { place-items:center; background:#04050b; } .oa-screen { position:relative; width:min(100%, 200vh); aspect-ratio:2; container-type:inline-size; }
  .oa-back .oa-t { position:absolute; left:19%; top:15%; width:44%; } .oa-back h2 { font-size:5.4cqw; } .oa-back p { font-size:max(13px, 1.5cqw); } .oa .oa-btn { display:inline-block; min-height:44px; padding:0 1.4em; border:1px solid var(--brass); color:var(--brass); } .oa .oa-btn:hover { background:var(--brass); color:var(--night); }

  .oa-ui button { position:absolute; z-index:3; width:44px; height:44px; display:grid; place-items:center; background:rgba(8,11,24,.72); color:#fff; } .oa-ui button:hover { background:var(--violet); } .oa-ui svg { width:20px; height:20px; fill:none; stroke:currentColor; stroke-width:1.6; }
  .oa-ui .oa-x { top:calc(12px + env(safe-area-inset-top)); right:calc(12px + env(safe-area-inset-right)); }
  .oa-ui .oa-nav { bottom:calc(12px + env(safe-area-inset-bottom)); } .oa-ui .oa-prev { right:calc(112px + env(safe-area-inset-right)); } .oa-ui .oa-next { right:calc(12px + env(safe-area-inset-right)); }
  .oa-ui .oa-no { position:absolute; z-index:3; right:calc(56px + env(safe-area-inset-right)); bottom:calc(12px + env(safe-area-inset-bottom)); width:56px; height:44px; display:grid; place-items:center; background:rgba(8,11,24,.72); font-variant-numeric:tabular-nums; font-size:14px; }
  .oa-ui button:disabled { color:#777; cursor:default; background:rgba(8,11,24,.72); }
  .oa-view { position:absolute; inset:0; z-index:5; display:grid; grid-template:minmax(0,1fr) auto / 100%; background:#05060d; cursor:zoom-out; } .oa-view[hidden] { display:none; }
  .oa-view img { width:100%; height:100%; object-fit:contain; } .oa-view.cut img { background:radial-gradient(ellipse at 50% 40%, #8f86a8, #54406b 55%, #24132f); } .oa-view p { max-width:none; padding:.8em 180px calc(.8em + env(safe-area-inset-bottom)) 1.2em; min-height:68px; display:flex; align-items:center; }
  .oa.viewing .oa-ui { position:absolute; inset:0; z-index:6; pointer-events:none; } .oa.viewing .oa-ui button { pointer-events:auto; }

  @media (max-aspect-ratio: 1/1) {
    .oa { --v:min(1.9vw, 1.2vh); }
    .oa h2 { font-size:calc(var(--v)*7); }
    .oa-p { padding-bottom:calc(68px + env(safe-area-inset-bottom)); } .oa-cover { padding-bottom:0; }
    .oa-toc { grid-template:"a" 32vh "t" auto / 100%; } .oa-toc .oa-t { align-self:start; padding:20px; }
    .oa-faces { display:block; } .oa-faces header { display:block; padding:64px 20px 20px; } .oa-faces header p { margin-top:1em; }
    .oa-row { display:grid; grid-template-columns:1fr 1fr; grid-auto-flow:dense; min-height:max-content; } .oa .oa-face .oa-f { flex:none; height:auto; aspect-ratio:1; } .oa-face-presenting { grid-column:1/-1; } .oa .oa-face-presenting .oa-f { aspect-ratio:1.5; } .oa-face-presenting img { object-position:50% 0 !important; }
    .oa-face p { min-height:0; padding:.3em 14px 1.2em; } .oa-face h3 { font-size:22px; padding:14px 14px 0; } .oa-face:nth-child(n) { background:#c3c5d6; } .oa-face:is(:nth-child(2),:nth-child(3),:nth-child(4),:nth-child(7)) { background:#aeb0c8; }
    .oa-call { grid-template:"a a" 1.5fr "b c" 1fr "d d" 1fr / 1fr 1fr; } .oa-call .oa-t { padding:0 20px 16px; }
    .oa-talk { grid-template:"a" 44vh "t" auto "b" 30vh / 100%; } .oa-talk .oa-t { padding:24px 20px; } .oa-talk dl { columns:1; }
    .oa-dress { grid-template:"a a" minmax(50vh,1fr) "t t" auto "b c" 24vh / 1fr 1fr; gap:4px; } .oa .oa-dress .oa-a { grid-area:a; margin:0; height:100% !important; } .oa-dress .oa-t { padding:16px 20px; } .oa .oa-dress .oa-b, .oa .oa-dress .oa-c { height:100%; outline:0; margin:0; }
    .oa-jacket { grid-template:"a b" 1.2fr "t t" auto "c c" 1fr / 1fr 1fr; gap:10px; padding:10px 10px calc(68px + env(safe-area-inset-bottom)); } .oa-jacket .oa-t { padding:10px; }
    .oa-pen { grid-template:"a a" 38vh "t t" auto "b c" minmax(24vh,1fr) / 1fr 1fr; } .oa-pen .oa-t { padding:24px 20px; } .oa-pen blockquote { font-size:20px; }
    .oa-set { grid-template:"a" 1.3fr "t" auto "b" 1fr "c" 1fr / 100%; } .oa-set .oa-t { padding:16px 20px; }
    .oa-takes { grid-template:"h" auto "a" auto "b" auto "p" auto / 100%; gap:16px; } .oa-takes h2, .oa-takes p { padding:0 20px; box-sizing:border-box; }
    .oa-back .oa-screen { width:100%; aspect-ratio:auto; } .oa .oa-back .oa-f { height:auto; aspect-ratio:2; } .oa-back .oa-t { position:static; width:auto; padding:24px 20px; } .oa-back h2 { font-size:11cqw; } .oa-back p { font-size:15px; }
  }
  @media (max-height: 520px) and (min-aspect-ratio: 1/1) {
    .oa-talk .oa-b { display:block; min-height:46vh; } .oa-talk .oa-a { position:sticky; top:0; height:100vh; } .oa-toc .oa-a { position:sticky; top:0; } .oa-toc { grid-template-rows:auto; } .oa .oa-toc .oa-a { height:100vh; }
    .oa-faces { display:block; } .oa-face p { min-height:0; padding-bottom:64px; } .oa-takes { gap:8px calc(var(--v)*.6); } html .oa.oa .oa-takes h2 { font-size:calc(var(--v)*6); } .oa-takes p { line-height:1.3; } .oa-toc .oa-t { padding-right:76px; padding-bottom:72px; } .oa-talk .oa-t { padding-right:76px; }
    .oa-pen .oa-a { position:sticky; top:0; } .oa .oa-pen .oa-a { height:100vh; } .oa-pen .oa-b, .oa-pen .oa-c { min-height:46vh; }
  }
  @media (prefers-reduced-motion: reduce) { .oa { animation:none; } }`;

  const svg = d => '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="' + d + '"/></svg>';
  let open = null;

  UI.offAir = function () {
    if (open) return open;
    if (!doc.getElementById('css-offair')) {
      const s = doc.createElement('style'); s.id = 'css-offair'; s.textContent = CSS; doc.head.appendChild(s);
      const l = doc.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,opsz,wght@0,6..96,500;1,6..96,500&display=swap'; doc.head.appendChild(l);   // optional, like the game's own fonts
    }
    const root = doc.createElement('div');
    root.className = 'oa'; root.tabIndex = -1; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Off Air magazine');
    root.innerHTML = '<div class="oa-reel">' + PAGES.join('') + '</div><div class="oa-view" hidden><img alt=""><p></p></div>' +
      '<div class="oa-ui"><button type="button" class="oa-x" data-close aria-label="Close">' + svg('M4 4l12 12M16 4L4 16') + '</button>' +
      '<button type="button" class="oa-nav oa-prev" data-step="-1" aria-label="Previous">' + svg('M12.5 3.5L6 10l6.5 6.5') + '</button><span class="oa-no" aria-live="polite"></span>' +
      '<button type="button" class="oa-nav oa-next" data-step="1" aria-label="Next">' + svg('M7.5 3.5L14 10l-6.5 6.5') + '</button></div>';
    const $ = q => root.querySelector(q), reel = $('.oa-reel'), view = $('.oa-view'), no = $('.oa-no'), prev = $('.oa-prev'), next = $('.oa-next');
    const app = doc.getElementById('app'), focus0 = doc.activeElement;
    let at = 0, aim = 0, photo = -1, done;                                   // aim: the page the buttons / keys asked for; -1 once a finger or the wheel has taken over
    const still = () => { try { return !!M.Settings.get('reduceMotion') || matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };

    function paint() {
      const n = photo >= 0 ? ORDER.length : PAGES.length, i = photo >= 0 ? photo : at;
      no.textContent = (i + 1) + ' / ' + n; prev.disabled = i === 0; next.disabled = i === n - 1;
      Array.from(reel.children).forEach((p, k) => { p.inert = k !== at; });   // Tab stays on the page in view
    }
    function go(i) {
      const from = at; aim = at = Math.max(0, Math.min(PAGES.length - 1, i));
      reel.scrollTo({ left: at * reel.clientWidth, behavior: still() || Math.abs(at - from) > 1 ? 'auto' : 'smooth' }); paint();
      clearTimeout(rest); rest = setTimeout(settle, 700);                    // a smooth scroll cancelled before it moved sends no event
    }
    function show(i) {
      photo = i < 0 ? -1 : Math.min(ORDER.length - 1, i);
      view.hidden = photo < 0; root.classList.toggle('viewing', photo >= 0);
      if (photo >= 0) {
        const id = ORDER[photo], im = view.querySelector('img');
        im.src = DIR + id + '.webp'; im.alt = PHOTOS[id][0]; view.querySelector('p').textContent = PHOTOS[id][0]; view.classList.toggle('cut', /anchor|desk-dress/.test(id));
      }
      paint();
    }
    const step = d => (photo >= 0 ? show(Math.max(0, photo + d)) : go(at + d));
    const back = () => (photo >= 0 ? show(-1) : close());
    function close() {
      if (!open) return;
      open = null; window.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onSize);
      root.remove(); if (app) app.inert = false;
      try { if (focus0 && focus0.isConnected) focus0.focus({ preventScroll: true }); } catch (e) { /* gone */ }
      done();
    }
    // ahead of the game's own key handler (kit.js, bubble phase): while the magazine is open no key reaches the screen under it
    function onKey(e) {
      e.stopImmediatePropagation();
      const k = e.key, last = (photo >= 0 ? ORDER : PAGES).length - 1;
      if (k === 'Escape') back();
      else if (k === 'ArrowRight' || k === 'PageDown') step(1);
      else if (k === 'ArrowLeft' || k === 'PageUp') step(-1);
      else if (k === 'Home') (photo >= 0 ? show : go)(0);
      else if (k === 'End') (photo >= 0 ? show : go)(last);
      else return;
      e.preventDefault();
    }
    const onSize = () => { aim = at; reel.scrollLeft = at * reel.clientWidth; };
    // once the reel rests: after a swipe, take the page it landed on; otherwise make sure it is on the page asked for (a late event of an
    // interrupted smooth scroll, or a resize, can leave it elsewhere)
    let rest = 0;
    function settle() {
      const w = Math.max(1, reel.clientWidth), i = Math.round(reel.scrollLeft / w);
      if (aim < 0) { if (i !== at) { at = i; paint(); } } else if (Math.abs(reel.scrollLeft - aim * w) > 2) reel.scrollLeft = aim * w;
    }
    reel.addEventListener('scroll', () => { clearTimeout(rest); rest = setTimeout(settle, 120); }, { passive: true });
    ['touchstart', 'wheel'].forEach(t => reel.addEventListener(t, () => { aim = -1; }, { passive: true }));
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-close],[data-step],[data-go],[data-photo],.oa-view'); if (!b) return;
      if (b.hasAttribute('data-close')) back();
      else if (b.hasAttribute('data-step')) step(+b.getAttribute('data-step'));
      else if (b.hasAttribute('data-go')) go(+b.getAttribute('data-go'));
      else if (b.hasAttribute('data-photo')) show(ORDER.indexOf(b.getAttribute('data-photo')));
      else show(-1);
    });
    root.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); back(); });
    window.addEventListener('keydown', onKey, true); window.addEventListener('resize', onSize);
    open = new Promise(r => { done = r; });
    if (app) app.inert = true;
    doc.body.appendChild(root); paint(); root.focus({ preventScroll: true });
    return open;
  };
})(window.MOO);
