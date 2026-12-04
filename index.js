// One colour was doing three unrelated jobs: the sky behind everything, the fill the land is made of, and
// the fill the mountains use to hide what is behind them. They matched only because they were the same
// constant, and anything that changes one of them -- fogging the ground, a gradient sky -- turns the other
// two into flat shapes nobody designed. Split now, identical values, so the change is a no-op today.
// The sky is a gradient, not a colour: deep blue along the horizon, going to black overhead. SKY is kept
// for anything that still wants one flat value.
const SKY = "#101010";          // Behind everything, and what the mountains are filled with to occlude
const SKY_HORIZON = "#14243A";  // Along the skyline
const SKY_ZENITH = "#06080D";   // Straight up
const GROUND_FILL = "#101010";  // What the land itself is made of, close to
// ...and what it turns into with distance. The outline already carried depth; the fill carried none at all,
// so the far ground was black holes between green lines, which is what made it read as empty from height.
// Strongest when you are high, because that is when you are looking through the most air and when there is
// the most far ground on screen to fill.
const GROUND_FOG = "#2F4C3A";   // What the land is made of, a long way off
// Reaches full strength at sixty rather than a hundred and ten, because the far ground that actually fills
// the screen sits between ten and sixty: pinning the end of the ramp out at the spawn distance spent the
// whole of it on country that is a few pixels tall, and the part you look at never left black.
const FOG_FULL = 60;            // Depth at which the fill is all fog
const FOG_LOW = 0.55;           // Share of it you get down on the deck...
const FOG_ALT = 14;             // ...rising to all of it by this far up
const mixHex = (a, b, t) => '#' + [1, 3, 5].map(i => {
    const x = parseInt(a.slice(i, i + 2), 16), y = parseInt(b.slice(i, i + 2), 16);
    return Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
}).join('');
const BACKGROUND = "#101010"
const FOREGROUND = "#50FF50"

game.width = 800
game.height = 800
const ctx = game.getContext("2d")

// ============================================================================
// 2D DRAWING + PROJECTION
// ============================================================================
// Built fresh each frame because the horizon moves with the camera.
function clear() {
    const h = started ? horizonY() : game.height * 0.5;
    const g = ctx.createLinearGradient(0, h, 0, Math.min(0, h - game.height * 0.9));
    g.addColorStop(0, SKY_HORIZON);
    g.addColorStop(1, SKY_ZENITH);
    ctx.fillStyle = g
    ctx.fillRect(0, 0, game.width, game.height)
}

function point({x, y}) {
    const s = Math.max(2, 5 * lineW / LINE_MAX); // Corner dots thin out with the edges, down to a floor
    ctx.fillRect(x - s/2, y - s/2, s, s)
}

// How heavy an edge is drawn, set per object by renderAll from how far off it is. A fixed three pixels made
// the far field a thicket: a drone at sixty units and the ship in front of you were drawn with the same pen,
// so distance came only from size and never from weight.
const LINE_NEAR = 5, LINE_FAR = 30;    // Full weight at or inside the first, lightest at or beyond the second
const LINE_MAX = 3, LINE_MIN = 0.45;
// Corner dots stop entirely past this. They are drawn at a fixed pixel size with a floor under them, so a
// thing a long way off was a cluster of bright squares joined by hairlines -- which reads as something
// close and bold whatever its lines are doing, and is why a wreck flying away still looked like it was in
// front of its own smoke.
const DOT_Z = 22;
const lineWidthAt = z => LINE_MIN + (LINE_MAX - LINE_MIN) *
    Math.max(0, Math.min(1, (LINE_FAR - z) / (LINE_FAR - LINE_NEAR)));
let lineW = LINE_MAX;

function line(p1, p2) {
    ctx.lineWidth = lineW;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
}

function screen(p) {
    // -1..1 => 0..2 => 0..1 => 0..w
    return {
        x: (p.x + 1)/2*game.width,
        y: (1 - (p.y + 1)/2)*game.height,
    }
}

function project({x, y, z}) {
    return {x: x/z, y: y/z};
}

// ============================================================================
// 3D TRANSFORMS
// ============================================================================
function translate({x, y, z}, dx, dy, dz) {
    return {x: x + dx, y: y + dy, z: z + dz};
}

function rotate_xz({x, y, z}, angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return {x: x*c - z*s, y, z: x*s + z*c};
}

function rotate_yz({x, y, z}, angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return {x, y: y*c - z*s, z: y*s + z*c};
}

function rotate_xy({x, y, z}, angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return {x: x*c - y*s, y: x*s + y*c, z};
}

// Axis-aligned bounding box of a shape after `transform` is applied to each vertex
function bounds(shape, transform) {
    const b = {minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity};
    for (const v of shape.vertices) {
        const p = transform(v);
        b.minX = Math.min(b.minX, p.x); b.maxX = Math.max(b.maxX, p.x);
        b.minY = Math.min(b.minY, p.y); b.maxY = Math.max(b.maxY, p.y);
        b.minZ = Math.min(b.minZ, p.z); b.maxZ = Math.max(b.maxZ, p.z);
    }
    return b;
}

function overlaps(a, b, margin) {
    return a.minX <= b.maxX + margin && a.maxX >= b.minX - margin &&
           a.minY <= b.maxY + margin && a.maxY >= b.minY - margin &&
           a.minZ <= b.maxZ + margin && a.maxZ >= b.minZ - margin;
}

// ============================================================================
// 3D OBJECT CLASS
// ============================================================================
class Shape3D {
    constructor(name, vertices, faces) {
        this.name = name;
        this.vertices = vertices;  // Array of {x, y, z} objects
        this.faces = faces;        // Array of arrays of vertex indices
        // Unique edges, so edges shared by two faces (or 2-vertex "faces") are drawn once
        const seen = new Set();
        this.edges = [];
        for (const f of faces) {
            for (let i = 0; i < f.length; i++) {
                const a = f[i], b = f[(i + 1) % f.length];
                const key = Math.min(a, b) + "," + Math.max(a, b);
                if (a === b || seen.has(key)) continue;
                seen.add(key);
                this.edges.push([a, b]);
            }
        }
    }
}

// Draw a wireframe shape. `transform` maps a vertex to view space (camera at origin, looking +Z).
function drawShape(shape, transform, color, withPoints = true) {
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    const pts = shape.vertices.map(v => {
        const t = transform(v);
        return t.z > 0 ? screen(project(t)) : null; // null = behind camera
    });
    if (withPoints) for (const p of pts) if (p) point(p);
    for (const [a, b] of shape.edges) if (pts[a] && pts[b]) line(pts[a], pts[b]);
}

// ============================================================================
// SHAPE DEFINITIONS
// ============================================================================

const rand = (a, b) => a + Math.random() * (b - a);
// Deterministic pseudo-random in [0,1) from a pair of integers. The terrain must give the same answer every
// time it is asked about a point, or the drawn strips and the collision would disagree.
// The hash is the only source of shape the terrain has -- every peak, ridge, mesa and jitter comes out of
// it -- so one more term in it moves the whole landscape. Picked once at load, not per run: a row's height is
// worked out from the hash afresh every time it is asked for, so changing the seed while rows exist would
// slide the ground out from under everything standing on it. Runs inside one session already get country
// nobody has seen, because the phase only ever advances and a restart carries on from where the last one got
// to. Pass ?seed=1234 to fly a landscape again.
const TERRAIN_SEED = (() => {
    const given = typeof location !== 'undefined' && new URLSearchParams(location.search).get('seed');
    return given ? Number(given) % 65536 : Math.floor(Math.random() * 65536);
})();
const hash2 = (i, j) => {
    const v = Math.sin(i * 127.1 + j * 311.7 + TERRAIN_SEED * 0.6180339) * 43758.5453;
    return v - Math.floor(v);
};

// Box centered at the origin with the given half-extents; edges join corners that differ in one axis
function box(name, hw, hh, hd) {
    const vertices = [];
    for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) vertices.push({x: sx*hw, y: sy*hh, z: sz*hd});
    const edges = [];
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if ((a ^ bit) > a) edges.push([a, a ^ bit]);
    return new Shape3D(name, vertices, edges);
}

// A chip of wreckage: a tetrahedron on the corners of the box it is given, which is the fewest faces a solid
// can have. Four points and six edges against a cube's eight and twelve, and it reads as a shard rather than
// as a tiny crate tumbling away.
// A single strut, torn off along its own length. Two points and one edge: what a wireframe structure is
// actually made of, so what comes off it is lengths of frame rather than gravel.
function strut(name, a, b) {
    return new Shape3D(name, [
        {x: (a.x - b.x) / 2, y: (a.y - b.y) / 2, z: (a.z - b.z) / 2},
        {x: (b.x - a.x) / 2, y: (b.y - a.y) / 2, z: (b.z - a.z) / 2},
    ], [[0, 1]]);
}

// The five regular solids, for debris. Built once at full size and scaled per piece: working an edge list
// out costs a pass over every pair of vertices, and there is no sense paying that forty times an explosion.
// Every edge of a regular solid is the same length and it is the shortest distance between any two of its
// vertices, so the edges fall out of that rather than being thirty pairs typed by hand, twice.
const regular = (name, pts) => {
    const far = Math.max(...pts.flatMap(v => [Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)]));
    const v = pts.map(p => ({x: p.x / far, y: p.y / far, z: p.z / far})); // Unit box, so hx/hy/hz just scale it
    const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    let side = Infinity;
    for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) side = Math.min(side, gap(v[i], v[j]));
    const e = [];
    for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++)
        if (gap(v[i], v[j]) < side * 1.001) e.push([i, j]);
    return new Shape3D(name, v, e);
};
const TETRA = regular("Tetra", [{x: 1, y: 1, z: 1}, {x: 1, y: -1, z: -1}, {x: -1, y: 1, z: -1}, {x: -1, y: -1, z: 1}]);
const OCTA = regular("Octa", [{x: 1, y: 0, z: 0}, {x: -1, y: 0, z: 0}, {x: 0, y: 1, z: 0},
                              {x: 0, y: -1, z: 0}, {x: 0, y: 0, z: 1}, {x: 0, y: 0, z: -1}]);
// The rest are not regular solids, so their edges are written out rather than found by distance: a flat
// triangle has no shortest edge to go looking for, and a pyramid's base and sides are different lengths.
const flat = (name, a, b, c) => new Shape3D(name, [a, b, c], [[0, 1], [1, 2], [2, 0]]);
const TRI_Z = flat("TriZ", {x: 0, y: 1, z: 0}, {x: -1, y: -1, z: 0}, {x: 1, y: -1, z: 0});
const TRI_X = flat("TriX", {x: 0, y: 1, z: 0}, {x: 0, y: -1, z: -1}, {x: 0, y: -1, z: 1});
const TRI_Y = flat("TriY", {x: 0, y: 0, z: 1}, {x: -1, y: 0, z: -1}, {x: 1, y: 0, z: -1});
const PYRA = new Shape3D("Pyra", [
    {x: 0, y: 1, z: 0},                                                     // Apex
    {x: -1, y: -1, z: -1}, {x: 1, y: -1, z: -1}, {x: 1, y: -1, z: 1}, {x: -1, y: -1, z: 1},
], [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3], [3, 4], [4, 1]]);
// Bare edges, one line each. Four of them, on the four diagonals of the box, or every splinter in a burst
// would lie the same way: the half-extents vary the length but they cannot turn it round.
const edge = (name, a) => new Shape3D(name, [a, {x: -a.x, y: -a.y, z: -a.z}], [[0, 1]]);
const EDGE_A = edge("EdgeA", {x: 1, y: 1, z: 1});
const EDGE_B = edge("EdgeB", {x: -1, y: 1, z: 1});
const EDGE_C = edge("EdgeC", {x: 1, y: -1, z: 1});
const EDGE_D = edge("EdgeD", {x: 1, y: 1, z: -1});
// Weighted toward the cheap ones, and there are a lot of them in a burst: an edge is one line, a triangle
// three, a tetrahedron six, a pyramid eight, an octahedron twelve.
const DEBRIS_SOLIDS = [EDGE_A, EDGE_B, EDGE_C, EDGE_D, TRI_X, TRI_Y, TRI_Z, TRI_Z,
                       PYRA, TETRA, TETRA, OCTA];
const scaledSolid = (base, hx, hy, hz) =>
    new Shape3D("Spark", base.vertices.map(v => ({x: v.x * hx, y: v.y * hy, z: v.z * hz})), base.edges);

// Square pyramid: apex on the Y axis at yApex, base corners at ±hw on the plane y = yBase
function pyramid(name, hw, yBase, yApex) {
    return new Shape3D(name, [
        {x: 0, y: yApex, z: 0},
        {x: -hw, y: yBase, z:  hw}, {x: hw, y: yBase, z:  hw},
        {x:  hw, y: yBase, z: -hw}, {x: -hw, y: yBase, z: -hw},
    ], [[1, 2, 3, 4], [0, 1], [0, 2], [0, 3], [0, 4]]);
}

const Cube = box("Cube", 0.25, 0.25, 0.25);
const Cuboid = box("Cuboid", 0.4, 0.2, 0.3);
const Pyramid = pyramid("Pyramid", 0.25, -0.25, 0.3);
const BulletShape = box("Bullet", 0.05, 0.05, 0.05);

// Scenery
const GROUND_Y = -2.0;
// Gravity, in the units the land is built in. A seventy metre mast stands about eight units tall here, which
// puts a metre at a little under a ninth of a unit and 9.8 m/s/s at this. Anything that falls by toppling
// works from it rather than from a rate somebody chose.
const GRAVITY = 1.15;
// How far round a toppling thing may go before it is left where it is. Short of half a turn, which is where
// it would be hanging straight down its own pivot: past that there is nothing sensible left to do, and in
// practice the ground stops it long before.
const TOPPLE_MAX = Math.PI * 0.92;
// A new row of ground fades up from nothing instead of arriving as a line across the horizon. The fade has
// to be the whole strip, fill included, because the fill is the only part big enough to see.
// That is also what made structures show through hills: a see-through strip hides nothing, so a hill still
// inside its fade band let you watch a target that was standing behind it. The answer is not to stop fading
// but to keep the fade away from anything worth hiding -- the land is built out past where objects spawn,
// so every strip from the spawn distance inward is already solid and the fading happens beyond the point
// where there is anything to show through.
// Matched to the objects, which come up over SPAWN_FADE seconds. The ground has no clock of its own -- a
// strip fades on how far in it has come -- so the span is that time spent at the speed the world goes by out
// there, WORLD_BASE_SPEED, and the two arrive together.
const STRIP_FADE_Z = 15;    // SPAWN_FADE seconds at WORLD_BASE_SPEED, written out because both are declared below
const TERRAIN_MARGIN = 20;  // A fade span plus a little: a strip is solid before anything can spawn on it
// The land is flat, with steep peaks standing on it. Earlier versions held every slope under the gradient the
// ship can out-climb, which guaranteed you could fly over anything and made the whole map gentle swells: tall
// and narrow are the same thing as steep, so capping steepness caps drama. Navigable now means you fly
// between them, not over them, which is what the gaps below are measured for.
// Angle the ground grid's column lines run across the land at: units sideways per unit of depth, so 0 points
// them straight down the z axis and 0.4 would run them about twenty-two degrees across it.
// It has to be a fixed angle. A line on the ground tilts on screen by atan(lean) - heading, so a lean driven
// by the heading cancels against the view turn -- at a rate of one it cancels exactly, and the land rotates
// while the grid drawn on it sits still, pinned to the camera. Only a constant counter-rotates with the land
// the way everything else standing on it does.
const GRID_LEAN = 0;
const RELIEF_MAX = 10;     // Tallest spire above base ground
const RIDGE_STRETCH = 2.6; // How much longer a ridge is than it is wide
// Everything about a peak -- how tall, what kind, where its centre sits, how wide it is, which way a ridge
// runs -- depends only on which integer cell it is, and never on where in that cell you are standing. So it
// is worked out once and kept. It was being redone for every sample of the ground: four sines and a power
// per cell, nine cells a sample, twelve thousand samples a frame, which is most of the renderer's work.
// Nothing is evicted: cells are twenty-five units across, so an hour of flying makes a few tens of thousands.
const peakCells = new Map();
function peakAt(i, j) {
    const key = i * 100003 + j;
    let c = peakCells.get(key);
    if (c) return c;
    const a = Math.pow(hash2(i, j), PEAK_SHARP);
    const kind = hash2(i + 17, j + 29);
    const r = (PEAK_R_MIN + (PEAK_R_MAX - PEAK_R_MIN) * a) * (kind < 0.3 ? 0.72 : kind < 0.55 ? 1.35 : 1);
    c = {
        top: RELIEF_MAX * a, kind, r,
        mx: (i + (hash2(i, j + 71) - 0.5) * PEAK_JITTER) * PEAK_CELL_X,
        mz: (j + (hash2(i + 53, j) - 0.5) * PEAK_JITTER) * PEAK_CELL_Z,
        ca: 1, sa: 0,
        reach: r, // Furthest it can possibly reach, for the box test. Conservative, never rejects wrongly.
    };
    if (kind >= 0.8) {
        const ang = hash2(i + 5, j + 11) * Math.PI;
        c.ca = Math.cos(ang);
        c.sa = Math.sin(ang);
        c.reach = r * RIDGE_STRETCH;
    }
    peakCells.set(key, c);
    return c;
}
// The land dips as well as rises. Broad shallow basins on a much coarser lattice than the peaks, and where
// one goes deeper than the water line it holds standing water. The surface is the ground as far as the rest
// of the game is concerned -- heightAt never returns anything below it -- so a lake is flat, you cannot fly
// into its bed, and nothing standing on the shore needs to know about any of it.
const BASIN_SCALE = 42;    // How broad a basin is: far coarser than the peaks, so lakes are big and few
const BASIN_AT = 0.70;     // Noise above this starts to dip...
const BASIN_DEPTH = 3.2;   // ...down to this much below the plain at its deepest
const WATER_LEVEL = -2.35; // GROUND_Y - 0.35: a touch under the plain, or every flat field would be a lake
const WATER_COLOR = "rgba(130, 195, 225, 0.85)";
const WATER_FILL = "#21394A";   // The surface itself, so it is something you can see a reflection in
const REFLECT_ALPHA = 0.32;     // How much of a thing survives being looked at upside down in a lake
// Land seen in water is neither: the grid is (53, 94, 53) and the water (120, 180, 205), so this is the two
// of them blended rather than the lake's own colour laid over everything.
const WATER_MIRROR = "rgba(104, 160, 150, 0.4)";
// A round into a lake throws water, not earth. Lighter and livelier than the dirt it replaces: droplets go
// up faster, come back slower and live longer, because that is the difference between a splash and a divot.
const SPLASH_COLORS = ["#9FD8F0", "#CFEEFF", "#6FB8DA"];
// Nothing floats. A wreck or a crate that comes down in a lake goes under and is gone, which also saves
// the odd sight of a fire burning merrily on the surface of one.
const SINK_RATE = 0.55;   // Units a second, going down
const SINK_FADE = 3.0;    // Seconds from touching the water to being out of sight
const SINK_GONE = 0.8;    // ...or, for anything small, how deep under before it cannot be made out
const SINK_DEPTH = 2.5;   // How far under a wreck settles. It has to stop somewhere: the debris and the
                          // crates are removed once they are out of sight, but the wreck is the player and
                          // stays for as long as the run does, counting further below the ground every frame.
const MIRROR_ROWS = 7;          // How far back the reflection reaches. Beyond that it is under the far bank
const MIRROR_REACH = 26;        // ...and how far back a standing thing may be and still show in it
let mirrorSubjects = [];        // Rebuilt each frame: what is worth looking for upside down
const PEAK_R_MIN = 6;      // Radius of the smallest bumps
const PEAK_R_MAX = 15;     // ...and of a full mountain, so the big ones are steep rather than broad
const PEAK_CELL_X = 25;    // Lattice the peaks are seeded on. Smaller means more of them and tighter gaps.
const PEAK_CELL_Z = 27;
const PEAK_JITTER = 0.75;  // How far off its cell centre a peak may sit, as a fraction of the cell
const PEAK_SHARP = 1.2;
// A clear apron at the very start. Dropping the player straight onto a peak is a poor opening, and the first
// thing you should get is the view: flat ground underfoot and the whole landscape laid out ahead to read.
// Relief fades in across the first stretch of terrain, so the horizon is full of it while you are still over
// nothing. Phase only ever counts up, so this applies to the opening of a session rather than every restart.
const START_FLAT = 12;   // Phase units of completely clear ground under the ship at the start
const START_RAMP = 26;   // ...and the stretch after it over which relief comes up to full. The opening view
                         // spans about fifty phase units, so these have to be small or the whole first
                         // screenful is empty, which is the opposite of showing what you are flying into.    // Power on the hash: higher leaves more of the land low and the tall ones rarer
const HILL_MAX = RELIEF_MAX;              // Kept for the places that named the old limit
// Where the skyline sits. Drawing it at the tallest possible mountain put it far above the ordinary ground
// and nothing ever reached it; drawn near the plain, the big mounds rise over it and hide the mountains
// behind, which is the point. It still has to clear the far edge of the terrain, which it does because that
// edge is a third of the distance away and so projects lower whatever height the camera is at.
const HORIZON_REF = 0.6;
const TERRAIN_MAX = RELIEF_MAX;           // Everything that needs clearance measures against this
const GROUND_WARN = 1.0; // Clearance below which the pull-up warning shows; blinks faster closer to the ground
const Trunk = box("Trunk", 0.06, 0.3, 0.06);
const Leaves = pyramid("Leaves", 0.35, 0, 0.9);
// Far-tree stand-ins: a line for the trunk and a flat triangle facing the camera for the leaves
const TrunkLine = new Shape3D("TrunkLine", [{x: 0, y: -0.3, z: 0}, {x: 0, y: 0.3, z: 0}], [[0, 1]]);
const LeafTriangle = new Shape3D("LeafTriangle", [{x: -0.35, y: 0, z: 0}, {x: 0.35, y: 0, z: 0}, {x: 0, y: 0.9, z: 0}], [[0, 1, 2]]);
const LOD_Z = 30;      // Beyond this, trees draw as the stand-ins
// ...and they hand over across a band rather than at a line. The stand-in holds the silhouette solid right
// through it while the full shape fades off the top, so what you see is the detail going, not the object
// flickering between two of itself. Cross-fading both would have given a double image instead.
const LOD_FADE = 10;   // Units either side of LOD_Z the hand-over takes
// Where the ground's column spacing doubles, and how long the lines being dropped take to go. The bands
// themselves are unchanged; the blend only decides how the lines leave.
const LOD_BANDS = [40, 70, 110];
const LOD_BLEND = 12;
const TREE_RATE_CAP = 4;   // At most this many trees per treeInterval, however far you can see
const PREFILL_TREES = 70;   // Trees scattered across the view when a run begins
const PREFILL_CLOUDS = 5;   // ...and clouds
const SCENERY_CAP = 720;   // Hard ceiling on standing scenery, so density can never run away
const CLOUD_MAX_PUFFS = 22; // Worst-case boxes from one spawnCloud; the cap needs this much headroom to hold
// Hostile aircraft: a delta with a fin, nose toward the camera since they fly at you
const droneShape = (name, k) => new Shape3D(name, [
    {x: 0,        y: 0,         z: -0.45 * k}, // 0 nose
    {x: 0,        y: 0,         z:  0.35 * k}, // 1 tail
    {x: -0.5 * k, y:  0.10 * k, z:  0.10 * k}, // 2 left tip (dihedral, so it still reads edge-on)
    {x:  0.5 * k, y:  0.10 * k, z:  0.10 * k}, // 3 right tip
    {x: 0,        y:  0.22 * k, z:  0.30 * k}, // 4 fin
], [[0, 2], [0, 3], [2, 1], [3, 1], [1, 4], [0, 1]]);
const EVADE_FACTOR = 1.2;     // Barely more sideways travel: the evasion reads as a roll, not a sidestep
const EVADE_EASE = 2.5;       // 1/s it winds into and out of that, so nothing about it is instantaneous
const BANK_CRUISE = 0.25;     // Radians of bank while it is just weaving along
const BANK_BREAK = 1.0;       // And when it knows something is on it, it rolls right over
const GUN_EVADE_RANGE = 45;   // It only reacts to your guns inside this
const GUN_EVADE_DOT = 0.985;  // And only when you are genuinely tracking it, about a ten degree cone
const Drone = droneShape("Drone", 1);
const Bomber = droneShape("Bomber", 1.8);

const Crate = box("Crate", 0.18, 0.18, 0.18);
// A canopy is the skirt, with the lines running down to whatever it is carrying, and a shallow dome over the
// mouth of it so there is visibly air inside. A bare downward pyramid read as a flat lid on a cone.
const canopy = (name, hw, yMouth, yApex, yCrown) => new Shape3D(name, [
    {x: 0, y: yApex, z: 0},                                    // 0 where the lines gather
    {x: -hw, y: yMouth, z:  hw}, {x:  hw, y: yMouth, z:  hw},  // 1,2 mouth
    {x:  hw, y: yMouth, z: -hw}, {x: -hw, y: yMouth, z: -hw},  // 3,4
    {x: 0, y: yCrown, z: 0},                                   // 5 crown
], [[1, 2, 3, 4], [0, 1], [0, 2], [0, 3], [0, 4], [5, 1], [5, 2], [5, 3], [5, 4]]);
const Chute = canopy("Chute", 0.4, 0.55, 0.05, 0.78); // Above the crate, lines gathering down toward it
// Ejection seat with a pilot in it. Only ever seen close to and only for a few seconds, so it is a chair,
// a torso and a head, and nothing else.
const SeatShape = (() => {
    // Chair first, then a stick figure sitting in it: head, spine, arms folded into the lap, thighs forward
    // and shins down. Drawn out properly because at the end of a run it is the thing you are looking at.
    const v = [
        {x: -0.12, y: -0.18, z: -0.10}, {x: 0.12, y: -0.18, z: -0.10}, // 0,1 pan, back
        {x:  0.12, y: -0.18, z:  0.16}, {x: -0.12, y: -0.18, z: 0.16}, // 2,3 pan, front
        {x: -0.12, y:  0.26, z: -0.15}, {x: 0.12, y:  0.26, z: -0.15}, // 4,5 backrest top
        {x:  0.00, y: -0.12, z: -0.02},                                // 6 hips
        {x:  0.00, y:  0.12, z: -0.05},                                // 7 chest
        {x: -0.10, y:  0.15, z: -0.05}, {x: 0.10, y: 0.15, z: -0.05},  // 8,9 shoulders
        {x: -0.13, y:  0.01, z:  0.04}, {x: 0.13, y: 0.01, z: 0.04},   // 10,11 elbows
        {x: -0.07, y: -0.09, z:  0.13}, {x: 0.07, y: -0.09, z: 0.13},  // 12,13 hands, in the lap
        {x: -0.08, y: -0.15, z:  0.19}, {x: 0.08, y: -0.15, z: 0.19},  // 14,15 knees
        {x: -0.09, y: -0.33, z:  0.15}, {x: 0.09, y: -0.33, z: 0.15},  // 16,17 feet
        {x:  0.00, y:  0.21, z: -0.04},                                // 18 neck
        {x:  0.00, y:  0.27, z:  0.04}, {x: 0.00, y: 0.27, z: -0.10},  // 19,20 head, front and back
        {x: -0.06, y:  0.27, z: -0.03}, {x: 0.06, y: 0.27, z: -0.03},  // 21,22 head, sides
        {x:  0.00, y:  0.35, z: -0.03},                                // 23 crown
    ];
    const e = [
        [0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [1, 5], [4, 5],        // Chair
        [6, 7], [7, 18], [18, 19], [18, 20], [18, 21], [18, 22],       // Spine and neck
        [19, 21], [21, 20], [20, 22], [22, 19],                        // Head, round
        [19, 23], [20, 23], [21, 23], [22, 23],                        // Head, up to the crown
        [7, 8], [7, 9], [8, 10], [9, 11], [10, 12], [11, 13],          // Arms
        [6, 14], [6, 15], [14, 16], [15, 17],                          // Legs
    ];
    return new Shape3D("Seat", v, e);
})();
const PilotChute = canopy("PilotChute", 1.0, 1.5, 0.2, 2.05); // Well above the seat, and much the bigger of the two
// The thing this whole invasion is about: a guyed radio mast. Tall, rare, and worth a detour.
const TENSOR_FALL = 6.0;   // Seconds for a parted tensor to come down, matching the mast
const TENSOR_POINTS = 7;   // Enough bends in it to read as cable rather than as wire
const TENSOR_HEAP = 0.7;   // How much of its reach it keeps once it is down: the rest goes into the waves

// A triangular lattice tower: three legs, a ring at every level and one diagonal per face per bay. Written
// once because both the broadcast mast and the telephony tower are this, with different proportions and
// different things bolted on top. Returns the parts so the caller can keep adding to them.
const lattice = (h, levels, r0, r1) => {
    const v = [], e = [];
    for (let i = 0; i <= levels; i++) {
        const y = h * i / levels, r = r0 + (r1 - r0) * i / levels;
        for (let k = 0; k < 3; k++) {
            const a = k * Math.PI * 2 / 3;
            v.push({x: Math.cos(a) * r, y, z: Math.sin(a) * r});
        }
        const b = i * 3;
        e.push([b, b + 1], [b + 1, b + 2], [b + 2, b]); // Ring
        if (i) for (let k = 0; k < 3; k++) {
            e.push([b - 3 + k, b + k]);                 // Leg
            e.push([b - 3 + k, b + (k + 1) % 3]);       // One diagonal across each face
        }
    }
    return {v, e};
};

// AM broadcast mast: very tall, very thin, and held up by its guys rather than by its own stiffness, which
// is why the real ones look like they could not possibly stand. Two sets of tensors, from the top and from
// halfway, out to three anchors well clear of the base.
const AM_MAST_H = 7.6;
// Built in two halves so the guys can be taken away on their own: the tower without them and the tower with
// them are the same vertices and the same first edges, so swapping one for the other when it is hit snaps
// the tensors and leaves everything else exactly where it was.
const [AmMastShape, AmMastBare, AM_GUYS] = (() => {
    const {v, e} = lattice(AM_MAST_H, 6, 0.14, 0.09);
    const top = v.length - 3, mid = 3 * 3;              // Top ring, and a ring partway up
    v.push({x: 0, y: AM_MAST_H + 0.5, z: 0});           // Whip above the lattice
    const whip = v.length - 1;
    e.push([whip, top], [whip, top + 1], [whip, top + 2]);
    const bare = e.length;                              // Everything after this is tensor
    const guys = [];                                    // ...and each of them, so they can be dropped later
    for (let k = 0; k < 3; k++) {
        const a = k * Math.PI * 2 / 3 + Math.PI / 6;    // Anchors set between the legs, not in line with them
        const anchor = v.length, ax = Math.cos(a) * 3.1, az = Math.sin(a) * 3.1;
        v.push({x: ax, y: 0, z: az});
        e.push([anchor, top + k], [anchor, mid + k]);
        for (const up of [v[top + k], v[mid + k]])      // From the anchor out to where it meets the mast
            guys.push({ax, az, dx: up.x - ax, dy: up.y, dz: up.z - az});
    }
    return [new Shape3D("AmMast", v, e), new Shape3D("AmMastBare", v, e.slice(0, bare)), guys];
})();

// Telephony tower: shorter, tapered, and crowned with a triangular head carrying flat panel antennas. The
// panels are what name it: the lattice underneath could be anything.
const CellShape = (() => {
    const h = 3.0;
    const {v, e} = lattice(h, 3, 0.42, 0.2);
    const top = v.length - 3;
    for (let k = 0; k < 3; k++) {
        const a = k * Math.PI * 2 / 3, cx = Math.cos(a), cz = Math.sin(a);
        const b = v.length;
        v.push({x: cx * 0.62, y: h + 0.1,  z: cz * 0.62}, {x: cx * 0.62, y: h + 0.62, z: cz * 0.62},
               {x: cx * 0.46, y: h + 0.1,  z: cz * 0.46}, {x: cx * 0.46, y: h + 0.62, z: cz * 0.46});
        e.push([b, b + 1], [b + 1, b + 3], [b + 3, b + 2], [b + 2, b], // The panel
               [b + 2, top + k]);                                      // ...on its arm off the head
    }
    return new Shape3D("Cell", v, e);
})();

const AntennaShape = new Shape3D("Antenna", [
    {x: 0,     y: 0,   z: 0},      // 0 base
    {x: 0,     y: 3.2, z: 0},      // 1 top
    {x: -0.55, y: 1.1, z: 0},      // 2 lower crossbar
    {x:  0.55, y: 1.1, z: 0},      // 3
    {x: -0.35, y: 2.1, z: 0},      // 4 upper crossbar
    {x:  0.35, y: 2.1, z: 0},      // 5
    {x: -1.0,  y: 0,   z: 0.7},    // 6 guy anchors
    {x:  1.0,  y: 0,   z: 0.7},    // 7
    {x: 0,     y: 0,   z: -1.1},   // 8
], [[0, 1], [2, 3], [4, 5], [2, 0], [3, 0], [4, 0], [5, 0], [1, 6], [1, 7], [1, 8]]);

// Parabolic relay: a dish on a short pedestal, tilted back at the sky. The rim is a ring of points, spokes
// run from it down to the vertex, and the feed sits out in front on a tripod. Built in a loop rather than
// written out, because a ring of fourteen is a lot of literal vertices to no purpose.
const DishShape = (() => {
    const RIM = 14, R = 1.15, TILT = 0.62, PED = 0.9, DEPTH = 0.42;
    const v = [{x: 0, y: 0, z: 0}, {x: 0, y: PED, z: 0}], e = [[0, 1]]; // Foot, then the dish's vertex
    const tilt = p => ({x: p.x,
                        y: PED + p.y * Math.cos(TILT) - p.z * Math.sin(TILT),
                        z: p.y * Math.sin(TILT) + p.z * Math.cos(TILT)});
    for (let i = 0; i < RIM; i++) {
        const a = i / RIM * Math.PI * 2;
        v.push(tilt({x: Math.cos(a) * R, y: Math.sin(a) * R, z: DEPTH})); // Rim stands proud of the vertex
        e.push([2 + i, 2 + (i + 1) % RIM]);                               // The ring itself
        if (i % 2 === 0) e.push([2 + i, 1]);                              // Every other spoke, so it reads as a dish
    }
    v.push(tilt({x: 0, y: 0, z: -1.25}));                                 // Feed horn, out in front of the face
    const feed = v.length - 1;
    for (const i of [0, Math.floor(RIM / 3), Math.floor(2 * RIM / 3)]) e.push([2 + i, feed]); // Tripod
    return new Shape3D("Dish", v, e);
})();

// Radar array: a mast with a flat panel that turns. Motion is the cheapest way to make something findable in
// a wireframe, so this one announces itself from much further off than a static silhouette does.
const RADAR_H = 1.5;
const RadarMast = new Shape3D("RadarMast", [
    {x: 0, y: 0, z: 0}, {x: 0, y: RADAR_H, z: 0},
    {x: -0.5, y: 0, z: -0.5}, {x: 0.5, y: 0, z: -0.5}, {x: 0.5, y: 0, z: 0.5}, {x: -0.5, y: 0, z: 0.5},
], [[0, 1], [2, 3], [3, 4], [4, 5], [5, 2], [1, 2], [1, 3], [1, 4], [1, 5]]);
// The panel is a separate object so it can be spun without rebuilding anything
const RadarPanel = new Shape3D("RadarPanel", [
    {x: -1.5, y: -0.05, z: 0}, {x: 1.5, y: -0.05, z: 0}, {x: 1.5, y: 0.75, z: -0.25}, {x: -1.5, y: 0.75, z: -0.25},
    {x: -0.75, y: -0.05, z: 0}, {x: -0.75, y: 0.75, z: -0.25}, {x: 0.75, y: -0.05, z: 0}, {x: 0.75, y: 0.75, z: -0.25},
], [[0, 1, 2, 3], [4, 5], [6, 7]]);


// A pylon. Built as two frames front and back joined at the waist, because a single flat one has no volume:
// it drew as a cutout and, having no volume, threw no debris at all when it was shot down.
const PylonShape = (() => {
    const D = 0.45, v = [], e = [];
    for (const z of [D, -D]) v.push(
        {x: -0.6, y: 0, z}, {x: 0.6, y: 0, z},          // feet
        {x: -0.25, y: 2.4, z}, {x: 0.25, y: 2.4, z},    // shoulders
        {x: -1.1, y: 1.5, z}, {x: 1.1, y: 1.5, z},      // lower crossarm
        {x: 0, y: 2.8, z});                             // peak
    for (const o of [0, 7]) e.push([o, o + 2], [o + 1, o + 3], [o + 2, o + 3], [o + 4, o + 5],
                                   [o + 2, o + 6], [o + 3, o + 6], [o, o + 3], [o + 1, o + 2]);
    for (const i of [0, 1, 2, 3, 4, 5, 6]) e.push([i, i + 7]); // Tie the two frames together
    return new Shape3D("Pylon", v, e);
})();

// FuMG 41/42 Mammut: a flat dipole array the size of a billboard, standing broadside on a trestle. The real
// one was about thirty metres across and did not turn -- it swept electrically -- so it reads as a wall of
// lattice rather than as anything that spins, and it is the widest thing standing on the ground here.
// Origin at ground level with the array above it, so it is placed at the terrain height rather than half a
// hull up like the box shapes are.
const MAMMUT_W = 3.2;     // Across, which is twice a pylon and the whole reason for the name
const MAMMUT_BASE = 0.55; // Trestle below the array
const MAMMUT_H = 1.5;     // The array itself
const MAMMUT_BAYS = 6;    // Dipole columns across the face
const MammutShape = (() => {
    const v = [], e = [], hw = MAMMUT_W / 2, d = 0.13;
    const y0 = MAMMUT_BASE, y1 = MAMMUT_BASE + MAMMUT_H, mid = y0 + MAMMUT_H / 2;
    const xAt = i => -hw + MAMMUT_W * i / MAMMUT_BAYS;
    // The face: a column of dipoles per bay, carried on three horizontal runs
    for (let i = 0; i <= MAMMUT_BAYS; i++) {
        const k = v.length;
        v.push({x: xAt(i), y: y0, z: d}, {x: xAt(i), y: mid, z: d}, {x: xAt(i), y: y1, z: d});
        e.push([k, k + 1], [k + 1, k + 2]);
        if (i) e.push([k - 3, k], [k - 2, k + 1], [k - 1, k + 2]);
    }
    // The reflector screen behind it: top edge and sides only, but its bottom rail carries a point at every
    // bay the trestle stands under, so each leg has its own back anchor. Tying them all to one far corner
    // instead drew the legs as a fan of diagonals across the whole base rather than as an A-frame.
    const rail = [];
    for (let i = 0; i <= MAMMUT_BAYS; i += 2) { rail.push(v.length); v.push({x: xAt(i), y: y0, z: -d}); }
    const top = v.length;
    v.push({x: -hw, y: y1, z: -d}, {x: hw, y: y1, z: -d});
    e.push([top, top + 1], [rail[0], top], [rail[rail.length - 1], top + 1]);
    for (let i = 1; i < rail.length; i++) e.push([rail[i - 1], rail[i]]);
    e.push([0, rail[0]], [2, top], [MAMMUT_BAYS * 3, rail[rail.length - 1]], [MAMMUT_BAYS * 3 + 2, top + 1]);
    // Trestle: a foot under each of those bays, splayed out to either side of the screen
    for (let i = 0; i <= MAMMUT_BAYS; i += 2) {
        const foot = v.length;
        v.push({x: xAt(i) * 1.08, y: 0, z: 0});
        e.push([foot, i * 3], [foot, rail[i / 2]]);
    }
    return new Shape3D("Mammut", v, e);
})();
const BeaconShape = box("Beacon", 0.09, 0.09, 0.09);
const MastBase = box("MastBase", 0.5, 0.3, 0.5); // Only used to tell explode where a mast's wreckage comes from

// Searchlights on the emplacements: a few narrow beams sweeping the sky. There is no lighting model here to
// light anything with, so what is drawn is the beam itself -- a wireframe cone from the lamp outward, faint
// enough to read as air full of light rather than as a solid.
const LIGHT_RING = 6;
// Filled rather than drawn as ribs, and graded along its length: strongest at the lamp and gone by the far
// end, because that is what a beam in air does and an outline of a cone is just a cone.
const LIGHT_AT_LAMP = "rgba(255, 234, 150, 0.34)";
const LIGHT_AT_END = "rgba(255, 206, 80, 0)";
// Beams are generated from a half-angle rather than built as shapes: a cone aimed by two rotations is three
// numbers, where a Shape3D per beam is geometry to keep in step with them.
const beamDir = (L, i) => {
    const a = i / LIGHT_RING * Math.PI * 2;
    const v = {x: Math.sin(L.spread) * Math.cos(a), y: Math.cos(L.spread), z: Math.sin(L.spread) * Math.sin(a)};
    return rotate_xz(rotate_yz(v, L.el), L.az);
};

// Two or three per emplacement, each sweeping at its own rate and in its own direction, set a little apart
// from the gun itself so the beams do not all leave the same point.
// Two or three per emplacement, sweeping the sky, each at its own rate and in its own direction, set a
// little apart from the gun so the beams do not all leave the same point.
const searchlights = () => Array.from({length: 2 + Math.floor(Math.random() * 2)}, () => ({
    spread: 0.085, len: 10, lamp: LIGHT_AT_LAMP, end: LIGHT_AT_END, ly: 0.25,
    az: rand(0, Math.PI * 2), el: rand(0.3, 0.8),
    rate: rand(0.2, 0.5) * (Math.random() < 0.5 ? -1 : 1),
    dx: rand(-0.7, 0.7), dz: rand(-0.7, 0.7),
}));

// Beams for everything still standing that has them. A knocked-out emplacement is not solid, so its lights
// go out with it and there is nothing to clean up.
// One beam: the cone aimed, projected, and filled with a gradient running from the lamp to the far end.
// The silhouette of a cone is its apex and the rim behind it, so a fan from one to the other covers it.
function drawBeam(L, bx, by, bz) {
    const apexV = toView({x: bx, y: by, z: bz});
    if (apexV.z <= 0.2) return;
    const apex = screen(project(apexV));
    const rim = [];
    for (let i = 0; i < LIGHT_RING; i++) {
        const d = beamDir(L, i);
        const w = toView({x: bx + d.x * L.len, y: by + d.y * L.len, z: bz + d.z * L.len});
        if (w.z <= 0.2) return;                      // Part of it is behind you: leave it out entirely
        rim.push(screen(project(w)));
    }
    const mid = rim.reduce((a, p) => ({x: a.x + p.x / rim.length, y: a.y + p.y / rim.length}), {x: 0, y: 0});
    const g = ctx.createLinearGradient(apex.x, apex.y, mid.x, mid.y);
    g.addColorStop(0, L.lamp);
    g.addColorStop(1, L.end);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(apex.x, apex.y);
    for (const p of rim) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.fill();
}

function searchlightItems() {
    const out = [];
    for (const o of Scenery.objects) {
        if (!o.lights || !o.solid) continue;
        for (const L of o.lights) {
            const bx = o.x + L.dx, by = o.groundY + L.ly, bz = o.z + L.dz;
            out.push({x: bx, y: by, z: bz, draw: () => drawBeam(L, bx, by, bz)});
        }
    }
    return out;
}
// Clouds clear the highest ground by at least this much: three times the old floor, so none sit down among the hills
const CLOUD_BASE = 6;       // Typical high ground; clouds sit above this rather than above the tallest peak
const CLOUD_CLEARANCE = 5.1;
const CLOUD_FLOOR = GROUND_Y + CLOUD_BASE + CLOUD_CLEARANCE;
const CLOUD_CEILING = CLOUD_FLOOR + 9;
// Above the ordinary deck there is a second, much rarer one: the towering stuff that sits just under the altitude
// where the airframe starts to ice up. Without it the top two thirds of the climb is empty sky.
const CLOUD_HIGH_FLOOR = CLOUD_CEILING + 3;
const CLOUD_HIGH_CEILING = GROUND_Y + 27; // Just below where icing begins
const CLOUD_HIGH_CHANCE = 0.62; // Most of what spawns is the upper deck: that is the half of the sky worth filling
const CLOUD_HIGH_FAR = 1.8;  // Spawned this much further out than ordinary cloud, because they are enormous
const CLOUD_HIGH_SPREAD = 3.4; // And laid out this much wider, as sheets rather than clumps
const CLOUD_HIGH_FLAT = 0.3; // While being squashed this flat
const CLOUD_ALPHA = 0.3;     // Vapour, not masonry: faint edges with nothing drawn at the corners
// Vapour takes its time. Everything else is solid and belongs where it is the moment it arrives, so the
// ordinary SPAWN_FADE is right for it; a cloud coming up at the same rate reads as a thing switching on.
const CLOUD_FADE = 7.5;      // Seconds for a cloud to reach full strength, against SPAWN_FADE for the rest
// The high deck is always up there, it just isn't worth looking at from the deck. Rather than withholding the spawn
// until some altitude, each sheet fades with how far below it you still are: a hint from the ground, solid once you
// are flying among them, and back to nothing on the way down.
const CLOUD_FADE_NEAR = 5;   // Vertical gap at or under which a high sheet is at full strength
const CLOUD_FADE_FAR = 24;   // ...and the gap at which it has faded out entirely
const highCloudFade = y => Math.max(0, Math.min(1, (CLOUD_FADE_FAR - (y - cameraY)) / (CLOUD_FADE_FAR - CLOUD_FADE_NEAR)));
const ANTENNA_SCORE = 100;

// A box's corners and edges, so a structure can be built out of one and then added to
function boxParts(hw, hh, hd) {
    const v = [];
    for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) v.push({x: sx * hw, y: sy * hh, z: sz * hd});
    const e = [];
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if ((a ^ bit) > a) e.push([a, a ^ bit]);
    return {v, e};
}

// Gun emplacement: a squat base with a barrel angled up out of it. Deliberately large, so you can pick one out
// from a long way off and have something worth aiming at when you do.
const CANNON_H = 0.45;
const CannonShape = (() => {
    const {v, e} = boxParts(0.7, CANNON_H, 0.7);
    v.push({x: 0, y: CANNON_H, z: 0});          // 8  barrel mount
    v.push({x: 0, y: CANNON_H + 0.95, z: 1.35}); // 9  muzzle
    v.push({x: -0.4, y: CANNON_H, z: 0.15});    // 10 bracing, so the barrel reads as mounted
    v.push({x: 0.4, y: CANNON_H, z: 0.15});     // 11
    e.push([8, 9], [10, 9], [11, 9]);
    return new Shape3D("Cannon", v, e);
})();
const ShellShape = box("Shell", 0.08, 0.08, 0.08);
// Missile silo: a tall tower with an open launch frame on top. Tall enough to stand out against the terrain.
const SILO_H = 0.8; // Was 1.25: a squat emplacement rather than a tower, so it sits in the terrain
const SILO_OUT = 0.85; // Half-span of the launch frame's mouth, and so of each door
const SiloShape = (() => {
    const {v, e} = boxParts(0.55, SILO_H, 0.55);
    const top = SILO_H, out = SILO_OUT;
    v.push({x: -out, y: top + 0.55, z: -out}); // 8  launch frame, splayed outward
    v.push({x: out, y: top + 0.55, z: -out});  // 9
    v.push({x: out, y: top + 0.55, z: out});   // 10
    v.push({x: -out, y: top + 0.55, z: out});  // 11
    e.push([0, 10], [2, 9], [4, 11], [6, 8]);  // Struts up from the tower corners
    e.push([8, 9], [9, 10], [10, 11], [11, 8]); // And a ring around the mouth
    return new Shape3D("Silo", v, e);
})();
// Missile: a square body with a pyramid nose, pointing along +Z. missileItem turns that nose onto the flight
// direction, so both the silos' rounds and the ship's own use this one shape.
// One leaf of the launch hatch. Hinged along z = 0 and reaching inward to -SILO_OUT, so a pair of them laid
// flat covers the mouth and a pair stood upright is out of the missile's way. gateItems does the hinging.
// Wreckage around a knocked-out emplacement: a few low pieces, kept sparse so the burning structure itself
// stays the thing you are looking at rather than being buried under its own rubble.
// What comes off a structure when it is hit. All three are deliberately small: the thing you want to be
// looking at afterwards is the structure standing there broken, not the cloud of bits it threw.
const COMPANION_DROP = 0.45; // Chance a mounted part comes off whole and falls instead of going with the mast
const WRECK_DEBRIS = 2;   // Pieces of wreckage left lying at its feet
// Halved now that the edges come off as struts of their own: the chunks are there to say the thing broke,
// the struts are there to say what broke off it, and both at full strength buried the wreck.
const WRECK_BURST = 0.06; // Fraction of its volume that flies off as chunks, instead of all of it
// Take a share of a structure's edges away and hand back the ones that went. What is left stands there as a
// broken frame in its own colours: a hit should look like pieces missing, not like someone turned the lights
// down on an intact silhouette. Each entry is taken or left whole, because a polygon entry draws as a chain
// and half of one is a stray line rather than a gap.
const WRECK_EDGE_LOSS = 0.18; // Share of the edges that are gone afterwards: most of it is still standing
// Your own airframe comes apart the same way, and loses rather more of itself. An emplacement is damaged;
// an aeroplane that has ploughed a furrow and stopped is finished, and what is left should look it.
const SHIP_EDGE_LOSS = 0.38;
let wreckShape = null;        // What is left of it, lying there
function breakShape(shape, frac) {
    const kept = [], lost = [];
    for (const e of shape.edges) (Math.random() < frac ? lost : kept).push(e);
    if (!kept.length || !lost.length) return null; // All or nothing is not a wreck
    return {shape: new Shape3D(shape.name + "Wreck", shape.vertices, kept), lost};
}

const GateShape = new Shape3D("Gate", [
    {x: -SILO_OUT, y: 0, z: 0}, {x: SILO_OUT, y: 0, z: 0},
    {x:  SILO_OUT, y: 0, z: -SILO_OUT}, {x: -SILO_OUT, y: 0, z: -SILO_OUT},
], [[0, 1, 2, 3], [0, 2]]); // Panel, with one brace across it so it reads as a plate rather than a hole

const MissileShape = (() => {
    const hw = 0.05, zF = 0.16, zR = -0.16, tip = 0.30;
    const v = [];
    for (const z of [zF, zR]) for (const [sx, sy] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) v.push({x: sx * hw, y: sy * hw, z});
    v.push({x: 0, y: 0, z: tip}); // 8: nose
    return new Shape3D("Missile", v, [
        [0, 1, 2, 3], [4, 5, 6, 7],                 // Body, front and back
        [0, 4], [1, 5], [2, 6], [3, 7],             // ...joined along its length
        [8, 0], [8, 1], [8, 2], [8, 3],             // Nose cone
    ]);
})();

// Player ship candidates, on keys 1-4. All four put a vertex at exactly (0, 0, NOSE_Z): the gun muzzle, the
// crosshair ray and the missile launch point are all taken from that one point, so a shape without it shoots
// from thin air. SHIP_SHAPES is asserted against that at the bottom of the file.
const NOSE_Z = 0.25;

// 1. Delta with a spine. The old flat delta plus one vertex above the centreline, which is what makes roll
// readable from astern: without it the ship collapses to a horizontal line whenever it is coming at you.
const DeltaShape = new Shape3D("Delta", [
    {x:  0.0,   y:  0.0,   z:  NOSE_Z}, // 0 nose
    {x:  0.375, y:  0.025, z: -0.25},   // 1 right wing, upper
    {x:  0.375, y: -0.025, z: -0.25},   // 2 right wing, lower
    {x: -0.375, y: -0.025, z: -0.25},   // 3 left wing, lower
    {x: -0.375, y:  0.025, z: -0.25},   // 4 left wing, upper
    {x:  0.0,   y:  0.13,  z: -0.10},   // 5 spine
], [
    [1, 2, 3, 4], [0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1],
    [0, 5], [5, 1], [5, 4], // Spine, braced to each wing root
]);

// 2. Arrow with a notched tail. Same vertex count as the delta, spent on planform rather than height: a swept
// wing cut inward to a V at the back. Sharpest from above, still thin from astern.
const ArrowShape = new Shape3D("Arrow", [
    {x:  0.0,  y:  0.0,  z:  NOSE_Z}, // 0 nose
    {x:  0.42, y:  0.0,  z: -0.30},   // 1 right tip
    {x: -0.42, y:  0.0,  z: -0.30},   // 2 left tip
    {x:  0.0,  y:  0.0,  z: -0.06},   // 3 tail notch, forward of the tips
    {x:  0.0,  y:  0.07, z:  0.0},    // 4 ridge, above
    {x:  0.0,  y: -0.05, z:  0.0},    // 5 keel, below
], [
    [0, 1], [1, 3], [3, 2], [2, 0],                 // Planform outline
    [0, 4], [4, 3], [0, 5], [5, 3],                 // Ridge and keel along the centreline
    [4, 1], [4, 2], [5, 1], [5, 2],                 // Braced out to the tips, so it has body
]);

// 3. Twin boom. A short fuselage with two booms trailing past the wing. Legible at any attitude and the best
// match for the icing dots, which trace edges, but it is twice the lines and a wider box to clip trees with.
const TwinBoomShape = new Shape3D("TwinBoom", [
    {x:  0.0,  y:  0.0,  z:  NOSE_Z}, // 0 nose
    {x:  0.09, y:  0.07, z: -0.32},   // 1 fuselage, rear
    {x:  0.09, y: -0.07, z: -0.32},   // 2
    {x: -0.09, y: -0.07, z: -0.32},   // 3
    {x: -0.09, y:  0.07, z: -0.32},   // 4
    {x:  0.34, y:  0.0,  z:  0.0},    // 5 right boom, front
    {x:  0.34, y:  0.0,  z: -0.45},   // 6 right boom, rear
    {x: -0.34, y:  0.0,  z:  0.0},    // 7 left boom, front
    {x: -0.34, y:  0.0,  z: -0.45},   // 8 left boom, rear
], [
    [1, 2, 3, 4],                                   // Rear of the fuselage
    [0, 1], [0, 2], [0, 3], [0, 4],                 // Tapering forward to the nose
    [0, 5], [5, 6], [0, 7], [7, 8],                 // Booms, swept back from the nose
    [5, 1], [6, 2], [7, 4], [8, 3],                 // Struts tying them to the fuselage
]);

// 4. Lifting wedge. A hexagonal section tapering to the nose. Holds its silhouette in every attitude and gives
// the frost something contoured to settle on, at a middling line count.
const WedgeShape = new Shape3D("Wedge", [
    {x:  0.0,  y:  0.0,   z:  NOSE_Z}, // 0 nose
    {x:  0.30, y:  0.0,   z: -0.30},   // 1 right shoulder
    {x:  0.16, y:  0.11,  z: -0.30},   // 2 upper right
    {x: -0.16, y:  0.11,  z: -0.30},   // 3 upper left
    {x: -0.30, y:  0.0,   z: -0.30},   // 4 left shoulder
    {x: -0.16, y: -0.09,  z: -0.30},   // 5 lower left
    {x:  0.16, y: -0.09,  z: -0.30},   // 6 lower right
], [
    [1, 2, 3, 4, 5, 6],                             // Rear section
    [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], // Drawn forward to the point
]);

const SHIP_SHAPES = [DeltaShape, ArrowShape, TwinBoomShape, WedgeShape];

// ============================================================================
// GAME STATE
// ============================================================================
let currentShape = DeltaShape;

// Camera (automatic following - keeps player on screen)
let cameraX = 0;
let cameraY = 0;
const cameraFollowSpeed = 0.15; // Fraction of the overshoot corrected per 1/60 s
const cameraDeadZone = 0.3;        // Fraction of screen you can manoeuvre in before the camera follows at all
const CAMERA_SETTLE_DELAY = 0.25;  // Hands off for this long and it starts drifting the ship back to centre
const CAMERA_SETTLE_EASE = 0.9;    // And takes this long to hand over, so the drift begins imperceptibly
const CAMERA_SETTLE_SPEED = 0.022; // Slow enough that you do not notice it happening
const CAMERA_RISE = 70;            // Settles with the ship this far below centre: you see more of what is ahead
let cameraSettle = 0;

// Player
let playerX = 0;
let playerY = 0;
const SHIP_BASE_Z = 2;  // Ship sits at SHIP_BASE_Z + throttle: far enough from the camera for a trail behind it
let playerZ = SHIP_BASE_Z + 1;
let playerAngleXZ = 0;  // Yaw
let playerAngleYZ = 0;  // Pitch the gunsight flies on: this is what the crosshair and the rounds follow
// What the airframe is shown doing, which is not the same thing. A real aircraft holds its nose roughly along
// the flight path with a few degrees of incidence, and the climb builds after the attitude changes rather
// than with it. Two separate quantities, so the sight keeps its full range while the model stays composed.
let shipPitch = 0;      // The angle the model is drawn at
let climbVy = 0;        // Vertical speed, which lags the stick
let playerAngleXY = 0;  // Roll

const moveSpeed = 1.5;
const FALL_STEER = 0.4; // Fraction of normal sideways authority once the ship is going down
const FALL_ROLL_RATE = 6; // Radians a second, so a little under one turn a second on the way down
// What a dead airframe does, player or drone: it does not drop like a stone, it settles into a long glide
// and keeps going where it was pointed. One model for both, so a drone going in looks like you going in.
const FALL_GRAVITY = 1.0;    // Units a second squared once the wings quit
const FALL_TERMINAL = -1.2;  // What the player's airframe settles at
// A drone comes down faster than that, and has to. The player falls on the spot, where a drone is closing on
// you at the world flow plus its own airspeed: at the player's rate almost every one would scroll past the
// camera still in the air and you would never see it go in.
const DRONE_FALL = 1.9;      // Multiple of the player's settling speed
const DRONE_FALL_DRAG = 0.9; // What is left of its airspeed: it coasts on, very slightly slower
// No hard ceiling: climb as high as you like, but the air up there freezes the airframe. Frost creeps across the
// canopy, and when it covers you the wings stop flying and you fall out of the sky. Same recovery as being shot.
const ICE_START = 30;   // Altitude above ground where frost begins to form
const ICE_SPAN = 14;    // How much higher again before it forms at full speed
const ICE_MELT = 0.5;   // Clears this fast per second once you are back down
let ice = 0;            // 0 clear, 1 frozen solid
// Throttle: V boosts toward THROTTLE_MAX, B brakes toward THROTTLE_MIN, idle eases back to 1.
// Scales world speed and spawn rate; the ship sits at z = SHIP_BASE_Z + throttle so its size on screen is the gauge.
let throttle = 1;
const THROTTLE_MIN = 0.5, THROTTLE_MAX = 2.0, THROTTLE_SPEED = 1.5; // 1/s ease
// Ship tilts automatically with movement: yaw + bank into a turn, pitch into a climb/dive
// Set so the crosshair sweeps 95% of the screen and stops just inside the border, measured rather than
// guessed. The stick pair is normalised for aiming, so the corners land on the box rather than past it.
const MAX_YAW = 0.93, MAX_ROLL = 0.85; // Radians at full deflection. Yaw sets how far the crosshair swings:
                                      // at 0.5 it stopped well short of the bottom corners.
// Pitch goes a long way either side of level: you need to put the guns on the deck below you and on aircraft above
const MAX_PITCH = 0.94;
const TILT_SPEED = 8; // How quickly angles chase their target (1/s)
const keys = {};

const bullets = [];
const MAX_BULLETS = 48;        // Enough for a whole magazine to be in the air at once
const FIRE_INTERVAL = 0.07;    // Held down, about fourteen bursts a second
const BURST_SIZE = 3;          // Rounds that leave together, one from each muzzle
const GUN_AMMO_MAX = 40;       // Short bursts: about a second and a half of holding the trigger down
const GUN_REGEN = 14;          // Rounds a second back on the counter: slow, so emptying it costs you
let gunAmmo = GUN_AMMO_MAX;
let fireTimer = 0;
const BULLET_SPEED = 15.0; // Along Z axis

let score = 0;
// Ground that has gone under you this run. worldSpeed is already zero when the throttle is, so a wreck stops
// clocking up distance on its own and there is nothing to gate this on.
let distanceFlown = 0;
const odometer = d => d < 1000 ? d.toFixed(0) : (d / 1000).toFixed(d < 10000 ? 2 : 1) + 'k';

// Ship state: 'flying' -> (hit) 'falling' -> (ground) 'crawling' (digs in, drags, sheds parts) -> 'wreck' -> restart
let shipState = 'flying';
let fallVy = 0;
// A hull that hits the ground does not bounce, it digs in and drags. How far it gets depends on what it hit:
// across the plain it runs on for a while, into a rising face it stops short, and into a steep enough one it
// stops where it struck. The slope is read every frame, not just at the moment of impact, so a hull that
// slides off the flat and into the foot of a hill piles up against it.
const CRAWL_FLAT = 16;        // Units of ground that pass under a hull sliding across the level
const CRAWL_STOP_SLOPE = 0.7; // Rise per unit forward at which there is nothing left to slide
const CRAWL_DONE = 0.2;       // Throttle below this and it is down for good
let crawlSpeed = 0;           // Speed over the ground at the moment of impact, which sets the rate of the drag
const CRAWL_LEVEL = 3;        // 1/s it settles flat at, once the ground has hold of it
const CRAWL_WOBBLE = 0.30;    // Radians it slews over onto one wing as it digs in, before it settles
const CRAWL_WOBBLE_FADE = 1.6; // 1/s that slew dies away, so level is where it ends up
let crawlWobble = 0;
const ENGINE_OFF = 0.16;      // Sideways from the centreline to each turbine, inboard of the wing tips
// Four clocks, one per tail per kind. emitPuffs keeps a single timer per preset, so sharing one would have
// the two sides taking turns at half the rate each instead of both streaming.
const crawlTails = [0, 1].map(() => ({fire: {timer: 0}, smoke: {timer: 0}}));
const SPRAY_EVERY = 0.022; // Seconds between pairs of droplets off a hull dragging through water
let sprayTimer = 0;
// And the wreck's own, so its column is not sharing a timer with every other pyre burning out there
const wreckFireClock = {timer: 0}, wreckSmokeClock = {timer: 0};
let wreckTimer = 0;
let wreckSink = 0;  // Seconds the wreck has spent going under, if it came down in water
// Breathing room after a restart: nothing spawns, the gun crews hold fire, and hazards can't touch you
let graceTimer = 0;
const GRACE_TIME = 3.0;
// The hull goes see-through while it can't be touched, so the reprieve is readable without looking at the HUD
const GRACE_ALPHA = 0.35; // See-through while nothing can touch you
const BLINK_DIM = 0.25;   // How far the blink knocks it down; never to nothing, you still have to fly it
const GRACE_BLINK_HZ = 7, GROUND_BLINK_HZ = 3; // Steady while the reprieve holds, urgent as it runs out
// Pulling out of a dive: mash R to build progress before you hit the ground. Each save costs a charge.
let pullProgress = 0;
let recoveryCharges = 2;
const RECOVERY_START = 2, RECOVERY_MAX = 4;
// Decay was 0.8, which needed 5.7 presses a second just to break even: a steady five-a-second mash never
// recovered at all. At 0.45 it takes 3.2 a second to hold, so it is still a real mash, but a normal one works.
const PULL_PER_PRESS = 0.14, PULL_DECAY = 0.45;
const CAMERA_CLEARANCE = 1.2;  // How far the eye stays above the ground beneath it
const RESTART_CLEARANCE = 2.5;
const RESTART_LOOK = 70;     // Units of clear run a fresh start looks for: about ten seconds of flight
const RESTART_MARGIN = 2.0; // How much lower the ground has to be off-centre before it is worth moving
const RESTART_SEARCH = 3;    // How far either side it will move: the lane the drones fly in, and no wider
// Guns stand off the lane rather than in it. Firing from the side still works, since they lead their shots,
// and it keeps the middle of the corridor for the flying rather than for the emplacements.
const GUN_LANE_CLEAR = 8;    // Nothing with a gun sets up closer than this to the middle
const GUN_LANE_SPREAD = 8;   // ...and no further out than this past it
// A mount sitting on the ground cannot depress its barrel far enough to catch something right on the deck:
// there is a carriage in the way. So a gun holds its fire against a target below this height, and flying on
// the deck past one is a way through. Above it the gun is unrestricted, and a shallow shot is a fair shot.
const GUN_MIN_TARGET_ALT = 1.0; // How far above the ground ahead a fresh run begins
// Up high the crews lose you, in two stages. First the stream opens out: they are still walking it onto you
// and a steady course will still be found, you just have more room in it. Only higher again do they give up
// tracking altogether and the burst goes wherever it was first pointed. Bounded at the top by the ice, which
// starts at ICE_START, so the part of the sky they cannot reach at all is not somewhere you can live.
const GUN_FADE_ALT = 16;    // Altitude the stream starts opening out at
const GUN_FADE_SPAN = 10;   // Fully open this much higher again
const GUN_FADE_SPREAD = 6;  // How many times the usual scatter it is by then
const GUN_LOSE_ALT = 26;    // Above this they stop walking it in
const GUN_LOSE_SPAN = 4;    // And have given up entirely this much higher, where the ice is waiting anyway
const playerAlt = () => playerY - Terrain.groundAt(playerX, playerZ);
const ramp = (v, at, span) => Math.max(0, Math.min(1, (v - at) / span));
const gunFade = () => ramp(playerAlt(), GUN_FADE_ALT, GUN_FADE_SPAN);
const gunLost = () => ramp(playerAlt(), GUN_LOSE_ALT, GUN_LOSE_SPAN);
const RECOVER_GRACE = 5.0; // Longer reprieve after clawing out of a dive than after a plain restart
// Nothing left to pull up with means getting out. The seat fires clear, coasts, falls, and the canopy opens.
// The aeroplane is handed over to the crossing-aircraft machinery, which already knows how to bring a
// stricken airframe down, blow it up on the ground and leave it burning there: it flies on the way it was
// pointed and goes in out in front of you, which is the part worth watching.
const EJECT_DELAY = 0.9;      // Seconds of falling before the handle gets pulled
// Enough to get clear of the aeroplane, not enough to lose sight of it: this climbs about five units, where
// ten units a second threw the seat twenty up and the crash happened somewhere below the bottom of the screen.
const EJECT_BOOST = 3.5;      // Units a second the rocket puts into the seat
const EJECT_GRAVITY = 2.4;    // A seat is not a wing: it comes down faster than the airframe did
const EJECT_CHUTE = 1.6;      // Seconds from the bang to the canopy
// It drops out of the bottom of the picture while you are going up, and that is fine: it is still coming
// down out there, and it keeps going a long way before it does. Five seconds of descent and some forty units
// of ground, so it comes back into frame below you, carries on out into the distance and goes in where you
// can still see it. The drag on its forward speed is 0.4/s, so the run tends to EJECT_PLANE_RUN / 0.4.
const EJECT_PLANE_RUN = 18;    // Forward speed it leaves with: around forty units of travel
const EJECT_PLANE_DIVE = -0.4; // Barely sinking at first
const EJECT_PLANE_FALL = 0.25; // A fourteenth of the gravity a shot-down aircraft gets, so it glides on and on
const CHUTE_SINK = 0.5;       // What it settles to once the canopy is out
// The camera stops here, not the pilot. He goes on down under the canopy and out of the bottom of the frame,
// which is a better end than a landing sequence: you are left looking at the country you came down in.
const EJECT_REST = 4;         // Height above the ground at which the camera stops following him down
// Timed from when the camera stops following, not measured off his height. On a height, ejecting high put
// him well below the view before the fade began and ejecting low left him sitting in the middle of the
// frame fully solid, because all that was left under him was a unit or two of air.
const EJECT_FADE = 3.5;       // Seconds he takes to go, once the camera has let him go
// Losing the aeroplane outright costs you something a crash does not: you sit out the descent. Running dry
// of recovery charges is the one failure you could see coming, so it is the one with a wait attached.
const EJECT_LOCKOUT = 10;     // Seconds before any key will start a new run
let ejectLock = 0;
// A canopy on the ground is a heap of fabric, not a dome: squashed flat and dragged off to one side of
// whatever it was carrying. The same transform does the crates.
const foldedChute = (at, off, color) => ({
    shape: at.shape ?? Chute, x: at.x + off.x, y: at.y, z: at.z + off.z, color,
    toWorld: v => translate({x: v.x * 1.4, y: v.y * 0.09, z: v.z * 1.4}, at.x + off.x, at.y, at.z + off.z),
});
let ejectTimer = 0, chuteTimer = 0, seatVy = 0;
let pilotOut = false;         // Hanging under a canopy rather than going down with the aeroplane
let pilotFade = 0;            // Seconds since the camera stopped following him
let cameraLocked = false;     // Stopped where it was, with the descent carrying on past it

// Emergency break: shift slams the nose up and hauls the ship out of a gun's line. Ordinary climb is 1.5 units
// a second, which is not enough to clear a shell already on its way, so this is several times that for a short
// burst. It is rationed rather than timed: the bar is the only thing stopping you from living on it, and the
// only way to refill it is a supply crate. Flying low past a battery is meant to cost you something.
const CLIMB_LAG = 0.5;   // Seconds for the climb to build to what the stick is asking for
const SHOW_PITCH = 0.30; // Radians the airframe is drawn at under full deflection, against the sight's 1.0
const SHOW_SPEED = 5.0;  // How quickly the attitude answers: faster than the climb, so the nose leads
const BREAK_TIME = 0.55;   // Seconds the climb lasts
const BREAK_RISE = 3.2;    // Units a second while it does, against moveSpeed of 1.5. A shell is small: the
                           // point is to be somewhere else by a hull's width or two, not to climb out of the map.
const BREAK_PITCH = 1.0;   // Radians of nose-up held through it
const BREAK_ROLL = 1.3;    // ...and of bank, when it is a sideways one
const BREAK_COST = 1 / 3;  // Fraction of the bar per use: exactly three from full
// Two quick taps of the stick, rather than a key of its own: the manoeuvre is a hard version of the climb you
// were already asking for, so it sits on the same key. Timed off the frame clock, not the wall clock, so it
// behaves the same however the tab is running.
// Short enough that it has to be meant. Tapping the stick to trim your height is a quarter of a second
// apart and should stay a climb, not spend a third of the bar on a break you did not ask for.
const DOUBLE_TAP = 0.18;  // Seconds between two presses for the second to count as a break
const lastTap = {};
const BREAK_REFILL = 0.5;  // What a crate puts back
// A trickle back while you fly, so running dry is a setback rather than the end of the manoeuvre for the run.
// Slow enough that a crate is still much the faster way to rearm: one break back every 25 seconds in the air.
const BREAK_REGEN = BREAK_COST / 25;
let breakEnergy = 1;
let breakTimer = 0;
// Which way the break goes, held for the length of the manoeuvre. One of them is always zero: a break is
// up, down, left or right, never a diagonal, because the point of it is one hard displacement you can read
// instantly rather than a direction you have to work out.
let breakDir = 1;  // +1 up, -1 down
let breakSide = 0; // +1 right, -1 left
let graceLabel = 'GET READY';
// Two separate overlays. The controls are for playing and the read-out is for working on the thing, and
// having them on one key meant you could not glance at the keys without a wall of counters coming with them.
let showKeys = false;  // H
let showDebug = false; // I
const GRACE_CLEAR = 35; // Solid scenery this close is swept away on restart, so you never respawn inside a tree
const WRECK_PROMPT = 1.0; // Seconds after impact before "press any key" is shown and accepted

// Player vertex -> world space (rotate around ship center, then move to ship position)
function playerToWorld(v) {
    const r = rotate_xy(rotate_yz(rotate_xz(v, playerAngleXZ), shipPitch), playerAngleXY);
    return translate(r, playerX, playerY, playerZ);
}

// World space -> view space (camera offset only)
// The heading belongs here rather than in the world. Turning the view is a rotation of how the world is
// looked at, so doing it once on the way to the screen turns the land, the objects, the tracers and anything
// added later, all together and all correctly. Moving every object instead was a shear: things slid sideways
// but never came forward or back, which is why it read as the camera swinging rather than the ship turning.
// The pivot is the ship, which is the thing you are looking from and so the thing that must stay put.
function toView(p) {
    const q = translate(p, -cameraX, -cameraY, 0);
    if (!heading && !pitch) return q;
    const px = playerX - cameraX, py = playerY - cameraY, pz = playerZ;
    let dx = q.x - px, dy = q.y - py, dz = q.z - pz;
    if (heading) {
        const c = Math.cos(heading), s = Math.sin(heading);
        [dx, dz] = [dx * c - dz * s, dx * s + dz * c];
    }
    if (pitch) {
        const c = Math.cos(pitch), s = Math.sin(pitch);
        [dy, dz] = [dy * c - dz * s, dy * s + dz * c];
    }
    return {x: px + dx, y: py + dy, z: pz + dz};
}

const playerToView = v => toView(playerToWorld(v));
const shipForward = () => rotate_xy(rotate_yz(rotate_xz({x: 0, y: 0, z: 1}, playerAngleXZ), playerAngleYZ), playerAngleXY);
// Aim lags the nose: the ship's tilt is snappy for feel, the gun sight follows it slowly enough to be usable
let aimXZ = 0, aimYZ = 0, aimXY = 0;
const AIM_SPEED = 3; // 1/s ease toward the ship's angles (ship tilt eases at TILT_SPEED = 8)
// Looking around. The arrow keys swing the view to either side and tilt it up and down, up to LOOK_MAX,
// and let go and it comes back. This is the camera, not the aeroplane: the ship flies exactly as it did, the stick is untouched, and
// nothing about where you are going changes. It is for seeing what is off to the side.
// The turn itself lives in toView; this is only the control for it.
const LOOK_MAX = 0.52;  // Radians: thirty degrees from straight ahead, in any direction
// Critically damped rather than a simple ease. An ease toward the target is quickest at the moment you press
// the key and slowest at the end, so it starts with a jolt; a damped spring starts at rest, builds, and
// settles without overshooting. Damping is twice the root of the stiffness, which is what critical means.
const HEADING_STIFF = 9;
const HEADING_DAMP = 2 * Math.sqrt(HEADING_STIFF);
let heading = 0, headingVel = 0;   // Left and right, the arrow keys
let pitch = 0, pitchVel = 0;       // Up and down, same spring, same limit
// Back to level and centred. The stars and both mountain ranges are drawn from heading and pitch alone, so
// whatever the view was left at is what the skyline is drawn at -- which is why leaving a banked turn for
// the opening screen left the mountains hanging where the turn had put them, while a page refresh showed
// them straight. A restart had the same hole in it: heading was zeroed and pitch was not.
function levelView() {
    heading = headingVel = 0;
    pitch = pitchVel = 0;
    cameraX = cameraY = 0;
}
const CENTRE_SPEED = 6;  // 1/s, used for both once the stick is released: the sight drifts back to the middle
// Yaw and pitch only. Roll is a rotation about the ship's own long axis, so it cannot move where the nose
// points, but rotate_xy turns about the world axis and did exactly that: banking swung the aim sideways, and
// since the ship rolls into every turn the pitch and yaw contributions cancelled going down and added going
// up. The crosshair could reach the top corners and not the bottom ones. The ship still banks; only the
// gunsight stopped caring.
const aimForward = () => rotate_yz(rotate_xz({x: 0, y: 0, z: 1}, aimXZ), aimYZ);
let shipVel = {x: 0, y: 0}; // Ship's lateral velocity this frame (world units/s), for cannons to lead their shots

// Where the ship was, for the past second or so. A gun crew cannot react instantly: the stream sweeps toward
// where you were a moment ago, which is what lets a sudden break get out from under it while ordinary flying
// does not. Without the lag, any tracking at all beats a two-unit climb and the break stops being an answer.
const AIM_LAG = 0.45;
const ZERO_OFF = {x: 0, y: 0};
const aimTrail = [];
function recordAimTrail(dt) {
    const last = aimTrail.length ? aimTrail[aimTrail.length - 1].t : 0;
    aimTrail.push({t: last + dt, x: playerX, y: playerY});
    while (aimTrail.length > 2 && aimTrail[0].t < last + dt - 1.2) aimTrail.shift();
}
function laggedAim() {
    if (!aimTrail.length) return {x: playerX, y: playerY};
    const want = aimTrail[aimTrail.length - 1].t - AIM_LAG;
    for (let i = aimTrail.length - 1; i >= 0; i--) if (aimTrail[i].t <= want) return aimTrail[i];
    return aimTrail[0];
}

// ============================================================================
// BULLETS
// ============================================================================
// Does the segment p0->p1 pass through the box b grown by margin m? (slab test)
function segmentHitsBox(p0, p1, b, m) {
    let tMin = 0, tMax = 1;
    for (const [k, lo, hi] of [['x', b.minX - m, b.maxX + m], ['y', b.minY - m, b.maxY + m], ['z', b.minZ - m, b.maxZ + m]]) {
        const d = p1[k] - p0[k];
        if (Math.abs(d) < 1e-9) { if (p0[k] < lo || p0[k] > hi) return false; continue; }
        let t0 = (lo - p0[k]) / d, t1 = (hi - p0[k]) / d;
        if (t0 > t1) [t0, t1] = [t1, t0];
        tMin = Math.max(tMin, t0);
        tMax = Math.min(tMax, t1);
        if (tMin > tMax) return false;
    }
    return true;
}

// A burst: BURST_SIZE rounds leaving together from muzzles spread across the wing, all on the same line of sight,
// so they travel as a visible group. Costs that many off the counter. Driven from the frame loop, so the rate is
// the same however the key repeats.
function fireGun() {
    if (gunAmmo < BURST_SIZE) return false;
    gunAmmo -= BURST_SIZE;
    const f = aimForward();
    for (let i = 0; i < BURST_SIZE; i++) {
        const off = (i - (BURST_SIZE - 1) / 2) * 0.25;
        if (bullets.length >= MAX_BULLETS) bullets.shift(); // Drop the oldest
        bullets.push(new Bullet(playerToWorld({x: off, y: 0, z: 0.25}), f));
    }
    playShootSound();
    return true;
}

// Flies along the ship's own forward axis at the moment of firing
class Bullet {
    constructor(pos, dir) {
        this.x = pos.x; this.y = pos.y; this.z = pos.z;
        this.prev = {...pos};
        this.start = {...pos};
        this.vx = dir.x * BULLET_SPEED; this.vy = dir.y * BULLET_SPEED; this.vz = dir.z * BULLET_SPEED;
    }

    update(dt) {
        this.prev = {x: this.x, y: this.y, z: this.z};
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        this.z += this.vz * dt;
    }

    // Gone after travelling the spawn distance, or if it leaves the view
    shouldDestroy() {
        return Math.hypot(this.x - this.start.x, this.y - this.start.y, this.z - this.start.z) > Landscape.maxSpawnZ ||
               this.z <= 0.5 || offScreen(toView(this));
    }

    // Swept: this frame's travel segment vs. the object's box (which already covers the object's own travel),
    // so a fast bullet can't step over a close, fast object between frames.
    collidesWith(obj) {
        return segmentHitsBox(this.prev, this, obj.bounds(), 0.1); // margin = bullet half-size + slack
    }
}

// Get out. The airframe keeps its colour and its heading; only its pilot is missing.
function ejectPilot() {
    const hulk = new ObjectInstance(currentShape, playerX, playerY, playerZ + 1, FOREGROUND, false);
    hulk.vx = Math.sin(playerAngleXZ) * 2;
    hulk.vz = EJECT_PLANE_RUN;
    hulk.hit = true;            // What the crossing-aircraft loop calls a stricken airframe
    hulk.vy = 0;
    hulk.fallVy = EJECT_PLANE_DIVE;
    hulk.fallG = EJECT_PLANE_FALL; // Only this one: a shot-down aircraft still drops like a shot-down aircraft
    hulk.turn = rand(0.1, 0.3) * (Math.random() < 0.5 ? -1 : 1); // Nobody is flying it: it falls away on a curve
    hulk.spin = {roll: 0, pitch: 0};
    hulk.spinRate = {roll: rand(-2.5, 2.5), pitch: rand(0.5, 1.5)};
    hulk.doomTimer = Infinity;  // Already hit: nothing more is coming for it
    hulk.trailTimer = 0;
    hulk.turbine = null;
    hulk.whistle = startFallWhistle(hulk);
    Backdrop.craft.push(hulk);

    shipState = 'ejected';
    ejectLock = EJECT_LOCKOUT;
    seatVy = EJECT_BOOST;
    chuteTimer = 0;
    playerAngleXZ = playerAngleYZ = playerAngleXY = shipPitch = 0;
    playEjectSound();
}

function restartGame() {
    playerZ = SHIP_BASE_Z + 1;
    // Pick somewhere with a clear run ahead, not just a safe height. Setting the height from the ground a
    // dozen units out cleared whatever was underneath and left you pointed straight at whatever stood just
    // beyond it, which is a peak in the face about two seconds later.
    // Dead centre first, then either side of it: the drones come down the middle of the corridor, so that is
    // where you start unless the ground right there is impossible. Stepping from -RESTART_SEARCH upward never
    // tried nought at all and put every run a little off to one side.
    playerX = 0;
    let bestRise = Infinity;
    for (const x of [0, -RESTART_SEARCH, RESTART_SEARCH]) { // Centre first, so it wins anything close
        let worst = 0;
        for (let d = 0; d <= RESTART_LOOK; d += 4) worst = Math.max(worst, Terrain.groundAt(x, playerZ + d));
        // Has to be clearly better to be worth starting off the line, or half the runs begin to one side
        // over a difference of a few centimetres of hill.
        if (worst < bestRise - RESTART_MARGIN) { bestRise = worst; playerX = x; }
    }
    // Clear of whatever is underneath, and of whatever is about to arrive. A fixed height was fine when the
    // ground topped out at 1.8, but a massif can stand well above that: restarting inside one put the ship
    // under the surface, which crashed it on the first frame and again on every restart after that.
    playerY = bestRise + RESTART_CLEARANCE;
    levelView();
    playerAngleXZ = 0;
    playerAngleYZ = 0;
    shipPitch = 0;
    climbVy = 0;
    playerAngleXY = 0;
    throttle = 1;
    aimXZ = aimYZ = aimXY = 0;
    pullProgress = 0;
    ice = 0;
    recoveryCharges = RECOVERY_START;
    aimTrail.length = 0;
    breakEnergy = 1;
    breakTimer = 0;
    breakDir = 1;
    breakSide = 0;
    missileAmmo = MISSILE_AMMO_START;
    shipState = 'flying';
    fallVy = 0;
    cameraSettle = 0;
    bullets.length = 0;
    gunAmmo = GUN_AMMO_MAX;
    fireTimer = 0;
    puffs.length = 0;
    sparks.length = 0;
    shells.length = 0;
    missiles.length = 0;
    playerMissiles.length = 0;
    Backdrop.batteries.length = 0;
    Backdrop.tracers.length = 0;
    for (const c of Backdrop.craft) { stopFallWhistle(c.whistle); stopTurbine(c.turbine); } // Or they carry into the new run
    Backdrop.craft.length = 0;
    score = 0;
    distanceFlown = 0;
    pilotOut = false;
    pilotFade = 0;
    wreckSink = 0;
    wreckShape = null;
    cameraLocked = false;
    ejectTimer = 0;
    ejectLock = 0;
    for (const o of Landscape.objects) { stopFallWhistle(o.whistle); stopDroneEngine(o.engine); }
    for (const w of fadingVoices) stopFallWhistle(w);               // Including ones already out of sight
    fadingVoices.length = 0;
    for (const e of fadingEngines) stopDroneEngine(e);
    fadingEngines.length = 0;
    Landscape.objects = [];
    Landscape.spawnTimer = 0;
    graceTimer = GRACE_TIME;
    graceLabel = 'GET READY';
    silenceSfx(); // Nothing from the run that just ended carries over: flybys, explosions, reverb tail and all
    antennaDownTimer = 0;
    Scenery.antennaTimer = 0;
    Scenery.installTimer = 0;
    Pickups.objects.length = 0;
    for (const p of Pickups.planes) stopTurbine(p.turbine);
    Pickups.planes.length = 0;
    Pickups.spawnTimer = 0;
    // Clear anything close enough to be an immediate threat, and stand the gun crews down
    // Companions count as part of what they hang on, or the sweep took the radar's mast and left its panel
    // turning in mid-air over nothing. They are not solid, so the plain test kept every one of them.
    Scenery.objects = Scenery.objects.filter(o => (!o.solid && !o.companion) || o.z > GRACE_CLEAR);
    if (Scenery.objects.length < PREFILL_TREES) Scenery.prefill(); // A fresh run opens on a furnished view
    for (const o of Scenery.objects) {
        if (o.cannon) o.cannon.timer = 0;
        if (o.launcher) o.launcher.timer = 0;
    }
}

// ============================================================================
// LANDSCAPE OBJECT INSTANCE
// ============================================================================
// Approach speed of everything in the world: closer = faster, scaled by throttle
const WORLD_BASE_SPEED = 6.0;
const WORLD_ACCEL = 10.0;    // Extra speed near the camera; kept modest so things don't vanish the moment they pass the ship
// The higher the camera, the slower the ground seems to pass. Capped, because past a point the world stops
// flowing altogether and everything that spawns simply piles up in front of you instead of going by.
const ALTITUDE_SLOW = 0.15, ALTITUDE_SLOW_CAP = 10;
function worldSpeed(z) {
    const slow = 1 + ALTITUDE_SLOW * Math.min(ALTITUDE_SLOW_CAP, Math.max(0, cameraY));
    return (WORLD_BASE_SPEED + WORLD_ACCEL / Math.max(z, 0.1)) * throttle / slow;
}

// With the ship down the world stops flowing, and everything that spawns on the flow stopped with it: you
// lost, but the war did not end. The three that keep going while you are wrecked all arrive under their own
// power -- the batteries are already out there, and the drones and the high traffic fly in -- so they still
// turn up with the ground standing still.
const WRECK_SCENE = 0.4;   // Fraction of the usual rate things keep happening at once you are down
// Drones do not get a share of it: they get a gap of their own, because they are the one thing that comes to
// you rather than going on in the distance. Any rate tied to the rest of the scene read as a procession
// overhead instead of the odd one passing a long way off.
const WRECK_DRONE_GAP = [20, 50]; // Seconds between drones once you are down
const sceneRate = () => shipState === 'wreck' ? WRECK_SCENE : throttle;

// Nothing appears at full strength. Spawns happen a long way out but still pop into existence against the
// sky, which reads as a glitch rather than as distance. Everything built here starts invisible and comes up
// over SPAWN_FADE seconds instead, by which time it has closed far enough that you accept it was always there.
const SPAWN_FADE = 2.5;
const FADE_RATE = 1 / SPAWN_FADE;

class ObjectInstance {
    constructor(shape, x, y, z, color, solid = true, groundY = GROUND_Y) {
        this.alpha = 0;         // Fades up to baseAlpha; anything that must appear at once sets alpha itself
        this.shape = shape;
        this.x = x;
        this.y = y;
        this.z = z;
        this.prevZ = z;
        this.color = color;
        this.solid = solid;     // Can the ship crash into it?
        this.groundY = groundY; // Terrain height under it; rides the flow with it, so fixed at spawn
    }

    update(dt) {
        this.prevZ = this.z;
        if (this.between) { // Pinned at a fraction between two terrain rows: rides the drawn surface exactly
            const {a, b, f} = this.between;
            this.z = a.z + f * (b.z - a.z);
        } else {
            // selfSpeed is an aircraft's own airspeed, added to the world flow: they are flying at you, so they
            // close faster than the scenery does. When the ship is down and the flow stops they keep coming on their own.
            this.z -= (worldSpeed(this.z) + (this.selfSpeed || 0)) * dt;
        }
        // Anything flying its own course has to clear the ground. It looks ahead along its track, climbs to
        // get over what is coming and settles back to its cruising height afterwards, and in the last resort
        // is pushed up hard: a drone inside a hill is worse than one that jumps.
        // ...unless it is already going down. A dead drone does not fly, and holding it clear of the ground
        // meant it skimmed the surface for ever instead of going in, because the impact test waits for its
        // height to reach the ground.
        if (this.cruiseY !== undefined && !this.downed && !this.hit) {
            const look = Terrain.groundAt(this.x, Math.max(0.5, this.z - AIRCRAFT_LOOKAHEAD));
            const under = Terrain.groundAt(this.x, this.z);
            const want = Math.max(this.cruiseY, look + AIRCRAFT_CLEAR, under + AIRCRAFT_CLEAR);
            this.y += (want - this.y) * (1 - Math.exp(-AIRCRAFT_CLIMB * dt));
            this.y = Math.max(this.y, under + AIRCRAFT_FLOOR);
        }
        if (this.weave) { // Hostile aircraft weave along, and roll hard away when something is tracking them
            // Eased into, not switched. The weave factor scales the amplitude, so flipping it the instant
            // something locks on teleported the drone sideways by the difference: it arrived at the new
            // track rather than flying onto it. Easing it keeps the position continuous, so the break reads
            // as the aeroplane accelerating into a turn it carries through.
            const hard = this.evading ? EVADE_FACTOR : 1;
            this.weave.k = (this.weave.k ?? 1) + (hard - (this.weave.k ?? 1)) * (1 - Math.exp(-EVADE_EASE * dt));
            const k = this.weave.k;
            this.weave.phase += this.weave.rate * k * dt;
            this.x = this.weave.x0 + Math.sin(this.weave.phase) * this.weave.amp * k;
            // Bank into whichever way it is going, steeply when breaking. This is what the evasion reads as:
            // the aircraft rolls up on a wing rather than teleporting sideways.
            const into = Math.sign(Math.cos(this.weave.phase)) || 1;
            const want = -into * (this.evading ? BANK_BREAK : BANK_CRUISE);
            this.bank = (this.bank || 0) + (want - (this.bank || 0)) * (1 - Math.exp(-4 * dt));
        }
        if (this.vx) this.x += this.vx * dt; // Sliced cloud pieces drift apart; aircraft fly their own heading
        if (this.vy) this.y += this.vy * dt;
        if (this.vz) this.z += this.vz * dt;
        if (this.highCloud) this.baseAlpha = CLOUD_ALPHA * highCloudFade(this.y); // Fades with the climb and the descent
        const full = this.baseAlpha ?? 1;
        if (this.alpha !== full) { // Eases toward it either way: fading in, recovering from a slice, dimming on the way down
            // Proportional, so a faint cloud takes as long to arrive as a solid tree: a flat rate let anything
            // drawn at 0.3 finish in under a second, which is the pop this was meant to remove. Scaled by
            // whichever end is larger, or dimming toward a near-zero target would crawl.
            const k = Math.max(this.alpha, full, 0.08) * (this.fadeRate ?? FADE_RATE) * dt;
            this.alpha = this.alpha < full ? Math.min(full, this.alpha + k) : Math.max(full, this.alpha - k);
        }
        // Toppling, until its head finds something. Not until it is flat: flat is only where a thing comes
        // to rest if the ground it fell onto is level with the ground it stood on. Off the side of a hill
        // there is nothing under it at the horizontal and it carries on round, past level, until it lies
        // against the slope. Gravity keeps pulling the whole way, which is what sin does up to half a turn.
        if (this.fall && !this.fall.landed && this.fall.angle < TOPPLE_MAX) {
            // A uniform rod pivoting about its foot: 3g/2L times the sine of how far over it has got. Tall
            // falls slow and short falls fast, out of the height rather than out of a tuned constant, and
            // the pull is nothing while it is still upright and everything as it comes down flat.
            this.fall.rate += 1.5 * GRAVITY / this.fall.len * Math.sin(this.fall.angle) * dt;
            const next = Math.min(TOPPLE_MAX, this.fall.angle + this.fall.rate * dt);
            // Flat is not the only place a thing can land. Falling onto rising ground it meets it sooner, and
            // without this a tall mast toppling into a hillside simply went through it: the rotation knows
            // where its own base is and nothing else. Stopped at the last angle that was still clear, which
            // is at most one frame of overlap.
            if (this.fall.tip && this.underGroundAt(this.fall.tip, next)) this.fall.landed = true; // Stays put
            else this.fall.angle = next;
        }
    }

    // Start toppling sideways (dir = +1 or -1) around the ground point under this object
    // `swing` makes it a pendulum rather than a constant acceleration: the pull is what gravity actually
    // gives you, nothing at all while it is still upright and most of it as it comes down flat. That is what
    // a tall mast going over looks like -- it hardly seems to move for the first few seconds.
    // `kick` is the only thing here that is not physics: a rod standing exactly upright has no turning
    // moment at all and would stand there for ever, so whatever knocked it over has to supply the first
    // nudge. Everything after that comes out of gravity and the thing's own height.
    topple(dir, kick = 0.3) {
        // The highest point is the one that sweeps furthest, so it is the one that finds the ground first
        const tip = this.shape.vertices.reduce((a, b) => (b.y > a.y ? b : a), this.shape.vertices[0]);
        this.fall = {dir, angle: 0, rate: kick, tip, len: Math.max(0.3, tip.y)};
        this.solid = false;
    }

    // Where a local point ends up at some angle of topple, and whether that is inside the land
    underGroundAt(v, angle) {
        const rx = v.x, ry = v.y + this.y - this.groundY;
        const c = Math.cos(this.fall.dir * angle), sn = Math.sin(this.fall.dir * angle);
        const x = this.x + rx * c + ry * sn, y = this.groundY + ry * c - rx * sn;
        return y <= Terrain.groundAt(x, this.z);
    }

    toWorld(v) {
        if (this.spin) v = rotate_xy(rotate_yz(v, this.spin.pitch), this.spin.roll); // Tumbling about its own centre
        if (this.bank) v = rotate_xy(v, this.bank);                                  // Rolled up on a wing
        if (this.yaw) v = rotate_xz(v, this.yaw);                                    // Pointing along its heading
        const w = translate(v, this.x, this.y, this.z);
        if (!this.fall) return w;
        const rx = w.x - this.x, ry = w.y - this.groundY;
        const a = this.fall.dir * this.fall.angle, c = Math.cos(a), sn = Math.sin(a);
        return {x: this.x + rx * c + ry * sn, y: this.groundY + ry * c - rx * sn, z: w.z};
    }

    // World-space box covering everywhere the object was during this frame
    bounds() {
        const b = bounds(this.shape, v => this.toWorld(v));
        b.maxZ += this.prevZ - this.z;
        return b;
    }

    passedCamera() {
        return this.z < 0.5;
    }

    isOffScreen() {
        return offScreen(toView(this));
    }
}

// Is a view-space point behind the camera or well outside the canvas?
function offScreen(t, margin = 100) {
    if (t.z <= 0) return true;
    const s = screen(project(t));
    return s.x < -margin || s.x > game.width + margin ||
           s.y < -margin || s.y > game.height + margin;
}

// ============================================================================
// LANDSCAPE MANAGER
// ============================================================================
const Landscape = {
    objects: [],
    spawnTimer: 0,
    spawnInterval: 3.6, // Seconds between spawns. Was 1.0, which held about 3 enemies in view at all times
    // Spawn distance: the higher the camera, the farther the ground stays in view, so spawn farther out
    get maxSpawnZ() { return Math.min(110, 50 + 30 * Math.max(0, cameraY)); },
    wreckGap: 0,
    spawnRangeX: 2.5,   // Objects spawn in -spawnRangeX..+spawnRangeX: this is the corridor
    // Clear of the highest ground, or they fly into hillsides and vanish behind them
    // Clearance from the ground where it is spawning, not from the tallest mountain anywhere: tying it to the
    // global maximum put every drone up at the mountain tops while the player cruised near the plain.
    spawnClear: 1.6,
    spawnBand: 4.0,   // How thick the band they fly in is, measured up from their clearance height
    color: "#C0504A",

    shapes: [Drone, Drone, Bomber], // Drones are the common sight, bombers the occasional one

    spawn() {
        const shape = this.shapes[Math.floor(Math.random() * this.shapes.length)];
        const x = rand(-this.spawnRangeX, this.spawnRangeX);
        const floorY = Terrain.groundAt(x, this.maxSpawnZ) + this.spawnClear;
        const y = rand(floorY, Math.max(floorY + 0.5, GROUND_Y + this.spawnBand));
        // Nearer in when you are down: with the flow stopped a drone sent in from the usual distance would
        // take ten seconds to cross it, and the point of it is that something goes past while you watch.
        const o = new ObjectInstance(shape, x, y, shipState === 'wreck' ? rand(25, 40) : this.maxSpawnZ, this.color);
        o.weave = {phase: rand(0, Math.PI * 2), rate: rand(0.6, 1.4), amp: rand(0.3, 0.9), x0: x}; // Jinking, not on rails
        o.selfSpeed = rand(3.5, 5.5); // Airspeed on top of the flow: roughly 1.6x the speed the ground goes by
        o.cruiseY = o.y;              // The height it would rather be at; it climbs off this to clear terrain
        o.strafe = {timer: rand(0, STRAFE_COOLDOWN), left: 0, gap: 0, v: {x: 0, y: 0, z: -SHELL_SPEED}};
        this.objects.push(o);
    },

    // A drone close enough and roughly lined up makes a firing pass: a short burst down its own nose, then it
    // has to come round again. The rounds are the ground guns' shells, so they hit you the same way and the
    // break is the same answer. One line per pass, like the C-RAM: a cone would be undodgeable at this range.
    // A round's velocity from a drone's nose toward where you were, plus whatever aim error is being carried
    strafeLine(nose, off) {
        const was = laggedAim();
        const d = {x: was.x + off.x - nose.x, y: was.y + off.y - nose.y, z: playerZ - nose.z};
        const len = Math.hypot(d.x, d.y, d.z) || 1;
        return {x: d.x / len * SHELL_SPEED, y: d.y / len * SHELL_SPEED, z: d.z / len * SHELL_SPEED};
    },

    strafeRun(o, dt) {
        if (!o.strafe || o.downed || shipState !== 'flying' || graceTimer > 0) return;
        if (o.strafe.left > 0) { // Feeding out a pass already
            o.strafe.gap -= dt;
            if (o.strafe.gap > 0) return;
            o.strafe.gap = STRAFE_GAP;
            o.strafe.left--;
            const nose = {x: o.x, y: o.y, z: o.z - 0.3}; // Firing forward, which is toward the camera
            // The same gun the emplacements fire, aimed the same way: at where you were rather than where you
            // are, and walked onto you a little per round off the error the pass opened with. Solving afresh
            // for your exact position every round put all five on the same point, and sitting still was fatal.
            const want = this.strafeLine(nose, ZERO_OFF);
            const k = STRAFE_TRACK;
            let v = {x: o.strafe.v.x + (want.x - o.strafe.v.x) * k,
                     y: o.strafe.v.y + (want.y - o.strafe.v.y) * k,
                     z: o.strafe.v.z + (want.z - o.strafe.v.z) * k};
            const vl = Math.hypot(v.x, v.y, v.z) || 1;  // Keep the muzzle velocity, only turn it
            v = {x: v.x / vl * SHELL_SPEED, y: v.y / vl * SHELL_SPEED, z: v.z / vl * SHELL_SPEED};
            o.strafe.v = v;
            shells.push({...nose, prev: {...nose}, vx: v.x, vy: v.y, vz: v.z, life: 4});
            muzzleFlash(nose, {x: v.x / SHELL_SPEED, y: v.y / SHELL_SPEED, z: v.z / SHELL_SPEED});
            return;
        }
        o.strafe.timer += dt;
        const d = Math.hypot(o.x - playerX, o.y - playerY, o.z - playerZ);
        if (o.strafe.timer < STRAFE_COOLDOWN || d < STRAFE_RANGE[0] || d > STRAFE_RANGE[1]) return;
        // Only from in front and roughly on the nose: a drone abeam of you is not making a pass
        if (o.z <= playerZ || Math.abs(o.x - playerX) > STRAFE_CONE || Math.abs(o.y - playerY) > STRAFE_CONE) return;
        o.strafe.timer = 0;
        o.strafe.left = STRAFE_ROUNDS;
        o.strafe.gap = 0;
        // Where the first round goes: off by the scatter, and the stream walks in from there
        o.strafe.v = this.strafeLine({x: o.x, y: o.y, z: o.z - 0.3},
            {x: rand(-STRAFE_SCATTER, STRAFE_SCATTER), y: rand(-STRAFE_SCATTER, STRAFE_SCATTER)});
        playBatteryBurst(o, STRAFE_ROUNDS, STRAFE_GAP, REACH.FAR, CRAM_BOOST);
    },

    // Spawn and move. Removal happens in cull(), after collisions are checked.
    update(dt) {
        if (shipState === 'wreck') {
            // Kept armed while you are flying, so going down does not immediately send one over
            this.wreckGap -= dt;
            if (this.wreckGap <= 0) { this.wreckGap = rand(...WRECK_DRONE_GAP); this.spawn(); }
        } else {
            this.wreckGap = rand(...WRECK_DRONE_GAP);
            this.spawnTimer += dt * throttle;
            if (this.spawnTimer >= this.spawnInterval && graceTimer <= 0) {
                this.spawn();
                this.spawnTimer = 0;
            }
        }
        for (const obj of this.objects) if (obj.downed) this.fallApart(obj, dt); // Before the move, so vy lands this frame
        const wrecked = shipState === 'wreck';
        // A drone breaks when it sees your guns on it, the same as when a missile is tracking it. The cone is
        // tight, so it is tracking you back rather than reacting to you pointing roughly its way.
        const aim = aimForward(), muzzle = playerToWorld({x: 0, y: 0, z: 0.25});
        // Engine voices for the nearest few: anything further is inaudible anyway, and this bounds the node count
        const ranked = this.objects.filter(o => o.weave && !o.downed)
            .map(o => ({o, d: Math.hypot(o.x - playerX, o.y - playerY, o.z - playerZ)}))
            .sort((a, b) => a.d - b.d);
        const audible = [];
        for (const e of ranked) { // Harder to start a voice than to keep one, so they cannot flicker on and off
            if (audible.length >= ENGINE_VOICES) break;
            if (e.d < ENGINE_RANGE * (e.o.engine ? 1.25 : 1)) audible.push(e);
        }
        const keep = new Set(audible.map(e => e.o));
        for (const obj of this.objects) if (obj.engine && !keep.has(obj)) { stopDroneEngine(obj.engine); obj.engine = null; }
        for (const {o} of audible) {
            if (!o.engine) o.engine = startDroneEngine(o);
            updateDroneEngine(o.engine, o, dt, wrecked ? 2.4 : 1); // Lying on the deck they are far more present
        }

        for (const obj of this.objects) {
            obj.update(dt);
            this.strafeRun(obj, dt);
            obj.evading = false; // Re-set each frame by anything aiming at it
            if (obj.weave && !obj.downed && shipState === 'flying') {
                const dx = obj.x - muzzle.x, dy = obj.y - muzzle.y, dz2 = obj.z - muzzle.z;
                const len = Math.hypot(dx, dy, dz2);
                if (len > 2 && len < GUN_EVADE_RANGE && (dx * aim.x + dy * aim.y + dz2 * aim.z) / len > GUN_EVADE_DOT) {
                    obj.evading = true; // Your gun line is on it
                }
            }
        }
    },

    // A downed drone picking up speed, rolling, and trailing fire and smoke behind it
    fallApart(o, dt) {
        o.fallVy = Math.max(o.fallVy - FALL_GRAVITY * dt, o.fallTerminal);
        o.vy = o.fallVy;
        o.spin.roll += o.spinRate.roll * dt;
        o.spin.pitch += o.spinRate.pitch * dt;
        updateFallWhistle(o.whistle, -o.vy, 0.05, 0.5); // Short drop and close by: straight in, and louder
        o.trailTimer += dt;
        while (o.trailTimer >= 0.06) {
            o.trailTimer -= 0.06;
            const r = () => rand(0.04, 0.09), life = rand(0.8, 1.6);
            const color = Math.random() < 0.35 ? FIRE.colors[Math.floor(Math.random() * 3)] : "#4A4A4A";
            puffs.push({shape: box("Trail", r(), r(), r()), x: o.x, y: o.y, z: o.z,
                vy: rand(0.2, 0.6), life, maxLife: life, alpha: 1, color});
        }
    },

    cull() {
        for (let i = this.objects.length - 1; i >= 0; i--) {
            const obj = this.objects[i];
            if (obj.downed) { // Goes in where it falls
                const g = Terrain.groundAt(obj.x, obj.z);
                if (obj.y <= g) {
                    const at = {x: obj.x, y: g, z: obj.z};
                    // Give the blast the whistle's own delay so the two land together, not a beat apart
                    const whistleDelay = obj.whistle ? obj.whistle.delay : undefined;
                    stopFallWhistle(obj.whistle);
                    explode({shape: obj.shape, ...at}, undefined, ["#8A6A60", ...FIRE.colors]);
                    smokeBurst(at, 10);
                    playHitSound(at, whistleDelay, obj.shape);
                    this.objects.splice(i, 1);
                    continue;
                }
            }
            if (obj.passedCamera()) {
                releaseFallWhistle(obj.whistle);   // Still going down somewhere behind you
                releaseDroneEngine(obj.engine, shipState === 'wreck'); // And still audible going away
                obj.engine = null;
                this.objects.splice(i, 1); // Got past you, silently
            } else if (obj.isOffScreen()) {
                releaseFallWhistle(obj.whistle);
                releaseDroneEngine(obj.engine, shipState === 'wreck');
                obj.engine = null;
                this.objects.splice(i, 1); // Drifted out of view, no sound
            }
        }
    }
};

// ============================================================================
// SCENERY (pines on the ground are solid, clouds are not)
// ============================================================================
const Scenery = {
    objects: [],
    treeTimer: 0,
    cloudTimer: 0,
    antennaTimer: 0,
    installTimer: 0,
    installInterval: 11.0,  // Seconds between the non-gun installations
    blinkT: 0,
    treeInterval: 0.4,
    cloudInterval: 1.7, // Each one is a cluster, so they still come less often than trees
    antennaInterval: 40.0,

    // A radio mast, pinned to the terrain like a tree, with a warning beacon on top
    // Installations that are not guns: things worth a detour, or worth shooting on the way past.
    spawnInstallation() {
        const between = spawnPair();
        const z = between.a.z + between.f * (between.b.z - between.a.z);
        const roll = Math.random();
        if (roll < 0.2) this.spawnRadar(between, z);
        else if (roll < 0.4) this.spawnPylons(between, z);
        else if (roll < 0.6) this.spawnMammut(between, z);
        else if (roll < 0.8) this.spawnMast(AmMastShape, "#B8C0C8", between, z, 9);
        else this.spawnMast(CellShape, "#9AA6A0", between, z, 7);
    },

    // A mast with a panel that turns. The panel is its own object with its own transform, so spinning it is
    // a number per frame rather than a rebuilt shape.
    spawnRadar(between, z) {
        const x = drySpot(() => playerX + rand(-7, 7), z);
        if (x === null) return;
        const g = Terrain.groundAt(x, z);
        const mast = new ObjectInstance(RadarMast, x, g, z, "#9AA6B0", true, g);
        mast.between = between;
        mast.installation = true;
        const panel = new ObjectInstance(RadarPanel, x, g + RADAR_H, z, "#9AA6B0", false, g);
        panel.between = between;
        panel.companion = true; // Goes when the mast goes
        panel.radar = {angle: rand(0, Math.PI * 2)};
        panel.toWorld = function (v) { return translate(rotate_xz(v, this.radar.angle), this.x, this.y, this.z); };
        this.objects.push(mast, panel);
    },

    // A line of pylons running across your path rather than along it, so the wires span the way you are
    // going. That gives you the choice the obstacle is for: under the wires, or over the towers.
    spawnPylons(between, z) {
        const x0 = playerX + rand(-10, 10);
        const built = [];
        for (let i = 0; i < PYLON_RUN; i++) {
            const px = x0 + (i - (PYLON_RUN - 1) / 2) * PYLON_GAP;
            const g = Terrain.groundAt(px, z);
            const p = new ObjectInstance(PylonShape, px, g, z, "#8894A0", true, g);
            p.between = between;
            p.installation = true;
            this.objects.push(p);
            built.push(p);
        }
        for (let i = 0; i + 1 < built.length; i++) {
            const a = built[i], b = built[i + 1];
            const span = b.x - a.x, midX = (a.x + b.x) / 2, baseY = (a.groundY + b.groundY) / 2;
            // One object carrying both wires, sagging between the crossarm tips of the pair it belongs to
            const v = [], e = [];
            for (const side of [-1, 1]) {
                const base = v.length;
                for (let k = 0; k <= WIRE_POINTS; k++) {
                    const f = k / WIRE_POINTS;
                    const sag = Math.sin(f * Math.PI) * WIRE_SAG;
                    const y = a.groundY + (b.groundY - a.groundY) * f + PYLON_WIRE_Y - sag - baseY;
                    v.push({x: -span / 2 + f * span, y, z: side * PYLON_ARM});
                    if (k) e.push([base + k - 1, base + k]);
                }
            }
            // Not solid: a span is cable, not a structure. It was a target in its own right, so shooting a
            // tower often took the next span with it as a separate kill, complete with debris, instead of
            // letting it come down the way a cable does.
            const w = new ObjectInstance(new Shape3D("Wire", v, e), midX, baseY, z, "#6F7A84", false, baseY);
            w.between = between;
            w.anchors = [a, b];  // Lose one and that end of it drops; lose both and the whole thing does
            w.span = span;
            // Local height of each end, which is where the crossarm holds it. Pivoting about y=0 instead --
            // the wire's own origin, down at ground level -- swung the held end through an arc of its own.
            w.endY = [a.groundY + PYLON_WIRE_Y - baseY, b.groundY + PYLON_WIRE_Y - baseY];
            // Swung about whichever end is still standing. Rigid, about the surviving crossarm, so the far
            // end describes an arc down to the ground and the near end stays exactly where it was attached.
            w.toWorld = function (v2) {
                if (!this.droop) return translate(v2, this.x, this.y, this.z);
                const px = this.pivot * this.span / 2, py = this.endY[this.pivot > 0 ? 1 : 0];
                const a2 = this.droop * this.pivot, c = Math.cos(a2), sn = Math.sin(a2);
                const dx = v2.x - px, dy = v2.y - py;
                return translate({x: px + dx * c - dy * sn, y: py + dy * c + dx * sn, z: v2.z},
                                 this.x, this.y, this.z);
            };
            this.objects.push(w);
        }
    },

    // Both towers are the same spawn: stand it on dry ground somewhere off the lane and mark it burnable.
    // `reach` is how far out it may sit, since a guyed mast needs room for its anchors.
    spawnMast(shape, color, between, z, reach) {
        const x = drySpot(() => playerX + rand(-reach, reach), z);
        if (x === null) return;
        const g = Terrain.groundAt(x, z);
        const m = new ObjectInstance(shape, x, g, z, color, true, g);
        m.between = between;
        m.installation = true;
        this.objects.push(m);
        // Anything this tall carries a light. Height off the shape, so it stays on top of whichever it is.
        const beacon = new ObjectInstance(BeaconShape, x, g + bounds(shape, v => v).maxY, z, "#FF2020", false, g);
        beacon.between = between;
        beacon.beacon = true;
        beacon.companion = true; // Goes with the tower
        this.objects.push(beacon);
    },

    // Wide enough to be worth steering round rather than over, and it stands on the ground, not half-sunk
    spawnMammut(between, z) {
        const x = drySpot(() => playerX + rand(-7, 7), z);
        if (x === null) return;
        const g = Terrain.groundAt(x, z);
        const m = new ObjectInstance(MammutShape, x, g, z, "#8A8F84", true, g);
        m.between = between;
        m.installation = true;
        this.objects.push(m);
    },

    spawnAntenna() {
        const between = spawnPair();
        const z = between.a.z + between.f * (between.b.z - between.a.z);
        const x = drySpot(() => playerX + rand(-6, 6), z);
        if (x === null) return;
        const g = Terrain.groundAt(x, z);
        const shape = Math.random() < DISH_CHANCE ? DishShape : AntennaShape;
        const mast = new ObjectInstance(shape, x, g, z, "#C8C8C8", true, g);
        mast.critical = true;
        mast.between = between;
        // A relay is the thing this invasion is about, so it does not sit out there unguarded. Emplacements
        // go in around its base at once, and the batteries keep spawning faster for as long as it is in view.
        // Strung out along the approach rather than piled around the base, so you meet them one at a time
        for (let i = 0; i < RELAY_GUARD; i++) {
            const gx = playerX + offLane();
            (Math.random() < 0.65 ? Cannons : Launchers).spawnAt(gx, rowPairAt(z - (i + 1) * GUN_MIN_GAP));
        }
        // Taken from the shape rather than written in: a literal height left the dish's light hanging in the
        // air above it, and would go wrong again the next time either silhouette changed.
        const beacon = new ObjectInstance(BeaconShape, x, g + bounds(shape, v => v).maxY, z, "#FF2020", true, g);
        beacon.between = between;
        beacon.beacon = true;
        this.objects.push(mast, beacon);
    },

    // Trees spawn one at a time across the whole visible width, anywhere between the two farthest terrain rows,
    // so they scatter in depth instead of lining up on a row.
    // Scatter scenery across the rows that already exist, so a new run opens on a furnished landscape rather
    // than on bare ground that fills in over the following twenty seconds.
    prefill() {
        const rows = Terrain.rows;
        if (rows.length < 3) return;
        for (let i = 0; i < PREFILL_TREES; i++) this.spawnTree(1 + Math.floor(Math.random() * (rows.length - 2)));
        for (let i = 0; i < PREFILL_CLOUDS; i++) this.spawnCloud(rand(0.25, 1) * Landscape.maxSpawnZ);
    },

    // `rowIndex` places it on an existing row pair instead of at the far edge, for prefill
    spawnTree(rowIndex) {
        const rows = Terrain.rows;
        const between = rowIndex === undefined ? spawnPair()
            : {a: rows[rowIndex - 1], b: rows[rowIndex], f: Math.random()};
        const z = between.a.z + between.f * (between.b.z - between.a.z);
        const x = drySpot(() => cameraX + rand(-1.1, 1.1) * z, z);
        if (x === null) return;
        const g = Terrain.groundAt(x, z);
        const trunk = new ObjectInstance(Trunk, x, g + 0.3, z, "#8B5A2B", true, g);
        trunk.lodShape = TrunkLine; // Far away: a line and a triangle
        trunk.between = between;
        const leaves = new ObjectInstance(Leaves, x, g + 0.5, z, "#2E8B57", true, g);
        leaves.lodShape = LeafTriangle;
        leaves.between = between;
        this.objects.push(trunk, leaves);
    },

    // A cloud is a clump of boxes rather than one slab: fatter in the middle, thinning toward the edges.
    // Each box is its own object, so flying through only carves the parts you actually hit.
    spawnCloud(atZ) {
        // Spawned at a flat rate whatever the altitude; highCloudFade decides whether you can see it yet.
        const upper = Math.random() < CLOUD_HIGH_CHANCE;
        const z0 = atZ !== undefined ? atZ : Landscape.maxSpawnZ * (upper ? CLOUD_HIGH_FAR : 1);
        const cx = cameraX + rand(-1.1, 1.1) * z0;
        const cy = upper ? rand(CLOUD_HIGH_FLOOR, CLOUD_HIGH_CEILING) : rand(CLOUD_FLOOR, CLOUD_CEILING);
        // Higher means bigger, and the upper deck is bigger again: thin and scattered near the floor, towering at
        // the top of the climb, so there is something to fly through the whole way up.
        const band = upper ? [CLOUD_HIGH_FLOOR, CLOUD_HIGH_CEILING] : [CLOUD_FLOOR, CLOUD_CEILING];
        const high = (cy - band[0]) / (band[1] - band[0]);
        const size = upper ? 2.6 + 1.8 * high : 1 + 1.6 * high;
        const spread = size * (upper ? CLOUD_HIGH_SPREAD : 1);
        const flat = upper ? CLOUD_HIGH_FLAT : 1;
        const n = 4 + Math.floor(rand(0, 4) + 4 * high + (upper ? 11 : 0)); // Worst case is CLOUD_MAX_PUFFS
        for (let i = 0; i < n; i++) {
            const a = rand(0, Math.PI * 2), r = Math.sqrt(Math.random()); // Square root keeps them dense in the middle
            const k = (1 - 0.5 * r) * size;                               // Edge puffs are the small ones
            const shape = box("Cloud", rand(0.4, 0.9) * k, rand(0.12, 0.26) * k * flat, rand(0.3, 0.6) * k);
            const puff = new ObjectInstance(shape, cx + Math.cos(a) * r * 1.5 * spread, cy + rand(-0.2, 0.2) * size * flat,
                                            z0 + Math.sin(a) * r * 1.0 * spread, "#FFFFFF", false);
            puff.highCloud = upper;
            puff.fadeRate = 1 / CLOUD_FADE;
            puff.baseAlpha = upper ? CLOUD_ALPHA * highCloudFade(puff.y) : CLOUD_ALPHA; // alpha starts at 0 and climbs to it
            this.objects.push(puff);
        }
    },

    update(dt) {
        for (const obj of this.objects) obj.update(dt); // Move first: a tree spawned on the (already moved) newest row must not move again this frame
        this.treeTimer += dt * throttle;
        this.cloudTimer += dt * throttle;
        // Wider spawn row = more trees per second, so density per area stays about the same. Both the rate and
        // the standing count are capped: from altitude the view is so deep that neither has a natural limit.
        const treeEvery = this.treeInterval / Math.min(TREE_RATE_CAP, Math.ceil(Landscape.maxSpawnZ / 15));
        while (this.treeTimer >= treeEvery) {
            this.treeTimer -= treeEvery;
            if (this.objects.length < SCENERY_CAP - CLOUD_MAX_PUFFS) this.spawnTree(); // Leave room for one whole cloud
        }
        if (this.cloudTimer >= this.cloudInterval) {
            this.cloudTimer = 0;
            if (this.objects.length < SCENERY_CAP - CLOUD_MAX_PUFFS) this.spawnCloud();
        }
        this.installTimer += dt * throttle;
        if (this.installTimer >= this.installInterval && graceTimer <= 0) { this.installTimer = 0; this.spawnInstallation(); }
        // The dish sweeps, until it is not attached to anything any more
        for (const o of this.objects) if (o.radar && !o.cut && !o.grounded) o.radar.angle += RADAR_SPIN * dt;
        // Anything cut loose from whatever was holding it up: a span that lost a tower, a radar panel that
        // came off its mast in one piece. It drops where it was rather than hanging in mid-air.
        for (let i = this.objects.length - 1; i >= 0; i--) {
            const w = this.objects[i];
            // A span is only held up by its towers. Lose one and it drops.
            if (w.anchors && !w.cut && !w.droop) {
                const gone = w.anchors.map(t => !t.solid || !this.objects.includes(t));
                // One end left standing: it hangs from that one. Both gone: nothing is holding it up at all.
                if (gone[0] && gone[1]) { w.cut = true; w.solid = false; w.vy = 0; }
                else if (gone[0] || gone[1]) {
                    w.droop = 1e-4; w.pivot = gone[0] ? 1 : -1; w.solid = false;
                    // The end that came adrift arcs as it parts
                    const free = w.x - w.pivot * w.span / 2;
                    for (const side of [-1, 1]) arcFlash({x: free, y: w.groundY + PYLON_WIRE_Y, z: w.z + side * PYLON_ARM}, true);
                }
            }
            if (w.slack !== undefined) { // A parted tensor, settling onto the ground about its anchor
                if (w.slackT < 1) { // Squared, so it creeps at first and gathers pace like the mast does
                    w.slackT = Math.min(1, w.slackT + dt / TENSOR_FALL);
                    w.slack = w.slackT * w.slackT;
                    // Every point of it moves from where it was strung to where it comes to rest. Its own
                    // vertices, so there is nothing to work out at draw time.
                    for (let i = 0; i < w.strung.length; i++) {
                        const a = w.strung[i], b = w.down[i], v = w.shape.vertices[i];
                        v.x = a.x + (b.x - a.x) * w.slack;
                        v.y = a.y + (b.y - a.y) * w.slack;
                        v.z = a.z + (b.z - a.z) * w.slack;
                    }
                }
                continue;
            }
            if (w.droop) { // Swinging down about the tower that is still there, until it is hanging straight
                if (w.droop < Math.PI / 2) {
                    w.droopVel = (w.droopVel || 0) + WIRE_SWING * Math.cos(w.droop) * dt; // Least pull at the bottom
                    w.droop = Math.min(Math.PI / 2, w.droop + w.droopVel * dt);
                }
                continue;
            }
            if (!w.cut) continue;
            w.vy -= WIRE_FALL * dt;
            const low = bounds(w.shape, v => v).minY;
            if (w.y + low <= Terrain.groundAt(w.x, w.z)) {
                smokeBurst({x: w.x, y: w.y, z: w.z}, 4);
                // A wire on the ground is nothing to look at and goes. A panel is worth leaving lying there.
                if (w.anchors) this.objects.splice(i, 1);
                else { w.cut = false; w.grounded = true; w.vy = 0; w.y = Terrain.groundAt(w.x, w.z) - low; }
            }
        }
        this.antennaTimer += dt * throttle;
        if (this.antennaTimer >= this.antennaInterval && graceTimer <= 0) { this.antennaTimer = 0; this.spawnAntenna(); }
        for (const o of this.objects) { // Emplacements burn where they stood
            if (o.burn === undefined) continue;
            o.burn += dt;
            const base = {x: o.x, y: o.groundY, z: o.z};
            if (o.burn < WRECK_FLAME_TIME) {
                emitPuffs(o.fireKind || WRECK_FIRE, base, dt, o.fireClock);
                for (const hs of o.hotspots) // Burning up the structure, not only around its feet
                    emitPuffs(WRECK_FIRE_HOT, {x: o.x + hs.dx, y: o.y + hs.dy, z: o.z + hs.dz}, dt, hs.clock);
            }
            if (o.burn < WRECK_SMOKE_TIME) emitPuffs(o.smokeKind || WRECK_SMOKE, base, dt, o.smokeClock);
        }
        for (const o of this.objects) if (o.lights) for (const L of o.lights) L.az += L.rate * dt; // Sweeping
        this.blinkT += dt;
        const lit = Math.floor(this.blinkT * 1.4) % 2 === 0; // Warning light, on and off
        for (const o of this.objects) if (o.beacon) o.color = lit ? "#FF3030" : "#5A1010";
    },

    cull() {
        this.objects = this.objects.filter(obj => !obj.passedCamera() && !offScreen(toView(obj), 200));
    }
};

// ============================================================================
// CANNONS: sporadic ground turrets that lead their shots at the ship. They live in Scenery (solid, so the ship
// can ram them and bullets can destroy them) and are pinned to the terrain like trees.
// ============================================================================
const SHELL_SPEED = 9;
const CRAM_BOOST = 3.2; // How much louder a gun on your own patch of ground is than one on the skyline
// Relay towers are defended. A few emplacements go in with the mast, and while one is still standing ahead of
// you the batteries keep spawning at this fraction of their usual interval, so the approach thickens up.
// Emplacements kept landing on top of each other: a tenth of neighbouring pairs were within half a unit and
// nearly a third within eight, so you would break away from one gun straight into the next with the bar spent.
// Nothing may set up this close to something already standing.
const GUN_MIN_GAP = 14;
const gunTooClose = z => Scenery.objects.some(o => (o.cannon || o.launcher) && o.solid && Math.abs(o.z - z) < GUN_MIN_GAP);

// The terrain row pair bracketing a given depth, so a gun can be pinned anywhere along the approach rather
// than only at the far edge where new scenery normally appears.
// Where new scenery goes in. The land is built past the object spawn distance so it has room to fade in, so
// the last row pair in the list is out in the middle of that fade: anything pinned there arrived before the
// ground under it did. This is the pair at the spawn distance proper, which is solid by the time anything
// lands on it. Jittered back by up to a row so they do not all appear at exactly the same depth.
const spawnPair = () => rowPairAt(Landscape.maxSpawnZ - Math.random() * Terrain.SPACING)
    || {a: Terrain.rows[Terrain.rows.length - 2], b: Terrain.rows[Terrain.rows.length - 1], f: Math.random()};

// An x out of a few tries that is not standing in water, or null if this stretch of country is all lake.
// Returning null rather than forcing a spot: the spawn timer comes round again in a second or two, and a
// gap in the scenery where the water is is the point.
function drySpot(pick, z, tries = 6) {
    for (let i = 0; i < tries; i++) { const x = pick(); if (Terrain.dry(x, z)) return x; }
    return null;
}

// The tensors come away from the mast and lie down about their own ground anchors, each swinging in the
// vertical plane it already lay in. Up to the moment it is hit they are edges in the mast's own shape, so
// they have to be handed their own objects here to have anywhere to fall from.
function dropTensors(mast) {
    for (const g of AM_GUYS) {
        const len = Math.hypot(g.dx, g.dy, g.dz);
        const flat = Math.hypot(g.dx, g.dz) || 1e-6;
        const hx = g.dx / flat, hz = g.dz / flat;   // Out along the ground, away from the base
        const wx = -hz, wz = hx;                    // ...and across it, which is where the slack goes
        const amp = rand(0.3, 0.6), waves = rand(1.5, 3.2);
        const strung = [], down = [];
        for (let i = 0; i <= TENSOR_POINTS; i++) {
            const t = i / TENSOR_POINTS;
            strung.push({x: g.dx * t, y: g.dy * t, z: g.dz * t});
            // Where it ends up: the same length of cable covering less ground, so what it loses in reach it
            // takes up in waves. A rigid segment swinging down is a bar, and a tensor is not one.
            const reach = len * TENSOR_HEAP * t;
            const w = Math.sin(t * Math.PI * waves) * amp * Math.sin(t * Math.PI);
            down.push({x: hx * reach + wx * w, y: 0, z: hz * reach + wz * w});
        }
        const e = [];
        for (let i = 1; i <= TENSOR_POINTS; i++) e.push([i - 1, i]);
        const o = new ObjectInstance(new Shape3D("Tensor", strung.map(p => ({...p})), e),
            mast.x + g.ax, mast.groundY, mast.z + g.az, mast.color, false, mast.groundY);
        o.between = mast.between;
        o.strung = strung;
        o.down = down;
        o.slack = 0;
        o.slackT = 0;
        Scenery.objects.push(o);
    }
}

function rowPairAt(targetZ) {
    const rows = Terrain.rows;
    for (let i = rows.length - 1; i > 0; i--) {
        if (rows[i - 1].z <= targetZ && targetZ <= rows[i].z) {
            const span = rows[i].z - rows[i - 1].z || 1;
            return {a: rows[i - 1], b: rows[i], f: (targetZ - rows[i - 1].z) / span};
        }
    }
    return null;
}

const RADAR_SPIN = 0.9;  // Radians a second: slow enough to read as a sweep rather than a blur
const PYLON_RUN = 8;     // Pylons in a line
const PYLON_GAP = 11;    // Units between them
const PYLON_ARM = 1.1;     // Where on the crossarm the wires hang
const PYLON_WIRE_Y = 2.4;  // Height of the attachment above the tower's foot: high enough to fly under
const WIRE_SAG = 0.45;     // How far the span dips in the middle
// Both slow. A span is eighty metres of cable seen from a long way off, and at anything brisk it reads as a
// small thing close by: the perspective already makes distant motion look slower, and the speed has to be
// right for the size as well.
const WIRE_FALL = 0.9;     // How fast a span with nothing left holding it comes down, in units a second squared
// A span still held at one end is a pendulum, so it is an acceleration rather than a rate: it starts from
// rest the instant the tower goes, builds through the swing and runs out of push as it comes to hanging
// straight down. A constant rate began at full speed, which for eighty metres of cable looked flicked.
const WIRE_SWING = 0.35;   // Radians a second squared, at the horizontal where the pull is strongest
const WIRE_POINTS = 6;     // Segments per span
const DISH_CHANCE = 0.5; // Half the relays are parabolic dishes rather than guyed masts
const RELAY_GUARD = 2;
const RELAY_GUARD_SPREAD = 5;
const RELAY_DENSITY = 0.75;
// A position to one side of the corridor or the other, never in it
const offLane = () => (Math.random() < 0.5 ? -1 : 1) * rand(GUN_LANE_CLEAR, GUN_LANE_CLEAR + GUN_LANE_SPREAD);
const relayDensity = () => Scenery.objects.some(o => o.critical && o.solid) ? RELAY_DENSITY : 1;
// Drone firing passes. Deliberately short-ranged and slow to come round again: one drone should be a nuisance
// you fly through, and three at once should be the thing that kills you.
const STRAFE_RANGE = [10, 26]; // Too far and you cannot see it coming; too close and there is no reacting
const STRAFE_CONE = 3.0;       // How far off your nose it can be and still line up a pass
const STRAFE_ROUNDS = 5;
const STRAFE_GAP = 0.09;
const STRAFE_COOLDOWN = 7.0;   // Seconds before that drone can make another pass
const STRAFE_SCATTER = 0.9;    // Aim error the pass opens with, like the C-RAM
// A gun emplacement walks fourteen rounds in at 0.26 apiece, which leaves almost nothing of its opening error
// by the end. A drone fires five. The same factor over five rounds left three quarters of the error still
// there when the pass ended, so it never actually arrived: matching the emplacement means a bigger step.
const STRAFE_TRACK = 0.45;
// Terrain avoidance for anything flying its own course
const AIRCRAFT_LOOKAHEAD = 14; // Units ahead along its track that it reacts to
const AIRCRAFT_CLEAR = 1.6;    // Height it tries to keep over the ground
const AIRCRAFT_FLOOR = 0.8;    // Height it is never allowed below, whatever the easing says
const AIRCRAFT_CLIMB = 2.5;    // How quickly it answers, in units of 1/s
const shells = [];
const Cannons = {
    spawnTimer: 0,
    spawnInterval: 8.0,   // Seconds between cannons (scaled by throttle, like other spawns)
    // A close-in weapon system: a short ripping stream rather than three spaced shots. The rate is what makes
    // it read as one, so the rounds come out five times faster and the gun needs longer to spin up again.
    fireInterval: 4.5,    // Seconds between bursts per cannon while in range
    burstSize: 14,        // Rounds in a burst
    burstGap: 0.045,      // Seconds between rounds: a rip, not a tap
    range: [15, 45],      // Too close and the gun can't track you: overflying one is the safe play
    scatter: 2.5,         // How wide the first round of a burst goes; the stream walks in from there
    track: 0.26,          // How far each round's line turns toward a fresh solution: the stream walks onto you

    spawn() {
        this.spawnAt(playerX + offLane(), spawnPair());
    },

    // Placed at a given x and pinned to a given pair of terrain rows, so a relay's guard lands beside it
    spawnAt(x, between) {
        if (!between) return false;
        const z = between.a.z + between.f * (between.b.z - between.a.z);
        if (gunTooClose(z)) return false; // Somewhere else is already covering this stretch
        const g = Terrain.groundAt(x, z);
        const c = new ObjectInstance(CannonShape, x, g + CANNON_H, z, "#AA3333", true, g); // Base sits on the ground
        c.between = between;
        c.cannon = {timer: rand(0, this.fireInterval), left: 0, gap: 0, v: {x: 0, y: 0, z: 0}};
        c.lights = searchlights();
        Scenery.objects.push(c);
        return true;
    },

    // Aim so the shell meets the ship: the ship drifts at shipVel, the cannon (and the shell with it) rides the
    // world flow toward the camera. Solve |target - muzzle + w t| = speed * t for the soonest t > 0.
    // `off` is the burst's aim error, fixed when the trigger goes. Rolling it per round turned the burst into
    // a cone of fourteen independent guesses; fixed, the rounds go out in a line you can simply not be in.
    aim(c, off) {
        const muzzle = {x: c.x, y: c.y + CANNON_H + 0.8, z: c.z + 1.0}; // The end of the barrel
        const was = laggedAim(); // Where you were, not where you are
        const target = {x: was.x + off.x, y: was.y + off.y, z: playerZ};
        const d = {x: target.x - muzzle.x, y: target.y - muzzle.y, z: target.z - muzzle.z};
        const w = {x: shipVel.x, y: shipVel.y, z: worldSpeed(c.z)}; // Relative drift of target vs. the world frame
        const A = w.x * w.x + w.y * w.y + w.z * w.z - SHELL_SPEED * SHELL_SPEED;
        const B = 2 * (d.x * w.x + d.y * w.y + d.z * w.z);
        const C = d.x * d.x + d.y * d.y + d.z * d.z;
        const disc = B * B - 4 * A * C;
        let t = -1;
        if (Math.abs(A) < 1e-6) t = -C / B;
        else if (disc >= 0) { const r = Math.sqrt(disc), t1 = (-B - r) / (2 * A), t2 = (-B + r) / (2 * A); t = Math.min(...[t1, t2].filter(v => v > 0)); }
        if (!(t > 0) || !isFinite(t)) t = Math.sqrt(C) / SHELL_SPEED; // No lead solution: fire straight at it
        return {muzzle, v: {x: (d.x + w.x * t) / t, y: (d.y + w.y * t) / t, z: (d.z + w.z * t) / t}};
    },

    update(dt) {
        this.spawnTimer += dt * throttle;
        if (this.spawnTimer >= this.spawnInterval * relayDensity()) { this.spawnTimer = 0; this.spawn(); }
        for (const c of Scenery.objects) {
            if (!c.cannon || !c.solid) continue;
            // Feed out whatever burst is in progress, one round at a time, each aimed afresh
            if (c.cannon.left > 0) {
                c.cannon.gap -= dt;
                if (c.cannon.gap <= 0) {
                    c.cannon.gap = this.burstGap;
                    c.cannon.left--;
                    // The stream is walked onto you rather than sprayed or nailed down: each round's line turns
                    // a little further toward a fresh solution. Re-solving outright made it impossible to dodge,
                    // a fixed line made the gun harmless. This bends, and you can still get out from under it.
                    const muzzle = {x: c.x, y: c.y + CANNON_H + 0.8, z: c.z + 1.0};
                    // No offset here: the scatter is where the gun *started*, and it walks off that error as
                    // it fires. Keeping the offset in the target made it converge on the miss and never move.
                    const want = this.aim(c, ZERO_OFF).v;
                    const k = this.track * (1 - gunLost());
                    let v = {x: c.cannon.v.x + (want.x - c.cannon.v.x) * k,
                             y: c.cannon.v.y + (want.y - c.cannon.v.y) * k,
                             z: c.cannon.v.z + (want.z - c.cannon.v.z) * k};
                    const vl = Math.hypot(v.x, v.y, v.z) || 1;   // Keep the muzzle velocity, only turn it
                    v = {x: v.x / vl * SHELL_SPEED, y: v.y / vl * SHELL_SPEED, z: v.z / vl * SHELL_SPEED};
                    c.cannon.v = v;
                    shells.push({...muzzle, prev: {...muzzle}, vx: v.x, vy: v.y, vz: v.z, life: 6});
                    muzzleFlash(muzzle, {x: v.x / SHELL_SPEED, y: v.y / SHELL_SPEED, z: v.z / SHELL_SPEED});
                }
            }
            c.cannon.timer += dt;
            if (c.z < this.range[0] || c.z > this.range[1] || c.cannon.timer < this.fireInterval || shipState !== 'flying' || graceTimer > 0) continue;
            // Too low to be caught: the barrel will not come down that far
            if (playerY - Terrain.groundAt(playerX, playerZ) < GUN_MIN_TARGET_ALT) {
                c.cannon.timer = this.fireInterval * 0.4; // Tries again shortly, in case you climb
                continue;
            }
            // The higher you are the wider it opens; whether they walk it back in is a separate question
            const spread = this.scatter * (1 + GUN_FADE_SPREAD * gunFade());
            const sol = this.aim(c, {x: rand(-spread, spread), y: rand(-spread, spread)}).v;
            c.cannon.timer = 0;
            c.cannon.left = this.burstSize; // Start a burst; the rounds themselves go out below
            c.cannon.gap = 0;
            c.cannon.v = sol; // The first round goes out wide; the rest walk in toward you
            // One voice for the whole rip. Fourteen separate one-shots a third of a second apart would be a
            // stutter of cracks; rendered into a single buffer they run together into the buzz that names it.
            // Same voice as the batteries out on the skyline, because it is the same weapon: measured against
            // the same reach so the timbre matches, and simply turned up because this one is forty units away.
            playBatteryBurst(c, this.burstSize, this.burstGap, REACH.FAR, CRAM_BOOST);
            lowBoom(80 * dopplerRate(closingSpeed(c)), 32, 0.9, 0.22 * voiceAt(c).gain, voiceAt(c).delay);
        }
        for (let i = shells.length - 1; i >= 0; i--) {
            const sh = shells[i];
            sh.prev = {x: sh.x, y: sh.y, z: sh.z};
            sh.x += sh.vx * dt;
            sh.y += sh.vy * dt;
            sh.z += (sh.vz - worldSpeed(sh.z)) * dt; // Own velocity plus the world flow
            sh.life -= dt;
            if (sh.life <= 0 || sh.z <= 0.3 || sh.y <= Terrain.groundAt(sh.x, sh.z) || offScreen(toView(sh))) shells.splice(i, 1);
        }
    }
};

// ============================================================================
// MISSILE LAUNCHERS: silos that fire straight up. The missile then bends toward the ship with growing
// authority for a few seconds, after which it stops steering and flies on: that window is your chance to dodge.
// ============================================================================
const MISSILE_SPEED = 7;
const missiles = [];
const Launchers = {
    spawnTimer: 0,
    spawnInterval: 14.0,
    fireInterval: 4.0,
    range: [30, 50],   // Fire from far out, so the missile has time to climb, steer, then coast at you
    homingTime: 4.0,     // Hard cap on steering time, counted from when steering actually starts
    // Steering stops this close to the ship and the final run is ballistic: that is your dodge window. It
    // used to be 15, which handed over so far out that the round was as likely to miss a pilot holding a dead
    // straight course as one throwing the aircraft about. Measured over ~120 launches at each setting, against
    // a pilot flying straight and a pilot jinking: 15 units 25%/18%, 12 units 27%/16%, 10 units 30%/24%,
    // 8 units 38%/20%. The window is meant to reward the dodge, not to make the missile harmless.
    lockDistance: 8,
    turnRate: 4.5,       // Max steering authority (1/s), reached half a second after it starts tracking
    // Some rounds go up before they come at you. A lofted one is still climbing while you are looking for it,
    // then falls on you from above rather than arriving flat, so the two profiles need different reactions.
    loftChance: 0.4,
    loftTime: [1.0, 2.2], // Seconds of straight climb before the seeker takes over
    gateTime: 0.9,        // Seconds for the hatch to swing, each way

    // Render items only: the doors are derived from each silo every frame, so there is nothing to spawn, cull
    // or clean up when one gets blown apart. Depth-sorted at the silo's own z so they draw with it.
    gateItems() {
        const out = [];
        for (const l of Scenery.objects) {
            if (!l.launcher || !l.solid) continue;
            const a = l.launcher.gate * Math.PI * 0.47; // Just shy of upright, so they stay visible when open
            const y = l.y + SILO_H + 0.55;
            for (const side of [1, -1]) {
                out.push({shape: GateShape, x: l.x, y, z: l.z, color: l.color,
                    // Swing up about the hinge, mirror for the near leaf, then set it on the lip of the mouth
                    toWorld: v => translate(side > 0 ? rotate_yz(v, a) : rotate_xz(rotate_yz(v, a), Math.PI),
                                            l.x, y, l.z + side * SILO_OUT)});
            }
        }
        return out;
    },

    spawn() {
        this.spawnAt(playerX + offLane(), spawnPair());
    },

    spawnAt(x, between) {
        if (!between) return false;
        const z = between.a.z + between.f * (between.b.z - between.a.z);
        if (gunTooClose(z)) return false;
        const g = Terrain.groundAt(x, z);
        const l = new ObjectInstance(SiloShape, x, g + SILO_H, z, "#5577AA", true, g); // Base sits on the ground
        l.between = between;
        l.launcher = {timer: rand(0, this.fireInterval), gate: 0}; // 0 shut, 1 fully open
        l.lights = searchlights();
        Scenery.objects.push(l);
        return true;
    },

    update(dt) {
        this.spawnTimer += dt * throttle;
        if (this.spawnTimer >= this.spawnInterval * relayDensity()) { this.spawnTimer = 0; this.spawn(); }
        for (const l of Scenery.objects) {
            if (!l.launcher || !l.solid) continue;
            l.launcher.timer += dt;
            const armed = l.z >= this.range[0] && l.z <= this.range[1] && shipState === 'flying' && graceTimer <= 0;
            // The doors run ahead of the launch by exactly their own travel time, so they finish opening on the
            // same frame the round is due. Nothing leaves a shut silo: the launch waits on the gate, not a timer.
            const opening = armed && l.launcher.timer >= this.fireInterval - this.gateTime;
            l.launcher.gate = Math.max(0, Math.min(1, l.launcher.gate + (opening ? dt : -dt) / this.gateTime));
            if (!armed || l.launcher.timer < this.fireInterval || l.launcher.gate < 1) continue;
            l.launcher.timer = 0;
            const top = {x: l.x, y: l.y + SILO_H + 0.55, z: l.z}; // Out of the launch frame
            const loft = Math.random() < this.loftChance ? rand(...this.loftTime) : 0;
            missiles.push({...top, prev: {...top}, dir: {x: 0, y: 1, z: 0}, age: 0, loft, smokeTimer: 0, jetTimer: 0});
            playMissileSound(l);
        }
        for (let i = missiles.length - 1; i >= 0; i--) {
            const m = missiles[i];
            m.age += dt;
            const toShip = {x: playerX - m.x, y: playerY - m.y, z: playerZ - m.z};
            const len = Math.hypot(toShip.x, toShip.y, toShip.z) || 1;
            const tracking = m.age - m.loft; // Negative while it is still climbing out
            if (m.loft > 0 && tracking > 0 && !m.staged) { // Stage separation: the booster goes, the seeker lights up
                m.staged = true;
                const at = {x: m.x, y: m.y, z: m.z};
                explode({shape: ShellShape, ...at}, 0.02); // High up, so it burns out rather than raining debris
                smokeBurst(at, 7);
                playStageSound(at);
            }
            if (tracking > 0 && tracking < this.homingTime && len > this.lockDistance) { // Bend toward the ship, gently at first
                // The world flow drags the missile toward the camera on its own. Steering the thrust straight at
                // the ship would undershoot, so aim the thrust such that thrust + flow points at the ship.
                const want = {x: toShip.x / len * MISSILE_SPEED, y: toShip.y / len * MISSILE_SPEED, z: toShip.z / len * MISSILE_SPEED + worldSpeed(m.z)};
                const wl = Math.hypot(want.x, want.y, want.z) || 1;
                const k = this.turnRate * Math.min(1, tracking / 0.5) * dt;
                m.dir = {x: m.dir.x + want.x / wl * k, y: m.dir.y + want.y / wl * k, z: m.dir.z + want.z / wl * k};
                const n = Math.hypot(m.dir.x, m.dir.y, m.dir.z) || 1;
                m.dir = {x: m.dir.x / n, y: m.dir.y / n, z: m.dir.z / n};
            }
            m.prev = {x: m.x, y: m.y, z: m.z};
            m.x += m.dir.x * MISSILE_SPEED * dt;
            m.y += m.dir.y * MISSILE_SPEED * dt;
            m.z += (m.dir.z * MISSILE_SPEED - worldSpeed(m.z)) * dt; // Own thrust plus the world flow
            m.jetTimer += dt;
            while (m.jetTimer >= JET_EVERY) { m.jetTimer -= JET_EVERY; playJetNoise(m); } // Motor roar, tracks its distance
            m.smokeTimer += dt;
            while (m.smokeTimer >= 0.03) { // Smoke trail
                m.smokeTimer -= 0.03;
                const r = () => rand(0.03, 0.06), life = rand(1.2, 2.0);
                puffs.push({shape: box("Puff", r(), r(), r()), x: m.x, y: m.y, z: m.z, vy: rand(0.1, 0.3),
                    drift: 1, life, maxLife: life, alpha: 1, color: SMOKE.colors[i % 3]});
            }
            const ground = Terrain.groundAt(m.x, m.z);
            if (m.y <= ground) {
                const at = {x: m.x, y: ground, z: m.z};
                explode({shape: ShellShape, ...at}, 0.03);
                smokeBurst(at, 8);
                playHitSound(at, undefined, MissileShape);
                missiles.splice(i, 1);
                continue;
            }
            if (m.age > 8 + m.loft || m.z <= 0.3 || offScreen(toView(m))) missiles.splice(i, 1); // A lofted one gets its climb back
        }
    }
};

// Not every kill is a clean burst. Some drones lose power instead: they stop jinking, roll off and go down
// trailing fire, and only blow up when they reach the ground. Harmless on the way, so they cannot be re-killed
// or ram you, but still very much in the way to look at.
const DOWN_CHANCE = 0.45;
function downDrone(o) {
    o.downed = true;
    o.solid = false;
    o.weave = null;      // Dead stick: no more jinking
    // It keeps its route and very nearly its speed. Cutting the airspeed to nothing made a hit read as a
    // hand brake: the drone stopped dead in the air and sank. A dead aeroplane carries on where it was going.
    o.selfSpeed = (o.selfSpeed || 0) * DRONE_FALL_DRAG;
    o.fallVy = 0;
    o.fallTerminal = FALL_TERMINAL * DRONE_FALL * rand(0.9, 1.1);
    // Rolling, not tumbling end over end, which is what the player's airframe does on the way down
    o.spin = {roll: 0, pitch: 0};
    o.spinRate = {roll: FALL_ROLL_RATE * (Math.random() < 0.5 ? -1 : 1), pitch: 0};
    o.trailTimer = 0;
    o.color = "#8A6A60"; // Scorched
    stopDroneEngine(o.engine); o.engine = null; // Engine note dies with the engine...
    o.whistle = startFallWhistle(o); // ...and the wail of the fall takes over
}

// Blow up a piece of solid scenery. A tree is two objects on the same spot, so take whatever shares it.
function destroyScenery(hit) {
    // Taken before anything happens to it. breakShape hands back a shape named for the wreck rather than for
    // the thing, so every test against the name downstream of it quietly stopped matching.
    const wasPylon = hit.shape.name === "Pylon";
    const wasAmMast = hit.shape.name === "AmMast";
    const critical = Scenery.objects.some(o => o.solid && o.critical && o.x === hit.x && o.z === hit.z);
    for (let i = Scenery.objects.length - 1; i >= 0; i--) {
        const part = Scenery.objects[i];
        if (part.x !== hit.x || part.z !== hit.z) continue;
        // Companions are the parts that are not themselves targets: a radar's panel, say. They are not solid,
        // so the old check skipped them and the panel was left hanging in the air over the wreckage.
        if (!part.solid) {
            // A companion normally goes with what it was mounted on, but not always: sometimes the panel
            // comes off in one piece and drops, which is worth seeing and worth leaving on the ground.
            if (part.companion) {
                if (Math.random() < COMPANION_DROP) { part.companion = false; part.cut = true; part.vy = 0; }
                else Scenery.objects.splice(i, 1);
            }
            continue;
        }
        // Anything built by the invasion burns where it stood. The flag is set at spawn rather than listed
        // here, so a structure added later does not quietly fall back to vanishing on impact.
        const hostile = part.cannon || part.launcher || part.critical || part.installation;
        // An emplacement throws off a fraction of itself rather than bursting entirely into chunks: the point
        // is that it is left standing and burning, and a full-volume burst buries it.
        const b = hostile ? bounds(part.shape, v => v) : null;
        const budget = b ? (b.maxX - b.minX) * (b.maxY - b.minY) * (b.maxZ - b.minZ) * WRECK_BURST : undefined;
        // A mast sheds nothing off its length or its guys -- it goes over in one piece -- so what little
        // comes off it comes off the base. A small shape in place of the real one is all that takes: explode
        // scatters its chunks across whatever bounds it is handed.
        if (wasAmMast) explode({shape: MastBase, x: part.x, y: part.groundY + 0.25, z: part.z}, budget, [part.color]);
        else explode(part, budget, [part.color]);
        // An emplacement does not vanish: it is left burning where it stood, broken and harmless, until it
        // scrolls away. A tree has nothing to burn and still goes. `solid` is what tells the guns, the
        // missile seeker and this function itself that the thing is already dead.
        if (hostile) {
            // The emplacement stays where it stood, in its own colours, with pieces of it missing: the edges
            // that went are the wreckage lying around it. Darkening the whole thing instead left a complete
            // silhouette that had merely dimmed, which reads as a lighting change rather than as damage.
            part.solid = false;
            part.beacon = false;
            const broken = wasAmMast ? null : breakShape(part.shape, WRECK_EDGE_LOSS);
            if (broken) {
                part.shape = broken.shape;
                // Every edge that went comes off as itself: the same length, lying the same way, thrown from
                // where it was. One piece per edge lost, so what is scattered round the wreck adds up to what
                // is missing from the frame rather than being an unrelated handful of gravel.
                for (const [ea, eb] of broken.lost) {
                    const va = part.shape.vertices[ea], vb = part.shape.vertices[eb];
                    const at = {x: part.x + (va.x + vb.x) / 2, y: part.y + (va.y + vb.y) / 2, z: part.z + (va.z + vb.z) / 2};
                    addSpark(at, [0, Math.abs(va.y - vb.y) / 2, 0], [rand(-2, 2), rand(1, 3.5), rand(-2, 2)],
                             rand(0.5, 1.0), part.color, true, strut("Strut", va, vb));
                }
            }
            // A pylon arcs over at both crossarms as it loses the line, and nothing else happens to it: no
            // fire, no smoke column. Steel lattice has nothing in it to burn, and the flames were drowning
            // out the one thing worth seeing.
            if (wasPylon) {
                // Quiet, all of them: playArcBlast is the one sound this makes. Four cracks going off
                // together is a bang whatever each of them is on its own.
                for (const side of [-1, 1])
                    arcFlash({x: part.x, y: part.groundY + PYLON_WIRE_Y, z: part.z + side * PYLON_ARM}, true);
                // ...and it jumps the gap between the two lines on its way out
                arcSnake({x: part.x, y: part.groundY + PYLON_WIRE_Y, z: part.z - PYLON_ARM},
                         {x: part.x, y: part.groundY + PYLON_WIRE_Y, z: part.z + PYLON_ARM});
                continue;
            }
            // A guyed mast does not stand there broken: the tensors part and the whole thing goes over,
            // slowly, because it is seventy metres of steel and not a fence post. Swapping in the tower
            // without its guys is what snaps them -- the rest of it is untouched.
            if (wasAmMast) {
                // Broken again off the bare tower, or assigning it here would hand back every edge that
                // breakShape had just taken out a moment ago.
                part.shape = AmMastBare; // Whole, bar the guys: a mast that is pushed over does not shatter
                dropTensors(part);
                part.topple(Math.random() < 0.5 ? -1 : 1, 0.04); // Barely nudged: it goes over of its own weight
            }
            part.burn = 0;
            // A gun pit or a silo is full of propellant and shells, so it goes up the way a crashed aircraft
            // does rather than the way a radio mast does. The burn loop takes these per object, so it is two
            // fields rather than a branch down there.
            if (part.cannon || part.launcher) { part.fireKind = PYRE_FIRE; part.smokeKind = PYRE_SMOKE; }
            part.fireClock = {timer: 0};
            part.smokeClock = {timer: 0};
            // Two burning points somewhere up the structure, in the top two thirds of its own height
            const hb = bounds(part.shape, v => v);
            part.hotspots = [];
            for (let k = 0; k < WRECK_HOTSPOTS; k++)
                part.hotspots.push({
                    dx: rand(-0.3, 0.3) * (hb.maxX - hb.minX),
                    dy: hb.minY + rand(0.35, 0.95) * (hb.maxY - hb.minY),
                    dz: rand(-0.3, 0.3) * (hb.maxZ - hb.minZ),
                    clock: {timer: 0},
                });
            for (let k = 0; k < WRECK_DEBRIS; k++) {
                const r = rand(0.06, 0.13);
                const bit = new ObjectInstance(box("Wreckage", r, rand(0.03, 0.07), r),
                                               part.x + rand(-0.9, 0.9), part.groundY + 0.05, part.z + rand(-0.9, 0.9),
                                               k % 3 === 0 ? "#6A5048" : part.color, false, part.groundY);
                if (part.between) bit.between = part.between; // Rides the terrain exactly as the wreck does
                Scenery.objects.push(bit);
            }
        } else {
            Scenery.objects.splice(i, 1);
        }
    }
    if (critical) { // The objective: worth the detour, and the stores you spent getting there
        smokeBurst(hit, 18);
        score += ANTENNA_SCORE;
        missileAmmo = Math.min(MISSILE_AMMO_MAX, missileAmmo + 2);
        recoveryCharges = Math.min(RECOVERY_MAX, recoveryCharges + 1);
        playHitSound(hit, undefined, hit.shape); // A mast is one of the biggest things here, and sized as one
        antennaDownTimer = 2.5;
    } else if (wasPylon) {
        playArcBlast(hit);
    } else {
        playHitSound(hit, undefined, hit.shape);
    }
}

let antennaDownTimer = 0; // Shows the confirmation banner for a moment after one goes down

// Anything on the ground worth spending a missile on: the batteries and silos that shoot back
const isInstallation = o => o.solid && (o.cannon || o.launcher || o.critical);

// Render item for a missile: the shape's +Z nose turned to its flight direction
function missileItem(m, color = "#FF8040") {
    const pitch = -Math.asin(Math.max(-1, Math.min(1, m.dir.y))), yaw = Math.atan2(-m.dir.x, m.dir.z);
    return {shape: MissileShape, x: m.x, y: m.y, z: m.z, color, toWorld: v => translate(rotate_xz(rotate_yz(v, pitch), yaw), m.x, m.y, m.z)};
}

// ============================================================================
// PLAYER MISSILES: fire-and-forget, same flight model as the ground batteries' rounds. They steer toward the
// locked target with authority ramping in, then coast the last stretch, so a jinking drone can still shake one.
// ============================================================================
const MAX_PLAYER_MISSILES = 3; // In the air at once
const MISSILE_AMMO_START = 6, MISSILE_AMMO_MAX = 6;
let missileAmmo = MISSILE_AMMO_START;
// Must comfortably beat the world flow, which runs over 9 u/s close to the camera where these are launched
const PLAYER_MISSILE_SPEED = 18;
const playerMissiles = [];
const PlayerMissiles = {
    homingTime: 4.0,
    lockDistance: 10,   // Steering stops here; the last stretch is ballistic, which is the target's chance
    turnRate: 5.0,
    fuse: 0.8,
    blastRadius: 1.8, // Ground impacts take out whatever is standing nearby

    // Whatever threat sits closest to the gun sight, ahead of us and in range: aircraft or a ground installation
    pickTarget() {
        const f = aimForward(), nose = playerToWorld({x: 0, y: 0, z: 0.25});
        let best = null, bestDot = 0.86; // Inside roughly a 30 degree cone
        for (const o of [...Landscape.objects.filter(o => !o.downed), ...Scenery.objects.filter(isInstallation), ...Backdrop.craft.filter(c => !c.hit)]) {
            const d = {x: o.x - nose.x, y: o.y - nose.y, z: o.z - nose.z};
            const len = Math.hypot(d.x, d.y, d.z);
            if (len < 2 || len > 70) continue;
            const dot = (d.x * f.x + d.y * f.y + d.z * f.z) / len;
            if (dot > bestDot) { bestDot = dot; best = o; }
        }
        return best;
    },

    fire() {
        if (playerMissiles.length >= MAX_PLAYER_MISSILES || missileAmmo <= 0) return false;
        const target = this.pickTarget();
        if (!target) return false;
        missileAmmo--;
        const f = aimForward(), from = playerToWorld({x: 0, y: 0, z: 0.1});
        playerMissiles.push({...from, prev: {...from}, dir: {...f}, target, age: 0, smokeTimer: 0, jetTimer: 0});
        playMissileSound(from);
        return true;
    },

    update(dt) {
        for (let i = playerMissiles.length - 1; i >= 0; i--) {
            const m = playerMissiles[i];
            m.age += dt;
            if (m.target && m.target.hit) m.target = null; // Aircraft already going down
            if (m.target && !Landscape.objects.includes(m.target) && !Scenery.objects.includes(m.target) && !Backdrop.craft.includes(m.target)) m.target = null;
            if (m.target) {
                const d = {x: m.target.x - m.x, y: m.target.y - m.y, z: m.target.z - m.z};
                const len = Math.hypot(d.x, d.y, d.z) || 1;
                m.target.evading = true; // It can feel the lock and starts jinking harder
                if (m.age < this.homingTime && len > this.lockDistance) {
                    // Target and missile ride the world flow at slightly different rates; steer for the difference
                    const targetSpeed = worldSpeed(m.target.z) + (m.target.selfSpeed || 0);
                    const want = {x: d.x / len * PLAYER_MISSILE_SPEED, y: d.y / len * PLAYER_MISSILE_SPEED,
                                  z: d.z / len * PLAYER_MISSILE_SPEED + worldSpeed(m.z) - targetSpeed};
                    const wl = Math.hypot(want.x, want.y, want.z) || 1;
                    const k = this.turnRate * Math.min(1, m.age / 0.4) * dt;
                    m.dir = {x: m.dir.x + want.x / wl * k, y: m.dir.y + want.y / wl * k, z: m.dir.z + want.z / wl * k};
                    const n = Math.hypot(m.dir.x, m.dir.y, m.dir.z) || 1;
                    m.dir = {x: m.dir.x / n, y: m.dir.y / n, z: m.dir.z / n};
                }
            }
            m.prev = {x: m.x, y: m.y, z: m.z};
            m.x += m.dir.x * PLAYER_MISSILE_SPEED * dt;
            m.y += m.dir.y * PLAYER_MISSILE_SPEED * dt;
            m.z += (m.dir.z * PLAYER_MISSILE_SPEED - worldSpeed(m.z)) * dt;
            m.jetTimer += dt;
            while (m.jetTimer >= JET_EVERY) { m.jetTimer -= JET_EVERY; playJetNoise(m); }
            m.smokeTimer += dt;
            while (m.smokeTimer >= 0.03) {
                m.smokeTimer -= 0.03;
                const r = () => rand(0.03, 0.06), life = rand(1.2, 2.0);
                puffs.push({shape: box("Puff", r(), r(), r()), x: m.x, y: m.y, z: m.z, vy: rand(0.1, 0.3),
                    drift: 1, life, maxLife: life, alpha: 1, color: SMOKE.colors[i % 3]});
            }

            // Proximity fuse against anything hostile it happens to reach, in the air or on the ground
            const j = Landscape.objects.findIndex(o => !o.downed && segmentHitsBox(m.prev, m, o.bounds(), this.fuse));
            if (j >= 0) {
                const hit = Landscape.objects[j];
                score += 10;
                playHitSound(hit, undefined, hit.shape);
                if (Math.random() < DOWN_CHANCE) {
                    downDrone(hit);
                } else {
                    silenceEnemy(hit);
                    Landscape.objects.splice(j, 1);
                    explodeAircraft(hit);
                }
                playerMissiles.splice(i, 1);
                continue;
            }
            const air = Backdrop.craft.find(o => !o.hit && segmentHitsBox(m.prev, m, o.bounds(), this.fuse));
            if (air) {
                Backdrop.strike(air);
                score += 50;
                playerMissiles.splice(i, 1);
                continue;
            }
            const g = Scenery.objects.find(o => o.solid && segmentHitsBox(m.prev, m, o.bounds(), this.fuse));
            if (g) {
                smokeBurst(g, 8);
                destroyScenery(g);
                playerMissiles.splice(i, 1);
                continue;
            }
            const ground = Terrain.groundAt(m.x, m.z);
            if (m.y <= ground) { // Warhead goes off in the dirt, taking anything standing close with it
                const at = {x: m.x, y: ground, z: m.z};
                explode({shape: ShellShape, ...at}, 0.03);
                smokeBurst(at, 8);
                const caught = Scenery.objects.find(o => o.solid && Math.hypot(o.x - at.x, o.z - at.z) < this.blastRadius);
                if (caught) destroyScenery(caught); else playHitSound(at, undefined, MissileShape);
                playerMissiles.splice(i, 1);
                continue;
            }
            if (m.age > 8 || m.z <= 0.3 || offScreen(toView(m), 200)) playerMissiles.splice(i, 1);
        }
    }
};

// ============================================================================
// SUPPLY DROPS: a crate under a parachute, drifting down through the airspace. Fly through one to earn back a
// recovery charge. Harmless to touch anything else, and it rests on the ground for a while once it lands.
// ============================================================================
// A transport: straight wing, long body, high tail. Deliberately nothing like the delta or the drones, so
// one crossing the lane reads as friendly at a glance rather than as something to shoot at.
const TransportShape = new Shape3D("Transport", [
    {x: 0, y: 0, z: 1.2}, {x: 0, y: 0, z: -1.2},               // 0,1 nose and tail
    {x: -1.6, y: 0.08, z: 0.1}, {x: 1.6, y: 0.08, z: 0.1},     // 2,3 wing tips
    {x: 0, y: 0.5, z: -1.1},                                   // 4 fin
    {x: -0.55, y: 0.42, z: -1.15}, {x: 0.55, y: 0.42, z: -1.15}, // 5,6 tailplane
    {x: -0.7, y: -0.14, z: 0.2}, {x: 0.7, y: -0.14, z: 0.2},   // 7,8 engines under the wing
], [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [1, 4], [4, 5], [4, 6], [2, 7], [3, 8]]);

const Pickups = {
    objects: [],
    planes: [],
    spawnTimer: 0,
    spawnInterval: 18.0,
    sinkRate: 0.45,   // Slow, so it stays in a reachable band for most of its run
    heavySink: 2.2,   // A heavy drop comes down fast and is on the ground long before it reaches you
    heavyChance: 0.3,
    // A share of drops are still under the canopy when they reach you, rather than waiting on the ground:
    // same release, slower descent, so you can take them out of the air on the way past.
    highChance: 0.45,
    highSink: 0.18,
    catch: 0.6,       // Generous: lining up a small box at speed is hard enough
    markerInterval: 0.35,
    // Crates do not appear out of thin air: a transport runs in across the lane and lets one go. It starts
    // out to one side, crosses in front of you and carries on out the other side.
    // It runs in above your cruising height, which is where a transport belongs and where you can actually
    // see it: at the crate's own release height it was flying level with you or below, among the hills, and
    // half of them went by unnoticed. How fast the crate comes down from there is the crate's business -- a
    // heavy one is on the deck long before it reaches you, a light one is still under canopy when it arrives.
    cargoAlt: [9, 14], // Above where you cruise, below where the airframe starts to ice up
    cargoDrop: 0.9,    // How far under the aeroplane the crate appears
    cargoRun: 18,      // How far it flies before letting go, and so how long you see it beforehand
    cargoSpeed: 5.5,   // Its own airspeed, on top of the world flow

    // Any heading in the horizontal plane, the way the high traffic crosses. Flying every one of them square
    // across your track made them all the same aeroplane: the only thing that ever varied was which side it
    // came in from. It still ends up over the lane, because the run is laid out backwards from there.
    spawn() {
        // Headings over the closing half only. Its own airspeed is about the same as the world flow, so one
        // pointed away sat at the same depth for its whole life and stayed a dot you could never reach.
        // That still leaves every sideways and diagonal run, which is what the variety was for.
        const h = rand(Math.PI, Math.PI * 2), vx = Math.cos(h) * this.cargoSpeed, vz = Math.sin(h) * this.cargoSpeed;
        const drop = {x: playerX + rand(-4, 4), z: Landscape.maxSpawnZ * 0.55};
        const plane = new ObjectInstance(TransportShape,
            drop.x - vx / this.cargoSpeed * this.cargoRun, rand(...this.cargoAlt),
            drop.z - vz / this.cargoSpeed * this.cargoRun, "#7A8A78", false);
        plane.vx = vx;
        plane.vz = vz;
        plane.yaw = Math.atan2(-vx, vz); // Nose along the heading, same convention as the crossing aircraft
        // Timed rather than tested against a point on the ground: the run was laid out as a distance at a
        // speed, so the distance is up when the time is. One number, and it works for any heading, where a
        // sideways crossing test never fires at all for a transport running straight down the lane.
        plane.dropIn = this.cargoRun / this.cargoSpeed;
        plane.high = Math.random() < this.highChance;
        plane.turbine = startTurbine();
        this.planes.push(plane);
    },

    // The transport lets the crate go where it is, and from there the drop is exactly what it always was
    release(plane) {
        const crate = new ObjectInstance(Crate, plane.x, plane.y - this.cargoDrop, plane.z, "#B07838", false);
        crate.high = plane.high;
        crate.heavy = !plane.high && Math.random() < this.heavyChance; // A heavy one touches down early: grab it on the deck or not at all
        // Its own rate, so a pair dropped together do not descend in step
        crate.sink = (plane.high ? this.highSink : crate.heavy ? this.heavySink : this.sinkRate) * rand(0.7, 1.45);
        crate.markerTimer = 0;
        crate.chute = new ObjectInstance(Chute, crate.x, crate.y, crate.z, "#E8E8E8", false);
        crate.alpha = 1; crate.baseAlpha = 1;  // Handed over in plain sight, so it does not fade up out of nothing
        crate.chute.alpha = 1; crate.chute.baseAlpha = 1;
        this.objects.push(crate);
    },

    update(dt) {
        this.spawnTimer += dt * throttle;
        if (this.spawnTimer >= this.spawnInterval && graceTimer <= 0) { this.spawnTimer = 0; this.spawn(); }
        for (let i = this.planes.length - 1; i >= 0; i--) {
            const p = this.planes[i];
            p.update(dt);
            updateTurbine(p.turbine, p);
            if (p.dropIn !== undefined && (p.dropIn -= dt) <= 0) { this.release(p); p.dropIn = undefined; }
            if (p.passedCamera() || p.isOffScreen()) {
                if (p.dropIn !== undefined) this.release(p); // Gone before it reached the mark: drop it anyway
                stopTurbine(p.turbine);
                this.planes.splice(i, 1);
            }
        }
        for (let i = this.objects.length - 1; i >= 0; i--) {
            const c = this.objects[i];
            c.update(dt);
            const ground = Terrain.groundAt(c.x, c.z) + 0.18;
            if (c.sinking !== undefined) { // Going under, canopy and all
                c.sinking += dt;
                c.y -= SINK_RATE * dt;
                // Solid until it is properly under. Fading it from the moment it touched made it vanish
                // while most of it was still above the surface, which reads as it evaporating rather than
                // as it going down.
                const top = c.y + 0.18;
                c.baseAlpha = c.alpha = top > WATER_LEVEL ? 1
                    : Math.max(0, 1 + (top - WATER_LEVEL) / SINK_GONE);
                c.chute.x = c.x; c.chute.y = c.y; c.chute.z = c.z;
                c.chute.baseAlpha = c.chute.alpha = c.alpha;
                if (c.alpha <= 0) this.objects.splice(i, 1);
                continue;
            }
            if (c.landed) {
                c.y = ground; // Down: rides the hills with the terrain under it
            } else {
                // No depth damping here, unlike the debris and the falling aircraft: a drop comes down at a
                // steady rate and never builds up speed, so perspective alone already makes a far one look
                // slow. Damping it again would be doing the same job twice.
                const next = c.y - c.sink * dt;
                if (next <= ground) {
                    c.y = ground;
                    if (Terrain.dry(c.x, c.z)) {
                        c.landed = true;
                        const a = rand(0, Math.PI * 2);
                        c.lie = {x: Math.cos(a) * 0.45, z: Math.sin(a) * 0.45}; // Which way the canopy came down
                    } else {
                        c.sinking = 0; // Into the lake, and no use to anybody
                        for (let k = 0; k < 10; k++)
                            addSpark(c, [0.03, 0.05, 0.03], [rand(-1.2, 1.2), rand(1, 2.6), rand(-1.2, 1.2)],
                                rand(0.4, 0.8), SPLASH_COLORS[k % SPLASH_COLORS.length], false);
                    }
                }
                else c.y = next;                                       // Still under canopy
            }
            // The canopy is carried by the crate rather than updated itself, so it never ran the fade-in that
            // every spawned object starts with: it sat at alpha zero and was never drawn at all.
            c.chute.x = c.x; c.chute.y = c.landed ? Terrain.groundAt(c.x, c.z) : c.y; c.chute.z = c.z;
            c.chute.alpha = c.alpha;
            if (c.landed) { // Signal smoke, so you can pick it out against the ground from a long way off
                c.markerTimer += dt;
                while (c.markerTimer >= this.markerInterval) {
                    c.markerTimer -= this.markerInterval;
                    const r = () => rand(0.07, 0.14), life = rand(2.0, 3.5);
                    puffs.push({shape: box("Flare", r(), r(), r()), x: c.x + rand(-0.1, 0.1), y: c.y + 0.2, z: c.z,
                        vy: rand(0.5, 0.9), life, maxLife: life, alpha: 1, color: "#FF50C0"});
                }
            }
            if (c.passedCamera() || c.isOffScreen()) this.objects.splice(i, 1);
        }
    },

    // Fly through one to collect it
    collect(playerBox) {
        for (let i = this.objects.length - 1; i >= 0; i--) {
            if (this.objects[i].sinking !== undefined) continue; // Under the water: too late
            if (!overlaps(playerBox, this.objects[i].bounds(), this.catch)) continue;
            this.objects.splice(i, 1);
            recoveryCharges = Math.min(RECOVERY_MAX, recoveryCharges + 1);
            missileAmmo = Math.min(MISSILE_AMMO_MAX, missileAmmo + 1);
            breakEnergy = Math.min(1, breakEnergy + BREAK_REFILL);
            playPickupSound();
            return true;
        }
        return false;
    },

    items() {
        const out = this.planes.slice();
        for (const c of this.objects) {
            out.push(c);
            // It does not disappear on touchdown: it comes down beside the crate and lies there
            out.push(c.landed ? foldedChute(c.chute, c.lie, c.chute.color) : c.chute);
        }
        return out;
    }
};

// ============================================================================
// BACKDROP: far-off action with no bearing on the game. Counter-rocket batteries walking tracer streams into
// the sky, and aircraft crossing high up. Both ride the world flow and depth-sort, so hills hide them.
// ============================================================================
const CraftShape = new Shape3D("Craft", [
    {x: 0, y: 0, z: 0.9}, {x: -0.7, y: 0, z: -0.5}, {x: 0.7, y: 0, z: -0.5}, // Delta planform
    {x: 0, y: 0.18, z: -0.45},                                              // Tail fin
], [[0, 1, 2], [1, 3], [2, 3]]);

const Backdrop = {
    TRACER_COLORS: ["#FFD060", "#FFAA30", "#FFF0A0"],
    batteryTimer: 0, batteryInterval: 4.0,
    craftTimer: 0, craftInterval: 8.0,
    batteries: [],  // Firing emitters: {x, y, z, dir, sweep, timer, left}
    tracers: [],    // {x, y, z, prev, vx, vy, vz, life, maxLife, color}
    craft: [],

    // A battery opens up somewhere far off to one side and walks its stream across the sky
    spawnBattery() {
        const z = rand(70, 140);
        // Dry ground, like everything else that is dug in. This one was missed when the rest were done: it
        // is out on the skyline rather than in the lane, so it goes through its own spawn.
        const side = Math.random() < 0.5 ? -1 : 1;
        const x = drySpot(() => cameraX + side * rand(0.35, 1.0) * z, z);
        if (x === null) return;
        const up = rand(0.75, 0.95), lean = Math.sqrt(1 - up * up) * (Math.random() < 0.5 ? -1 : 1), rounds = Math.floor(rand(14, 30));
        this.batteries.push({
            x, y: Terrain.groundAt(x, z) + 0.5, z,
            dir: {x: lean, y: up, z: rand(-0.15, 0.15)},
            sweep: rand(-0.5, 0.5), // Radians per second the stream walks sideways
            timer: 0, left: rounds,
        });
        playBatteryBurst({x, y: Terrain.groundAt(x, z) + 0.5, z}, rounds, 0.05); // The whole burst, as one stream
    },

    // Singles mostly, sometimes a loose vic of three
    // Any heading in the horizontal plane, not just straight across the view
    spawnCraft() {
        const z0 = rand(60, 140), y0 = rand(7, 14);
        const heading = rand(0, Math.PI * 2), speed = rand(2.5, 6);
        const vx = Math.cos(heading) * speed, vz = Math.sin(heading) * speed;
        const yaw = Math.atan2(-vx, vz); // Nose along the heading, same convention as the missiles
        const x0 = cameraX - vx / speed * rand(0.15, 0.45) * z0; // Start upwind of where it's going
        const n = Math.random() < 0.35 ? 3 : 1;
        for (let i = 0; i < n; i++) {
            const back = i * rand(2, 3.5); // Trailing formation sits behind the leader along the heading
            const c = new ObjectInstance(CraftShape, x0 - vx / speed * back + (i ? rand(-1, 1) : 0), y0 + rand(-0.6, 0.6),
                                         z0 - vz / speed * back + (i ? rand(-2, 2) : 0), "#8899A0", false);
            c.vx = vx;
            c.vz = vz;
            c.yaw = yaw;
            // One in four is already in trouble: it flies on for a moment, then takes the hit in view
            c.doomTimer = Math.random() < 0.25 ? rand(1.5, 4) : Infinity;
            c.trailTimer = 0;
            c.cruiseY = c.y;  // Crossing aircraft clear the ground the same way the drones do
            c.turbine = startTurbine();
            this.craft.push(c);
        }
    },

    update(dt) {
        this.batteryTimer += dt * sceneRate();
        this.craftTimer += dt * sceneRate();
        if (this.batteryTimer >= this.batteryInterval) { this.batteryTimer = 0; this.spawnBattery(); }
        if (this.craftTimer >= this.craftInterval) { this.craftTimer = 0; this.spawnCraft(); }

        for (let i = this.batteries.length - 1; i >= 0; i--) {
            const b = this.batteries[i];
            b.z -= worldSpeed(b.z) * dt;
            const a = b.sweep * dt, c = Math.cos(a), sn = Math.sin(a); // Walk the aim sideways
            b.dir = {x: b.dir.x * c - b.dir.y * sn, y: b.dir.x * sn + b.dir.y * c, z: b.dir.z};
            b.timer += dt;
            while (b.timer >= 0.05 && b.left > 0) { // One round every 50ms: a stream, not a volley
                b.timer -= 0.05;
                b.left--;
                const speed = rand(28, 36), spread = 0.03;
                const pos = {x: b.x, y: b.y, z: b.z};
                this.tracers.push({...pos, prev: {...pos},
                    vx: (b.dir.x + rand(-spread, spread)) * speed,
                    vy: (b.dir.y + rand(-spread, spread)) * speed,
                    vz: (b.dir.z + rand(-spread, spread)) * speed,
                    life: 1.6, maxLife: 1.6, color: this.TRACER_COLORS[b.left % 3]});
            }
            if (b.left <= 0 || b.z < 5) this.batteries.splice(i, 1);
        }

        for (let i = this.tracers.length - 1; i >= 0; i--) {
            const tr = this.tracers[i];
            tr.prev = {x: tr.x, y: tr.y, z: tr.z};
            tr.vy -= 6 * dt; // Arc over
            tr.x += tr.vx * dt;
            tr.y += tr.vy * dt;
            tr.z += tr.vz * dt - worldSpeed(tr.z) * dt;
            tr.life -= dt;
            if (tr.life <= 0 || tr.z < 2 || offScreen(toView(tr), 300)) this.tracers.splice(i, 1);
        }

        for (let i = this.craft.length - 1; i >= 0; i--) {
            const c = this.craft[i];
            // A doomed one gets hit after a moment in view, then goes down burning
            c.doomTimer -= dt;
            if (c.doomTimer <= 0 && !c.hit) this.strike(c);
            if (c.hit) {
                // Far motion reads slow and quickens as it closes, the same rule the explosion debris follows.
                // Gravity builds in scene time; only the motion shown is scaled by how far away it is.
                const k = Math.max(FALL_PARALLAX_MIN, Math.min(1, FALL_PARALLAX_Z / Math.max(c.z, 1)));
                updateFallWhistle(c.whistle, -c.vy); // Pitch tracks the fall you can actually see
                c.fallVy -= (c.fallG ?? 3.5) * dt;
                c.vy = c.fallVy * k;                      // The descent you actually watch
                c.spin.roll += c.spinRate.roll * k * dt;  // And it tumbles slower out there too
                c.spin.pitch += c.spinRate.pitch * k * dt;
                // The run across the ground is damped by the same k as the fall. It used to go at full rate
                // while only the descent was slowed, so the further out it got the flatter its glide became
                // -- an aeroplane sinking at a quarter speed and flying forward at full. The true speed is
                // kept separately and vx/vz are what is left of it after the damping, exactly as vy is what
                // is left of fallVy, because vx/vz are the numbers the mover actually integrates.
                if (c.runX === undefined) { c.runX = c.vx; c.runZ = c.vz; }
                c.runX *= 1 - 0.4 * dt; // Loses forward drive along its heading
                c.runZ *= 1 - 0.4 * dt;
                if (c.turn) { // Nothing holding it straight: the heading swings and the track bends with it
                    const a = c.turn * dt, ca = Math.cos(a), sa = Math.sin(a);
                    [c.runX, c.runZ] = [c.runX * ca - c.runZ * sa, c.runX * sa + c.runZ * ca];
                    c.yaw = Math.atan2(-c.runX, c.runZ);
                }
                c.vx = c.runX * k;
                c.vz = c.runZ * k;
            }
            c.update(dt); // Rides the world flow and its own vx/vy, like a sliced cloud
            c.trailTimer += dt;
            while (c.trailTimer >= (c.hit ? 0.08 : 0.25)) {
                c.trailTimer -= c.hit ? 0.08 : 0.25;
                const r = () => rand(0.15, 0.3), life = c.hit ? rand(2, 4) : rand(5, 8);
                // Healthy: a white contrail marking the path flown. Hit: a thick dark smoke trail with fire in it
                const color = c.hit ? (Math.random() < 0.3 ? FIRE.colors[i % 3] : "#4A4A4A") : "#C8D0D8";
                // Laid just behind the aircraft along its own heading, so the trail follows its axis, not the world's
                puffs.push({shape: box("Trail", r(), r(), r()), x: c.x - (c.vx || 0) * 0.15, y: c.y, z: c.z - (c.vz || 0) * 0.15,
                    vy: rand(0, c.hit ? 0.6 : 0.1), life, maxLife: life, alpha: 1, color, far: true});
            }
            if (!c.hit) updateTurbine(c.turbine, c);
            const ground = Terrain.groundAt(c.x, c.z);
            if (!c.hit && c.cruiseY !== undefined) { // Clears the ground the same way the drones do
                const look = Terrain.groundAt(c.x, Math.max(0.5, c.z - AIRCRAFT_LOOKAHEAD));
                const want = Math.max(c.cruiseY, look + AIRCRAFT_CLEAR, ground + AIRCRAFT_CLEAR);
                c.y += (want - c.y) * (1 - Math.exp(-AIRCRAFT_CLIMB * dt));
                c.y = Math.max(c.y, ground + AIRCRAFT_FLOOR);
            }
            if (c.hit && c.y <= ground) { // Goes in
                // The whistle's delay line was set when it was hit, further away. Give the explosion that same
                // delay so the bang lands exactly as the whistle cuts out, instead of a moment before it.
                const whistleDelay = c.whistle ? c.whistle.delay : undefined;
                stopFallWhistle(c.whistle);
                const at = {x: c.x, y: ground, z: c.z};
                explode({shape: c.shape, ...at}, 0.4, [c.color, ...FIRE.colors]);
                smokeBurst(at, 14);
                // What is left of it lies there and burns. Without this the only lasting mark of a crash was
                // a scatter of chips, and the fire went out with the last frame of the explosion.
                const hulk = new ObjectInstance(c.shape, c.x, ground, c.z, "#4A4A4A", false, ground);
                hulk.between = rowPairAt(c.z); // Rides the land it came down on
                hulk.alpha = 1; hulk.baseAlpha = 1;
                hulk.burn = 0;
                hulk.hotspots = [];
                hulk.fireKind = PYRE_FIRE;
                hulk.smokeKind = PYRE_SMOKE;
                hulk.fireClock = {timer: 0};
                hulk.smokeClock = {timer: 0};
                Scenery.objects.push(hulk);
                playDistantBoom(at, whistleDelay);
                stopTurbine(c.turbine);
                this.craft.splice(i, 1);
                continue;
            }
            // Healthy craft are dropped once they've left the view; a stricken one is kept so it can finish its fall
            if (c.z < (c.hit ? 0.5 : 5) || c.z > 260 || (!c.hit && offScreen(toView(c), 250))) {
                releaseFallWhistle(c.whistle); // Out of sight, but it is still coming down
                stopTurbine(c.turbine);
                this.craft.splice(i, 1);
            }
        }
    },

    // Knock an aircraft out of the sky, whether by your guns or by whatever else is shooting out there
    strike(c) {
        c.hit = true;
        c.vy = 0;
        c.fallVy = 0; // True fall speed; what you see is this scaled by distance
        c.spin = {roll: 0, pitch: 0};
        c.spinRate = {roll: rand(-3, 3), pitch: rand(1, 2.5)};
        c.whistle = startFallWhistle(c);
        c.color = "#6A6A6A"; // Scorched
        stopTurbine(c.turbine);  // Engines out
        c.turbine = null;
        playDistantBoom(c);
    },

    // Render items: tracers as streaks, aircraft as shapes, all depth-sorted with the rest of the scene
    items() {
        const out = this.craft.slice();
        for (const tr of this.tracers) {
            const alpha = Math.min(1, tr.life / 0.4); // Fade out at the end of the burn
            out.push({x: tr.x, y: tr.y, z: tr.z, alpha, draw: () => drawStreak(tr.prev, tr, tr.color)});
        }
        return out;
    }
};

// ============================================================================
// TERRAIN: rolling hills. Rows of height samples ride the world flow exactly like every other object,
// so anything standing on a row stays on it. Strips between rows are filled with the background color
// and depth-sorted with everything else, which hides whatever is behind a hill.
// ============================================================================
const Terrain = {
    HALF_FOV: 1.15,    // View half-width in x/z units (1.0 = screen edge); a bit extra so edges never show
    SPACING: 2.0,      // Row spacing at spawn (rows spread out as they speed up near the camera)
    NEAR: 0.05,        // Near clip plane
    rows: [],
    mirror: new Map(),  // Mirrored row segments, good for one frame          // Nearest first; each {z, phase}. Heights are analytic: heightAt(x, phase)
    phase: 0,          // Advances per spawned row; a point of fixed phase rides the flow with its row

    // Height of the land at a point. Flat unless a mound reaches it.
    heightAt(x, phase) {
        // Clamped at the water line rather than dipping below it: standing water is flat, and making the
        // surface the ground means the drawn land, the collision and everything pinned to the terrain all
        // agree about where it is without any of them knowing a lake exists.
        return Math.max(WATER_LEVEL, GROUND_Y + this.relief(x, phase) - this.basin(x, phase));
    },

    // Nothing is built in a lake, bar the high tension lines: those march straight across one, which is
    // what they do in life. heightAt clamps at the water line, so a spawner that only asks for the ground
    // height is handed a perfectly good flat spot and plants a tree in the middle of one.
    dry(x, z) { return this.groundAt(x, z) > WATER_LEVEL + 1e-9; },

    // Broad smooth hollows. One noise lookup on a coarse lattice, ramped from nothing at BASIN_AT so most
    // of the map is untouched and the few that form are wide.
    basin(x, phase) {
        const n = this.noise(x / BASIN_SCALE, phase / BASIN_SCALE);
        return n <= BASIN_AT ? 0 : (n - BASIN_AT) / (1 - BASIN_AT) * BASIN_DEPTH;
    },

    // Smooth value noise on the integer lattice: four corners, smoothstepped between. Deterministic, which
    // the terrain must be, or the drawn strips and the collision would disagree about where the ground is.
    noise(x, z) {
        const xi = Math.floor(x), zi = Math.floor(z);
        const xf = x - xi, zf = z - zi;
        const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
        const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
        return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    },

    // A deterministic scatter of steep peaks on flat ground. Each cell of the lattice seeds at most one,
    // jittered off centre so there is no visible grid, and combined with max() so neighbours merge into
    // ranges rather than interfering. Radius grows only a little with height, which is what keeps the tall
    // ones narrow: a 10-unit spire is about 15 across, a slope of better than one in two.
    relief(x, phase) {
        if (phase <= START_FLAT) return 0;
        const ramp = Math.min(1, (phase - START_FLAT) / START_RAMP);
        const cx = Math.round(x / PEAK_CELL_X), cz = Math.round(phase / PEAK_CELL_Z);
        let h = 0;
        for (let i = cx - 1; i <= cx + 1; i++) {
            for (let j = cz - 1; j <= cz + 1; j++) {
                const c = peakAt(i, j);
                if (c.top < 0.15) continue;
                let dx = x - c.mx, dz = phase - c.mz;
                // Box test before any shaping. Most of the nine never touch the point, and this throws them
                // out for the price of four comparisons instead of a rotation and a square root.
                if (dx > c.reach || dx < -c.reach || dz > c.reach || dz < -c.reach) continue;
                if (c.kind >= 0.8) { // Ridge: stretched along its own heading, so some relief runs in lines
                    const ux = dx * c.ca + dz * c.sa, uz = -dx * c.sa + dz * c.ca;
                    dx = ux / RIDGE_STRETCH; dz = uz;
                }
                const d = Math.hypot(dx, dz);
                if (d >= c.r) continue;
                const k = 1 - d / c.r;
                const smooth = k * k * (3 - 2 * k);
                let prof;
                if (c.kind < 0.3) prof = Math.pow(k, 0.62);        // Spire: pointed summit, near-vertical flanks
                else if (c.kind < 0.55) prof = smooth;             // Dome: broad and rounded
                else if (c.kind < 0.8) { const m = Math.min(1, k * 2.3); prof = m * m * (3 - 2 * m); } // Mesa
                else prof = smooth;                                // Ridge, shaped above
                h = Math.max(h, c.top * prof * ramp);
            }
        }
        return h;
    },

    spawnRow(z) {
        this.phase += this.SPACING;
        // Each row's columns sit one row's worth of lean further over than the row in front of it, which is
        // what makes the column lines straight. Set once, never touched again: a row's offset is part of the
        // land it belongs to, and anything that changes it afterwards drags the grid across the ground.
        const last = this.rows[this.rows.length - 1];
        this.rows.push({z, phase: this.phase, lean: (last ? last.lean : 0) + GRID_LEAN * this.SPACING});
    },

    init() {
        for (let z = 0.6; z <= this.edge(); z += this.SPACING) this.spawnRow(z);
    },

    update(dt) {
        for (const r of this.rows) r.z -= worldSpeed(r.z) * dt;
        // Keep one row behind the camera: the strip from it to the next row is what covers the bottom of the screen
        while (this.rows.length > 1 && this.rows[1].z <= 0) this.rows.shift();
        while (true) { // Fill out to the current spawn distance (it grows when the camera climbs)
            const last = this.rows[this.rows.length - 1];
            if (last && last.z > this.edge() - this.SPACING) break;
            this.spawnRow((last ? last.z : this.edge() - this.SPACING) + this.SPACING);
        }
    },

    // Ground height at a world point, interpolated between the bracketing rows the same way the strips are
    // drawn (linear in height between rows), so contact and standing objects match what's on screen
    groundAt(x, z) {
        const rows = this.rows;
        if (!rows.length) return GROUND_Y;
        if (z <= rows[0].z) return this.heightAt(x, rows[0].phase);
        for (let k = 0; k + 1 < rows.length; k++) {
            const a = rows[k], b = rows[k + 1];
            if (z <= b.z) {
                const t = (z - a.z) / (b.z - a.z);
                return this.heightAt(x, a.phase) * (1 - t) + this.heightAt(x, b.phase) * t;
            }
        }
        const last = rows[rows.length - 1];
        return this.heightAt(x, last.phase + (z - last.z)); // Beyond the last row: phase grows 1:1 with z
    },

    // Where the ground runs out: past where anything spawns, by more than the fade takes
    edge() { return Landscape.maxSpawnZ + TERRAIN_MARGIN; },

    // One render item per strip between consecutive rows, keyed by its far edge so objects standing
    // on the strip (z < far edge) are drawn after it and objects beyond it are hidden by its fill.
    // The fade goes to the grid lines only, never to the fill. Fading a whole strip leaves a see-through
    // hill, and anything standing beyond it shows straight through until the hill has closed twenty units
    // and solidified, which looks like the hill appearing out of nowhere in front of a target you were
    // already shooting at.
    strips() {
        this.mirror = new Map(); // Cleared once a frame: the mirrored rows are shared between every lake
        const out = [];
        const edge = this.edge();
        for (let k = 0; k + 1 < this.rows.length; k++) {
            const near = this.rows[k], far = this.rows[k + 1];
            const alpha = Math.max(0, Math.min(1, (edge - far.z) / STRIP_FADE_Z));
            out.push({x: cameraX, y: GROUND_Y, z: far.z, alpha, draw: () => this.drawStrip(near, far, k)});
        }
        return out;
    },

    // Columns are world-fixed x lines (so they converge toward the horizon), spaced wider in far bands
    // so the far field doesn't cost thousands of quads. Fog hides where the spacing steps.
    // Column spacing doubles with each band. The first two quarters of the view are drawn at full detail, so
    // the ground you are about to fly over has already finished resolving: anything coarser nearby and you
    // watch the land gain detail as it comes at you, which is the thing you notice.
    // Half the lines in the grid go at every one of those boundaries, and because the lattice is fixed in
    // the land the loss sweeps toward you as a seam. So the finer spacing is held on for LOD_BLEND units past
    // each boundary and the lines that the coarser spacing has no room for are faded out over that stretch
    // instead: they thin away rather than all leaving together. You cannot draw half a column, but you can
    // draw a whole one that is on its way out.
    colLod(z) {
        let step = 1;
        for (const b of LOD_BANDS) {
            if (z < b) return {step, ghost: 1};
            if (z < b + LOD_BLEND) return {step, ghost: 1 - (z - b) / LOD_BLEND};
            step *= 2;
        }
        return {step, ghost: 1};
    },
    colStep(z) { return this.colLod(z).step; },

    // Columns are a lattice in the land, drawn out to wherever the land leaves the screen. Once the view is
    // turned that is not symmetric: looking right, the land on the right has to be drawn much further out to
    // reach the right edge, while the land on the left falls off the left edge almost at once. Angles either
    // side of where you are looking, carried out to the depth of the row, which is exactly the two edges.
    columns(z, lean = 0) {
        const step = this.colStep(z);
        // Where the row crosses each edge of the screen. The view turns about the ship but the picture is
        // still drawn from the camera, so the two edges are the solutions of x = +/- HALF_FOV * z after the
        // turn. Looking up or down changes how far away a row ends up, so it widens the row as well: that is
        // the dy term. At heading and pitch zero this comes straight back to cameraX +/- HALF_FOV * z.
        const H = this.HALF_FOV;
        const ch = Math.cos(heading), sh = Math.sin(heading), cp = Math.cos(pitch), sp = Math.sin(pitch);
        const px = playerX - cameraX, dz = z - playerZ;
        // A row is made of land, which sits somewhere between the plain and the top of a mountain. Take
        // whichever of the two ends up furthest away once tilted, because that is the one that needs the
        // widest row: a near column that is drawn too short leaves a bare wedge at the edge of the screen.
        const dy = (sp > 0 ? GROUND_Y + RELIEF_MAX : GROUND_Y) - playerY;
        const edge = w =>
            playerX + (w * H * (playerZ + dy * sp + dz * ch * cp) + dz * sh - px) / Math.max(0.15, ch - w * H * sh * cp);
        const a = edge(-1), b = edge(1);
        // Padded by the lean as well: the near edge of a strip sits that far to the side of its far edge, so
        // without the slack the leading corner of the screen would show bare background.
        const slack = step + Math.abs(GRID_LEAN) * this.SPACING * 2;
        const lo = Math.min(a, b) - slack, hi = Math.max(a, b) + slack;
        const xs = [];
        for (let x = Math.floor((lo - lean) / step) * step + lean; x <= hi; x += step) xs.push(x);
        return xs;
    },

    // A row pair, upside down in the water, as flat screen segments. Worked out at most once a frame however
    // many lakes can see it -- every stretch of water in the view was mirroring the same rows over again,
    // and each column of that costs two terrain samples. Every other column only: this is a dim secondary
    // image behind a water tint, and nobody is counting its grid squares.
    mirrored(r) {
        const hit = this.mirror.get(r);
        if (hit) return hit;
        const out = [];
        const b = this.rows[r], a = this.rows[r + 1];
        const lean = a.lean - b.lean;
        const cols = this.columns(a.z, a.lean);
        let prevF = null, prevN = null;
        for (let i = 0; i < cols.length; i += 2) {
            const x = cols[i], n = x - lean;
            const fv = toView({x, y: 2 * WATER_LEVEL - this.heightAt(x, a.phase), z: a.z});
            const nv = toView({x: n, y: 2 * WATER_LEVEL - this.heightAt(n, b.phase), z: b.z});
            if (fv.z <= this.NEAR || nv.z <= this.NEAR) { prevF = prevN = null; continue; }
            const fp = screen(project(fv)), np = screen(project(nv));
            if (prevF) {
                out.push([prevF.x, prevF.y, fp.x, fp.y], [prevN.x, prevN.y, np.x, np.y]);
            }
            out.push([fp.x, fp.y, np.x, np.y]);
            prevF = fp; prevN = np;
        }
        this.mirror.set(r, out);
        return out;
    },

    // Whole strip as one path: all its quads share a depth, so one fill and one stroke do the job
    drawStrip(near, far, index = -1) {
        if (far.z <= this.NEAR) return;
        const fog = Math.min(1, far.z / FOG_FULL) * (FOG_LOW + (1 - FOG_LOW) * Math.min(1, Math.max(0, cameraY) / FOG_ALT));
        ctx.fillStyle = mixHex(GROUND_FILL, GROUND_FOG, fog);
        ctx.strokeStyle = `rgba(53, 94, 53, ${(1 - 0.9 * Math.min(1, far.z / Landscape.maxSpawnZ)).toFixed(2)})`; // Fog: far edges fade out
        ctx.lineWidth = 1;
        // Near-row points behind the clip plane slide up their edge toward the far row until they reach it.
        // Done after the view turn, not before: a turn moves points in depth, so a row that is in front of you
        // can have its far corner swung behind you, and clipping on where it was would miss that.
        const clip = (n, f) => {
            if (n.z >= this.NEAR) return n;
            const t = (this.NEAR - n.z) / (f.z - n.z);
            return {x: n.x + (f.x - n.x) * t, y: n.y + (f.y - n.y) * t, z: this.NEAR};
        };
        const pt = p => screen(project(p));
        const {step, ghost} = this.colLod(far.z);
        const N = [], F = [], keep = [], wet = [];
        // The near end of each column is the same lattice line one row nearer, which is however much the two
        // rows' offsets differ. The land underneath is untouched: this only changes which points get joined up.
        const lean = far.lean - near.lean;
        // A vertex on its way out is slid onto the straight line between the two neighbours that are staying,
        // in step with its own fade. By the time it goes it is already collinear with them, so dropping it
        // changes the shape by nothing: the mesh loses the detail gradually instead of the hills snapping
        // square. Fading the line alone never touched this -- the fill kept its full shape right up to the
        // frame the column vanished.
        const morph = (at, x0) => {
            const y = at(x0);
            return ghost >= 1 ? y : y * ghost + (1 - ghost) * (at(x0 - step) + at(x0 + step)) / 2;
        };
        const yFar = x => this.heightAt(x, far.phase), yNear = x => this.heightAt(x, near.phase);
        let anyWet = false;
        for (const x of this.columns(far.z, far.lean)) {
            // Which lattice line this is. The coarser spacing keeps the even ones, so the odd ones are the
            // ones on their way out. Taken from the x itself rather than from the loop index, or the parity
            // would flip about every time the window of drawn columns shifted along.
            const staying = Math.round((x - far.lean) / step) % 2 === 0;
            const n = x - lean;
            const hf = staying ? yFar(x) : morph(yFar, x), hn = staying ? yNear(n) : morph(yNear, n);
            const f = toView({x, y: hf, z: far.z});
            if (f.z <= this.NEAR) continue;
            F.push(pt(f));
            N.push(pt(clip(toView({x: n, y: hn, z: near.z}), f)));
            keep.push(staying);
            wet.push(hf <= WATER_LEVEL + 1e-9 && hn <= WATER_LEVEL + 1e-9);
            anyWet = anyWet || wet[wet.length - 1];
        }
        // Filled as the band between its two rows, and nothing more. A curtain hanging down to the bottom
        // of the screen does occlude better -- it is the usual answer for a heightfield under a painter's
        // algorithm -- but each strip's fill then paints over the grid lines of every strip behind it that
        // the band would have left alone, and the lattice across the land goes with them. The lines are
        // worth more than the few pixels of far hillside that show over a near ridge.
        ctx.beginPath();
        for (let i = 0; i + 1 < F.length; i++) {
            const a = F[i], b = F[i + 1], c = N[i + 1], d = N[i];
            ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath();
        }
        ctx.fill();
        // Standing water is flat, so it is already drawn: the surface is the ground as far as everything else
        // is concerned. All that is left is to say so, by striking its lines again in the colour of water.
        // Only the strips that have any build the extra path at all.
        const drawWater = () => {
            if (!anyWet) return;
            // Filled first: until the water was a surface of its own it was only a few blue lines on the
            // same colour as the land, and nothing can be reflected in that.
            ctx.fillStyle = WATER_FILL;
            ctx.beginPath();
            for (let i = 0; i + 1 < F.length; i++) {
                if (!wet[i] || !wet[i + 1]) continue;
                const a = F[i], b = F[i + 1], c = N[i + 1], d = N[i];
                ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath();
            }
            ctx.fill();
            // The land behind it, upside down, showing only through the water. Objects can be reflected
            // without clipping because each is a small thing over a known spot; a hillside is neither, and
            // its reflection would be all over the bank. The water path is still current, so clipping to it
            // costs nothing more than having built it.
            if (index >= 0) {
                ctx.save();
                ctx.clip();
                ctx.strokeStyle = WATER_MIRROR;
                ctx.lineWidth = 1;
                ctx.beginPath();
                for (let r = index + 1; r < Math.min(this.rows.length - 1, index + 1 + MIRROR_ROWS); r++)
                    for (const seg of this.mirrored(r)) { ctx.moveTo(seg[0], seg[1]); ctx.lineTo(seg[2], seg[3]); }
                ctx.stroke();
                // ...and whatever is standing behind it, through the same clip. This is why they are drawn
                // here rather than handed to renderAll as items: an object only needs to be *near* water to
                // be seen in it, and without the clip its reflection lands on the bank instead.
                const back = far.z + MIRROR_REACH;
                for (const o of mirrorSubjects) {
                    if (o.z <= far.z || o.z > back) continue;
                    const up = o.toWorld ? v => o.toWorld(v) : v => translate(v, o.x, o.y, o.z);
                    ctx.globalAlpha = (o.alpha ?? 1) * REFLECT_ALPHA;
                    drawShape(o.shape, v => { const w = up(v); return toView({x: w.x, y: 2 * WATER_LEVEL - w.y, z: w.z}); },
                              o.color, false);
                }
                ctx.globalAlpha = 1;
                ctx.restore();
            }
            ctx.strokeStyle = WATER_COLOR;
            ctx.beginPath();
            for (let i = 0; i < F.length; i++) {
                if (!wet[i]) continue;
                ctx.moveTo(F[i].x, F[i].y); ctx.lineTo(N[i].x, N[i].y);
                if (i + 1 < F.length && wet[i + 1]) {
                    ctx.moveTo(F[i].x, F[i].y); ctx.lineTo(F[i + 1].x, F[i + 1].y);
                    ctx.moveTo(N[i].x, N[i].y); ctx.lineTo(N[i + 1].x, N[i + 1].y);
                }
            }
            ctx.stroke();
        };
        if (ghost >= 1) { ctx.stroke(); drawWater(); return; } // The usual case: one path, one stroke
        // Inside a blend band it takes two. Everything that is staying...
        ctx.beginPath();
        for (let i = 0; i + 1 < F.length; i++) {
            ctx.moveTo(F[i].x, F[i].y); ctx.lineTo(F[i + 1].x, F[i + 1].y); // Along the rows, which never go
            ctx.moveTo(N[i].x, N[i].y); ctx.lineTo(N[i + 1].x, N[i + 1].y);
        }
        for (let i = 0; i < F.length; i++)
            if (keep[i]) { ctx.moveTo(F[i].x, F[i].y); ctx.lineTo(N[i].x, N[i].y); }
        ctx.stroke();
        // ...and then the columns the next band has no room for, thinning away
        const full = ctx.globalAlpha;
        ctx.globalAlpha = full * ghost;
        ctx.beginPath();
        for (let i = 0; i < F.length; i++)
            if (!keep[i]) { ctx.moveTo(F[i].x, F[i].y); ctx.lineTo(N[i].x, N[i].y); }
        ctx.stroke();
        ctx.globalAlpha = full;
        drawWater();
    }
};
Terrain.init();

// ============================================================================
// EXPLOSIONS (fireworks of small boxes)
// ============================================================================
const SPARK_COLORS = ["#FF3030", "#FF8800", "#FFE030"];
const SPARK_MIN = 0.03, SPARK_MAX = 0.12; // Half-extents per axis
// A chip that has come to rest is not always finished. A steep enough face keeps pushing it along, but most
// ground does not: each piece lodges where it lands unless the slope beats its own grip, so a hillside ends up
// strewn with wreckage rather than swept clean into the valley.
const DEBRIS_SLIDE = 6;    // How hard a slope of one-in-one drives a chip that is going to slide at all
const DEBRIS_DRAG = 3.5;   // 1/s it scrubs off, so it trickles down rather than tobogganing
const DEBRIS_PROBE = 0.5;  // How far either side the slope is read off, wide enough not to chatter on noise
// A strut that has come to rest lies down. A tower is mostly uprights, so most of what comes off one landed
// standing on end and read as a row of posts planted in the ground rather than as wreckage.
const STRUT_LAY = 0.6;     // Seconds from however it landed to flat on the ground
const DEBRIS_GRIP = [0.25, 0.9]; // Slope each piece can hold on: anything shallower and it simply stays put
// Air drag on a tumbling chip, which is what bends its flight into an arc. Without it the sideways speed is
// constant, and once the fall reaches terminal the whole path is a straight diagonal line.
const DEBRIS_AIR = 0.7;    // 1/s off the sideways speed
const DEBRIS_TERMINAL = 9; // Fast: a guard against the very long approaches, not something a near burst meets
const SPARK_BIG = 0.004;                 // Volume above which a spark is debris: falls, bounces once, stays until off screen
const sparks = [];

// Burst an object into random-sized boxes whose total volume doesn't exceed `budget` (default: the object's volume),
// colored from `colors` (default: fire)
// Debris falls, bounces once and lies there until it scrolls off, which is right for something that broke on
// or near the ground. Anything that comes apart clear of the ground has nowhere to put wreckage, so its fire
// burns out on the way down instead. That is decided here, from the height of the burst, rather than being
// remembered at each of the dozen call sites. Pass `fade` explicitly to override.
const AIRBURST_CLEARANCE = 1.5;
function explode(obj, budget, colors = SPARK_COLORS, fade) {
    if (fade === undefined)
        fade = obj.y !== undefined && obj.y - Terrain.groundAt(obj.x, obj.z) > AIRBURST_CLEARANCE;
    const b = bounds(obj.shape, v => v);
    if (budget === undefined) budget = (b.maxX - b.minX) * (b.maxY - b.minY) * (b.maxZ - b.minZ);
    // Chunk size follows the volume that broke. Gun emplacements and silos are many times a crate, and shedding
    // the same 0.12 chips either way made the big structures burst into confetti.
    // Chunk size still follows the volume that broke, but less steeply and capped lower: a gun emplacement
    // used to come apart into a handful of slabs, where what reads as a structure breaking up is a lot of
    // small pieces. The budget is unchanged, so smaller chunks simply means more of them.
    const scale = Math.max(1, Math.min(2.1, Math.cbrt(budget) / 0.8));
    const lo = SPARK_MIN * scale, hi = SPARK_MAX * scale;
    // Capped well below what the budget would pay for. The struts coming off the frame are what say how much
    // of the thing broke; the chunks are only there to say that it did, and fifty of them buried the wreck.
    for (let i = 0; i < 20 && budget >= 8 * SPARK_MIN ** 3; i++) {
        let hx = rand(lo, hi), hy = rand(lo, hi), hz = rand(lo, hi);
        let vol = 8 * hx * hy * hz;
        if (vol > budget) { hx = hy = hz = Math.cbrt(budget / 8); vol = budget; } // Last piece takes what's left
        budget -= vol;
        // Random direction on the sphere, random speed. Speed grows with the structure so a gun emplacement
        // scatters across its own footprint instead of dropping everything in one heap on the spot it stood.
        const theta = rand(0, Math.PI * 2), phi = Math.acos(rand(-1, 1)), speed = rand(1, 3) * Math.sqrt(scale);
        // And each piece starts where it broke off, not all from the centre
        const from = {x: obj.x + rand(b.minX, b.maxX), y: obj.y + rand(b.minY, b.maxY), z: obj.z + rand(b.minZ, b.maxZ)};
        const colour = colors[i % colors.length];
        addSpark(from, [hx, hy, hz],
            [speed * Math.sin(phi) * Math.cos(theta), speed * Math.sin(phi) * Math.sin(theta), speed * Math.cos(phi)],
            // A fading burst has to last long enough to read as burning wreckage falling away, rather than
            // blinking out: it is replacing debris that used to lie about for good.
            // Only wreckage lies about afterwards. A chip the colour of the flame is flame: it has to burn
            // out, or an impact leaves a scatter of red and yellow boxes sitting on the ground for good.
            rand(0.4, 0.8) * (fade ? 2.5 : 1), colour, !fade && vol > SPARK_BIG && !SPARK_COLORS.includes(colour));
    }
}

// An aircraft blown apart outright comes to pieces in mid-air. Nothing it sheds has anywhere to land, so its
// fire burns out on the way down instead of hanging in the sky until the world scrolls past it.
const explodeAircraft = o => { explode(o); smokeBurst(o, 8); };

// Something coming apart throws off whatever it was made of, not two dozen copies of the one solid
function addSpark({x, y, z}, [hx, hy, hz], [vx, vy, vz], life, color, big, shape) {
    const solid = DEBRIS_SOLIDS[Math.floor(Math.random() * DEBRIS_SOLIDS.length)];
    const s = {shape: shape ?? scaledSolid(solid, hx, hy, hz), hy, x, y, z, vx, vy, vz, big, bounced: false,
        grip: rand(...DEBRIS_GRIP), life, maxLife: life, alpha: 1, color};
    if (shape && shape.name === "Strut") {
        // Carried as a half-vector and swung flat once it is down, rather than as fixed geometry. The two
        // ends are plus and minus that vector, so which end a vertex is can be read off its own direction.
        const half = shape.vertices[1], len = Math.hypot(half.x, half.y, half.z) || 1e-6;
        const flat = Math.hypot(half.x, half.z);
        const dir = flat > 1e-3 ? {x: half.x / flat, z: half.z / flat}
            : {x: Math.cos(s.grip * 99), z: Math.sin(s.grip * 99)}; // Dead upright: it has to pick a way to go
        s.half = half;
        s.lay = 0;
        s.flat = {x: dir.x * len, y: 0, z: dir.z * len};
        s.toWorld = function (v) {
            const t = this.lay;
            const c = {x: this.half.x + (this.flat.x - this.half.x) * t,
                       y: this.half.y * (1 - t),
                       z: this.half.z + (this.flat.z - this.half.z) * t};
            const end = v.x * this.half.x + v.y * this.half.y + v.z * this.half.z >= 0 ? 1 : -1;
            return translate({x: c.x * end, y: c.y * end, z: c.z * end}, this.x, this.y, this.z);
        };
    }
    sparks.push(s);
}

// Parts torn off the tumbling ship: ship-colored debris that bounces and stays
// Distance a dragging hull still has in it, from the slope right in front of it: level ground gives the
// full run, a rising face gives less, and anything steeper than CRAWL_STOP_SLOPE gives none.
function crawlLeft() {
    const here = Terrain.groundAt(playerX, playerZ);
    const slope = Terrain.groundAt(playerX, playerZ + 1) - here;
    return CRAWL_FLAT * Math.max(0, 1 - slope / CRAWL_STOP_SLOPE);
}

// Slice a cloud where the ship passes through. The slot is the ship's own bounding box (so a rolled ship cuts a
// narrow vertical slit, a level one a wide low one): up to four pieces remain, drifting apart and briefly dimmed,
// and vapor puffs rise from the cut. Returns the pieces that replace the cloud.
function sliceCloud(cloud, cut) {
    const b = bounds(cloud.shape, v => v); // Local half extents
    const gap = 0.15;                       // Wider than the collision margin so the pieces don't get re-sliced
    const x0 = cloud.x + b.minX, x1 = cloud.x + b.maxX, y0 = cloud.y + b.minY, y1 = cloud.y + b.maxY;
    const cx0 = cut.minX - gap, cx1 = cut.maxX + gap, cy0 = cut.minY - gap, cy1 = cut.maxY + gap;
    const pieces = [];
    const add = (px0, px1, py0, py1, vx, vy) => {
        if (px1 - px0 < 0.1 || py1 - py0 < 0.08) return;
        const p = new ObjectInstance(box("Cloud", (px1 - px0) / 2, (py1 - py0) / 2, b.maxZ), (px0 + px1) / 2, (py0 + py1) / 2, cloud.z, cloud.color, false);
        p.vx = vx; p.vy = vy; p.highCloud = cloud.highCloud;
        // A slice happens at your nose, so the pieces are there at once: they dip at the cut rather than fading in
        p.baseAlpha = cloud.baseAlpha; p.alpha = cloud.baseAlpha * 0.4;
        pieces.push(p);
    };
    add(x0, Math.min(x1, cx0), y0, y1, -0.3, 0); // Left of the slot
    add(Math.max(x0, cx1), x1, y0, y1, 0.3, 0);  // Right of the slot
    const mx0 = Math.max(x0, cx0), mx1 = Math.min(x1, cx1);
    add(mx0, mx1, Math.max(y0, cy1), y1, 0, 0.3); // Above the slot
    add(mx0, mx1, y0, Math.min(y1, cy0), 0, -0.3); // Below the slot
    for (let i = 0; i < 16; i++) { // Vapor along the cut
        const r = () => rand(0.02, 0.05), life = rand(0.8, 1.5);
        puffs.push({shape: box("Puff", r(), r(), r()), x: rand(cx0, cx1), y: rand(Math.max(y0, cy0), Math.min(y1, cy1)),
            z: cloud.z + rand(b.minZ, b.maxZ), vy: rand(0.2, 0.5), life, maxLife: life, alpha: 1, color: "#FFFFFF"});
    }
    playCloudSound(cloud);
    return pieces;
}

// Embers: small hot sparks the fire throws upward
let emberTimer = 0;
function emitEmbers(origin, dt) {
    emberTimer += dt;
    while (emberTimer >= 0.08) {
        emberTimer -= 0.08;
        const h = rand(SPARK_MIN, 0.045);
        addSpark({x: origin.x + rand(-0.2, 0.2), y: origin.y, z: origin.z + rand(-0.2, 0.2)}, [h, h, h],
            [rand(-0.7, 0.7), rand(2, 4), rand(-0.7, 0.7)], rand(0.5, 1.0), SPARK_COLORS[1 + Math.floor(Math.random() * 2)], false);
    }
}

const WATER_DRIFT = 0.8;   // How much harder the wind pushes something floating than it pushes smoke
// The wind settles across your track by design, so it slides a floating piece sideways and leaves it at
// the same distance -- and line weight is flat for everything inside LINE_NEAR, so it kept full 3px lines
// however long it floated even as perspective shrank it. A lake has an outflow as well as a wind: this
// carries the piece downstream, out of the flat zone, and the weight it is drawn with follows it out.
const WATER_CURRENT = 0.3; // Units a second the surface itself carries something, straight downstream

function updateSparks(dt) {
    const wind = windAt(last / 1000); // One reading a frame, the same one the columns lean in
    for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        // Far = slow, near = fast, like everything else in the scene: velocity builds in scene time, but the motion
        // shown is scaled by depth (1x at the ship's distance), so a far burst speeds up as the world brings it closer.
        // Debris is damped with distance so a far burst drifts and quickens as it closes. An arc is not
        // debris: it is over in a third of a second wherever it happens, and at a thirteenth speed it hung
        // in the air instead of snapping. Perspective alone is enough to make a distant one look distant.
        const k = s.quick ? 1 : Math.min(1, (SHIP_BASE_Z + 1) / Math.max(s.z, 0.1));
        if (!s.big) { s.life -= dt * k; s.alpha = s.life / s.maxLife; } // Small and medium fade (slower when far); debris doesn't
        if (s.life <= 0 || s.z < 0.5 || offScreen(toView(s))) { sparks.splice(i, 1); continue; }
        s.vy = Math.max(s.vy - 4 * dt, -DEBRIS_TERMINAL); // Terminal is a guard, far above anything a near burst reaches
        if (!s.down) { const air = Math.exp(-DEBRIS_AIR * dt); s.vx *= air; s.vz *= air; } // Bends the throw into an arc
        s.x += s.vx * k * dt;
        s.y += s.vy * k * dt;
        s.z += s.vz * k * dt - worldSpeed(s.z) * dt; // Burst outward (depth-scaled) while riding the world flow
        const ground = Terrain.groundAt(s.x, s.z);
        if (s.vy < 0 && s.y - s.hy <= ground) {
            s.y = ground + s.hy;
            // The ground stopped wreckage and let everything else straight through, so a burst over a hillside
            // rained burning chips down inside it. Nothing goes under the land.
            if (!s.big) { s.vy = 0; s.vx *= 0.4; s.vz *= 0.4; } // Burns itself out where it landed
            else if (s.bounced) { s.down = true; s.vy = 0; s.wet = !Terrain.dry(s.x, s.z); } // Down for good
            else { s.vy *= -0.5; s.vx *= 0.3; s.vz *= 0.3; s.bounced = true; } // First touchdown: bounce, scrub speed
        }
        // Down does not mean stopped. A chip that came to rest on a hillside works its way on down it, and
        // whatever is lying on the ground stays on the ground as the land it is lying on flows past: pinning
        // its height once, where it first touched, left it hanging over the valley or buried in the next rise.
        if (s.down && s.half && s.lay < 1) { // Settling flat, and sitting lower as it does
            s.lay = Math.min(1, s.lay + dt / STRUT_LAY);
            s.hy = Math.abs(s.half.y) * (1 - s.lay);
        }
        // It came down in water: under it goes, and out of sight. It keeps riding the world flow on the way,
        // because the flow is applied above and nothing here stops it, so a piece sits at the surface and
        // drifts with the lake for a second before it goes. That was not designed and it is worth keeping.
        if (s.down && s.wet) {
            // Pushed along by the same wind the smoke leans in. Nothing else was moving it in depth, so it
            // sat at one distance and never thinned however long it floated; now it is carried off and the
            // weight of its lines answers to that. Mostly across your track, since that is where the wind
            // tends to settle, so the thinning is slight and the drift is the part you see.
            s.x += wind.x * WATER_DRIFT * dt;
            s.z += (wind.z * WATER_DRIFT + WATER_CURRENT) * dt;
            s.y -= SINK_RATE * dt;
            s.alpha = Math.max(0, 1 + (s.y + s.hy - WATER_LEVEL) / SINK_GONE);
            if (s.alpha <= 0) sparks.splice(i, 1);
            continue;
        }
        if (s.down) {
            const gx = (Terrain.groundAt(s.x + DEBRIS_PROBE, s.z) - Terrain.groundAt(s.x - DEBRIS_PROBE, s.z)) / (2 * DEBRIS_PROBE);
            const gz = (Terrain.groundAt(s.x, s.z + DEBRIS_PROBE) - Terrain.groundAt(s.x, s.z - DEBRIS_PROBE)) / (2 * DEBRIS_PROBE);
            if (Math.hypot(gx, gz) > s.grip) {        // Steeper than it can hold: it works its way on down
                const scrub = Math.exp(-DEBRIS_DRAG * dt);
                s.vx = (s.vx - gx * DEBRIS_SLIDE * dt) * scrub;
                s.vz = (s.vz - gz * DEBRIS_SLIDE * dt) * scrub;
            } else s.vx = s.vz = 0;                   // Lodged where it landed, which is most of the time
            s.vy = 0;
            s.y = Terrain.groundAt(s.x, s.z) + s.hy;
        }
    }
}

// Puffs: rising, fading boxes. Gray ones are the smoke trail and the wreck's smoke column, hot ones are its fire.
// Wind, and smoke is the only thing that answers to it. Fire is gone too quickly to be pushed anywhere,
// debris is heavy, and the clouds are so far off that moving them would read as the world sliding rather
// than as weather. A slow wander rather than a steady blow, so a column leans one way for a while and then
// leans back, and two columns a hundred units apart lean the same way at the same time.
const WIND_PHASE = (TERRAIN_SEED % 997) / 997 * Math.PI * 2; // The gust, off the same seed as the land
const WIND_SPEED = 0.6;          // Units a second at full strength
const WIND_HOLD = [10, 60];      // Seconds a direction lasts before it shifts to the next
const WIND_SHIFT = 5;            // ...and how long the shift itself takes
const WIND_SPREAD = 0.45;        // How far off square-across it is allowed to settle, in radians
// It blows harder the higher you go. That is what bends a column into a curve rather than leaning it over
// as a straight diagonal: the smoke at the bottom is barely pushed and the smoke at the top is pushed hard,
// and since each puff climbs through the gradient it gathers sideways travel faster the further it rises.
const WIND_SHEAR_FLOOR = 0.25;   // Share of the wind there is right down on the deck
const WIND_SHEAR_SPAN = 11;      // Units of climb to reach the full strength
const WIND_SHEAR_MAX = 2.0;      // ...and it carries on past it, to this
const windShear = y => Math.max(WIND_SHEAR_FLOOR,
    Math.min(WIND_SHEAR_MAX, WIND_SHEAR_FLOOR + (y - GROUND_Y) / WIND_SHEAR_SPAN));
// It holds a heading for a while and then changes, rather than turning continuously: weather that is always
// on the move reads as the scene drifting, where a steady wind that shifts now and then reads as wind.
// Settles across your track, left to right or right to left, because that is the only direction you can see
// it in -- smoke blowing away down the z axis just gets shorter.
// Picked from the terrain hash rather than from Math.random, so a given map always blows the same way and
// nothing has to be carried between frames except which spell we are in.
let windSpell = -1, windUntil = 0, windSwap = 0, windFrom = 0, windTo = 0;
const windAt = t => {
    while (t >= windUntil) { // Only ever advances, so calling this from anywhere is safe
        const n = ++windSpell, k = TERRAIN_SEED % 997;
        windFrom = windTo;
        windSwap = windUntil;
        windTo = (hash2(n, k) < 0.5 ? 0 : Math.PI) + (hash2(n + 71, k) - 0.5) * 2 * WIND_SPREAD;
        windUntil += WIND_HOLD[0] + hash2(n + 13, k) * (WIND_HOLD[1] - WIND_HOLD[0]);
    }
    const turn = Math.max(0, Math.min(1, (t - windSwap) / WIND_SHIFT));
    const dir = windFrom + (windTo - windFrom) * (turn * turn * (3 - 2 * turn)); // Veers rather than snaps
    const gust = 0.6 + 0.4 * Math.sin(t * 0.11 + WIND_PHASE * 3);
    return {x: Math.cos(dir) * WIND_SPEED * gust, z: Math.sin(dir) * WIND_SPEED * gust};
};

const SMOKE = {colors: ["#555555", "#777777", "#999999"], size: [0.02, 0.05], rise: [0.2, 0.5], life: [1.5, 2.5], spread: 0.05, every: 0.04, drift: 1, timer: 0};
// Flame off a hull that is dragging. Same colours, but it lies back along the furrow the way the smoke does
// instead of standing up off it, so the fire and the smoke make one tail rather than two.
const CRAWL_FIRE = {colors: SPARK_COLORS, size: [0.03, 0.08], rise: [0.1, 0.35], life: [0.4, 0.8], spread: 0.06, every: 0.03, timer: 0};
const FIRE  = {colors: SPARK_COLORS,                      size: [0.03, 0.08], rise: [0.8, 1.6], life: [0.2, 0.5], spread: 0.25, every: 0.02, timer: 0};
// A burning emplacement: bigger and slower than the ship's own fire, and a good deal less of it per second,
// because several of these can be alight at once while there is only ever one wreck of yours.
const WRECK_FIRE  = {...FIRE,  size: [0.05, 0.13], rise: [0.6, 1.3], life: [0.3, 0.7], spread: 0.45, every: 0.07};
const WRECK_SMOKE = {...SMOKE, size: [0.05, 0.11], rise: [0.3, 0.7], life: [2.0, 3.5], spread: 0.35, every: 0.10};
// Fire clinging to the structure itself rather than pooling at its feet: tighter, sparser, and placed up where
// the thing actually burns. Without these a knocked-out mast is a tall dark shape with a fire at the bottom.
const WRECK_FIRE_HOT = {...FIRE, size: [0.04, 0.10], rise: [0.7, 1.5], life: [0.25, 0.6], spread: 0.18, every: 0.11};
const WRECK_HOTSPOTS = 2;
const WRECK_FLAME_TIME = 7;  // Seconds of open flame
const WRECK_SMOKE_TIME = 18; // It goes on smoking long after the fire is out
// An aircraft that went in burns as a pyre rather than as a damaged emplacement: bigger, and the smoke climbs
// a long way, because out in open country the column is the only thing marking where it came down.
const PYRE_FIRE  = {...WRECK_FIRE,  size: [0.07, 0.16], rise: [0.8, 1.6], every: 0.05};
const PYRE_SMOKE = {...WRECK_SMOKE, size: [0.09, 0.18], rise: [1.0, 1.8], life: [5.0, 9.0], every: 0.07};
const puffs = [];

function emitPuffs(kind, origin, dt, clock = kind) {
    clock.timer += dt;
    while (clock.timer >= kind.every) {
        clock.timer -= kind.every;
        const r = () => rand(...kind.size);
        const life = rand(...kind.life);
        puffs.push({
            shape: box("Puff", r(), r(), r()),
            x: origin.x + rand(-kind.spread, kind.spread), y: origin.y, z: origin.z + rand(-kind.spread, kind.spread),
            vy: rand(...kind.rise), drift: kind.drift, life, maxLife: life, alpha: 1,
            color: kind.colors[Math.floor(Math.random() * kind.colors.length)],
        });
    }
}

function updatePuffs(dt) {
    const wind = windAt(last / 1000); // One reading a frame: every column leans together, as they should
    for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.life -= dt;
        p.alpha = Math.max(0, p.life / p.maxLife);
        p.y += p.vy * dt;                           // Rise
        // Far trails drift exactly as the aircraft that laid them does, so the trail stays glued to its flight path.
        // Close ones use the base rate: the near-camera acceleration would sweep the ship's own trail away instantly.
        p.z -= (p.far ? worldSpeed(p.z) : WORLD_BASE_SPEED * throttle) * dt;
        // Leaned over by however hard it is blowing. The longer a puff has been up, the further it has been
        // carried, so a column bends away from its own base without anything having to work out that it is
        // part of a column at all.
        if (p.drift) {
            const k = p.drift * windShear(p.y) * dt;
            p.x += wind.x * k;
            p.z += wind.z * k;
        }
        // Smoke does not go underground. A trail laid along a dive sits low, and the hills coming up under it
        // as the world flows past swallowed it. The height test first, because nothing above the tallest
        // possible ground can be inside any of it and sampling the terrain is far from free.
        if (p.y < GROUND_Y + RELIEF_MAX) p.y = Math.max(p.y, Terrain.groundAt(p.x, p.z));
        if (p.life <= 0 || p.z < 0.5 || offScreen(toView(p))) puffs.splice(i, 1);
    }
}

// Threat ring: a red circle drawn around each inbound rocket, its radius the distance the rocket still has to
// cover. It starts wide and converges on the rocket as it closes, tightening and brightening on the way in, so a
// glance tells you both where the thing is and how long you have. One per rocket, not just the nearest.
function drawThreatRings(live) {
    if (!live) return;
    ctx.strokeStyle = "#FF3030";
    for (const m of missiles) {
        if (m.z <= playerZ) continue; // Already gone past: no longer a threat
        const t = toView(m);
        if (t.z <= 0) continue;
        const dist = Math.hypot(m.x - playerX, m.y - playerY, m.z - playerZ);
        const frac = Math.min(1, dist / MISSILE_WARN_RANGE);
        const p = screen(project(t));
        ctx.lineWidth = 1 + 2 * (1 - frac);         // Thickens as it closes
        ctx.globalAlpha = 0.45 + 0.55 * (1 - frac);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10 + 70 * frac, 0, Math.PI * 2); // Converges onto the rocket
        ctx.stroke();
    }
    ctx.globalAlpha = 1;
}

// ============================================================================
// INSTRUMENT PANEL: a strip along the bottom, laid out like a cockpit. An annunciator row of labelled lamps across
// the top, unlit ones left visible so you learn where each warning will appear, and gauges beneath.
// ============================================================================
const PANEL = {
    x: 8, y: 8, w: 784, h: 92,
    FRAME: "#2A3A2A", FACE: "#0D140D", TEXT: "#8FB88F",
    RED: "#FF3A3A", AMBER: "#FFB030", GREEN: "#50FF50",
};

function panelBox(x, y, w, h, label) {
    ctx.fillStyle = PANEL.FACE;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = PANEL.FRAME;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = PANEL.TEXT;
    ctx.font = '9px monospace';
    ctx.fillText(label, x + 5, y + 11);
}

// A lamp with its legend. Unlit lamps stay faintly visible, the way a real annunciator panel does.
function panelLed(x, y, on, color, legend) {
    ctx.globalAlpha = on ? 1 : 0.16;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, 11, 11);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = PANEL.FRAME;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, 11, 11);
    ctx.fillStyle = on ? color : PANEL.TEXT;
    ctx.globalAlpha = on ? 1 : 0.5;
    ctx.font = '9px monospace';
    ctx.fillText(legend, x + 16, y + 9);
    ctx.globalAlpha = 1;
}

function panelBar(x, y, w, h, frac, color) {
    ctx.strokeStyle = PANEL.FRAME;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x + 1, y + 1, Math.max(0, Math.min(1, frac)) * (w - 2), h - 2);
}

// Discrete stores, drawn as pips: you read "three left" at a glance rather than parsing a number
function panelPips(x, y, count, max, color) {
    for (let i = 0; i < max; i++) {
        ctx.globalAlpha = i < count ? 1 : 0.16;
        ctx.fillStyle = color;
        ctx.fillRect(x + i * 11, y, 7, 11);
    }
    ctx.globalAlpha = 1;
}

function panelValue(x, y, text, color) {
    ctx.fillStyle = color;
    ctx.font = 'bold 15px monospace';
    ctx.fillText(text, x, y);
}

function drawPanel(lamps, alt) {
    ctx.fillStyle = PANEL.FACE;
    ctx.fillRect(PANEL.x, PANEL.y, PANEL.w, PANEL.h);
    ctx.strokeStyle = PANEL.FRAME;
    ctx.lineWidth = 2;
    ctx.strokeRect(PANEL.x, PANEL.y, PANEL.w, PANEL.h);

    let lx = PANEL.x + 10;                       // Annunciator row
    for (const l of lamps) {
        panelLed(lx, PANEL.y + 8, l.on, l.color, l.text);
        lx += 22 + l.text.length * 5.6;
    }

    const gy = PANEL.y + 32, gh = 50;            // Gauges, left to right across the panel
    panelBox(PANEL.x + 8, gy, 100, gh, 'ALTITUDE');
    panelBar(PANEL.x + 14, gy + 18, 88, 10, alt / 12, alt < GROUND_WARN ? PANEL.RED : PANEL.GREEN);
    panelValue(PANEL.x + 14, gy + 44, alt.toFixed(1), alt < GROUND_WARN ? PANEL.RED : PANEL.TEXT);

    panelBox(PANEL.x + 112, gy, 100, gh, 'THROTTLE');
    panelBar(PANEL.x + 118, gy + 18, 88, 10, throttle / THROTTLE_MAX, PANEL.GREEN);
    panelValue(PANEL.x + 118, gy + 44, `${throttle.toFixed(2)}x`, PANEL.TEXT);

    panelBox(PANEL.x + 216, gy, 120, gh, 'GUNS');
    panelBar(PANEL.x + 222, gy + 18, 108, 10, gunAmmo / GUN_AMMO_MAX, gunAmmo < BURST_SIZE ? PANEL.RED : PANEL.GREEN);
    panelValue(PANEL.x + 222, gy + 44, `${Math.floor(gunAmmo)}`, gunAmmo < BURST_SIZE ? PANEL.RED : PANEL.TEXT);

    panelBox(PANEL.x + 340, gy, 76, gh, 'MISSILES');
    panelPips(PANEL.x + 345, gy + 18, missileAmmo, MISSILE_AMMO_MAX, PANEL.AMBER);
    panelValue(PANEL.x + 345, gy + 44, `${missileAmmo}`, PANEL.TEXT);

    panelBox(PANEL.x + 420, gy, 76, gh, 'RECOVERY');
    panelPips(PANEL.x + 426, gy + 18, recoveryCharges, RECOVERY_MAX, PANEL.GREEN);
    panelValue(PANEL.x + 426, gy + 44, `${recoveryCharges}`, recoveryCharges > 0 ? PANEL.TEXT : PANEL.RED);

    // How many breaks are left, as a bar and as a count: you read "two" at a glance mid-dive
    const breaksLeft = Math.floor(breakEnergy / BREAK_COST + 1e-9);
    panelBox(PANEL.x + 500, gy, 76, gh, 'BREAK');
    panelBar(PANEL.x + 506, gy + 18, 64, 10, breakEnergy, breaksLeft ? PANEL.GREEN : PANEL.RED);
    panelValue(PANEL.x + 506, gy + 44, `${breaksLeft}`, breaksLeft ? PANEL.TEXT : PANEL.RED);

    panelBox(PANEL.x + 580, gy, 94, gh, 'SCORE');
    panelValue(PANEL.x + 586, gy + 40, `${score}`, FOREGROUND);

    panelBox(PANEL.x + 678, gy, 92, gh, 'DISTANCE');
    panelValue(PANEL.x + 684, gy + 40, odometer(distanceFlown), PANEL.TEXT);
}

// Reticle where a bullet fired now would be 12 units out
function drawCrosshair() {
    if (shipState !== 'flying') return;
    const f = aimForward(), nose = playerToWorld({x: 0, y: 0, z: 0.25});
    const t = toView({x: nose.x + f.x * 12, y: nose.y + f.y * 12, z: nose.z + f.z * 12});
    if (t.z <= 0) return;
    const s = screen(project(t));
    ctx.strokeStyle = FOREGROUND;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 8, 0, Math.PI * 2);
    for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(s.x + ax * 4, s.y + ay * 4); ctx.lineTo(s.x + ax * 13, s.y + ay * 13); }
    ctx.stroke();
}

// A round coming straight at you has almost no apparent motion, so a streak alone collapses to a point.
// Real tracers read because they glow, so draw a marker with a floor on its screen size, growing as it closes.
function drawTracerDot(at, color, minPx = 5) {
    const t = toView(at);
    if (t.z <= 0) return;
    const p = screen(project(t));
    const sz = Math.max(minPx, 36 / Math.max(t.z, 0.5));
    ctx.fillStyle = color;
    ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
}

// A short bright line between two world points: a tracer round in flight
function drawStreak(a, b, color) {
    const ta = toView(a), tb = toView(b);
    if (ta.z <= 0 || tb.z <= 0) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    const pa = screen(project(ta)), pb = screen(project(tb));
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
}

// Draw anything with {shape, x, y, z, color, alpha?} far to near, so closer things paint over farther ones
function renderAll(items) {
    // World depth, not view depth. A turn does move things in depth, so view depth looks like the right
    // answer -- but a terrain strip is a band running right across the picture and cannot be reduced to a
    // single depth once the view is turned, while the object standing on it can. Measuring the strip at the
    // middle of the screen and the object at its own position made everything off to one side sort deeper
    // than the ground it was standing on, and the ground painted over it. World z has no such problem: an
    // object pinned between two rows is inside that strip wherever you are looking from.
    for (const o of [...items].sort((a, b) => b.z - a.z)) { // Stable: on equal z, list order wins (strips first)
        ctx.globalAlpha = Math.min(1, o.alpha ?? 1); // Out of range is ignored by the setter, leaving the last object's alpha
        if (ctx.globalAlpha < 0.02) continue; // Faded out: nothing to draw, and no point paying for the edges
        if (o.draw) { o.draw(); continue; } // Terrain strips
        const toWorld = o.toWorld ? v => o.toWorld(v) : v => translate(v, o.x, o.y, o.z); // Method on ObjectInstance, plain fn on the ship
        const project = v => toView(toWorld(v));
        // Clouds never get them; nothing does past DOT_Z
        const dots = o.shape.name !== "Cloud" && o.z < DOT_Z;
        lineW = lineWidthAt(o.z);
        if (!o.lodShape) { drawShape(o.shape, project, o.color, dots); continue; }
        // 0 right up to the near side of the band, 1 past the far side of it
        const lod = Math.max(0, Math.min(1, (o.z - LOD_Z + LOD_FADE / 2) / LOD_FADE));
        if (lod > 0) drawShape(o.lodShape, project, o.color, false);
        if (lod < 1) {
            const full = ctx.globalAlpha;
            ctx.globalAlpha = full * (1 - lod);
            drawShape(o.shape, project, o.color, dots);
            ctx.globalAlpha = full;
        }
    }
    ctx.globalAlpha = 1;
    lineW = LINE_MAX; // Back to full weight for anything drawn outside the scene: the HUD, the frost, the ice
}

// Far background (horizon line + mountains): a skyline at distance FAR_Z, always beyond the farthest terrain,
// so its baseline sits above the terrain's far edge no matter how high the camera climbs.
// Vertically it follows true perspective of a ground point at FAR_Z; horizontally it slides a little for feel.
const FAR_Z = 300;
const FAR_PARALLAX = 4; // px of horizontal slide per unit of camera X
// Baseline = the hill-top level at FAR_Z: every hill is closer, so every hill top projects below this line
// Through toView, so looking up and down carries the skyline with the land instead of leaving it pinned
const horizonY = () => screen(project(toView({x: cameraX, y: GROUND_Y + HORIZON_REF, z: FAR_Z}))).y;

// The farthest terrain row stops short of the skyline, leaving a thin band of bare background: a few pixels at
// ground level, more from altitude. Fill it with haze so the ground fades out instead of ending on a hard edge.
// Flat fills, no geometry, so it costs nothing per frame.
const HAZE_BANDS = 11;
// It does not stop at the horizon line. Both bands carry on above it, over the feet of the mountains, and
// thin out across them -- the line where the haze used to end sat exactly where the ranges stand, which drew
// a hard edge right along their base. Drawn after the mountains, so it veils them rather than hiding behind.
const HAZE_BLEED = 0.75;   // How far above the horizon line it carries on, as a share of its own depth
const HAZE_OVERLAP = 1.5;  // How far below the lowest ground it runs, so the land always covers the join
// And a cold band lying along the top of the land, inside the green. Barely there: this is the light in the
// air just above the horizon, not a second haze. Pulled toward green rather than a true blue, which against
// a palette that is otherwise green and black would read as a different game.
const RIME_COLOR = "#8FA8A0";
// It runs nearly the whole way up, to just under where the mountains stand on the horizon line. More bands
// to go with the longer run, or the steps in it start to show: the top one lands at a fiftieth of the
// strength of the bottom one, which is faint enough not to cut a line under the skyline.
const RIME_BANDS = 8;
const RIME_SPAN = 0.93;   // Share of the haze depth it occupies, measured up from the land
const RIME_LEVEL = 0.17;  // How strong it gets right against it
function drawHaze() {
    const far = Terrain.rows[Terrain.rows.length - 1];
    if (!far) return;
    // Taken a good way below the plain, not at HORIZON_REF above it. The terrain is drawn after this and
    // paints over the overlap, so running long costs nothing -- whereas stopping short left a strip of bare
    // sky between the bottom of the haze and the top of the land. That was invisible while the ground was
    // filled with the sky colour and became a dark band across the distance the moment it was fogged.
    const t = toView({x: cameraX, y: WATER_LEVEL - HAZE_OVERLAP, z: far.z});
    if (t.z <= 0) return;
    const bottom = screen(project(t)).y, horizon = horizonY();
    if (bottom <= horizon) return;
    const top = horizon - (bottom - horizon) * HAZE_BLEED; // Up into the mountains, not stopping at their feet
    const h = (bottom - top) / HAZE_BANDS;
    ctx.fillStyle = "#355E35";
    for (let i = 0; i < HAZE_BANDS; i++) {
        ctx.globalAlpha = 0.45 * (i + 1) / HAZE_BANDS; // Densest against the terrain, clearing toward the skyline
        ctx.fillRect(0, top + i * h, game.width, h + 1);
    }
    ctx.fillStyle = RIME_COLOR;
    const ih = (bottom - top) * RIME_SPAN / RIME_BANDS;
    for (let i = 0; i < RIME_BANDS; i++) { // Upward from the land, thinning out
        ctx.globalAlpha = RIME_LEVEL * (RIME_BANDS - i) / RIME_BANDS;
        ctx.fillRect(0, bottom - (i + 1) * ih, game.width, ih + 1);
    }
    ctx.globalAlpha = 1;
}

// Horizon line: the far background's base. Rides with the mountains, so the two never separate.
function drawHorizon() {
    ctx.strokeStyle = "#404040";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, horizonY());
    ctx.lineTo(game.width, horizonY());
    ctx.stroke();
}

// Frost on the canopy. Fixed speck positions revealed progressively, so ice creeps in rather than flickering,
// with a slow shimmer on top. Drawn last, over the whole scene, because it is on the glass in front of you.
const Frost = {
    // Crystals sit mostly round the edges, the way ice creeps in from the frame of a canopy rather than
    // appearing evenly across the middle. Positions are fixed so the ice grows instead of flickering.
    specks: Array.from({length: 520}, (_, i) => {
        const f = v => v - Math.floor(v);
        const a = f(Math.sin(i * 45.17) * 9371.3) * Math.PI * 2;
        const r = 0.5 + 0.5 * Math.sqrt(f(Math.sin(i * 91.73) * 4517.7)); // Biased outward
        return {x: 0.5 + Math.cos(a) * r * 0.72, y: 0.5 + Math.sin(a) * r * 0.72,
                s: 2 + Math.floor(f(Math.sin(i * 13.91) * 771.3) * 5), p: f(Math.sin(i * 7.31) * 331.7) * 6.28};
    }),
    draw(level, now) {
        if (level <= 0) return;
        // The whole view washes out, slowly at first and then all at once: by the end you are flying blind
        ctx.fillStyle = "#EAF4FF";
        ctx.globalAlpha = 0.72 * level * level;
        ctx.fillRect(0, 0, game.width, game.height);

        const shown = Math.floor(level * this.specks.length);
        ctx.fillStyle = "#FFFFFF";
        for (let i = 0; i < shown; i++) {
            const k = this.specks[i];
            ctx.globalAlpha = (0.5 + 0.5 * level) * (0.65 + 0.35 * Math.sin(now / 1000 * 1.3 + k.p));
            ctx.fillRect(k.x * game.width, k.y * game.height, k.s, k.s);
        }
        ctx.globalAlpha = 1;
    }
};

// Ice on the ship: white specks gathering along its own edges, so you see the airframe freezing and not just
// the view going white. Placed along each edge at fixed fractions, revealed as the ice takes hold.
function drawShipIce(level) {
    if (level <= 0 || shipState === 'wreck') return;
    const pts = currentShape.vertices.map(v => {
        const t = playerToView(v);
        return t.z > 0 ? screen(project(t)) : null;
    });
    ctx.fillStyle = "#FFFFFF";
    ctx.globalAlpha = 0.5 + 0.5 * level;
    for (const [a, b] of currentShape.edges) {
        if (!pts[a] || !pts[b]) continue;
        const n = Math.ceil(level * 5); // More of them as it builds up
        for (let i = 1; i <= n; i++) {
            const f = i / (n + 1);
            ctx.fillRect(pts[a].x + (pts[b].x - pts[a].x) * f - 1, pts[a].y + (pts[b].y - pts[a].y) * f - 1, 3, 3);
        }
    }
    ctx.globalAlpha = 1;
}

// Stars: so far away they don't move at all with the camera. Fixed screen positions above the horizon.
const Stars = {
    pts: Array.from({length: 140}, (_, i) => {
        const frac = v => v - Math.floor(v);
        return {x: frac(Math.sin(i * 12.9898) * 43758.5453) * 800, y: frac(Math.sin(i * 78.233) * 12345.678) * 380, s: 1 + (i % 3 === 0 ? 1 : 0)};
    }),
    // Infinitely far off, so flying about does not move them at all, but turning or tilting the view swings
    // them through the full angle the way the mountains do: a point at infinity straight ahead sits at
    // tan(angle) once you have turned. Sideways they wrap, so the field never runs out at an edge; upward
    // they do not, because the sky does not repeat -- tilt far enough down and they simply leave the top.
    draw() {
        ctx.fillStyle = "#9A9A9A";
        const w = game.width, h = game.height;
        const sx = -Math.tan(heading) * w / 2, sy = Math.tan(pitch) * h / 2;
        for (const p of this.pts) {
            const y = p.y * h / 800 + sy;
            if (y < -2 || y > h) continue;
            ctx.fillRect((((p.x * w / 800 + sx) % w) + w) % w, y, p.s, p.s);
        }
    }
};

// Distant mountains: two jagged periodic skylines on the horizon, filled so they hide the horizon line and
// each other. Infinitely far, so they only slide a little with the camera and never scroll.
// Two ranges rather than one, because depth comes from the difference between them: a single layer can be as
// jagged as you like and it still reads as a cut-out. The far one is flatter, dimmer and slides at half the
// rate; the near one paints over it, so you see the far ridges only where the near range dips.
// The periods are deliberately not multiples of each other -- 37 points against 50 -- so where one repeats
// every 962px and the other every 1200, the pair of them only come round together after 24 kilometres of
// skyline. One layer on its own repeated inside a single screen width.
const Mountains = {
    ranges: [
        {step: 26, period: 37, lift: 0.62, slide: 0.45, color: "#2B332F", fill: "#16201D", turn: 0.9},
        {step: 24, period: 50, lift: 1.00, slide: 1.00, color: "#3A443A", fill: "#1F2A26", turn: 0.0},
    ],
    profile(r, i) {
        const k = 2 * Math.PI * i / r.period + r.turn;
        return Math.max(0, (30 + 30 * Math.sin(2 * k) + 22 * Math.sin(5 * k + 1) + 12 * Math.sin(11 * k + 2)) * r.lift);
    },
    draw() {
        const y0 = horizonY();
        // Turning swings both ranges through the same angle, because both are at infinity and an angle does
        // not care how far away a thing is. Only the sideways parallax from flying is scaled by distance.
        const swing = Math.tan(heading) * game.width / 2;
        ctx.lineWidth = 1;
        for (const r of this.ranges) {
            const span = r.step * r.period;
            const slide = -cameraX * FAR_PARALLAX * r.slide - swing;
            const offset = ((slide % span) + span) % span - span; // In [-span, 0): two repeats cover the canvas
            // Each range has a body of its own rather than being filled with the sky. Both are a green-grey
            // against the sky's blue, so they read as land and not as a hole; the far one is nearly as dark
            // as the sky it stands in and the near one is a step lighter, which is what sets them apart
            // where they overlap. The fill still hides the horizon line and the range behind it, which is
            // what it was there for.
            ctx.fillStyle = r.fill;
            ctx.strokeStyle = r.color;
            ctx.beginPath();
            ctx.moveTo(offset, y0);
            for (let i = 0; i <= 2 * r.period; i++) ctx.lineTo(offset + i * r.step, y0 - this.profile(r, i));
            ctx.lineTo(offset + 2 * span, y0);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
    }
};

// ============================================================================
// SOUND
// ============================================================================
let audioContext = null;

function getAudioContext() {
    if (!audioContext) {
        try {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
        } catch (e) {
            console.log('Audio context creation failed');
            return null;
        }
    }
    if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => console.log('Audio context resume failed'));
    }
    return audioContext;
}

function beep(frequency, type, gain, duration) {
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const oscillator = ac.createOscillator();
        const gainNode = ac.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(sfxBus().dry);
        oscillator.frequency.value = frequency;
        oscillator.type = type;
        gainNode.gain.setValueAtTime(gain, ac.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, ac.currentTime + duration);
        oscillator.start(ac.currentTime);
        oscillator.stop(ac.currentTime + duration);
    } catch (e) {
        console.log('Sound playback failed');
    }
}

// Autocannon: one detonation per round, the same crack the counter-rocket batteries fire. No tonal layer at all,
// which is what kept making it sound like a blaster. The hold varies a little per shot so a held burst does not
// turn into one flat buzzing note.
function playShootSound() {
    noiseBurst({dur: 0.09, hold0: 11 + Math.random() * 13, holdGrow: 0, level: 0.2, attack: 0.005, dry: 1, wet: 0.3});
}
const playPlayerHitSound = () => beep(150, 'sawtooth', 0.4,  0.3);
// Ground proximity: the same blunt treatment as the free-fall alarm, but as its opposite. That one is low, flat
// and steady and means you are going down. This one is high and climbs as the ground comes up, on a beat that
// quickens with it, so the two can never be mistaken for each other.
function playWarnSound(nearness) {
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const t0 = ac.currentTime, dur = 0.07;
        const osc = ac.createOscillator(), gain = ac.createGain();
        osc.type = 'square';
        osc.frequency.value = 520 + 520 * nearness; // Climbs as the clearance closes
        gain.gain.setValueAtTime(0.13, t0);
        gain.gain.setValueAtTime(0.13, t0 + dur * 0.85);
        gain.gain.linearRampToValueAtTime(0, t0 + dur); // Hard off, like the caution tone
        const bus = sfxBus();
        osc.connect(gain);
        gain.connect(bus.dry);
        gain.connect(bus.wet);
        osc.start(t0);
        osc.stop(t0 + dur);
    } catch (e) {
        console.log('Warn sound failed');
    }
}

// Free-fall alarm: a blunt master-caution tone. One flat low square, no sweep and no inflection, cut off hard and
// repeated on a steady insistent beat. Nothing clever about it, which is the point: it nags. Call every frame.
const ALARM_HZ = 330, ALARM_LEN = 0.1, ALARM_EVERY = 0.38;
let alarmTimer = 0;
function alarmTone() {
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const t0 = ac.currentTime;
        const osc = ac.createOscillator(), gain = ac.createGain();
        osc.type = 'square';
        osc.frequency.value = ALARM_HZ;             // Flat: it never moves
        gain.gain.setValueAtTime(0.14, t0);         // Hard on...
        gain.gain.setValueAtTime(0.14, t0 + ALARM_LEN * 0.85);
        gain.gain.linearRampToValueAtTime(0, t0 + ALARM_LEN); // ...and hard off, no tail
        const bus = sfxBus();
        osc.connect(gain);
        gain.connect(bus.dry);
        gain.connect(bus.wet);
        osc.start(t0);
        osc.stop(t0 + ALARM_LEN);
    } catch (e) {
        console.log('Alarm failed');
    }
}
// Missile warning: a warble, two pitches swapping fast. Neither other alert uses that texture, so an inbound
// rocket can never be mistaken for the caution tone or the ground warning. The beat tightens as it closes.
const WARBLE = [760, 1140];
const MISSILE_WARN_RANGE = 45; // Distance at which an inbound rocket starts warning, and the ring is widest
let missileAlarmTimer = 0;
let missileWarnFlash = 0; // Counts down from each warble, so the on-screen words blink in time with it
function playMissileWarning() {
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const bus = sfxBus(), step = 0.055;
        for (let i = 0; i < 4; i++) { // Four tones, alternating: the warble itself
            const t0 = ac.currentTime + i * step;
            const osc = ac.createOscillator(), gain = ac.createGain();
            osc.type = 'square';
            osc.frequency.value = WARBLE[i % 2];
            gain.gain.setValueAtTime(0.1, t0);
            gain.gain.setValueAtTime(0.1, t0 + step * 0.8);
            gain.gain.linearRampToValueAtTime(0, t0 + step);
            osc.connect(gain);
            gain.connect(bus.dry);
            gain.connect(bus.wet);
            osc.start(t0);
            osc.stop(t0 + step);
        }
    } catch (e) {
        console.log('Missile warning failed');
    }
}

// `nearest` is how far off the closest inbound rocket is, or Infinity when the sky is clear
function updateMissileAlarm(nearest, dt) {
    if (!isFinite(nearest)) { missileAlarmTimer = 0; return; }
    missileAlarmTimer += dt;
    const every = 0.3 + 0.6 * Math.min(1, nearest / MISSILE_WARN_RANGE); // 0.9s far off, 0.3s when it is on you
    if (missileAlarmTimer >= every) {
        missileAlarmTimer = 0;
        missileWarnFlash = 0.24; // Roughly the length of the warble
        playMissileWarning();
    }
}

function updateAlarm(on, dt) {
    if (!on) { alarmTimer = 0; return; }
    alarmTimer += dt;
    while (alarmTimer >= ALARM_EVERY) {
        alarmTimer -= ALARM_EVERY;
        alarmTone();
    }
}

// Everything transient (shots, explosions, flybys, chirps) goes through this pair of gains rather than straight
// to the output, so a restart can silence the whole previous session at once. Sustained voices with their own
// lifecycle (engine, slipstream, fall whistles) are stopped directly instead.
let sfx = null;
function sfxBus() {
    const ac = getAudioContext();
    if (!ac) return null;
    if (!sfx) {
        const dry = ac.createGain(), wet = ac.createGain();
        dry.gain.value = 1;
        wet.gain.value = 1;
        dry.connect(ac.destination);
        wet.connect(getReverb(ac));
        sfx = {dry, wet};
    }
    return sfx;
}

// Cut everything still sounding from the run that just ended, including the reverb tail it left behind
function silenceSfx() {
    const ac = audioContext;
    if (!ac) return;
    const t = ac.currentTime;
    if (sfx) {
        sfx.dry.gain.setValueAtTime(0, t); // Already-scheduled sources now play into nothing
        sfx.wet.gain.setValueAtTime(0, t);
        sfx = null;                        // The next sound builds a fresh pair
    }
    if (reverbOut) {                       // Duck the tail that is already inside the convolver
        reverbOut.gain.cancelScheduledValues(t);
        reverbOut.gain.setValueAtTime(0, t);
        reverbOut.gain.setTargetAtTime(REVERB_WET, t + 0.25, 0.08);
    }
}

// Shared reverb: a convolver fed a decaying-noise impulse response, mixed in at half level for a sense of distance
const REVERB_WET = 0.5;
let reverb = null, reverbOut = null;
function getReverb(ac) {
    if (reverb) return reverb;
    const dur = 1.8, n = Math.floor(ac.sampleRate * dur);
    const ir = ac.createBuffer(2, n, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
    }
    reverb = ac.createConvolver();
    reverb.buffer = ir;
    reverbOut = ac.createGain();
    reverbOut.gain.value = REVERB_WET;
    reverb.connect(reverbOut);
    reverbOut.connect(ac.destination);
    return reverb;
}

// NES noise channel: 1-bit random values held for `hold0` samples, growing by `holdGrow` over the burst
// (crackle dropping to rumble), 16-step volume envelope. No filtering, the aliasing is the point.
// `attack` is the swell-in as a fraction of the burst, `dry`/`wet` the direct and reverb sends, `delay` seconds before it's heard.
function noiseBurst({dur, hold0, holdGrow, level, attack = 0.06, dry = 1, wet = 1, delay = 0, rate = 1, tone = 1}) {
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const n = Math.floor(ac.sampleRate * dur);
        const buf = ac.createBuffer(1, n, ac.sampleRate), data = buf.getChannelData(0);
        let hold = 0, v = 0;
        for (let i = 0; i < n; i++) {
            const t = i / n;
            if (hold-- <= 0) { v = Math.random() < 0.5 ? -1 : 1; hold = Math.floor(hold0 + t * t * holdGrow); }
            data[i] = v * Math.min(1, t / attack) * (Math.floor(15 * (1 - t)) / 15) * level;
        }
        const src = ac.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rate; // Doppler: a source closing on you reads higher, one running away lower
        // Air swallows high frequencies over distance. This is what makes something far off sound muffled rather
        // than merely quiet, and it does more for the sense of distance than level or reverb do.
        const lp = ac.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 600 + 15000 * tone * tone;
        const dryGain = ac.createGain(), wetGain = ac.createGain();
        dryGain.gain.value = dry;
        wetGain.gain.value = wet;
        const bus = sfxBus();
        src.connect(lp);
        lp.connect(dryGain); dryGain.connect(bus.dry);
        lp.connect(wetGain); wetGain.connect(bus.wet);
        src.start(ac.currentTime + delay);
    } catch (e) {
        console.log('Noise burst failed');
    }
}

// The big one: a critical structure going up, or the ship's own crash. It used to play at full level, fully
// bright and fully dry wherever it happened, so a radio mast dropped from across the valley arrived as if it
// had gone off in the cockpit. It runs through the same distance model as everything else now.
// Rough linear size of whatever went up, from its own geometry: about 0.17 for a missile warhead, 0.21 for a
// tree, 1.8 for a gun emplacement, 2.3 for a radio mast. Used to pick how much sound the thing makes.
const blastSize = shape => {
    const b = bounds(shape, v => v);
    return Math.cbrt((b.maxX - b.minX) * (b.maxY - b.minY) * (b.maxZ - b.minZ));
};

// Distance over which air turns a bang into a roll. The same for everything, because it is a property of the
// air and not of the explosion: size decides how much sound there is, distance decides what is left of it.
const BLAST_ROLL_Z = 100;

// Every explosion in the game comes through here. REACH.FAR governs whether you hear it at all; `roll` is a
// second, much shorter scale that governs what it sounds like, which is why a mast dropped at 60 units used to
// arrive dry and bright. Only something with real low end rolls: a tree snapping at 200 units is simply gone.
function playBlast(at = onboard(), size = 1, delayOverride) {
    const v = voiceAt(at, REACH.FAR);
    const roll = Math.min(1, v.d / BLAST_ROLL_Z);
    const big = Math.min(1, size / 2); // 0 for a warhead, 1 for the largest structures
    noiseBurst({
        dur: (0.45 + 0.55 * big) * (1 + 1.6 * roll),
        hold0: (14 + 14 * big) * (1 + 2 * roll),
        holdGrow: (180 + 150 * big) * (1 + 1.5 * roll),
        level: (0.22 + 0.30 * big) * v.gain,
        attack: 0.04 + 0.5 * roll,                 // A crack here, a swell from out there
        dry: v.dry * (1 - 0.75 * roll),            // Almost none of it reaches you straight...
        wet: 0.4 + 0.3 * big + v.wet + 2.0 * roll, // ...and the tail takes over
        tone: v.tone * (1 - 0.8 * roll),           // Air strips the top off it
        rate: v.rate,
        delay: delayOverride ?? v.delay,
    });
    // The rumble is what makes it thunder rather than a muffled bang. Absent up close, and absent entirely for
    // anything too small to have the low end in the first place.
    if (roll > 0.05 && big > 0.15)
        lowBoom(55 + 25 * (1 - big), 20, (0.8 + 0.8 * big) * (1 + roll), 0.3 * v.gain * roll * big, delayOverride ?? v.delay);
}

// The ship's own airframe going up: fuel and ordnance, so it is sized as one of the big ones rather than by
// the hull's own geometry. Defaults to the cockpit, which is where a crash happens.
const playExplosionSound = (at = onboard()) => playBlast(at, 2);

// Doppler. A stylised speed of sound: fast enough that this is a tint on the sound rather than a cartoon slide.
const SOUND_SPEED = 60;
const dopplerRate = approach => Math.max(0.7, Math.min(1.6, SOUND_SPEED / (SOUND_SPEED - approach)));

// How fast something is closing on the ship: the world flowing past, plus its own airspeed, less any thrust
// carrying it away. Everything in this world drifts toward you, so most explosions come out pitched up.
// Anything embedded in the world is being carried toward you by the flow. Your own ship is not: it travels
// with the camera, so a sound that happens aboard it is not closing on you at all and must not be shifted.
const closingSpeed = at => at.onboard ? 0 : worldSpeed(at.z ?? playerZ) + (at.selfSpeed || 0) - (at.vz || 0);

// Position for a sound that happens on the ship itself: right here, and stationary relative to the listener
const onboard = () => ({x: playerX, y: playerY, z: playerZ, onboard: true});

// A bandpass is part of an instrument's voice, not the air between you and it: narrowing noise into a whistle or
// a rush throws away most of its energy, so the gain you ask for is nowhere near the level you hear. This puts
// that back, so a level of 0.2 means the same loudness whatever filter the voice is built from. The distance
// lowpass is deliberately NOT compensated: that one stands for air, and air really does quieten things.
const bandGain = (hz, q) => Math.min(5, Math.sqrt(22050 / Math.max(hz / Math.max(q, 0.5), 60)));

// Two reaches, and only two: how far a thing can be heard at all. Everything else about distance is the same
// for every sound, so they differ in character rather than in how far away they seem.
const REACH = {NEAR: 80, FAR: 280}; // NEAR covers the whole engagement envelope: missiles lock out to 70

// The whole voice of a sound at `at`: how loud, how much arrives direct against reflected, how much of the top
// end survives the trip, when it gets here, and what its motion does to the pitch.
function voiceAt(at, reach = REACH.NEAR) {
    const d = Math.hypot(at.x - playerX, at.y - playerY, at.z - playerZ);
    const near = Math.max(0, Math.min(1, 1 - (d - 2) / (reach - 2)));
    return {
        d, near,
        delay: d * 0.02,              // Sound takes time to cross the distance
        gain: 0.2 + 0.8 * near,       // Multiplier on whatever level the sound asks for
        dry: near,                    // Direct sound fades with distance...
        wet: 0.4 + 1.6 * (1 - near),  // ...while the reflected share grows
        tone: near,                   // Air swallows the top end
        rate: dopplerRate(closingSpeed(at)),
    };
}


// An enemy blowing up at `at`: intensity follows distance from the ship. Close = short sharp crack, mostly dry.
// Far = quiet, lower, slow swell, mostly reverb, and it reaches you a moment after you see it, like distant thunder.
// A hit: same voice, sized by what was struck. Callers that know the object pass its shape.
function playHitSound(at = onboard(), delayOverride, shape = ShellShape) {
    playBlast(at, blastSize(shape), delayOverride);
}

// Slicing through a cloud: a soft airy hiss that swells in, mostly reverb, fading with distance
function playCloudSound(at) {
    const v = voiceAt(at);
    noiseBurst({dur: 0.5, hold0: 2, holdGrow: 6, level: 0.08 * v.gain, attack: 0.4, dry: 0.3 * v.dry, wet: v.wet, tone: v.tone, delay: v.delay});
}

// Throttle whoosh: the cloud-slice hiss, closer and drier since it's our own engine. Pitch rises on V, falls on B.
function playThrottleSound(up) {
    noiseBurst({dur: 0.7, hold0: up ? 8 : 2, holdGrow: up ? -6 : 6, level: 0.07, attack: 0.35, dry: 0.8, wet: 0.6});
}

// A square wave sliding from `f0` down to `f1`: the body of a cannon bark or a rocket ignition
function lowBoom(f0, f1, dur, level, delay) {
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const t0 = ac.currentTime + delay;
        const osc = ac.createOscillator(), gain = ac.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(f0, t0);
        osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur * 0.85);
        gain.gain.setValueAtTime(level, t0);
        gain.gain.exponentialRampToValueAtTime(0.01, t0 + dur);
        osc.connect(gain);
        const bus = sfxBus();
        gain.connect(bus.dry);
        gain.connect(bus.wet);
        osc.start(t0);
        osc.stop(t0 + dur);
    } catch (e) {
        console.log('Boom failed');
    }
}

// Cannon firing: a sharp crack plus a low boom, scaled and delayed by distance like the explosions

// Missile launch: the blast of ignition plus a rising hiss as it climbs away
// Stage separation: an 8-bit explosion, pitched low. noiseBurst is already a 1-bit noise generator whose
// steps grow coarser as it decays, which is the NES boom; this just gives it the long tail and the muffling
// that the distance deserves, since it goes off high up and well out. lowBoom carries the bottom end.
function playStageSound(at) {
    const v = voiceAt(at, REACH.FAR), far = 1 - v.near;
    noiseBurst({
        dur: 0.5 + 0.5 * far,                            // Crack up close, longer boom from a distance
        hold0: 16 + 20 * far, holdGrow: 220 + 260 * far, // Coarsens as it decays: the 8-bit rumble
        level: 0.32 * v.gain,
        attack: 0.02 + 0.12 * far,
        // It goes off high up and well out every time, so almost nothing reaches you straight. Floored rather
        // than left to the distance model, which calls 40 units "near" when measured against REACH.FAR.
        dry: 0.4 * v.dry, wet: 1.4 + v.wet,
        tone: 0.55 * v.tone,                             // Darker than a near hit, not as dark as thunder
        rate: v.rate, delay: v.delay,
    });
    lowBoom(70, 26, 0.5 + 0.4 * far, 0.26 * v.gain, v.delay);
}

function playMissileSound(at) {
    const v = voiceAt(at);
    noiseBurst({dur: 0.5, hold0: 14, holdGrow: 180, level: 0.34 * v.gain, attack: 0.02, dry: v.dry, wet: v.wet, tone: v.tone, delay: v.delay}); // Ignition
    noiseBurst({dur: 1.2, hold0: 10, holdGrow: -8, level: 0.14 * v.gain, attack: 0.3, dry: 0.7 * v.dry, wet: v.wet, tone: v.tone, delay: v.delay}); // Climb away
    lowBoom(70, 30, 0.35, 0.32 * v.gain, v.delay);
}

// Rocket motor while a missile is in flight: a short hiss re-issued every JET_EVERY seconds, so it reads as a
// continuous roar whose loudness tracks the missile's current distance
const JET_EVERY = 0.18;
function playJetNoise(at) {
    const v = voiceAt(at);
    if (v.near <= 0.02) return; // Too far to hear
    noiseBurst({dur: JET_EVERY * 1.6, hold0: 3, holdGrow: 4, level: 0.08 * v.gain, attack: 0.25, dry: 0.6 * v.dry, wet: v.wet, tone: v.tone, delay: v.delay});
}

// Far-off counter-rocket fire. The whole burst is synthesised into one buffer with a detonation every `spacing`
// seconds, so it reads as a continuous stream rather than a handful of separate thuds. Arrives well after you see it.
// Also the ground guns' voice, which is why it takes a reach: a battery on the skyline and a C-RAM forty
// units away are the same sound at opposite ends of the distance model.
function playBatteryBurst(at, rounds, spacing, reach = REACH.FAR, boost = 1) {
    const ac = getAudioContext();
    if (!ac) return;
    const v = voiceAt(at, reach), near = v.near, delay = v.delay;
    if (near <= 0.02) return;
    try {
        const tail = 0.5, n = Math.floor(ac.sampleRate * (rounds * spacing + tail));
        const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
        const crackLen = Math.floor(ac.sampleRate * 0.09);
        for (let r = 0; r < rounds; r++) {
            const start = Math.floor(ac.sampleRate * r * spacing * rand(0.92, 1.08)); // Uneven, like real fire
            const hold = 10 + Math.floor(rand(0, 14)), level = rand(0.6, 1.0);
            let v = 0;
            for (let i = 0; i < crackLen && start + i < n; i++) {
                if (i % hold === 0) v = Math.random() < 0.5 ? -1 : 1;
                d[start + i] += v * level * Math.pow(1 - i / crackLen, 2.5) * 0.5; // Each detonation decays fast
            }
        }
        for (let i = 0; i < n; i++) d[i] = Math.max(-1, Math.min(1, d[i] * 0.55 * near)); // Overlapping cracks can clip
        const src = ac.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = v.rate;       // The gun rides the flow toward you, so it shifts with it
        const lp = ac.createBiquadFilter();    // Air takes the edge off the cracks with distance
        lp.type = 'lowpass';
        lp.frequency.value = 600 + 15000 * v.tone * v.tone;
        const bus = sfxBus();
        const dry = ac.createGain(), wet = ac.createGain();
        dry.gain.value = 0.55 * v.dry * boost;
        wet.gain.value = (0.4 + v.wet) * boost;
        src.connect(lp);
        lp.connect(dry); dry.connect(bus.dry);
        lp.connect(wet); wet.connect(bus.wet);
        src.start(ac.currentTime + delay);
    } catch (e) {
        console.log('Battery burst failed');
    }
}

// A stricken aircraft on its way down: the whistle of something falling out of the sky. One sustained source per
// aircraft, white noise through a narrow resonant bandpass, its pitch sweeping up as the dive accelerates. A single
// node chain rather than repeated bursts, so there are no seams. Distance makes it quieter but wetter: far-off falls
// arrive as a faint whistle smeared through the reverb, close ones as a sharp dry scream.
// Beyond this a stricken aircraft falls in slow motion, reaching full speed only once it is right on top of you.
// Set low on purpose: the falls you actually notice are the mid-distance ones, and those are what need slowing.
const FALL_PARALLAX_Z = 15;
const FALL_PARALLAX_MIN = 0.15; // Floor, so even the furthest still visibly moves rather than hanging still

function startFallWhistle(at) {
    const ac = getAudioContext();
    if (!ac) return null;
    try {
        const {near, delay} = voiceAt(at, REACH.FAR);
        const n = Math.floor(ac.sampleRate * 2);
        const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        const src = ac.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const band = ac.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = 450;
        band.Q.value = 10;           // Enough to read as a whistle, wide enough not to be piercing
        const level = ac.createGain();
        level.gain.value = 0;        // Swells in once it is falling
        const prop = ac.createDelay(6);
        prop.delayTime.value = delay; // You hear it late, same as everything else out there
        const dry = ac.createGain(), wet = ac.createGain();
        dry.gain.value = near;                  // Quieter the farther it is...
        wet.gain.value = 0.4 + 1.8 * (1 - near); // ...and more of what is left arrives as reverb
        src.connect(band); band.connect(level); level.connect(prop);
        prop.connect(dry); dry.connect(ac.destination);
        prop.connect(wet); wet.connect(getReverb(ac));
        src.start();
        return {src, band, level, near, delay};
    } catch (e) {
        console.log('Fall whistle failed');
        return null;
    }
}

// `attack` and `peak` differ by what is falling: a distant aircraft has several seconds to swell in, a drone
// shot off your nose has barely one, so its whistle has to arrive at full level almost at once to be heard.
function updateFallWhistle(w, speed, attack = 0.3, peak = 0.18) {
    if (!w || !audioContext) return;
    const t = audioContext.currentTime;
    w.band.frequency.setTargetAtTime(450 + 135 * Math.min(10, Math.max(0, speed)), t, 0.08); // Pitch chases the dive
    // A narrow band passes only a sliver of the noise through it, so the raw gain is nowhere near what you hear.
    // BAND_LOSS puts that back, and a near one opens the filter so it has body instead of being a thin whine.
    const q = 4 + 8 * (1 - w.near);
    w.band.Q.setTargetAtTime(q, t, 0.2);
    const lvl = peak * bandGain(w.band.frequency.value, q) * (0.25 + 0.75 * w.near);
    w.level.gain.setTargetAtTime(lvl, t, attack);
}

// Something that leaves the world without crashing has not stopped falling, you just cannot see it any more.
// Let the whistle recede on its own instead of cutting it, and keep the handle so a restart can still kill it.
const fadingVoices = [];
function releaseFallWhistle(w) {
    if (!w || !audioContext) return;
    const t = audioContext.currentTime, fade = 1.6;
    try {
        w.level.gain.cancelScheduledValues(t);
        w.level.gain.setTargetAtTime(0, t, fade / 3); // Fades out of earshot rather than stopping dead
        w.src.stop(t + w.delay + fade + 0.3);
    } catch (e) { /* already stopped */ }
    fadingVoices.push(w);
    while (fadingVoices.length > 16) stopFallWhistle(fadingVoices.shift()); // Never let them pile up
}

// Cut it dead when the aircraft goes in, so the explosion is the last thing you hear
function stopFallWhistle(w) {
    if (!w || !audioContext) return;
    const t = audioContext.currentTime;
    try {
        w.level.gain.cancelScheduledValues(t);
        w.level.gain.setTargetAtTime(0, t, 0.02);
        w.src.stop(t + w.delay + 0.4); // After the delay line has flushed
    } catch (e) { /* already stopped */ }
}

// Distant aircraft: a low drone, re-issued while it crosses so the level tracks its position
// A high airliner heard from the ground. What survives ten kilometres of air is not an engine note: every
// tone is absorbed long before it arrives, and what is left is broadband rumble with crackle riding on it.
// The crackle is real physics, not decoration. Jet exhaust noise steepens into weak shocks as it propagates,
// so the pressure trace is skewed, sharp compressions and slow releases, which is the gritty tearing quality
// you hear rather than a smooth hiss. All of it is baked into one long loop so it costs nothing per frame.
// The loop is brown-tilted with sparse shocks, so its RMS is about a quarter of flat noise at the same peak.
// Set against what the voice measures through its own filter, not against the number in the gain node.
const TURBINE_LEVEL = 2.6;
// These fly between 60 and 145 units out, and the general far reach of 280 compresses that whole band into
// its top third: a pass directly overhead came out barely louder than one on the horizon. A reach matched to
// where they actually are gives the near pass somewhere to be loud.
const TURBINE_REACH = 215;
const TURBINE_LOOP = 7;        // Seconds; long enough that the ear does not find the seam
const CRACKLE_RATE = 420;      // Shock transients a second
const CRACKLE_HP = 60;         // Hz. See below: without it the shocks stack into a drone rather than crackle
function turbineBuffer(ac) {
    const sr = ac.sampleRate, n = Math.floor(sr * TURBINE_LOOP);
    const buf = ac.createBuffer(1, n, sr), d = buf.getChannelData(0);
    // Brown noise: integrated white with a leak, which tilts the spectrum down the way distance does
    let b = 0;
    for (let i = 0; i < n; i++) { b = b * 0.996 + (Math.random() * 2 - 1) * 0.04; d[i] = b; }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < n; i++) d[i] *= 0.4 / (peak || 1); // Leave headroom for the shocks to stand above it
    // Shock crackle, built on its own track: a near-instant compression and a longer, shallower release.
    const sh = new Float32Array(n);
    const shocks = Math.floor(TURBINE_LOOP * CRACKLE_RATE);
    for (let k = 0; k < shocks; k++) {
        const at = Math.floor(Math.random() * (n - 600));
        const amp = rand(0.3, 1.2), len = Math.floor(rand(0.0006, 0.005) * sr);
        const rise = Math.max(1, Math.floor(len * 0.05));
        for (let i = 0; i < len; i++) {
            const t = i / len;
            const shape = i < rise ? i / rise : -0.3 * (1 - (i - rise) / (len - rise));
            sh[at + i] += amp * shape * (1 - t);
        }
    }
    // Overlapping shocks stack their long release tails into a sustained negative offset, which swamps the
    // brief compressions and inverts the asymmetry: measured, the skew came out at -0.53 instead of positive.
    // A gentle high-pass removes the stacking and leaves the transients untouched.
    const a = Math.exp(-2 * Math.PI * CRACKLE_HP / sr);
    let px = 0, py = 0;
    for (let i = 0; i < n; i++) { const x = sh[i]; py = a * (py + x - px); px = x; d[i] += py; }
    // Atmospheric turbulence: the level wanders over seconds. Two slow sines beating, so it never repeats
    for (let i = 0; i < n; i++) {
        const t = i / sr;
        d[i] *= 0.72 + 0.28 * Math.sin(t * 0.63) * Math.sin(t * 0.21 + 1.3);
    }
    // Crossfade the tail into the head so the loop does not click
    const fade = Math.floor(sr * 0.25);
    for (let i = 0; i < fade; i++) {
        const w = i / fade;
        d[i] = d[i] * w + d[n - fade + i] * (1 - w);
    }
    // Normalise rather than clip. Clipping flattens the sharp compressions, which is precisely the asymmetry
    // that makes this read as crackle instead of hiss: it measured a negative skew until this came out.
    let top = 0;
    for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(d[i]));
    for (let i = 0; i < n; i++) d[i] *= 0.98 / (top || 1);
    return buf;
}

function startTurbine() {
    const ac = getAudioContext();
    if (!ac) return null;
    try {
        const out = ac.createGain();
        out.gain.value = 0;
        const lp = ac.createBiquadFilter(); // Brightness stands in for distance, same as everything else
        lp.type = 'lowpass';
        lp.frequency.value = 400;
        lp.connect(out);
        const src = ac.createBufferSource();
        src.buffer = turbineBuffer(ac);
        src.loop = true;
        src.connect(lp);
        src.start();
        const dry = ac.createGain(), wet = ac.createGain();
        out.connect(dry); dry.connect(ac.destination);
        out.connect(wet); wet.connect(getReverb(ac));
        return {out, lp, src, dry, wet};
    } catch (e) {
        console.log('Turbine voice failed');
        return null;
    }
}

function updateTurbine(v, at) {
    if (!v || !audioContext) return;
    const t = audioContext.currentTime;
    const p = voiceAt(at, TURBINE_REACH);
    // Long time constants throughout: a jet several hundred units up does not change quickly, and anything
    // quicker than this reintroduces the pulsing the sustained voice exists to remove.
    // Linear in `near`, not squared: these sit between 50 and 150 units out, and squaring collapsed the far
    // half of that range to nothing.
    v.out.gain.setTargetAtTime(TURBINE_LEVEL * p.gain * p.near, t, 0.6);
    v.lp.frequency.setTargetAtTime(240 + 1100 * p.tone, t, 0.6);
    // Most of a turbine overhead reaches you straight, with the reverb as a tail behind it. At 0.3 * dry only
    // a fifth of the voice took the direct path and the rest went into the convolver, which is why it vanished.
    v.dry.gain.setTargetAtTime(0.5 + 0.5 * p.dry, t, 0.6);
    v.wet.gain.setTargetAtTime(1.2 + p.wet, t, 0.6);
    v.src.playbackRate.setTargetAtTime(p.rate, t, 0.4); // Doppler, such as it is at this range
}


function stopTurbine(v) {
    if (!v || !audioContext) return;
    const t = audioContext.currentTime;
    try {
        v.out.gain.cancelScheduledValues(t);
        v.out.gain.setTargetAtTime(0, t, 0.8); // Fades out of earshot rather than switching off
        v.src.stop(t + 3.5);
    } catch (e) { /* already stopped */ }
}

// Something large blowing up a long way off: a soft rumble, almost all reverb, arriving late.
// `delayOverride` lets a caller match another sound's propagation delay so the two land together.
function playDistantBoom(at, delayOverride) {
    const {near, delay: d} = voiceAt(at, REACH.FAR);
    const delay = delayOverride ?? d;
    const rate = dopplerRate(closingSpeed(at));
    noiseBurst({dur: 1.6, hold0: 70, holdGrow: 420, level: 0.14 * near, attack: 0.16, dry: 0.35 * near, wet: 1.7, delay, rate, tone: near});
    lowBoom(50 * rate, 22 * rate, 1.2, 0.1 * near, delay); // The low end shifts with it
}

// Slipstream: the bed the whole game sits on. Same voice as the opening of a falling aircraft's whistle, a band of
// noise low enough to read as wind rather than a tone. It runs the whole time the ship is in the air, thickens with
// throttle, and stops once the ship is wrecked, because a wreck on the ground is not flying through anything.
let wind = null;
// bandGain caps its compensation at 5x, but a Q of 10 loses more like 22x, so the old "compensated" level was a
// quarter of what it claimed and the bed was inaudible. Open the filter until it reads as moving air rather than a
// whine, and set the level directly against measured output instead of trusting the capped helper.
const WIND_LEVEL = 0.75;
const WIND_Q = 1.5;
function updateWind(on, throttleFrac, now) {
    const ac = on || wind ? getAudioContext() : null;
    if (!ac) return;
    if (!wind) {
        try {
            const n = Math.floor(ac.sampleRate * 3);
            const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
            for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
            const src = ac.createBufferSource();
            src.buffer = buf;
            src.loop = true;
            const band = ac.createBiquadFilter();
            band.type = 'bandpass';
            band.frequency.value = 450;
            band.Q.value = WIND_Q;   // The fall whistle's voice, opened out: air rush, not a tone
            const level = ac.createGain();
            level.gain.value = 0;
            const wet = ac.createGain();
            wet.gain.value = 0.5;
            src.connect(band); band.connect(level);
            level.connect(ac.destination);
            level.connect(wet); wet.connect(getReverb(ac));
            src.start();
            wind = {band, level};
        } catch (e) {
            console.log('Wind start failed');
            wind = {dead: true};
            return;
        }
    }
    if (wind.dead) return;
    const t = ac.currentTime;
    // Two slow sines beating against each other give gusts without sounding like a loop
    // Most of what you hear is your own airspeed, so the throttle stays the main term. The gusting on top
    // of it is the weather, and it is now the same weather the smoke is leaning in rather than a second
    // oscillator of its own: a lull you can see in the columns is a lull you can hear.
    const w = windAt(now / 1000);
    const strength = Math.hypot(w.x, w.z) / WIND_SPEED;      // 0.2 at its slackest, 1 at full
    const gust = 0.64 + 0.45 * (strength - 0.2);
    const lvl = WIND_LEVEL * (0.45 + 0.55 * throttleFrac) * gust;
    wind.level.gain.setTargetAtTime(on ? lvl : 0, t, 0.4);
    // Sharper the faster you go, and a little sharper again when it is blowing hard
    wind.band.frequency.setTargetAtTime(430 + 260 * throttleFrac + 90 * strength, t, 0.5);
}

// Hull grinding along the ground, held for as long as the drag lasts and following what speed is left. This
// used to be the bounce thump re-struck nine times a second, which read as a stutter rather than as one long
// scrape. Built once on the first crash and left in place, muted, like the wind.
const SCRAPE_LEVEL = 0.30;
let scrape = null;
function updateScrape(on, strength) {
    const ac = on || scrape ? getAudioContext() : null;
    if (!ac) return;
    if (!scrape) {
        try {
            const n = Math.floor(ac.sampleRate * 2);
            const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
            // Brown noise rather than white: a grind is weighted low, where white noise is all hiss
            let v = 0;
            for (let i = 0; i < n; i++) { v = (v + (Math.random() * 2 - 1) * 0.08) * 0.985; d[i] = Math.max(-1, Math.min(1, v * 3.5)); }
            const src = ac.createBufferSource();
            src.buffer = buf;
            src.loop = true;
            const lp = ac.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.value = 300;
            lp.Q.value = 0.7;
            const level = ac.createGain();
            level.gain.value = 0;
            const wet = ac.createGain();
            wet.gain.value = 0.35;
            src.connect(lp); lp.connect(level);
            level.connect(ac.destination);
            level.connect(wet); wet.connect(getReverb(ac));
            src.start();
            scrape = {lp, level};
        } catch (e) {
            console.log('Scrape start failed');
            scrape = {dead: true};
            return;
        }
    }
    if (scrape.dead) return;
    const t = ac.currentTime;
    // Short time constants: it has to come up on the frame of impact and die with the hull, not glide in
    scrape.level.gain.setTargetAtTime(on ? SCRAPE_LEVEL * (0.35 + 0.65 * strength) : 0, t, 0.07);
    scrape.lp.frequency.setTargetAtTime(240 + 820 * strength, t, 0.12); // Duller as it slows
}

// Your own wreck burning. A low roar with crackle over it, held for as long as there are flames and fading
// with them. Built once and left in place, muted, like the wind and the scrape: a one-shot per crackle
// would be dozens of nodes a second, and the roar underneath has to be continuous anyway.
// No distance model on it, unlike every other fire in the game: this one is under the camera.
const FIRE_LEVEL = 0.22;  // The roar is the lesser half of it now
let fireVoice = null, crackleIn = 0, sparkIn = 0, sparkLeft = 0;

// A branch going in the fire: one dry snap, now and then. Two parts, because a snap is not a hiss -- a
// short splinter of noise for the break itself, and a low click under it for the body of the wood. Almost
// no reverb on either: a snap that rings is a snap in a cathedral.
function snapTick(level) {
    const ac = getAudioContext();
    if (!ac) return;
    noiseBurst({dur: 0.01, hold0: 6000, holdGrow: 11000, level: 0.6 * level,
                attack: 0.0004, dry: 1, wet: 0.06, rate: rand(1.3, 2.2), tone: 1});
    try {
        const t0 = ac.currentTime;
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'triangle';
        // A dry twig, not a log. Anywhere down near a couple of hundred hertz and this reads as something
        // heavy giving way, which is a different event entirely -- and a snap that quick has almost no time
        // to sound a pitch at all, so what little body it has belongs well up out of the way.
        o.frequency.setValueAtTime(rand(4200, 7000), t0);
        o.frequency.exponentialRampToValueAtTime(rand(2200, 3400), t0 + 0.015);
        g.gain.setValueAtTime(0.2 * level, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.018);
        o.connect(g);
        g.connect(ac.destination);
        o.start(t0);
        o.stop(t0 + 0.07);
    } catch (e) {
        console.log('Snap failed');
    }
}

function updateFire(on, strength, now, dt) {
    const ac = on || fireVoice ? getAudioContext() : null;
    if (!ac) return;
    if (!fireVoice) {
        try {
            const n = Math.floor(ac.sampleRate * 3);
            const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
            let v = 0; // Brown noise: a fire is mostly bottom end, where white noise is all hiss
            for (let i = 0; i < n; i++) { v = (v + (Math.random() * 2 - 1) * 0.09) * 0.982; d[i] = Math.max(-1, Math.min(1, v * 3.2)); }
            const src = ac.createBufferSource();
            src.buffer = buf;
            src.loop = true;
            // Up out of the rumble and into the middle, which is where a fire lives. Left down low it was
            // brown noise through a lowpass, which is exactly how the turbines are built, and the two were
            // indistinguishable.
            const hp = ac.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.value = 320;
            const lp = ac.createBiquadFilter();
            lp.type = 'peaking';
            lp.frequency.value = 1250;
            lp.Q.value = 0.7;
            lp.gain.value = 7;
            const level = ac.createGain();
            level.gain.value = 0;
            const wet = ac.createGain();
            wet.gain.value = 0.3;
            src.connect(hp); hp.connect(lp); lp.connect(level);
            level.connect(ac.destination);
            level.connect(wet); wet.connect(getReverb(ac));
            src.start();
            fireVoice = {lp, level};
        } catch (e) {
            console.log('Fire start failed');
            fireVoice = {dead: true};
            return;
        }
    }
    if (fireVoice.dead) return;
    const t = ac.currentTime;
    // Genuinely unsteady, re-rolled every frame and chased with a short time constant. Two slow sines read
    // as something mechanical breathing; what tells the ear it is a fire is that the level never repeats.
    const flare = 0.5 + 0.5 * Math.random();
    fireVoice.level.gain.setTargetAtTime(on ? FIRE_LEVEL * strength * flare : 0, t, 0.05);
    fireVoice.lp.frequency.setTargetAtTime(950 + 700 * strength, t, 0.3);
    // ...and the spitting on top, at uneven spacing, which is what names the sound
    if (!on) return;
    // In runs, not at a steady rate. A fire finds something, goes at it for half a second, and then there
    // is nothing for a while -- two or five snaps hard on each other, then quiet. Evenly spaced they were
    // a metronome, which is the one thing a fire never sounds like.
    // The level keeps a floor under it rather than being scaled straight by a strength that decays to
    // nothing, or the last runs of a dying fire are inaudible.
    sparkIn -= dt;
    if (sparkIn <= 0) {
        snapTick((0.5 + 0.5 * strength) * rand(0.7, 1));
        sparkIn = --sparkLeft > 0 ? rand(0.05, 0.18) : rand(1.0, 3.2);
        if (sparkLeft <= 0) sparkLeft = 2 + Math.floor(rand(0, 4)); // How many in the next run
    }
    crackleIn -= dt;
    if (crackleIn > 0) return;
    // Far more of it, and brighter. The snapping is the half of the sound that names it; the roar
    // underneath could belong to anything.
    // Thinned right out. At a burst every twenty-five milliseconds it was continuous noise, and a tick
    // landing on top of continuous noise has nothing to stand out against -- the sparks were being masked
    // rather than being too quiet. Gaps between the crackles are what gives them somewhere to land.
    crackleIn = rand(0.07, 0.3);
    noiseBurst({dur: 0.04, hold0: 400, holdGrow: 900, level: 0.2 * strength * rand(0.35, 1),
                attack: 0.001, dry: 1, wet: 0.4});
}

// Player engine: a continuous hum plus air rush, built once and left running. Pitch and level follow the throttle,
// so it swells on shift and sinks on B, and it mutes whenever the ship isn't flying.
let engine = null;
function updateEngine(on, level) {
    const ac = on || engine ? getAudioContext() : null;
    if (!ac) return;
    if (!engine) {
        try {
            const n = Math.floor(ac.sampleRate * 2);
            const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
            for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
            const air = ac.createBufferSource();
            air.buffer = buf;
            air.loop = true;
            const airFilter = ac.createBiquadFilter();
            airFilter.type = 'lowpass';
            airFilter.frequency.value = 500;
            const airGain = ac.createGain();
            airGain.gain.value = 0;
            air.connect(airFilter); airFilter.connect(airGain);

            const hum = ac.createOscillator();
            hum.type = 'triangle';
            hum.frequency.value = 80;
            const humGain = ac.createGain();
            humGain.gain.value = 0;
            hum.connect(humGain);

            const out = ac.createGain();
            out.gain.value = 1;
            airGain.connect(out); humGain.connect(out);
            out.connect(ac.destination);
            out.connect(getReverb(ac));
            air.start();
            hum.start();
            engine = {hum, humGain, airGain, airFilter};
        } catch (e) {
            console.log('Engine start failed');
            engine = {dead: true};
            return;
        }
    }
    if (engine.dead) return;
    // Ramp rather than jump, so throttle changes glide instead of clicking
    const t = getAudioContext().currentTime;
    engine.humGain.gain.setTargetAtTime(on ? 0.05 * level : 0, t, 0.15);
    engine.airGain.gain.setTargetAtTime(on ? 0.035 * level : 0, t, 0.15);
    engine.hum.frequency.setTargetAtTime(60 + 45 * level, t, 0.2);
    engine.airFilter.frequency.setTargetAtTime(350 + 500 * level, t, 0.2);
}

// Supply collected: a bright two-note chirp, the only friendly sound in the game
function playPickupSound() {
    beep(880, 'square', 0.14, 0.09);
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const t0 = ac.currentTime + 0.09;
        const osc = ac.createOscillator(), gain = ac.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(1320, t0);
        gain.gain.setValueAtTime(0.14, t0);
        gain.gain.exponentialRampToValueAtTime(0.01, t0 + 0.12);
        osc.connect(gain);
        const bus = sfxBus();
        gain.connect(bus.dry);
        gain.connect(bus.wet);
        osc.start(t0);
        osc.stop(t0 + 0.12);
    } catch (e) {
        console.log('Pickup sound failed');
    }
}

// Pulled out of the dive: a rising sweep, the mirror of the stall alarm
// The break: a hard rush of air as the nose comes up, onboard so it takes no distance treatment
function playBreakSound() {
    noiseBurst({dur: 0.5, hold0: 5, holdGrow: 26, level: 0.3, attack: 0.03, dry: 1, wet: 0.5, tone: 0.8});
    beep(220, 'sawtooth', 0.06, 0.18);
}

// The cartridge, then the rocket: a hard crack with a hiss running on behind it
function playEjectSound() {
    noiseBurst({dur: 0.09, hold0: 9, holdGrow: 2, level: 0.5, attack: 0.002, dry: 1, wet: 0.4, tone: 1.0});
    noiseBurst({dur: 0.7, hold0: 3, holdGrow: 14, level: 0.22, attack: 0.04, dry: 1, wet: 0.6, tone: 0.5});
    beep(90, 'square', 0.12, 0.1);
}

function playRecoverSound() {
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const t0 = ac.currentTime;
        const osc = ac.createOscillator(), gain = ac.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(220, t0);
        osc.frequency.exponentialRampToValueAtTime(880, t0 + 0.3);
        gain.gain.setValueAtTime(0.16, t0);
        gain.gain.exponentialRampToValueAtTime(0.01, t0 + 0.4);
        osc.connect(gain);
        const bus = sfxBus();
        gain.connect(bus.dry);
        gain.connect(bus.wet);
        osc.start(t0);
        osc.stop(t0 + 0.4);
    } catch (e) {
        console.log('Recover sound failed');
    }
}

// An aircraft going by close. An engine, not a swish: a pair of slightly detuned sawtooths for the harmonic buzz,
// with a thin rush of air underneath. The note climbs as it bears down on you and falls away behind, and the whole
// thing swells and fades around the moment of the pass. Louder the nearer it comes, and louder again when you are
// lying wrecked on the deck and they are going over the top of you.
// A drone's engine, as a voice that follows the aircraft rather than a sound scheduled in advance. Everything
// about it is read from where the drone actually is each frame: loudness and brightness from the distance, pitch
// from the real radial speed, which flips sign on its own as it goes past. That is what a passing car does, and
// it means no lead distance to guess, no duration to predict, and nothing to special-case when one is shot down
// mid-pass. The note simply stops with the engine.
const ENGINE_F0 = 150, ENGINE_RANGE = 26, ENGINE_VOICES = 3;
function startDroneEngine(o) {
    const ac = getAudioContext();
    if (!ac) return null;
    try {
        const out = ac.createGain();
        out.gain.value = 0;
        const lp = ac.createBiquadFilter(); // Brightness stands in for distance
        lp.type = 'lowpass';
        lp.frequency.value = 900;
        lp.connect(out);
        const oscs = [];
        for (const mul of [1, 1.012]) { // Two near-identical engines beating against each other
            const osc = ac.createOscillator();
            osc.type = 'sawtooth';
            osc.frequency.value = ENGINE_F0 * mul;
            osc.connect(lp);
            osc.start();
            oscs.push({osc, mul});
        }
        const n = Math.floor(ac.sampleRate * 2); // Air rush under the engine note
        const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        const src = ac.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const band = ac.createBiquadFilter();
        band.type = 'bandpass';
        band.Q.value = 1.2;
        band.frequency.value = 800;
        const air = ac.createGain();
        air.gain.value = 0.3 * bandGain(800, 1.2);
        src.connect(band); band.connect(air); air.connect(out);
        src.start();
        const dry = ac.createGain(), wet = ac.createGain();
        out.connect(dry); dry.connect(ac.destination);
        out.connect(wet); wet.connect(getReverb(ac));
        return {out, lp, band, oscs, src, dry, wet, prevD: null};
    } catch (e) {
        console.log('Engine voice failed');
        return null;
    }
}

function updateDroneEngine(e, o, dt, boost) {
    if (!e || !audioContext) return;
    const t = audioContext.currentTime;
    const v = voiceAt(o);
    // Radial speed straight from the distance: positive closing, negative once it is past. The sign flip at the
    // pass is the whole Doppler effect, and it falls out of the geometry rather than being staged.
    const vrad = e.prevD === null ? 0 : (e.prevD - v.d) / Math.max(dt, 1e-4);
    e.prevD = v.d;
    const rate = Math.max(0.65, Math.min(1.5, SOUND_SPEED / (SOUND_SPEED - Math.max(-25, Math.min(25, vrad)))));
    e.rate = rate;
    for (const {osc, mul} of e.oscs) osc.frequency.setTargetAtTime(ENGINE_F0 * mul * rate, t, 0.06);
    // Falloff measured against the engine's own range, not the general weapons range. Judged by the latter, a
    // drone entering earshot was already three quarters as loud as one overhead, so they all sounded close.
    const close = Math.max(0, Math.min(1, 1 - v.d / ENGINE_RANGE));
    e.band.frequency.setTargetAtTime(400 + 900 * close, t, 0.08);
    e.lp.frequency.setTargetAtTime(600 + 5200 * close, t, 0.08); // Brighter the nearer it is
    e.out.gain.setTargetAtTime(0.3 * close * close * boost, t, 0.12); // Swells in from nothing
    e.dry.gain.setTargetAtTime(0.3 + 0.7 * close, t, 0.12);
    e.wet.gain.setTargetAtTime(0.4 + 1.2 * (1 - close), t, 0.12);
}

// A drone is removed the moment it slips past the camera, but you would still hear it going away behind you.
// Let the note fall to its receding pitch and fade out rather than vanishing the instant the object does.
const fadingEngines = [];
// `slow` is for when the ship is down. In the air the world flow drags a drone past you in a moment, so a
// quick fade is right. On the deck the flow has stopped and the drone is leaving on its own airspeed alone,
// taking as long to go as it took to arrive, and cutting it in a second made the departure sound faked.
const RELEASE_TAU = 0.35, RELEASE_TAU_SLOW = 1.8;
function releaseDroneEngine(e, slow = false) {
    if (!e || !audioContext) return;
    const t = audioContext.currentTime;
    const tau = slow ? RELEASE_TAU_SLOW : RELEASE_TAU;
    const life = tau * 4 + 0.6; // Long enough that the fade is finished before the oscillators go
    try {
        // Pitch drops away with it, and over the same stretch, so the two do not come apart
        for (const {osc, mul} of e.oscs) osc.frequency.setTargetAtTime(ENGINE_F0 * mul * 0.7, t, slow ? 0.7 : 0.12);
        e.lp.frequency.setTargetAtTime(700, t, slow ? 1.2 : 0.3);
        e.out.gain.cancelScheduledValues(t);
        e.out.gain.setTargetAtTime(0, t, tau);
        for (const {osc} of e.oscs) osc.stop(t + life);
        e.src.stop(t + life);
    } catch (err) { /* already stopped */ }
    fadingEngines.push(e);
    while (fadingEngines.length > 8) stopDroneEngine(fadingEngines.shift());
}

// Everything an enemy is still making a noise with. A drone blown apart by guns or a missile leaves the list
// instantly, and without this its oscillators simply keep running: every outright kill left one behind, and they
// piled up until the sky was humming with aircraft that no longer existed.
function silenceEnemy(o) {
    stopDroneEngine(o.engine);
    o.engine = null;
    stopFallWhistle(o.whistle);
    o.whistle = null;
}

function stopDroneEngine(e) {
    if (!e || !audioContext) return;
    const t = audioContext.currentTime;
    try {
        e.out.gain.cancelScheduledValues(t);
        e.out.gain.setTargetAtTime(0, t, 0.06);
        for (const {osc} of e.oscs) osc.stop(t + 0.4);
        e.src.stop(t + 0.4);
    } catch (err) { /* already stopped */ }
}

// A puff of smoke at a point: the aftermath of something blowing up
function smokeBurst(at, count) {
    for (let i = 0; i < count; i++) {
        const r = () => rand(0.04, 0.09), life = rand(1.0, 2.0);
        puffs.push({shape: box("Puff", r(), r(), r()),
            x: at.x + rand(-0.3, 0.3), y: at.y + rand(-0.3, 0.3), z: at.z + rand(-0.3, 0.3),
            vy: rand(0.3, 0.8), drift: 1, life, maxLife: life, alpha: 1, color: SMOKE.colors[i % SMOKE.colors.length]});
    }
}

// A tower coming down lets go of what it was carrying: a violent spray of yellow, thrown hard and wide.
// Nothing on a pylon is set alight, so this is the only thing happening at it and it has the frame to
// itself. Sized well above ordinary debris -- at two hundredths of a unit and forty units off a spark is a
// third of a pixel, which is why the first attempt at this was invisible rather than subtle.
const ARC_COLORS = ["#FFF070", "#FFD020", "#FFFFA0"];
const ARC_COUNT = 26;
function arcFlash(at, quiet) {
    for (let i = 0; i < ARC_COUNT; i++) {
        const h = rand(0.05, 0.13);
        addSpark({x: at.x + rand(-0.25, 0.25), y: at.y + rand(-0.2, 0.2), z: at.z + rand(-0.25, 0.25)},
            [h, h, h], [rand(-11, 11), rand(-3, 12), rand(-11, 11)], rand(0.3, 0.7),
            ARC_COLORS[i % ARC_COLORS.length], false);
        sparks[sparks.length - 1].quick = true; // Flies and dies at its own rate, not the scene's
    }
    if (!quiet) playArcSound(at);
}

// A tower going over: an arc strike and the welding-arc sputter after it. The trick is that an arc is not a
// tone with noise on top -- it is bright noise being chopped off and on a hundred-odd times a second, and
// the pitch you think you hear is the rate of the chopping rather than anything oscillating. So the
// oscillator here drives a gain rather than making a sound of its own, and what you hear is all noise.
function playArcBlast(at) {
    const ac = getAudioContext();
    // NEAR, not FAR. FAR is for things meant to read as distant thunder, and across it a tower forty units
    // off is still at almost full strength -- which is every tower you ever shoot, so the distance model was
    // running and doing nothing audible. NEAR covers the engagement envelope, which is where these happen.
    const p = voiceAt(at, REACH.NEAR);
    if (!ac || p.gain <= 0.01) return;
    const dur = 1.9; // Long: this is a line still live and buzzing, not something going off
    try {
        const t0 = ac.currentTime + p.delay;
        const n = Math.floor(ac.sampleRate * dur);
        const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        const src = ac.createBufferSource();
        src.buffer = buf;
        const hp = ac.createBiquadFilter();      // Keep it up top: an arc has no bottom end to speak of
        hp.type = 'highpass';
        hp.frequency.value = 1100 * (0.45 + 0.55 * p.tone);
        const bite = ac.createBiquadFilter();    // ...with a hard edge around three kilohertz, which is the bite
        bite.type = 'peaking';
        bite.frequency.value = 3200 * p.tone;
        bite.Q.value = 0.8;
        bite.gain.value = 9;
        const chop = ac.createGain();
        chop.gain.value = 0.45;                  // Swings between shut and open, driven below
        const buzz = ac.createOscillator();
        buzz.type = 'square';
        buzz.frequency.setValueAtTime(130 * p.rate, t0);
        for (let i = 1; i <= 16; i++)            // Wanders, but around a rate rather than all over it
            buzz.frequency.setValueAtTime(rand(105, 165) * p.rate, t0 + dur * i / 17);
        const depth = ac.createGain();
        depth.gain.value = 0.45;
        buzz.connect(depth);
        depth.connect(chop.gain);
        const env = ac.createGain();
        // Comes up, holds, and dies away. No strike on the front of it: a transient that sharp is what made
        // this read as a detonation however electrical the texture behind it was.
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(0.42 * p.gain, t0 + 0.09);
        env.gain.setValueAtTime(0.42 * p.gain, t0 + dur * 0.45);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(hp); hp.connect(bite); bite.connect(chop); chop.connect(env);
        // Dry and wet as separate sends, the way the rest of the game does it. Going straight to the output
        // meant the direct sound never dropped off, so distance only ever made it quieter rather than
        // making it recede: close is a buzz in front of you, far is the same buzz round the valley.
        const dry = ac.createGain();
        dry.gain.value = p.dry;
        env.connect(dry); dry.connect(ac.destination);
        const wet = ac.createGain();
        wet.gain.value = p.wet * 0.45;
        env.connect(wet); wet.connect(getReverb(ac));
        src.start(t0); src.stop(t0 + dur);
        buzz.start(t0); buzz.stop(t0 + dur);
    } catch (e) {
        console.log('Arc failed');
    }
}

// A flashover between the two lines the instant the tower lets go: a crooked chain of small bright cubes
// from one crossarm across to the other. Rebuilt from scratch every frame, with gaps dropped at random, so
// it crawls and stutters rather than hanging there as a fixed shape -- an arc is never in the same place
// twice. One shared cube for all of them: building nine of them a frame per arc would be all allocation.
const ARC_LINKS = 54;   // Enough that they overlap into one thread rather than reading as beads
const ARC_LIFE = 0.7;
const ARC_BOW = 0.3;    // How far off the straight line the middle of it wanders
const ARC_BREAK = 0.07; // Share of the links dropped each frame, so it stutters without coming apart
const ArcBit = box("ArcBit", 0.045, 0.045, 0.045);
const arcs = [];
const arcSnake = (from, to) => arcs.push({from: {...from}, to: {...to}, life: ARC_LIFE});

function updateArcs(dt) {
    for (let i = arcs.length - 1; i >= 0; i--) {
        const a = arcs[i];
        a.life -= dt;
        const flow = worldSpeed(a.from.z) * dt; // Rides with the tower it is arcing across
        a.from.z -= flow;
        a.to.z -= flow;
        if (a.life <= 0 || a.from.z < 0.5) arcs.splice(i, 1);
    }
}

function arcItems() {
    return arcs.map(a => ({
        x: (a.from.x + a.to.x) / 2, y: (a.from.y + a.to.y) / 2, z: (a.from.z + a.to.z) / 2,
        draw: () => {
            const fade = a.life / ARC_LIFE;
            // One crooked path for the whole chain, re-rolled every frame: a handful of waves running along
            // its length rather than a separate random nudge per cube. Jittering each cube on its own put
            // consecutive ones nowhere near each other, which reads as a cloud of specks and not as an arc.
            const wave = [0, 1, 2].map(() => [0, 1, 2].map(() => ({f: rand(1, 5), p: rand(0, Math.PI * 2), a: rand(-1, 1)})));
            const off = (axis, t) => wave[axis].reduce((n, q) => n + q.a * Math.sin(q.f * Math.PI * t + q.p), 0) / 3;
            for (let k = 0; k <= ARC_LINKS; k++) {
                if (Math.random() < ARC_BREAK) continue;       // Gaps in it, so it stutters as it crawls
                const t = k / ARC_LINKS, bow = Math.sin(t * Math.PI) * ARC_BOW; // Pinned at both crossarms
                const px = a.from.x + (a.to.x - a.from.x) * t + off(0, t) * bow;
                const py = a.from.y + (a.to.y - a.from.y) * t + off(1, t) * bow;
                const pz = a.from.z + (a.to.z - a.from.z) * t + off(2, t) * bow;
                ctx.globalAlpha = fade * rand(0.6, 1);         // Each link flickers a little on its own
                drawShape(ArcBit, v => toView(translate(v, px, py, pz)), ARC_COLORS[k % ARC_COLORS.length], false);
            }
            ctx.globalAlpha = 1;
        },
    }));
}

// The crack of it: a very short band of noise up at the top end, with a tick of tone through it
function playArcSound(at) {
    const p = voiceAt(at, REACH.NEAR);
    if (p.gain <= 0.01) return;
    noiseBurst({dur: 0.11, hold0: 70, holdGrow: 190, level: 0.45 * p.gain, attack: 0.002,
                dry: p.dry, wet: p.wet, delay: p.delay, rate: p.rate, tone: p.tone});
    beep(1500 * p.rate, 'square', 0.05 * p.gain, 0.035);
}

// Muzzle flash: a couple of bright boxes that vanish in a tenth of a second, plus hot sparks thrown forward
// Grown with distance so it stays legible: a gun forty units out otherwise flashes at a third the size of a
// drone on your nose, which is why the ground batteries looked like they were firing nothing.
const FLASH_REF_Z = 16;
function muzzleFlash(muzzle, dir) {
    const d = Math.hypot(muzzle.x - playerX, muzzle.y - playerY, muzzle.z - playerZ);
    const k = Math.max(1, Math.min(3.5, d / FLASH_REF_Z)); // Constant angular size, up to a limit
    for (let i = 0; i < 3; i++) {
        const size = rand(0.1, 0.2) * k, life = rand(0.06, 0.12);
        puffs.push({shape: box("Flash", size, size, size), x: muzzle.x + dir.x * 0.3 * k * i, y: muzzle.y + dir.y * 0.3 * k * i, z: muzzle.z + dir.z * 0.3 * k * i,
            vy: 0, life, maxLife: life, alpha: 1, color: i === 0 ? "#FFFFFF" : "#FFE080"});
    }
    for (let i = 0; i < 6; i++) {
        addSpark(muzzle, [0.02 * k, 0.02 * k, 0.02 * k], [dir.x * 4 + rand(-1.5, 1.5), dir.y * 4 + rand(-1.5, 1.5), dir.z * 4 + rand(-1.5, 1.5)],
            rand(0.15, 0.3), SPARK_COLORS[1 + (i % 2)], false);
    }
}

// Hull slapping the ground: a fast-dropping square thump plus a short noise crunch, scaled by impact strength (0..1).
// Weaker bounces are quieter and a touch higher, so the hops audibly lose energy.
function playBounceSound(strength) {
    const ac = getAudioContext();
    if (!ac) return;
    try {
        const t0 = ac.currentTime;
        const thump = ac.createOscillator(), gain = ac.createGain();
        thump.type = 'square';
        thump.frequency.setValueAtTime(120 + 40 * (1 - strength), t0);
        thump.frequency.exponentialRampToValueAtTime(50, t0 + 0.08);
        gain.gain.setValueAtTime(0.3 * strength, t0);
        gain.gain.exponentialRampToValueAtTime(0.01, t0 + 0.15);
        thump.connect(gain);
        const bus = sfxBus();
        gain.connect(bus.dry);
        gain.connect(bus.wet);
        thump.start(t0);
        thump.stop(t0 + 0.15);
    } catch (e) {
        console.log('Bounce sound failed');
    }
    noiseBurst({dur: 0.07, hold0: 4, holdGrow: 12, level: 0.25 * strength}); // Crunch of parts tearing off
}

// ============================================================================
// INPUT
// ============================================================================
document.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (key.startsWith('arrow')) e.preventDefault(); // Looking around, not scrolling the page
    keys[key] = true;
    if (!started) {
        // Digits choose, and only here: swapping airframe mid-flight meant the hull you were about to hit
        // something with was not the hull the collision box was built from.
        const pick = SHIP_SHAPES[Number(key) - 1];
        if (pick) { currentShape = pick; return; } // The opening screen is redrawing anyway, so it shows at once
        startGame(); keyHeldAtStart = key; return;  // Anything else gets us going, and nothing else on that press
    }
    // Out to the opening screen from wherever you are, including paused and including wrecked, which is the
    // only way to change aircraft now that the digits do nothing in the air. Handled above the pause guard
    // so it still answers on a frozen screen.
    if (key === 'escape' && !e.repeat) { toTitle(); return; }
    // While paused only the pause key does anything: anything else would make a noise with the context suspended
    if (paused && key !== 'p') return;

    // Arrows are for looking about while it plays out; anything else cuts it short and starts again.
    if (key.startsWith('arrow')) { /* fall through to the usual handling */ }
    else if (shipState === 'wreck') { // Any key restarts once the dust has settled a bit
        if (wreckTimer >= WRECK_PROMPT && ejectLock <= 0 && !e.repeat) restartGame();
        return;
    } else if (shipState === 'ejected') { // Nothing to do but watch until the lockout is up
        if (ejectLock <= 0 && !e.repeat) restartGame();
        return;
    }

    if (key === 'p' && !e.repeat) {
        pausedByKey = !paused;
        paused ? resume() : pause();
    }

    if ((key === 'shift' || key === 'b') && !e.repeat && shipState === 'flying') playThrottleSound(key === 'shift');
    if (key === 'f' && !e.repeat && shipState === 'flying' && graceTimer <= 0) PlayerMissiles.fire();
    if (key === 'h' && !e.repeat) showKeys = !showKeys;
    if (key === 'i' && !e.repeat) showDebug = !showDebug;

    // Break away: W twice to go up, S twice to go down, which is the way out when the threat is above you or
    // the ground is a long way below. Nothing to do if the bar is short or one is already running.
    if ((key === 'w' || key === 's' || key === 'a' || key === 'd') && !e.repeat && shipState === 'flying') {
        const t = last / 1000;
        if (t - (lastTap[key] ?? -9) < DOUBLE_TAP) {
            lastTap[key] = -9; // Spent, so a third tap starts a fresh pair rather than a second break
            if (breakTimer <= 0 && breakEnergy >= BREAK_COST - 1e-9) {
                breakEnergy = Math.max(0, breakEnergy - BREAK_COST);
                breakTimer = BREAK_TIME;
                breakDir = key === 'w' ? 1 : key === 's' ? -1 : 0;
                breakSide = key === 'd' ? 1 : key === 'a' ? -1 : 0;
                playBreakSound();
            }
        } else lastTap[key] = t;
    }

    // Mash R to pull out of a dive. Only while still airborne: once you're bouncing along the ground it's too late.
    if (key === 'r' && !e.repeat && shipState === 'falling' && recoveryCharges > 0) {
        pullProgress += PULL_PER_PRESS;
        beep(300 + 500 * Math.min(1, pullProgress), 'square', 0.07, 0.04); // Pitch climbs with progress
        if (pullProgress >= 1) {
            recoveryCharges--;
            pullProgress = 0;
            shipState = 'flying';
            fallVy = 0;
            playerAngleYZ = playerAngleXY = shipPitch = 0;
            graceTimer = Math.max(graceTimer, RECOVER_GRACE); // Untouchable while you get clear and climb away
            graceLabel = 'RECOVERING';
            shells.length = 0;                      // Whatever was already in the air was aimed at a falling ship
            missiles.length = 0;
            playRecoverSound();
        }
    }

});

document.addEventListener('keyup', (e) => {
    const key = e.key.toLowerCase();
    keys[key] = false;
    if (key === keyHeldAtStart) keyHeldAtStart = null; // Let go of it and it is yours to use again
});

// ============================================================================
// DEBUGGING / HOVER FUNCTIONALITY
// ============================================================================
const Debug = {
    POINT_SIZE: 10,
    HIGHLIGHT_COLOR: "#FF5050",
    mouseX: 0,
    mouseY: 0,

    init() {
        game.addEventListener('mousemove', (e) => {
            const rect = game.getBoundingClientRect();
            this.mouseX = e.clientX - rect.left;
            this.mouseY = e.clientY - rect.top;
        });
    },

    label(v, screenPos, index) {
        ctx.font = '16px monospace';
        const text = `[${index}] x: ${v.x.toFixed(3)}, y: ${v.y.toFixed(3)}, z: ${v.z.toFixed(3)}`;
        const textWidth = ctx.measureText(text).width;
        const padding = 4;
        ctx.fillStyle = BACKGROUND;
        ctx.fillRect(screenPos.x + 15, screenPos.y - 20, textWidth + padding * 2, 20 + padding * 2);
        ctx.fillStyle = FOREGROUND;
        ctx.fillText(text, screenPos.x + 15 + padding, screenPos.y - 5);
    },

    // Highlight and label the first player vertex under the mouse
    update(shape) {
        const h = this.POINT_SIZE / 2;
        for (const [i, v] of shape.vertices.entries()) {
            const t = playerToView(v); // Same transform the renderer uses
            if (t.z <= 0) continue;
            const s = screen(project(t));
            if (Math.abs(this.mouseX - s.x) > h || Math.abs(this.mouseY - s.y) > h) continue;
            ctx.fillStyle = this.HIGHLIGHT_COLOR;
            ctx.fillRect(s.x - h, s.y - h, this.POINT_SIZE, this.POINT_SIZE);
            this.label(v, s, i);
            return;
        }
    }
};

Debug.init();

// ============================================================================
// GAME LOOP
// ============================================================================
let paused = false;
let pausedByKey = false; // P pause survives window focus changes; blur pause doesn't
// Nothing runs until the player presses something. A browser will not let a page make a sound before the
// first gesture, so a game that starts on load spends its opening seconds silent and then lurches into audio
// whenever the window happens to get focus. Waiting for a key makes the gesture explicit and the start clean.
let started = false;
// The press that starts a run must not also do whatever that key normally does. Space is the obvious one: it
// began the game and then kept the trigger down, so you opened fire on the first frame. Held keys stay held,
// so this waits for a release rather than just clearing the flag, which key repeat would undo anyway.
let keyHeldAtStart = null;
let warnBlink = false;
let warnPhase = 0; // Half-periods elapsed since the ground warning started
let rafId = 0;
let last = performance.now();

function frame(now) {
    if (paused) return;
    const dt = Math.min((now - last) / 1000, 0.1); // Clamp so a long stall doesn't teleport everything
    last = now;

    // Player controls: -1, 0 or 1 per axis, only while flying. Going down you keep some roll authority, enough
    // to drag the wreck sideways and take something with you, but nothing like full control.
    const flying = shipState === 'flying';
    const steer = (keys['d'] ? 1 : 0) - (keys['a'] ? 1 : 0);
    const dx = flying ? steer : shipState === 'falling' ? steer * FALL_STEER : 0;
    const roll = flying ? (keys['q'] ? 1 : 0) - (keys['e'] ? 1 : 0) : 0; // Manual roll: hold to go up on a wing, release to level

    // Guns: tapping fires at once, holding streams. Resetting on release means the next tap is instant too.
    // The counter climbs back the whole time. Held down it drains far faster than it refills, so a long burst
    // leaves you sputtering on the trickle until you let go.
    gunAmmo = Math.min(GUN_AMMO_MAX, gunAmmo + GUN_REGEN * dt);
    if (keys[' '] && keyHeldAtStart !== ' ' && flying) {
        fireTimer -= dt;
        if (fireTimer <= 0 && fireGun()) fireTimer = FIRE_INTERVAL;
    } else {
        fireTimer = 0;
    }
    const dy = flying ? (keys['w'] ? 1 : 0) - (keys['s'] ? 1 : 0) : 0;
    const dz = flying ? (keys['shift'] ? 1 : 0) - (keys['b'] ? 1 : 0) : 0;
    // The bar creeps back only while the ship is actually flying: not falling, not wrecked, not mid-break
    if (flying && breakTimer <= 0) breakEnergy = Math.min(1, breakEnergy + BREAK_REGEN * dt);
    // The break overrides the stick while it runs: you committed to it, you ride it out
    const breaking = breakTimer > 0;
    if (breaking) breakTimer = Math.max(0, breakTimer - dt);
    climbVy += (dy * moveSpeed - climbVy) * (1 - Math.exp(-dt / CLIMB_LAG));
    const rise = climbVy + (breaking ? BREAK_RISE * breakDir : 0);
    playerX += (dx * moveSpeed + (breaking ? BREAK_RISE * breakSide : 0)) * dt;
    playerY += rise * dt;
    shipVel = {x: dx * moveSpeed, y: rise};
    recordAimTrail(dt);

    // Swing the view toward where the arrow keys are asking, and turn the world by whatever changed. Eased
    // toward the target rather than ramped at a fixed rate, so it leans in and settles instead of starting
    // and stopping square.
    const look = (keys['arrowright'] ? 1 : 0) - (keys['arrowleft'] ? 1 : 0);
    const tilt = (keys['arrowup'] ? 1 : 0) - (keys['arrowdown'] ? 1 : 0);
    headingVel += ((look * LOOK_MAX - heading) * HEADING_STIFF - headingVel * HEADING_DAMP) * dt;
    heading += headingVel * dt;
    pitchVel += ((tilt * LOOK_MAX - pitch) * HEADING_STIFF - pitchVel * HEADING_DAMP) * dt;
    pitch += pitchVel * dt;

    // Throttle: V/B/idle while airborne. Tumbling bleeds speed slowly (inertia: the world keeps rushing past),
    // the wreck brings it to a stop.
    const notFlying = shipState === 'crawling' || shipState === 'wreck' || shipState === 'ejected';
    const throttleTarget = notFlying ? 0 : dz > 0 ? THROTTLE_MAX : dz < 0 ? THROTTLE_MIN : 1;
    // Sliding, the throttle is the hull's speed over the ground, so the drag goes in here: bleed it off at
    // whatever rate covers the distance this slope allows, and a slope too steep to slide leaves no distance.
    // The rate is set by the speed it arrived at, not the speed it has left: using the current speed makes
    // the drag feed on itself and tail off forever instead of coming to a stop.
    const throttleRate = shipState === 'wreck' ? 5 : shipState === 'ejected' ? 0.5 : shipState !== 'crawling' ? THROTTLE_SPEED
        : crawlLeft() > 0.5 ? crawlSpeed / crawlLeft() : 40;
    throttle += (throttleTarget - throttle) * (1 - Math.exp(-throttleRate * dt));
    distanceFlown += worldSpeed(playerZ) * dt;
    if (shipState === 'wreck') playerZ -= worldSpeed(playerZ) * dt; // The wreck is part of the scene now
    else playerZ = SHIP_BASE_Z + throttle;                           // Skipping along, the camera slowly overtakes

    // Let go of the stick and the sight snaps back to the middle rather than drifting there. The aim normally
    // trails the airframe on purpose, which is what gives the crosshair its weight while you are flying it,
    // but that same lag makes a released stick feel like it is still turning.
    const centring = dx === 0 && dy === 0 && shipState === 'flying';
    const ease = 1 - Math.exp(-(centring ? CENTRE_SPEED : TILT_SPEED) * dt);
    const aimEase = 1 - Math.exp(-(centring ? CENTRE_SPEED : AIM_SPEED) * dt);
    aimXZ += (playerAngleXZ - aimXZ) * aimEase;
    aimYZ += (playerAngleYZ - aimYZ) * aimEase;
    aimXY += (playerAngleXY - aimXY) * aimEase;
    if (shipState === 'falling') {
        // Dead stick: it rolls, and that is all it does. Nose and yaw come back level and stay there, so the
        // whole fall reads as one axis turning over. The violent forward tumble is for the ground, not the air.
        fallVy = Math.max(fallVy - FALL_GRAVITY * dt, FALL_TERMINAL);
        playerY += fallVy * dt;
        playerAngleXY += FALL_ROLL_RATE * dt;
        playerAngleYZ += (0 - playerAngleYZ) * ease;
        shipPitch = playerAngleYZ;
        playerAngleXZ += (0 - playerAngleXZ) * ease;
        emitPuffs(SMOKE, playerToWorld({x: 0, y: 0, z: -0.25}), dt); // Trail from the tail
        // Nothing left to pull up with: give it a moment for that to land, then get out
        // Held at nought while there is still something to pull up with, so a later fall gets its own moment
        // rather than firing the seat the instant you run out mid-dive
        if (recoveryCharges > 0) ejectTimer = 0;
        else if ((ejectTimer += dt) >= EJECT_DELAY) ejectPilot();
    } else if (shipState === 'ejected') {
        chuteTimer += dt;
        if (chuteTimer < EJECT_CHUTE) {
            seatVy -= EJECT_GRAVITY * dt;
            if (chuteTimer < 0.3) emitPuffs(FIRE, {x: playerX, y: playerY - 0.3, z: playerZ}, dt); // Rocket
        } else {
            seatVy += (-CHUTE_SINK - seatVy) * (1 - Math.exp(-7 * dt)); // The canopy snatches it
        }
        playerY += seatVy * dt;
        // Low enough to see where you came down: the camera stops here and he goes on past it
        if (seatVy < 0 && playerY - Terrain.groundAt(playerX, playerZ) <= EJECT_REST) {
            cameraLocked = true;
            pilotOut = true;
            shipState = 'wreck';
            wreckTimer = 0;
        }
        playerAngleXY += (0 - playerAngleXY) * ease;   // Stops swinging once the canopy is out
        playerAngleYZ += (0 - playerAngleYZ) * ease;
        shipPitch = 0;
    } else if (shipState === 'crawling') {
        // Dragging along the ground, and settling flat as it goes: whatever attitude it struck at, the ground
        // pushes it level. Each angle eases to the nearest level one rather than to zero outright, so a hull
        // that came down rolling settles the short way instead of unwinding every turn it made on the way in.
        fallVy = 0;
        playerY = Terrain.groundAt(playerX, playerZ) + 0.25; // Rides the surface, over whatever it runs into
        const level = a => Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
        const flat = 1 - Math.exp(-CRAWL_LEVEL * dt);
        playerAngleYZ += (level(playerAngleYZ) - playerAngleYZ) * flat;
        playerAngleXZ += (level(playerAngleXZ) - playerAngleXZ) * flat;
        // It goes over onto one wing as it digs in and comes back off it. The roll it is easing toward is
        // level plus that, and the that fades to nothing, so level is where it finishes.
        crawlWobble *= Math.exp(-CRAWL_WOBBLE_FADE * dt);
        playerAngleXY += (level(playerAngleXY) + crawlWobble - playerAngleXY) * flat;
        shipPitch = playerAngleYZ;
        // Ploughing a lake throws a wave off either side instead of burning: nothing stays alight dragging
        // through water. Fed by whatever speed is left, so the wave dies away as the hull comes to a stop,
        // and thrown from the bow rather than the turbines because that is where a hull picks water up.
        if (!Terrain.dry(playerX, playerZ)) {
            const fast = Math.min(1, throttle);
            sprayTimer += dt;
            while (sprayTimer >= SPRAY_EVERY) {
                sprayTimer -= SPRAY_EVERY;
                for (const side of [-1, 1]) {
                    const at = playerToWorld({x: side * 0.3, y: 0, z: 0.1});
                    addSpark(at, [0.025, 0.055, 0.025],
                        [side * rand(1.2, 3.6) * fast, rand(1.4, 3.8) * fast, rand(-0.8, 0.8)],
                        rand(0.35, 0.75), SPLASH_COLORS[Math.floor(Math.random() * 3)], false);
                }
            }
            // Steam off the hull, where the fire would have been
            for (const [i, side] of [-1, 1].entries())
                emitPuffs(SMOKE, playerToWorld({x: side * ENGINE_OFF, y: 0, z: -0.25}), dt, crawlTails[i].smoke);
        } else {
            // Alight from the moment it touched, and burning out of both turbines: two tails, one off each
            // side rather than one off the centreline. Flame and smoke lay the same tail so each side reads
            // as one trail. Nothing comes off the airframe until it finally goes up.
            for (const [i, side] of [-1, 1].entries()) {
                const at = playerToWorld({x: side * ENGINE_OFF, y: 0, z: -0.25});
                emitPuffs(CRAWL_FIRE, at, dt, crawlTails[i].fire);
                emitPuffs(SMOKE, at, dt, crawlTails[i].smoke);
            }
        }
    } else if (shipState !== 'wreck') {
        // Ease each angle toward the tilt implied by the input (back to level when idle)
        // The stick pair is normalised for aiming, though not for moving. Pitching down shortens the view
        // distance to the aim point, which amplifies the sideways swing: at full deflection on both axes the
        // crosshair shot hundreds of pixels past the corner while the straight deflections fell short.
        const pull = Math.max(1, Math.hypot(dx, dy));
        const ax = dx / pull, ay = dy / pull;
        playerAngleXZ += (-ax * MAX_YAW   - playerAngleXZ) * ease; // Nose toward the turn
        // A break pins the nose up hard, well past anything the stick can ask for
        // A sideways break is a roll, not a pitch: the nose stays where it is and the aeroplane goes over
        const pitchWant = breaking ? -BREAK_PITCH * breakDir : -ay * MAX_PITCH;
        playerAngleYZ += (pitchWant - playerAngleYZ) * (breaking ? 1 - Math.exp(-14 * dt) : ease);
        // The airframe tilts a fraction of that, and answers faster than the climb builds, so you see the
        // nose come up and the ship start to rise after it rather than the two happening together.
        const showWant = breaking ? -BREAK_PITCH * breakDir : -ay * SHOW_PITCH;
        shipPitch += (showWant - shipPitch) * (1 - Math.exp(-(breaking ? 14 : SHOW_SPEED) * dt));
        // A sideways break goes over on a wing instead of pitching: breakDir is nought for one of those, so
        // the nose stays where it was and all of the manoeuvre is in the roll.
        const rollWant = breaking && breakSide ? -BREAK_ROLL * breakSide : -ax * MAX_ROLL + roll * Math.PI / 2;
        playerAngleXY += (rollWant - playerAngleXY) * (breaking && breakSide ? 1 - Math.exp(-14 * dt) : ease);
    }

    // Switch player shape with number keys (for testing)

    // Camera follow. While you are manoeuvring there is a dead zone in the middle of the screen you can move
    // around in freely, so small corrections do not drag the view about. Let go and that dead zone collapses and
    // the camera drifts the ship back to the centre, gently enough that you barely notice it happening.
    if (dx !== 0 || dy !== 0) cameraSettle = 0; else cameraSettle += dt;
    // Blend from manoeuvring to settling rather than switching between them, or the drift starts with a lurch
    const settle = Math.max(0, Math.min(1, (cameraSettle - CAMERA_SETTLE_DELAY) / CAMERA_SETTLE_EASE));
    const t = playerToView({x: 0, y: 0, z: 0});
    if (t.z > 0 && !cameraLocked) {
        const s = screen(project(t));
        const follow = 1 - Math.pow(1 - (cameraFollowSpeed * (1 - settle) + CAMERA_SETTLE_SPEED * settle), dt * 60);
        const deadZoneX = game.width * cameraDeadZone / 2 * (1 - settle);  // Collapses as it takes over
        const deadZoneY = game.height * cameraDeadZone / 2 * (1 - settle);
        const offX = s.x - game.width / 2;
        const offY = s.y - game.height / 2 - CAMERA_RISE * settle; // Comes to rest looking down on the ship
        // Overshoot in pixels -> normalized screen (-1..1) -> world units at the ship's depth
        if (Math.abs(offX) > deadZoneX) {
            cameraX += Math.sign(offX) * (Math.abs(offX) - deadZoneX) / (game.width / 2) * t.z * follow;
        }
        if (Math.abs(offY) > deadZoneY) {
            cameraY -= Math.sign(offY) * (Math.abs(offY) - deadZoneY) / (game.height / 2) * t.z * follow; // Screen Y is inverted
        }
    }
    // The camera trails below and behind the ship, which was fine when the ground was nearly flat. Over rising
    // relief it ended up inside the hill: the terrain strips drew from underneath and the world turned over.
    // Keep it clear of whatever is under it and of what is about to come past.
    // Only the ground directly beneath the eye, and never higher than the ship itself. Taking the highest
    // ground ahead instead made the camera climb over what was coming, and a falling ship then dropped out of
    // the bottom of the frame: the floor was holding the eye up while the ship went down past it.
    const under = Terrain.groundAt(cameraX, 0.6) + CAMERA_CLEARANCE;
    cameraY = Math.max(cameraY, Math.min(under, playerY + CAMERA_CLEARANCE));

    clear();
    Stars.draw();
    drawHorizon();
    Mountains.draw();
    drawHaze();

    Terrain.update(dt);
    Scenery.update(dt);
    Landscape.update(dt);
    Cannons.update(dt);
    Launchers.update(dt);
    PlayerMissiles.update(dt);
    Pickups.update(dt);
    Backdrop.update(dt);

    // Anything solid the ship touches explodes (flying, falling or tumbling); the first hit while flying knocks it down.
    // Clouds are harmless but get sliced where the ship passes through.
    graceTimer = Math.max(0, graceTimer - dt);
    pullProgress = Math.max(0, pullProgress - PULL_DECAY * dt); // Bleeds away, so it has to be a real mash
    const playerBox = bounds(currentShape, playerToWorld);
    if (shipState !== 'wreck') Pickups.collect(playerBox);
    // Nothing touches a man under a canopy, and his box is the aeroplane's anyway, which is the wrong size
    if (shipState !== 'wreck' && shipState !== 'ejected' && graceTimer <= 0) { // Immune while grace holds
        let hitSomething = false;
        for (const list of [Landscape.objects, Scenery.objects]) {
            for (let i = list.length - 1; i >= 0; i--) {
                const o = list[i];
                if (!overlaps(playerBox, o.bounds(), 0.1)) continue;
                if (o.shape.name === "Cloud") { list.splice(i, 1, ...sliceCloud(o, playerBox)); continue; }
                if (!o.solid) continue; // e.g. a tree already toppling
                if (o.shape === Trunk || o.shape === Leaves) {
                    // Fell the whole tree (trunk + leaves share x and z), away from the ship
                    const dir = Math.sign(o.x - playerX) || 1;
                    for (const part of list) if (part.solid && part.x === o.x && part.z === o.z) part.topple(dir, 0.6); // A tree is knocked over rather than left to fall
                } else {
                    silenceEnemy(o);
                    explodeAircraft(o);
                    list.splice(i, 1);
                }
                hitSomething = true;
            }
        }
        // Cannon shells and missiles: a hit knocks the ship down like anything else
        // Missiles carry a proximity fuse (the hull is only a few centimetres thick, a direct hit is near impossible).
        // Whether it reaches us or we fly into it, the warhead goes off the same way it does when shot down.
        for (const [list, budget, fuse, smoke] of [[shells, 0.02, 0.1, 0], [missiles, 0.06, 0.5, 10]]) {
            for (let i = list.length - 1; i >= 0; i--) {
                if (!segmentHitsBox(list[i].prev, list[i], playerBox, fuse)) continue;
                const at = {x: list[i].x, y: list[i].y, z: list[i].z};
                explode({shape: ShellShape, ...at}, budget);
                if (smoke) smokeBurst(at, smoke);
                list.splice(i, 1);
                hitSomething = true;
            }
        }
        if (hitSomething) {
            playHitSound();
            if (shipState === 'flying') {
                playPlayerHitSound();
                shipState = 'falling';
                fallVy = 0;
            }
        }
    }
    // Ground contact: the hull digs in and starts dragging. It stops when its speed over the ground is gone,
    // which on a steep enough face is the same frame it touched.
    const HULL_R = 0.25;
    const groundHere = Terrain.groundAt(playerX, playerZ);
    if ((shipState === 'flying' || shipState === 'falling') && playerBox.minY <= groundHere) {
        playerY = groundHere + HULL_R; // Sit on the surface
        playBounceSound(1);            // The slap of first contact, before the grinding starts
        crawlSpeed = Math.max(1, worldSpeed(playerZ));
        crawlWobble = rand(-CRAWL_WOBBLE, CRAWL_WOBBLE);
        shipState = 'crawling';
    } else if (shipState === 'crawling' && throttle <= CRAWL_DONE) {
        playExplosionSound();
        // Green: this is the airframe coming apart, the same colour it was flying in, not a ball of flame.
        // The fire and smoke around it are emitted separately and go on burning either way.
        // The same pattern as anything else on the ground: part of the frame goes, the edges that went come
        // off as themselves, and the rest lies there and burns. The struts are thrown in world space, so one
        // that was a wingtip when the hull was rolled over leaves at the angle it was actually lying at.
        const broken = breakShape(currentShape, SHIP_EDGE_LOSS);
        wreckShape = broken ? broken.shape : currentShape;
        for (const [ea, eb] of broken ? broken.lost : []) {
            const wa = playerToWorld(currentShape.vertices[ea]), wb = playerToWorld(currentShape.vertices[eb]);
            addSpark({x: (wa.x + wb.x) / 2, y: (wa.y + wb.y) / 2, z: (wa.z + wb.z) / 2},
                     [0, Math.abs(wa.y - wb.y) / 2, 0],
                     [rand(-1.6, 1.6), rand(0.8, 2.6), rand(-1.6, 1.6)],
                     rand(0.6, 1.2), FOREGROUND, true, strut("Strut", wa, wb));
        }
        explode({shape: currentShape, x: playerX, y: playerY, z: playerZ}, 0.05, [FOREGROUND]); // Chips, on top of the struts
        shipState = 'wreck';
        wreckTimer = 0;
    }
    updateAlarm(shipState === 'falling' || shipState === 'crawling', dt);
    // Anything inbound and still closing gets a warning; once it has gone past, it is no longer a threat
    const inbound = shipState === 'flying' && graceTimer <= 0
        ? missiles.reduce((best, m) => m.z > playerZ ? Math.min(best, Math.hypot(m.x - playerX, m.y - playerY, m.z - playerZ)) : best, Infinity)
        : Infinity;
    updateMissileAlarm(inbound, dt);
    missileWarnFlash = Math.max(0, missileWarnFlash - dt);
    ejectLock = Math.max(0, ejectLock - dt);
    updateEngine(shipState === 'flying', throttle / THROTTLE_MAX);
    updateWind(shipState !== 'wreck', throttle / THROTTLE_MAX, now); // Still blowing while you fall, gone once you are down
    updateScrape(shipState === 'crawling', Math.min(1, throttle));      // Hull on the ground, for as long as it is moving
    // Burning for as long as there are flames to burn, and dying away with them rather than being cut off
    const ablaze = shipState === 'wreck' && !pilotOut && !wreckSink && wreckTimer < WRECK_FLAME_TIME;
    updateFire(ablaze, Math.max(0, 1 - wreckTimer / WRECK_FLAME_TIME), now, dt);
    if (shipState === 'wreck' && !pilotOut) { // A man under a canopy is not on fire
        wreckTimer += dt;
        const wreck = {x: playerX, y: Terrain.groundAt(playerX, playerZ), z: playerZ};
        // Down in a lake it goes under instead of burning: it settles, the fire goes out as the water
        // reaches it, and what is left is a patch of smoke over nothing.
        if (!Terrain.dry(playerX, playerZ)) {
            wreckSink += dt;
            playerY = Math.max(WATER_LEVEL - SINK_DEPTH, playerY - SINK_RATE * dt);
            cameraLocked = true; // Stays where the surface is rather than following it down
            // Still smoking while any of it is above the surface, and nothing once it is not
            if (playerY > WATER_LEVEL - 0.3 && wreckTimer < WRECK_SMOKE_TIME)
                emitPuffs(PYRE_SMOKE, wreck, dt, wreckSmokeClock);
        } else {
            // The same pyre a crashed aircraft leaves, and on the same clock as everything else that burns:
            // open flame for WRECK_FLAME_TIME, smoke for a good while after it, then nothing. It used to
            // burn for as long as you sat there, which is the one wreck you are guaranteed to be watching.
            if (wreckTimer < WRECK_FLAME_TIME) {
                emitPuffs(PYRE_FIRE, wreck, dt, wreckFireClock);
                emitEmbers(wreck, dt);
            }
            if (wreckTimer < WRECK_SMOKE_TIME) emitPuffs(PYRE_SMOKE, wreck, dt, wreckSmokeClock);
        }
    } else if (shipState === 'wreck') {
        wreckTimer += dt;
        if (pilotOut) pilotFade += dt;
        if (pilotOut && seatVy) { // Still coming down, now below the picture, until he is actually down
            playerY += seatVy * dt;
            // He has to stop somewhere. Without this he went on descending for as long as you watched, and
            // the altitude read-out counted him further and further below the ground he had already landed on.
            const g = Terrain.groundAt(playerX, playerZ);
            if (playerY <= g) { playerY = g; seatVy = 0; }
        }
    }
    const groundClearance = shipState === 'flying' ? playerBox.minY - groundHere : Infinity;

    // Icing: the higher you push, the faster it forms. Full coverage and the wings quit.
    const altitude = playerY - groundHere;
    if (shipState === 'flying' && altitude > ICE_START) {
        ice = Math.min(1, ice + Math.min(1, (altitude - ICE_START) / ICE_SPAN) * dt);
        if (ice >= 1) {
            ice = 0;
            shipState = 'falling'; // Recoverable exactly like being shot down: mash R before the ground
            fallVy = 0;
            playPlayerHitSound();
        }
    } else {
        ice = Math.max(0, ice - ICE_MELT * dt);
    }

    for (let i = bullets.length - 1; i >= 0; i--) {
        const bullet = bullets[i];
        bullet.update(dt);
        const j = Landscape.objects.findIndex(obj => !obj.downed && bullet.collidesWith(obj));
        if (j >= 0) {
            const hitObj = Landscape.objects[j];
            score += 10;
            playHitSound(hitObj, undefined, hitObj.shape);
            if (Math.random() < DOWN_CHANCE) {
                downDrone(hitObj); // Stays in the sky and goes down burning
            } else {
                silenceEnemy(hitObj);
                Landscape.objects.splice(j, 1);
                explodeAircraft(hitObj); // Debris alone reads as sparks; the smoke is what makes it a kill
            }
        }
        // Trees and ground installations burst into their own colours
        const k = Scenery.objects.findIndex(o => o.solid && bullet.collidesWith(o));
        if (k >= 0) destroyScenery(Scenery.objects[k]);
        // Aircraft crossing the sky: in range of your guns, they can be brought down like anything else
        const ci = Backdrop.craft.findIndex(c => !c.hit && bullet.collidesWith(c));
        if (ci >= 0) {
            Backdrop.strike(Backdrop.craft[ci]);
            score += 50; // A bigger prize than a drone, and a harder shot
        }

        // Missiles: both are small and fast, so the bullet gets a little blast radius rather than needing a pinpoint hit
        const mi = missiles.findIndex(m => segmentHitsBox(bullet.prev, bullet,
            {minX: m.x, maxX: m.x, minY: m.y, maxY: m.y, minZ: Math.min(m.z, m.prev.z), maxZ: Math.max(m.z, m.prev.z)}, 0.45));
        if (mi >= 0) {
            const [m] = missiles.splice(mi, 1);
            explode({shape: MissileShape, x: m.x, y: m.y, z: m.z}, 0.06); // Warhead goes off: debris...
            smokeBurst(m, 10);                                            // ...and a cloud of smoke
            score += 25; // Harder than a cube, worth more
            playHitSound(m, undefined, MissileShape);
        }
        const hitGround = bullet.y <= Terrain.groundAt(bullet.x, bullet.z);
        if (hitGround) { // Kick up whatever is there: earth on land, water in a lake
            const wet = !Terrain.dry(bullet.x, bullet.z);
            for (let k = 0; k < (wet ? 9 : 6); k++)
                addSpark(bullet, wet ? [0.025, 0.045, 0.025] : [0.03, 0.03, 0.03],
                    [rand(-1, 1) * (wet ? 1.4 : 1), rand(1, 2.5) * (wet ? 1.7 : 1), rand(-1, 1) * (wet ? 1.4 : 1)],
                    wet ? rand(0.5, 0.9) : rand(0.3, 0.6),
                    wet ? SPLASH_COLORS[k % SPLASH_COLORS.length] : "#8B5A2B", false);
        }
        if (j >= 0 || k >= 0 || ci >= 0 || mi >= 0 || hitGround || bullet.shouldDestroy()) bullets.splice(i, 1);
    }
    Landscape.cull();
    Scenery.cull();
    updateSparks(dt);
    updateArcs(dt);
    updatePuffs(dt);

    // See-through while under a reprieve, and blinking with it: fast while nothing can touch you, slower once
    // only the ground guns have lost you. It never blinks out completely, so the ship stays flyable.
    let shipAlpha = 1;
    if (graceTimer > 0) {
        const hz = graceTimer < 1 ? GRACE_BLINK_HZ : GROUND_BLINK_HZ; // Quickens in the last second: about to lapse
        const lit = Math.floor(now / 1000 * hz * 2) % 2 === 0;
        shipAlpha = GRACE_ALPHA * (lit ? 1 : BLINK_DIM);
    }
    // Out of the aeroplane you are a seat, and a canopy once it has opened
    const inSeat = shipState === 'ejected' || pilotOut;
    // He fades out as he drops away below where the camera stopped, rather than winking out or sinking
    // through the hill he is coming down behind.
    const gone = pilotOut ? Math.max(0, 1 - pilotFade / EJECT_FADE)
        : wreckSink ? Math.max(0, 1 - wreckSink / SINK_FADE) : 1; // Fading out as the water closes over it
    // Down and burning, what is drawn is whatever is left of the frame rather than nothing at all
    const body = inSeat ? SeatShape : shipState === 'wreck' ? wreckShape : currentShape;
    const ship = !body || gone <= 0 ? []
        : [{shape: body, x: playerX, y: playerY, z: playerZ,
            color: FOREGROUND, toWorld: playerToWorld, alpha: shipAlpha * gone}];
    if (ship.length && inSeat && chuteTimer >= EJECT_CHUTE)
        ship.push({shape: PilotChute, x: playerX, y: playerY + 0.9, z: playerZ, color: "#E8E8E8", alpha: gone});
    const bulletItems = bullets.map(b => ({shape: BulletShape, x: b.x, y: b.y, z: b.z, color: "#FFFFFF"}));
    // Shells read as glowing tracers: a streak for crossing shots, a minimum-size marker for ones aimed at you
    const shellItems = shells.map(sh => ({x: sh.x, y: sh.y, z: sh.z, draw: () => { drawStreak(sh.prev, sh, "#FFC040"); drawTracerDot(sh, "#FFE060"); }}));
    // What the water looks for. Everything standing or flying, less the trees and clouds, which are most of
    // the scenery by count and worth nothing as reflections.
    mirrorSubjects = [...Scenery.objects.filter(o => o.solid || o.burn !== undefined),
                      ...Landscape.objects, ...ship];
    renderAll([...Terrain.strips(), ...Backdrop.items(), ...Scenery.objects, ...Landscape.objects, ...puffs, ...sparks, ...arcItems(), ...bulletItems, ...shellItems, ...missiles.map(m => missileItem(m)), ...playerMissiles.map(m => missileItem(m, "#80FF80")), ...Pickups.items(), ...Launchers.gateItems(), ...searchlightItems(), ...ship]);
    drawCrosshair();
    drawThreatRings(shipState === 'flying' && graceTimer <= 0);
    drawShipIce(ice);     // On the airframe...
    Frost.draw(ice, now); // ...and on the glass, which goes over everything

    const lock = PlayerMissiles.pickTarget();
    ctx.fillStyle = FOREGROUND;
    ctx.font = '12px monospace';

    // One lamp per alarm, each with the legend that names it
    // Never below nought: you cannot be under the ground, and anything that puts you there -- settling into
    // a lake, a hull clamped to a slope -- was reading as a height the gauge then counted down from.
    const alt = Math.max(0, playerY - groundHere);
    drawPanel([
        {text: 'PULL UP', on: shipState === 'flying' && alt < GROUND_WARN, color: PANEL.RED},
        {text: 'MISSILE', on: missileWarnFlash > 0, color: PANEL.RED},
        {text: 'FALLING', on: shipState === 'falling' || shipState === 'crawling', color: PANEL.AMBER},
        {text: 'GUNS', on: gunAmmo < BURST_SIZE, color: PANEL.AMBER},
        {text: 'LOCK', on: !!lock && missileAmmo > 0, color: PANEL.GREEN},
        {text: 'TARGET', on: Scenery.objects.some(o => o.critical), color: PANEL.AMBER},
        {text: 'ICE', on: ice > 0, color: PANEL.RED},
        {text: 'IMMUNE', on: graceTimer > 0, color: PANEL.GREEN},
    ], alt);
    ctx.fillStyle = FOREGROUND;

    let y = PANEL.y + PANEL.h + 18;
    const line = (txt) => { ctx.fillText(txt, 10, y); y += 15; };
    if (showKeys) {
        line('WASD  move          Arrows  look around     Q-E  roll            Shift-B  throttle / brake');
        line('Space  guns         F  missile              WW / SS  break up, down      AA / DD  break aside');
        line('R  pull up          P  pause                H  keys              I  debug              Esc  title');
        // Built from the list itself, so adding an airframe cannot leave the help saying otherwise
        line('Aircraft:  ' + currentShape.name);
    }
    if (showDebug) { // Everything that is only useful when you are working on the thing
        line(`Shape ${currentShape.name} | enemies ${Landscape.objects.length} | scenery ${Scenery.objects.length} | aircraft ${Backdrop.craft.length}`);
        line(`Bullets ${bullets.length}/${MAX_BULLETS} | missiles out ${playerMissiles.length}/${MAX_PLAYER_MISSILES} | shells ${shells.length} | puffs ${puffs.length} | sparks ${sparks.length}`);
        line(`Camera X=${cameraX.toFixed(2)} Y=${cameraY.toFixed(2)} | Player X=${playerX.toFixed(2)} Y=${playerY.toFixed(2)} | camera distance ${playerZ.toFixed(2)}`);
        const w = windAt(last / 1000);
        line(`Terrain rows ${Terrain.rows.length} | spawn distance ${Landscape.maxSpawnZ.toFixed(0)} | grace ${graceTimer.toFixed(1)} | seed ${TERRAIN_SEED}`);
        line(`Wind ${Math.hypot(w.x, w.z).toFixed(2)} units/s from ${((Math.atan2(w.z, w.x) * 57.3 + 360) % 360).toFixed(0)} deg | puffs drifting ${puffs.filter(p => p.drift).length}/${puffs.length}`);
        Debug.update(currentShape); // Vertex read-out under the mouse
    }
    if (!showKeys && !showDebug) ctx.fillText('H  keys    I  debug', 10, game.height - 12);
    if (shipState === 'ejected') { // Once down, the restart prompt has the floor
        ctx.font = 'bold 22px monospace';
        const msg = chuteTimer >= EJECT_CHUTE ? 'CANOPY  OUT' : 'EJECT';
        ctx.fillStyle = PANEL.AMBER;
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.62);
        ctx.fillStyle = FOREGROUND;
        ctx.font = '12px monospace';
    }
    if (shipState === 'falling') {
        ctx.font = 'bold 22px monospace';
        const msg = recoveryCharges > 0 ? 'MASH  R  TO  PULL  UP' : 'NO  RECOVERY  LEFT';
        ctx.fillStyle = recoveryCharges > 0 ? FOREGROUND : "#FF4040";
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.62);
        if (recoveryCharges > 0) { // Progress bar: it drains, so keep hammering
            const w = 300, x = game.width / 2 - w / 2, y = game.height * 0.65;
            ctx.strokeStyle = FOREGROUND;
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, w, 14);
            ctx.fillRect(x, y, w * Math.min(1, pullProgress), 14);
        }
        ctx.fillStyle = FOREGROUND;
        ctx.font = '12px monospace';
    }
    antennaDownTimer = Math.max(0, antennaDownTimer - dt);
    const mast = Scenery.objects.find(o => o.critical);
    if (antennaDownTimer > 0) {
        ctx.font = 'bold 20px monospace';
        const msg = `RELAY DESTROYED  +${ANTENNA_SCORE}`;
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.26);
        ctx.font = '12px monospace';
    } else if (mast) {
        ctx.fillStyle = "#FFD060";
        ctx.font = 'bold 16px monospace';
        const msg = `PRIMARY TARGET  ${(mast.z - playerZ).toFixed(0)}`;
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.26);
        ctx.fillStyle = FOREGROUND;
        ctx.font = '12px monospace';
    }
    if (graceTimer > 0) {
        ctx.font = 'bold 20px monospace';
        const msg = `${graceLabel}  ${graceTimer.toFixed(1)}`;
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.3);
        ctx.font = '12px monospace';
    }

    // Once you are out of the aeroplane the run is over whether or not the descent has finished, so the
    // prompt belongs to the whole of it rather than only to the part after he comes to rest.
    const over = shipState === 'ejected' || pilotOut ? 'AIRCRAFT  LOST'
        : shipState === 'wreck' && wreckTimer >= WRECK_PROMPT ? 'CRASHED' : null;
    if (over) {
        const waiting = ejectLock > 0;
        ctx.fillStyle = waiting ? PANEL.AMBER : FOREGROUND;
        ctx.font = 'bold 28px monospace';
        const msg = waiting ? `${over}  -  ${Math.ceil(ejectLock)}` : `${over}  -  press any key to continue`;
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.4);
    }

    if (ice > 0 && shipState === 'flying') { // Say why the canopy is going white
        ctx.fillStyle = "#CFE8FF";
        ctx.font = 'bold 22px monospace';
        const msg = `ICING  ${(ice * 100).toFixed(0)}%  -  DESCEND`;
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.34);
        ctx.fillStyle = FOREGROUND;
        ctx.font = '12px monospace';
    }

    if (missileWarnFlash > 0) { // Warbling alert: something is flying at you
        ctx.fillStyle = "#FFC040";
        ctx.font = 'bold 24px monospace';
        const msg = `MISSILE INBOUND  ${inbound.toFixed(0)}`;
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.70);
        ctx.fillStyle = FOREGROUND;
        ctx.font = '12px monospace';
    }

    // Ground proximity: blink PULL UP and beep on each blink, faster the lower we get (0.6s half-period at the
    // threshold -> 0.1s at the ground). Phase accumulates so a change in height changes the rate, not the phase.
    if (groundClearance < GROUND_WARN) {
        warnPhase += dt / (0.1 + 0.5 * Math.max(0, groundClearance / GROUND_WARN));
    } else {
        warnPhase = 0;
    }
    const blink = groundClearance < GROUND_WARN && Math.floor(warnPhase) % 2 === 0;
    if (blink && !warnBlink) playWarnSound(1 - Math.max(0, groundClearance) / GROUND_WARN);
    warnBlink = blink;
    if (blink) {
        ctx.fillStyle = "#FF4040";
        ctx.font = 'bold 28px monospace';
        const msg = 'PULL UP  -  GROUND';
        ctx.fillText(msg, game.width / 2 - ctx.measureText(msg).width / 2, game.height * 0.78);
    }

    rafId = requestAnimationFrame(frame);
}

// Drawn without the perspective divide, which the rest of the game cannot do without and this cannot do
// with. How much an object is distorted by perspective depends only on how much of the frame it fills, and
// nothing else -- pushing the model back and scaling it up to compensate leaves the ratio exactly where it
// was. At a third of the screen width the near wing sat at depth 1.05 and the far one at 1.95, so one was
// almost twice the other and they traded places twice a turn, which reads as the airframe flexing rather
// than as it turning. Either the preview gets small or it loses the divide; for a shape you are being
// asked to choose between, a true one that turns is worth more than a dramatic one.
const PREVIEW_SCALE = 270;  // Pixels to a world unit
const PREVIEW_Y = 0.40;     // Where down the screen its centre sits
const PREVIEW_TILT = 0.30;  // Looking down on it a little, so the planform is readable as well as the profile
const PREVIEW_SPIN = 0.7;   // Radians a second
function drawPreview(a) {
    const cy = Math.cos(a), sy = Math.sin(a), cp = Math.cos(PREVIEW_TILT), sp = Math.sin(PREVIEW_TILT);
    ctx.fillStyle = ctx.strokeStyle = FOREGROUND;
    const pts = currentShape.vertices.map(v => {
        const x = v.x * cy - v.z * sy, zy = v.x * sy + v.z * cy;
        return {x: game.width / 2 + x * PREVIEW_SCALE,
                y: game.height * PREVIEW_Y - (v.y * cp - zy * sp) * PREVIEW_SCALE};
    });
    for (const p of pts) point(p);
    for (const [i, j] of currentShape.edges) line(pts[i], pts[j]);
}

// The opening screen. It runs its own frame loop rather than being painted once, because the aircraft on it
// turns; the loop also means a change of selection shows up without anything having to redraw by hand.
let readyRaf = 0;
function drawReady() {
    cancelAnimationFrame(readyRaf); // Called again from resume() while already looping: keep one loop, not two
    if (started) return;
    clear();
    Stars.draw();
    drawHorizon();
    Mountains.draw();
    lineW = LINE_MAX; // The backdrop leaves it wherever its own distance put it
    drawPreview(performance.now() / 1000 * PREVIEW_SPIN);
    ctx.fillStyle = FOREGROUND;
    const centre = (txt, font, y) => { ctx.font = font; ctx.fillText(txt, game.width / 2 - ctx.measureText(txt).width / 2, y); };
    centre('AERIAL  INCURSION', 'bold 46px monospace', game.height * 0.17);
    centre(currentShape.name.toUpperCase(), 'bold 26px monospace', game.height * 0.62);
    ctx.fillStyle = PANEL.TEXT;
    centre(SHIP_SHAPES.map((sh, i) => `${i + 1} ${sh.name}`).join('    ') + '  to pick your aircraft', '13px monospace', game.height * 0.66);
    ctx.fillStyle = FOREGROUND;
    centre('PRESS  ANY  OTHER  KEY  TO  START', 'bold 20px monospace', game.height * 0.74);
    ctx.fillStyle = PANEL.TEXT;
    centre('WASD move   Arrows look around   Q-E roll   Shift-B throttle   WW/SS/AA/DD break', '13px monospace', game.height * 0.82);
    centre('Space guns   F missile   R pull up   P pause   H keys   I debug   Esc back here', '13px monospace', game.height * 0.85);
    readyRaf = requestAnimationFrame(drawReady);
}

function startGame() {
    started = true;
    cancelAnimationFrame(readyRaf);
    getAudioContext(); // Created here, inside the gesture, which is the only time a browser will allow it
    // The first run used to begin on the bare initial values, which put the ship at a fixed height whatever
    // was underneath it. With peaks on the map that meant starting inside one.
    restartGame();
    paused = false;
    pausedByKey = false;
    last = performance.now();
    rafId = requestAnimationFrame(frame);
}

function toTitle() {
    cancelAnimationFrame(rafId);
    started = false;
    paused = false;
    pausedByKey = false;
    updateEngine(false, 0);
    updateWind(false, 0, 0);
    // Suspended for the same reason pause() does it: muting the sustained voices alone would leave an
    // explosion already scheduled to go off playing over the opening screen.
    if (audioContext) audioContext.suspend().catch(() => {});
    for (const k in keys) delete keys[k]; // Whatever was held on the way out must not still be held on the way back in
    levelView(); // Or the skyline on the opening screen is still wherever the last turn left it
    drawReady();
}

function pause() {
    if (!started) { cancelAnimationFrame(readyRaf); return; } // Not begun: just stop the preview turning
    paused = true;
    updateEngine(false, 0);
    updateWind(false, 0, 0);
    // Suspending the context stops everything, including sounds already scheduled to play later. Muting the
    // sustained voices alone would leave explosions and flybys running on over a paused screen.
    if (audioContext) audioContext.suspend().catch(() => {});
    cancelAnimationFrame(rafId);
    ctx.font = '24px monospace';
    ctx.fillStyle = FOREGROUND;
    const w = ctx.measureText('PAUSED').width;
    ctx.fillText('PAUSED', game.width / 2 - w / 2, game.height / 2);
    ctx.font = '12px monospace';
    ctx.fillText('press P to resume', game.width / 2 - w / 2, game.height / 2 + 20);
}

function resume(fromFocus) {
    if (!started) { drawReady(); return; } // Still waiting to begin: just put the invitation back up
    if (!paused || (fromFocus && pausedByKey)) return;
    paused = false;
    if (audioContext) audioContext.resume().catch(() => {});
    last = performance.now();
    rafId = requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => document.hidden ? pause() : resume(true));
window.addEventListener('blur', () => pause());
window.addEventListener('focus', () => resume(true));
// A click counts as the opening gesture too, for anyone who reaches for the mouse rather than the keyboard
game.addEventListener('pointerdown', () => { if (!started) startGame(); });

// Self-check: fails loudly in the console if edge dedup or swept collision breaks
console.assert(Cube.edges.length === 12 && Cuboid.edges.length === 12 && BulletShape.edges.length === 12, 'cube edge dedup');
console.assert(Pyramid.edges.length === 8 && Leaves.edges.length === 8, 'pyramid edge dedup');
// Every flyable shape must carry the nose vertex the gun, crosshair and missile all fire from
console.assert(SHIP_SHAPES.every(sh => sh.vertices.some(v => v.x === 0 && v.y === 0 && v.z === NOSE_Z)),
               'every ship shape has a vertex at the muzzle');
{
    const r = Terrain.rows[3];
    console.assert(Terrain.groundAt(1.5, r.z) === Terrain.heightAt(1.5, r.phase), 'terrain lookup on a row uses that row\'s phase');
    const probe = [];
    for (let x = -100; x <= 100; x += 7) for (let z = 1; z <= 150; z += 11) probe.push(Terrain.groundAt(x, z));
    // The floor is the water line now, not the plain: basins dip below GROUND_Y and are clamped there.
    console.assert(probe.every(h => h >= WATER_LEVEL - 1e-9 && h <= GROUND_Y + TERRAIN_MAX + 1e-9), 'terrain stays within [water line, base + TERRAIN_MAX] everywhere');
    console.assert(probe.some(h => h <= WATER_LEVEL + 1e-9), 'and some of it is low enough to hold water');
}
console.assert(Math.abs(bounds(Cuboid, v => v).maxX - 0.4) < 1e-9 && Math.abs(bounds(Leaves, v => v).maxY - 0.9) < 1e-9, 'shape extents');
// Tilt signs: +yaw turns the nose left (-x), -pitch lifts the nose (+y), +roll lifts the right wing (left bank)
console.assert(rotate_xz({x: 0, y: 0, z: 1}, MAX_YAW).x < 0 && rotate_yz({x: 0, y: 0, z: 1}, -MAX_PITCH).y > 0 &&
               rotate_xy({x: 1, y: 0, z: 0}, MAX_ROLL).y > 0, 'tilt signs');
{
    const obj = new ObjectInstance(Cube, 0, 0, 3.0, "#FFF");
    obj.update(0.1); // Cube moves z=3.0 -> ~2.37 (speed 6.3 at z=3); current box is ~[2.12, 2.62]
    const b = new Bullet({x: 0, y: 0, z: 1.0}, {x: 0, y: 0, z: 1});
    b.update(0.12);  // Bullet moves z=1.0 -> 2.8: past the box, a point check would miss
    console.assert(b.collidesWith(obj), 'swept bullet collision');
    console.assert(!new Bullet({x: 1, y: 0, z: 1.0}, {x: 0, y: 0, z: 1}).collidesWith(obj), 'bullet misses off-axis');
    const diag = new Bullet({x: -1, y: 0, z: 1.0}, {x: Math.SQRT1_2, y: 0, z: Math.SQRT1_2});
    diag.update(0.15); // Diagonal segment clips the box corner region
    console.assert(diag.collidesWith(obj), 'diagonal swept bullet collision');
    // Forced to the debris path: this checks what a ground burst leaves, and the cube is in mid-air
    explode(new ObjectInstance(Cube, 0, 0, SHIP_BASE_Z + 1, "#FFF"), undefined, SPARK_COLORS, false);
    const vol = sparks.reduce((sum, s) => sum + 8 * s.shape.vertices[0].x * s.shape.vertices[0].y * s.shape.vertices[0].z, 0);
    console.assert(sparks.length > 0 && vol <= 0.125 + 1e-9 && sparks.every(s => s.hy >= SPARK_MIN - 1e-9), 'spark volume budget and min size');
    updateSparks(1.0);
    console.assert(sparks.every(s => s.big), 'small and medium sparks expire, debris stays');
    sparks.length = 0;
}

drawReady();
