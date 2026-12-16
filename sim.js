// sim.js: headless test of the learning, with a bot standing in for the player.
// Run with:  node sim.js   (or bun sim.js)
// Prints how often purple catches the bot, minute by minute of game time
// (6000 ticks = 1 minute in the browser).

var core = require('./core.js');
var World = core.World, dist = core.dist;

// Bot: heads for green, runs away from purple when purple gets close.
function bot(w) {
    var r = w.red, g = w.green, p = w.purple;
    var gx = g.x - r.x, gy = g.y - r.y, gd = Math.hypot(gx, gy) + 1e-9;
    var px = r.x - p.x, py = r.y - p.y, pd = Math.hypot(px, py) + 1e-9;
    var fear = Math.max(0, 1 - pd / 250) * 2.5;
    var dx = gx / gd + fear * px / pd;
    var dy = gy / gd + fear * py / pd;
    // slow down when moving fast toward the green block (crude braking)
    dx -= 0.02 * r.vx; dy -= 0.02 * r.vy;
    var dl = Math.hypot(dx, dy) + 1e-9;
    dx /= dl; dy /= dl;
    return [dx > 0.38 ? 1 : dx < -0.38 ? -1 : 0, dy > 0.38 ? 1 : dy < -0.38 ? -1 : 0];
}

function run(minutes, learn) {
    var w = new World();
    var out = [];
    for (var m = 0; m < minutes; m++) {
        var before = w.purpleScore, dsum = 0;
        for (var t = 0; t < 6000; t++) {
            var f = bot(w);
            if (!learn) w.trainer.sample = function () {}, w.trainer.update = function () {};
            w.step(f[0], f[1]);
            dsum += dist(w.purple, w.red);
        }
        out.push({ catches: w.purpleScore - before, meanDist: dsum / 6000, redScore: w.redScore });
    }
    return out;
}

var minutes = +(process.argv[2] || 15), seeds = +(process.argv[3] || 5);
for (var mode of [false, true]) {
    var tot = [];
    for (var s = 0; s < seeds; s++) {
        var r = run(minutes, mode);
        r.forEach(function (x, i) { tot[i] = tot[i] || { c: 0, d: 0 }; tot[i].c += x.catches; tot[i].d += x.meanDist; });
    }
    console.log(mode ? 'LEARNING' : 'FROZEN (no learning)');
    console.log(tot.map(function (x, i) {
        return 'min ' + (i + 1) + ': catches/min ' + (x.c / seeds).toFixed(1) + '  mean dist ' + (x.d / seeds).toFixed(0);
    }).join('\n'));
}
