// Map pins: at Christmas a tree, at Halloween a pumpkin, more decorated as a house gets more love (10 levels).
// Each level keeps everything from the levels below it. CSS shows the one for the active season.

const ball = (x, y, color, r = 0.85) => `<circle class="ball ${color}" cx="${x}" cy="${y}" r="${r}"/>`;
const light = (x, y, color, delay) => `<circle class="light ${color} d${delay}" cx="${x}" cy="${y}" r=".62"/>`;
const sparkle = (x, y, delay) =>
  `<path class="sparkle d${delay}" d="M${x} ${y - 1.3}l.35.95.95.35-.95.35-.35.95-.35-.95-.95-.35.95-.35Z"/>`;
const present = (x, y, w, h, color) =>
  `<g class="present ${color}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx=".25"/>` +
  `<path class="ribbon" d="M${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}"/></g>`;

const TREE_LEVELS = [
  // 1: a plain tree.
  '',
  // 2: the star on top.
  '<path class="tree-star" d="m12 .6.75 1.55 1.7.2-1.25 1.15.35 1.7L12 4.35l-1.55.85.35-1.7-1.25-1.15 1.7-.2Z"/>',
  // 3: two red balls.
  ball(10, 12.6, 'red') + ball(9, 18, 'red'),
  // 4: two gold balls.
  ball(14.3, 15.8, 'gold') + ball(12.6, 9.4, 'gold', 0.75),
  // 5: a gold garland.
  '<path class="garland" d="M8 11.6Q12 13.6 16 11.6"/>',
  // 6: a second garland and more balls.
  '<path class="garland" d="M6.4 17Q12 19.6 17.6 17"/>' + ball(15.6, 18.8, 'blue') + ball(11.4, 16.6, 'silver') + ball(13.8, 12.1, 'red', 0.75),
  // 7: warm lights on the edges of the branches.
  [[8.1, 9.3], [15.9, 9.3], [6.6, 14.3], [17.4, 14.3], [5, 20], [19, 20]].map(([x, y], i) => light(x, y, 'warm', i % 4)).join(''),
  // 8: coloured lights and a shining star.
  [[10.4, 10.9, 'pink'], [13.6, 7.6, 'cyan'], [9.4, 15.4, 'yellow'], [14.8, 14.1, 'green'], [7.5, 18.9, 'cyan'], [16.6, 17.4, 'pink'], [12.4, 19.3, 'yellow'], [11, 7.9, 'green']]
    .map(([x, y, c], i) => light(x, y, c, (i + 2) % 4))
    .join('') + '<path class="star-rays" d="M12 .2V-1M9.2 1.6 8.4.9M14.8 1.6l.8-.7M8.9 3.9l-1 .3M15.1 3.9l1 .3"/>',
  // 9: snow on the branches and presents under the tree.
  '<path class="snow" d="M7.2 9.6h9.6M5.8 14.6h12.4M4.2 20.4h15.6"/>' + present(4.4, 20.4, 3.8, 3, 'red') + present(16, 21, 3.4, 2.4, 'blue'),
  // 10: sparkles all around, a third present and the strongest glow.
  sparkle(2.6, 6, 0) + sparkle(21.4, 4.6, 1) + sparkle(2.2, 13.4, 2) + sparkle(21.8, 11.6, 3) + sparkle(5.4, 2.4, 2) + sparkle(18.8, 1.8, 0) +
    present(10, 21.2, 3.8, 2.6, 'green') +
    [[12, 6.4, 'warm'], [9.8, 8.4, 'pink'], [14.2, 8.6, 'yellow'], [8.2, 12.9, 'cyan'], [15.8, 12.6, 'warm'], [12.3, 14.2, 'pink'], [7.2, 16.4, 'green'], [17, 15.9, 'yellow'], [10.4, 19.6, 'cyan'], [14.4, 19.8, 'warm'], [6.3, 19.4, 'pink'], [18, 19.3, 'green']]
      .map(([x, y, c], i) => light(x, y, c, (i + 1) % 4))
      .join(''),
];

export const MAX_LEVEL = TREE_LEVELS.length;

/** The tree for a decoration level (1 to 10). */
export function treeSvg(level) {
  const parts = TREE_LEVELS.slice(0, Math.max(1, Math.min(MAX_LEVEL, level))).join('');
  return (
    `<g class="pin-tree level-${level}">` +
    '<rect class="trunk" x="10.6" y="20" width="2.8" height="3.2" rx=".4"/>' +
    '<path class="leaves" d="M12 3.2 7 9.6h2.4l-3.8 5h2.6L4 20.4h16l-4.2-5.8h2.6l-3.8-5H17Z"/>' +
    parts +
    '</g>'
  );
}

const bat = (x, y, scale = 1) =>
  `<path class="bat" transform="translate(${x} ${y}) scale(${scale})" d="M-3 0c.6-.9 1.4-1 2-.4.2-.5.5-.7.7-.7s.5.2.7.7c.6-.6 1.4-.5 2 .4-.7-.1-1.3.2-1.5.8-.3-.4-.7-.4-1.2 0-.5-.4-.9-.4-1.2 0C-1.7.2-2.3-.1-3 0Z"/>`;
const candy = (x, y, color) =>
  `<g class="candy ${color}"><path d="M${x - 1.7} ${y - 0.6}l.9.6-.9.6ZM${x + 1.7} ${y - 0.6}l-.9.6.9.6Z"/><ellipse cx="${x}" cy="${y}" rx=".95" ry=".62"/></g>`;

const PUMPKIN_LEVELS = [
  // 1: a plain pumpkin.
  '',
  // 2: a leaf and a curly vine on the stem.
  '<path class="leaf" d="M12.8 6.6c1.4-1.6 3.4-1.6 4.4-.6-1.2.9-2.8 1.3-4.4.6Z"/><path class="vine" d="M11.3 6.9c-1.3-.5-2.4.5-1.9 1.3.4.6 1.2.2 1-.4"/>',
  // 3: carved eyes and nose.
  '<path class="carve" d="M7.6 12.6h3L9.1 10ZM13.4 12.6h3L14.9 10ZM11.2 14.6h1.6L12 13.4Z"/>',
  // 4: a jagged grin.
  '<path class="carve" d="M7.4 16c1.6 2 7.6 2 9.2 0l-.5 1.7-1-.1-.4-.9-.9 1.1-1.2-.9-1.2.9-.9-1.1-.4.9-1 .1Z"/>',
  // 5: a candle lights the carving (the pumpkin-lit class).
  '',
  // 6: a bat and a spider.
  bat(3.4, 5.4) +
    '<path class="thread" d="M18.8-2v4.6"/><circle class="spider" cx="18.8" cy="3.4" r=".85"/>' +
    '<path class="spider-legs" d="M17.2 2.6l.8.5m-.9.6h.9m-.7 1 .7-.5M20.4 2.6l-.8.5m.9.6h-.9m.7 1-.7-.5"/>',
  // 7: a string of lights around the pumpkin, and the candle flickers.
  '<path class="wire" d="M4.8 18.4Q12 22.6 19.2 18.4"/>' +
    [[6.4, 19.4, 'purple'], [8.8, 20.4, 'green'], [12, 20.8, 'purple'], [15.2, 20.4, 'green'], [17.6, 19.4, 'purple']]
      .map(([x, y, c], i) => light(x, y, c, i % 4))
      .join(''),
  // 8: a witch hat.
  '<path class="hat" d="M9.4 6 12.4-1.2 15 6Z"/><ellipse class="hat" cx="12.2" cy="6.2" rx="4.8" ry="1.05"/><path class="hat-band" d="M9.9 4.7h4.6"/>',
  // 9: a spider web, a ghost and sweets on the ground.
  '<path class="web" d="M-1-2h4.6M-1-2v4.6M-1-2l3.3 3.3M1-2Q.7-.4-1 0M2.6-2Q2 1-1 1.7"/>' +
    '<g class="ghost"><path d="M20.4 15.6v-3a1.6 1.6 0 0 1 3.2 0v3l-.55-.5-.5.5-.55-.5-.55.5-.5-.5Z"/>' +
    '<circle class="ghost-eye" cx="21.4" cy="12.6" r=".28"/><circle class="ghost-eye" cx="22.5" cy="12.6" r=".28"/></g>' +
    candy(4.2, 22.4, 'orange') +
    candy(19.8, 22.6, 'purple'),
  // 10: two more bats, magic sparkles, fog and the strongest glow.
  bat(22, 6.6, 0.7) +
    bat(5.6, 0.6, 0.6) +
    '<ellipse class="fog" cx="7" cy="22.8" rx="5" ry="1"/><ellipse class="fog" cx="16.5" cy="23" rx="5.5" ry="1"/>' +
    sparkle(1.4, 11, 0) +
    sparkle(22.8, 19, 1) +
    sparkle(1.8, 17.4, 2) +
    sparkle(16.8, -0.2, 3),
];

/** The pumpkin for a decoration level (1 to 10). */
export function pumpkinSvg(level) {
  const n = Math.max(1, Math.min(PUMPKIN_LEVELS.length, level));
  return (
    `<g class="pin-jack level-${n}${n >= 5 ? ' pumpkin-lit' : ''}${n >= 7 ? ' pumpkin-flicker' : ''}">` +
    '<rect class="stem" x="11.2" y="5.4" width="1.6" height="2.6" rx=".5"/>' +
    '<ellipse class="pumpkin side" cx="8.6" cy="14.6" rx="4.4" ry="6.2"/>' +
    '<ellipse class="pumpkin side" cx="15.4" cy="14.6" rx="4.4" ry="6.2"/>' +
    '<ellipse class="pumpkin" cx="12" cy="14.6" rx="4" ry="6.6"/>' +
    PUMPKIN_LEVELS.slice(0, n).join('') +
    '</g>'
  );
}

// Same Bayesian average as the list: a few ratings are pulled towards 3.5.
const PRIOR_RATING = 3.5;
const PRIOR_WEIGHT = 5;

/** How much a house stands out: ratings, comments and visits, each with diminishing returns. 0 without any. */
export function relevance(house) {
  const ratings = house.ratingCount ?? 0;
  const comments = house.commentCount ?? 0;
  const views = house.views ?? 0;
  if (!ratings && !comments && !views) return 0;
  const quality = ratings ? ((house.rating ?? 0) * ratings + PRIOR_RATING * PRIOR_WEIGHT) / (ratings + PRIOR_WEIGHT) - 3 : 0;
  return Math.max(0, 2 * quality + 1.5 * Math.log1p(ratings) + Math.log1p(comments) + 0.5 * Math.log1p(views));
}

/**
 * The decoration level, on a fixed scale so a level means the same everywhere: a new house is
 * level 1; about 30 good ratings, 10 comments and 500 visits reach level 10.
 */
export function decorationLevel(house) {
  return Math.min(MAX_LEVEL, 1 + Math.floor(relevance(house) / 1.4));
}
