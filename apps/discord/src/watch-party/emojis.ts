interface PartyIcon {
  name: string;
  imageURL(): string;
  toString(): string;
}

const defaults = {
  party: '🍿',
  going: '✅',
  maybe: '🤔',
  declined: '❌',
  play: '▶️',
  pause: '⏸',
  voice: '🔊',
};

const installed = new Map<string, PartyIcon>();

export function setPartyEmojis(emojis: Iterable<PartyIcon>) {
  installed.clear();
  for (const emoji of emojis) {
    if (emoji.name.startsWith('trackt_')) installed.set(emoji.name, emoji);
  }
  return installed.size;
}

export function partyEmoji(name: keyof typeof defaults) {
  return installed.get('trackt_' + name)?.toString() ?? defaults[name];
}

export function partyAuthor() {
  const icon = installed.get('trackt_party');
  return icon ? { name: 'Watch party', iconURL: icon.imageURL() } : { name: 'Watch party' };
}
