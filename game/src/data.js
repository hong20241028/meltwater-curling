// MELTWATER data: 18 named lakes, 36 named ice features, 24 rival skips.
// Every entity below is placed, labelled and simulated in the game:
// lakes change ice speed / curl / palette, features deflect, slow,
// speed or swallow stones, skips pick real calls (draw / guard /
// takeout / freeze / channel-ride) with their own error profile.
'use strict';

// Feature types: crack (deflects, can open and swallow a slow stone when
// meltwater connects to it), ridge (pressure ridge: bump + slow),
// frost (heavy friction, kills curl), current (meltwater current pushes
// stones along its arrow), pool (melt pool: slick, steers to its heart).
// x/y are sheet units: x 0..100 hack-to-house, y -8..8 across.
const FEATURES = [
  { name: 'Widowmaker Crack', type: 'crack', x: 58, y: -3.4, r: 3.4, ang: 0.5, power: 1.0, note: 'Feed it meltwater and it opens.' },
  { name: 'Amber Current', type: 'current', x: 66, y: 2.6, r: 3.8, ang: -0.18, power: 1.0, note: 'A warm seam running at the house.' },
  { name: 'First Frost', type: 'frost', x: 44, y: 3.6, r: 3.2, ang: 0, power: 0.9, note: 'Dead ice. Stones stop believing here.' },
  { name: 'The Toll Ridge', type: 'ridge', x: 62, y: -1.2, r: 2.8, ang: 1.2, power: 0.9, note: 'Pay speed to cross, or go around.' },
  { name: 'Mirror Pool', type: 'pool', x: 70, y: -4.2, r: 3.0, ang: 0, power: 1.0, note: 'Slick as glass, hungry at the heart.' },
  { name: 'Hairline of St. Brigid', type: 'crack', x: 72, y: 4.4, r: 3.0, ang: -0.7, power: 0.8, note: 'Thin, patient, and exactly on the draw line.' },
  { name: 'Sister Currents', type: 'current', x: 52, y: -4.6, r: 4.0, ang: 0.28, power: 0.85, note: 'Two warm threads braiding toward the rings.' },
  { name: 'Hoarfrost Hollow', type: 'frost', x: 76, y: 1.8, r: 2.7, ang: 0, power: 1.0, note: 'Guards love it. Draws die in it.' },
  { name: 'Pressure Gate', type: 'ridge', x: 68, y: 0.4, r: 2.5, ang: 1.45, power: 1.0, note: 'The sheet shrugs here. Stones hop.' },
  { name: 'Blackwater Pool', type: 'pool', x: 60, y: 4.8, r: 2.8, ang: 0, power: 0.9, note: 'Dark, warm, and faster than it looks.' },
  { name: 'The Long Grievance', type: 'crack', x: 50, y: 0.8, r: 4.2, ang: 0.12, power: 0.9, note: 'A crack with a memory and a grudge.' },
  { name: 'Lantern Current', type: 'current', x: 74, y: -2.2, r: 3.4, ang: 0.1, power: 1.1, note: 'Glows amber. Carries stones home.' },
  { name: 'Rime Garden', type: 'frost', x: 56, y: 5.2, r: 3.0, ang: 0, power: 0.85, note: 'Frost ferns that grab a sliding stone.' },
  { name: 'Shoulder Ridge', type: 'ridge', x: 78, y: -3.8, r: 2.6, ang: 0.9, power: 0.85, note: 'A raised shoulder guarding the back door.' },
  { name: 'Thawheart Pool', type: 'pool', x: 80, y: 3.6, r: 2.7, ang: 0, power: 1.1, note: 'Warm heart, cold welcome.' },
  { name: 'Crack of Dawn', type: 'crack', x: 64, y: 5.6, r: 2.9, ang: -1.0, power: 0.85, note: 'Catches the first light and the last stone.' },
  { name: 'Undertow Seam', type: 'current', x: 46, y: -2.0, r: 3.9, ang: -0.3, power: 0.9, note: 'Pulls wide stones back to the middle.' },
  { name: 'Widow Frost', type: 'frost', x: 68, y: -5.4, r: 2.9, ang: 0, power: 0.95, note: 'Pale, still, and heavier than it looks.' },
  { name: 'The Dividend Ridge', type: 'ridge', x: 54, y: 2.2, r: 2.7, ang: 1.1, power: 0.8, note: 'Cross it clean and it pays you back in line.' },
  { name: 'Sump Pool', type: 'pool', x: 66, y: 5.8, r: 2.6, ang: 0, power: 0.95, note: 'Everything drains here eventually.' },
  { name: 'Pilgrim Crack', type: 'crack', x: 78, y: 0.6, r: 3.1, ang: 0.65, power: 1.0, note: 'Every draw to the button crosses it.' },
  { name: 'Ember Current', type: 'current', x: 58, y: 1.4, r: 3.6, ang: -0.08, power: 1.15, note: 'The warmest water on the tour.' },
  { name: 'Cathedral Frost', type: 'frost', x: 72, y: -0.6, r: 2.8, ang: 0, power: 1.05, note: 'A hush of frost right in front of the house.' },
  { name: 'Kingsguard Ridge', type: 'ridge', x: 82, y: 4.6, r: 2.4, ang: 0.6, power: 0.9, note: 'Stands over the house like a sentry.' },
  { name: 'Vesper Pool', type: 'pool', x: 48, y: -5.6, r: 2.9, ang: 0, power: 0.85, note: 'Evening water. Stones linger.' },
  { name: 'The Confession', type: 'crack', x: 60, y: -5.8, r: 3.0, ang: 0.9, power: 0.9, note: 'Tell it your line and it will repeat it.' },
  { name: 'Northbound Current', type: 'current', x: 70, y: 0.9, r: 3.7, ang: 0.22, power: 1.0, note: 'Runs true, if you trust it.' },
  { name: 'Bone Frost', type: 'frost', x: 62, y: 3.2, r: 2.8, ang: 0, power: 0.9, note: 'White, dry, and utterly without mercy.' },
  { name: 'The Last Ridge', type: 'ridge', x: 74, y: 5.4, r: 2.5, ang: 1.3, power: 0.95, note: 'One more shrug before the rings.' },
  { name: 'Gloaming Pool', type: 'pool', x: 76, y: -5.6, r: 2.7, ang: 0, power: 1.0, note: 'Twilight water at the edge of play.' },
  { name: 'Suture Crack', type: 'crack', x: 84, y: -4.8, r: 2.8, ang: -0.4, power: 0.85, note: 'The sheet was stitched back together here.' },
  { name: 'Ferryman Current', type: 'current', x: 80, y: -1.4, r: 3.3, ang: -0.05, power: 1.1, note: 'Pay the ferryman, ride to the button.' },
  { name: 'Abbey Frost', type: 'frost', x: 52, y: -0.4, r: 3.1, ang: 0, power: 0.8, note: 'Quiet ice. Nothing slides far here.' },
  { name: 'Tide Ridge', type: 'ridge', x: 58, y: -6.0, r: 2.6, ang: 0.8, power: 0.85, note: 'Raised by a tide nobody saw.' },
  { name: 'Reliquary Pool', type: 'pool', x: 86, y: 1.2, r: 2.5, ang: 0, power: 1.05, note: 'Behind the house, holding old stones.' },
  { name: 'Final Crack', type: 'crack', x: 68, y: -2.8, r: 3.3, ang: 0.35, power: 1.1, note: 'The tour ends where the ice gives up.' },
];

// 18 lakes on the Meltwater Tour. speed: friction multiplier (lower =
// slicker). curl: how much the sheet bends a stone. melt: how fast
// stones carve channels here. Each lake hosts exactly two of the 36
// named features, and one home skip from the roster of 24.
const LAKES = [
  { name: 'Lake Serein', region: 'The Shallows', speed: 1.0, curl: 1.0, melt: 1.0, hue: 186, features: [0, 1], skip: 0, blurb: 'Where the tour begins: honest ice, one dishonest crack.' },
  { name: 'Lake Vesperine', region: 'The Shallows', speed: 0.96, curl: 1.05, melt: 1.05, hue: 198, features: [2, 3], skip: 1, blurb: 'Evening light, dead frost, and a ridge that collects tolls.' },
  { name: 'Lake Ondine', region: 'The Shallows', speed: 0.94, curl: 1.1, melt: 1.1, hue: 176, features: [4, 5], skip: 2, blurb: 'Mirror water and a hairline crack on the draw line.' },
  { name: 'Lake Brumal', region: 'The Braid', speed: 1.03, curl: 0.95, melt: 0.95, hue: 210, features: [6, 7], skip: 3, blurb: 'Braided currents run under a skin of new ice.' },
  { name: 'Lake Caldera', region: 'The Braid', speed: 0.92, curl: 1.12, melt: 1.2, hue: 168, features: [8, 9], skip: 4, blurb: 'Warm from below. Channels carve fast and deep.' },
  { name: 'Lake Sorrowmere', region: 'The Braid', speed: 1.0, curl: 1.08, melt: 1.05, hue: 222, features: [10, 11], skip: 5, blurb: 'A long crack, a lantern current, no easy draws.' },
  { name: 'Lake Fenwick', region: 'The Gardens', speed: 1.05, curl: 0.92, melt: 0.9, hue: 158, features: [12, 13], skip: 6, blurb: 'Frost gardens and a shoulder ridge at the back door.' },
  { name: 'Lake Thawheart', region: 'The Gardens', speed: 0.9, curl: 1.15, melt: 1.3, hue: 44, features: [14, 15], skip: 7, blurb: 'The warmest sheet on tour. Everything melts.' },
  { name: 'Lake Undertow', region: 'The Gardens', speed: 0.95, curl: 1.18, melt: 1.15, hue: 192, features: [16, 17], skip: 8, blurb: 'Seams of current tug every wide stone home.' },
  { name: 'Lake Dividend', region: 'The Ledger', speed: 0.97, curl: 1.0, melt: 1.0, hue: 204, features: [18, 19], skip: 9, blurb: 'Bankers ice: cross the ridge clean, collect in line.' },
  { name: 'Lake Pilgrim', region: 'The Ledger', speed: 1.01, curl: 1.06, melt: 1.08, hue: 182, features: [20, 21], skip: 10, blurb: 'Every pilgrim draw crosses the crack. So will yours.' },
  { name: 'Lake Cathedral', region: 'The Ledger', speed: 1.04, curl: 0.98, melt: 0.92, hue: 228, features: [22, 23], skip: 11, blurb: 'A hush of frost, a sentry ridge, a very quiet house.' },
  { name: 'Lake Gloaming', region: 'The Vespers', speed: 0.93, curl: 1.14, melt: 1.22, hue: 262, features: [24, 25], skip: 12, blurb: 'Twilight pools and a crack that repeats your line.' },
  { name: 'Lake Northbound', region: 'The Vespers', speed: 0.96, curl: 1.1, melt: 1.12, hue: 172, features: [26, 27], skip: 13, blurb: 'True-running current, merciless bone frost beside it.' },
  { name: 'Lake Relic', region: 'The Vespers', speed: 0.99, curl: 1.04, melt: 1.06, hue: 36, features: [28, 29], skip: 14, blurb: 'Old ice, old stones, one last ridge before the rings.' },
  { name: 'Lake Suture', region: 'The Deep', speed: 0.94, curl: 1.16, melt: 1.25, hue: 196, features: [30, 31], skip: 15, blurb: 'Stitched ice and a ferryman current to the button.' },
  { name: 'Lake Abbey', region: 'The Deep', speed: 1.06, curl: 0.9, melt: 0.88, hue: 214, features: [32, 33], skip: 16, blurb: 'Quiet, heavy ice. Nothing slides far. Nothing.' },
  { name: 'Lake Finalis', region: 'The Deep', speed: 0.91, curl: 1.2, melt: 1.4, hue: 350, features: [34, 35], skip: 17, blurb: 'Where the ice gives up. Carve carefully, champion.' },
];

// 24 rival skips. style drives call selection; skill shrinks throwing
// error; nerve raises takeout appetite; channel is how eagerly they ride
// (or refreeze) your meltwater. The first 18 hold a home lake; the last
// six are tour legends who can appear anywhere in free play.
const SKIPS = [
  { name: 'Maren Voss', style: 'draw', skill: 0.62, nerve: 0.35, channel: 0.5, line: 'The button is a rumour. I make it true.' },
  { name: 'Tomas Rill', style: 'guard', skill: 0.6, nerve: 0.3, channel: 0.4, line: 'You will have to come through my stones.' },
  { name: 'Ines Halvard', style: 'channel-rider', skill: 0.66, nerve: 0.45, channel: 0.95, line: 'Your channel, my highway. Thank you.' },
  { name: 'Piotr Szell', style: 'takeout', skill: 0.64, nerve: 0.8, channel: 0.35, line: 'Nice stone. Shame if it left.' },
  { name: 'Aila Korhonen', style: 'draw', skill: 0.7, nerve: 0.4, channel: 0.6, line: 'Soft hands, cold heart.' },
  { name: 'Bram Deverell', style: 'freeze', skill: 0.68, nerve: 0.5, channel: 0.55, line: 'I park on your stone and we both stay.' },
  { name: 'Sanna Lindqvist', style: 'guard', skill: 0.72, nerve: 0.38, channel: 0.45, line: 'Patience is a weapon with a long handle.' },
  { name: 'Yusuf Adeyemi', style: 'channel-rider', skill: 0.74, nerve: 0.55, channel: 0.9, line: 'Water remembers. So do I.' },
  { name: 'Clara Beaumont', style: 'draw', skill: 0.76, nerve: 0.42, channel: 0.65, line: 'Draw, draw, and draw again.' },
  { name: 'Henrik Dahl', style: 'takeout', skill: 0.75, nerve: 0.85, channel: 0.3, line: 'The house is mine. Eviction is swift.' },
  { name: 'Mireille Fontaine', style: 'freeze', skill: 0.78, nerve: 0.52, channel: 0.7, line: 'Touch nothing. Change everything.' },
  { name: 'Oddvar Nilsen', style: 'guard', skill: 0.79, nerve: 0.36, channel: 0.5, line: 'I build walls out of granite and time.' },
  { name: 'Petra Ilves', style: 'channel-rider', skill: 0.81, nerve: 0.6, channel: 0.97, line: 'Refreeze my road if you dare. I will carve two.' },
  { name: 'Jonas Feld', style: 'draw', skill: 0.82, nerve: 0.48, channel: 0.62, line: 'Weight is a language. I am fluent.' },
  { name: 'Anya Petrova', style: 'takeout', skill: 0.83, nerve: 0.88, channel: 0.42, line: 'Every end ends the way I decide.' },
  { name: 'Lars Ekstrom', style: 'freeze', skill: 0.85, nerve: 0.55, channel: 0.72, line: 'Stillness, placed exactly where it hurts.' },
  { name: 'Noor Haddad', style: 'guard', skill: 0.86, nerve: 0.44, channel: 0.58, line: 'Try the long way round. I will wait.' },
  { name: 'Vera Kask', style: 'channel-rider', skill: 0.9, nerve: 0.68, channel: 1.0, line: 'The ice melts for me. It will not save you.' },
  { name: 'Elio Marchetti', style: 'draw', skill: 0.88, nerve: 0.5, channel: 0.75, line: 'A draw is a painting you throw.' },
  { name: 'Grete Anholzer', style: 'takeout', skill: 0.89, nerve: 0.92, channel: 0.5, line: 'Hammer? I brought a bigger one.' },
  { name: 'Soren Abildgaard', style: 'guard', skill: 0.9, nerve: 0.4, channel: 0.66, line: 'Ten ends. I only need the last stone.' },
  { name: 'Inuk Papatsie', style: 'channel-rider', skill: 0.92, nerve: 0.62, channel: 0.98, line: 'I read water the way you read weather.' },
  { name: 'Ruth Calloway', style: 'freeze', skill: 0.93, nerve: 0.58, channel: 0.8, line: 'Freeze, and the end is already over.' },
  { name: 'The Ferryman', style: 'draw', skill: 0.96, nerve: 0.7, channel: 0.85, line: 'Pay the toll, or swim.' },
];

const CALLS = {
  draw: 'Draw to the button',
  guard: 'Guard the house',
  takeout: 'Takeout',
  freeze: 'Freeze on the shot stone',
  'channel-rider': 'Ride the meltwater',
  hitroll: 'Hit and roll',
  peel: 'Peel the guard',
};

window.MELTWATER_DATA = { FEATURES, LAKES, SKIPS, CALLS };
