export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const TICK_MS = 1000 / TICK_RATE;
export const SNAPSHOT_EVERY = 1; // ticks between snapshots (60Hz)
export const MAX_PLAYERS = 16;

export const PLAYER_HALF_W = 0.3;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.6;
export const BODY_TOP = 1.45;
export const HEAD_HALF = 0.18;

export const MOVE_SPEED = 5.67; // m/s (user requests: 7 -> 6.3 -> 5.67, 10% slower each time)
export const GROUND_ACCEL = 14;
export const AIR_ACCEL = 2.5;
export const FRICTION = 9;
export const GRAVITY = 22;
export const JUMP_SPEED = 7.2;

export const FIRE_INTERVAL_TICKS = 6; // 600 RPM
// ---- sticky-foam combat (replaces HP) ----
/** each foam hit adds one stack; every stack slows movement by FOAM_SLOW */
export const FOAM_MAX = 5;
export const FOAM_SLOW = 0.1;
/** at FOAM_MAX stacks (or one headshot) the foam hardens: immobilized after this many ticks (1s) */
export const HARDEN_TICKS = 60;
/** once immobilized, the player can break out with jump after this many ticks (5s); any enemy hit before that = explosion (kill) */
export const BREAK_TICKS = 300;
/** foam that has not hardened dissolves: 4s after the last hit, one stack per second */
export const FOAM_DECAY_DELAY = 240;
export const FOAM_DECAY_EVERY = 60;
/** after a loss: 3s to choose how to come back (robot, if a spare is left, or drone) */
export const CHOICE_TICKS = 180;
/** drop-in after the choice: assembled in the carrier bay, drops through the hatch, first-person touchdown (user: 10s, 8s, then 5s) */
export const DEPLOY_TICKS = 300;
/** drone launch after the choice: shorter, the quick way back */
export const DEPLOY_DRONE_TICKS = 240;
/** the landing spot is picked this long before touchdown (late enough to dodge enemies, early enough for the hatch shot) */
export const DEPLOY_PICK_TICKS = 180;
/** the last part of a robot drop-in: the free fall from the carrier onto the landing spot (own camera and what
 *  everyone else sees of it; the falling robot is only a picture: no hits, no actions until it lands) */
export const DROP_FALL_TICKS = 60;
/** height the robot falls from (m above the landing spot) */
export const DROP_HEIGHT = 55;
/** total wait after a loss: choice + drop-in (robot) / choice + launch (drone) */
export const RESPAWN_TICKS = CHOICE_TICKS + DEPLOY_TICKS;
export const MAX_REWIND_TICKS = 30; // 500ms
/** hits are ignored this long after a spawn (2s) / a wreck rebuild (1s), or until the player fires */
export const SPAWN_PROTECT_TICKS = 120;
export const BUILT_PROTECT_TICKS = 60;
export const WEAPON_RANGE = 200;
/** extra hitbox margin for human shooters (aim forgiveness; no recoil/spread exists) */
export const AIM_PAD = 0.1;
export const TEAM_SIZE = 5;
export const SCORE_TO_WIN = 30; // team kills
export const ROUND_END_TICKS = 480; // 8s intermission (kill-cam ~5s + result)

export const BTN = { FWD: 1, BACK: 2, LEFT: 4, RIGHT: 8, JUMP: 16, FIRE: 32, RELOAD: 64, NADE: 128 } as const;
export const MAG_SIZE = 30;
export const RELOAD_TICKS = 96; // 1.6s

/** horizontal push (m/s) given to a player who is hit, along the bullet direction: a small stagger, about 13cm on the ground */
export const KNOCKBACK = 1.2;

/** spare robots per player each round; a destroyed robot with none left is out until the next round */
export const LIVES = 5;

/** wrecks dropped where a robot was destroyed; walking over one recovers parts for +1 spare robot */
export const SCRAP_PICK_R = 1.3;
export const MAX_SCRAPS = 16;
/** a drone picks a wreck up from cruising height: wider and taller reach than a robot walking over it */
export const SCRAP_DRONE_R = 2.0;
export const SCRAP_DRONE_H = 3.6;


// ---- kamikaze drone (a player with no spare robots left flies one; unlimited respawns) ----
export const DRONE_SPEED = 11;      // m/s
export const DRONE_ACCEL = 6;       // fraction of the speed difference closed per second (x DT per tick)
export const DRONE_HALF_W = 0.35;
export const DRONE_HEIGHT = 0.4;
export const DRONE_EYE = 0.2;
export const DRONE_CEIL = 14;       // flight ceiling (m)
export const DRONE_RAM_R = 0.8;     // ramming reach from the drone's centre to a robot's hull
export const DRONE_RESPAWN_TICKS = CHOICE_TICKS + DEPLOY_DRONE_TICKS;
export const DRONE_SPAWN_Y = 3;
/** a drone that lands on a wreck rebuilds into a robot there: 2s of assembly (stuck in place; one foam hit wrecks it) */
export const BUILD_TICKS = 120;

// ---- foam grenade: area burst = 5 foam hits (instant hardening) on every enemy in range ----
export const NADES = 2;             // per robot spawn
export const NADE_CD = 40;          // ticks between throws
export const NADE_FUSE = 72;        // 1.2s
export const NADE_SPEED = 17;
export const NADE_GRAV = 16;
export const NADE_R = 4.5;          // burst radius (m)

/** team spotting (enemies an ally can see are shown to the whole team through walls) */
export const SPOT_EVERY = 6;      // line-of-sight check rate: every 6 ticks (10 Hz)
export const SPOT_RANGE = 70;     // m
export const SPOT_LINGER = 90;    // ticks a spotted enemy stays marked after the last sighting (1.5 s)
