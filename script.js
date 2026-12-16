// script.js: browser side only, meaning drawing, the keyboard and the info panel.
// The game itself and the learning live in core.js.

var world;
var keys = { left: 0, right: 0, up: 0, down: 0 };
var paused = false;
var showClones = false;

document.addEventListener('keydown', function (e) { setKey(e.keyCode, 1, e); });
document.addEventListener('keyup', function (e) { setKey(e.keyCode, 0, e); });

function setKey(code, val, e) {
    switch (code) {
        case 37: keys.left = val; break;
        case 38: keys.up = val; break;
        case 39: keys.right = val; break;
        case 40: keys.down = val; break;
        default: return;
    }
    e.preventDefault();   // keep the arrow keys from scrolling the page
}

var canvas, ctx, chart, chartCtx;

function startGame() {
    canvas = document.getElementById('game');
    canvas.width = CFG.width;
    canvas.height = CFG.height;
    ctx = canvas.getContext('2d');
    chart = document.getElementById('chart');
    chartCtx = chart.getContext('2d');
    world = new World();
    setInterval(tick, 10);
    setInterval(updatePanel, 250);
}

function tick() {
    if (paused) return;
    world.step(keys.right - keys.left, keys.down - keys.up);
    draw();
}

function drawBody(b, color) {
    ctx.fillStyle = color;
    ctx.fillRect(b.x - b.size / 2, b.y - b.size / 2, b.size, b.size);
}

function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (showClones) {
        for (var i = 0; i < world.clones.length; i++) {
            drawBody(world.clones[i], world.cloneDone[i] ? 'rgba(128,0,128,0.5)' : 'rgba(128,0,128,0.18)');
        }
    }
    drawBody(world.green, 'green');
    drawBody(world.red, 'red');
    drawBody(world.purple, 'purple');
}

function updatePanel() {
    document.getElementById('yourscore').textContent = 'Red score: ' + world.redScore;
    document.getElementById('itsscore').textContent = 'Purple score: ' + world.purpleScore;
    document.getElementById('rounds').textContent = world.rounds;
    drawChart();
}

// Purple's average distance to red, per round, smoothed. Going down = learning.
function drawChart() {
    var h = world.history, W = chart.width, H = chart.height;
    chartCtx.clearRect(0, 0, W, H);
    if (h.length < 2) return;
    var sm = [], s = h[0];
    for (var i = 0; i < h.length; i++) { s = 0.9 * s + 0.1 * h[i]; sm.push(s); }
    var show = sm.slice(-W), max = 500;
    chartCtx.strokeStyle = 'purple';
    chartCtx.beginPath();
    for (i = 0; i < show.length; i++) {
        var y = H - Math.min(show[i], max) / max * H;
        if (i === 0) chartCtx.moveTo(i, y); else chartCtx.lineTo(i, y);
    }
    chartCtx.stroke();
}

function showExplanation() {
    paused = !paused;
    document.getElementById('exp').style.display = paused ? 'block' : 'none';
    document.getElementById('pausebtn').textContent = paused ? 'Back to the game' : 'So how does it work?';
}

function toggleClones() {
    showClones = document.getElementById('clonebox').checked;
}

function resetBrain() {
    world.trainer = new Trainer();
    world.history = [];
    world.rounds = 0;
    world.resetClones();
}
