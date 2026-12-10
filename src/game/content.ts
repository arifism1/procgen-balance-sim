/**
 * Game content tables: enemies and items. Sprite numbers index Kenney's Tiny Dungeon
 * packed tilesheet (12 x 11 tiles of 16 px).
 */
export type AiKind = 'chaser' | 'erratic' | 'ranged' | 'ambusher' | 'boss';
export type EnemyKind = 'rat' | 'bat' | 'archer' | 'spider' | 'slime' | 'brute' | 'mimic' | 'lich';

export interface EnemyDef {
  kind: EnemyKind;
  name: string;
  sprite: number;
  ai: AiKind;
  hp: number;
  atk: number;
  def: number;
  /** Energy per turn; 100 = one action per player turn. */
  speed: number;
  xp: number;
  sight: number;
  range?: number;
  minFloor: number;
  maxFloor: number;
  weight: number;
  blurb: string;
}

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  rat: { kind: 'rat', name: 'giant rat', sprite: 123, ai: 'chaser', hp: 5, atk: 2, def: 0, speed: 100, xp: 2, sight: 7, minFloor: 1, maxFloor: 4, weight: 5, blurb: 'Weak, but never alone for long.' },
  bat: { kind: 'bat', name: 'cave bat', sprite: 120, ai: 'erratic', hp: 4, atk: 2, def: 0, speed: 160, xp: 3, sight: 8, minFloor: 1, maxFloor: 7, weight: 3, blurb: 'Fast and erratic. Hard to pin down.' },
  archer: { kind: 'archer', name: 'goblin archer', sprite: 112, ai: 'ranged', hp: 7, atk: 3, def: 0, speed: 100, xp: 5, sight: 8, range: 5, minFloor: 2, maxFloor: 10, weight: 3, blurb: 'Shoots from range and backs away. Close the gap.' },
  spider: { kind: 'spider', name: 'cave spider', sprite: 122, ai: 'ambusher', hp: 9, atk: 4, def: 1, speed: 100, xp: 6, sight: 2, minFloor: 3, maxFloor: 10, weight: 2.5, blurb: 'Hides until you are close, then strikes hard.' },
  slime: { kind: 'slime', name: 'green slime', sprite: 108, ai: 'chaser', hp: 14, atk: 3, def: 1, speed: 50, xp: 5, sight: 6, minFloor: 2, maxFloor: 9, weight: 2.5, blurb: 'Slow and tough. Walk away or wear it down.' },
  brute: { kind: 'brute', name: 'horned brute', sprite: 110, ai: 'chaser', hp: 20, atk: 6, def: 2, speed: 100, xp: 12, sight: 7, minFloor: 5, maxFloor: 10, weight: 2, blurb: 'Hits like a falling wall.' },
  mimic: { kind: 'mimic', name: 'mimic', sprite: 92, ai: 'chaser', hp: 14, atk: 5, def: 1, speed: 100, xp: 10, sight: 8, minFloor: 99, maxFloor: 0, weight: 0, blurb: 'That chest has teeth. Mimics hit hard but drop gold.' },
  lich: { kind: 'lich', name: 'Lich', sprite: 84, ai: 'boss', hp: 60, atk: 7, def: 2, speed: 100, xp: 50, sight: 10, range: 6, minFloor: 10, maxFloor: 10, weight: 0, blurb: 'Master of the depths. Raises the dead.' },
};

export type ItemType = 'potion' | 'scroll' | 'weapon' | 'armor';
export type ItemKind = 'potion' | 'elixir' | 'scroll-map' | 'scroll-tele' | 'dagger' | 'sword' | 'axe' | 'hammer' | 'buckler' | 'shield';

export interface ItemDef {
  kind: ItemKind;
  name: string;
  sprite: number;
  type: ItemType;
  /** Heal fraction for potions, attack bonus for weapons, defence bonus for armor. */
  power: number;
  minFloor: number;
  weight: number;
  desc: string;
}

export const ITEMS: Record<ItemKind, ItemDef> = {
  potion: { kind: 'potion', name: 'healing potion', sprite: 115, type: 'potion', power: 0.5, minFloor: 1, weight: 6, desc: 'Restores half your health.' },
  elixir: { kind: 'elixir', name: 'great elixir', sprite: 114, type: 'potion', power: 1, minFloor: 4, weight: 1.5, desc: 'Restores all health.' },
  'scroll-map': { kind: 'scroll-map', name: 'scroll of mapping', sprite: 66, type: 'scroll', power: 0, minFloor: 1, weight: 1.2, desc: 'Reveals the whole floor and the stairs.' },
  'scroll-tele': { kind: 'scroll-tele', name: 'scroll of blinking', sprite: 66, type: 'scroll', power: 0, minFloor: 2, weight: 1, desc: 'Teleports you to a random spot far away.' },
  dagger: { kind: 'dagger', name: 'dagger', sprite: 103, type: 'weapon', power: 1, minFloor: 1, weight: 1.5, desc: '+1 attack.' },
  sword: { kind: 'sword', name: 'short sword', sprite: 104, type: 'weapon', power: 2, minFloor: 2, weight: 1.3, desc: '+2 attack.' },
  axe: { kind: 'axe', name: 'battle axe', sprite: 119, type: 'weapon', power: 4, minFloor: 4, weight: 1.1, desc: '+4 attack.' },
  hammer: { kind: 'hammer', name: 'war hammer', sprite: 117, type: 'weapon', power: 6, minFloor: 7, weight: 0.9, desc: '+6 attack.' },
  buckler: { kind: 'buckler', name: 'buckler', sprite: 102, type: 'armor', power: 1, minFloor: 1, weight: 1.3, desc: '+1 defence.' },
  shield: { kind: 'shield', name: 'tower shield', sprite: 101, type: 'armor', power: 3, minFloor: 5, weight: 1, desc: '+3 defence.' },
};

export const SPRITES = {
  player: 97,
  /** Floor variants, weighted by repetition. */
  floor: [48, 48, 48, 48, 48, 48, 49, 50, 48, 48, 48, 49],
  floorRare: [42, 51, 52],
  wallFace: 40,
  wallFaceAlt: [28, 41, 57],
  stairs: 39,
  chest: 89,
  /** Blocking room-corner decor: barrels, crates, shelves, graves. */
  decor: [82, 82, 63, 75, 73, 72, 64, 65, 74],
  banner: 29,
  gold: 66,
};

export type BoonKind = 'vigor' | 'might' | 'guard' | 'lifesteal' | 'keen' | 'flask' | 'thorns' | 'regen';
export interface BoonDef { kind: BoonKind; name: string; desc: string; sprite: number; stackable: boolean }
export const BOONS: Record<BoonKind, BoonDef> = {
  vigor: { kind: 'vigor', name: 'Vigor', desc: '+10 max HP and heal 10.', sprite: 115, stackable: true },
  might: { kind: 'might', name: 'Might', desc: '+2 attack.', sprite: 104, stackable: true },
  guard: { kind: 'guard', name: 'Guard', desc: '+1 defence.', sprite: 102, stackable: true },
  lifesteal: { kind: 'lifesteal', name: 'Leech', desc: 'Heal 20% of the damage you deal.', sprite: 114, stackable: true },
  keen: { kind: 'keen', name: 'Keen Edge', desc: '+12% critical-hit chance.', sprite: 105, stackable: true },
  flask: { kind: 'flask', name: 'Flask', desc: 'Two healing potions, right now.', sprite: 115, stackable: true },
  thorns: { kind: 'thorns', name: 'Thorns', desc: 'Melee attackers take 3 damage.', sprite: 118, stackable: true },
  regen: { kind: 'regen', name: 'Second Wind', desc: 'Regenerate 1 HP every 4 turns (not 9).', sprite: 113, stackable: false },
};
/** The bot's fixed boon policy: Flask when below half HP, otherwise the first offered boon in this order. */
export const BOT_BOON_ORDER: BoonKind[] = ['might', 'vigor', 'lifesteal', 'guard', 'keen', 'regen', 'thorns', 'flask'];

export const FLOORS = 10;
export const MAP_W = 48;
export const MAP_H = 34;
export const VIEW_RADIUS = 8;
export const INVENTORY_SIZE = 9;
