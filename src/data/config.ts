/** Tunables shared by simulation, renderer and net layer. Integers only. */

export const TICK_HZ = 30;
export const TICK_MS = 1000 / TICK_HZ;

/** PRD Q3: grid size is a spike question, so it lives in exactly one place. */
export const GRID_W = 1024;
export const GRID_H = 512;

export const CHUNK = 16;
export const CHUNKS_X = GRID_W / CHUNK;
export const CHUNKS_Y = GRID_H / CHUNK;
export const CHUNK_COUNT = CHUNKS_X * CHUNKS_Y;

/** Max chunks of material simulation processed per tick (PRD 6.5 budget). */
export const CHUNK_BUDGET = 256;

export const MAX_PLAYERS = 8;
export const MAX_TEAMS = 4;
export const MAX_ENTITIES = 512;

/** 15 minutes at 30 Hz (PRD principle 3). */
export const ROUND_TICKS = 27000;
/** Set against crews that work: a bot team banks this in several minutes, not in one. */
export const GOLD_TO_WIN = 30;
export const GOLD_TO_WIN_SOLO = 15;

/**
 * Height of the island's ground, and of the sea, in cells from the top.
 *
 * The gap between them is the dry interior you can tunnel through. It has to be
 * generous: the cave network is well connected, so anything below the waterline
 * that touches the sea floods, and with the two levels close together the whole
 * underground turns into one lake. Below the sea line a connected tunnel does
 * flood - which is the point, and the reason digging down carelessly is a
 * mistake you can make (PRD 5.3).
 */
export const LAND_LEVEL = 158;
export const SEA_LEVEL = 334;

export const BEDROCK_ROWS = 6;

/**
 * The team's hut: where a round starts and where everything dug is brought.
 * As in Clonk, a chunk only counts once it is carried inside; there is no
 * banking ring around it.
 */
export const HUT_W = 30;
export const HUT_H = 24;

/**
 * Trees are objects standing on the ground, not terrain: a clonk walks past
 * them, and a tree only ever gets in the way of the axe.
 */
/** Chopping work per unit of tree size, in ticks of holding the action. */
export const TREE_CHOP = 36;
/** How long a felled tree takes to hit the ground. */
export const TREE_FALL_TICKS = 26;
/** Horizontal reach of a chop, from the clonk's centre, in cells. */
export const TREE_REACH = 9;
/** Tree height in cells by size, 0 to 2. */
export const TREE_HEIGHT = [26, 34, 44];

/** Clonk health. Falling, drowning and explosions all take from this. */
export const CLONK_HP = 100;
/** Ticks a clonk can stay under water before it starts losing health. */
export const MAX_BREATH = 300;
/** Ticks before a dead player gets a new clonk at their flag. */
export const RESPAWN_TICKS = 90;
/** Fall speed (Fx px/tick) above which landing hurts. */
export const FALL_HURT_SPEED = 262144; // 4 px/tick

/** Dynamite: fuse length in ticks, blast radius in cells. */
export const FUSE_TICKS = 120;
export const BLAST_RADIUS = 18;
export const BLAST_HURT_RADIUS = 30;

/** Radius of blast-proof ground around a base, in cells: enough for its whole foundation. */
export const FLAG_RADIUS = 20;

export const FOUNDRY_W = 26;
export const FOUNDRY_H = 18;
export const FOUNDRY_PERIOD = 60;

export const ELEVATOR_W = 10;
export const ELEVATOR_LEN = 96;
export const ELEVATOR_SPEED = 26214; // 0.4 px/tick in Q16.16

/** The clonk must fit inside a dug tunnel with room to spare, so these are set
 *  against DIG_RADIUS in sim/clonk.ts, not independently. */
export const CLONK_W = 7;
export const CLONK_H = 11;

/** Hash exchange cadence for desync detection (PRD 6.4). */
export const HASH_PERIOD = 30;

// --- round setup -----------------------------------------------------------

/**
 * What ends the round. Gold Rush is PRD M8; Melee is S1, promoted because a
 * settlement race and a fight are different games and the lobby should offer
 * both rather than assume.
 */
export const MODE = {
  GOLD: 0,
  MELEE: 1,
  /** One team, no rivals, no clock: found a settlement and meet its charter. */
  SETTLE: 2,
} as const;

export const MODE_NAMES = ['Gold Rush', 'Melee', 'Settlement'];

/** Kills a team needs in Melee, or the lead at the final whistle. */
export const KILLS_TO_WIN = 12;

// --- loam ------------------------------------------------------------------

/** Cells of bridge laid per loam chunk, and how thick it is. */
export const LOAM_SPAN = 26;
export const LOAM_THICK = 5;

// --- the lorry -------------------------------------------------------------

export const LORRY_W = 16;
export const LORRY_H = 11;
/** Chunks a lorry can hold. The point of it is not having to walk each one. */
export const LORRY_CAPACITY = 12;
/** How hard a clonk shoves it, in Fx px/tick added per tick of contact. */
export const LORRY_PUSH = 9830;

// --- fighting --------------------------------------------------------------

/** A shovel to the head. Reach is in cells, measured from the body edge. */
export const SHOVEL_DAMAGE = 14;
export const SHOVEL_REACH = 9;
export const SHOVEL_COOLDOWN = 18;
/** Damage from a thrown chunk, scaled by how fast it was going. */
export const THROWN_DAMAGE = 26;

// --- bots ------------------------------------------------------------------

/** Ticks between a bot reconsidering what it is doing. Low enough to react,
 *  high enough that four of them cost nothing. */
export const BOT_THINK = 15;

/** Workers each player starts with, the most they can have, and what hiring one costs. */
export const CREW_START = 2;
export const CREW_MAX = 6;
/** In coins. */
export const HIRE_COST = 8;
export const START_COINS = 13;
/** Coins a base is paid for every piece of gold brought home. The gold still counts. */
export const GOLD_COINS = 10;
/** Coins in a chest dug up. */
export const CHEST_COINS = 15;
/** What a coin heals for somebody inside the base. */
export const HEAL_PER_COIN = 20;
/** What a hand saw costs. A base starts with enough for one and for a second worker. */
export const SAW_PRICE = 5;

export const SAWMILL_W = 28;
export const SAWMILL_H = 18;
/** Ticks a sawmill with power takes over one piece of wood. Without, three times that. */
export const SAW_PERIOD = 40;
/** Ticks one worker takes to saw one log off a trunk by hand. */
export const HAND_SAW_TICKS = 75;
export const LAB_W = 24;
export const LAB_H = 18;
export const PUMP_W = 14;
export const PUMP_H = 16;
export const BATTERY_W = 12;
export const BATTERY_H = 12;
/** What one battery holds, in units of one consumer for one second. */
export const BATTERY_CHARGE = 90;

export const MAST_W = 6;
export const MAST_H = 30;

export const ENGINE_W = 28;
export const ENGINE_H = 18;
/** Units a fired steam engine makes, and the ticks one lump of coal lasts it. */
export const ENGINE_POWER = 3;
export const ENGINE_COAL = 1200;

export const TURBINE_W = 12;
export const TURBINE_H = 34;

/** What a flag for a second base costs, and how far from any other base it has to be. */
export const FLAG_COINS = 20;
export const FLAG_NEAR = 90;
