// The drawings. Each function returns a piece of SVG, with no styles inside,
// because the page's security policy refuses those. Figures stand on (0, 0).
const INK = '#1a2343';
const SKIN = { ana: '#b9784f', leo: '#8d5638', thief: '#efc3a0', guard: '#dca27c' };
const RED = '#d93a2b';
const GREEN = '#1c8a58';
const YELLOW = '#ffc52e';
const ink = (width = 3.2, colour = INK) => `stroke="${colour}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"`;
const line = ink();

/** Puts a figure somewhere. A negative `size` turns it to the other side. */
export const at = (x, y, figure, size = 1) => `<g transform="translate(${x} ${y}) scale(${size} ${Math.abs(size)})">${figure}</g>`;

/** A limb: a thick line in the colour of the cloth with ink around it. */
const limb = (d, colour, width = 13) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${width + 6}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const hand = (x, y, skin) => `<path d="M${x - 7} ${y}c0-6 4-8 8-8s7 4 7 8-3 8-8 8-7-3-7-8z" fill="${skin}" ${line}/>`;
const shoe = (x, colour = INK) => `<path d="M${x - 8} 0c-2-9 3-12 9-11 4 4 13 4 15 11z" fill="${colour}" ${line}/>`;

/** A head that looks to the right. */
const head = (skin) => `<path d="M-17-158c-2-20 31-25 35-4l1 6 7 8c1 3-3 4-6 4 1 11-6 17-16 17-14 0-20-14-21-31z" fill="${skin}" ${line}/>`;
const face = (mouth = 'M8-138q5 3 9-1') => `<path d="M9-156v4" ${ink(4.5)}/><path d="${mouth}" fill="none" ${ink(2.6)}/>`;
const ear = (skin) => `<path d="M-9-152c-6-3-8 2-6 6s6 4 7 1" fill="${skin}" ${ink(2.6)}/>`;

export const bag = (label, colour = YELLOW, size = 15) => `<path d="M-9-44c-4-7-7-9-5-12 4 2 6 0 9-1 4 2 7 2 10 0 3 2 6 2 9 1 1 4-3 6-5 12 14 9 28 24 23 38-2 5-6 6-12 6h-40c-7 0-10-2-12-7-4-13 9-28 23-37z" fill="${colour}" ${line}/><path d="M-10-43q10 5 20 0" fill="none" ${line}/>${label ? `<text y="-13" text-anchor="middle" font-size="${size}" font-weight="800" fill="${INK}">${label}</text>` : ''}`;
export const key = (colour = YELLOW) => `<path d="M7-4h27v10h-6v-5h-4v5h-6v-5H7" fill="${colour}" ${line}/><path d="M9-1c0 7-5 11-11 11s-11-5-11-11 5-11 11-11S9-8 9-1zM2-1c0-3-2-4-4-4s-4 1-4 4 2 4 4 4 4-1 4-4z" fill="${colour}" fill-rule="evenodd" ${line}/>`;
const coin = (x, y) => `<path d="M${x - 8} ${y}c0-5 3-8 8-8s8 3 8 8-3 8-8 8-8-3-8-8z" fill="${YELLOW}" ${ink(2.6)}/><path d="M${x} ${y - 3}v6" ${ink(2.4)}/>`;

export const ana = (carries = '') => `
  ${limb('M-9-40v30', SKIN.ana, 8)}${limb('M9-40v30', SKIN.ana, 8)}${shoe(-11, RED)}${shoe(7, RED)}
  <path d="M-29-166c-9-2-13 6-9 13s14 6 17-1" fill="${INK}" ${line}/>
  <path d="M-15-126c-5 28-17 60-22 88 22 9 50 9 69 0-3-30-12-60-18-88-9-6-20-6-29 0z" fill="${GREEN}" ${line}/>
  <path d="M-31-60q30 9 58 0M-34-49q32 10 64 0" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
  ${head(SKIN.ana)}
  <path d="M-19-146c-11-24 2-45 23-43 14 1 19 9 17 18-10 3-20 1-25-3-1 11-4 16-7 17-3-2-7-1-7 3s1 8-1 8z" fill="${INK}" ${line}/>
  ${face()}<path d="M-13-143v5" ${ink(5, YELLOW)}/>
  ${carries}
  ${limb('M-3-114q9 18 33 11', GREEN, 11)}${hand(36, -103, SKIN.ana)}`;

export const leo = () => `
  ${limb('M-9-60l-3 50', '#3d5aa8', 12)}${limb('M9-60l3 50', '#3d5aa8', 12)}${shoe(-13)}${shoe(11)}
  ${limb('M-10-114q-20 12-26-12', '#f08a4b', 11)}${hand(-37, -131, SKIN.leo)}
  <path d="M-20-120c-4 22-5 42-4 64 15 5 32 5 47 0 2-22 1-44-4-64-11-9-27-9-39 0z" fill="#f08a4b" ${line}/>
  <path d="M-23-94q23 8 45 0M-24-82q24 8 47 0" fill="none" stroke="#fff" stroke-width="4"/>
  ${head(SKIN.leo)}${ear(SKIN.leo)}
  <path d="M-19-153c-9-16-1-36 16-36 12-5 27 2 24 17-9 5-19 4-25 1-2 6-3 10-6 14-3 0-5 1-9 4z" fill="${INK}" ${line}/>
  ${face('M6-141q5 8 12 0')}
  ${limb('M8-114q16 10 27-14', '#f08a4b', 11)}${hand(36, -134, SKIN.leo)}`;

/** `mood` is 'sly' or 'caught'. */
export const thief = (mood = 'sly', carries = '', holds = '') => `
  ${carries}
  ${limb('M-7-58l-9 46', INK, 12)}${limb('M9-58l11 46', INK, 12)}${shoe(-18, '#5a6384')}${shoe(20, '#5a6384')}
  <path d="M-19-119c-6 22-7 42-6 65 15 6 34 6 49 0 1-24 0-45-5-65-11-9-27-9-38 0z" fill="#fff" ${line}/>
  <path d="M-22-106q22 8 44 0l2 12q-24 8-48 0zM-25-82q25 8 49 0v12q-25 8-49 0z" fill="${RED}"/>
  <path d="M-19-119c-6 22-7 42-6 65 15 6 34 6 49 0 1-24 0-45-5-65-11-9-27-9-38 0z" fill="none" ${line}/>
  ${head(SKIN.thief)}
  <path d="M-18-163q18 5 38-1l1 11q-5 4-10 1-5-5-11 0-9 3-17 0z" fill="${INK}" ${line}/>
  <path d="M-10-157h1M10-158h1" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
  <path d="M-21-162c-4-18 6-29 20-29 16 0 24 11 22 26-14 6-28 6-42 3z" fill="${RED}" ${line}/><path d="M-21-163q20 7 43-1" fill="none" ${ink(6)}/>
  ${mood === 'sly' ? `<path d="M3-139q9 5 14-3" fill="none" ${ink(2.6)}/>` : `<path d="M8-138c0-5 8-5 8 0s-8 5-8 0z" fill="${INK}"/>`}
  ${holds}`;
const thiefArm = (d, x, y) => `${limb(d, RED, 11)}${hand(x, y, SKIN.thief)}`;

/** The one in the yellow coat is Drawbridge. */
export const guard = (holds = '') => `
  ${limb('M-9-44v32', INK, 12)}${limb('M9-44v32', INK, 12)}${shoe(-11, '#5a6384')}${shoe(9, '#5a6384')}
  <path d="M-20-122c-5 28-9 56-11 84 20 7 42 7 62 0-2-29-6-57-12-84-12-8-28-8-39 0z" fill="${YELLOW}" ${line}/>
  <path d="M6-124q3 44 3 88M-28-66q28 9 57 0" fill="none" ${line}/><path d="M15-108v1M17-92v1M18-50v1" ${ink(6)}/>
  ${head(SKIN.guard)}${ear(SKIN.guard)}
  <path d="M-16-146c-4-4-5-9-5-16h11c0 6-1 10-3 13z" fill="#8a4b2a" ${ink(2.6)}/>
  ${face('M8-138h8')}<path d="M5-163l9 2" ${ink(2.6)}/>
  <path d="M-24-166c-7-15 2-27 20-27 20 0 32 8 28 20-3 4-5 6-5 8-14 3-30 3-43-1z" fill="${INK}" ${line}/><path d="M-5-166c12-4 28-3 36 3-9 4-23 5-34 2z" fill="#5a6384" ${line}/><path d="M6-180c0-4 7-4 7 0s-7 5-7 0z" fill="${YELLOW}"/>
  ${holds}`;
const palm = (x, y) => `<path d="M${x - 7} ${y + 9}c-5-7-4-15-2-22 1-4 5-3 5 0l1-9c1-4 5-4 5 0l1-2c1-4 6-3 6 1v4c1-4 5-3 5 1-1 10 0 19-6 27z" fill="${SKIN.guard}" ${ink(2.8)}/>`;
const book = `<path d="M-17-46l34-4 5 42-34 5z" fill="#fff" ${line}/><path d="M-11-37l20-2M-10-28l22-2M-9-19l14-2" ${ink(2.4)}/><path d="M-5-51l9-1 1 7-9 1z" fill="#5a6384" ${ink(2.4)}/>`;
const guardLeftArm = `${limb('M-9-112q-20 22-9 42', YELLOW, 11)}`;

/** `locks` is one or two. An open safe is an empty one. */
export const safe = ({ locks = 1, open = false, full = false } = {}) => `
  <path d="M-58 0v-12h20V0zM38 0v-12h20V0z" fill="${INK}" ${line}/>
  <path d="M-70-142q0-8 8-8H62q8 0 8 8v124q0 8-8 8H-62q-8 0-8-8z" fill="#5b7fc7" ${line}/>
  <path d="M-58-138H58v116H-58z" fill="${open ? '#131a36' : '#7fa0dd'}" ${line}/>
  ${open ? `<path d="M-58-80H58" stroke="#5b7fc7" stroke-width="5"/>${full ? '' : `${coin(-34, -31)}`}
  <path d="M58-138l46 14v98l-46 4z" fill="#7fa0dd" ${line}/><path d="M76-86c0-8 14-8 14 2s-14 10-14-2z" fill="#fff" ${line}/>`
    : `<path d="M-50-124v18M-50-54v18" ${ink(7)}/>
  ${Array.from({ length: locks }, (_, i) => {
    const x = locks === 1 ? 6 : -16 + i * 44;
    return `<path d="M${x - 17}-82c0-11 7-18 17-18s17 7 17 18-7 18-17 18-17-7-17-18z" fill="${i ? YELLOW : '#fff'}" ${line}/><path d="M${x}-88c-5 0-5 7-2 8l-2 9h8l-2-9c3-1 3-8-2-8z" fill="${INK}"/>`;
  }).join('')}`}`;

const bubble = (x, y, w, h, tail, lines, size = 20) => `<path d="M${x + 12} ${y}h${w - 24}q12 0 12 12v${h - 24}q0 12-12 12h${-(w - 24 - tail[0] - 18)}l${tail[1]} ${tail[2]} ${-tail[1] - 18} ${-tail[2]}h${-tail[0]}q-12 0-12-12v${-(h - 24)}q0-12 12-12z" fill="#fff" ${line}/>${lines.map((one, i) => `<text x="${x + w / 2}" y="${y + size + 7 + i * size * 1.2}" text-anchor="middle" font-size="${size}" font-weight="700" fill="${INK}">${one}</text>`).join('')}`;

const house = (x, y, w, h, wall, roof, windows) => `<path d="M${x} ${y}v${-h}h${w}v${h}z" fill="${wall}" ${line}/><path d="M${x - 5} ${y - h}l${w / 2 + 5} ${-w * 0.55} ${w / 2 + 5} ${w * 0.55}z" fill="${roof}" ${line}/>${windows.map(([a, b]) => `<path d="M${x + a} ${y - b}h9v13h-9z" fill="${INK}"/>`).join('')}`;
const sign = (x, y, lines, w) => `<path d="M${x} ${y}v-46" ${ink(6)}/><path d="M${x - w / 2} ${y - 92}l${w}-3 1 ${46} ${-w - 2} 3z" fill="#fff" ${line}/>${lines.map((one, i) => `<text x="${x}" y="${y - 73 + i * 18}" text-anchor="middle" font-size="17" font-weight="700" fill="${INK}">${one}</text>`).join('')}`;

const picture = (w, h, title, inside) => `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${title}">${inside}</svg>`;

const cloud = (x, y, size = 1) => `<path transform="translate(${x} ${y}) scale(${size})" d="M-62 0c-16 0-18-22 0-24 2-20 30-26 40-10 14-16 42-6 40 12 24-4 30 22 8 22z" fill="#fff"/>`;

/** The pictures of the first page. */
export const story = {
  // A narrow screen shows only the middle, so the bridge and the guard stand there.
  river: `<svg viewBox="0 0 1600 380" preserveAspectRatio="xMidYMax slice" role="img" aria-label="A bag of 250 coins crosses a bridge. A guard in a yellow coat stops it, checks that it was paid in, and opens the barrier.">
    ${cloud(330, 150, 0.8)}${cloud(1120, 158, 0.7)}
    <path d="M0 262c150-70 300-58 430-22s240 30 380-8 300-46 430-14 260 30 360-16v178H0z" fill="#b5dbe9"/>
    <path d="M0 318h1600v62H0z" fill="#3f8fd2"/><path d="M600 340h54M704 358h40M800 338h62M930 360h34M1000 342h44" ${ink(3.5, '#fff')}/>
    ${house(70, 288, 62, 92, '#fff', RED, [[14, 74], [38, 74], [14, 40], [38, 40]])}${house(150, 288, 50, 62, '#f7c8b8', INK, [[20, 44]])}${house(226, 288, 58, 78, '#fff', '#3d5aa8', [[12, 60], [36, 60]])}
    ${house(1310, 288, 54, 66, '#fff', '#3d5aa8', [[21, 48]])}${house(1386, 288, 64, 98, '#bfe0d0', INK, [[14, 80], [40, 80], [14, 46], [40, 46]])}${house(1476, 288, 52, 70, '#fff', RED, [[21, 50]])}
    <path d="M-10 288c180-10 380-8 560-2 16 22 12 60 20 100H-10z" fill="#7dbb5c" ${line}/><path d="M1610 288c-180-10-380-8-560-2-16 22-12 60-20 100h580z" fill="#e7b04a" ${line}/>
    <path d="M640 296h30v90h-30zM930 296h30v90h-30z" fill="#8d97b8" ${line}/>
    <path d="M540 284h520v19H540z" fill="${INK}" ${line}/>
    ${at(452, 312, ana(), 0.86)}${at(1216, 312, leo(), -0.86)}
    ${at(905, 283, guard(`${guardLeftArm}${at(-2, -52, book, 1.05)}${hand(-16, -66, SKIN.guard)}`), -0.86)}
    <g class="paid-in"><g transform="translate(-59 72)"><path d="M886 78c0-14 9-22 21-22s21 8 21 22-9 21-21 21-21-7-21-21z" fill="${GREEN}" ${line}/><path d="M897 78l7 8 13-15" fill="none" ${ink(5, '#fff')}/></g></g>
    <g class="parcel"><g transform="translate(0 283) scale(.86)">${bag('250', YELLOW, 18)}</g></g>
    <path d="M662 284v-96h136v96z" fill="#fff" ${line}/><path d="M646 190l84-54 84 54z" fill="#3d5aa8" ${line}/>
    <text x="730" y="180" text-anchor="middle" font-size="18" font-weight="800" fill="#fff">Bridge</text>${at(730, 283, safe({ locks: 2 }), 0.52)}
    <path d="M976 284v-54" ${ink(9)}/><g class="boom"><path d="M976 238h-92" ${ink(15)}/><path d="M976 238h-92" ${ink(9, '#fff')}/><path d="M970 238h-84" stroke="${RED}" stroke-width="9" stroke-dasharray="14 13"/></g>
  </svg>`,

  printing: picture(520, 400, 'A thief turns the handle of a machine, and new coins fall out of it onto a pile.', `
    <path d="M0 0h520v400H0z" fill="#fbd9c9"/><path d="M0 322h520v78H0z" fill="#f3b9a6" ${line}/>
    <path d="M214 338v-16h22v16zM346 338v-16h22v16z" fill="${INK}" ${line}/>
    <path d="M200 186h182v138H200z" fill="#8a5fb0" ${line}/><path d="M218 206h146v56H218z" fill="#b794d6" ${line}/>
    <path d="M232 186v-34h118v34z" fill="#8a5fb0" ${line}/><path d="M246 152l-10-26h110l-10 26z" fill="#b794d6" ${line}/>
    <text x="291" y="242" text-anchor="middle" font-size="25" font-weight="800" fill="${INK}">New coins</text>
    <path d="M226 284h44M226 300h30" ${ink(5)}/><path d="M352 276h46l16 20h-62z" fill="#5a6384" ${line}/>
    <path d="M200 236h-34v-34" fill="none" ${ink(9)}/><path d="M166 198v-10" ${ink(15, YELLOW)}/>
    ${at(92, 352, thief('sly', '', `${thiefArm('M10-112q22 12 50-4', 64, -116)}`), 1.12)}
    ${coin(420, 300)}${coin(442, 316)}${[[396, 352], [418, 354], [440, 352], [462, 354], [484, 352], [407, 338], [429, 339], [451, 338], [473, 339], [418, 324], [462, 325], [440, 330]].map(([x, y]) => coin(x, y)).join('')}
    ${bubble(20, 18, 330, 66, [60, -6, 30], ['Why steal coins?', 'I just make new ones!'])}`),

  crossing: picture(600, 380, 'Ana pays 250 coins in on the left side of the river. The bridge pays 250 coins out to Leo on the right side.', `
    <path d="M0 0h600v380H0z" fill="#fbd9c9"/>
    <path d="M0 232c60-36 118-40 176-14s120 20 190-6 160-22 234 12v156H0z" fill="#f3b9a6"/>
    <path d="M0 300h600v80H0z" fill="#3f8fd2"/><path d="M196 330h38M262 352h30M330 334h44M240 368h52M350 364h24" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/>
    ${house(8, 262, 40, 62, '#fff', RED, [[8, 50], [23, 50]])}${house(52, 262, 34, 44, '#f7c8b8', INK, [[12, 32]])}
    ${house(510, 262, 36, 48, '#fff', '#3d5aa8', [[13, 34]])}${house(550, 262, 42, 70, '#bfe0d0', INK, [[8, 56], [25, 56]])}
    <path d="M0 262c60-8 128-4 176 2 12 14 8 74 14 116H0z" fill="#7dbb5c" ${line}/><path d="M600 262c-60-8-128-4-176 2-12 14-8 74-14 116h190z" fill="#e7b04a" ${line}/>
    <path d="M222 272h26v108h-26zM352 272h26v108h-26z" fill="#8d97b8" ${line}/>
    <path d="M168 258h264v17H168z" fill="${INK}" ${line}/>
    <path d="M238 258v-76h124v76z" fill="#fff" ${line}/><path d="M226 184l74-46 74 46z" fill="#3d5aa8" ${line}/>
    <text x="300" y="177" text-anchor="middle" font-size="16" font-weight="800" fill="#fff">Bridge</text>
    ${at(300, 257, safe(), 0.42)}
    <path d="M176 246h44" ${ink(5)}/><path d="M210 237l12 9-12 9" fill="none" ${ink(5)}/>
    <path d="M380 246h40" ${ink(5)}/><path d="M410 237l12 9-12 9" fill="none" ${ink(5)}/>
    ${at(122, 312, ana(at(40, -58, bag('250', YELLOW, 18), 1.05)), 0.98)}
    ${at(486, 314, leo(), -0.98)}${at(446, 318, bag('250', YELLOW, 18), 1.05)}
    ${sign(54, 376, ['One', 'blockchain'], 96)}${sign(546, 376, ['Another', 'blockchain'], 96)}
    ${bubble(122, 22, 192, 42, [16, -14, 26], ['250 to Leo, please!'])}`),

  robbed: picture(440, 380, 'A thief with the key to the wallet walks away with all the coins.', `
    <path d="M0 0h440v380H0z" fill="#2c3a78"/><path d="M0 306h440v74H0z" fill="#4a5a9e" ${line}/>
    <path d="M30 34h82v88H30z" fill="#131a36" ${line}/><path d="M71 34v88M30 78h82" ${ink(3.2, '#4a5a9e')}/><path d="M84 48c-8 3-9 15 1 18-13 3-20-14-1-18z" fill="#fff"/>
    ${at(112, 322, safe({ open: true }), 1.06)}
    ${coin(216, 344)}${coin(254, 356)}${coin(190, 362)}
    ${at(324, 344, thief('sly', `<g transform="translate(-48 -58) rotate(-14) scale(1.9)">${bag('ALL', YELLOW, 16)}</g>`, `${thiefArm('M-12-112q-20 2-26-24', -38, -140)}${at(50, -133, key(), 0.95)}${thiefArm('M10-112q18 8 30-14', 42, -131)}`), 1.12)}
    ${bubble(172, 20, 236, 42, [150, 8, 26], ['One key. That was easy!'])}`),

  stopped: picture(520, 380, 'The thief is back with the key. Drawbridge, in a yellow coat, stands in front of the wallet, looks in the book and refuses.', `
    <path d="M0 0h520v380H0z" fill="#bfe3f0"/><path d="M0 306h520v74H0z" fill="#8fc4da" ${line}/>
    ${at(428, 322, safe({ locks: 2 }), 1.06)}
    ${at(292, 346, guard(`${guardLeftArm}${at(-2, -52, book, 1.05)}${hand(-16, -66, SKIN.guard)}${limb('M8-112q16 6 34-8', YELLOW, 11)}${palm(50, -122)}`), -1.12)}
    ${at(96, 346, thief('caught', '', `${limb('M10-112q18 12 32-4', RED, 11)}${at(56, -118, key(), 0.95)}${hand(44, -117, SKIN.thief)}`), 1.12)}
    <path d="M58 128l-12-9M54 146l-15-2M66 112l-5-14" ${line}/>
    ${bubble(176, 16, 322, 66, [84, 4, 28], ['Who paid this in? Nobody?', 'Then nothing goes out.'])}`),
};

const actor = (name, label, figure, size = 0.86) => `<g class="actor ${name}"><text class="tag" y="393">${label}</text><g class="bob"><g class="turn">${at(0, 341, figure, size)}</g></g></g>`;
const mark = (name, colour, sign) => `<g class="mark ${name}"><path d="M466 200c0-17 11-27 27-27s27 10 27 27-11 27-27 27-27-10-27-27z" fill="${colour}" ${line}/><path d="${sign}" fill="none" ${ink(6.5, '#fff')}/></g>`;

/**
 * The demo, on the same river as the first screen. Who paid in is on the left,
 * the bridge's wallet is in the middle, who wants coins is on the right. The land
 * goes on past both sides, for screens that are wider than the 640 units.
 */
export const stage = `<svg viewBox="0 0 640 404" role="img" aria-label="The river, the bridge with its wallet, and the people of the story">
  <path d="M-1300 0h3240v404H-1300z" fill="#dcf0f9"/>
  <path d="M-1300 300c140 10 260 20 400-10 200-60 420-50 620-16s300 30 520-8 360-40 560-10 420 30 740-20q200-20 400 20v114H-1300z" fill="#b5dbe9"/>
  ${cloud(-190, 120, 0.9)}${cloud(820, 96, 1)}${cloud(-520, 70, 0.8)}${cloud(1130, 130, 0.8)}
  <path d="M-1300 372h3240v32H-1300z" fill="#3f8fd2"/>
  ${house(-330, 346, 62, 92, '#fff', RED, [[14, 74], [38, 74], [14, 40], [38, 40]])}${house(-250, 346, 50, 62, '#f7c8b8', INK, [[20, 44]])}${house(-160, 346, 58, 78, '#fff', '#3d5aa8', [[12, 60], [36, 60]])}
  ${house(760, 346, 54, 66, '#fff', '#3d5aa8', [[21, 48]])}${house(836, 346, 64, 98, '#bfe0d0', INK, [[14, 80], [40, 80], [14, 46], [40, 46]])}${house(930, 346, 52, 70, '#fff', RED, [[21, 50]])}
  <path d="M-1310 346h400c300-8 800-8 1066-4 12 18 10 42 16 72H-1310z" fill="#7dbb5c" ${line}/><path d="M1950 346h-400c-300-8-760-8-1016-4-12 18-10 42-16 72h1432z" fill="#e7b04a" ${line}/>
  <path d="M196 352h24v62h-24zM506 352h20v62h-20z" fill="#8d97b8" ${line}/><path d="M140 340h410v17H140z" fill="${INK}" ${line}/>
  <g class="board"><path d="M22 340V150" ${ink(7)}/><path class="ring" d="M4 88h180v78H4z" fill="none" ${ink(16, YELLOW)}/><path d="M4 90l180-3 1 78-182 3z" fill="#fff" ${line}/>
    <text x="94" y="115" text-anchor="middle" font-size="21" font-weight="700" fill="${INK}">Paid in</text><text class="paid" x="94" y="150" text-anchor="middle" font-size="32" font-weight="800" fill="${INK}">nothing</text></g>
  <path class="look" d="M402 196Q300 84 196 124" fill="none" ${ink(6)} stroke-dasharray="1 15"/>
  ${actor('ana', 'Ana', ana())}
  <g class="purse"><g transform="translate(0 340) scale(1.25)">${bag('')}<text class="sum" y="-12" text-anchor="middle" font-size="12.5" font-weight="800" fill="${INK}"></text></g></g>
  <path d="M192 340V206h156v134z" fill="#fff" ${line}/><path d="M176 208l94-54 94 54z" fill="#3d5aa8" ${line}/>
  <text x="270" y="197" text-anchor="middle" font-size="20" font-weight="800" fill="#fff">Bridge</text>
  <text class="balance" x="270" y="234" text-anchor="middle" font-size="25" font-weight="800" fill="${INK}"></text>
  <g class="drops">${coin(240, 120)}${coin(300, 104)}${coin(268, 84)}</g>
  <g class="shut-one">${at(270, 339, safe(), 0.66)}</g><g class="shut-two">${at(270, 339, safe({ locks: 2 }), 0.66)}</g><g class="wide-open">${at(252, 339, safe({ open: true }), 0.66)}</g>
  ${actor('guard', 'Drawbridge', guard(`${guardLeftArm}${at(-2, -52, book, 1.05)}${hand(-16, -66, SKIN.guard)}`))}
  <g class="rail"><path d="M500 340v-60" ${ink(10)}/><g class="boom2"><path d="M500 288h-96" ${ink(17)}/><path d="M500 288h-96" ${ink(10, '#fff')}/><path d="M494 288h-88" stroke="${RED}" stroke-width="10" stroke-dasharray="15 14"/></g></g>
  ${actor('leo', 'Leo', leo())}
  ${actor('thief', 'Thief', `<g class="sly">${thief('sly', '', `${at(54, -126, key(), 0.95)}${thiefArm('M10-112q18 12 32-8', 44, -122)}`)}</g><g class="caught">${thief('caught', '', `${at(54, -112, key(), 0.95)}${thiefArm('M10-112q18 14 32 2', 44, -110)}`)}</g>`)}
  ${mark('no', RED, 'M484 191l18 18M502 191l-18 18')}${mark('yes', GREEN, 'M481 201l9 10 16-20')}
  <g class="bubble"></g>
</svg>`;
