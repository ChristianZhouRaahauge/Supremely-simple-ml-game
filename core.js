// core.js: the game physics, the tiny neural network, and the learning rule.
// No drawing and no keyboard here, so the same code runs in the browser
// (script.js) and in the headless test (sim.js).

var CFG = {
    width: 800,
    height: 600,
    dt: 0.1,
    vtyp: 20,
    bounce: 0.5,        // fraction of speed kept when hitting a wall
    patience: 0.95,     // chance per tick that the green block keeps its direction
    catchDist: 22,      // centre-to-centre distance that counts as a catch

    purpleAccel: 0.8,   // purple's max acceleration, in units of vtyp

    // Network: the same tiny net is applied to the x axis and to the y axis.
    nInputs: 5,
    hidden: 6,

    // Learning (evolution strategies with hidden clones)
    nPairs: 8,          // 8 pairs = 16 invisible clones, each pair is theta +/- sigma*eps
    roundTicks: 100,    // length of one evaluation round
    minRoundTicks: 30,  // rounds cut shorter than this (purple caught red) are not learned from
    sigma: 0.1,         // size of the random perturbations
    lr: 0.03            // learning rate (Adam)
};

// ---------------------------------------------------------------- physics

function Body(size) {
    this.size = size;
    this.x = 0; this.y = 0;     // centre
    this.vx = 0; this.vy = 0;
    this.ax = 0; this.ay = 0;
}

Body.prototype.step = function (ax, ay) {
    var dt = CFG.dt, r = this.size / 2, W = CFG.width, H = CFG.height, b = CFG.bounce;
    this.ax = ax; this.ay = ay;
    this.vx += ax * dt;
    this.vy += ay * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    if (this.x < r)          { this.x = 2 * r - this.x;       this.vx = -this.vx * b; }
    else if (this.x > W - r) { this.x = 2 * (W - r) - this.x; this.vx = -this.vx * b; }
    if (this.y < r)          { this.y = 2 * r - this.y;       this.vy = -this.vy * b; }
    else if (this.y > H - r) { this.y = 2 * (H - r) - this.y; this.vy = -this.vy * b; }
};

Body.prototype.randomize = function () {
    var r = this.size / 2;
    this.x = r + Math.random() * (CFG.width - 2 * r);
    this.y = r + Math.random() * (CFG.height - 2 * r);
    this.vx = (Math.random() * 1.8 - 0.9) * CFG.vtyp;
    this.vy = (Math.random() * 1.8 - 0.9) * CFG.vtyp;
};

Body.prototype.copyFrom = function (o) {
    this.x = o.x; this.y = o.y; this.vx = o.vx; this.vy = o.vy;
};

function dist(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
}

// The player's thrust. Fx, Fy are -1, 0 or 1 (arrow keys).
// The extra term gives a strong kick when starting from rest, as in the original.
function playerAccel(red, Fx, Fy) {
    var v2 = red.vx * red.vx + red.vy * red.vy;
    var k = CFG.vtyp * (1 + 1 / (v2 + 0.1));
    return [Fx * k, Fy * k];
}

// ---------------------------------------------------------------- the network
//
// The same small network is used for the x axis and for the y axis
// (your original weight-sharing idea). For one axis it sees 5 numbers:
//   0: red's position relative to me
//   1: red's velocity relative to me
//   2: my own velocity
//   3: how close I am to a wall (-1 near the low wall, +1 near the high wall)
//   4: green's position relative to red (where red is probably heading)
// It outputs one number in [-1, 1]: the acceleration along that axis.
//
// Layout: inputs -> `hidden` tanh units -> 1 tanh output, plus a direct
// linear path from inputs to output. There are no biases, so mirroring the
// world (x -> -x) mirrors the action; the net cannot develop a bias toward
// one side of the screen.

function nParams() {
    var n = CFG.nInputs, h = CFG.hidden;
    return n * h + h + n;
}

var _inp = new Float64Array(5);
var _hid = new Float64Array(64);

function wallFeature(p, r, size) {
    // 0 in the middle, approaches +1 near the high wall and -1 near the low wall
    return Math.exp(-(size - r - p) / 60) - Math.exp(-(p - r) / 60);
}

function axisOutput(w, inp) {
    var n = CFG.nInputs, h = CFG.hidden, k = 0, out = 0, i, j, s;
    for (j = 0; j < h; j++) {
        s = 0;
        for (i = 0; i < n; i++) s += w[k++] * inp[i];
        _hid[j] = Math.tanh(s);
    }
    for (j = 0; j < h; j++) out += w[k++] * _hid[j];
    for (i = 0; i < n; i++) out += w[k++] * inp[i];
    return Math.tanh(out);
}

// Returns [ax, ay] for a purple body with weights w.
function policy(w, me, red, green) {
    var amax = CFG.purpleAccel * CFG.vtyp, v = CFG.vtyp, r = me.size / 2;

    _inp[0] = (red.x - me.x) / 200;
    _inp[1] = (red.vx - me.vx) / v;
    _inp[2] = me.vx / v;
    _inp[3] = wallFeature(me.x, r, CFG.width);
    _inp[4] = (green.x - red.x) / 200;
    var ax = axisOutput(w, _inp);

    _inp[0] = (red.y - me.y) / 200;
    _inp[1] = (red.vy - me.vy) / v;
    _inp[2] = me.vy / v;
    _inp[3] = wallFeature(me.y, r, CFG.height);
    _inp[4] = (green.y - red.y) / 200;
    var ay = axisOutput(w, _inp);

    return [ax * amax, ay * amax];
}

// ---------------------------------------------------------------- learning
//
// Evolution strategies (ES). Keep one "official" weight vector theta.
// Each round, draw random directions eps_1..eps_k and run clones with
// theta + sigma*eps and theta - sigma*eps, all starting from the same state
// and facing the same red trajectory. At the end of the round, each pair
// tells us whether moving along eps helps or hurts, so
//     gradient ~ sum_i (score(+eps_i) - score(-eps_i)) * eps_i
// That is a real gradient estimate, made without ever differentiating the
// game. Scores are replaced by their ranks, so one lucky round cannot cause
// a huge jump.

function randn() {
    var u = 1 - Math.random(), v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function Trainer() {
    var n = nParams();
    this.n = n;
    this.theta = new Float64Array(n);
    for (var i = 0; i < n; i++) this.theta[i] = randn() * 0.1;   // starts dumb
    this.eps = [];
    this.clones = [];   // weight vectors of the clones, 2 per pair
    for (var p = 0; p < CFG.nPairs; p++) {
        this.eps.push(new Float64Array(n));
        this.clones.push(new Float64Array(n), new Float64Array(n));
    }
    // Adam optimiser state
    this.m = new Float64Array(n);
    this.v = new Float64Array(n);
    this.t = 0;
    this.sample();
}

Trainer.prototype.sample = function () {
    var s = CFG.sigma;
    for (var p = 0; p < CFG.nPairs; p++) {
        var e = this.eps[p], a = this.clones[2 * p], b = this.clones[2 * p + 1];
        for (var i = 0; i < this.n; i++) {
            e[i] = randn();
            a[i] = this.theta[i] + s * e[i];
            b[i] = this.theta[i] - s * e[i];
        }
    }
};

// scores: one number per clone, higher is better.
Trainer.prototype.update = function (scores) {
    var N = scores.length, i, p;

    // centred ranks in [-0.5, 0.5]
    var order = [];
    for (i = 0; i < N; i++) order.push(i);
    order.sort(function (a, b) { return scores[a] - scores[b]; });
    var u = new Float64Array(N);
    for (i = 0; i < N; i++) u[order[i]] = i / (N - 1) - 0.5;

    var g = new Float64Array(this.n);
    for (p = 0; p < CFG.nPairs; p++) {
        var diff = u[2 * p] - u[2 * p + 1], e = this.eps[p];
        for (i = 0; i < this.n; i++) g[i] += diff * e[i] / N;
    }

    // Adam step (gradient ascent)
    var b1 = 0.9, b2 = 0.999;
    this.t++;
    for (i = 0; i < this.n; i++) {
        this.m[i] = b1 * this.m[i] + (1 - b1) * g[i];
        this.v[i] = b2 * this.v[i] + (1 - b2) * g[i] * g[i];
        var mh = this.m[i] / (1 - Math.pow(b1, this.t));
        var vh = this.v[i] / (1 - Math.pow(b2, this.t));
        this.theta[i] += CFG.lr * mh / (Math.sqrt(vh) + 1e-8);
    }
    this.sample();
};

// ---------------------------------------------------------------- the world

function World() {
    this.red = new Body(25);
    this.green = new Body(20);
    this.purple = new Body(12);
    this.red.x = 250; this.red.y = 350;
    this.green.randomize();
    this.purple.x = 100; this.purple.y = 100;

    this.trainer = new Trainer();
    this.clones = [];
    for (var i = 0; i < 2 * CFG.nPairs; i++) this.clones.push(new Body(12));
    this.cloneDist = new Float64Array(2 * CFG.nPairs);   // summed distance this round
    this.cloneDone = new Uint8Array(2 * CFG.nPairs);     // 1 once a clone has caught red

    this.redScore = 0;
    this.purpleScore = 0;
    this.tick = 0;          // ticks into the current round
    this.rounds = 0;        // rounds learned from
    this.purpleDist = 0;    // summed distance of the visible purple this round
    this.history = [];      // the visible purple's average distance, one entry per round
    this.resetClones();
}

World.prototype.resetClones = function () {
    for (var i = 0; i < this.clones.length; i++) {
        this.clones[i].copyFrom(this.purple);
        this.cloneDist[i] = 0;
        this.cloneDone[i] = 0;
    }
    this.purpleDist = 0;
    this.tick = 0;
};

// One game tick. Fx, Fy: the player's input (-1, 0, 1).
World.prototype.step = function (Fx, Fy) {
    var red = this.red, green = this.green, purple = this.purple, a, i;

    a = playerAccel(red, Fx, Fy);
    red.step(a[0], a[1]);

    if (Math.random() > CFG.patience) {
        green.ax = (Math.random() * 2 - 1) * CFG.vtyp;
        green.ay = (Math.random() * 2 - 1) * CFG.vtyp;
    }
    green.step(green.ax, green.ay);
    if (dist(red, green) < CFG.catchDist) {
        this.redScore++;
        green.randomize();
    }

    // the visible purple plays with the official weights
    a = policy(this.trainer.theta, purple, red, green);
    purple.step(a[0], a[1]);

    // the invisible clones play with perturbed weights
    for (i = 0; i < this.clones.length; i++) {
        if (this.cloneDone[i]) continue;   // caught red: counts as distance 0 from now on
        var c = this.clones[i];
        a = policy(this.trainer.clones[i], c, red, green);
        c.step(a[0], a[1]);
        var d = dist(c, red);
        if (d < CFG.catchDist) this.cloneDone[i] = 1;
        else this.cloneDist[i] += d;
    }

    this.tick++;
    this.purpleDist += dist(purple, red);

    if (dist(purple, red) < CFG.catchDist) {
        this.purpleScore++;
        this.endRound();
        red.randomize();
        this.resetClones();
    } else if (this.tick >= CFG.roundTicks) {
        this.endRound();
        this.resetClones();
    }
};

World.prototype.endRound = function () {
    if (this.tick < CFG.minRoundTicks) return;
    var scores = [];
    for (var i = 0; i < this.clones.length; i++) scores.push(-this.cloneDist[i] / this.tick);
    this.trainer.update(scores);
    this.rounds++;
    this.history.push(this.purpleDist / this.tick);
};

if (typeof module !== 'undefined') {
    module.exports = { CFG: CFG, Body: Body, World: World, Trainer: Trainer, policy: policy, dist: dist, nParams: nParams };
}
