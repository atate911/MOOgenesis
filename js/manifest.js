// SINGLE SOURCE OF TRUTH for load order (used by index.html via loader.js AND by tools/headless.js).
// Order matters: later files may use earlier ones at load time. Paths are relative to index.html.
// Headless harness loads only entries under js/core, js/data, js/sim, js/ai (anything DOM-free).
window.MOO_MANIFEST = {
  css: [
    'css/base.css',
    'css/kit.css',
    'css/theme-v2.css',          // opt-out layer: active unless <html data-theme> is removed (?theme=v1)
    'css/phone.css',             // phone layout layer: every rule gated on <html data-phone> (set by index.html)
    'css/phone-skin.css',        // phone look: flat native-style surfaces and controls, same gate
  ],
  js: [
    // ---- core ----
    'js/core/ns.js',
    'js/core/util.js',
    'js/core/rng.js',
    'js/core/ops.js',
    'js/core/bus.js',
    'js/core/save.js',
    'js/core/settings.js',
    'js/core/phone.js',
    'js/core/workers.js',
    'js/core/perf.js',

    // ---- static data ----
    'js/data/text.js',
    'js/data/diplo/human.js',
    'js/data/diplo/mrrshan.js',
    'js/data/diplo/silicoid.js',
    'js/data/diplo/sakkra.js',
    'js/data/diplo/psilon.js',
    'js/data/diplo/alkari.js',
    'js/data/diplo/klackon.js',
    'js/data/diplo/bulrathi.js',
    'js/data/diplo/meklar.js',
    'js/data/diplo/darlok.js',
    'js/data/names.js',

    // ---- simulation (worker-safe) ----
    'js/data/techs.js',
    'js/data/techs-x.js',         // expansion tech pool (options.techPool 'expanded'; the Tech Lab experiment)
    'js/sim/geo.js',
    'js/sim/galaxy.js',
    'js/sim/ev.js',
    'js/sim/orders.js',
    'js/sim/vis.js',
    'js/sim/research.js',
    'js/sim/xtech.js',            // hooks of the expansion techs (no-ops unless an empire owns one)
    'js/data/components.js',
    'js/data/config.js',
    'js/sim/design.js',
    'js/sim/colony.js',
    'js/sim/fleet.js',
    'js/sim/econ.js',
    'js/sim/combat.js',
    'js/sim/ground.js',
    'js/sim/diplo.js',
    'js/sim/spy.js',
    'js/sim/council.js',
    'js/sim/events.js',
    'js/sim/artifacts.js',
    'js/sim/news.js',
    'js/sim/q.js',
    'js/ai/ai.js',
    'js/ai/ctx.js',
    'js/ai/intel.js',
    'js/ai/designs.js',
    'js/ai/economy.js',
    'js/ai/colonize.js',
    'js/ai/planets.js',
    'js/ai/research.js',
    'js/ai/military.js',
    'js/ai/diplomacy.js',
    'js/ai/spy.js',
    'js/data/races.js',
    'js/sim/setup.js',
    'js/sim/turn.js',
    'js/sim/auto.js',

    // ---- game controller (main thread; uses sim + workers) ----
    'js/core/game.js',

    // ---- gfx / audio (self-contained; no dependency on game state) ----
    'js/gfx/gl.js',
    'js/gfx/icons.js',
    'js/gfx/space.js',
    'js/gfx/planets.js',
    'js/gfx/ships.js',
    'js/gfx/portraits.js',
    'js/gfx/worldart.js',
    'js/gfx/fx.js',
    'js/gfx/scenes.js',
    'js/gfx/gl-planets.js',
    'js/gfx/gl-space.js',
    'js/gfx/gl-fx.js',
    'js/gfx/pick.js',
    'js/gfx/grade.js',
    'js/audio/audio.js',
    'js/audio/sampler.js',
    'js/audio/music.js',
    'js/audio/score/themes.js', 'js/audio/score/cues.js', 'js/audio/score/map.js', 'js/audio/score/races.js', 'js/audio/score/programme.js', 'js/audio/score/refresh.js', 'js/audio/score/symphonic.js', 'js/audio/score/standard.js',   // the score: loaded after the engine, in this order
    'js/audio/sfx.js',

    // ---- ui foundation ----
    'js/ui/kit.js',
    'js/ui/screens.js',
    'js/ui/sky.js',               // the one sky under every screen (visual-system-plan.md 1.2)
    'js/ui/phone.js',
    'js/ui/styleguide.js',
    'js/ui/galaxymap.js',
    'js/ui/galaxy.js',
    'js/ui/side-colony.js',
    'js/ui/side-misc.js',
    'js/ui/phone-galaxy.js',
    'js/ui/flow.js',
    'js/ui/turnlog.js',
    'js/ui/gnn.js',
    'js/ui/ledger-planets.js',
    'js/ui/ledger-fleets.js',
    'js/ui/overview.js',
    'js/ui/system.js',
    'js/ui/design.js',
    'js/ui/phone-design.js',
    'js/ui/tech.js',
    'js/ui/phone-research.js',
    'js/ui/techtree.js',
    'js/ui/races.js',
    'js/ui/audience.js',
    'js/ui/council.js',
    'js/ui/spyscenes.js',
    'js/ui/endings.js',
    'js/ui/combat.js',
    'js/ui/combat-fx.js',
    'js/ui/landing.js',
    'js/ui/help.js',
    'js/ui/menu.js',
    'js/ui/setup.js',
    'js/ui/options.js',
    'js/ui/saveload.js',
    'js/ui/scoreplayer-notes.js', // the score player's notes for listeners
    'js/ui/scoreplayer.js',       // the score player (Game menu → Score player)
    'js/ui/gamemenu.js',
    'js/ui/soundscape.js',

    // ---- boot ----
    'js/main.js',
  ],
  // Loaded in the background once the title menu is up (loader.js, phase 2), in the order they appear in `js` above: the in-game
  // screens and the scene painter, about a third of the code, none of which the title, New game, Load, Options or the Almanac need.
  // Game.newGame / Game.loadState wait for them (main.js), so a game never starts without them. Tools that read `js` load everything.
  // A file listed here must not be needed at load time by any file that is NOT listed here.
  defer: [
    'js/gfx/scenes.js',
    'js/ui/galaxymap.js', 'js/ui/galaxy.js', 'js/ui/side-colony.js', 'js/ui/side-misc.js', 'js/ui/phone-galaxy.js', 'js/ui/flow.js',
    'js/ui/turnlog.js', 'js/ui/gnn.js', 'js/ui/ledger-planets.js', 'js/ui/ledger-fleets.js', 'js/ui/overview.js', 'js/ui/system.js',
    'js/ui/design.js', 'js/ui/phone-design.js', 'js/ui/tech.js', 'js/ui/phone-research.js', 'js/ui/techtree.js', 'js/ui/races.js',
    'js/ui/audience.js', 'js/ui/council.js', 'js/ui/spyscenes.js', 'js/ui/endings.js', 'js/ui/combat.js', 'js/ui/combat-fx.js',
    'js/ui/landing.js', 'js/ui/scoreplayer-notes.js', 'js/ui/scoreplayer.js', 'js/ui/gamemenu.js', 'js/ui/soundscape.js',
  ],
};
