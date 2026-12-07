// Map pins at Christmas: a tree that gets more decorated as a house gets more love (10 levels).
// Each level keeps everything from the levels below it.

const ball = (x, y, color, r = 0.85) => `<circle class="ball ${color}" cx="${x}" cy="${y}" r="${r}"/>`;
const light = (x, y, color, delay) => `<circle class="light ${color} d${delay}" cx="${x}" cy="${y}" r=".62"/>`;
const sparkle = (x, y, delay) =>
  `<path class="sparkle d${delay}" d="M${x} ${y - 1.3}l.35.95.95.35-.95.35-.35.95-.35-.95-.95-.35.95-.35Z"/>`;
const present = (x, y, w, h, color) =>
  `<g class="present ${color}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx=".25"/>` +
  `<path class="ribbon" d="M${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}"/></g>`;

const LEVELS = [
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

export const MAX_LEVEL = LEVELS.length;

/** The tree for a decoration level (1 to 10). */
export function treeSvg(level) {
  const parts = LEVELS.slice(0, Math.max(1, Math.min(MAX_LEVEL, level))).join('');
  return (
    `<g class="pin-tree level-${level}">` +
    '<rect class="trunk" x="10.6" y="20" width="2.8" height="3.2" rx=".4"/>' +
    '<path class="leaves" d="M12 3.2 7 9.6h2.4l-3.8 5h2.6L4 20.4h16l-4.2-5.8h2.6l-3.8-5H17Z"/>' +
    parts +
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
