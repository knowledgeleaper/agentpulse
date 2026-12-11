export const SITE_ID_NOUNS = [
  'walrus', 'teapot', 'spreadsheet', 'pickle', 'llama', 'trombone', 'waffle', 'goblin', 'cactus', 'kazoo',
  'penguin', 'noodle', 'toaster', 'badger', 'pancake', 'yeti', 'banjo', 'turnip', 'platypus', 'muffin',
  'otter', 'spatula', 'hamster', 'meatball', 'narwhal', 'pretzel', 'robot', 'sock', 'tuba', 'wombat',
  'biscuit', 'capybara', 'dumpling', 'flamingo', 'gnome', 'hedgehog', 'igloo', 'jellybean', 'kettle', 'lobster',
  'mongoose', 'nugget', 'octopus', 'parsnip', 'quokka', 'raccoon', 'sardine', 'tortoise', 'ukulele', 'vole',
  'weasel', 'yodel', 'zeppelin', 'anchovy', 'bagel', 'crumpet', 'doughnut', 'egg', 'ferret', 'gerbil',
  'haggis', 'iguana', 'jackal', 'koala', 'lemur', 'moose', 'newt', 'oyster', 'pelican', 'quiche',
  'radish', 'squid', 'tapir', 'unicorn', 'velociraptor', 'walnut', 'yak', 'zucchini', 'accordion', 'blimp',
  'cardigan', 'dinosaur', 'eggplant', 'fondue', 'gazebo', 'harmonica', 'jetpack', 'kumquat', 'lasagna', 'mitten',
  'nacho', 'omelette', 'pajamas', 'spork', 'stapler', 'trampoline', 'umbrella', 'vacuum', 'wizard', 'xylophone',
];

const pick = (random: () => number) => SITE_ID_NOUNS[Math.floor(random() * SITE_ID_NOUNS.length)];

function threeNouns(random: () => number): string {
  const chosen = new Set<string>();
  while (chosen.size < 3) chosen.add(pick(random));
  return [...chosen].join('-');
}

// Three nouns give about a million combinations, so a handful of tries all but guarantees a free one
export function suggestSiteId(isTaken: (siteId: string) => boolean, random: () => number = Math.random): string {
  for (let attempt = 0; attempt < 8; attempt++) {
    const id = threeNouns(random);
    if (!isTaken(id)) return id;
  }
  return `${threeNouns(random)}-${Math.floor(random() * 1000)}`;
}
