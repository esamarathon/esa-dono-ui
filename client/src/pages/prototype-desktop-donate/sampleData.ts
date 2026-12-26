// PROTOTYPE — THROWAWAY (#576). Shown when no server or no incentives are available.
import type { Catalog } from './model';

const E = 'sample-event';
const S1 = 'sample-stream-1';
const S2 = 'sample-stream-2';

const poll = (
  id: string,
  title: string,
  description: string | null,
  channel_id: string | null,
  options: [string, number][],
  extra = {},
) => ({
  id,
  title,
  description,
  channel_id,
  event_id: E,
  options: options.map(([label, votes_cents], i) => ({ id: `${id}-${i}`, label, votes_cents })),
  total_votes_cents: options.reduce((sum, [, v]) => sum + v, 0),
  ...extra,
});
const target = (
  id: string,
  title: string,
  description: string | null,
  channel_id: string | null,
  current_cents: number,
  target_cents: number,
) => ({ id, title, description, channel_id, event_id: E, current_cents, target_cents });
const reward = (
  id: string,
  title: string,
  description: string,
  type: string,
  channel_id: string | null,
  cost_cents: number,
  quantity_total: number | null,
  quantity_claimed: number,
) => ({
  id,
  title,
  description,
  type,
  channel_id,
  event_id: E,
  cost_cents,
  quantity_total,
  quantity_claimed,
});

/** #516's automatic poll pick needs an end time. */
const SOON = '2027-02-20T20:00:00Z';

export const SAMPLE: Catalog = {
  event: {
    id: E,
    name: 'ESA Winter 2027',
    slug: 'esa-winter-2027',
    primary_channel_id: S1,
    theme: 'winter',
    channels: [
      { id: S1, name: 'Stream 1', slug: 'stream-1', event_id: E, is_active: true },
      { id: S2, name: 'Stream 2', slug: 'stream-2', event_id: E, is_active: true },
    ],
  },
  charity: 'Alzheimerfonden',
  raisedCents: 4821350,
  polls: [
    poll(
      'p1',
      'Super Metroid: save or kill the animals?',
      'Closes when the run reaches the escape sequence.',
      S1,
      [
        ['Save the animals', 184500],
        ['Kill the animals', 171250],
      ],
      { ends_at: SOON },
    ),
    poll('p2', 'Ocarina of Time: name the file', 'Eight characters at most.', S1, [
      ['ESAWIN', 42000],
      ['Navi', 31500],
      ['Epona', 12000],
      ['Tingle', 4500],
    ]),
    poll('p3', 'Final block: which game closes the event?', null, null, [
      ['Super Mario 64, 120 star', 96000],
      ['Hollow Knight, any%', 88000],
      ['Portal 2 co-op', 23500],
    ]),
    poll('p4', 'Celeste: character skin', null, S2, [
      ['Madeline', 15000],
      ['Badeline', 22000],
      ['Theo', 8000],
    ]),
    poll('p5', 'Dark Souls: starting class', null, S1, [
      ['Deprived', 9500],
      ['Pyromancer', 6000],
      ['Knight', 2500],
    ]),
  ],
  targets: [
    target(
      't1',
      'Bonus run: Titanfall 2, any%',
      'Added after the Saturday night block.',
      null,
      312000,
      400000,
    ),
    target(
      't2',
      'Ocarina of Time: blindfolded Water Temple',
      'The runner puts the blindfold on at the entrance.',
      S1,
      87500,
      150000,
    ),
    target('t3', 'Crowd-control hour in Super Metroid', null, S1, 21000, 100000),
    target('t4', 'Celeste: Chapter 9 included', null, S2, 64000, 80000),
    target('t5', 'Hosts wear the Cube costume on Sunday', null, null, 9000, 50000),
  ],
  rewards: [
    reward(
      'r1',
      'ESA Winter sticker sheet',
      'Twelve stickers, posted to you.',
      'PHYSICAL',
      null,
      1500,
      300,
      212,
    ),
    reward(
      'r2',
      'Shoutout on stream',
      'A host reads your message between runs.',
      'SHOUTOUT',
      S1,
      1000,
      null,
      0,
    ),
    reward(
      'r3',
      'Digital wallpaper pack',
      'Six wallpapers, sent by email.',
      'DIGITAL',
      null,
      500,
      null,
      0,
    ),
    reward(
      'r4',
      'Signed ESA Winter poster',
      'Signed by the runners on site.',
      'PHYSICAL',
      null,
      5000,
      40,
      33,
    ),
    reward(
      'r5',
      'Name an on-stream mascot',
      'Staff check every name first.',
      'CUSTOM',
      S2,
      2500,
      10,
      10,
    ),
    reward(
      'r6',
      'Enamel cube pin',
      'Metal pin with the seasonal cube.',
      'PHYSICAL',
      null,
      2500,
      150,
      150,
    ),
  ],
};

/** `?data=long`: about 15 per category on Stream 1, to test long columns. */
export const LONG_SAMPLE: Catalog = {
  ...SAMPLE,
  polls: [
    ...SAMPLE.polls,
    poll('lp0', 'Hades: which weapon?', null, S1, [
      ['Stygian Blade', 37000],
      ['Eternal Spear', 18500],
      ['Twin Fists', 12300],
    ]),
    poll('lp1', 'Pokémon Emerald: starter', 'The runner keeps it for the whole run.', S1, [
      ['Treecko', 20550],
      ['Torchic', 13700],
      ['Mudkip', 10250],
    ]),
    poll('lp2', "Super Mario Sunshine: Mario's shirt", null, S1, [
      ['Shine shirt', 45200],
      ['Standard', 22600],
    ]),
    poll('lp3', 'Resident Evil 4: costume', null, S1, [
      ['Jacket', 24650],
      ['R.P.D.', 16400],
      ['Mafia', 12300],
    ]),
    poll('lp4', 'Banjo-Kazooie: file name', 'Eight characters at most.', S1, [
      ['BIRD', 53400],
      ['BEAR', 26700],
      ['GRUNTY', 17800],
      ['MUMBO', 13350],
      ['BOTTLES', 10650],
    ]),
    poll('lp5', 'Which host opens Sunday?', null, null, [
      ['Host one', 28750],
      ['Host two', 19150],
      ['Host three', 14350],
    ]),
    poll('lp6', 'Minecraft: dye the sheep', null, S1, [
      ['Pink', 61600],
      ['Lime', 30800],
      ['Cyan', 20500],
      ['Orange', 15400],
    ]),
    poll('lp7', 'Mega Man 2: first boss', null, S1, [
      ['Metal Man', 32850],
      ['Air Man', 21900],
      ['Quick Man', 16400],
    ]),
    poll('lp8', 'Sonic Adventure 2: Hero or Dark story?', null, S1, [
      ['Hero', 69800],
      ['Dark', 34900],
    ]),
    poll('lp9', 'Encore run: which category?', 'Voted on until the last block starts.', null, [
      ['Any%', 36950],
      ['100%', 24600],
      ['Low%', 18450],
      ['Randomizer', 14750],
    ]),
    poll('lp10', 'Tetris: background music', null, S1, [
      ['A-Type', 78000],
      ['B-Type', 39000],
      ['C-Type', 26000],
    ]),
  ],
  targets: [
    ...SAMPLE.targets,
    target(
      'lt0',
      'Bonus run: Hollow Knight, all bosses',
      'Added on Friday night.',
      null,
      2000,
      40000,
    ),
    target('lt1', 'Portal 2 with swapped controllers', null, S1, 23100, 55000),
    target('lt2', 'Second commentator for Ocarina of Time', null, S1, 55300, 70000),
    target(
      'lt3',
      'Super Metroid: no-map run',
      'The runner covers the map with tape.',
      S1,
      22100,
      85000,
    ),
    target('lt4', 'Hades at 32 heat', null, S1, 63000, 100000),
    target('lt5', 'Orchestra plays a request', null, null, 11500, 115000),
    target('lt6', 'Mega Man 2 with a dance mat', null, S1, 61100, 130000),
    target('lt7', 'Resident Evil 4: knife only, first chapter', null, S1, 121800, 145000),
    target(
      'lt8',
      'One more hour of the Tetris block',
      'Moves the following runs back by an hour.',
      S1,
      49600,
      160000,
    ),
    target('lt9', 'Hosts sing the closing song', null, null, 119000, 175000),
    target('lt10', 'Banjo-Kazooie: 100% instead of any%', null, S1, 28500, 190000),
  ],
  rewards: [
    ...SAMPLE.rewards,
    reward('lr0', 'ESA Winter mug', 'Ceramic, 33 cl.', 'PHYSICAL', null, 2000, 120, 64),
    reward(
      'lr1',
      'Event T-shirt',
      'Choose a size after you donate.',
      'PHYSICAL',
      null,
      3000,
      200,
      141,
    ),
    reward(
      'lr2',
      'Digital programme',
      'The full schedule as a PDF.',
      'DIGITAL',
      null,
      300,
      null,
      0,
    ),
    reward('lr3', 'Emote pack', 'Ten emotes to use anywhere.', 'DIGITAL', null, 700, null, 0),
    reward('lr4', 'Birthday greeting', 'A host reads it on the day.', 'SHOUTOUT', S1, 1500, 20, 18),
    reward('lr5', 'Woven patch', 'Iron-on, 8 cm.', 'PHYSICAL', null, 1200, 250, 90),
    reward(
      'lr6',
      'Art print, A3',
      'Printed on thick paper, posted flat.',
      'PHYSICAL',
      null,
      3500,
      60,
      60,
    ),
    reward('lr7', 'Phone wallpaper', 'Three sizes, sent by email.', 'DIGITAL', null, 200, null, 0),
    reward(
      'lr8',
      'Song request between runs',
      'From the approved list.',
      'CUSTOM',
      S1,
      2500,
      15,
      6,
    ),
    reward('lr9', 'Keycap', 'Fits most mechanical keyboards.', 'PHYSICAL', null, 1800, 100, 37),
  ],
};

/** `?events=2|3`: more Events running at the same time, each with its own incentives. */
const E2 = 'sample-event-2';
const E3 = 'sample-event-3';
const other = (id: string, name: string, slug: string, streams: number) => ({
  id,
  name,
  slug,
  primary_channel_id: `${id}-s1`,
  theme: null,
  channels: Array.from({ length: streams }, (_, i) => ({
    id: `${id}-s${i + 1}`,
    name: `Stream ${i + 1}`,
    slug: `${slug}-${i + 1}`,
    event_id: id,
    is_active: true,
  })),
});
export const SAMPLE_EVENTS = [
  { ...SAMPLE.event, charity: SAMPLE.charity, raisedCents: SAMPLE.raisedCents },
  { ...other(E2, 'ESA Retro Day', 'esa-retro-day', 1), charity: 'Red Cross', raisedCents: 312075 },
  {
    ...other(E3, 'ESA Puzzle Weekend', 'esa-puzzle-weekend', 2),
    charity: 'Save the Children',
    raisedCents: 1289400,
  },
];
const at = <T extends object>(event_id: string, row: T) => ({ ...row, event_id });
export const OTHER_POLLS = [
  at(
    E2,
    poll('e2p', 'Contra: which weapon?', null, null, [
      ['Spread', 21000],
      ['Laser', 9000],
    ]),
  ),
  at(
    E3,
    poll('e3p', 'Tetris: start level', null, null, [
      ['Level 18', 30000],
      ['Level 29', 41000],
    ]),
  ),
];
export const OTHER_TARGETS = [
  at(E2, target('e2t', 'Bonus run: Castlevania', null, null, 45000, 90000)),
  at(E3, target('e3t', 'The Witness, all panels', null, null, 120000, 250000)),
];
export const OTHER_REWARDS = [
  at(E2, reward('e2r', 'Retro Day postcard', 'Posted to you.', 'PHYSICAL', null, 800, 100, 12)),
  at(E3, reward('e3r', 'Puzzle Weekend badge', 'Sent by email.', 'DIGITAL', null, 400, null, 0)),
];
