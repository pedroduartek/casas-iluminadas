// The character next to each comment: one of 20 elves at Christmas, one of 20 Halloween figures.
// The server draws the number when the comment is saved; the house's season picks the set.
// Every drawing is a 64x64 head, neck up. Static markup only, no user data goes in here.

const INK = '#3b2a25';
const CHEEK = '#f28b82';

const SKIN = ['#f9d7c1', '#f1c09e', '#e0a77f', '#c68a62', '#9c6644', '#6e4630'];
const HAIR = { blonde: '#e8c26b', brown: '#6b4226', black: '#2b2220', ginger: '#c4551b', white: '#ece7df', auburn: '#8b3a1e' };
const HAT = { red: '#c62828', green: '#2e7d32', pine: '#1b5e20', wine: '#8e1b2c' };
const TRIM = { snow: '#f5f1e8', gold: '#e2b33c' };

function eyesSvg(kind) {
  switch (kind) {
    case 'happy':
      return `<path d="M23 38q3-3.5 6 0M35 38q3-3.5 6 0" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>`;
    case 'wink':
      return `<circle cx="26" cy="37" r="2.2" fill="${INK}"/><path d="M35 38q3-3.5 6 0" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>`;
    case 'big':
      return `<circle cx="26" cy="37" r="3.2" fill="${INK}"/><circle cx="38" cy="37" r="3.2" fill="${INK}"/><circle cx="27" cy="36" r="1" fill="#fff"/><circle cx="39" cy="36" r="1" fill="#fff"/>`;
    case 'sleepy':
      return `<path d="M23 37q3 2.5 6 0M35 37q3 2.5 6 0" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>`;
    default:
      return `<circle cx="26" cy="37" r="2.2" fill="${INK}"/><circle cx="38" cy="37" r="2.2" fill="${INK}"/>`;
  }
}

function mouthSvg(kind) {
  switch (kind) {
    case 'grin':
      return `<path d="M26.5 44q5.5 6.5 11 0z" fill="#7a2e2e"/><path d="M27.5 44.2h9" stroke="#fff" stroke-width="1.6"/>`;
    case 'o':
      return `<ellipse cx="32" cy="46" rx="2" ry="2.5" fill="#7a2e2e"/>`;
    case 'tongue':
      return `<path d="M27 44q5 5 10 0" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/><path d="M31 46.5q1.5 3 3 0" fill="#e57373"/>`;
    case 'smirk':
      return `<path d="M28 45.5q5 2 9-1.5" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>`;
    default:
      return `<path d="M27 44.5q5 4.5 10 0" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>`;
  }
}

function hairBackSvg(style, color) {
  if (style === 'long') return `<path d="M17 30q-2 14 1 22h7V32zM47 30q2 14-1 22h-7V32z" fill="${color}"/>`;
  if (style === 'pigtails') return `<circle cx="13" cy="44" r="5" fill="${color}"/><circle cx="51" cy="44" r="5" fill="${color}"/><circle cx="16" cy="40" r="2" fill="#e53935"/><circle cx="48" cy="40" r="2" fill="#e53935"/>`;
  return '';
}

function hairFrontSvg(style, color) {
  if (style === 'curly')
    return `<g fill="${color}"><circle cx="20" cy="30" r="3.4"/><circle cx="25" cy="28.5" r="3.4"/><circle cx="30" cy="28" r="3.4"/><circle cx="35" cy="28" r="3.4"/><circle cx="40" cy="28.5" r="3.4"/><circle cx="45" cy="30" r="3.4"/></g>`;
  if (style === 'swoop') return `<path d="M18 30q12-6 28 0q-10 0-18 7q2-5-1-5q-5 0-9-2z" fill="${color}"/>`;
  if (style === 'none') return '';
  return `<path d="M18 29q14-7 28 0v4q-7-3-14-1q-7-2-14 1z" fill="${color}"/>`;
}

function hatSvg(kind, color, trim) {
  switch (kind) {
    case 'floppy': // pointed hat folding to the left
      return `<path d="M47 23Q34-2 10 6q14 2 7 17z" fill="${color}"/><circle cx="10" cy="7" r="4" fill="${trim}"/><rect x="15" y="21" width="34" height="8" rx="4" fill="${trim}"/>`;
    case 'tall': // straight up, with stripes
      return `<path d="M18 23L32 3L46 23z" fill="${color}"/><path d="M27.5 10h9M24.5 15.5h15" stroke="${trim}" stroke-width="2.4"/><circle cx="32" cy="4" r="3.5" fill="${trim}"/><rect x="15" y="21" width="34" height="8" rx="4" fill="${trim}"/>`;
    case 'beanie': // round cap with a bell
      return `<path d="M17 27a15 14 0 0 1 30 0z" fill="${color}"/><rect x="15" y="23" width="34" height="7" rx="3.5" fill="${trim}"/><circle cx="32" cy="11" r="3.4" fill="#e2b33c"/><path d="M30.5 12.5h3" stroke="${INK}" stroke-width="1"/>`;
    case 'holly': // pointed hat with a holly sprig on the band
      return `<path d="M17 23Q30-2 54 6Q40 8 47 23z" fill="${color}"/><circle cx="54" cy="7" r="4" fill="${trim}"/><rect x="15" y="21" width="34" height="8" rx="4" fill="${trim}"/><path d="M19 25l4-3 2 3-4 2zM25 25l4-3 1 4-4 1z" fill="#2e7d32"/><circle cx="24.5" cy="26" r="1.6" fill="#c62828"/>`;
    default: // pointed hat folding to the right
      return `<path d="M17 23Q30-2 54 6Q40 8 47 23z" fill="${color}"/><circle cx="54" cy="7" r="4" fill="${trim}"/><rect x="15" y="21" width="34" height="8" rx="4" fill="${trim}"/>`;
  }
}

function elf(e) {
  const skin = SKIN[e.skin];
  const extra = [];
  if (e.freckles) extra.push(`<g fill="#b9774f" opacity=".7"><circle cx="22" cy="41" r=".8"/><circle cx="24.5" cy="42.5" r=".8"/><circle cx="21" cy="43.5" r=".8"/><circle cx="42" cy="41" r=".8"/><circle cx="39.5" cy="42.5" r=".8"/><circle cx="43" cy="43.5" r=".8"/></g>`);
  if (e.glasses) extra.push(`<g fill="none" stroke="${INK}" stroke-width="1.4"><circle cx="26" cy="37" r="4.3"/><circle cx="38" cy="37" r="4.3"/><path d="M30.3 37h3.4"/></g>`);
  if (e.earrings) extra.push(`<circle cx="15" cy="41" r="1.8" fill="#e2b33c"/><circle cx="49" cy="41" r="1.8" fill="#e2b33c"/>`);
  if (e.beard) extra.push(`<path d="M19 40q2 14 13 15q11-1 13-15q-3 6-13 6q-10 0-13-6z" fill="${HAIR[e.hair]}"/>`);
  return [
    // neck and collar
    `<path d="M27 46h10v10H27z" fill="${skin}"/>`,
    `<path d="M12 64q3-10 20-10t20 10z" fill="${HAT[e.hat]}"/>`,
    `<path d="M22 55l4 4 3-4 3 4 3-4 3 4 4-4" fill="none" stroke="${TRIM[e.trim]}" stroke-width="2" stroke-linejoin="round"/>`,
    hairBackSvg(e.style, HAIR[e.hair]),
    // pointed ears, then the face
    `<path d="M19 34L5 26l12 15zM45 34l14-8-12 15z" fill="${skin}" stroke="${INK}" stroke-opacity=".25"/>`,
    `<ellipse cx="32" cy="37" rx="14" ry="14.5" fill="${skin}"/>`,
    hairFrontSvg(e.style, HAIR[e.hair]),
    eyesSvg(e.eyes),
    `<circle cx="21.5" cy="43" r="2.6" fill="${CHEEK}" opacity=".55"/><circle cx="42.5" cy="43" r="2.6" fill="${CHEEK}" opacity=".55"/>`,
    `<circle cx="32" cy="41" r="1.7" fill="${CHEEK}" opacity=".8"/>`,
    e.beard ? '' : mouthSvg(e.mouth),
    ...extra,
    e.beard ? mouthSvg(e.mouth) : '',
    hatSvg(e.hatStyle, HAT[e.hat], TRIM[e.trim]),
  ].join('');
}

const ELVES = [
  { name: 'Azevinho', skin: 0, hair: 'ginger', style: 'bangs', hat: 'red', trim: 'snow', hatStyle: 'pointed', eyes: 'dot', mouth: 'smile', freckles: true },
  { name: 'Canela', skin: 2, hair: 'brown', style: 'pigtails', hat: 'green', trim: 'snow', hatStyle: 'floppy', eyes: 'happy', mouth: 'grin' },
  { name: 'Pinheirinho', skin: 4, hair: 'black', style: 'curly', hat: 'pine', trim: 'gold', hatStyle: 'beanie', eyes: 'big', mouth: 'smile' },
  { name: 'Estrelinha', skin: 1, hair: 'blonde', style: 'long', hat: 'wine', trim: 'gold', hatStyle: 'tall', eyes: 'wink', mouth: 'tongue', earrings: true },
  { name: 'Bolacha', skin: 3, hair: 'auburn', style: 'swoop', hat: 'red', trim: 'snow', hatStyle: 'holly', eyes: 'dot', mouth: 'o' },
  { name: 'Floco', skin: 0, hair: 'white', style: 'bangs', hat: 'green', trim: 'snow', hatStyle: 'beanie', eyes: 'sleepy', mouth: 'smile', glasses: true },
  { name: 'Guizo', skin: 5, hair: 'black', style: 'none', hat: 'red', trim: 'gold', hatStyle: 'floppy', eyes: 'happy', mouth: 'smile', beard: true },
  { name: 'Rabanada', skin: 2, hair: 'ginger', style: 'curly', hat: 'wine', trim: 'snow', hatStyle: 'pointed', eyes: 'big', mouth: 'grin', freckles: true },
  { name: 'Musgo', skin: 1, hair: 'brown', style: 'swoop', hat: 'pine', trim: 'snow', hatStyle: 'tall', eyes: 'dot', mouth: 'smirk' },
  { name: 'Fitinha', skin: 4, hair: 'auburn', style: 'pigtails', hat: 'red', trim: 'gold', hatStyle: 'holly', eyes: 'wink', mouth: 'smile' },
  { name: 'Pinha', skin: 3, hair: 'black', style: 'long', hat: 'green', trim: 'gold', hatStyle: 'pointed', eyes: 'happy', mouth: 'o', earrings: true },
  { name: 'Chocolate', skin: 5, hair: 'black', style: 'curly', hat: 'wine', trim: 'snow', hatStyle: 'beanie', eyes: 'big', mouth: 'tongue' },
  { name: 'Velinha', skin: 0, hair: 'blonde', style: 'pigtails', hat: 'pine', trim: 'snow', hatStyle: 'tall', eyes: 'dot', mouth: 'grin', freckles: true },
  { name: 'Sininho', skin: 1, hair: 'white', style: 'none', hat: 'red', trim: 'snow', hatStyle: 'beanie', eyes: 'sleepy', mouth: 'smile', beard: true, glasses: true },
  { name: 'Broa', skin: 3, hair: 'brown', style: 'bangs', hat: 'red', trim: 'gold', hatStyle: 'tall', eyes: 'happy', mouth: 'smirk' },
  { name: 'Gengibre', skin: 2, hair: 'ginger', style: 'long', hat: 'pine', trim: 'gold', hatStyle: 'floppy', eyes: 'wink', mouth: 'grin' },
  { name: 'Laço', skin: 4, hair: 'brown', style: 'bangs', hat: 'wine', trim: 'gold', hatStyle: 'pointed', eyes: 'dot', mouth: 'tongue', glasses: true },
  { name: 'Nevinha', skin: 0, hair: 'auburn', style: 'curly', hat: 'green', trim: 'snow', hatStyle: 'holly', eyes: 'big', mouth: 'smile', earrings: true },
  { name: 'Castanha', skin: 5, hair: 'black', style: 'swoop', hat: 'green', trim: 'snow', hatStyle: 'tall', eyes: 'happy', mouth: 'grin' },
  { name: 'Presépio', skin: 2, hair: 'white', style: 'none', hat: 'wine', trim: 'gold', hatStyle: 'holly', eyes: 'dot', mouth: 'smile', beard: true },
].map((e) => ({ label: `Elfo ${e.name}`, svg: elf(e) }));

/* ---------- Halloween ---------- */

const NIGHT = '#2a1d3a';
const GLOW = '#ffd54a';

function pumpkin(face) {
  const body = `<path d="M31 19q1-8 6-9l1.5 2.5q-4 1.5-4.5 6.5z" fill="#5b7a2a"/><ellipse cx="20" cy="39" rx="12" ry="17" fill="#d9651a"/><ellipse cx="44" cy="39" rx="12" ry="17" fill="#d9651a"/><ellipse cx="32" cy="39" rx="13" ry="18" fill="#ef7f22"/>`;
  return body + face;
}

const PUMPKIN_FACES = [
  `<path d="M21 36l5-7 5 7zM33 36l5-7 5 7zM30 42l2-3 2 3z" fill="${GLOW}"/><path d="M19 46q13 10 26 0l-3 1-2 3-2-3-4 3-4-3-2 3-2-3z" fill="${GLOW}"/>`,
  `<path d="M21 36q4-6 8 0zM35 36q4-6 8 0z" fill="${GLOW}"/><path d="M22 44q10 9 20 0z" fill="${GLOW}"/>`,
  `<circle cx="25" cy="34" r="4" fill="${GLOW}"/><circle cx="39" cy="34" r="4" fill="${GLOW}"/><path d="M20 43h24q-2 10-12 10t-12-10z" fill="${GLOW}"/><path d="M26 43v4M32 43v5M38 43v4" stroke="#ef7f22" stroke-width="2.4"/>`,
];

function ghost(mouth, hat = '') {
  return `<path d="M14 60V31a18 18 0 0 1 36 0v29l-6-5-6 5-6-5-6 5-6-5z" fill="#f4f4f8" stroke="#c9cbd6"/><ellipse cx="25" cy="33" rx="3" ry="4.2" fill="${NIGHT}"/><ellipse cx="39" cy="33" rx="3" ry="4.2" fill="${NIGHT}"/><circle cx="20" cy="40" r="2.4" fill="${CHEEK}" opacity=".45"/><circle cx="44" cy="40" r="2.4" fill="${CHEEK}" opacity=".45"/>${mouth}${hat}`;
}

function neck(skin, collar) {
  return `<path d="M27 46h10v10H27z" fill="${skin}"/><path d="M12 64q3-10 20-10t20 10z" fill="${collar}"/>`;
}

function witch(skin, band) {
  return `${neck(skin, NIGHT)}<path d="M17 28q-3 16 0 26h8V30zM47 28q3 16 0 26h-8V30z" fill="#1d1426"/><ellipse cx="32" cy="38" rx="14" ry="14.5" fill="${skin}"/>${eyesSvg('dot')}<path d="M32 36l-1 9 6 1z" fill="${skin}" stroke="${INK}" stroke-opacity=".3"/><circle cx="35" cy="44" r="1.2" fill="#5d7a3a"/><path d="M27 48q5 3 10 0" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/><ellipse cx="32" cy="26" rx="25" ry="5" fill="${NIGHT}"/><path d="M19 26L30 2q4-3 6 2l2 9L45 26z" fill="${NIGHT}"/><path d="M20 22.5h24" stroke="${band}" stroke-width="3"/><rect x="29" y="19.5" width="6" height="6" fill="none" stroke="${GLOW}" stroke-width="1.4"/>`;
}

function vampire(skin, eye) {
  return `<path d="M27 46h10v10H27z" fill="${skin}"/><path d="M8 64l6-22 12 12h12l12-12 6 22z" fill="#b71c1c"/><path d="M14 42l12 12-6 10H8zM50 42L38 54l6 10h12z" fill="#1a1a1a"/><path d="M28 54l4 4 4-4" fill="#fff"/><ellipse cx="32" cy="37" rx="14" ry="15" fill="${skin}"/><path d="M17 37q-1-17 15-17t15 17q-4-9-8-8l-7 6-7-6q-4-1-8 8z" fill="#141018"/><circle cx="26" cy="38" r="2.4" fill="${eye}"/><circle cx="38" cy="38" r="2.4" fill="${eye}"/><path d="M22 34l7 1.5M42 34l-7 1.5" stroke="#141018" stroke-width="1.6" stroke-linecap="round"/><path d="M26.5 45q5.5 4 11 0" fill="none" stroke="#7a1f1f" stroke-width="1.8" stroke-linecap="round"/><path d="M28 46l1 3.5 1-3M34 46l1 3.5 1-3" fill="#fff" stroke="#fff" stroke-width=".6"/>`;
}

function zombie(skin, hair) {
  return `${neck(skin, '#5d6b4a')}<path d="M22 56l3 4 3-3 3 4 3-4 3 3 3-4" fill="none" stroke="#3f4a32" stroke-width="1.6"/><ellipse cx="32" cy="38" rx="14" ry="14.5" fill="${skin}"/><path d="M18 31l3-6 3 4 3-6 3 5 3-6 2 6 4-5 1 6 4-3 1 6q-14-4-27-1z" fill="${hair}"/><circle cx="26" cy="38" r="3.6" fill="#f2f2e6"/><circle cx="26" cy="38" r="1.4" fill="${INK}"/><circle cx="38" cy="38" r="2.2" fill="#f2f2e6"/><circle cx="38.5" cy="38.5" r="1" fill="${INK}"/><path d="M26 46l3-1.5 3 1.5 3-1.5 3 1.5" fill="none" stroke="${INK}" stroke-width="1.6"/><path d="M39 29l4 4M40 32.5l2-2" stroke="#7a2e2e" stroke-width="1.2"/>`;
}

const HALLOWEEN = [
  { label: 'Abóbora Matreira', svg: pumpkin(PUMPKIN_FACES[0]) },
  { label: 'Abóbora Sorridente', svg: pumpkin(PUMPKIN_FACES[1]) },
  { label: 'Abóbora Dentuça', svg: pumpkin(PUMPKIN_FACES[2]) },
  { label: 'Fantasma Bu', svg: ghost(`<ellipse cx="32" cy="44" rx="3" ry="3.8" fill="${NIGHT}"/>`) },
  {
    label: 'Fantasma Brincalhão',
    svg: ghost(`<path d="M26 42q6 6 12 0" fill="none" stroke="${NIGHT}" stroke-width="2" stroke-linecap="round"/><path d="M31 45q2 4 4 0" fill="#e57373"/>`),
  },
  { label: 'Bruxa Verruga', svg: witch('#8fbf6a', '#7b3fa0') },
  { label: 'Bruxa Lua', svg: witch('#f1c09e', '#e2b33c') },
  { label: 'Vampiro Conde', svg: vampire('#ece6f2', '#b71c1c') },
  { label: 'Vampira Noite', svg: vampire('#c68a62', '#7b1fa2') },
  { label: 'Zombie Arrastado', svg: zombie('#9fb88a', '#3d3226') },
  { label: 'Zombie Cinzento', svg: zombie('#a7b0b8', '#2b2220') },
  {
    label: 'Caveira',
    svg: `<path d="M16 34a16 16 0 0 1 32 0q0 8-5 11v6H21v-6q-5-3-5-11z" fill="#f3efe4" stroke="#cfc8b6"/><ellipse cx="25" cy="35" rx="4.4" ry="5" fill="${NIGHT}"/><ellipse cx="39" cy="35" rx="4.4" ry="5" fill="${NIGHT}"/><path d="M32 40l-2.4 4h4.8z" fill="${NIGHT}"/><path d="M24 47v4M28 47v4M32 47v4M36 47v4M40 47v4" stroke="#a69d88" stroke-width="1.2"/><path d="M27 58h10" stroke="#f3efe4" stroke-width="6" stroke-linecap="round"/>`,
  },
  {
    label: 'Caveira Florida',
    svg: `<path d="M16 34a16 16 0 0 1 32 0q0 8-5 11v6H21v-6q-5-3-5-11z" fill="#fffdf6" stroke="#d8cfe0"/><circle cx="25" cy="35" r="5.5" fill="#26a69a"/><circle cx="39" cy="35" r="5.5" fill="#ec407a"/><circle cx="25" cy="35" r="2.6" fill="${NIGHT}"/><circle cx="39" cy="35" r="2.6" fill="${NIGHT}"/><path d="M32 40.5l-2 3.5h4z" fill="${NIGHT}"/><path d="M24 48h16M26 46v4M30 46v4M34 46v4M38 46v4" stroke="${NIGHT}" stroke-width="1.1"/><g fill="#ffb300"><circle cx="32" cy="22" r="2"/><circle cx="29" cy="24" r="1.6"/><circle cx="35" cy="24" r="1.6"/></g><circle cx="32" cy="24" r="1.2" fill="#e53935"/>`,
  },
  {
    label: 'Múmia',
    svg: `${neck('#e8dcc0', '#d6c7a3')}<ellipse cx="32" cy="37" rx="14" ry="15" fill="#efe4c8"/><path d="M18 28l28-4M18 33l28 1M19 44l27-3M21 49l22 1M24 23l16 3" stroke="#cbbb94" stroke-width="2.2" stroke-linecap="round"/><path d="M20 35.5h24v6H20z" fill="#3a2f22"/><circle cx="26" cy="38.5" r="2.3" fill="#e8f5a0"/><circle cx="38" cy="38.5" r="2.3" fill="#e8f5a0"/><circle cx="26" cy="38.5" r="1" fill="${INK}"/><circle cx="38" cy="38.5" r="1" fill="${INK}"/>`,
  },
  {
    label: 'Frankie',
    svg: `${neck('#8fbf6a', '#3b3b3b')}<rect x="20" y="48" width="4" height="5" rx="1" fill="#9e9e9e"/><rect x="40" y="48" width="4" height="5" rx="1" fill="#9e9e9e"/><rect x="18" y="22" width="28" height="30" rx="5" fill="#8fbf6a"/><path d="M17 22h30v7l-4-2-3 3-4-3-4 3-3-3-4 3-3-3-3 2-2-1z" fill="#1d1d1d"/><path d="M24 33h6M34 33h6" stroke="#1d1d1d" stroke-width="2.4" stroke-linecap="round"/><circle cx="27" cy="37" r="2" fill="${INK}"/><circle cx="37" cy="37" r="2" fill="${INK}"/><path d="M26 46h12" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/><path d="M36 29v6M34 31h4M34 33h4" stroke="#3f5a2c" stroke-width="1"/>`,
  },
  {
    label: 'Lobisomem',
    svg: `${neck('#7a5536', '#5a3d27')}<path d="M18 30L15 14l10 9zM46 30l3-16-10 9z" fill="#6b4a2f"/><path d="M19 23l1 4M45 23l-1 4" stroke="#d8a7a0" stroke-width="2.4" stroke-linecap="round"/><path d="M17 36q0-14 15-14t15 14l3 6-5 1 1 5-6-2-3 5-5-3-5 3-3-5-6 2 1-5-5-1z" fill="#7a5536"/><ellipse cx="32" cy="43" rx="7.5" ry="5.5" fill="#c9a27d"/><ellipse cx="32" cy="40" rx="3" ry="2" fill="#1d1d1d"/><path d="M29 45q3 2.5 6 0" fill="none" stroke="#1d1d1d" stroke-width="1.4"/><path d="M29.5 45.5l.8 2.4.8-1.8M33 45.8l.8 1.8.8-2.4" fill="#fff"/><path d="M22 33l5 1.5-5 2.5zM42 33l-5 1.5 5 2.5z" fill="${GLOW}"/>`,
  },
  {
    label: 'Gato Preto',
    svg: `<path d="M15 34L14 14l12 9zM49 34l1-20-12 9z" fill="#1f1b24"/><path d="M17 20l1 8 5-4zM47 20l-1 8-5-4z" fill="#f48fb1"/><ellipse cx="32" cy="38" rx="17" ry="15" fill="#1f1b24"/><ellipse cx="25" cy="36" rx="4" ry="4.4" fill="#c6e05a"/><ellipse cx="39" cy="36" rx="4" ry="4.4" fill="#c6e05a"/><path d="M25 32.5v7M39 32.5v7" stroke="#1f1b24" stroke-width="1.8"/><path d="M30.5 42h3l-1.5 2z" fill="#f48fb1"/><path d="M28 46q2 2 4 0q2 2 4 0" fill="none" stroke="#9e9e9e" stroke-width="1.2"/><path d="M8 40l12 2M8 46l12-1M56 40l-12 2M56 46l-12-1" stroke="#cfcfcf" stroke-width=".9"/>`,
  },
  {
    label: 'Morcego',
    svg: `<path d="M32 30q-6-8-16-6q-8 2-12 10q5-2 7 2q3-3 7 0q3-3 6 1q3-3 8-7zM32 30q6-8 16-6q8 2 12 10q-5-2-7 2q-3-3-7 0q-3-3-6 1q-3-3-8-7z" fill="#6a4c93"/><path d="M23 30l-1-11 6 5zM41 30l1-11-6 5z" fill="#8a6bb8"/><circle cx="32" cy="36" r="11" fill="#8a6bb8"/><circle cx="28" cy="34" r="2.4" fill="${GLOW}"/><circle cx="36" cy="34" r="2.4" fill="${GLOW}"/><path d="M28 40q4 3 8 0" fill="none" stroke="#1a1026" stroke-width="1.4"/><path d="M29.3 40.6l.9 2.6.9-2M33 41l.8 2.2.9-2.6" fill="#fff"/>`,
  },
  {
    label: 'Diabrete',
    svg: `${neck('#e0533d', '#1a1a1a')}<path d="M20 28q-6-6-4-16q4 8 10 10zM44 28q6-6 4-16q-4 8-10 10z" fill="#f5f1e8" stroke="#bdb4a3"/><ellipse cx="32" cy="38" rx="14" ry="14.5" fill="#e0533d"/><path d="M22 33l7 2M42 33l-7 2" stroke="#4a1410" stroke-width="2" stroke-linecap="round"/><circle cx="26" cy="38" r="2.3" fill="${GLOW}"/><circle cx="38" cy="38" r="2.3" fill="${GLOW}"/><path d="M26 44q6 5 12-1" fill="none" stroke="#4a1410" stroke-width="1.8" stroke-linecap="round"/><path d="M28 49q4 7 8 0z" fill="#4a1410"/>`,
  },
  {
    label: 'Espantalho',
    svg: `${neck('#d9b77f', '#4e7a3a')}<path d="M18 46l-4 6M22 48l-2 7M46 46l4 6M42 48l2 7" stroke="#e8c26b" stroke-width="2" stroke-linecap="round"/><ellipse cx="32" cy="38" rx="14" ry="14.5" fill="#d9b77f"/><path d="M20 32l-3 2M44 32l3 2M22 45l-3 1" stroke="#b08a52" stroke-width="1"/><path d="M23 35l5 5M28 35l-5 5" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/><circle cx="38" cy="37.5" r="3" fill="${INK}"/><circle cx="37" cy="36.5" r="1" fill="#fff"/><path d="M32 40l-2 4h4z" fill="#e65100"/><path d="M24 47q8 4 16 0" fill="none" stroke="${INK}" stroke-width="1.4"/><path d="M26 46l1 2.4M30 47l.5 2.4M34 47l-.5 2.4M38 46l-1 2.4" stroke="${INK}" stroke-width="1.1"/><ellipse cx="32" cy="26" rx="23" ry="5" fill="#a5793f"/><path d="M20 26q2-14 12-14t12 14z" fill="#b98a4b"/><path d="M20.5 23.5h23" stroke="#c62828" stroke-width="2.4"/><path d="M14 27l-4 3M50 27l4 3M17 29l-2 4M47 29l2 4" stroke="#e8c26b" stroke-width="1.8" stroke-linecap="round"/>`,
  },
];

/* ---------- Admin ---------- */

// One character no visitor can get: an elf with a gold crown on a red hat at Christmas, the same
// elf under a purple wizard hat with a moon and stars at Halloween. Both wear a gold "A" badge.
const STAR = (x, y, r) =>
  `<path d="M${x} ${y - r}l${r * 0.29} ${r * 0.6} ${r * 0.66} ${r * 0.1}-${r * 0.48} ${r * 0.46} ${r * 0.12} ${r * 0.66}-${r * 0.59}-${r * 0.31}-${r * 0.59} ${r * 0.31} ${r * 0.12}-${r * 0.66}-${r * 0.48}-${r * 0.46} ${r * 0.66}-${r * 0.1}z" fill="${TRIM.gold}"/>`;

function adminElf(collar, hat) {
  const skin = SKIN[1];
  return [
    `<path d="M27 46h10v10H27z" fill="${skin}"/>`,
    `<path d="M12 64q3-10 20-10t20 10z" fill="${collar}"/>`,
    `<circle cx="32" cy="59" r="4.2" fill="${TRIM.gold}" stroke="${INK}" stroke-opacity=".35"/>`,
    `<path d="M30 61.4l2-5 2 5M30.7 59.8h2.6" fill="none" stroke="${INK}" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<path d="M19 34L5 26l12 15zM45 34l14-8-12 15z" fill="${skin}" stroke="${INK}" stroke-opacity=".25"/>`,
    `<ellipse cx="32" cy="37" rx="14" ry="14.5" fill="${skin}"/>`,
    hairFrontSvg('swoop', HAIR.brown),
    eyesSvg('wink'),
    `<circle cx="21.5" cy="43" r="2.6" fill="${CHEEK}" opacity=".55"/><circle cx="42.5" cy="43" r="2.6" fill="${CHEEK}" opacity=".55"/>`,
    `<circle cx="32" cy="41" r="1.7" fill="${CHEEK}" opacity=".8"/>`,
    mouthSvg('grin'),
    hat,
  ].join('');
}

const ADMIN_CHRISTMAS_HAT =
  `<path d="M17 23Q30-2 54 6Q40 8 47 23z" fill="${HAT.red}"/>` +
  `<rect x="15" y="21" width="34" height="8" rx="4" fill="${TRIM.snow}"/>` +
  // gold crown on the band, a star on the tip
  `<path d="M22 22l2-7 4 4 4-6 4 6 4-4 2 7z" fill="${TRIM.gold}" stroke="#b8891f" stroke-width=".8" stroke-linejoin="round"/>` +
  `<circle cx="32" cy="18.5" r="1.4" fill="${HAT.red}"/><circle cx="25.5" cy="19.5" r="1" fill="#2e7d32"/><circle cx="38.5" cy="19.5" r="1" fill="#2e7d32"/>` +
  STAR(54, 7, 6);

const ADMIN_HALLOWEEN_HAT =
  `<ellipse cx="32" cy="26" rx="24" ry="5" fill="#4a2a6e"/>` +
  `<path d="M18 26L29 3q4-3 6 2l3 9L46 26z" fill="#5b3486"/>` +
  `<path d="M19 22.5h26" stroke="${TRIM.gold}" stroke-width="3"/>` +
  `<path d="M38 12a4 4 0 1 0 3 6a3.2 3.2 0 1 1-3-6z" fill="${GLOW}"/>` +
  STAR(28, 16, 2.6) +
  STAR(31, 7.5, 1.8);

const ADMIN = {
  christmas: { label: 'Elfo Admin', svg: adminElf(HAT.red, ADMIN_CHRISTMAS_HAT) },
  halloween: { label: 'Elfo Admin', svg: adminElf('#4a2a6e', ADMIN_HALLOWEEN_HAT) },
};

/** The admin's own character, used only on comments the admin wrote from the admin board. */
export function adminAvatar(season) {
  return season === 'halloween' ? ADMIN.halloween : ADMIN.christmas;
}

/** The character for a comment: { label, svg }. Unknown numbers fall back to the first one. */
export function commentAvatar(season, index) {
  const set = season === 'halloween' ? HALLOWEEN : ELVES;
  const i = Number.isInteger(index) && index >= 0 && index < set.length ? index : 0;
  return set[i];
}

export const AVATAR_COUNTS = { christmas: ELVES.length, halloween: HALLOWEEN.length };
