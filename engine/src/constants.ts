// Every physics constant. Sent to bots in the init message.
export const CONSTANTS = {
  DT: 0.05,
  G: 9.81,
  ENGINE_ACCEL: 9.0,
  ENGINE_POWER: 225,
  BRAKE_ACCEL: 14.0,
  REVERSE_ACCEL: 3.0,
  YAW_MAX: 2.0,
  YAW_FULL_SPEED: 8.0,
  YAW_GRIP: 1.1,
  DRAG: 0.0008,
  SLIDE_FACTOR: 0.8,
  VERGE: 6.0,
  CAR_RADIUS: 1.5,
  WALL_BOUNCE: 0.3,
  WALL_FRICTION: 0.5,
  CAR_RESTITUTION: 0.5,
  KERB_WIDTH: 2.0,
  KERB_GRIP: 0.85,
  BOOST_ACCEL: 6.0,
  BOOST_POWER: 250,
  BOOST_DRAIN: 0.25,
  BOOST_REGEN: 0.005,
  START_ENERGY: 0.5,
  DAMAGE_THRESHOLD: 3.0,
  WALL_DAMAGE: 0.012,
  CAR_DAMAGE: 0.012,
  DAMAGE_POWER_LOSS: 0.5,
  STALL_TICKS: 600,
  FINISH_GRACE_TICKS: 600,
} as const;

export const SURFACE_ASPHALT = 0;
export const SURFACE_GRAVEL = 1;
export const SURFACE_GRASS = 2;
export const SURFACE_KERB = 3;

export const KERB_NONE = 0;
export const KERB_LEFT = 1;
export const KERB_RIGHT = 2;

// Rolling resistance per surface (1/s): asphalt, gravel, grass, kerb. Public.
export const ROLL = [0.01, 0.05, 0.6, 0.03] as const;

// Grip ranges per surface. The actual value per race is hidden from bots.
export const MU_RANGE: readonly (readonly [number, number])[] = [
  [0.95, 1.15],
  [0.55, 0.75],
  [0.35, 0.5],
];
