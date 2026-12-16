Just an experiment in uploading a repository. An extremely simple browser game in which an enemy grows progressively faster at catching you. A version of it is right now up at gnomicmachine.com

The purple chaser is a tiny neural network (41 weights) trained while you play, using evolution strategies with 16 invisible clones. `core.js` has the game and the learning, `script.js` the drawing and keyboard. `node sim.js` (or `bun sim.js`) runs a headless test against a bot player and shows the catch rate going up minute by minute.
